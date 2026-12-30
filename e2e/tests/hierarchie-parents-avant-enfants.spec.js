import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Une tâche rangée dans une sous-phase arrive en base à l'import d'un
 * fichier, à la restauration d'une sauvegarde, à la duplication d'un
 * projet, et quand Ctrl+Z rétablit sa phase supprimée, même quand elle
 * précède sa sous-phase dans le fichier ou en mémoire.
 *
 * LE DÉFAUT (relevé le 28/12/2026, par lecture du code) :
 * importProject(), importAllProjects(), duplicateProject() et la
 * synchronisation d'annuler / rétablir écrivent les tâches une à une,
 * « parents d'abord ». Leur tri ne range pourtant que le premier niveau :
 * les tâches sans parent d'abord, puis l'ordre du fichier, ou de la
 * mémoire. Or tasks.parent_id référence tasks(id) (migration 001), et
 * une tâche écrite avant sa sous-phase y serait refusée (23503).
 * upsertTask() n'attend que l'écriture de son parent déjà partie (#229),
 * pas celle qui viendra plus loin dans la boucle.
 *
 * Cet ordre est celui de l'application elle-même :
 * - l'export JSON écrit store.getTasks(), trié par ordre ;
 * - une tâche déposée DANS une phase prend un ordre local (le plus grand
 *   de ses sœurs + 1, ou 0). Il est souvent plus petit que celui de sa
 *   sous-phase, créée au rang global suivant ;
 * - le chargement trie par sort_order : la mémoire suit le même ordre.
 * Le fichier du test reprend cet agencement : la feuille (ordre 0) avant
 * sa sous-phase (ordre 1), sous une phase (ordre 2). Une tâche témoin
 * (ordre 3) est rangée directement sous la phase.
 *
 * Attendu d'après le code :
 * - à l'import et à la restauration, la feuille est refusée. L'erreur est
 *   journalisée, la feuille reste affichée, puis disparaît au
 *   rechargement ;
 * - à la duplication, le refus interrompt la copie : seule la phase est
 *   écrite, et la copie, retirée de la mémoire, reste en base, incomplète ;
 * - supprimer la phase puis la rétablir par Ctrl+Z la rend à l'écran,
 *   mais la feuille, réécrite avant sa sous-phase, est refusée.
 * Le rouge le mesure.
 *
 * LA RÈGLE : un parent est écrit avant ses enfants, à tous les niveaux.
 *
 * Aucune charge active. Les trois projets sont supprimés par le store ;
 * si le test échoue avant, le filet de nettoyage s'en charge, y compris
 * pour une copie que la mémoire ne connaît plus.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. La feuille manque en base après l'import, la restauration et
 * Ctrl+Z, et la copie n'a que sa phase. Les discriminants passent. */

test('une tâche rangée dans une sous-phase arrive en base, à l\'import, à la restauration, à la duplication et après Ctrl+Z', async ({ page }) => {
    const s = Date.now();
    const PHASE = `Phase ${s}`;
    const SOUS = `Sous-phase ${s}`;
    const FEUILLE = `Feuille ${s}`;
    const TEMOIN = `Temoin ${s}`;
    const TOUTES = [FEUILLE, PHASE, SOUS, TEMOIN].sort();
    const NOM_IMPORT = `E2E HierarchieImport ${s}`;
    const NOM_RESTAURE = `E2E HierarchieRestauree ${s}`;

    /* Rangées comme les écrit l'export de l'application : par ordre
       croissant. */
    const taches = (pid) => [
        { id: `f-${s}`, projectId: pid, parentId: `s-${s}`, name: FEUILLE, order: 0,
          startDate: '2027-01-04', endDate: '2027-01-08', progress: 0, status: 'todo', priority: 'medium' },
        { id: `s-${s}`, projectId: pid, parentId: `p-${s}`, name: SOUS, order: 1, isPhase: true,
          startDate: '2027-01-04', endDate: '2027-01-08', progress: 0, status: 'todo', priority: 'medium' },
        { id: `p-${s}`, projectId: pid, parentId: null, name: PHASE, order: 2, isPhase: true,
          startDate: '2027-01-04', endDate: '2027-01-15', progress: 0, status: 'todo', priority: 'medium' },
        { id: `t-${s}`, projectId: pid, parentId: `p-${s}`, name: TEMOIN, order: 3,
          startDate: '2027-01-11', endDate: '2027-01-15', progress: 0, status: 'todo', priority: 'medium' },
    ];
    const projet = (id, name) => ({ id, name, description: '', startDate: '2027-01-04', endDate: '2027-01-15' });
    const fichier = { project: projet(`pi-${s}`, NOM_IMPORT), tasks: taches(`pi-${s}`) };
    const sauvegarde = { type: 'full-backup', projects: [projet(`pr-${s}`, NOM_RESTAURE)], tasks: taches(`pr-${s}`), resources: [] };

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async ({ fichier, sauvegarde, NOM_IMPORT, NOM_RESTAURE, PHASE }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const enBase = async (pid) => {
            if (!pid) return null;
            const lu = await supabase.from('tasks').select('name').eq('project_id', pid);
            return lu.error ? [`erreur ${lu.error.code}`] : (lu.data || []).map((t) => t.name).sort();
        };
        /* Chaque tâche, et le nom de son parent, en mémoire. */
        const parents = (pid) => {
            if (!pid) return null;
            const ts = store.getTasks(pid);
            const nom = (id) => ts.find((t) => t.id === id)?.name ?? null;
            return Object.fromEntries(ts.map((t) => [t.name, nom(t.parentId)]));
        };

        // 1. Import d'un fichier ; 2. restauration d'une sauvegarde complète.
        const importe = await store.importProject(fichier);
        await store.importAllProjects(sauvegarde);
        const restaure = store.getProjects().find((p) => p.name === NOM_RESTAURE) || null;
        const ordreExport = importe ? store.getTasks(importe.id).map((t) => t.name) : null;
        const memoire = { importe: parents(importe?.id), restaure: parents(restaure?.id) };
        const base = { importe: await enBase(importe?.id), restaure: await enBase(restaure?.id) };

        // 3. Duplication du projet importé.
        let copieErreur = null;
        if (importe) {
            try { await store.duplicateProject(importe.id); } catch (e) { copieErreur = e?.code || String(e); }
        }
        /* La copie est cherchée en base, par son nom : en échec,
           duplicateProject() la retire de la mémoire. */
        const lc = await supabase.from('projects').select('id').eq('name', `${NOM_IMPORT} (copie)`);
        const copieId = lc.data?.[0]?.id ?? null;
        base.copie = await enBase(copieId);

        /* 4. Ctrl+Z : la phase du projet importé est supprimée, puis
           rétablie. deleteTask() prend un instantané par tâche supprimée :
           annuler jusqu'à ce que les quatre soient revenues. */
        if (importe) {
            const phase = store.getTasks(importe.id).find((t) => t.name === PHASE);
            if (phase) await store.deleteTask(phase.id);
            for (let i = 0; i < 4 && store.getTasks(importe.id).length < 4; i++) await store.undo();
            memoire.annule = parents(importe.id);
            base.annule = await enBase(importe.id);
        }
        return {
            ids: { importe: importe?.id ?? null, restaure: restaure?.id ?? null, copie: copieId },
            ordreExport, memoire, base, copieErreur,
        };
    }, { fichier, sauvegarde, NOM_IMPORT, NOM_RESTAURE, PHASE });
    for (const id of Object.values(r.ids)) if (id) trackProject(page, id);

    /* DISCRIMINANT — LA HIÉRARCHIE EST LUE EN ENTIER, ET CTRL+Z LA RÉTABLIT.
       Les deux projets sont importés, chaque tâche sous son parent en
       mémoire, et de même après Ctrl+Z. Ferme le mensonge d'un import, ou
       d'une annulation, qui aurait aplati ou écarté une tâche avant
       l'écriture : son absence en base ne dirait alors rien de l'ordre
       d'écriture. */
    const attendue = { [FEUILLE]: SOUS, [SOUS]: PHASE, [PHASE]: null, [TEMOIN]: PHASE };
    expect(r.memoire, 'chaque tâche sous son parent en mémoire, après import, restauration et Ctrl+Z').toEqual({
        importe: attendue, restaure: attendue, annule: attendue,
    });

    /* DISCRIMINANT — L'EXPORT DE L'APPLICATION RANGE LA FEUILLE AVANT SA
       SOUS-PHASE. store.getTasks(), que l'export JSON écrit tel quel, les
       range dans l'ordre du fichier. Ferme le mensonge d'un ordre qu'on ne
       trouverait que dans un fichier écrit à la main. */
    expect(r.ordreExport, 'l\'ordre que l\'export de l\'application écrit').toEqual([FEUILLE, SOUS, PHASE, TEMOIN]);

    /* DISCRIMINANT — LA BASE REÇOIT LES ÉCRITURES. La phase et la tâche
       témoin sont en base après l'import, la restauration et Ctrl+Z, et la
       copie y est, avec sa phase. Ferme le mensonge d'une feuille absente
       parce que rien n'aurait été écrit, ou parce que la lecture viserait
       un autre projet. */
    const a = (liste) => (liste || []).filter((n) => n === PHASE || n === TEMOIN);
    expect({ importe: a(r.base.importe), restaure: a(r.base.restaure), annule: a(r.base.annule), copie: (r.base.copie || []).includes(PHASE) },
        'la phase et la tâche témoin sont en base').toEqual({
        importe: [PHASE, TEMOIN].sort(), restaure: [PHASE, TEMOIN].sort(), annule: [PHASE, TEMOIN].sort(), copie: true,
    });

    // --- L'ASSERTION CENTRALE ---
    expect({ ...r.base, copieErreur: r.copieErreur },
        'chaque tâche arrive en base, à l\'import, à la restauration, à la duplication et après Ctrl+Z').toEqual({
        importe: TOUTES, restaure: TOUTES, copie: TOUTES, annule: TOUTES, copieErreur: null,
    });

    await page.evaluate(async (ids) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        for (const id of ids) if (id) await store.deleteProject(id);
    }, Object.values(r.ids));
});
