import { test, expect } from '../fixtures.js';
import { deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* OBS, O2 : le Tableau montre le responsable de chaque tâche, et se trie
 * par lui.
 *
 * LE BESOIN. Depuis O0, une tâche garde son responsable en base ; le plan
 * validé le 18/11/2026 le veut au Tableau, triable : c'est là qu'on voit
 * d'un coup d'œil qui répond de quoi.
 *
 * L'ATTENDU. Une colonne « Responsable », juste avant « Assigné(s) » : les
 * personnes ensemble. Le nom rangé, comme en base (espaces en trop
 * retirés) ; « — » sans responsable. Triable, dans l'ordre alphabétique
 * français (« élodie » avant « Jean », majuscules et accents ignorés) ;
 * une tâche sans responsable vient APRÈS les autres, dans les deux sens.
 *
 * LE JEU, importé :
 *   A  « Zoé Bernard » ;
 *   B  sans responsable ;
 *   C  « ␣␣élodie␣␣␣Martin␣ » : affichée « élodie Martin » ;
 *   D  « Jean Dupont ».
 * Tri croissant : C, D, A, puis B ; décroissant : A, D, C, puis B.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « en-tête « Responsable » absent du Tableau ». Les
 * discriminants passent. */

function jeu(s) {
    const t = (cle, ordre, extra = {}) => ({
        id: `jeu-${cle}`, name: `${cle} TableauOBS ${s}`, description: '',
        startDate: '2026-06-08', endDate: '2026-06-12',
        progress: 0, priority: 'medium', status: 'todo', color: '#6366F1',
        order: ordre, parentId: null, isMilestone: false, isPhase: false, isPermit: false,
        assignees: [], dependencies: [], ...extra,
    });
    return {
        project: { id: 'jeu-projet', name: `E2E OBS Tableau ${s}`, description: '' },
        tasks: [
            t('A', 0, { responsable: 'Zoé Bernard' }),
            t('B', 1),
            t('C', 2, { responsable: '  élodie   Martin ' }),
            t('D', 3, { responsable: 'Jean Dupont' }),
        ],
        resources: [],
    };
}

/** Le Tableau, ligne par ligne : { clé: { en-tête: texte } }, colonnes lues
 *  PAR EN-TÊTE (jamais par position), et l'ordre des clés. Même instrument
 *  que dates-reelles-tableau.spec.js. */
async function tableau(page, s) {
    return page.locator('#boardView table').evaluate((table, s) => {
        const entetes = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
        const lignes = {};
        const ordre = [];
        for (const tr of table.querySelectorAll('tbody tr')) {
            const nom = tr.querySelector('.table-task-name')?.textContent || '';
            const m = nom.match(new RegExp(`^(\\S+) TableauOBS ${s}$`));
            if (!m) continue;
            ordre.push(m[1]);
            const cellules = [...tr.children].map(td => td.textContent.trim());
            lignes[m[1]] = Object.fromEntries(entetes.map((e, i) => [e, cellules[i]]));
        }
        return { entetes, lignes, ordre };
    }, String(s));
}

test('le Tableau montre le responsable, et se trie par lui', async ({ page }) => {
    const s = Date.now();
    const donnees = jeu(s);
    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({ name: 'obs-tableau.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)) });
    await expect(page.locator('#toastContainer .toast', { hasText: `"${donnees.project.name}"` }), 'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });
    await trackActiveProject(page);

    await page.locator('#tabBoard').click();
    await expect(page.locator('#boardView tbody tr').first()).toBeVisible();

    /* DISCRIMINANT 1 — LES QUATRE TÂCHES SONT AU TABLEAU, avec leurs dates
       prévues, dans l'ordre par défaut (par nom). Ferme « une colonne vide
       parce que la ligne manque ». */
    const avant = await tableau(page, s);
    expect(avant.ordre, 'les quatre tâches, triées par nom').toEqual(['A', 'B', 'C', 'D']);
    for (const cle of ['A', 'B', 'C', 'D']) {
        expect(avant.lignes[cle].Début, `la date de début de ${cle} est affichée`).toMatch(/2026/);
    }

    /* DISCRIMINANT 2 — LE RESPONSABLE EST EN MÉMOIRE. Ferme « la colonne
       est vide parce que l'import a perdu le champ ». */
    const enMemoire = await page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getTasks().filter(t => t.name.endsWith(`TableauOBS ${s}`)).map(t => t.responsable ?? null);
    }, String(s));
    expect(enMemoire, 'responsables en mémoire, dans l\'ordre du planning')
        .toEqual(['Zoé Bernard', null, '  élodie   Martin ', 'Jean Dupont']);

    // --- L'ASSERTION CENTRALE ---
    expect(avant.entetes, 'en-tête « Responsable » absent du Tableau').toContain('Responsable');
    expect(avant.entetes.indexOf('Responsable'), '« Responsable » vient juste avant « Assigné(s) »')
        .toBe(avant.entetes.indexOf('Assigné(s)') - 1);
    const L = avant.lignes;
    expect({ A: L.A.Responsable, B: L.B.Responsable, C: L.C.Responsable, D: L.D.Responsable },
        'le responsable rangé, « — » sans responsable')
        .toEqual({ A: 'Zoé Bernard', B: '—', C: 'élodie Martin', D: 'Jean Dupont' });

    /* Tri par responsable : C (élodie), D (Jean), A (Zoé), puis B, sans
       responsable ; décroissant : A, D, C, puis B, toujours après. */
    await page.locator('#boardView th[data-sort-key="responsable"]').click();
    await expect.poll(async () => (await tableau(page, s)).ordre, { message: 'tri par responsable, croissant' }).toEqual(['C', 'D', 'A', 'B']);
    await page.locator('#boardView th[data-sort-key="responsable"]').click();
    await expect.poll(async () => (await tableau(page, s)).ordre, { message: 'tri par responsable, décroissant' }).toEqual(['A', 'D', 'C', 'B']);

    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
});
