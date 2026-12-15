import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Couvre TEST_PLAN.md § E1 (niveaux de zoom) : en zoom Mois et Trimestre,
 * un projet court remplit le Gantt sans le faire défiler.
 *
 * LE DÉFAUT. En zoom Mois ou Trimestre, les colonnes s'élargissent pour
 * remplir la largeur disponible (gantt-renderer.js). Cette largeur est
 * calculée sur le cadre (.gantt-wrapper) seul. Or le Gantt
 * (.gantt-container) a 24 px de marge de chaque côté (css/gantt.css,
 * margin: var(--space-5)) et 1 px de bordure. Il reçoit donc toute la
 * largeur du cadre, plus ses marges : le cadre défile de 48 px pour
 * montrer ce qui dépasse. Mesuré sur banc le 15/12/2026, sur main : cadre
 * de 1 270 px, contenu de 1 318 px.
 *
 * L'ATTENDU : en zoom Mois puis Trimestre, sur un projet d'un mois, le
 * cadre ne défile pas, et la grille va jusqu'au bord droit du Gantt, à
 * l'arrondi des colonnes près : elles remplissent toujours la place.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « en zoom Mois, le cadre du Gantt ne défile pas » (48 px
 * aujourd'hui). Les discriminants passent. */

const mesurer = (page) => page.evaluate(() => {
    const cadre = document.querySelector('.gantt-wrapper');
    const gantt = document.getElementById('ganttContainer');
    const colonnes = gantt.querySelectorAll('.gantt-timeline-grid-col');
    const derniere = colonnes[colonnes.length - 1].getBoundingClientRect();
    const g = gantt.getBoundingClientRect();
    return {
        defilement: cadre.scrollWidth - cadre.clientWidth,
        // du bord droit de la grille au bord intérieur droit du Gantt
        reste: Math.round(g.right - gantt.clientLeft - derniere.right),
    };
});

test('en zoom Mois et Trimestre, un projet court remplit le Gantt sans le faire défiler', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('index.html');
    await createProject(page, `E2E MoisDebord ${Date.now()}`);

    /* Une tâche sur un seul mois : une colonne de mois, élargie à toute la
       place. */
    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(`Tâche mois ${Date.now()}`);
    await page.locator('#taskStart').fill('2026-08-10');
    await page.locator('#taskEnd').fill('2026-08-12');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden();
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });

    /* DISCRIMINANT 1 — LE GANTT EST AFFICHÉ, sa grille rendue, Timeline
       épinglée. Ferme « mesures prises sur une vue masquée ». */
    await page.locator('#tabTimeline').click();
    await expect(page.locator('#tabTimeline'), 'Timeline sélectionnée').toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#ganttContainer .gantt-timeline-grid-col').first(), 'grille du Gantt affichée').toBeVisible();

    for (const [zoom, nom] of [['month', 'Mois'], ['quarter', 'Trimestre']]) {
        await page.locator(`.zoom-btn[data-zoom="${zoom}"]`).click();
        /* DISCRIMINANT 2 — LE ZOOM EST CELUI QU'ON CROIT. */
        await expect(page.locator(`.zoom-btn[data-zoom="${zoom}"]`), `zoom ${nom} actif`).toHaveClass(/active/);

        const m = await mesurer(page);

        // --- L'ASSERTION CENTRALE ---
        expect(m.defilement, `en zoom ${nom}, le cadre du Gantt ne défile pas`).toBeLessThanOrEqual(0);
        /* Et la place est prise : ne pas défiler en laissant un vide ne
           corrigerait rien. Les colonnes ont une largeur entière : il reste
           au plus (nombre de mois − 1) px, deux en Trimestre ici (juillet à
           septembre). 8 px laissent cet arrondi passer, pas un vide de la
           taille d'une marge (24 px). */
        expect(Math.abs(m.reste), `en zoom ${nom}, la grille va jusqu'au bord droit du Gantt`).toBeLessThanOrEqual(8);
    }

    await deleteActiveProject(page);
});
