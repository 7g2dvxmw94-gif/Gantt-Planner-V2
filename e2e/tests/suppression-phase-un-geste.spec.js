import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Supprimer une phase est un seul geste : un seul Ctrl+Z la rend, avec
 * toutes ses tâches, à tous les niveaux, à l'écran comme en base.
 *
 * LE DÉFAUT (relevé le 28/12/2026, en écrivant le test de #259) :
 * deleteTask() supprime d'abord les enfants, par un appel à lui-même pour
 * chacun. Chaque appel prend un instantané d'annulation. Supprimer une
 * phase empile donc un instantané par tâche supprimée. Le premier Ctrl+Z
 * ne rend que l'état d'avant la DERNIÈRE suppression : la phase et sa
 * dernière enfant, sans la sous-phase ni ce qu'elle contient. L'utilisateur
 * croit sa sous-phase perdue ; il faut d'autres Ctrl+Z pour la retrouver,
 * puis deux encore, sans effet visible, avant d'atteindre le geste
 * précédent. Les deux boutons Supprimer (menu de la tâche, fiche)
 * appellent store.deleteTask().
 *
 * Attendu d'après le code : après un Ctrl+Z, seules la phase et la tâche
 * témoin, sa dernière enfant, sont revenues. Le rouge le mesure.
 *
 * LA RÈGLE : un geste, un instantané.
 *
 * Aucune charge active. Le projet est supprimé par le store ; si le test
 * échoue avant, le filet de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

test('un seul Ctrl+Z rend une phase supprimée, avec toutes ses tâches', async ({ page }) => {
    const s = Date.now();
    const PHASE = `Phase ${s}`;
    const SOUS = `Sous-phase ${s}`;
    const FEUILLE = `Feuille ${s}`;
    const TEMOIN = `Temoin ${s}`;
    const TOUTES = [FEUILLE, PHASE, SOUS, TEMOIN].sort();

    const t = (id, parentId, name, order, extra = {}) => ({ id, projectId: `p-${s}`, parentId, name, order,
        startDate: '2027-01-04', endDate: '2027-01-08', progress: 0, status: 'todo', priority: 'medium', ...extra });
    const fichier = {
        project: { id: `p-${s}`, name: `E2E SuppressionPhase ${s}`, description: '', startDate: '2027-01-04', endDate: '2027-01-15' },
        tasks: [
            t(`ph-${s}`, null, PHASE, 0, { isPhase: true }),
            t(`so-${s}`, `ph-${s}`, SOUS, 1, { isPhase: true }),
            t(`fe-${s}`, `so-${s}`, FEUILLE, 2),
            t(`te-${s}`, `ph-${s}`, TEMOIN, 3),
        ],
    };

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async ({ fichier, PHASE }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const enBase = async (pid) => {
            const lu = await supabase.from('tasks').select('name').eq('project_id', pid);
            return lu.error ? [`erreur ${lu.error.code}`] : (lu.data || []).map((x) => x.name).sort();
        };
        const enMemoire = (pid) => store.getTasks(pid).map((x) => x.name).sort();

        const projet = await store.importProject(fichier);
        if (!projet) return { id: null };
        const avant = { memoire: enMemoire(projet.id), base: await enBase(projet.id) };

        // La suppression de la phase, puis UN Ctrl+Z.
        const phase = store.getTasks(projet.id).find((x) => x.name === PHASE);
        await store.deleteTask(phase.id);
        const supprimee = { memoire: enMemoire(projet.id), base: await enBase(projet.id) };
        const annule = await store.undo();
        const apres = { memoire: enMemoire(projet.id), base: await enBase(projet.id) };
        return { id: projet.id, avant, supprimee, annule, apres };
    }, { fichier, PHASE });
    if (r.id) trackProject(page, r.id);

    /* DISCRIMINANT — LA HIÉRARCHIE EST ÉCRITE. Avant la suppression, les
       quatre tâches sont en mémoire et en base. Ferme le mensonge d'une
       tâche absente après Ctrl+Z parce qu'elle n'aurait jamais été
       écrite. */
    expect(r.avant, 'les quatre tâches, avant la suppression').toEqual({ memoire: TOUTES, base: TOUTES });

    /* DISCRIMINANT — LA SUPPRESSION A LIEU, ET CTRL+Z RÉPOND. Plus aucune
       tâche, en mémoire comme en base, puis une annulation effectuée.
       Ferme le mensonge de tâches « rendues » qui n'auraient jamais quitté
       la base, ou d'une annulation refusée. */
    expect({ supprimee: r.supprimee, annule: r.annule }, 'la phase supprimée, puis une annulation effectuée')
        .toEqual({ supprimee: { memoire: [], base: [] }, annule: true });

    // --- L'ASSERTION CENTRALE ---
    expect(r.apres, 'un seul Ctrl+Z rend les quatre tâches, en mémoire et en base').toEqual({ memoire: TOUTES, base: TOUTES });

    await page.evaluate(async (id) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        if (id) await store.deleteProject(id);
    }, r.id);
});
