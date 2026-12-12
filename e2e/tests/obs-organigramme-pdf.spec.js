import { test, expect } from '../fixtures.js';
import { deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* OBS, O5 : l'export PDF peut inclure l'organigramme OBS.
 *
 * LE BESOIN. Plan validé le 18/11/2026 : exporter l'OBS sous forme
 * d'organigramme, comme le WBS (F8).
 *
 * L'ATTENDU. Le dialogue d'export PDF propose « Organigramme OBS »,
 * DÉCOCHÉ par défaut (les exports existants ne changent pas) ; le dialogue
 * PowerPoint ne le propose pas. Cochée, la section .obs-pdf porte les
 * boîtes de l'organigramme OBS de l'onglet (O4), dans le même ordre : nom
 * du responsable, résumé, et ses tâches avec leur code WBS. Tout texte y
 * passe par escapeHtml : un nom à chevrons arrive intact.
 *
 * LE JEU, importé (code WBS entre parenthèses) :
 *   P  (1)   phase, « Direction travaux » ;
 *   A  (1.1) enfant de P, « Jean Dupont », 40 % ;
 *   B  (1.2) enfant de P, sans responsable ;
 *   C  (2)   « Durand & Fils <SARL> », 50 %, sans charge active ;
 *   D  (3)   « jean dupont », 80 % : même responsable que A.
 * Attendu : Direction travaux (1 tâche : 1) ; Durand & Fils <SARL>
 * (1 tâche · 50% : 2) ; Jean Dupont (2 tâches · 60% : 1.1, 3) ; Sans
 * responsable (1 tâche : 1.2).
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « option OBS absente du dialogue ». Les discriminants passent. */

function jeu(s) {
    const t = (cle, ordre, plus = {}) => ({
        id: `jeu-${cle}`, name: `${cle} PdfOBS ${s}`, description: '', startDate: '2026-06-08', endDate: '2026-06-12',
        progress: 0, priority: 'medium', status: 'todo', color: '#6366F1',
        order: ordre, parentId: null, isMilestone: false, isPhase: false, isPermit: false,
        assignees: [], dependencies: [], ...plus,
    });
    return {
        project: { id: 'jeu-projet', name: `E2E OBS Pdf ${s}`, description: '' },
        tasks: [
            t('P', 0, { isPhase: true, responsable: 'Direction travaux' }),
            t('A', 1, { parentId: 'jeu-P', responsable: 'Jean Dupont', progress: 40, status: 'in_progress' }),
            t('B', 2, { parentId: 'jeu-P' }),
            t('C', 3, { responsable: 'Durand & Fils <SARL>', progress: 50, status: 'in_progress' }),
            t('D', 4, { responsable: 'jean dupont', progress: 80, status: 'in_progress' }),
        ],
        resources: [],
    };
}

async function ouvrirDialogue(page, format) {
    await page.locator('#exportBtn').click();
    await page.locator('.export-dropdown-item')
        .filter({ has: page.locator('.export-dropdown-label', { hasText: new RegExp(`^${format}$`) }) })
        .click();
    const dialogue = page.locator('#pdfExportDialog');
    await expect(dialogue).toBeVisible({ timeout: 10_000 });
    return dialogue;
}

test('export PDF : l\'organigramme OBS, option décochée, boîtes de l\'onglet, noms intacts', async ({ page }) => {
    const s = Date.now();
    const donnees = jeu(s);
    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({ name: 'obs-pdf.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)) });
    await expect(page.locator('#toastContainer .toast', { hasText: `"${donnees.project.name}"` }), 'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });
    await trackActiveProject(page);

    /* DISCRIMINANT 1 — LES RESPONSABLES SONT EN MÉMOIRE, nom à chevrons
       intact. Ferme « section vide parce que l'import a perdu le champ » et
       « nom mutilé avant l'export ». */
    const enMemoire = await page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getTasks().filter(t => t.name.endsWith(`PdfOBS ${s}`)).map(t => t.responsable ?? null);
    }, String(s));
    expect(enMemoire, 'responsables en mémoire').toEqual(['Direction travaux', 'Jean Dupont', null, 'Durand & Fils <SARL>', 'jean dupont']);

    const dialogue = await ouvrirDialogue(page, 'PDF');
    /* DISCRIMINANT 2 — C'EST LE DIALOGUE D'EXPORT PDF, avec ses sections,
       dont l'organigramme WBS. */
    await expect(dialogue.locator('input[value="table"]'), 'section « tableau » cochée').toBeChecked();
    await expect(dialogue.locator('input[value="wbs"]'), 'option WBS proposée').toHaveCount(1);

    // --- L'ASSERTION CENTRALE ---
    const option = dialogue.locator('input[value="obs"]');
    await expect(option, 'option OBS absente du dialogue').toHaveCount(1);
    await expect(option, 'décochée par défaut').not.toBeChecked();

    await option.check();
    const fenetrePromise = page.waitForEvent('popup');
    await dialogue.locator('.pdf-export-confirm').click();
    const fenetre = await fenetrePromise;
    await expect(fenetre.locator('.obs-pdf'), 'section .obs-pdf produite').toContainText(`D PdfOBS ${s}`, { timeout: 15_000 });
    const boites = await fenetre.locator('.obs-pdf').evaluate((section) => [...section.querySelectorAll(':scope > .obs-pdf-groupe')].map(g => ({
        nom: g.querySelector('.obs-pdf-nom')?.textContent || '',
        resume: g.querySelector('.obs-pdf-resume')?.textContent || '',
        codes: [...g.querySelectorAll('[data-wbs-code]')].map(x => x.dataset.wbsCode),
    })));
    await fenetre.close();
    expect(boites, 'boîtes de l\'organigramme OBS, dans l\'ordre de l\'onglet').toEqual([
        { nom: 'Direction travaux', resume: '1 tâche', codes: ['1'] },
        { nom: 'Durand & Fils <SARL>', resume: '1 tâche · 50%', codes: ['2'] },
        { nom: 'Jean Dupont', resume: '2 tâches · 60%', codes: ['1.1', '3'] },
        { nom: 'Sans responsable', resume: '1 tâche', codes: ['1.2'] },
    ]);

    /* Le dialogue PowerPoint ne la propose pas. */
    const ppt = await ouvrirDialogue(page, 'PPT');
    await expect(ppt.locator('input[value="obs"]'), 'pas d\'option OBS en PowerPoint').toHaveCount(0);
    await ppt.locator('.pdf-export-cancel').click();

    await deleteActiveProject(page);
});
