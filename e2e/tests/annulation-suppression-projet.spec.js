import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Annuler la suppression d'un projet le rend en base avec ses ressources,
 * leurs rattachements aux autres projets et leurs affectations, pas
 * seulement à l'écran.
 *
 * LE DÉFAUT (relevé le 29/12/2026, par lecture du code, puis au banc) :
 * deleteProject() retire de la mémoire le projet et ses tâches, mais pas
 * ses ressources. En base, delete_project supprime le projet, et la
 * cascade (migrations 001 et 027) emporte ses ressources, leurs
 * rattachements aux autres projets et toutes leurs affectations, y compris
 * aux tâches des autres projets.
 *
 * Ctrl+Z réécrit en base ce qui diffère entre la mémoire et l'instantané
 * rendu (_synchroniserRestauration). Les ressources, le rattachement de
 * l'autre projet et l'affectation de sa tâche, restés en mémoire, ne
 * diffèrent pas : rien de tout cela n'est réécrit. Les affectations des
 * tâches du projet, réécrites avec elles, désignent une ressource absente,
 * et la base les refuse. À l'écran, tout revient ; au rechargement, la
 * ressource, son rattachement et ses affectations ont disparu.
 *
 * Attendu d'après le code : après Ctrl+Z, le projet et sa tâche sont en
 * base, mais ni la ressource, ni le rattachement, ni aucune affectation.
 * Le rouge le mesure.
 *
 * LA RÈGLE : ce que Ctrl+Z rend à l'écran, il le rend en base.
 *
 * Aucune charge active. Les deux projets sont supprimés par le store ; si
 * le test échoue avant, le filet de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

