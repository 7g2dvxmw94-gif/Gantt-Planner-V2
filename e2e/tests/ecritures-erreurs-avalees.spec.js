import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* Couvre TEST_PLAN.md § A5 (ligne 5) et § B9 (ligne 6) : une suppression
 * que la base refuse ne passe pas pour faite.
 *
 * LE DÉFAUT : des écritures qui avalent leur erreur. Dans
 * supabase-store.js, dix méthodes font `if (error) console.error(...)`
 * sans lever : deleteProject, deleteTask, deleteResource, upsertBaseline,
 * upsertUserSettings, syncTaskAssignees, logHistory, notifyTaskDeleted,
 * notifyProjectShared, addProjectMember. Deux autres n'examinent même pas
 * l'erreur (markNotificationRead, deleteNotification), et
 * syncTaskAssignees ignore celle de sa suppression. Leurs appelants n'en
 * savent rien.
 *   - store.deleteProject() promet le contraire dans son propre
 *     commentaire : son contrat « PROPAGE l'échec pour que l'appelant
 *     puisse le signaler ». L'appelant (app.js) a bien son toast
 *     d'erreur ; il ne s'affiche jamais, et « Projet supprimé » paraît sur
 *     une suppression refusée.
 *   - store.deleteTask() confie l'échec au journal de synchronisation,
 *     qui allume l'indicateur de la barre d'outils. Il ne reçoit jamais
 *     rien.
 *
 * L'ÉCHEC EST PROVOQUÉ : le navigateur répond lui-même à l'écriture visée
 * par une erreur 500 au format de PostgREST, avec un message propre au
 * test. Seule la PREMIÈRE requête visée est refusée : le nettoyage de fin
 * de test, s'il passe par la même requête, doit aboutir.
 *
 * Deux tests SÉPARÉS : un projet, une tâche. Réunis, le premier échec
 * masquerait le second.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : 2 failed, chacun sur son
 * assertion centrale. Les discriminants passent. */

/** Refuse la première requête `methode` sur `chemin` dont le corps ou
 *  l'URL porte `marque`, par une erreur 500 au format PostgREST. Rend le
 *  compteur de refus. */
async function refuserUneFois(page, { chemin, methode, marque, message }) {
    const compte = { refus: 0 };
    await page.route(url => url.pathname.endsWith(chemin), async (route) => {
        const requete = route.request();
        const porte = (requete.postData() || '').includes(marque) || requete.url().includes(marque);
        if (requete.method() !== methode || !porte || compte.refus > 0) return route.fallback();
        compte.refus++;
        /* L'en-tête CORS est nécessaire : sans lui, le navigateur masque la
           réponse, et l'erreur lue serait « Failed to fetch » au lieu du
           message du test. */
        await route.fulfill({
            status: 500,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify({ code: 'XX000', message, details: null, hint: null }),
        });
    });
    return compte;
}

test('une suppression de projet que la base refuse n\'est pas annoncée comme faite', async ({ page }) => {
    const suffixe = Date.now();
    const message = `Echec simule E2E suppression projet ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E SupprRefusee ${suffixe}`);
    const idProjet = await trackActiveProject(page);

    const compte = await refuserUneFois(page, {
        chemin: '/rest/v1/rpc/delete_project', methode: 'POST', marque: idProjet, message,
    });

    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('.project-selector').click();
    await page.locator('button.project-dropdown-item.danger').click();

    /* DISCRIMINANT — LA SUPPRESSION EST PARTIE ET A ÉTÉ REFUSÉE. Ferme
       « rien à signaler : la requête n'est jamais partie, ou l'URL
       interceptée n'est pas la sienne ». */
    await expect.poll(() => compte.refus, { message: 'suppression du projet refusée' }).toBe(1);

    // --- L'ASSERTION CENTRALE ---
    await expect(page.locator('#toastContainer .toast', { hasText: message }),
        'le refus de la base est annoncé').toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#toastContainer .toast', { hasText: 'Projet supprimé' }),
        'aucun succès annoncé').toHaveCount(0);

    // Le projet est toujours en base : le filet de fin de test le supprime.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('une suppression de tâche que la base refuse allume l\'indicateur de synchronisation', async ({ page }) => {
    const suffixe = Date.now();
    const nomTache = `Tache non supprimee ${suffixe}`;
    const message = `Echec simule E2E suppression tache ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E SupprTacheRefusee ${suffixe}`);

    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(nomTache);
    await page.locator('#taskStart').fill('2026-12-07');
    await page.locator('#taskEnd').fill('2026-12-09');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden({ timeout: 15_000 });
    const barre = page.locator('.gantt-bar[data-task-id]').filter({ hasText: nomTache });
    await expect(barre).toBeVisible({ timeout: 10_000 });
    const id = await barre.getAttribute('data-task-id');

    /* DISCRIMINANT 1 — L'INDICATEUR EST ÉTEINT AVANT LA SUPPRESSION. Ferme
       « allumé par un incident antérieur : le voir allumé à la fin ne
       prouverait rien ». */
    await expect(page.locator('#syncStatusBtn'), 'indicateur éteint avant la suppression').toBeHidden();

    const compte = await refuserUneFois(page, {
        chemin: '/rest/v1/tasks', methode: 'DELETE', marque: `id=eq.${id}`, message,
    });

    page.once('dialog', (dialog) => dialog.accept());
    await barre.click({ button: 'right' });
    await page.locator('.context-menu-item', { hasText: 'Supprimer' }).click();
    await expect(barre).toHaveCount(0);

    /* DISCRIMINANT 2 — LA SUPPRESSION EST PARTIE ET A ÉTÉ REFUSÉE. Ferme
       « rien à signaler : le DELETE n'est jamais parti, ou l'URL
       interceptée n'est pas la sienne ». */
    await expect.poll(() => compte.refus, { message: 'suppression de la tâche refusée' }).toBe(1);

    // --- L'ASSERTION CENTRALE ---
    await expect.poll(() => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getSyncErrors().map(e => e.message);
    }), { message: 'l\'échec est consigné au journal de synchronisation', timeout: 10_000 }).toContain(message);

    await expect(page.locator('#syncStatusBtn'), 'indicateur allumé').toBeVisible();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await deleteActiveProject(page);
});
