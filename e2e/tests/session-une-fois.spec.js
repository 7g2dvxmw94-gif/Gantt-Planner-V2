import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';

/* Performance, décision du 16/12/2026 : la session est vérifiée auprès du
 * serveur une fois, et non avant chaque enregistrement.
 *
 * LE DÉFAUT. auth.getUser() (js/auth.js) redemande l'utilisateur au
 * serveur à chaque appel : un aller-retour GET /auth/v1/user, mesuré
 * jusqu'à 4,5 s en intégration continue. Le store l'appelle avant ses
 * écritures, et app-session.js le rappelle à chaque modification du
 * projet pour afficher l'e-mail. La base vérifie de toute façon le jeton
 * à chaque requête (règles d'accès) : ces vérifications répétées ne
 * protègent rien, elles retardent chaque enregistrement.
 *
 * MESURÉ SUR LE BANC (main cdeac24) : 6 GET /auth/v1/user au démarrage,
 * puis 6 pendant trois créations de tâche, soit 2 par création.
 *
 * LA RÈGLE : une fois l'utilisateur vérifié, créer des tâches ne redemande
 * plus « qui est connecté ? » au serveur.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : des GET /auth/v1/user pendant les trois créations (6 sur le
 * banc). Les discriminants passent. */

test('créer des tâches ne redemande pas l\'utilisateur au serveur', async ({ page }) => {
    const demandes = [];
    const ecrituresTaches = [];
    page.on('request', (r) => {
        if (r.method() === 'GET' && new URL(r.url()).pathname.endsWith('/auth/v1/user')) demandes.push(r.url());
    });
    page.on('response', (r) => {
        if (r.request().method() === 'POST' && /\/rest\/v1\/tasks$/.test(new URL(r.url()).pathname)) {
            ecrituresTaches.push(r.status());
        }
    });

    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E SessionUneFois ${Date.now()}`);

    /* DISCRIMINANT 1 — L'INSTRUMENT VOIT LES DEMANDES. Au démarrage,
       l'utilisateur est vérifié au moins une fois, avant comme après le
       correctif. Ferme « le motif d'URL ne correspond à rien, et le
       compteur reste à zéro quoi qu'il arrive ». */
    expect(demandes.length, 'GET /auth/v1/user au démarrage').toBeGreaterThanOrEqual(1);

    demandes.length = 0;
    ecrituresTaches.length = 0;
    for (let i = 1; i <= 3; i++) {
        await page.locator('#addTaskBtn').click();
        await page.locator('#taskName').fill(`Sonde de session ${i}`);
        await page.locator('#taskStart').fill(`2027-02-0${i}`);
        await page.locator('#taskEnd').fill(`2027-02-1${i}`);
        await page.getByRole('button', { name: 'Créer' }).click();
        await expect(page.locator('#taskModalOverlay')).toBeHidden();
    }

    /* DISCRIMINANT 2 — LES TROIS TÂCHES ONT ÉTÉ ÉCRITES. Ferme « aucune
       écriture n'est partie, donc aucune vérification non plus ». */
    await expect.poll(() => ecrituresTaches.length, { timeout: 20_000 }).toBe(3);
    expect(ecrituresTaches.map(s => s >= 200 && s < 300), 'POST /rest/v1/tasks réussis')
        .toEqual([true, true, true]);
    const pendantLesCreations = demandes.length;

    await deleteActiveProject(page);

    // --- L'ASSERTION CENTRALE ---
    expect(pendantLesCreations, 'GET /auth/v1/user pendant trois créations de tâche').toBe(0);
});
