import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Export PDF des permis : la fenêtre s'ouvre, et le type d'un permis s'y
 * affiche comme du texte.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : le bouton « Export PDF » de la carte
 * des permis du Tableau de bord n'ouvre jamais rien dès qu'un permis
 * existe. _exportPermitsPDF calcule typeLabel et statusLabel dans la
 * boucle du tableau récapitulatif, puis les relit dans la boucle du
 * détail par permis, où ils n'existent pas : « ReferenceError: typeLabel
 * is not defined », avant window.open. L'utilisateur clique, et rien ne
 * se passe.
 *
 * LE SECOND DÉFAUT, DORMANT : le titre de chaque bloc de détail écrit le
 * type tel quel quand il est hors liste (PERMIT_TYPES[type] ||
 * { label: type }). Le type est un texte libre en base, que les éditeurs
 * écrivent. La fenêtre est remplie par document.write : rouvrir la
 * fenêtre sans échapper ce titre y ferait interpréter du balisage. Les
 * deux défauts se corrigent donc ensemble.
 *
 * Le test se garde d'écrire une charge active : le type hors liste porte
 * une balise inerte, <MOA>, et montrer qu'il n'arrive pas intact suffit.
 *
 * LE MONTAGE : un projet, deux permis ajoutés par le store, l'un de type
 * connu (PC), l'autre de type hors liste, comme en écrirait l'API ou un
 * import ; puis la carte des permis du Tableau de bord et son export.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : aucune fenêtre, donc aucun bloc de détail. Les
 * discriminants passent. */

test('l\'export PDF des permis s\'ouvre et affiche le type comme du texte', async ({ page }) => {
    const s = Date.now();
    const permisA = `Permis A ${s}`;
    const permisB = `Permis B ${s}`;
    const typeHorsListe = `Type <MOA> spécial ${s}`;

    await page.goto('index.html');
    await createProject(page, `E2E PermisPDF ${s}`);
    await page.evaluate(async ({ permisA, permisB, typeHorsListe }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        store.addTask({ name: permisA, startDate: '2027-01-04', endDate: '2027-04-02',
            isPermit: true, permitType: 'PC', permitStatus: 'draft' });
        store.addTask({ name: permisB, startDate: '2027-01-04', endDate: '2027-04-02',
            isPermit: true, permitType: typeHorsListe, permitStatus: 'draft' });
        await store.attendreEcritures();
    }, { permisA, permisB, typeHorsListe });

    await page.locator('#tabDashboard').click();

    /* DISCRIMINANT — LE TABLEAU DE BORD CONNAÎT LES DEUX PERMIS et propose
       leur export ; le type hors liste y est intact, la carte l'échappant
       déjà. Ferme « aucun permis n'est connu, et l'export n'a rien à
       montrer » et « le type est altéré avant l'export ». Passe avant comme
       après. */
    const ligneB = page.locator('tr.dashboard-permit-row', { hasText: permisB });
    await expect(page.locator('tr.dashboard-permit-row', { hasText: permisA }), 'permis A sur la carte').toHaveCount(1, { timeout: 10_000 });
    await expect(ligneB, 'permis B sur la carte').toHaveCount(1);
    await expect(ligneB, 'type hors liste intact sur la carte').toContainText(typeHorsListe);
    const bouton = page.locator('#dashboardPermitPdfBtn');
    await expect(bouton, 'bouton d\'export').toBeVisible();

    const fenetrePromise = page.waitForEvent('popup', { timeout: 10_000 }).catch(() => null);
    await bouton.click();
    const fenetre = await fenetrePromise;
    const titre = async (nom) => (fenetre
        ? (await fenetre.locator('.section-title', { hasText: nom }).first().textContent({ timeout: 10_000 }))?.trim() ?? null
        : null);
    const mesure = { fenetre: !!fenetre, detailA: await titre(permisA), detailB: await titre(permisB) };

    // --- L'ASSERTION CENTRALE ---
    expect(mesure, 'fenêtre d\'export et titres des blocs de détail').toEqual({
        fenetre: true,
        detailA: `${permisA} — Permis de construire`,
        detailB: `${permisB} — ${typeHorsListe}`,
    });

    await fenetre.close();
    await deleteActiveProject(page);
});
