import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Couvre TEST_PLAN.md § B1 (ligne 7) et § K1 : un enregistrement de tâche
 * qui échoue doit se voir.
 *
 * LE DÉFAUT : un invariant énoncé dans un module et démenti dans un autre.
 * L'en-tête du journal de synchronisation (utils.js, syncLog) le dit :
 * « Ce module donne un endroit UNIQUE et testable pour les tracer ». C'est
 * lui qui allume l'indicateur de la barre d'outils (#syncStatusBtn), avec
 * son badge et son panneau. Or store.js ne lui confie que l'historique et
 * deux migrations (8 appels). Les écritures des données elles-mêmes
 * s'arrêtent à console.error :
 *   - création, modification et suppression de tâche (« sync addTask »,
 *     « sync updateTask », « sync deleteTask ») ;
 *   - la réécriture d'une annulation (_synchroniserRestauration, echoue) ;
 *   - et 33 autres (projets, ressources, références, imports).
 * La console est invisible pour l'utilisateur. L'écran montre la tâche,
 * mais la base ne l'a pas, et le rechargement suivant la perd sans que
 * rien ne l'ait annoncé.
 *
 * L'ÉCHEC EST PROVOQUÉ, PAS ATTENDU : le navigateur répond lui-même à
 * l'écriture visée par une erreur 500 au format de PostgREST, avec un
 * message propre au test. Cette écriture-là n'atteint pas la base.
 *
 * Deux tests SÉPARÉS : une création, puis une annulation. Ce sont deux
 * chemins de code distincts (store.addTask, _synchroniserRestauration).
 * Réunis, le premier échec masquerait le second.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : 2 failed, chacun sur
 * l'assertion centrale « l'échec est consigné au journal de
 * synchronisation ». Les discriminants passent. */

/** Messages consignés au journal de synchronisation, celui qui alimente
 *  l'indicateur. */
const journal = (page) => page.evaluate(async () => {
    const { store } = await import(new URL('js/store.js', document.baseURI).href);
    return store.getSyncErrors().map(e => e.message);
});

/** Fait échouer, côté navigateur, les écritures de tâches (POST) dont le
 *  corps contient `marque`. Rend le compteur d'échecs servis. */
async function fairEchouer(page, marque, message) {
    const compte = { echecs: 0 };
    await page.route(url => url.pathname.endsWith('/rest/v1/tasks'), async (route) => {
        const requete = route.request();
        if (requete.method() !== 'POST' || !(requete.postData() || '').includes(marque)) return route.fallback();
        compte.echecs++;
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

async function creerTache(page, nom) {
    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(nom);
    await page.locator('#taskStart').fill('2026-12-07');
    await page.locator('#taskEnd').fill('2026-12-09');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden({ timeout: 15_000 });
    const barre = page.locator('.gantt-bar[data-task-id]').filter({ hasText: nom });
    await expect(barre).toBeVisible({ timeout: 10_000 });
    return barre;
}

test('une création de tâche que la base refuse allume l\'indicateur de synchronisation', async ({ page }) => {
    const suffixe = Date.now();
    const nomTache = `Tache refusee ${suffixe}`;
    const message = `Echec simule E2E creation ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E SynchroEchec ${suffixe}`);

    /* DISCRIMINANT 1 — L'INDICATEUR EST ÉTEINT AU DÉPART. Ferme « allumé
       par un incident antérieur : le voir allumé à la fin ne prouverait
       rien ». */
    await expect(page.locator('#syncStatusBtn'), 'indicateur éteint au départ').toBeHidden();

    const compte = await fairEchouer(page, nomTache, message);
    const barre = await creerTache(page, nomTache);

    /* DISCRIMINANT 2 — L'ÉCRITURE EST PARTIE ET A ÉCHOUÉ. Ferme « rien à
       signaler : l'écriture n'est jamais partie, ou l'URL interceptée n'est
       pas la sienne ». */
    await expect.poll(() => compte.echecs, { message: 'écriture de la tâche refusée' }).toBeGreaterThan(0);

    /* DISCRIMINANT 3 — LE TRAVAIL LOCAL CONTINUE. Ferme « la création a
       échoué à l'écran » : l'en-tête du journal veut que l'action
       principale continue malgré l'échec, et le test ne doit pas l'exiger
       autrement. */
    await expect(barre, 'tâche toujours à l\'écran').toBeVisible();

    // --- L'ASSERTION CENTRALE ---
    await expect.poll(() => journal(page), {
        message: 'l\'échec est consigné au journal de synchronisation',
        timeout: 10_000,
    }).toContain(message);

    await expect(page.locator('#syncStatusBtn'), 'indicateur allumé').toBeVisible();
    await expect(page.locator('#syncStatusBadge'), 'badge affiché').toBeVisible();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await deleteActiveProject(page);
});

test('une annulation dont la réécriture échoue allume l\'indicateur de synchronisation', async ({ page }) => {
    const suffixe = Date.now();
    const nomTache = `Tache annulee ${suffixe}`;
    const message = `Echec simule E2E annulation ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E SynchroEchecAnnul ${suffixe}`);
    const barre = await creerTache(page, nomTache);
    const id = await barre.getAttribute('data-task-id');

    const reglerEcritures = () => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.attendreEcritures();
    });
    await reglerEcritures();

    page.once('dialog', (dialog) => dialog.accept());
    await barre.click({ button: 'right' });
    await page.locator('.context-menu-item', { hasText: 'Supprimer' }).click();
    await expect(page.locator('#toastContainer .toast', { hasText: 'Tâche supprimée' })).toBeVisible();
    await expect(barre).toHaveCount(0);
    await reglerEcritures();

    /* DISCRIMINANT 1 — L'INDICATEUR EST ÉTEINT AVANT L'ANNULATION. Ferme
       « allumé par la création ou la suppression : le voir allumé à la fin
       ne prouverait rien ». */
    await expect(page.locator('#syncStatusBtn'), 'indicateur éteint avant l\'annulation').toBeHidden();

    // La réécriture de l'annulation : un POST sur tasks qui porte l'id.
    const compte = await fairEchouer(page, id, message);
    await page.keyboard.press('Control+z');

    /* DISCRIMINANT 2 — L'ANNULATION A LIEU ET SA SYNCHRONISATION EST
       TERMINÉE : « Action annulée » ne paraît qu'après elle. Ferme
       « Ctrl+Z n'a rien fait (focus) » et « journal lu trop tôt ». */
    await expect(page.locator('#toastContainer .toast', { hasText: 'Action annulée' }), 'annulation annoncée')
        .toBeVisible({ timeout: 15_000 });
    await expect(barre, 'tâche revenue à l\'écran').toBeVisible();

    /* DISCRIMINANT 3 — LA RÉÉCRITURE EST PARTIE ET A ÉCHOUÉ. Ferme « rien
       à signaler : la réécriture n'est jamais partie, ou l'URL interceptée
       n'est pas la sienne ». */
    expect(compte.echecs, 'réécriture de l\'annulation refusée').toBeGreaterThan(0);

    // --- L'ASSERTION CENTRALE ---
    await expect.poll(() => journal(page), {
        message: 'l\'échec est consigné au journal de synchronisation',
        timeout: 10_000,
    }).toContain(message);

    await expect(page.locator('#syncStatusBtn'), 'indicateur allumé').toBeVisible();
    await expect(page.locator('#syncStatusBadge'), 'badge affiché').toBeVisible();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await deleteActiveProject(page);
});
