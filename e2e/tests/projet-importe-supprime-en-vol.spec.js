import { test, expect } from '../fixtures.js';
import { createProject } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Couvre TEST_PLAN.md § A5 (ligne 6) : un projet importé, supprimé
 * aussitôt, n'est plus en base.
 *
 * LE DÉFAUT : un invariant énoncé et démenti. deleteProject() attend « les
 * écritures de ce projet encore en vol » (_projectWrites), et son
 * commentaire assure que le garde-fou « couvre aussi ceux qui oublieraient
 * d'attendre leur écriture ». Mais seul updateProject() inscrit son
 * écriture dans _projectWrites. _upsertProjectGuarded(), par où passent la
 * création, la duplication et les imports, ne le fait pas. Un projet
 * importé devient le projet actif avant que sa ligne n'atteigne la base :
 * le supprimer aussitôt envoie delete_project avant upsert_project. La
 * base répond « Permission denied » (la ligne n'existe pas encore), puis
 * la création arrive, et le projet reste en base. Avant #226, le refus
 * était avalé : « Projet supprimé » s'affichait, et le projet revenait au
 * rechargement suivant.
 *
 * TROUVÉ PAR LA CI : run 51154527729 (main 94ac974), ligne flaky
 * d'import-json.spec.js:11. Trace lue : upsert_project de la copie
 * importée parti à 32,177 s (1 312 ms), delete_project parti à 32,281 s,
 * réponse 400 P0001 « Permission denied ».
 *
 * POUR QUE LE ROUGE SOIT CERTAIN ET NON PROBABLE, le navigateur RETIENT
 * l'écriture du projet importé jusqu'à la réponse de sa suppression. Une
 * borne de 10 s la relâche quoi qu'il arrive : corrigée, la suppression
 * attend l'écriture, qui l'attendrait sans borne.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « le projet importé n'est plus en base ». Les discriminants
 * passent. */

test('un projet importé, supprimé aussitôt, n\'est plus en base', async ({ page }) => {
    const s = Date.now();
    const nom = `E2E ImportSupprime ${s}`;
    const charge = {
        project: { id: 'jeu-projet', name: nom, description: '' },
        tasks: [{
            id: 'jeu-tache', name: `Tache importee ${s}`, description: '',
            startDate: '2026-06-01', endDate: '2026-06-05', progress: 0, priority: 'medium',
            status: 'todo', color: '#6366F1', order: 0, parentId: null, isMilestone: false,
            isPhase: false, isPermit: false, assignees: [], dependencies: [],
        }],
        resources: [],
    };

    await page.goto('index.html');
    /* Un projet de plus : le sélecteur ne propose « Supprimer » qu'à partir
       de deux projets, quel que soit l'état du compte. */
    await createProject(page, `E2E Socle ${s}`);

    /* Le montage. L'écriture du projet importé : un POST sur
       rpc/upsert_project qui porte son nom. Elle est retenue jusqu'à la
       réponse de la suppression (POST sur rpc/delete_project), ou 10 s. */
    const estSuppression = (requete) => requete.method() === 'POST'
        && new URL(requete.url()).pathname.endsWith('/rest/v1/rpc/delete_project');
    const estEcritureImport = (requete) => requete.method() === 'POST'
        && new URL(requete.url()).pathname.endsWith('/rest/v1/rpc/upsert_project')
        && (requete.postData() || '').includes(nom);
    let suppressionRepondue = false, statutSuppression = null, ecrituresRepondues = 0;
    page.on('requestfinished', async (requete) => {
        if (estEcritureImport(requete)) ecrituresRepondues++;
        if (!estSuppression(requete)) return;
        statutSuppression = (await requete.response())?.status() ?? null;
        suppressionRepondue = true;
    });
    page.on('requestfailed', (requete) => {
        if (estEcritureImport(requete)) ecrituresRepondues++;
        if (estSuppression(requete)) suppressionRepondue = true;
    });
    let retenues = 0;
    await page.route(url => url.pathname.endsWith('/rest/v1/rpc/upsert_project'), async (route) => {
        if (!estEcritureImport(route.request())) return route.fallback();
        retenues++;
        const debut = Date.now();
        while (!suppressionRepondue && Date.now() - debut < 10_000) await new Promise(r => setTimeout(r, 50));
        await route.fallback().catch(() => {});
    });

    const choix = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await choix).setFiles({
        name: 'import.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(charge)),
    });

    /* Le projet importé devient le projet actif dès l'import, avant la fin
       de son écriture. */
    await expect.poll(() => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getActiveProject()?.name ?? null;
    }), { message: 'projet importé actif', timeout: 15_000 }).toBe(nom);
    const idProjet = await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getActiveProject().id;
    });
    trackProject(page, idProjet);

    /* DISCRIMINANT 1 — L'ÉCRITURE DU PROJET IMPORTÉ EST RETENUE. Ferme
       « pas de course montée : l'écriture a filé, ou l'URL interceptée
       n'est pas la sienne ». */
    await expect.poll(() => retenues, { message: 'écriture du projet importé retenue' }).toBeGreaterThan(0);

    // Supprimer aussitôt le projet actif, par l'interface.
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('.project-selector').click();
    await page.locator('button.project-dropdown-item.danger').click();

    /* DISCRIMINANT 2 — LA SUPPRESSION ET L'ÉCRITURE RETENUE ONT REÇU LEUR
       RÉPONSE. Ferme « base lue avant que l'une ou l'autre ne l'atteigne ».
       Délai large : corrigée, la suppression attend l'écriture retenue,
       jusqu'à la borne de 10 s. */
    await expect.poll(() => suppressionRepondue && ecrituresRepondues === retenues,
        { message: 'suppression et écriture du projet importé répondues', timeout: 25_000 }).toBe(true);
    const enBase = await page.evaluate(async (id) => {
        const base = document.baseURI;
        const { store } = await import(new URL('js/store.js', base).href);
        await store.attendreEcritures();
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { data, error } = await supabase.from('projects').select('id').eq('id', id);
        if (error) throw new Error(error.message);
        return data.length;
    }, idProjet);

    // --- L'ASSERTION CENTRALE ---
    expect(enBase, `le projet importé n'est plus en base (réponse de la suppression : ${statutSuppression})`).toBe(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
});
