import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Barre latérale, étape B1 : la navigation passe à gauche.
 *
 * LE BESOIN. Maquette validée le 15/12/2026 : une barre verticale
 * remplace l'en-tête et la rangée d'onglets. Elle porte le sélecteur de
 * projet, les six vues, les actions du projet et le compte ; à sa droite,
 * un rail porte les actions de la vue (Nouvelle tâche, Annuler, chemin
 * critique, zoom…). L'onglet actif fait corps avec le cadre du rail : il
 * s'étend jusqu'au bord de la partie colorée et prend le fond du cadre.
 * Sous 1 440 px la barre se replie d'elle-même (icônes seules) ; au-delà,
 * elle montre les libellés. Le nom du projet et la recherche passent
 * au-dessus du contenu : repliée, la barre ne les cache pas.
 *
 * L'ATTENDU, mesuré sur les boîtes à 1 600 × 900 puis à 1 280 × 720 :
 *   - les six onglets empilés (une seule abscisse, hauts croissants), à
 *     gauche du contenu ;
 *   - le rail entre la partie colorée et le contenu, ses boutons empilés ;
 *   - le sélecteur de projet dans la partie colorée ; le nom du projet et
 *     la recherche à droite de la barre, affichés aux deux largeurs ;
 *   - l'onglet actif jusqu'au bord droit de la partie colorée, du fond du
 *     cadre ;
 *   - libellés visibles à 1 600 px, masqués à 1 280 px, barre plus étroite.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « onglets empilés verticalement : une seule abscisse » (six
 * abscisses aujourd'hui). Les discriminants passent.
 *
 * ÉTAPE B3 : le fond de l'onglet actif passe à une pastille qui glisse.
 * Les assertions sur ce fond la mesurent désormais, elle ; rouge attendu
 * pour le commit de test de B3 : « une pastille sous l'onglet actif ». */

const ONGLETS = ['tabTimeline', 'tabBoard', 'tabResources', 'tabDashboard', 'tabCosts', 'tabWbs'];

const boite = (page, sel) => page.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { g: r.left, h: r.top, d: r.right, b: r.bottom, l: r.width };
});

