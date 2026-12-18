import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Couvre TEST_PLAN.md § K1 : Ctrl+Z redessine la vue affichée, quelle
 * qu'elle soit.
 *
 * LE DÉFAUT : un mécanisme existe et n'est pas branché partout.
 * app.js a _refreshCurrentView(), qui redessine la vue active, quelle
 * qu'elle soit. Ctrl+Z ne l'appelle pas. Ce qui se redessine à
 * l'annulation, c'est ce qu'écoute l'événement 'change' du store : le
 * Gantt, le Tableau et le WBS. Le Tableau de bord, les Coûts et les
 * Ressources gardent l'état d'avant l'annulation jusqu'au prochain
 * changement de vue : l'écran contredit les données, et le toast « Action
 * annulée » annonce une annulation que la vue ne montre pas.
 *
 * MESURÉ AU BANC LOCAL (main 8316857) : une tâche supprimée dans le
 * Gantt, puis Ctrl+Z depuis la vue.
 *   - Tableau de bord : 557 caractères avant comme après Ctrl+Z, 627 une
 *     fois la vue redessinée ;
 *   - Coûts : 395, puis 395, puis 436 ;
 *   - Tableau et WBS : à jour.
 * Ressources : une ressource créée puis annulée ; le store ne l'a plus,
 * la vue l'affiche encore.
 *
 * Trois tests SÉPARÉS, un par vue : chacune a son propre rendu
 * (_renderDashboard, _renderCostsView, _renderResourceView). Réunis, le
 * premier échec masquerait les suivants.
 *
 * PREMIER ROUGE LU (run 50248808097) : 2 failed au lieu de 3. Le test des
 * Ressources passait sans correctif. La vue Ressources précharge TOUS les
 * projets du compte, puis se redessine (app.js, _switchView) ; sur le
 * compte partagé, ce rendu tardif tombait après Ctrl+Z et effaçait la
 * carte, défaut ou pas. Le banc, à un seul projet, le rendait avant. Le
 * test attend désormais la fin du préchargement avant d'annuler.
 *
 * SECOND ROUGE LU (run 50269836207) : 3 failed, chacun sur l'assertion
 * centrale à la première tentative. Mais à la reprise, le test des Coûts
 * a échoué sur le discriminant « annulation annoncée » : pas de toast en
 * 15 s. La vue Coûts précharge, elle aussi, tous les projets du compte,
 * et l'enregistrement d'une annulation attend toutes les requêtes en
 * cours, lectures comprises (_enfilerRestauration, puis
 * attendreToutesEcritures). Le test des Coûts attend donc aussi la fin du
 * préchargement.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : 3 failed, chacun sur
 * l'assertion centrale « la vue montre l'état annulé ». Les
 * discriminants passent. */

/** Les tâches du projet actif, lues dans le store. */
const tachesDuStore = (page) => page.evaluate(async () => {
    const { store } = await import(new URL('js/store.js', document.baseURI).href);
    const projet = store.getActiveProject();
    return store.getTasks(projet.id).map(t => t.name);
});

/** Crée une tâche dans le Gantt, puis la supprime. */
async function creerPuisSupprimer(page, nom) {
    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(nom);
    await page.locator('#taskStart').fill('2026-12-07');
    await page.locator('#taskEnd').fill('2026-12-09');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden({ timeout: 15_000 });
    const barre = page.locator('.gantt-bar[data-task-id]').filter({ hasText: nom });
    await expect(barre).toBeVisible({ timeout: 10_000 });

    page.once('dialog', (dialog) => dialog.accept());
    await barre.click({ button: 'right' });
    await page.locator('.context-menu-item', { hasText: 'Supprimer' }).click();
    await expect(page.locator('#toastContainer .toast', { hasText: 'Tâche supprimée' })).toBeVisible();
    await expect(barre).toHaveCount(0);
}

/** Les vues Coûts et Ressources préchargent TOUS les projets du compte
 *  (app.js, _switchView). Rend la main quand c'est fait : le dernier
 *  projet entre dans _loadedProjectIds à la fin de son chargement, et ce
 *  qui attend leur ensemble part dans les microtâches suivantes, donc
 *  avant que cette lecture ne s'exécute. */
async function attendrePrechargement(page) {
    await expect.poll(() => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getProjects().every(p => store._loadedProjectIds.has(p.id));
    }), { message: 'tous les projets du compte chargés', timeout: 30_000 }).toBe(true);
}

/** Ctrl+Z, puis attend « Action annulée » : le toast ne paraît qu'une fois
 *  l'annulation enregistrée en base. */
async function annuler(page) {
    await page.keyboard.press('Control+z');
    await expect(page.locator('#toastContainer .toast', { hasText: 'Action annulée' }), 'annulation annoncée')
        .toBeVisible({ timeout: 15_000 });
}

