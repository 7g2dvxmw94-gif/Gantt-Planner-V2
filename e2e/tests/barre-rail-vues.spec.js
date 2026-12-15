import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Barre latérale, étape B5 : chaque vue a son rail.
 *
 * LE BESOIN. Le rail porte aujourd'hui les mêmes actions dans toutes les
 * vues : le zoom J/S/M/T ou la date d'état s'offrent dans le Dashboard, où
 * ils n'agissent sur rien. Option retenue le 15/12/2026 (« allégée ») :
 * rien ne change de place, chaque vue garde seulement ce qui y agit.
 *
 * L'ATTENDU, dans l'ordre du rail :
 *   - Timeline : tout, comme aujourd'hui ;
 *   - Tableau : Nouvelle tâche, Annuler, Rétablir, Chemin critique, DCMA,
 *     Baseline. Le Tableau surligne les tâches critiques et montre les
 *     colonnes d'écart à la baseline : il garde de quoi les régler ;
 *   - Ressources, Dashboard, Coûts, WBS : Nouvelle tâche, Annuler,
 *     Rétablir, DCMA ;
 *   - le bouton des conflits de contraintes, quand il s'affiche, reste
 *     dans toutes les vues, comme DCMA : il porte sur le projet.
 * Le zoom et la date d'état ne servent qu'au dessin du Gantt : Timeline
 * seule.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « le rail de la vue board » (date d'état et zoom en trop
 * aujourd'hui). Le discriminant, le rail de la Timeline, passe. */

const PARTOUT = ['addTaskBtn', 'undoBtn', 'redoBtn'];
const VUES = [
    ['timeline', 'tabTimeline', [...PARTOUT, 'criticalPathBtn', 'dcmaBtn', 'baselineBtn', 'dateEtatBtn', 'zoom:day', 'zoom:week', 'zoom:month', 'zoom:quarter']],
    ['board', 'tabBoard', [...PARTOUT, 'criticalPathBtn', 'dcmaBtn', 'baselineBtn']],
    ['resources', 'tabResources', [...PARTOUT, 'dcmaBtn']],
    ['dashboard', 'tabDashboard', [...PARTOUT, 'dcmaBtn']],
    ['costs', 'tabCosts', [...PARTOUT, 'dcmaBtn']],
    ['wbs', 'tabWbs', [...PARTOUT, 'dcmaBtn']],
];

/** Les boutons affichés du rail, dans l'ordre. Le bouton des conflits et le
 *  badge « Lecture seule » dépendent du projet et du rôle : mesurés à part. */
const rail = (page) => page.evaluate(() => {
    const affiche = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    return [...document.querySelectorAll('.toolbar-actions button')]
        .filter(b => !b.closest('[id$="Popover"]'))
        .filter(b => b.id !== 'conflitsBtn' && b.id !== 'viewerBadge')
        .filter(affiche)
        .map(b => b.id || (b.dataset.zoom ? `zoom:${b.dataset.zoom}` : b.className));
});

test('chaque vue a son rail : seules les actions qui y agissent', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('index.html');
    await waitForAppReady(page);

    try {
        for (const [vue, onglet, attendu] of VUES) {
            await page.locator(`#${onglet}`).click();
            await expect(page.locator(`#${onglet}`), `vue ${vue} sélectionnée`).toHaveAttribute('aria-selected', 'true');
            /* Le bouton des conflits ne s'affiche qu'en cas de conflit, et
               _majConflitsBtn() le recalcule à chaque changement : on le
               force après chaque changement de vue, pour voir s'il reste. */
            await page.evaluate(() => {
                const conflits = document.getElementById('conflitsBtn');
                if (conflits) conflits.hidden = false;
            });
            const releve = await rail(page);

            if (vue === 'timeline') {
                /* DISCRIMINANT — LA TIMELINE GARDE TOUT LE RAIL : le relevé
                   voit bien chaque bouton. Ferme « un relevé qui manquerait
                   des boutons ferait passer un rail réduit ». Passe avant
                   comme après. */
                expect(releve, 'le rail de la Timeline').toEqual(attendu);
            } else {
                // --- L'ASSERTION CENTRALE ---
                expect(releve, `le rail de la vue ${vue}`).toEqual(attendu);
            }
            await expect(page.locator('#conflitsBtn'), `conflits affichés dans la vue ${vue}`).toBeVisible();
        }
    } finally {
        await page.locator('#tabTimeline').click();
    }
});
