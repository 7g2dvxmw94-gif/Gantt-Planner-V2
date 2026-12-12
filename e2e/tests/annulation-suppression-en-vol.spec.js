import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Couvre TEST_PLAN.md § K1, volet persistance : annuler une suppression
 * dont l'écriture est encore en vol.
 *
 * LE DÉFAUT : deux écritures en vol, sans ordre (même forme que #84,
 * dcma-dates-ecritures-ordre.spec.js). « Supprimer » rend la main avant la
 * fin du DELETE : _deleteTask() n'attend pas store.deleteTask(). Un Ctrl+Z
 * peut donc partir pendant que la suppression est encore en vol, et undo()
 * réécrit alors la tâche (upsertTask) SANS attendre cette écriture.
 *
 * Si la réécriture atteint la base la première, elle met à jour une ligne
 * encore présente ; le DELETE arrive ensuite et l'efface. L'écran montre la
 * tâche, « Action annulée » s'affiche, et la base ne l'a plus : le
 * rechargement suivant la perd. C'est le cas grave d'undo-persistance.spec.js
 * — l'utilisateur croit avoir sauvé sa tâche — par un autre chemin.
 *
 * Le mécanisme qui l'évite existe : store.attendreEcritures() rend la main
 * une fois toutes les écritures réglées. undo() ne l'appelle pas, alors que
 * son propre commentaire veut une annulation « durable ».
 *
 * TROUVÉ PAR LA CI : run 49015986288, tentative 1 (main, 12/12/2026). Dans
 * la trace d'undo-persistance.spec.js, le DELETE d'une suppression a mis
 * 3,7 s, et la réécriture de l'annulation est partie 2 s après lui, pendant
 * qu'il était encore en vol.
 *
 * POUR QUE LE ROUGE SOIT CERTAIN ET NON PROBABLE, le navigateur RETIENT le
 * DELETE de la tâche jusqu'à ce que la réécriture de l'annulation ait reçu
 * sa réponse. Une borne de 10 s le relâche quoi qu'il arrive : corrigée,
 * l'annulation attend le DELETE, qui sans borne attendrait l'annulation.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : un échec, sur l'assertion
 * centrale « la tâche annulée n'est plus en base ». Les discriminants
 * passent. */

test('une suppression encore en vol ne défait pas en base l\'annulation qui la suit', async ({ page }) => {
    const suffixe = Date.now();
    const nomTache = `Tâche en vol ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E AnnulEnVol ${suffixe}`);

    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(nomTache);
    await page.locator('#taskStart').fill('2026-12-07');
    await page.locator('#taskEnd').fill('2026-12-09');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden({ timeout: 15_000 });
    const barre = page.locator('.gantt-bar[data-task-id]').filter({ hasText: nomTache });
    await expect(barre).toBeVisible({ timeout: 10_000 });
    const id = await barre.getAttribute('data-task-id');

    /** Lignes de la tâche en base, lues une fois toutes les écritures de
     *  l'application réglées : une lecture qui doublerait une écriture
     *  encore en vol ne prouverait rien. */
    const enBase = () => page.evaluate(async (id) => {
        const base = document.baseURI;
        const { store } = await import(new URL('js/store.js', base).href);
        await store.attendreEcritures();
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { data, error } = await supabase.from('tasks').select('id').eq('id', id);
        if (error) throw new Error(error.message);
        return data.length;
    }, id);

    /* DISCRIMINANT 1 — LA TÂCHE EST EN BASE AVANT LA SUPPRESSION. Ferme
       « absente à la fin parce que sa création n'a jamais été écrite ». */
    expect(await enBase(), 'tâche créée en base').toBe(1);

    /* Le montage. La réécriture de l'annulation : un POST sur tasks qui
       porte l'id de la tâche. Le DELETE de la tâche est retenu jusqu'à sa
       réponse, ou 10 s. */
    let reecritureFaite = false;
    page.on('requestfinished', (requete) => {
        if (requete.method() === 'POST' && new URL(requete.url()).pathname.endsWith('/rest/v1/tasks')
            && (requete.postData() || '').includes(id)) reecritureFaite = true;
    });
    let retenus = 0, relaches = 0, reecritureAvantDepart = null;
    await page.route(url => url.pathname.endsWith('/rest/v1/tasks') && url.searchParams.get('id') === `eq.${id}`, async (route) => {
        if (route.request().method() !== 'DELETE') return route.fallback();
        retenus++;
        const debut = Date.now();
        while (!reecritureFaite && Date.now() - debut < 10_000) await new Promise(r => setTimeout(r, 50));
        reecritureAvantDepart = reecritureFaite;
        relaches++;
        await route.continue().catch(() => {});
    });

    page.once('dialog', (dialog) => dialog.accept());
    await barre.click({ button: 'right' });
    await page.locator('.context-menu-item', { hasText: 'Supprimer' }).click();
    await expect(page.locator('#toastContainer .toast', { hasText: 'Tâche supprimée' })).toBeVisible();
    await expect(barre).toHaveCount(0);

    /* DISCRIMINANT 2 — LE DELETE DE LA TÂCHE EST RETENU, une fois. Ferme
       « pas de course montée : le DELETE a filé, ou l'URL interceptée n'est
       pas la sienne ». */
    await expect.poll(() => retenus, { message: 'DELETE de la tâche retenu' }).toBe(1);

    await page.keyboard.press('Control+z');

    /* DISCRIMINANT 3 — L'ANNULATION A LIEU À L'ÉCRAN. Ferme « Ctrl+Z n'a
       rien fait (focus, fenêtre ouverte) : la base mesurerait une
       suppression jamais annulée ». Délai large : corrigée, l'annulation
       attend le DELETE retenu, jusqu'à la borne de 10 s. */
    await expect(page.locator('#toastContainer .toast', { hasText: 'Action annulée' }), 'annulation annoncée')
        .toBeVisible({ timeout: 25_000 });
    await expect(barre, 'tâche revenue à l\'écran').toBeVisible();

    /* DISCRIMINANT 4 — LE DELETE RETENU EST PARTI. Ferme « base lue avant que
       le DELETE ne l'atteigne : un vert prématuré ». enBase() attend en
       outre que toutes les écritures soient réglées. */
    await expect.poll(() => relaches, { message: 'DELETE retenu relâché', timeout: 15_000 }).toBe(1);

    // --- L'ASSERTION CENTRALE ---
    expect(await enBase(),
        `la tâche annulée n'est plus en base (réécriture de l'annulation finie avant le départ du DELETE : ${reecritureAvantDepart ? 'oui' : 'non'})`)
        .toBe(1);

    await deleteActiveProject(page);
});
