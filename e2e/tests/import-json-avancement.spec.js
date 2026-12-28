import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Un import JSON garde une tâche dont l'avancement est hors de 0–100, ou
 * n'est pas entier, et le ramène à un entier de 0 à 100.
 *
 * LE DÉFAUT (relevé le 28/12/2026, par lecture du code) :
 * store.importProject() recopie chaque tâche du fichier telle quelle
 * (`...t`), avancement compris, et taskToRow() l'écrit tel quel
 * (`progress: t.progress ?? 0`). La migration 001 du dépôt déclare la
 * colonne `integer check (progress between 0 and 100)`. Si la base
 * réelle la déclare ainsi, une tâche à 150 %, à -5 % ou à 33,5 % y est
 * refusée en entier, et disparaît au rechargement suivant, comme un
 * statut hors liste avant #253. Ce test le mesure, en lisant la base.
 *
 * L'export de l'application n'écrit que des entiers de 0 à 100 : le
 * défaut touche un fichier retouché à la main ou produit par un autre
 * outil. C'est la règle de #253 et de #255 : une valeur illisible est
 * écartée, et la tâche arrive quand même.
 *
 * LA RÈGLE : un avancement est un entier de 0 à 100. Un nombre est
 * arrondi, puis borné (150 devient 100, -5 devient 0) ; ce qui n'est pas
 * un nombre devient 0, l'avancement d'une tâche nouvelle. En mémoire
 * comme en base.
 *
 * Aucune charge active : les valeurs sont des nombres. Le projet est
 * supprimé par le store, dont la promesse suit l'écriture en base ; si le
 * test échoue avant, le filet de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les trois tâches gardent leur avancement brut en mémoire. La
 * base dira si elle les refuse (absentes) ou les garde (brutes). Les
 * discriminants passent. */

test('un import JSON garde une tâche à l\'avancement hors de 0–100 ou non entier, ramené à un entier de 0 à 100', async ({ page }) => {
    const s = Date.now();
    const VALIDE = `Valide ${s}`;
    const DESSUS = `Au-dessus ${s}`;
    const DESSOUS = `En dessous ${s}`;
    const DECIMAL = `Decimal ${s}`;
    const fichier = {
        project: { id: `p-${s}`, name: `E2E AvancementHorsBornes ${s}`, description: '', startDate: '2027-01-04', endDate: '2027-02-26' },
        tasks: [
            { id: `a-${s}`, name: VALIDE, startDate: '2027-01-04', endDate: '2027-01-08', progress: 40,
              status: 'in_progress', priority: 'medium' },
            { id: `b-${s}`, name: DESSUS, startDate: '2027-01-11', endDate: '2027-01-15', progress: 150,
              status: 'in_progress', priority: 'medium' },
            { id: `c-${s}`, name: DESSOUS, startDate: '2027-01-18', endDate: '2027-01-22', progress: -5,
              status: 'todo', priority: 'medium' },
            { id: `d-${s}`, name: DECIMAL, startDate: '2027-01-25', endDate: '2027-01-29', progress: 33.5,
              status: 'in_progress', priority: 'medium' },
        ],
    };

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async (fichier) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const projet = await store.importProject(fichier);
        if (!projet) return { projetId: null };
        const memoire = Object.fromEntries(store.getTasks(projet.id).map((t) => [t.name, t.progress]));
        const lu = await supabase.from('tasks').select('name, progress').eq('project_id', projet.id);
        const base = lu.error ? { erreur: lu.error.code }
            : Object.fromEntries((lu.data || []).map((t) => [t.name, t.progress]));
        return { projetId: projet.id, memoire, base };
    }, fichier);
    if (r.projetId) trackProject(page, r.projetId);

    /* DISCRIMINANT — LE FICHIER EST LU EN ENTIER. Le projet est importé et
       ses quatre tâches sont en mémoire. Ferme le mensonge d'un import qui
       aurait écarté le fichier, ou une tâche, avant même l'écriture :
       l'absence en base ne prouverait alors rien sur l'avancement. */
    expect({ importe: r.projetId !== null, taches: Object.keys(r.memoire || {}).sort() },
        'le projet et ses quatre tâches sont importés').toEqual({
        importe: true, taches: [DECIMAL, DESSOUS, DESSUS, VALIDE].sort(),
    });

    /* DISCRIMINANT — LA BASE REÇOIT L'IMPORT. La tâche valide y est, avec
       son avancement. Ferme le mensonge d'une tâche absente parce que rien
       n'aurait été écrit, ou parce que la lecture viserait un autre
       projet. */
    expect({ memoire: r.memoire[VALIDE], base: r.base[VALIDE] ?? null },
        'la tâche valide est en mémoire et en base, telle quelle').toEqual({ memoire: 40, base: 40 });

    // --- L'ASSERTION CENTRALE ---
    const lire = (nom) => ({ memoire: r.memoire[nom], base: r.base[nom] ?? null });
    expect({ dessus: lire(DESSUS), dessous: lire(DESSOUS), decimal: lire(DECIMAL) },
        'chaque tâche est gardée, à un avancement entier de 0 à 100').toEqual({
        dessus: { memoire: 100, base: 100 },
        dessous: { memoire: 0, base: 0 },
        decimal: { memoire: 34, base: 34 },
    });

    await page.evaluate(async (id) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.deleteProject(id);
    }, r.projetId);
});
