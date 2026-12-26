import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';

/* Une couleur de tâche, de ressource ou de projet est un code #rrggbb,
 * même écrite par l'API ou apportée par un import JSON.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : tasks.color, resources.color et
 * projects.color sont du texte libre en base, sans contrainte.
 * L'application écrit ces couleurs :
 *   - dans des propriétés CSS (gantt-renderer.js, barres et jalons :
 *     style: { background: task.color }) ; une « couleur » comme
 *     url(https://…) y est une valeur valide, que le navigateur de chaque
 *     membre ouvrant le projet va charger (adresse IP, heure de lecture) ;
 *   - dans des attributs style de chaînes HTML (infobulle du Gantt,
 *     exports) : l'échappement empêche d'en sortir, pas d'y ajouter
 *     d'autres déclarations (position, recouvrement de la page).
 * Un éditeur écrit les tâches et les ressources de ses projets par l'API ;
 * une ressource se voit aussi dans les projets qui l'empruntent. L'import
 * JSON, lui, recopie la couleur du fichier telle quelle.
 *
 * L'application ne produit elle-même que des codes #rrggbb (sélecteurs,
 * palettes, imports MS Project et Excel), et la base n'en contenait pas
 * d'autres au relevé.
 *
 * Le test se garde d'écrire une charge active : sa valeur hors forme est
 * une url() RELATIVE, vers une image absente du site lui-même. Elle a la
 * forme du défaut et ne sort pas du site.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 2 failed, un par test, chacun sur
 * son assertion centrale. Par l'API, la base accepte la valeur hors forme
 * (aucun code de refus). Par l'import, elle arrive telle quelle en mémoire
 * et en base. Les discriminants passent. */

const DEFAUT = '#6366F1';
const horsForme = (s) => `url(e2e-couleur-${s}.png)`;

test('par l\'API, la base refuse une couleur qui n\'est pas un code #rrggbb', async ({ page }) => {
    const s = Date.now();
    await page.goto('index.html');
    await createProject(page, `E2E CouleursAPI ${s}`);

    const r = await page.evaluate(async ({ s, valeur }) => {
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.attendreEcritures();
        const projectId = store.getActiveProject().id;
        const code = (rep) => (rep.error ? rep.error.code : null);
        const tache = (nom, color) => ({ id: crypto.randomUUID(), project_id: projectId, name: nom,
            start_date: '2027-01-04', end_date: '2027-01-08', color });
        const ressource = (nom, color) => ({ id: crypto.randomUUID(), project_id: projectId, name: nom, color });

        const valide = tache(`Couleur valide ${s}`, '#12AB34');
        const insTache = await supabase.from('tasks').insert(valide);
        const insRessource = await supabase.from('resources').insert(ressource(`Ressource valide ${s}`, '#12AB34'));
        const relue = await supabase.from('tasks').select('color').eq('id', valide.id).maybeSingle();

        const horsTache = await supabase.from('tasks').insert(tache(`Couleur hors forme ${s}`, valeur));
        const horsModif = await supabase.from('tasks').update({ color: valeur }).eq('id', valide.id).select('color');
        const horsRessource = await supabase.from('resources').insert(ressource(`Ressource hors forme ${s}`, valeur));
        return {
            temoins: { tache: code(insTache), ressource: code(insRessource), relue: relue.data?.color ?? null },
            refus: { insertionTache: code(horsTache), modificationTache: code(horsModif), insertionRessource: code(horsRessource) },
        };
    }, { s, valeur: horsForme(s) });

    /* DISCRIMINANT — UN CODE #rrggbb PASSE, en tâche comme en ressource, et
       se relit tel quel. Ferme « la base refuse toute couleur » (contrainte
       trop large), « l'écriture échoue pour une autre raison (droits,
       colonne requise) » et « le test ne lit pas ce qu'il écrit ». Passe
       avant comme après. */
    expect(r.temoins, 'un code #rrggbb est accepté et relu').toEqual({ tache: null, ressource: null, relue: '#12AB34' });

    // --- L'ASSERTION CENTRALE --- 23514 : violation d'une contrainte CHECK.
    expect(r.refus, 'la base refuse la valeur hors forme').toEqual({
        insertionTache: '23514', modificationTache: '23514', insertionRessource: '23514',
    });

    await deleteActiveProject(page);
});

