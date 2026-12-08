import { test, expect } from '../fixtures.js';
import { deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* Import MS Project : les phases suivent leurs enfants DÈS L'IMPORT.
 *
 * LE DÉFAUT. L'import JSON (store.js, importProject) et l'import Excel
 * (importFromExcel) recalculent toutes les phases du projet importé —
 * « comme au chargement (_loadProjectData) : sans cela, elles gardaient les
 * dates et l'avancement du fichier jusqu'au rechargement suivant ». L'import
 * XML ne le fait pas. Il écarte pourtant les dates réelles des
 * récapitulatives au motif que « la phase les tire de ses enfants
 * (_recalculatePhase) » — recalcul qui n'a jamais lieu. Résultat, jusqu'au
 * rechargement : la phase garde l'avancement du fichier et n'a aucune date
 * réelle ; au rechargement, elle change sous les yeux de l'utilisateur.
 *
 * LE JEU, tel que l'écrit MS Project :
 *   P  récapitulative, 08 → 15/06/2026, 83 % (MS Project pondère par la
 *      durée : 5 jours faits sur 6), Début réel 08/06 ;
 *   A  08 → 12/06, 5 jours, 100 %, réel 08 → 12 ;
 *   B  15/06, 1 jour, 0 %, aucun réel.
 * La règle de l'application (_recalculatePhase) : dates de bout en bout des
 * enfants, avancement moyen (100 + 0) / 2 = 50 %, Début réel le plus tôt des
 * enfants, Fin réelle seulement quand tous en ont une.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « la phase suit ses enfants dès l'import » (reçu : 83 %, réel
 * —→—). Les discriminants passent, et le témoin après rechargement AUSSI :
 * l'assertion centrale est « soft » pour qu'il s'exécute dans le rouge et
 * prouve que l'attendu est bien ce que l'application calcule au
 * chargement. */

const TACHES = [
    // clé, niveau, récap., début, fin, %, début réel, fin réelle
    ['P', 1, true, '2026-06-08', '2026-06-15', 83, '2026-06-08T08:00:00', null],
    ['A', 2, false, '2026-06-08', '2026-06-12', 100, '2026-06-08T08:00:00', '2026-06-12T17:00:00'],
    ['B', 2, false, '2026-06-15', '2026-06-15', 0, null, null],
];

function xml(nomProjet, s) {
    const lignes = TACHES.map(([cle, niveau, recap, debut, fin, pct, ds, df], i) => {
        const uid = i + 1;
        return `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>${cle} Phases ${s}</Name><OutlineLevel>${niveau}</OutlineLevel>` +
            (recap ? '<Summary>1</Summary>' : '') +
            `<Start>${debut}T08:00:00</Start><Finish>${fin}T17:00:00</Finish>` +
            `<PercentComplete>${pct}</PercentComplete>` +
            (ds ? `<ActualStart>${ds}</ActualStart>` : '') + (df ? `<ActualFinish>${df}</ActualFinish>` : '') +
            `</Task>`;
    }).join('\n      ');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
   <Name>${nomProjet}</Name>
   <Tasks>
      <Task><UID>0</UID><ID>0</ID><Name>${nomProjet}</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
      ${lignes}
   </Tasks>
</Project>`;
}

/** Projet actif, et « clé:début→fin avancement% réel début→fin » de chaque
 *  tâche, lu dans le store VIVANT ; plus la parenté, par clés. */
async function lire(page, s) {
    return page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const une = (c) => {
            const x = store.getTasks().filter(t => t.name === `${c} Phases ${s}`);
            return x.length === 1 ? x[0] : null;
        };
        const ligne = (c) => {
            const t = une(c);
            return t ? `${c}:${t.startDate}→${t.endDate} ${t.progress}% réel ${t.actualStart ?? '—'}→${t.actualFinish ?? '—'}` : `${c}:absente ou en double`;
        };
        const p = une('P');
        return {
            projet: store.getActiveProject()?.name ?? null,
            phase: ligne('P'),
            enfants: [ligne('A'), ligne('B')],
            parente: {
                pEstPhase: !!p?.isPhase,
                aSousP: !!p && une('A')?.parentId === p.id,
                bSousP: !!p && une('B')?.parentId === p.id,
            },
        };
    }, String(s));
}

const PHASE_ATTENDUE = 'P:2026-06-08→2026-06-15 50% réel 2026-06-08→—';

test('l\'import MS Project recalcule les phases dès l\'import, comme les imports JSON et Excel', async ({ page }) => {
    const s = Date.now();
    const nomProjet = `E2E ImportXmlPhases ${s}`;
    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({ name: 'import-phases.xml', mimeType: 'application/xml', buffer: Buffer.from(xml(nomProjet, s)) });
    await expect.poll(async () => (await lire(page, s)).projet,
        { message: 'le projet importé doit devenir le projet actif', timeout: 15_000 }).toBe(nomProjet);
    await trackActiveProject(page);

    /* DISCRIMINANT — L'IMPORT EST ALLÉ À SON TERME : le toast ne paraît
       qu'après l'écriture en base (et, corrigé, après le recalcul). */
    await expect(page.locator('#toastContainer .toast', { hasText: nomProjet }),
        'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });

    const lu = await lire(page, s);

    /* DISCRIMINANT — P EST UNE PHASE, PARENTE DE A ET B. Ferme « la
       parenté n'a pas été lue » : sans enfants, aucun recalcul possible. */
    expect(lu.parente, 'P phase, parente de A et B').toEqual({ pEstPhase: true, aSousP: true, bSousP: true });

    /* DISCRIMINANT — LES ENFANTS SONT CEUX DU FICHIER, dates réelles
       comprises (lecture vérifiée par dates-reelles-import-xml). Ferme
       « l'attendu de la phase repose sur des enfants différents ». */
    expect(lu.enfants, 'A et B tels que dans le fichier').toEqual([
        'A:2026-06-08→2026-06-12 100% réel 2026-06-08→2026-06-12',
        'B:2026-06-15→2026-06-15 0% réel —→—',
    ]);

    // --- L'ASSERTION CENTRALE ---
    expect.soft(lu.phase, 'la phase suit ses enfants dès l\'import').toBe(PHASE_ATTENDUE);

    /* TÉMOIN — APRÈS RECHARGEMENT, _loadProjectData recalcule les phases :
       la même valeur, avant comme après le correctif. Il prouve que
       l'attendu ci-dessus est la règle de l'application, et non une valeur
       inventée par le test. */
    await page.reload();
    await waitForAppReady(page);
    await expect.poll(async () => (await lire(page, s)).phase,
        { message: 'après rechargement, la phase recalculée', timeout: 15_000 }).toBe(PHASE_ATTENDUE);

    await deleteActiveProject(page);
});
