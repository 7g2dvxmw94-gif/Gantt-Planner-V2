import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Tableau de bord : le tableau des échéances n'interprète pas le nom du
 * projet comme du balisage.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : le tableau des tâches prioritaires
 * (#priorityTable) liste les tâches non achevées de tous les projets
 * visibles. Il échappe le nom de la tâche, mais pas celui du projet :
 *     <td class="dt-name">${escapeHtml(task.name)}</td>
 *     <td class="dt-secondary">${task.projectName}</td>
 * Le nom d'un projet est modifiable par son propriétaire et ses éditeurs,
 * et ce tableau s'affiche chez chaque membre, lecteurs compris, dès
 * l'ouverture du Tableau de bord. dashboard-echappement couvre la carte du
 * projet et le filtre, non ce tableau : un projet neuf n'a pas de tâche,
 * et n'y figure donc pas.
 *
 * Le test se garde d'écrire une charge active : montrer que le nom
 * n'arrive pas intact suffit à établir le défaut, et échapper traite les
 * deux conséquences.
 *
 * LE MONTAGE : un projet au nom balisé (« Chantier <MOA> & Cie »), une
 * tâche non achevée ajoutée par le store, puis le Tableau de bord.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : la cellule « Projet » a perdu « <MOA> ». Les discriminants
 * passent. */

test('le tableau des échéances du Tableau de bord n\'interprète pas le nom du projet comme du balisage', async ({ page }) => {
    const s = Date.now();
    const nomProjet = `Chantier <MOA> & Cie ${s}`;
    const nomTache = `Échéance ${s}`;

    await page.goto('index.html');
    /* createProject() attend que l'en-tête porte le nom : un nom tronqué
       dès la création échouerait ici, et non plus bas. */
    await createProject(page, nomProjet);
    await page.evaluate(async (nomTache) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        store.addTask({ name: nomTache, startDate: '2027-01-04', endDate: '2027-01-08' });
        await store.attendreEcritures();
    }, nomTache);

    await page.locator('#tabDashboard').click();

    /* DISCRIMINANT 1 — LE NOM EST INTACT SUR LA MÊME VUE, dans la carte du
       projet (échappée depuis dashboard-echappement). Ferme « le nom est
       altéré avant le Tableau de bord » : une mutilation constatée plus bas
       sera imputable à la cellule mesurée. Passe avant comme après. */
    await expect(page.locator('.dashboard-project-name', { hasText: String(s) }), 'carte du projet')
        .toHaveText(nomProjet, { timeout: 10_000 });

    /* DISCRIMINANT 2 — LE TABLEAU LISTE LA TÂCHE DE CE PROJET : sa ligne
       est repérée par le nom de la tâche, échappé, lui. Ferme « la ligne
       n'est pas rendue, et la cellule manquante ne prouverait rien ».
       Passe avant comme après. */
    const ligne = page.locator('#priorityTable tbody tr', {
        has: page.locator('td.dt-name', { hasText: nomTache }),
    });
    await expect(ligne, 'ligne de la tâche dans le tableau des échéances').toHaveCount(1);

    // --- L'ASSERTION CENTRALE ---
    await expect(ligne.locator('td').nth(1), 'cellule « Projet » du tableau des échéances')
        .toHaveText(nomProjet);

    await deleteActiveProject(page);
});
