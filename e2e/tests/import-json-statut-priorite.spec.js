import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Un import JSON garde une tâche dont le statut ou la priorité sont hors
 * liste, et les ramène à la valeur par défaut.
 *
 * LE DÉFAUT (relevé le 27/12/2026) : store.importProject() recopie chaque
 * tâche du fichier telle quelle (`...t`), statut et priorité compris, et
 * taskToRow() les écrit tels quels. La base n'accepte qu'un statut todo,
 * in_progress ou done, et une priorité low, medium ou high
 * (tasks_status_check, tasks_priority_check) : la ligne entière est
 * refusée. L'import le note dans le journal de synchronisation et
 * poursuit. La tâche s'affiche avec son statut brut, l'import se dit
 * réussi, et elle disparaît au rechargement suivant.
 *
 * L'export de l'application n'écrit que des valeurs de la liste : le
 * défaut touche un fichier retouché à la main ou produit par un autre
 * outil. C'est la règle de contraintes-persistance.spec.js : une valeur
 * illisible est écartée, et la tâche arrive quand même.
 *
 * LA RÈGLE : comme la couleur (#248), une valeur hors liste devient celle
 * d'une tâche nouvelle, statut « todo » et priorité « medium », en mémoire
 * comme en base.
 *
 * Aucune charge active : les valeurs hors liste sont des mots. Le projet
 * est supprimé par le store, dont la promesse suit l'écriture en base ;
 * si le test échoue avant, le filet de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : la tâche hors liste garde ses valeurs brutes en mémoire et
 * manque en base. Les discriminants passent. */

test('un import JSON garde une tâche au statut ou à la priorité hors liste, ramenés à la valeur par défaut', async ({ page }) => {
    const s = Date.now();
    const VALIDE = `Valide ${s}`;
    const HORS_LISTE = `Hors liste ${s}`;
    const fichier = {
        project: { id: `p-${s}`, name: `E2E StatutHorsListe ${s}`, description: '', startDate: '2027-01-04', endDate: '2027-02-26' },
        tasks: [
            { id: `a-${s}`, name: VALIDE, startDate: '2027-01-04', endDate: '2027-01-08', progress: 50,
              status: 'in_progress', priority: 'high' },
            { id: `b-${s}`, name: HORS_LISTE, startDate: '2027-01-11', endDate: '2027-01-15', progress: 0,
              status: 'bloquee', priority: 'urgente' },
        ],
    };

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async (fichier) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const projet = await store.importProject(fichier);
        if (!projet) return { projetId: null };
        const memoire = Object.fromEntries(store.getTasks(projet.id)
            .map((t) => [t.name, { statut: t.status, priorite: t.priority }]));
        const lu = await supabase.from('tasks').select('name, status, priority').eq('project_id', projet.id);
        const base = lu.error ? { erreur: lu.error.code }
            : Object.fromEntries((lu.data || []).map((t) => [t.name, { statut: t.status, priorite: t.priority }]));
        return { projetId: projet.id, memoire, base };
    }, fichier);
    if (r.projetId) trackProject(page, r.projetId);

    /* DISCRIMINANT — LE FICHIER EST LU EN ENTIER. Le projet est importé et
       ses deux tâches sont en mémoire. Ferme le mensonge d'un import qui
       aurait écarté le fichier, ou la tâche, avant même l'écriture. */
    expect({ importe: r.projetId !== null, taches: Object.keys(r.memoire || {}).sort() },
        'le projet et ses deux tâches sont importés').toEqual({ importe: true, taches: [HORS_LISTE, VALIDE].sort() });

    /* DISCRIMINANT — LA BASE REÇOIT L'IMPORT. La tâche valide y est, avec
       son statut et sa priorité. Ferme le mensonge d'une tâche absente
       parce que rien n'aurait été écrit, ou parce que la lecture viserait
       un autre projet. */
    expect(r.base[VALIDE], 'la tâche valide est en base, telle quelle').toEqual({ statut: 'in_progress', priorite: 'high' });

    // --- L'ASSERTION CENTRALE ---
    expect({ memoire: r.memoire[HORS_LISTE], base: r.base[HORS_LISTE] ?? null },
        'la tâche hors liste est gardée, au statut et à la priorité par défaut').toEqual({
        memoire: { statut: 'todo', priorite: 'medium' },
        base: { statut: 'todo', priorite: 'medium' },
    });

    await page.evaluate(async (id) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.deleteProject(id);
    }, r.projetId);
});
