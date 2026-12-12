import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* OBS : à égalité de graphies, la fiche retient celle de la tâche la plus
 * haute DANS LE PLANNING, l'ordre du Gantt.
 *
 * LE DÉFAUT. Les propositions du champ « Responsable » (O1, #203) nomment
 * chaque responsable par sa graphie la plus fréquente ; à égalité, « celle
 * de la tâche la plus haute dans le planning », dit le commentaire de
 * _remplirNomsResponsables. Le code parcourt pourtant store.getTasks(),
 * trié par le champ `order` ; le planning, lui, range une tâche sous sa
 * phase (pré-ordre de getTaskTree, l'ordre des codes WBS). Les deux
 * ordres diffèrent dès qu'un enfant a un `order` plus grand qu'une racine
 * qui le suit au Gantt. La règle annoncée est démentie, et l'organigramme
 * OBS (O4), qui doit nommer chaque responsable comme la fiche, ne pourrait
 * s'accorder avec elle qu'en recopiant l'écart.
 *
 * LE JEU, posé par le store :
 *   P  phase, order 0 ;
 *   Y  racine, order 1, « Jean Dupont » ;
 *   X  enfant de P, order 3, « jean dupont ».
 * Au Gantt : P (1), X (1.1), Y (2). Selon `order` : P, Y, X. Les deux
 * graphies apparaissent une fois chacune : à égalité, X, plus haute au
 * planning, l'emporte.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : la fiche propose « Jean Dupont » au lieu de « jean dupont ».
 * Les discriminants passent. */

test('à égalité, la fiche nomme le responsable comme la tâche la plus haute du planning', async ({ page }) => {
    const s = String(Date.now());
    await page.goto('index.html');
    await createProject(page, `E2E OBS ordre ${s}`);

    const ordres = await page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const p = store.addTask({ name: `P Ordre ${s}`, isPhase: true, order: 0, startDate: '2026-09-07', endDate: '2026-09-11' });
        store.addTask({ name: `Y Ordre ${s}`, order: 1, startDate: '2026-09-14', endDate: '2026-09-18', responsable: 'Jean Dupont' });
        store.addTask({ name: `X Ordre ${s}`, parentId: p.id, order: 3, startDate: '2026-09-07', endDate: '2026-09-11', responsable: 'jean dupont' });
        await store.attendreEcritures();
        const cle = (t) => t.name.split(' ')[0];
        const { codes } = store.getWbs();
        const taches = store.getTasks().filter(t => t.name.endsWith(`Ordre ${s}`));
        return {
            codes: Object.fromEntries(taches.map(t => [cle(t), codes.get(t.id)])),
            parOrder: taches.map(cle),
        };
    }, s);

    /* DISCRIMINANT 1 — L'ORDRE DU PLANNING EST CELUI QU'ON CROIT : X, sous
       sa phase, précède Y. Ferme « X l'emporterait pour une autre raison ». */
    expect(ordres.codes, 'codes WBS : l\'ordre du Gantt').toEqual({ P: '1', X: '1.1', Y: '2' });

    /* DISCRIMINANT 2 — L'ORDRE DE `order` EN DIFFÈRE : Y avant X. Sans cet
       écart, le test ne départagerait pas les deux ordres. */
    expect(ordres.parOrder, 'ordre de store.getTasks()').toEqual(['P', 'Y', 'X']);

    await page.locator('#addTaskBtn').click();
    const modal = page.locator('#taskModalOverlay');
    await expect(modal, 'la fiche s\'ouvre').toBeVisible();
    const champ = modal.locator('#fichePanneau-general').getByLabel('Responsable', { exact: true });
    await expect(champ, 'le champ « Responsable » est là').toHaveCount(1);

    // --- L'ASSERTION CENTRALE ---
    const propositions = await champ.evaluate(el => [...(el.list?.options || [])].map(o => o.value));
    expect(propositions, 'à égalité, la graphie de la tâche la plus haute du planning (X)').toEqual(['jean dupont']);

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await deleteActiveProject(page);
});
