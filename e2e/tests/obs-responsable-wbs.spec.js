import { test, expect } from '../fixtures.js';
import { deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* OBS, O3 : l'organigramme WBS montre le responsable dans chaque boîte, à
 * l'écran comme à l'export PDF.
 *
 * LE BESOIN. Plan validé le 18/11/2026 : croiser le WBS (ce qu'il faut
 * faire) et l'OBS (qui en répond). Avant la vue OBS (O4), la boîte de
 * chaque tâche dit déjà qui en répond.
 *
 * L'ATTENDU.
 *  - Une ligne « responsable » dans la boîte (.wbs-responsable), sous le
 *    nom : le nom rangé comme en base ; aucune ligne sans responsable ;
 *  - le nom accessible de la boîte le dit aussi : « …, responsable :
 *    Jean Dupont » ;
 *  - l'organigramme de l'export PDF porte la même ligne
 *    (.wbs-pdf-responsable), échappée comme tout texte : un nom à
 *    chevrons y arrive intact.
 *
 * LE JEU, importé :
 *   P  phase, « Direction travaux » ;
 *   A  enfant de P, « Jean Dupont » ;
 *   B  enfant de P, sans responsable (rien n'est hérité de P) ;
 *   C  « ␣␣Marie␣␣␣Martin␣ » : affichée « Marie Martin » ;
 *   D  « Durand & Fils <SARL> », sans charge active.
 * Codes : P 1, A 1.1, B 1.2, C 2, D 3.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « responsables affichés dans les boîtes » : aucune ligne
 * responsable. Les discriminants passent. */

function jeu(s) {
    const t = (cle, ordre, plus = {}) => ({
        id: `jeu-${cle}`, name: `${cle} WbsOBS ${s}`, description: '', startDate: '2026-06-08', endDate: '2026-06-12',
        progress: 0, priority: 'medium', status: 'todo', color: '#6366F1',
        order: ordre, parentId: null, isMilestone: false, isPhase: false, isPermit: false,
        assignees: [], dependencies: [], ...plus,
    });
    return {
        project: { id: 'jeu-projet', name: `E2E OBS Wbs ${s}`, description: '' },
        tasks: [
            t('P', 0, { isPhase: true, responsable: 'Direction travaux' }),
            t('A', 1, { parentId: 'jeu-P', responsable: 'Jean Dupont' }),
            t('B', 2, { parentId: 'jeu-P' }),
            t('C', 3, { responsable: '  Marie   Martin ' }),
            t('D', 4, { responsable: 'Durand & Fils <SARL>' }),
        ],
        resources: [],
    };
}

/** Les boîtes de l'organigramme à l'écran, par clé : code, ligne
 *  responsable (null si absente) et nom accessible. */
const lireVue = (page, s) => page.locator('#wbsView [role="tree"]').evaluate((arbre, s) => {
    const r = {};
    for (const li of arbre.querySelectorAll('[role="treeitem"]')) {
        const nom = li.querySelector(':scope > .wbs-boite .wbs-nom')?.title || '';
        const m = nom.match(new RegExp(`^(\\S+) WbsOBS ${s}$`));
        if (!m) continue;
        const ligne = li.querySelector(':scope > .wbs-boite > .wbs-responsable');
        r[m[1]] = { code: li.dataset.wbsCode, responsable: ligne ? ligne.textContent : null, label: li.getAttribute('aria-label') || '' };
    }
    return r;
}, String(s));

test('l\'organigramme WBS montre le responsable de chaque boîte, à l\'écran et à l\'export PDF', async ({ page }) => {
    const s = Date.now();
    const donnees = jeu(s);
    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({ name: 'obs-wbs.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)) });
    await expect(page.locator('#toastContainer .toast', { hasText: `"${donnees.project.name}"` }), 'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });
    await trackActiveProject(page);

    await page.locator('#tabWbs').click();
    await expect(page.locator('#wbsView [role="tree"]'), 'organigramme affiché').toHaveCount(1);
    const vue = await lireVue(page, s);

    /* DISCRIMINANT 1 — L'ARBRE EST CELUI QU'ON CROIT : chaque boîte à son
       code. Ferme « une ligne absente parce que la boîte manque ». */
    expect(Object.fromEntries(Object.entries(vue).map(([k, v]) => [k, v.code])), 'codes WBS des boîtes')
        .toEqual({ P: '1', A: '1.1', B: '1.2', C: '2', D: '3' });

    /* DISCRIMINANT 2 — LES RESPONSABLES SONT EN MÉMOIRE. Ferme « aucune
       ligne parce que l'import a perdu le champ ». */
    const enMemoire = await page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return Object.fromEntries(store.getTasks()
            .filter(t => t.name.endsWith(`WbsOBS ${s}`))
            .map(t => [t.name.split(' ')[0], t.responsable ?? null]));
    }, String(s));
    expect(enMemoire, 'responsables en mémoire').toEqual({
        P: 'Direction travaux', A: 'Jean Dupont', B: null, C: '  Marie   Martin ', D: 'Durand & Fils <SARL>',
    });

    // --- L'ASSERTION CENTRALE ---
    expect(Object.fromEntries(Object.entries(vue).map(([k, v]) => [k, v.responsable])), 'responsables affichés dans les boîtes')
        .toEqual({ P: 'Direction travaux', A: 'Jean Dupont', B: null, C: 'Marie Martin', D: 'Durand & Fils <SARL>' });

    /* Le nom accessible le dit aussi ; rien pour B. */
    expect(vue.A.label, 'nom accessible de A').toMatch(/, responsable : Jean Dupont$/);
    expect(vue.B.label, 'nom accessible de B, sans responsable').not.toMatch(/responsable/);

    /* L'export PDF, organigramme coché : la même ligne, échappée. */
    await page.locator('#tabTimeline').click();
    await page.locator('#exportBtn').click();
    await page.locator('.export-dropdown-item')
        .filter({ has: page.locator('.export-dropdown-label', { hasText: /^PDF$/ }) })
        .click();
    const dialogue = page.locator('#pdfExportDialog');
    await expect(dialogue).toBeVisible({ timeout: 10_000 });
    await dialogue.locator('input[value="wbs"]').check();
    const fenetrePromise = page.waitForEvent('popup');
    await dialogue.locator('.pdf-export-confirm').click();
    const fenetre = await fenetrePromise;
    await expect(fenetre.locator('.wbs-pdf'), 'section organigramme produite').toContainText(`D WbsOBS ${s}`, { timeout: 15_000 });
    const pdf = await fenetre.locator('.wbs-pdf').evaluate((section) => {
        const r = {};
        for (const li of section.querySelectorAll('li[data-wbs-code]')) {
            const ligne = li.querySelector(':scope > .wbs-pdf-boite > .wbs-pdf-responsable');
            r[li.dataset.wbsCode] = ligne ? ligne.textContent : null;
        }
        return r;
    });
    await fenetre.close();
    expect(pdf, 'responsables dans l\'organigramme du PDF')
        .toEqual({ '1': 'Direction travaux', '1.1': 'Jean Dupont', '1.2': null, '2': 'Marie Martin', '3': 'Durand & Fils <SARL>' });

    await deleteActiveProject(page);
});
