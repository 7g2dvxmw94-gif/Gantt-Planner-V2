import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Coûts fixes : leur nom n'est pas interprété comme du balisage.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : la vue Coûts et le Tableau de bord
 * détaillent les coûts fixes d'une tâche dans une infobulle, un attribut
 * title construit sans échapper le nom :
 *     title="${tc.fixedCosts.map(fc => fc.name + ' : ' + fmt(fc.amount)).join('\n')}"
 * Trois porteurs :
 *   - la cellule « Coûts fixes » de la vue Coûts ;
 *   - le badge de cette cellule, quand la tâche a plusieurs coûts fixes ;
 *   - la cellule « Coûts fixes » du tableau des coûts du Tableau de bord.
 * Le nom d'un coût fixe est écrit par les éditeurs du projet, et ces vues
 * s'affichent chez chaque membre. Un guillemet dans le nom ferme
 * l'attribut, et la suite du nom est relue comme du balisage.
 * couts-echappement couvre le nom de la tâche et celui des ressources, non
 * celui des coûts fixes.
 *
 * Le test se garde d'écrire une charge active : montrer que le nom
 * n'arrive pas intact suffit à établir le défaut, et échapper traite les
 * deux conséquences. Le nom porte un guillemet, le caractère qui fait
 * sortir d'un attribut entre guillemets.
 *
 * LE MONTAGE : un projet, une tâche à deux coûts fixes ajoutée par le
 * store (le premier au nom balisé), puis la vue Coûts et le Tableau de
 * bord.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : les trois infobulles s'arrêtent au guillemet. Les
 * discriminants passent. */

/* Nom du premier coût fixe d'une infobulle « nom : montant », une ligne par
   coût. */
const premierNom = (titre) => (titre ?? '').split('\n')[0].split(' : ')[0];

test('le nom d\'un coût fixe n\'est pas interprété comme du balisage', async ({ page }) => {
    const s = Date.now();
    const nomCout = `Benne "<MOA>" & Cie ${s}`;
    const nomTache = `CoutsFixes ${s}`;

    await page.goto('index.html');
    await createProject(page, `E2E CoutsFixesEchap ${s}`);
    const stocke = await page.evaluate(async ({ nomTache, nomCout }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const tache = store.addTask({
            name: nomTache, startDate: '2027-01-04', endDate: '2027-01-08',
            fixedCosts: [{ name: nomCout, amount: 500 }, { name: 'Location', amount: 300 }],
        });
        await store.attendreEcritures();
        return store.getTasks().find((t) => t.id === tache.id)?.fixedCosts?.map((fc) => fc.name) ?? null;
    }, { nomTache, nomCout });

    /* DISCRIMINANT 1 — LE NOM EST STOCKÉ ENTIER. Ferme « le nom est altéré
       avant les vues » : une mutilation constatée plus bas sera imputable
       au rendu. Passe avant comme après. */
    expect(stocke, 'coûts fixes de la tâche dans le store').toEqual([nomCout, 'Location']);

    /* DISCRIMINANT 2 — LES DEUX VUES LISTENT LA TÂCHE (repérée par son nom,
       échappé, lui) avec ses infobulles de coûts fixes. Ferme « la ligne ou
       l'infobulle n'est pas rendue, et un nom absent ne prouverait rien ».
       Passe avant comme après. */
    await page.locator('#tabCosts').click();
    const ligneCouts = page.locator('tr.costs-task-row', {
        has: page.locator('td.costs-task-name', { hasText: nomTache }),
    });
    await expect(ligneCouts, 'ligne de la tâche, vue Coûts').toHaveCount(1, { timeout: 10_000 });
    const celluleCouts = ligneCouts.locator('td[title]');
    const badgeCouts = ligneCouts.locator('span.fixed-costs-badge[title]');
    await expect(celluleCouts, 'infobulle de la cellule, vue Coûts').toHaveCount(1);
    await expect(badgeCouts, 'infobulle du badge, vue Coûts').toHaveCount(1);
    const titreCellule = await celluleCouts.getAttribute('title');
    const titreBadge = await badgeCouts.getAttribute('title');

    await page.locator('#tabDashboard').click();
    const ligneTdb = page.locator('#costTable tbody tr', {
        has: page.locator('td.dt-name', { hasText: nomTache }),
    });
    await expect(ligneTdb, 'ligne de la tâche, Tableau de bord').toHaveCount(1, { timeout: 10_000 });
    const celluleTdb = ligneTdb.locator('td[title]');
    await expect(celluleTdb, 'infobulle de la cellule, Tableau de bord').toHaveCount(1);
    const titreTdb = await celluleTdb.getAttribute('title');

    // --- L'ASSERTION CENTRALE ---
    expect({
        couts: premierNom(titreCellule), badge: premierNom(titreBadge), tableauDeBord: premierNom(titreTdb),
    }, 'nom du premier coût fixe dans chaque infobulle').toEqual({
        couts: nomCout, badge: nomCout, tableauDeBord: nomCout,
    });

    await deleteActiveProject(page);
});
