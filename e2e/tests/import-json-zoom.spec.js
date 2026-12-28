import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Un import JSON garde un projet dont le zoom est hors liste, et le ramène
 * à la semaine.
 *
 * LE DÉFAUT (relevé le 28/12/2026) : store.importProject() recopie le
 * projet du fichier tel quel (`...data.project`), zoom compris, et
 * projectToRow() l'envoie tel quel à la RPC upsert_project. La base
 * n'accepte qu'un zoom day, week, month ou quarter
 * (projects_zoom_level_check) : le projet ENTIER est refusé. L'import le
 * note dans le journal de synchronisation et poursuit ; ses tâches
 * échouent à leur tour, faute de projet. Le projet s'affiche, l'import se
 * dit réussi, et tout disparaît au rechargement suivant.
 *
 * L'interface ne propose que ces quatre zooms, et l'export n'écrit
 * qu'eux : le défaut touche un fichier retouché à la main ou produit par
 * un autre outil. Même famille que la couleur (#248), le statut et la
 * priorité (import-json-statut-priorite.spec.js).
 *
 * LA RÈGLE : un zoom hors liste devient celui d'un projet nouveau,
 * « week », en mémoire comme en base.
 *
 * LE MONTAGE : deux imports, attendus dans la page. Un témoin au zoom
 * valide (« month »), puis le fichier au zoom hors liste (« year »).
 * Chaque projet a une tâche ; la mémoire et la base sont relues après
 * chaque import. Aucune charge active : les valeurs sont des mots. Les
 * projets sont supprimés par le store ; si le test échoue avant, le filet
 * de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : le projet hors liste garde « year » en mémoire et manque en
 * base, sa tâche aussi. Les discriminants passent. */

test('un import JSON garde un projet au zoom hors liste, ramené à la semaine', async ({ page }) => {
    const s = Date.now();
    const fichier = (cle, zoom) => ({
        project: { id: `p-${cle}-${s}`, name: `E2E Zoom ${cle} ${s}`, description: '',
                   startDate: '2027-01-04', endDate: '2027-02-26', zoomLevel: zoom },
        tasks: [{ id: `t-${cle}-${s}`, name: `Tâche ${cle} ${s}`, startDate: '2027-01-04', endDate: '2027-01-08', progress: 0 }],
    });

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async (fichiers) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const mesurer = async (f) => {
            const projet = await store.importProject(f);
            if (!projet) return { projetId: null };
            const enMemoire = store.getProjects().find((p) => p.id === projet.id);
            const memoire = { zoom: enMemoire ? enMemoire.zoomLevel : null, taches: store.getTasks(projet.id).length };
            const p = await supabase.from('projects').select('zoom_level').eq('id', projet.id);
            const t = await supabase.from('tasks').select('id').eq('project_id', projet.id);
            const base = (p.error || t.error) ? { erreur: (p.error || t.error).code }
                : { zoom: p.data.length ? p.data[0].zoom_level : null, taches: t.data.length };
            return { projetId: projet.id, memoire, base };
        };
        return { temoin: await mesurer(fichiers.temoin), horsListe: await mesurer(fichiers.horsListe) };
    }, { temoin: fichier('temoin', 'month'), horsListe: fichier('horsListe', 'year') });
    for (const cle of ['temoin', 'horsListe']) if (r[cle].projetId) trackProject(page, r[cle].projetId);

    /* DISCRIMINANT — LES DEUX FICHIERS SONT LUS EN ENTIER. Chaque projet est
       importé en mémoire, avec sa tâche. Ferme le mensonge d'un import qui
       aurait écarté le fichier avant même l'écriture : l'absence en base
       ne prouverait alors rien sur le zoom. */
    expect({ temoin: r.temoin.memoire?.taches ?? null, horsListe: r.horsListe.memoire?.taches ?? null },
        'les deux projets et leurs tâches sont importés en mémoire').toEqual({ temoin: 1, horsListe: 1 });

    /* DISCRIMINANT — LA BASE REÇOIT UN IMPORT VALIDE. Le témoin y est, avec
       son zoom et sa tâche. Ferme le mensonge d'un projet absent parce que
       rien n'aurait été écrit, ou parce que la lecture viserait autre
       chose. */
    expect(r.temoin.base, 'le projet témoin est en base, tel quel').toEqual({ zoom: 'month', taches: 1 });

    // --- L'ASSERTION CENTRALE ---
    expect({ memoire: r.horsListe.memoire.zoom, base: r.horsListe.base },
        'le projet au zoom hors liste est gardé, à la semaine, avec sa tâche').toEqual({
        memoire: 'week',
        base: { zoom: 'week', taches: 1 },
    });

    await page.evaluate(async (ids) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        for (const id of ids) await store.deleteProject(id);
    }, [r.temoin.projetId, r.horsListe.projetId]);
});
