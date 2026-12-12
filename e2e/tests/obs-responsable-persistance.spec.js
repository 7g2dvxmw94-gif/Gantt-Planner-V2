import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackActiveProject, trackProject } from '../cleanup.js';

/* OBS, O0 : une tâche garde son responsable en base.
 *
 * LE BESOIN. Première marche de l'OBS (plan validé le 18/11/2026) : avant
 * que la fiche le saisisse (O1), que le Tableau l'affiche (O2) ou que
 * l'organigramme regroupe par lui (O4, O5), le modèle doit garder le
 * responsable d'une tâche. L'import JSON, la copie d'une tâche et celle
 * d'un projet recopient la tâche telle quelle (`...t`), mais taskToRow()
 * n'écrit que les champs qu'il nomme, et rowToTask() ne relit que les
 * siens : au rechargement, le responsable disparaît.
 *
 * LES RÈGLES (décisions du 18/11) : un nom simple, en saisie libre ; pas
 * d'héritage, une tâche sans responsable n'emprunte pas celui de sa phase.
 * Le nom est rangé avant l'écriture : espaces de tête et de queue retirés,
 * suite d'espaces réduite à une. Un nom vide, ou qui n'est pas du texte,
 * ne compte pas (null).
 *
 * LE JEU, importé sous la forme d'un export :
 *   P  phase, responsable « Direction travaux » ;
 *   A  enfant de P, responsable « Jean Dupont » ;
 *   B  enfant de P, sans responsable → null : rien n'est hérité de P ;
 *   C  responsable « ␣␣Marie␣␣␣Martin␣␣ » → « Marie Martin » ;
 *   D  responsable « ␣␣␣ » → null ;
 *   E  responsable 42, un nombre → null.
 * Puis A est dupliquée, et le projet entier est copié.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : les responsables relus après rechargement valent tous
 * « undefined ». Les discriminants passent. */

const CLES = ['P', 'A', 'B', 'C', 'D', 'E'];

function jeu(s) {
    const tache = (cle, ordre, extra = {}) => ({
        id: `jeu-${cle}`, name: `${cle} OBS ${s}`, description: '',
        startDate: '2026-06-01', endDate: '2026-06-05',
        progress: 0, priority: 'medium', status: 'todo', color: '#6366F1',
        order: ordre, parentId: null, isMilestone: false, isPhase: false, isPermit: false,
        assignees: [], dependencies: [], ...extra,
    });
    return {
        project: { id: 'jeu-projet', name: `E2E OBS ${s}`, description: '' },
        tasks: [
            tache('P', 0, { isPhase: true, responsable: 'Direction travaux' }),
            tache('A', 1, { parentId: 'jeu-P', responsable: 'Jean Dupont' }),
            tache('B', 2, { parentId: 'jeu-P' }),
            tache('C', 3, { responsable: '  Marie   Martin  ' }),
            tache('D', 4, { responsable: '   ' }),
            tache('E', 5, { responsable: 42 }),
        ],
        resources: [],
    };
}

/** Les tâches du projet nommé `nomProjet`, par clé (première lettre du
 *  nom ; « A+ » pour la copie de A) : combien portent ce nom, et le
 *  responsable de la première, rendu en texte pour distinguer « absent »
 *  (undefined) de « vide » (null).
 *
 *  `deLaBase` : ouvrir d'abord le projet, ce qui relit ses tâches dans la
 *  base (setActiveProject → _loadProjectData). Indispensable après le
 *  rechargement : le démarrage ne charge que les tâches du projet ouvert,
 *  et celles de l'autre projet manqueraient. À éviter avant : la relecture
 *  remplacerait l'état en mémoire, que le discriminant 1 doit lire. */
const relire = (page, nomProjet, s, { deLaBase = false } = {}) => page.evaluate(async ({ nomProjet, s, cles, deLaBase }) => {
    const { store } = await import(new URL('js/store.js', document.baseURI).href);
    const projet = store.getProjects().find(p => p.name === nomProjet);
    if (!projet) return null;
    if (deLaBase) await store.setActiveProject(projet.id);
    const taches = store.getTasks(projet.id);
    const lire = (nom) => {
        const memes = taches.filter(t => t.name === nom);
        return { nombre: memes.length, responsable: memes.length ? String(memes[0].responsable) : '—' };
    };
    const r = { id: projet.id };
    for (const cle of cles) r[cle] = lire(`${cle} OBS ${s}`);
    r['A+'] = lire(`A OBS ${s} (copie)`);
    return r;
}, { nomProjet, s, cles: CLES, deLaBase });

