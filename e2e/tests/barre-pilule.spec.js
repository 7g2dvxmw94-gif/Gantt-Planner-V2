import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Barre latérale, étape B4 : sur téléphone, la navigation des vues devient
 * une pilule.
 *
 * LE BESOIN. Maquette validée le 15/12/2026 : sous 769 px, les vues sont
 * dans une pilule indigo qui flotte au-dessus du bas de l'écran, icônes
 * seules, et un cercle blanc glisse sous la vue active. Aujourd'hui, c'est
 * une bande blanche collée au bas de l'écran, icônes et libellés.
 *
 * L'ATTENDU, à 375 × 740 :
 *   - la navigation du bas a le dégradé indigo de la barre, arrondie, et
 *     détachée des bords et du bas de l'écran ;
 *   - icônes seules : les libellés sont masqués, chaque bouton garde son
 *     nom (« Vue Tableau ») ;
 *   - un seul cercle, sous le bouton de la vue active ; au clic sur
 *     Tableau, le même cercle (témoin posé sur l'élément) le rejoint, son
 *     déplacement animé ;
 *   - .active posé tour à tour sur chaque bouton : le cercle est dessous,
 *     à 375 px puis à 320 px, sans sortir de la pilule.
 * Que la navigation ne déborde pas à 320, 360 et 375 px, avec un bouton
 * par vue, wbs-organigramme.spec.js le garde déjà.
 *
 * Le test épingle la Timeline au départ, et la remet à la fin.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « la navigation du bas a le dégradé indigo de la barre » (fond
 * blanc uni aujourd'hui). Les discriminants passent. */

const boite = (page, sel) => page.locator(sel).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { g: r.left, d: r.right, h: r.top, b: r.bottom, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
});
const SANS_TRANSITION = '*,*::before,*::after{transition:none!important;animation:none!important}';

test('sur téléphone, les vues sont dans une pilule, et un cercle glisse sous la vue active', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto('index.html');
    await waitForAppReady(page);

    /* DISCRIMINANT 1 — C'EST BIEN L'AFFICHAGE TÉLÉPHONE : navigation du bas
       visible, onglets de la barre masqués. Ferme « mesures prises sur
       l'affichage de bureau ». */
    await expect(page.locator('.mobile-nav'), 'navigation du bas visible').toBeVisible();
    await expect(page.locator('.tabs[role="tablist"]'), 'onglets de la barre masqués').toBeHidden();

    /* DISCRIMINANT 2 — LA TIMELINE EST LA VUE ACTIVE. Ferme « le cercle est
       mesuré sous un autre bouton que celui qu'on croit ». */
    const timeline = page.locator('.mobile-nav-item[data-view="timeline"]');
    await timeline.click();
    await expect(timeline, 'Timeline active').toHaveClass(/\bactive\b/);

    try {
        // --- L'ASSERTION CENTRALE ---
        const pilule = await page.locator('.mobile-nav').evaluate((el) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return { g: r.left, d: r.right, b: r.bottom, rayon: parseFloat(s.borderTopLeftRadius), fond: s.backgroundImage };
        });
        expect(pilule.fond, 'la navigation du bas a le dégradé indigo de la barre').toContain('linear-gradient');
        expect(pilule.rayon, 'arrondie en pilule').toBeGreaterThanOrEqual(24);
        expect(pilule.g, 'détachée du bord gauche').toBeGreaterThanOrEqual(8);
        expect(375 - pilule.d, 'détachée du bord droit').toBeGreaterThanOrEqual(8);
        expect(740 - pilule.b, 'détachée du bas de l\'écran').toBeGreaterThanOrEqual(8);

        await expect(page.locator('.mobile-nav-item[data-view="board"] span'), 'libellé masqué, icône seule').toBeHidden();
        await expect(page.getByRole('button', { name: 'Vue Tableau' }), 'le bouton garde son nom').toBeVisible();

        const cercle = page.locator('.mobile-nav-items .mobile-nav-cercle');
        await expect(cercle, 'un seul cercle dans la pilule').toHaveCount(1);
        await expect.poll(async () => Math.abs((await boite(page, '.mobile-nav-cercle')).cx - (await boite(page, '.mobile-nav-item.active')).cx),
            { message: 'le cercle sous Timeline' }).toBeLessThan(1);
        await cercle.evaluate(el => { el.dataset.temoin = 'b4'; });

        const transition = await cercle.evaluate(el => {
            const s = getComputedStyle(el);
            return { proprietes: s.transitionProperty, duree: parseFloat(s.transitionDuration) };
        });
        expect(transition.proprietes, 'le déplacement du cercle est animé').toMatch(/left|transform|all/);
        expect(transition.duree, 'durée de l\'animation').toBeGreaterThan(0);

        const tableau = page.locator('.mobile-nav-item[data-view="board"]');
        await tableau.click();
        await expect(tableau, 'Tableau actif').toHaveClass(/\bactive\b/);
        await expect.poll(async () => Math.abs((await boite(page, '.mobile-nav-cercle')).cx - (await boite(page, '.mobile-nav-item[data-view="board"]')).cx),
            { message: 'le cercle rejoint Tableau' }).toBeLessThan(1);
        expect(await cercle.getAttribute('data-temoin'), 'c\'est le même cercle qui a glissé').toBe('b4');

        /* Chaque bouton a son rang, à 375 puis à 320 px. On pose .active
           sans passer par les clics : ouvrir Équipe ou Coûts charge tous les
           projets du compte. */
        await page.addStyleTag({ content: SANS_TRANSITION });
        const vues = await page.locator('.mobile-nav-items > .mobile-nav-item').evaluateAll(els => els.map(el => el.dataset.view));
        expect(vues.length, 'six vues au moins').toBeGreaterThanOrEqual(6);
        for (const largeur of [375, 320]) {
            await page.setViewportSize({ width: largeur, height: 740 });
            const cadre = await boite(page, '.mobile-nav-items');
            for (const vue of vues) {
                await page.evaluate((vue) => {
                    document.querySelectorAll('.mobile-nav-items > .mobile-nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === vue));
                }, vue);
                const c = await boite(page, '.mobile-nav-cercle');
                const b = await boite(page, `.mobile-nav-item[data-view="${vue}"]`);
                expect(Math.abs(c.cx - b.cx), `le cercle sous ${vue} à ${largeur} px (horizontalement)`).toBeLessThan(1);
                expect(Math.abs(c.cy - b.cy), `le cercle sous ${vue} à ${largeur} px (verticalement)`).toBeLessThan(1);
                expect(c.g, `le cercle dans la pilule à ${largeur} px (gauche)`).toBeGreaterThanOrEqual(cadre.g - 0.5);
                expect(c.d, `le cercle dans la pilule à ${largeur} px (droite)`).toBeLessThanOrEqual(cadre.d + 0.5);
            }
        }
    } finally {
        await page.setViewportSize({ width: 375, height: 740 });
        await timeline.click();
    }
});
