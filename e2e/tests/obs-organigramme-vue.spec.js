import { test, expect } from '../fixtures.js';
import { deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* OBS, O4 : l'onglet de l'organigramme bascule entre WBS et OBS.
 *
 * LE BESOIN. Plan validé le 18/11/2026 : voir l'organigramme OBS à l'écran
 * avant de l'exporter. Le WBS range les tâches par ce qu'il faut faire ;
 * l'OBS, par qui en répond.
 *
 * L'ATTENDU (maquette du plan) :
 *  - dans la barre de l'onglet, une bascule « WBS » / « OBS » (boutons
 *    aria-pressed), WBS par défaut ;
 *  - en OBS, une boîte par responsable, au niveau 1 de l'arbre. Deux
 *    graphies de même clé (majuscules, accents, espaces) sont un même
 *    responsable, nommé comme dans les propositions de la fiche (graphie
 *    la plus fréquente ; à égalité, celle de la tâche la plus haute). La
 *    boîte dit « N tâche(s) · P% », au format des pourcentages de la
 *    vue : P, l'avancement moyen de ses tâches hors phases, la règle de
 *    l'avancement du projet ; sans tâche hors
 *    phase, pas de pourcentage. Boîtes triées par nom, « Sans
 *    responsable » en dernier, avec son seul nombre de tâches ;
 *  - sous chaque boîte, ses tâches, phases comprises, dans l'ordre des
 *    codes WBS, avec leur code ;
 *  - « WBS » ramène l'organigramme des tâches.
 *
 * LE JEU, importé (code WBS entre parenthèses) :
 *   P  (1)   phase, « Direction travaux » ;
 *   A  (1.1) enfant de P, « Jean Dupont », 40 % ;
 *   B  (1.2) enfant de P, sans responsable, 0 % ;
 *   C  (2)   « ␣␣jean␣␣␣dupont␣ », 80 % : même responsable que A ;
 *   D  (3)   « Élodie Martin », 100 % ;
 *   E  (4)   sans responsable, 20 % ;
 *   F  (5)   jalon, « Élodie Martin », non franchi.
 * Attendu : Direction travaux (1 tâche : 1) ; Élodie Martin (2 tâches ·
 * 50% : 3, 5) ; Jean Dupont (2 tâches · 60% : 1.1, 2) ; Sans
 * responsable (2 tâches : 1.2, 4).
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « bascule « OBS » absente de l'onglet ». Les discriminants
 * passent. */

function jeu(s) {
    const t = (cle, ordre, plus = {}) => ({
        id: `jeu-${cle}`, name: `${cle} VueOBS ${s}`, description: '', startDate: '2026-06-08', endDate: '2026-06-12',
        progress: 0, priority: 'medium', status: 'todo', color: '#6366F1',
        order: ordre, parentId: null, isMilestone: false, isPhase: false, isPermit: false,
        assignees: [], dependencies: [], ...plus,
    });
    return {
        project: { id: 'jeu-projet', name: `E2E OBS Vue ${s}`, description: '' },
        tasks: [
            t('P', 0, { isPhase: true, responsable: 'Direction travaux' }),
            t('A', 1, { parentId: 'jeu-P', responsable: 'Jean Dupont', progress: 40, status: 'in_progress' }),
            t('B', 2, { parentId: 'jeu-P' }),
            t('C', 3, { responsable: '  jean   dupont ', progress: 80, status: 'in_progress' }),
            t('D', 4, { responsable: 'Élodie Martin', progress: 100, status: 'done' }),
            t('E', 5, { progress: 20, status: 'in_progress' }),
            t('F', 6, { isMilestone: true, startDate: '2026-06-19', endDate: '2026-06-19', responsable: 'Élodie Martin' }),
        ],
        resources: [],
    };
}

/** L'arbre affiché : pour chaque nœud de niveau 1, son nom, son résumé et
 *  les codes de ses enfants (ou, en WBS, la clé de la tâche). */
