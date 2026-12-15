import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Barre latérale, étape B3 : la pastille glisse d'une vue à l'autre.
 *
 * LE BESOIN. Maquette validée le 15/12/2026 : l'onglet actif est posé sur
 * une pastille du fond du cadre, soudée au rail, et c'est cette pastille
 * qui glisse jusqu'à la vue choisie. Aujourd'hui (B1, B2), chaque onglet
 * porte son propre fond quand il est actif : on passe d'une vue à l'autre
 * sans mouvement.
 *
 * L'ATTENDU, à 1 600 × 900 :
 *   - une seule pastille dans la liste des vues, sous l'onglet actif ;
 *   - un clic sur « Tableau » : la MÊME pastille (témoin posé sur
 *     l'élément) rejoint « Tableau », sans être recréée ;
 *   - son déplacement est animé (une transition sur transform est
 *     déclarée) ; on ne mesure pas une position en vol, qui dépendrait de
 *     la cadence des images ;
 *   - chaque onglet a son rang : .active posé tour à tour sur chacun, la
 *     pastille est dessous.
 *
 * La vue active est relue des réglages du compte, partagé entre les tests :
 * le test épingle la Timeline au départ et la remet à la fin.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed ici, sur l'assertion
 * centrale « une seule pastille dans la liste des vues » (aucune
 * aujourd'hui). barre-laterale.spec.js, qui mesure désormais la pastille,
 * échoue aussi, sur « une pastille sous l'onglet actif ». Les
 * discriminants passent. */

const haut = (page, sel) => page.locator(sel).first().evaluate(el => el.getBoundingClientRect().top);

test('la pastille glisse d\'une vue à l\'autre', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('index.html');
    await waitForAppReady(page);

    /* DISCRIMINANT 1 — LES ONGLETS SONT AFFICHÉS, libellés compris : la
       barre est dépliée. Ferme « mesures prises sur une barre absente ». */
    await expect(page.locator('#tabTimeline'), 'onglet Timeline affiché').toBeVisible();
    await expect(page.locator('#tabBoard span[data-i18n]'), 'libellé « Tableau » affiché').toBeVisible();

    /* DISCRIMINANT 2 — LA TIMELINE EST LA VUE ACTIVE. Ferme « la pastille
       est mesurée sous un autre onglet que celui qu'on croit ». */
    await page.locator('#tabTimeline').click();
    await expect(page.locator('#tabTimeline'), 'Timeline sélectionnée').toHaveAttribute('aria-selected', 'true');

    try {
        // --- L'ASSERTION CENTRALE ---
        const pastille = page.locator('.tabs .barre-pastille');
        await expect(pastille, 'une seule pastille dans la liste des vues').toHaveCount(1);

        await expect.poll(async () => Math.abs((await haut(page, '.tabs .barre-pastille')) - (await haut(page, '#tabTimeline'))),
            { message: 'la pastille sous « Timeline »' }).toBeLessThan(1);
        await pastille.evaluate(el => { el.dataset.temoin = 'b3'; });

        const transition = await pastille.evaluate(el => {
            const s = getComputedStyle(el);
            return { proprietes: s.transitionProperty, duree: parseFloat(s.transitionDuration) };
        });
        expect(transition.proprietes, 'le déplacement de la pastille est animé').toMatch(/transform|all/);
        expect(transition.duree, 'durée de l\'animation').toBeGreaterThan(0);

        await page.locator('#tabBoard').click();
        await expect(page.locator('#tabBoard'), 'Tableau sélectionné').toHaveAttribute('aria-selected', 'true');
        await expect.poll(async () => Math.abs((await haut(page, '.tabs .barre-pastille')) - (await haut(page, '#tabBoard'))),
            { message: 'la pastille rejoint « Tableau »' }).toBeLessThan(1);
        expect(await pastille.getAttribute('data-temoin'), 'c\'est la même pastille qui a glissé').toBe('b3');
        await expect(pastille, 'toujours une seule pastille').toHaveCount(1);

        /* Chaque vue a son rang : on pose .active sur chaque onglet, sans
           animation, et la pastille doit être dessous. Les onglets sont lus
           dans la page : une vue ajoutée sans sa règle de rang (css/
           layout.css) fait échouer ce test. On ne passe pas par les clics :
           ouvrir Ressources ou Coûts charge tous les projets du compte. */
        await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
        const ids = await page.locator('.tabs > .tab[role="tab"]').evaluateAll(els => els.map(el => el.id));
        expect(ids.length, 'six vues au moins').toBeGreaterThanOrEqual(6);
        for (const id of ids) {
            await page.evaluate((id) => {
                document.querySelectorAll('.tabs > .tab[role="tab"]').forEach(t => t.classList.toggle('active', t.id === id));
            }, id);
            expect(Math.abs((await haut(page, '.tabs .barre-pastille')) - (await haut(page, `#${id}`))),
                `la pastille sous l'onglet ${id}`).toBeLessThan(1);
        }
    } finally {
        await page.locator('#tabTimeline').click();
    }
});
