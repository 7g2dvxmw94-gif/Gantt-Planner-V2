import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';
import { snapshotCustomization } from '../cleanup.js';

/* Calendrier par projet, C2 : les Paramètres éditent le calendrier du
 * PROJET actif.
 *
 * LE BESOIN : depuis C1, le moteur lit le calendrier du projet actif, mais
 * aucun écran ne permettait d'en donner un au projet : la section
 * « Calendrier de travail » n'éditait que celui du compte.
 *
 * LA RÈGLE : en tête de la section, un choix « Ce projet » (par défaut,
 * quand on peut modifier le projet) / « Calendrier par défaut des nouveaux
 * projets » (celui du compte). Les jours, fériés et jours chômés affichés
 * et modifiés sont ceux de la cible choisie. « Annuler » remet le
 * calendrier du projet tel qu'à l'ouverture.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « choix Ce projet dans la section calendrier ». Les
 * discriminants passent. */

const SAMEDI = '.calendar-day-btn[data-day="6"]';
const toastReglages = (page) => page.locator('#toastContainer .toast', { hasText: 'Réglages enregistrés' });

const etat = (page) => page.evaluate(async () => {
    const { store } = await import(new URL('js/store.js', document.baseURI).href);
    return {
        projet: store.getActiveProject()?.calendar?.workingDays ?? null,
        compte: store.getSettings().customization?.calendar?.workingDays ?? [1, 2, 3, 4, 5],
    };
});

async function ouvrirOngletGeneral(page) {
    await page.locator('#settingsBtn').click();
    await page.locator('.settings-tab[data-tab="general"]').click();
    await expect(page.locator('#settingsWorkingDays')).toBeVisible();
}

test('les Paramètres éditent le calendrier du projet actif, sans toucher à celui du compte', async ({ page }) => {
    const nomProjet = `E2E CalendrierParametres ${Date.now()}`;

    await page.goto('index.html');
    await waitForAppReady(page);
    await snapshotCustomization(page);
    await createProject(page, nomProjet);

    /* DISCRIMINANT — LE SAMEDI EST CHÔMÉ AU COMPTE ET AU PROJET NEUF (qui
       naît avec une copie du calendrier du compte, C3). Ferme « le samedi
       était déjà ouvré » (compte partagé). */
    const avant = await etat(page);
    expect(avant.compte, 'samedi chômé au calendrier du compte').not.toContain(6);
    expect(avant.projet ?? [], 'samedi chômé au calendrier du projet neuf').not.toContain(6);

    await ouvrirOngletGeneral(page);

    // --- L'ASSERTION CENTRALE ---
    await expect(page.locator('#settingsCalCibleProjet'), 'choix Ce projet dans la section calendrier').toHaveCount(1);
    await expect(page.locator('#settingsCalCibleProjet'), 'Ce projet est choisi par défaut').toBeChecked();
    await expect(page.locator('label[for="settingsCalCibleCompte"]'), 'l\'autre choix est le calendrier par défaut')
        .toContainText('Calendrier par défaut des nouveaux projets');

    /* Ouvrir le samedi pour CE PROJET, puis enregistrer. */
    await expect(page.locator(SAMEDI)).not.toHaveClass(/active/);
    await page.locator(SAMEDI).click();
    await expect(page.locator(SAMEDI)).toHaveClass(/active/);
    await page.locator('#settingsSaveBtn').click();
    await expect(toastReglages(page)).toBeVisible();

    const apres = await etat(page);
    expect(apres.projet, 'le projet ouvre le samedi').toEqual([1, 2, 3, 4, 5, 6]);
    expect(apres.compte, 'le calendrier du compte est inchangé').toEqual(avant.compte);

    /* Relu après rechargement. */
    await page.reload();
    await waitForAppReady(page);
    await expect.poll(async () => (await etat(page)).projet, { message: 'calendrier du projet relu de la base' })
        .toEqual([1, 2, 3, 4, 5, 6]);

    /* L'autre choix montre le calendrier du compte : samedi chômé. */
    await ouvrirOngletGeneral(page);
    await expect(page.locator(SAMEDI), 'Ce projet : samedi ouvré').toHaveClass(/active/);
    await page.locator('#settingsCalCibleCompte').check();
    await expect(page.locator(SAMEDI), 'calendrier par défaut : samedi chômé').not.toHaveClass(/active/);

    /* « Annuler » remet le calendrier du projet tel qu'à l'ouverture. */
    await page.locator('#settingsCalCibleProjet').check();
    await page.locator(SAMEDI).click();
    await expect(page.locator(SAMEDI)).not.toHaveClass(/active/);
    await page.locator('#settingsCancelBtn').click();
    await expect.poll(async () => (await etat(page)).projet, { message: 'Annuler rétablit le calendrier du projet' })
        .toEqual([1, 2, 3, 4, 5, 6]);

    await deleteActiveProject(page);
});