test('annuler la suppression d\'un projet rend en base ses ressources, leurs rattachements et leurs affectations', async ({ page }) => {
    const s = Date.now();
    const RESSOURCE = `Ressource ${s}`;
    const TACHE = `Tache ${s}`;
    const TACHE_EMPRUNTEUSE = `Tache emprunteuse ${s}`;
    const tache = (id, projectId, name, extra = {}) => ({ id, projectId, parentId: null, name, order: 0,
        startDate: '2027-01-04', endDate: '2027-01-08', progress: 0, status: 'todo', priority: 'medium', ...extra });
    const projet = (id, name) => ({ id, name, description: '', startDate: '2027-01-04', endDate: '2027-01-15' });
    const fichier = {
        project: projet(`p-${s}`, `E2E AnnulationProjet ${s}`),
        tasks: [tache(`t-${s}`, `p-${s}`, TACHE)],
    };
    const fichierEmprunteur = {
        project: projet(`pe-${s}`, `E2E AnnulationProjet Emprunteur ${s}`),
        tasks: [tache(`te-${s}`, `pe-${s}`, TACHE_EMPRUNTEUSE)],
    };

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async ({ fichier, fichierEmprunteur, RESSOURCE }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);

        const projet = await store.importProject(fichier);
        const emprunteur = await store.importProject(fichierEmprunteur);
        const ids = [projet?.id, emprunteur?.id].filter(Boolean);
        if (!projet || !emprunteur) return { ids };
        const tid = store.getTasks(projet.id)[0]?.id ?? null;
        const tidE = store.getTasks(emprunteur.id)[0]?.id ?? null;

        /* La ressource est créée comme depuis l'onglet Ressources, et non
           par l'import : sur main, importProject() garde en mémoire le
           projet du FICHIER comme propriétaire de la ressource (#45 le
           corrige). Le projet l'affecte à sa tâche ; l'autre projet
           l'emprunte et l'affecte à la sienne. */
        const ressource = await store.addResource({ projectId: projet.id, name: RESSOURCE, role: 'Role', color: '#3b82f6', hourlyRate: 50 });
        const rid = ressource?.id ?? null;
        store.updateTask(tid, { assignees: [rid] });
        await store.addResourceToProject(emprunteur.id, rid);
        store.updateTask(tidE, { assignees: [rid] });
        await store.attendreEcritures();

        /* En base : le projet et sa tâche, la tâche de l'emprunteur, la
           ressource et son projet, ses affectations et le rattachement de
           l'emprunteur. */
        const enBase = async () => {
            const lus = await Promise.all([
                supabase.from('projects').select('id').eq('id', projet.id),
                supabase.from('tasks').select('name').eq('project_id', projet.id),
                supabase.from('tasks').select('name').eq('project_id', emprunteur.id),
                supabase.from('resources').select('project_id').eq('id', rid),
                supabase.from('task_assignees').select('task_id').eq('resource_id', rid),
                supabase.from('project_resources').select('project_id').eq('project_id', emprunteur.id).eq('resource_id', rid),
            ]);
            const erreur = lus.find((x) => x.error)?.error;
            if (erreur) return { erreur: erreur.code };
            const [p, t, tE, res, aff, lien] = lus.map((x) => x.data || []);
            return {
                projet: p.length,
                taches: t.map((x) => x.name),
                emprunteur: tE.map((x) => x.name),
                ressource: res.map((x) => (x.project_id === projet.id ? 'au projet' : 'ailleurs')),
                affectations: aff.map((x) => (x.task_id === tid ? 'tache du projet'
                    : x.task_id === tidE ? 'tache emprunteuse' : 'autre')).sort(),
                rattachee: lien.length > 0,
            };
        };

        const avant = await enBase();
        await store.deleteProject(projet.id);
        const supprime = await enBase();
        const annule = await store.undo();
        const memoire = {
            projet: store.getProjects().some((x) => x.id === projet.id),
            taches: store.getTasks(projet.id).map((x) => x.name),
            ressource: store.getResource(rid)?.projectId === projet.id,
            affectations: [tid, tidE].map((id) => (store.getTask(id)?.assignees || []).includes(rid)),
            rattachee: store.getProjectResources(emprunteur.id).some((x) => x.id === rid),
        };
        const apres = await enBase();
        return { ids, avant, supprime, annule, memoire, apres };
    }, { fichier, fichierEmprunteur, RESSOURCE });
    for (const id of r.ids) trackProject(page, id);

    const complet = {
        projet: 1, taches: [TACHE], emprunteur: [TACHE_EMPRUNTEUSE], ressource: ['au projet'],
        affectations: ['tache du projet', 'tache emprunteuse'], rattachee: true,
    };

    /* DISCRIMINANT — TOUT EST ÉCRIT, PUIS LA CASCADE EMPORTE TOUT, SAUF
       L'EMPRUNTEUR. Avant la suppression, le projet, sa tâche, la ressource,
       ses deux affectations et le rattachement de l'emprunteur sont en
       base ; après, il ne reste que l'emprunteur et sa tâche. Ferme le
       mensonge d'un élément absent après Ctrl+Z parce qu'il n'aurait jamais
       été écrit, présent parce que rien n'aurait été supprimé, ou perdu
       parce que l'emprunteur lui-même aurait disparu. */
    expect({ avant: r.avant, supprime: r.supprime }, 'tout en base, puis seulement l\'emprunteur après la suppression').toEqual({
        avant: complet,
        supprime: { projet: 0, taches: [], emprunteur: [TACHE_EMPRUNTEUSE], ressource: [], affectations: [], rattachee: false },
    });

    /* DISCRIMINANT — CTRL+Z REND TOUT À L'ÉCRAN. L'annulation est
       effectuée ; le projet, sa tâche, la ressource, ses deux affectations
       et le rattachement sont revenus en mémoire. Ferme le mensonge d'une
       annulation qui n'aurait rien rendu : l'absence en base ne dirait
       alors rien de la réécriture. */
    expect({ annule: r.annule, memoire: r.memoire }, 'tout rendu en mémoire').toEqual({
        annule: true,
        memoire: { projet: true, taches: [TACHE], ressource: true, affectations: [true, true], rattachee: true },
    });

    // --- L'ASSERTION CENTRALE ---
    expect(r.apres, 'après Ctrl+Z, la ressource, son rattachement et ses affectations sont en base').toEqual(complet);

    await page.evaluate(async (ids) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        for (const id of ids) await store.deleteProject(id);
    }, r.ids);
});