test('la navigation passe dans une barre latérale : onglets empilés, rail d\'actions, contenu à droite', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('index.html');
    await waitForAppReady(page);
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });

    /* DISCRIMINANT 1 — LES SIX ONGLETS ET « NOUVELLE TÂCHE » SONT AFFICHÉS.
       Ferme « boîtes mesurées sur une page qui n'a pas démarré ». */
    for (const id of ONGLETS) await expect(page.locator(`#${id}`), `onglet ${id} affiché`).toBeVisible();
    await expect(page.locator('#addTaskBtn'), '« Nouvelle tâche » affiché').toBeVisible();

    /* DISCRIMINANT 2 — LA TIMELINE EST LA VUE ACTIVE. La vue active est
       relue des réglages du compte, partagé entre les tests : on l'épingle.
       Ferme « l'onglet actif mesuré n'est pas celui qu'on croit ». */
    await page.locator('#tabTimeline').click();
    await expect(page.locator('#tabTimeline'), 'Timeline sélectionnée').toHaveAttribute('aria-selected', 'true');

    const onglets = [];
    for (const id of ONGLETS) onglets.push(await boite(page, `#${id}`));
    const contenu = await boite(page, '#mainContent');

    // --- L'ASSERTION CENTRALE ---
    expect(new Set(onglets.map(o => Math.round(o.g))).size, 'onglets empilés verticalement : une seule abscisse').toBe(1);

    for (let i = 1; i < onglets.length; i++) {
        expect(onglets[i].h, `${ONGLETS[i]} sous ${ONGLETS[i - 1]}`).toBeGreaterThanOrEqual(onglets[i - 1].b - 1);
    }
    for (const [i, o] of onglets.entries()) {
        expect(o.d, `${ONGLETS[i]} à gauche du contenu`).toBeLessThanOrEqual(contenu.g + 1);
    }

    /* Le rail : entre la partie colorée et le contenu, boutons empilés. */
    const panneau = await boite(page, '.barre-panneau');
    const rail = await boite(page, '.toolbar-actions');
    expect(rail.g, 'le rail commence après la partie colorée').toBeGreaterThanOrEqual(panneau.d - 1);
    expect(rail.d, 'le rail finit avant le contenu').toBeLessThanOrEqual(contenu.g + 1);
    const annuler = await boite(page, '#undoBtn');
    const retablir = await boite(page, '#redoBtn');
    const critique = await boite(page, '#criticalPathBtn');
    expect(Math.round(retablir.g), 'Rétablir sous Annuler, même abscisse').toBe(Math.round(annuler.g));
    expect(retablir.h, 'Rétablir sous Annuler').toBeGreaterThanOrEqual(annuler.b - 1);
    expect(critique.h, 'Chemin critique sous Rétablir').toBeGreaterThanOrEqual(retablir.b - 1);

    /* Le sélecteur de projet, dans la partie colorée. */
    const selecteur = await boite(page, '.project-selector');
    expect(selecteur.g, 'sélecteur de projet dans la barre (gauche)').toBeGreaterThanOrEqual(panneau.g - 1);
    expect(selecteur.d, 'sélecteur de projet dans la barre (droite)').toBeLessThanOrEqual(panneau.d + 1);

    /* Le nom du projet et la recherche, au-dessus du contenu, à droite de
       la barre. */
    for (const sel of ['#projectName', '#searchInput']) {
        await expect(page.locator(sel), `${sel} affiché`).toBeVisible();
        expect((await boite(page, sel)).g, `${sel} à droite de la barre`).toBeGreaterThanOrEqual(contenu.g - 1);
    }

    /* L'onglet actif fait corps avec le cadre du rail. Depuis l'étape B3,
       ce fond est porté par une pastille unique, posée sous l'onglet actif,
       qui glisse d'une vue à l'autre (barre-pastille.spec.js) : on la
       mesure, elle, à la hauteur de l'onglet actif. */
    await expect(page.locator('.tabs .barre-pastille'), 'une pastille sous l\'onglet actif').toHaveCount(1);
    const actif = await boite(page, '#tabTimeline');
    const pastille = await boite(page, '.tabs .barre-pastille');
    expect(Math.round(pastille.h), 'la pastille à la hauteur de l\'onglet actif').toBe(Math.round(actif.h));
    expect(Math.round(pastille.d), 'la pastille va jusqu\'au bord de la partie colorée').toBe(Math.round(panneau.d));
    const fonds = await page.evaluate(() => ({
        pastille: getComputedStyle(document.querySelector('.tabs .barre-pastille')).backgroundColor,
        cadre: getComputedStyle(document.querySelector('.toolbar')).backgroundColor,
    }));
    expect(fonds.pastille, 'la pastille a le fond du cadre').toBe(fonds.cadre);

    /* Dépliée à 1 600 px : les libellés se lisent. */
    await expect(page.locator('#tabBoard span[data-i18n]'), 'libellé « Tableau » visible à 1 600 px').toBeVisible();
    const largeDepliee = panneau.l;

    /* Repliée à 1 280 px : icônes seules, barre plus étroite, toujours à
       gauche du contenu. */
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator('#tabBoard span[data-i18n]'), 'libellé « Tableau » masqué à 1 280 px').toBeHidden();
    await expect(page.locator('#tabBoard'), 'onglet Tableau toujours affiché à 1 280 px').toBeVisible();
    const replie = await boite(page, '.barre-panneau');
    expect(replie.l, 'barre plus étroite une fois repliée').toBeLessThan(largeDepliee - 100);
    const contenuReplie = await boite(page, '#mainContent');
    expect((await boite(page, '#tabBoard')).d, 'onglet à gauche du contenu, repliée').toBeLessThanOrEqual(contenuReplie.g + 1);

    /* Repliée, le nom du projet et la recherche restent affichés : ils ne
       sont pas dans la barre. */
    await expect(page.locator('#projectName'), 'nom du projet affiché, barre repliée').toBeVisible();
    await expect(page.locator('#searchInput'), 'recherche affichée, barre repliée').toBeVisible();
});