test('Ctrl+Z depuis le Tableau de bord le redessine', async ({ page }) => {
    const suffixe = Date.now();
    const nomTache = `Tache tableau de bord ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E AnnulVueTdb ${suffixe}`);
    await creerPuisSupprimer(page, nomTache);

    await page.locator('#tabDashboard').click();
    const totalTaches = page.locator('#dashboardView .dashboard-kpi')
        .filter({ hasText: 'Tâches totales' }).locator('.kpi-value');

    /* DISCRIMINANT 1 — LE TABLEAU DE BORD NE COMPTE QUE CE PROJET, VIDE.
       Ferme « il compte d'autres projets du compte partagé » : son filtre
       part du projet actif. Un autre chiffre ici rendrait le suivant
       ininterprétable. */
    await expect(totalTaches, 'tableau de bord : projet vide après la suppression').toHaveText('0');

    await annuler(page);

    /* DISCRIMINANT 2 — L'ANNULATION A EU LIEU DANS LES DONNÉES. Ferme
       « Ctrl+Z n'a rien fait : la vue aurait raison de ne pas changer ». */
    expect(await tachesDuStore(page), 'tâche revenue dans le store').toContain(nomTache);

    // --- L'ASSERTION CENTRALE ---
    await expect(totalTaches, 'la vue montre l\'état annulé : une tâche').toHaveText('1');

    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
});

test('Ctrl+Z depuis la vue Coûts la redessine', async ({ page }) => {
    const suffixe = Date.now();
    const nomTache = `Tache couts ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E AnnulVueCouts ${suffixe}`);
    await creerPuisSupprimer(page, nomTache);

    await page.locator('#tabCosts').click();
    const vue = page.locator('#costsView');
    await expect(vue, 'vue Coûts affichée').toBeVisible();

    /* DISCRIMINANT 1 — LA TÂCHE SUPPRIMÉE N'Y FIGURE PAS. Ferme « la vue
       montre la tâche quoi qu'il arrive : la voir après Ctrl+Z ne
       prouverait rien ». */
    await expect(vue.getByText(nomTache), 'tâche absente de la vue Coûts avant Ctrl+Z').toHaveCount(0);

    /* DISCRIMINANT 2 — LE PRÉCHARGEMENT DE LA VUE EST TERMINÉ (voir
       l'en-tête). Ferme « Action annulée tarde parce que l'annulation
       attend les lectures du préchargement » : le toast passait les 15 s,
       et le test échouait sur l'instrument au lieu de l'objet. */
    await attendrePrechargement(page);

    await annuler(page);

    // DISCRIMINANT 3 — L'ANNULATION A EU LIEU DANS LES DONNÉES.
    expect(await tachesDuStore(page), 'tâche revenue dans le store').toContain(nomTache);

    // --- L'ASSERTION CENTRALE ---
    await expect(vue.getByText(nomTache), 'la vue montre l\'état annulé : la tâche est revenue').not.toHaveCount(0);

    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
});

test('Ctrl+Z depuis la vue Ressources la redessine', async ({ page }) => {
    const suffixe = Date.now();
    const nomRessource = `Ressource annulee ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, `E2E AnnulVueRess ${suffixe}`);

    await page.locator('#tabResources').click();
    await page.locator('.resource-add-btn').click();
    const modale = page.locator('.resource-modal');
    await modale.locator('#resName').fill(nomRessource);
    await modale.getByRole('button', { name: 'Créer la ressource' }).click();
    const carte = page.locator('.resource-card', { hasText: nomRessource });

    /* DISCRIMINANT 1 — LA RESSOURCE CRÉÉE EST AFFICHÉE. Ferme « absente
       parce que jamais affichée : son absence après Ctrl+Z ne prouverait
       rien ». */
    await expect(carte, 'ressource affichée après sa création').toBeVisible({ timeout: 10_000 });

    /* DISCRIMINANT 2 — LE PRÉCHARGEMENT DE LA VUE EST TERMINÉ, et avec lui
       le rendu qui le suit (voir l'en-tête). Ferme « la vue a été
       redessinée par le préchargement, pas par l'annulation ». */
    await attendrePrechargement(page);

    await annuler(page);

    /* DISCRIMINANT 3 — L'ANNULATION A EU LIEU DANS LES DONNÉES. Ferme
       « Ctrl+Z a annulé autre chose, ou rien ». */
    const dansLeStore = await page.evaluate(async (nom) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getResources().filter(r => r.name === nom).length;
    }, nomRessource);
    expect(dansLeStore, 'ressource retirée du store').toBe(0);

    // --- L'ASSERTION CENTRALE ---
    await expect(carte, 'la vue montre l\'état annulé : la ressource a disparu').toHaveCount(0);

    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
});
