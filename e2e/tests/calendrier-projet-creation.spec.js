import { test, expect } from '../fixtures.js';
import { createProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject, trackProject } from '../cleanup.js';

/* Calendrier par projet, C3 : un projet reçoit son calendrier à la
 * naissance — création, duplication, import JSON.
 *
 * LE BESOIN : depuis C1, un projet sans calendrier propre suit celui du
 * COMPTE. Un projet créé après la migration 031 naissait sans calendrier :
 * changer plus tard le calendrier du compte déplaçait ses dates. Et la
 * copie d'un projet, comme un projet importé avec son calendrier, le
 * portaient en mémoire mais pas en base : upsert_project n'écrit pas la
 * colonne calendar. Au rechargement, il était perdu.
 *
 * LA RÈGLE : un projet créé reçoit une copie du calendrier du compte ; une
 * copie, celui du projet copié ; un import JSON, celui du fichier (à
 * défaut, celui du compte). Le calendrier est écrit en base avec le
 * projet : il est relu après rechargement.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 3 failed, chacun sur son
 * assertion centrale (calendrier relu nul). Les discriminants passent. */

const SIX_JOURS = { workingDays: [1, 2, 3, 4, 5, 6], holidays: [], useFrenchHolidays: false, alsaceMoselle: false };

/** Le projet nommé `nom`, tel que relu de la base, et le calendrier du compte. */
const relire = (page, nom) => page.evaluate(async (nom) => {
    const { store } = await import(new URL('js/store.js', document.baseURI).href);
    const p = store.getProjects().find(x => x.name === nom);
    return {
        existe: !!p,
        id: p?.id ?? null,
        calendrier: p ? (p.calendar ?? null) : undefined,
        compte: store.getCalendrierCompte(),
    };
}, nom);

async function recharger(page) {
    await page.reload();
    await waitForAppReady(page);
}

test('un projet créé reçoit une copie du calendrier du compte, relue de la base', async ({ page }) => {
    const nom = `E2E CalCreation ${Date.now()}`;
    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, nom);

    await recharger(page);
    const r = await relire(page, nom);

    /* DISCRIMINANT — LE PROJET A BIEN ÉTÉ ÉCRIT EN BASE. Ferme « le projet
       lui-même n'a pas survécu au rechargement » : un calendrier absent ne
       prouverait alors rien. */
    expect(r.existe, 'projet relu après rechargement').toBe(true);

    // --- L'ASSERTION CENTRALE ---
    expect(r.calendrier, 'le projet créé a son propre calendrier en base').not.toBeNull();
    expect(r.calendrier.workingDays, 'copie des jours ouvrés du compte').toEqual(r.compte.workingDays);
    expect(r.calendrier.useFrenchHolidays, 'copie du choix des fériés du compte').toBe(r.compte.useFrenchHolidays !== false);
});

test('la copie d\'un projet garde son calendrier, relu de la base', async ({ page }) => {
    const nom = `E2E CalDuplication ${Date.now()}`;
    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, nom);

    const copieId = await page.evaluate(async (cal) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const id = store.getActiveProject().id;
        if (!(await store.setProjectCalendar(id, cal))) return null;
        const copie = await store.duplicateProject(id);
        return copie?.id ?? null;
    }, SIX_JOURS);
    trackProject(page, copieId);
    expect(copieId, 'calendrier du projet source écrit, puis projet dupliqué').not.toBeNull();

    await recharger(page);
    const source = await relire(page, nom);
    const copie = await relire(page, `${nom} (copie)`);

    /* DISCRIMINANT — LE SOURCE A RELU SON CALENDRIER (C0, C2). Ferme « le
       calendrier n'a jamais été écrit » : la copie n'aurait rien à garder. */
    expect(source.calendrier?.workingDays, 'source : samedi ouvré, relu de la base').toEqual([1, 2, 3, 4, 5, 6]);

    /* DISCRIMINANT — LA COPIE EXISTE EN BASE. */
    expect(copie.existe, 'copie relue après rechargement').toBe(true);

    /* DISCRIMINANT — LE COMPTE CHÔME LE SAMEDI : un calendrier « hérité »
       du compte ne pourrait pas passer pour celui du source. */
    expect(copie.compte.workingDays, 'samedi chômé au calendrier du compte').not.toContain(6);

    // --- L'ASSERTION CENTRALE ---
    expect(copie.calendrier?.workingDays ?? null, 'la copie garde le calendrier du source en base').toEqual([1, 2, 3, 4, 5, 6]);
});

test('un projet importé en JSON garde le calendrier du fichier, relu de la base', async ({ page }) => {
    const s = Date.now();
    const donnees = {
        project: { id: 'jeu-projet', name: `E2E CalImport ${s}`, description: '', calendar: SIX_JOURS },
        tasks: [{
            id: 'jeu-a', name: `A CalImport ${s}`, description: '', startDate: '2026-06-01', endDate: '2026-06-05',
            progress: 0, priority: 'medium', status: 'todo', color: '#6366F1', order: 0, parentId: null,
            isMilestone: false, isPhase: false, isPermit: false, assignees: [], dependencies: [],
        }],
        resources: [],
    };

    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({ name: 'calendrier-import.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)) });
    await expect.poll(() => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getActiveProject()?.name ?? null;
    }), { message: 'le projet importé doit devenir le projet actif', timeout: 15_000 }).toBe(donnees.project.name);
    await trackActiveProject(page);
    await expect(page.locator('#toastContainer .toast', { hasText: `"${donnees.project.name}"` }),
        'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });

    await recharger(page);
    const r = await relire(page, donnees.project.name);

    /* DISCRIMINANT — LE PROJET IMPORTÉ EST EN BASE. */
    expect(r.existe, 'projet importé relu après rechargement').toBe(true);

    /* DISCRIMINANT — LE COMPTE CHÔME LE SAMEDI. */
    expect(r.compte.workingDays, 'samedi chômé au calendrier du compte').not.toContain(6);

    // --- L'ASSERTION CENTRALE ---
    expect(r.calendrier?.workingDays ?? null, 'le projet importé garde le calendrier du fichier en base').toEqual([1, 2, 3, 4, 5, 6]);
});
