import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Couvre TEST_PLAN.md § F2 (filtres) : en anglais, la valeur « tous » des
 * filtres reste en anglais, après « Reset » comme après une modification
 * du projet.
 *
 * LE DÉFAUT. À la construction de la barre, la valeur « tous » vient des
 * traductions : t('filter.all.m'), t('filter.all.f'). Deux autres endroits
 * l'écrivent en dur, en français (js/app.js) :
 * - _resetFilters remet 'Tous' au Statut et 'Toutes' aux trois autres ;
 * - _refreshPhaseFilter, qui reconstruit les cases de Phase à chaque
 *   modification du projet, leur passe 'Toutes' comme valeur « tous ».
 * Deux implémentations d'une même règle qui divergent.
 *
 * MESURÉ SUR LE BANC (main cdeac24), interface en anglais : au départ
 * « All » ×4 ; après une case cochée puis « Reset », « Tous », « Toutes »,
 * « Toutes », « Toutes » ; après une modification du projet, cocher puis
 * décocher une phase donne « Toutes ».
 *
 * La modification du projet est simulée par l'événement réel du store
 * (store._emit('change')) : l'écouteur de l'application reconstruit le
 * filtre Phase, sans que rien ne soit écrit dans la base partagée.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

test('en anglais, « Reset » et le filtre Phase gardent « All »', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('gantt_lang', 'en'));
    await page.goto('index.html');
    await waitForAppReady(page);

    const valeurs = () => page.evaluate(() => ['filterStatus', 'filterAssignee', 'filterPhase', 'filterPriority']
        .map(id => document.querySelector(`#${id} .filter-multi-toggle-text`).textContent));

    /* DISCRIMINANT 1 — L'INTERFACE EST EN ANGLAIS, ET LA CONSTRUCTION DE
       LA BARRE TRADUIT. Ferme « les valeurs attendues ne sont pas dans la
       langue affichée » : au départ, les quatre filtres disent « All ». */
    expect(await valeurs(), 'valeurs au départ').toEqual(['All', 'All', 'All', 'All']);

    /* DISCRIMINANT 2 — LA CASE COCHÉE A PRIS. Ferme « Reset n'avait rien
       à remettre » : le Statut affiche le libellé anglais de la case. */
    await page.locator('#filterStatus .filter-multi-toggle').click();
    const premiere = page.locator('#filterStatus .filter-multi-option').first();
    await premiere.locator('input[type="checkbox"]').check();
    const libelle = (await premiere.locator('span').textContent()).trim();
    expect(libelle, 'libellé de la case, en anglais').toBe('To do');
    expect((await valeurs())[0], 'Statut après la case cochée').toBe(libelle);
    await page.locator('.contenu-titre').click();

    await page.locator('.filter-reset-btn').click();
    const apresReset = await valeurs();

    await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        store._emit('change');
    });
    await page.locator('#filterPhase .filter-multi-toggle').click();
    const phase = page.locator('#filterPhase .filter-multi-option input[type="checkbox"]').first();
    await phase.check();
    await phase.uncheck();
    const phaseApresModification = (await valeurs())[2];

    // --- L'ASSERTION CENTRALE ---
    expect({ apresReset, phaseApresModification }, 'valeur « tous » des filtres, en anglais').toEqual({
        apresReset: ['All', 'All', 'All', 'All'],
        phaseApresModification: 'All',
    });
});