const lireArbre = (page, s) => page.locator('#wbsView [role="tree"]').evaluate((arbre, s) => {
    const cle = (li) => ((li.querySelector(':scope > .wbs-boite .wbs-nom')?.textContent || '').match(new RegExp(`^(\\S+) VueOBS ${s}$`)) || [])[1] || null;
    return [...arbre.querySelectorAll(':scope > [role="treeitem"]')].map(li => ({
        nom: li.querySelector(':scope > .wbs-boite .wbs-nom')?.textContent || '',
        resume: li.querySelector(':scope > .wbs-boite .obs-resume')?.textContent || null,
        tache: cle(li),
        enfants: [...li.querySelectorAll(':scope > [role="group"] > [role="treeitem"]')].map(e => e.dataset.wbsCode),
    }));
}, String(s));

test('l\'onglet de l\'organigramme bascule entre WBS et OBS', async ({ page }) => {
    const s = Date.now();
    const donnees = jeu(s);
    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({ name: 'obs-vue.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)) });
    await expect(page.locator('#toastContainer .toast', { hasText: `"${donnees.project.name}"` }), 'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });
    await trackActiveProject(page);

    await page.locator('#tabWbs').click();
    await expect(page.locator('#wbsView [role="tree"]'), 'organigramme affiché').toHaveCount(1);

    /* DISCRIMINANT 1 — L'ORGANIGRAMME WBS EST CELUI QU'ON CROIT : racines
       P, C, D, E, F ; sous P, A et B. Ferme « un regroupement faux viendrait
       d'un arbre faux ». */
    const wbs = await lireArbre(page, s);
    expect(wbs.map(n => `${n.tache}:${n.enfants.join(',')}`), 'organigramme WBS : racines et enfants')
        .toEqual(['P:1.1,1.2', 'C:', 'D:', 'E:', 'F:']);

    /* DISCRIMINANT 2 — LES RESPONSABLES SONT EN MÉMOIRE. Ferme « aucune
       boîte parce que l'import a perdu le champ ». */
    const enMemoire = await page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getTasks().filter(t => t.name.endsWith(`VueOBS ${s}`)).map(t => t.responsable ?? null);
    }, String(s));
    expect(enMemoire, 'responsables en mémoire, dans l\'ordre du planning')
        .toEqual(['Direction travaux', 'Jean Dupont', null, '  jean   dupont ', 'Élodie Martin', null, 'Élodie Martin']);

    // --- L'ASSERTION CENTRALE ---
    const basculeObs = page.locator('#wbsView').getByRole('button', { name: 'OBS', exact: true });
    const basculeWbs = page.locator('#wbsView').getByRole('button', { name: 'WBS', exact: true });
    await expect(basculeObs, 'bascule « OBS » absente de l\'onglet').toHaveCount(1);
    await expect(basculeWbs, 'WBS affiché par défaut').toHaveAttribute('aria-pressed', 'true');
    await expect(basculeObs, 'OBS non enfoncé par défaut').toHaveAttribute('aria-pressed', 'false');

    await basculeObs.click();
    await expect(basculeObs, 'OBS enfoncé').toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await lireArbre(page, s)).map(n => n.nom), { message: 'une boîte par responsable, triées, « Sans responsable » en dernier' })
        .toEqual(['Direction travaux', 'Élodie Martin', 'Jean Dupont', 'Sans responsable']);
    const obs = await lireArbre(page, s);
    expect(obs.map(n => ({ nom: n.nom, resume: n.resume, enfants: n.enfants })), 'boîtes OBS : résumé et tâches dans l\'ordre des codes')
        .toEqual([
            { nom: 'Direction travaux', resume: '1 tâche', enfants: ['1'] },
            { nom: 'Élodie Martin', resume: '2 tâches · 50%', enfants: ['3', '5'] },
            { nom: 'Jean Dupont', resume: '2 tâches · 60%', enfants: ['1.1', '2'] },
            { nom: 'Sans responsable', resume: '2 tâches', enfants: ['1.2', '4'] },
        ]);

    /* « WBS » ramène l'organigramme des tâches. */
    await basculeWbs.click();
    await expect(basculeWbs, 'WBS enfoncé').toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await lireArbre(page, s)).map(n => `${n.tache}:${n.enfants.join(',')}`), { message: 'retour à l\'organigramme WBS' })
        .toEqual(['P:1.1,1.2', 'C:', 'D:', 'E:', 'F:']);

    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
});
