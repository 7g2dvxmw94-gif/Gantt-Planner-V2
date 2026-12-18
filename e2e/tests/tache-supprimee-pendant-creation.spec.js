import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Persistance, décision du 16/12/2026 : une tâche supprimée pendant sa
 * création ne revient pas au rechargement.
 *
 * LE DÉFAUT : deux écritures en vol, sans ordre. addTask() envoie la
 * création de la tâche un instant après l'avoir ajoutée à l'écran
 * (setTimeout, puis upsertTask), sans que personne ne suive cette
 * écriture. deleteTask() envoie sa suppression aussitôt. Si la création
 * est encore en route, le serveur peut recevoir la suppression d'abord :
 * elle ne trouve rien ; la création arrive ensuite, et la tâche supprimée
 * réapparaît au rechargement suivant.
 *
 * Les projets ont déjà ce garde-fou (store.js, _projectWrites :
 * deleteProject() attend les écritures en vol du projet). Les tâches non :
 * deux implémentations d'une même règle qui divergent.
 *
 * POUR QUE LE ROUGE SOIT CERTAIN ET NON PROBABLE, le navigateur RETIENT
 * la création de la tâche jusqu'au départ de sa suppression. Une borne de
 * 10 s la relâche quoi qu'il arrive : corrigée, la suppression attend la
 * création, qui sans borne attendrait la suppression. Même montage
 * qu'annulation-suppression-en-vol.spec.js.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « la tâche supprimée n'est pas en base ». Les discriminants
 * passent. */

test('une tâche supprimée pendant sa création ne revient pas au rechargement', async ({ page }) => {
    const suffixe = Date.now();
    /* Nom sans accent : le corps de la requête est comparé tel quel. */
    const nomTache = `Tache ephemere ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E CourseTache ${suffixe}`);

    /* Le montage. La création : le premier POST sur tasks qui porte le nom
       de la tâche, retenu jusqu'au départ du DELETE de CETTE tâche, ou
       10 s. Un éventuel second POST de la même tâche passe : il ne fait
       que rendre la course plus nette. */
    let idTache = null;
    let suppressionPartie = false;
    page.on('request', (requete) => {
        const url = new URL(requete.url());
        if (idTache && requete.method() === 'DELETE' && url.pathname.endsWith('/rest/v1/tasks')
            && url.searchParams.get('id') === `eq.${idTache}`) suppressionPartie = true;
    });
    let retenus = 0, relaches = 0, suppressionAvantCreation = null;
    await page.route(url => url.pathname.endsWith('/rest/v1/tasks'), async (route) => {
        const requete = route.request();
        if (requete.method() !== 'POST' || retenus > 0 || !(requete.postData() || '').includes(nomTache)) return route.fallback();
        retenus++;
        const debut = Date.now();
        while (!suppressionPartie && Date.now() - debut < 10_000) await new Promise(r => setTimeout(r, 50));
        suppressionAvantCreation = suppressionPartie;
        relaches++;
        await route.fallback().catch(() => {});
    });

    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(nomTache);
    await page.locator('#taskStart').fill('2027-03-01');
    await page.locator('#taskEnd').fill('2027-03-03');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden({ timeout: 15_000 });
    const barre = page.locator('.gantt-bar[data-task-id]').filter({ hasText: nomTache });
    await expect(barre).toBeVisible({ timeout: 10_000 });
    const id = await barre.getAttribute('data-task-id');
    idTache = id;

    /* DISCRIMINANT 1 — LA CRÉATION EST RETENUE, une fois. Ferme « pas de
       course montée : la création a filé avant la suppression, ou l'URL
       interceptée n'est pas la sienne ». */
    await expect.poll(() => retenus, { message: 'création de la tâche retenue' }).toBe(1);

    page.once('dialog', (dialog) => dialog.accept());
    await barre.click({ button: 'right' });
    await page.locator('.context-menu-item', { hasText: 'Supprimer' }).click();

    /* DISCRIMINANT 2 — LA SUPPRESSION A LIEU À L'ÉCRAN. Ferme « rien n'a
       été supprimé : la base garderait une tâche jamais supprimée ». */
    await expect(page.locator('#toastContainer .toast', { hasText: 'Tâche supprimée' })).toBeVisible();
    await expect(barre).toHaveCount(0);

    /* DISCRIMINANT 3 — LA CRÉATION RETENUE EST PARTIE. Ferme « base lue
       avant que la création ne l'atteigne : un vert prématuré ». Délai
       large : corrigée, la suppression attend la création retenue,
       jusqu'à la borne de 10 s. */
    await expect.poll(() => relaches, { message: 'création retenue relâchée', timeout: 20_000 }).toBe(1);

    /** Lignes de la tâche en base, lues une fois toutes les écritures de
     *  l'application réglées : une lecture qui doublerait une écriture
     *  encore en vol ne prouverait rien. */
    const enBase = await page.evaluate(async (id) => {
        const base = document.baseURI;
        const { store } = await import(new URL('js/store.js', base).href);
        await store.attendreEcritures();
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { data, error } = await supabase.from('tasks').select('id').eq('id', id);
        if (error) throw new Error(error.message);
        return data.length;
    }, id);

    await deleteActiveProject(page);

    // --- L'ASSERTION CENTRALE ---
    expect(enBase,
        `la tâche supprimée n'est pas en base (suppression partie avant la création : ${suppressionAvantCreation ? 'oui' : 'non'})`)
        .toBe(0);
});
