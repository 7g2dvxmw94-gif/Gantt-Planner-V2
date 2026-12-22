import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Couvre TEST_PLAN.md § B2 (ligne 10) : une sous-tâche créée juste après
 * sa phase est enregistrée, même si la phase tarde à l'être.
 *
 * LE DÉFAUT : deux écritures en vol, sans ordre (même forme que #222 et
 * #225). addTask() envoie l'écriture d'une tâche un instant après l'avoir
 * affichée, sans attendre celle de sa phase. La phase part deux fois : à
 * sa création, puis pour recalculer ses dates quand la sous-tâche arrive.
 * Si ses écritures sont encore en route, la sous-tâche peut atteindre la
 * base la première. Or tasks.parent_id référence tasks(id)
 * (tasks_parent_id_fkey, lu dans la base) : la base refuse la sous-tâche,
 * qui disparaît au rechargement suivant.
 *
 * MESURÉ AU BANC (main 65747d0) : écritures de la phase retenues à 570 et
 * 1 330 ms, sous-tâche partie à 1 342 ms, phase relâchée à 3 571 ms.
 *
 * POUR QUE LE ROUGE SOIT CERTAIN ET NON PROBABLE, le navigateur RETIENT
 * toutes les écritures de la phase jusqu'à ce que celle de la sous-tâche
 * ait reçu sa réponse. Une borne de 10 s les relâche quoi qu'il arrive :
 * corrigée, la sous-tâche attend sa phase, qui sans borne l'attendrait.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « la sous-tâche est en base ». Les discriminants passent. */

test('une sous-tâche créée juste après sa phase est enregistrée', async ({ page }) => {
    const s = Date.now();
    const nomPhase = `Phase en vol ${s}`;
    const nomEnfant = `Sous-tache en vol ${s}`;

    await page.goto('index.html');
    await createProject(page, `E2E SousTacheEnVol ${s}`);

    /* Le montage. Les écritures de la phase : des POST sur tasks qui
       portent son nom. Elles sont retenues jusqu'à la réponse de
       l'écriture de la sous-tâche (POST qui porte son nom), ou 10 s. */
    let reponseEnfant = false, enfantAvantPhase = null;
    const estEcritureEnfant = (requete) => requete.method() === 'POST'
        && new URL(requete.url()).pathname.endsWith('/rest/v1/tasks')
        && (requete.postData() || '').includes(nomEnfant);
    page.on('requestfinished', (requete) => { if (estEcritureEnfant(requete)) reponseEnfant = true; });
    page.on('requestfailed', (requete) => { if (estEcritureEnfant(requete)) reponseEnfant = true; });
    let retenues = 0, relachees = 0;
    await page.route(url => url.pathname.endsWith('/rest/v1/tasks'), async (route) => {
        const requete = route.request();
        if (requete.method() !== 'POST' || !(requete.postData() || '').includes(nomPhase)) return route.fallback();
        retenues++;
        const debut = Date.now();
        while (!reponseEnfant && Date.now() - debut < 10_000) await new Promise(r => setTimeout(r, 50));
        if (enfantAvantPhase === null) enfantAvantPhase = reponseEnfant;
        relachees++;
        await route.fallback().catch(() => {});
    });

    // La phase…
    await page.locator('#addTaskBtn').click();
    await page.locator('.type-switcher-btn[data-type="phase"]').click();
    await page.locator('#taskName').fill(nomPhase);
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden();

    /* DISCRIMINANT 1 — L'ÉCRITURE DE LA PHASE EST RETENUE. Ferme « pas de
       course montée : l'écriture a filé, ou l'URL interceptée n'est pas la
       sienne ». */
    await expect.poll(() => retenues, { message: 'écriture de la phase retenue' }).toBeGreaterThan(0);

    // … puis aussitôt sa sous-tâche.
    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(nomEnfant);
    await page.locator('#taskStart').fill('2027-03-01');
    await page.locator('#taskEnd').fill('2027-03-03');
    await page.locator('#taskParent').selectOption({ label: nomPhase });
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden({ timeout: 15_000 });
    const barre = page.locator('.gantt-bar[data-task-id]').filter({ hasText: nomEnfant });

    /* DISCRIMINANT 2 — LA SOUS-TÂCHE EST CRÉÉE À L'ÉCRAN. Ferme « absente
       de la base parce que jamais créée ». */
    await expect(barre, 'sous-tâche affichée').toBeVisible({ timeout: 10_000 });
    const idEnfant = await barre.getAttribute('data-task-id');

    /* DISCRIMINANT 3 — TOUTES LES ÉCRITURES RETENUES SONT PARTIES, et les
       écritures de l'application sont réglées. Ferme « base lue avant que
       la phase ou la sous-tâche ne l'atteigne ». */
    await expect.poll(() => relachees === retenues && relachees > 0,
        { message: 'écritures de la phase relâchées', timeout: 15_000 }).toBe(true);
    const enBase = await page.evaluate(async (id) => {
        const base = document.baseURI;
        const { store } = await import(new URL('js/store.js', base).href);
        await store.attendreEcritures();
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { data, error } = await supabase.from('tasks').select('id').eq('id', id);
        if (error) throw new Error(error.message);
        return data.length;
    }, idEnfant);

    // --- L'ASSERTION CENTRALE ---
    expect(enBase, `la sous-tâche est en base (réponse de la sous-tâche avant le départ de la phase : ${enfantAvantPhase ? 'oui' : 'non'})`)
        .toBe(1);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await deleteActiveProject(page);
});
