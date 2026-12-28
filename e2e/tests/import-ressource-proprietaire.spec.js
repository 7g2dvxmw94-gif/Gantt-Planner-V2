import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Un import, ou une restauration, qui nomme une ressource existante (même
 * nom, même rôle) la laisse à son projet : la copie l'emprunte. Supprimer
 * la copie ne touche ni la ressource, ni ses affectations dans le projet
 * d'origine.
 *
 * LE DÉFAUT (relevé le 28/12/2026, par lecture du code) :
 * importProject() et importAllProjects() réutilisent une ressource existante
 * de même nom et de même rôle, plutôt que d'en créer une seconde. Mais elles
 * l'écrivent ensuite en base avec project_id = le projet importé. Or
 * resources.project_id désigne le projet PROPRIÉTAIRE ; c'est la table
 * project_resources qui exprime l'emprunt (migration 027).
 * addResourceToProject() se garde justement de l'écraser. La ressource passe
 * donc à la copie :
 * - au rechargement, elle quitte l'onglet Ressources du projet d'origine ;
 * - supprimer la copie la supprime en cascade (migration 001), avec toutes
 *   ses affectations, y compris celles du projet d'origine.
 * L'export JSON d'un projet écrit store.getResources(), soit TOUTES les
 * ressources du compte. Réimporter cet export donne donc à la copie toutes
 * les ressources du compte, même celles d'autres projets qu'elle n'utilise
 * pas. Restaurer une sauvegarde pendant que les projets d'origine existent
 * fait de même. Les imports Excel et MS Project, comme la duplication,
 * empruntent déjà la ressource (#225).
 *
 * Attendu d'après le code : après l'import, les deux ressources
 * appartiennent à la copie ; après la restauration, celle qui est utilisée
 * appartient à la copie restaurée. Supprimer les deux copies les supprime,
 * et la tâche du projet d'origine perd son affectation. Le rouge le mesure.
 *
 * LA RÈGLE : un import emprunte une ressource existante, il ne la prend pas.
 *
 * Aucune charge active. Les quatre projets sont supprimés par le store ; si
 * le test échoue avant, le filet de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

test('importer ou restaurer une copie laisse les ressources à leur projet, même quand la copie est supprimée', async ({ page }) => {
    const s = Date.now();
    const NOM_AUTRE = `E2E RessourceAutre ${s}`;
    const NOM_ORIGINE = `E2E RessourceOrigine ${s}`;
    const NOM_COPIE = `E2E RessourceCopie ${s}`;
    const NOM_RESTAUREE = `E2E RessourceRestauree ${s}`;
    const UTILISEE = `Ressource ${s}`;
    const AUTRE = `Ressource autre ${s}`;
    const ROLE = `Role ${s}`;

    const ressource = (id, pid, name) => ({ id, projectId: pid, name, role: ROLE, color: '#3b82f6', hourlyRate: 50 });
    const utilisee = (pid) => ressource(`ru-${s}`, pid, UTILISEE);
    const autre = (pid) => ressource(`ra-${s}`, pid, AUTRE);
    const tache = (pid, nom) => ({ id: `t-${pid}`, projectId: pid, parentId: null, name: `Tache ${nom}`, order: 0,
        startDate: '2027-01-04', endDate: '2027-01-08', progress: 0, status: 'todo', priority: 'medium', assignees: [`ru-${s}`] });
    const projet = (id, name) => ({ id, name, description: '', startDate: '2027-01-04', endDate: '2027-01-15' });
    /* Un autre projet du compte, avec sa ressource. */
    const fichierAutre = { project: projet(`pa-${s}`, NOM_AUTRE), tasks: [], resources: [autre(`pa-${s}`)] };
    /* Le projet d'origine : sa tâche est affectée à sa ressource. */
    const fichierOrigine = { project: projet(`po-${s}`, NOM_ORIGINE), tasks: [tache(`po-${s}`, NOM_ORIGINE)], resources: [utilisee(`po-${s}`)] };
    /* Son export réimporté : comme l'export de l'application, il porte
       toutes les ressources du compte. */
    const fichierCopie = { project: projet(`pc-${s}`, NOM_COPIE), tasks: [tache(`pc-${s}`, NOM_COPIE)],
        resources: [utilisee(`pc-${s}`), autre(`pa-${s}`)] };
    /* Une sauvegarde restaurée, qui nomme la ressource utilisée. */
    const sauvegarde = { type: 'full-backup', projects: [projet(`pr-${s}`, NOM_RESTAUREE)],
        tasks: [tache(`pr-${s}`, NOM_RESTAUREE)], resources: [utilisee(`pr-${s}`)] };

    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async ({ fichierAutre, fichierOrigine, fichierCopie, sauvegarde, NOM_RESTAUREE, UTILISEE, AUTRE }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        /* Les ressources des deux noms en base, et leur projet propriétaire. */
        const ressources = async () => {
            const lu = await supabase.from('resources').select('id, name, project_id').in('name', [UTILISEE, AUTRE]);
            const lignes = lu.error ? [{ id: null, name: UTILISEE, project_id: `erreur ${lu.error.code}` }] : (lu.data || []);
            return { utilisee: lignes.filter((x) => x.name === UTILISEE), autre: lignes.filter((x) => x.name === AUTRE) };
        };
        /* Les tâches affectées à une ressource, en base. */
        const affectees = async (rid) => {
            if (!rid) return [];
            const lu = await supabase.from('task_assignees').select('task_id').eq('resource_id', rid);
            return lu.error ? [`erreur ${lu.error.code}`] : (lu.data || []).map((x) => x.task_id);
        };
        /* Lue juste après chaque import : supprimer un projet retire ses
           tâches de la mémoire. */
        const premiereTache = (p) => (p ? store.getTasks(p.id)[0]?.id ?? null : null);

        // 1. Un autre projet, puis le projet d'origine : chacun crée sa ressource.
        const projetAutre = await store.importProject(fichierAutre);
        const origine = await store.importProject(fichierOrigine);
        const tacheOrigine = premiereTache(origine);
        const avant = await ressources();
        const rid = avant.utilisee[0]?.id ?? null;
        const affecteesOrigine = await affectees(rid);
        /* Ce que l'export JSON écrirait à cet instant (app.js, _exportJSON). */
        const exportees = store.getResources().map((x) => x.name).filter((n) => n === UTILISEE || n === AUTRE).sort();

        // 2. L'export réimporté, comme une copie.
        const copie = await store.importProject(fichierCopie);
        const tacheCopie = premiereTache(copie);
        const apresImport = await ressources();

        // 3. La sauvegarde restaurée.
        await store.importAllProjects(sauvegarde);
        const restauree = store.getProjects().find((p) => p.name === NOM_RESTAUREE) || null;
        const tacheRestauree = premiereTache(restauree);
        const apresRestauration = await ressources();
        const affecteesCopies = await affectees(rid);

        // 4. Les deux copies sont supprimées.
        const erreurs = [];
        for (const p of [copie, restauree]) {
            if (p) await store.deleteProject(p.id).catch((e) => erreurs.push(e?.code || String(e)));
        }
        const ids = [copie?.id, restauree?.id].filter(Boolean);
        const lu = await supabase.from('projects').select('id').in('id', ids);
        const copiesEnBase = lu.error ? [`erreur ${lu.error.code}`] : (lu.data || []).map((x) => x.id);
        const apresSuppression = await ressources();
        const affecteesFin = await affectees(rid);

        return {
            ids: { autre: projetAutre?.id ?? null, origine: origine?.id ?? null, copie: copie?.id ?? null, restauree: restauree?.id ?? null },
            taches: { origine: tacheOrigine, copie: tacheCopie, restauree: tacheRestauree },
            avant, affecteesOrigine, exportees, apresImport, apresRestauration, affecteesCopies,
            erreurs, copiesEnBase, apresSuppression, affecteesFin,
        };
    }, { fichierAutre, fichierOrigine, fichierCopie, sauvegarde, NOM_RESTAUREE, UTILISEE, AUTRE });
    for (const id of Object.values(r.ids)) if (id) trackProject(page, id);

    /* Le projet propriétaire de chaque ressource d'un nom, désigné par son
       rôle dans le test plutôt que par son identifiant. */
    const role = Object.fromEntries(Object.entries(r.ids).map(([k, v]) => [v, k]));
    const proprietaires = (liste) => liste.map((x) => role[x.project_id] ?? x.project_id);

    /* DISCRIMINANT — LES RESSOURCES ET L'AFFECTATION SONT ÉCRITES. Avant
       toute copie, chaque ressource est en base, à son projet, et celle du
       projet d'origine est affectée à sa tâche. Ferme le mensonge d'une
       ressource, ou d'une affectation, qui manquerait à la fin parce qu'elle
       n'aurait jamais été écrite. */
    expect({
        utilisee: proprietaires(r.avant.utilisee), autre: proprietaires(r.avant.autre),
        affectee: r.affecteesOrigine.includes(r.taches.origine),
    }, 'chaque ressource à son projet, et l\'affectation d\'origine, en base').toEqual({
        utilisee: ['origine'], autre: ['autre'], affectee: true,
    });

    /* DISCRIMINANT — L'EXPORT PORTE LA RESSOURCE DE L'AUTRE PROJET.
       store.getResources(), que l'export JSON écrit tel quel, contient les
       deux ressources. Ferme le mensonge d'un fichier qu'on n'obtiendrait
       qu'en l'écrivant à la main. */
    expect(r.exportees, 'les ressources que l\'export JSON écrirait').toEqual([AUTRE, UTILISEE].sort());

    /* DISCRIMINANT — LES COPIES RÉUTILISENT LES RESSOURCES. Une seule
       ressource de chaque nom en base, et la ressource utilisée est affectée
       aux tâches des trois projets. Ferme le mensonge d'un import qui aurait
       créé une seconde ressource : rien ne serait alors pris au projet
       d'origine, et le test ne prouverait rien. */
    expect({
        nombre: { utilisee: r.apresRestauration.utilisee.length, autre: r.apresRestauration.autre.length },
        affectees: [r.taches.origine, r.taches.copie, r.taches.restauree].map((t) => Boolean(t) && r.affecteesCopies.includes(t)),
    }, 'une seule ressource de chaque nom, affectée aux tâches des trois projets').toEqual({
        nombre: { utilisee: 1, autre: 1 }, affectees: [true, true, true],
    });

    /* DISCRIMINANT — LES COPIES SONT SUPPRIMÉES. Ni erreur, ni copie restée
       en base. Ferme le mensonge de ressources qui survivraient seulement
       parce que la suppression n'aurait pas eu lieu. */
    expect({ erreurs: r.erreurs, copiesEnBase: r.copiesEnBase }, 'les deux copies supprimées')
        .toEqual({ erreurs: [], copiesEnBase: [] });

    // --- L'ASSERTION CENTRALE ---
    expect({
        apresImport: { utilisee: proprietaires(r.apresImport.utilisee), autre: proprietaires(r.apresImport.autre) },
        apresRestauration: proprietaires(r.apresRestauration.utilisee),
        apresSuppression: { utilisee: proprietaires(r.apresSuppression.utilisee), autre: proprietaires(r.apresSuppression.autre) },
        affectationOrigine: r.affecteesFin.includes(r.taches.origine),
    }, 'chaque ressource reste à son projet, avec son affectation, même quand les copies sont supprimées').toEqual({
        apresImport: { utilisee: ['origine'], autre: ['autre'] },
        apresRestauration: ['origine'],
        apresSuppression: { utilisee: ['origine'], autre: ['autre'] },
        affectationOrigine: true,
    });

    await page.evaluate(async (ids) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        for (const id of ids) if (id) await store.deleteProject(id);
    }, [r.ids.origine, r.ids.autre]);
});