test('une tâche garde son responsable en base, à l\'import JSON comme à la copie d\'une tâche ou d\'un projet', async ({ page }) => {
    const s = String(Date.now());
    const donnees = jeu(s);
    const nomProjet = donnees.project.name;

    const erreurs = [];
    page.on('console', m => { if (m.type() === 'error') erreurs.push(m.text()); });

    await page.goto('index.html');
    await waitForAppReady(page);
    await expect(page.locator('#importBtn'), 'le bouton « Importer » doit être là').toBeVisible({ timeout: 10_000 });
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await selecteur).setFiles({
        name: 'obs-responsable.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)),
    });
    await expect.poll(() => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getActiveProject()?.name ?? null;
    }), { message: 'le projet importé doit devenir le projet actif', timeout: 15_000 }).toBe(nomProjet);
    const idSource = await trackActiveProject(page);
    await expect(page.locator('#toastContainer .toast', { hasText: `"${nomProjet}"` }),
        'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });

    /* La copie de A, puis celle du projet entier, qui attend sa propre
       synchronisation. Toutes les écritures en base sont attendues avant
       le rechargement, qui doit relire la base et non un état en vol. */
    const idCopie = await page.evaluate(async ({ s, id }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const a = store.getTasks(id).find(t => t.name === `A OBS ${s}`);
        store.dupliquerTache(a.id, `A OBS ${s} (copie)`);
        await store.attendreEcritures();
        const copie = await store.duplicateProject(id);
        await store.attendreEcritures();
        return copie?.id ?? null;
    }, { s, id: idSource });
    trackProject(page, idCopie);

    /* DISCRIMINANT 1 — AVANT RECHARGEMENT, LE RESPONSABLE EST EN MÉMOIRE,
       dans la tâche importée, dans la copie de A et dans le projet copié.
       Ferme « l'import ou la copie ne transportent pas le champ » : la
       base n'aurait alors rien eu à garder. */
    const avant = await relire(page, nomProjet, s);
    const copieAvant = await relire(page, `${nomProjet} (copie)`, s);
    expect([avant?.A.responsable, avant?.['A+'].responsable, copieAvant?.A.responsable],
        'avant rechargement : A, sa copie et A dans le projet copié portent « Jean Dupont »')
        .toEqual(['Jean Dupont', 'Jean Dupont', 'Jean Dupont']);

    /* DISCRIMINANT 2 — LA BASE N'A REFUSÉ AUCUNE ÉCRITURE de tâche ni de
       projet. Ferme « une ligne rejetée » : un responsable relu nul ne
       prouverait alors rien sur la règle. */
    expect(erreurs.filter(e => /upsertTask|duplicateProject|upsertProject/.test(e)),
        'aucune écriture refusée par la base').toEqual([]);

    await page.reload();
    await waitForAppReady(page);

    const source = await relire(page, nomProjet, s, { deLaBase: true });
    const copie = await relire(page, `${nomProjet} (copie)`, s, { deLaBase: true });

    /* DISCRIMINANT 3 — LES DEUX PROJETS SONT RELUS DE LA BASE, sous leurs
       identifiants. Ferme « le projet copié n'a pas survécu » et « on relit
       un autre projet du même nom ». */
    expect([source?.id, copie?.id], 'source et copie relus après rechargement').toEqual([idSource, idCopie]);

    /* DISCRIMINANT 4 — CHAQUE TÂCHE EST LÀ, UNE FOIS, dans chacun des deux
       projets. Ferme « la tâche est perdue » : son responsable manquerait
       pour une autre raison que celle mesurée ici. */
    const nombres = (r) => Object.fromEntries([...CLES, 'A+'].map(c => [c, r[c].nombre]));
    const unParCle = Object.fromEntries([...CLES, 'A+'].map(c => [c, 1]));
    expect({ source: nombres(source), copie: nombres(copie) }, 'chaque tâche relue une fois, dans chaque projet')
        .toEqual({ source: unParCle, copie: unParCle });

    // --- L'ASSERTION CENTRALE ---
    const responsables = (r) => Object.fromEntries([...CLES, 'A+'].map(c => [c, r[c].responsable]));
    const attendus = {
        P: 'Direction travaux',
        A: 'Jean Dupont',
        B: 'null',
        C: 'Marie Martin',
        D: 'null',
        E: 'null',
        'A+': 'Jean Dupont',
    };
    expect({ source: responsables(source), copie: responsables(copie) }, 'responsables relus après rechargement')
        .toEqual({ source: attendus, copie: attendus });
});