test('un import JSON ramène à la couleur par défaut une couleur qui n\'est pas un code #rrggbb', async ({ page }) => {
    const s = Date.now();
    const valeur = horsForme(s);
    const nomProjet = `E2E CouleursImport ${s}`;
    const nomValide = `Tâche valide ${s}`;
    const nomHors = `Tâche hors forme ${s}`;
    const nomRessource = `Ressource hors forme ${s}`;
    const tache = (id, name, startDate, endDate, order, color) => ({
        id, name, description: '', startDate, endDate, progress: 0, priority: 'medium', status: 'todo',
        color, order, parentId: null, isMilestone: false, isPhase: false, isPermit: false,
        assignees: [], dependencies: [],
    });
    const donnees = {
        project: { id: 'jeu-projet', name: nomProjet, description: '', color: valeur },
        tasks: [
            tache('jeu-valide', nomValide, '2027-01-04', '2027-01-08', 0, '#12AB34'),
            tache('jeu-hors', nomHors, '2027-01-11', '2027-01-15', 1, valeur),
        ],
        resources: [{ id: 'jeu-ressource', name: nomRessource, role: `Rôle ${s}`, avatar: 'RH', color: valeur }],
    };

    await page.goto('index.html');
    await waitForAppReady(page);
    const selecteur = page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    /* Nom de fichier avec l'extension : _importProject() trie par extension. */
    await (await selecteur).setFiles({
        name: 'couleurs-hexadecimales.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(donnees)),
    });
    await expect.poll(() => page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        return store.getActiveProject()?.name ?? null;
    }), { message: 'le projet importé doit devenir le projet actif', timeout: 15_000 }).toBe(nomProjet);
    await trackActiveProject(page);
    await expect(page.locator('#toastContainer .toast', { hasText: `"${nomProjet}"` }),
        'l\'import doit aller à son terme').toBeVisible({ timeout: 30_000 });

    const lu = await page.evaluate(async ({ nomValide, nomHors, nomRessource }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const projet = store.getActiveProject();
        const tacheMem = (nom) => store.getTasks().find((t) => t.name === nom)?.color ?? 'absente';
        const ressourceMem = store.getResources().find((r) => r.name === nomRessource)?.color ?? 'absente';
        const taches = await supabase.from('tasks').select('name, color').eq('project_id', projet.id);
        const ressources = await supabase.from('resources').select('name, color').eq('project_id', projet.id);
        const projetBase = await supabase.from('projects').select('color').eq('id', projet.id).maybeSingle();
        const tacheBase = (nom) => (taches.data || []).find((t) => t.name === nom)?.color ?? 'absente';
        return {
            valide: { memoire: tacheMem(nomValide), base: tacheBase(nomValide) },
            memoire: { tache: tacheMem(nomHors), ressource: ressourceMem, projet: projet.color ?? null },
            base: {
                tache: tacheBase(nomHors),
                ressource: (ressources.data || []).find((r) => r.name === nomRessource)?.color ?? 'absente',
                projet: projetBase.data ? (projetBase.data.color ?? null) : 'absent',
            },
        };
    }, { nomValide, nomHors, nomRessource });

    /* DISCRIMINANT — UN CODE #rrggbb VOYAGE INTACT, en mémoire et en base.
       Ferme « l'import remplace toute couleur » et « l'import n'écrit
       rien en base, et la couleur relue n'y prouverait rien ». Passe avant
       comme après. */
    expect(lu.valide, 'la couleur valide est gardée').toEqual({ memoire: '#12AB34', base: '#12AB34' });

    // --- L'ASSERTION CENTRALE ---
    expect({ memoire: lu.memoire, base: lu.base }, 'la valeur hors forme devient la couleur par défaut').toEqual({
        memoire: { tache: DEFAUT, ressource: DEFAUT, projet: null },
        base: { tache: DEFAUT, ressource: DEFAUT, projet: null },
    });

    await deleteActiveProject(page);
});
