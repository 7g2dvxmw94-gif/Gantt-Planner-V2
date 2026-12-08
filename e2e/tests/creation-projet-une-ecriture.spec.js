import { test, expect } from '../fixtures.js';
import { createProject, waitForAppReady } from '../helpers.js';
import { snapshotCustomization } from '../cleanup.js';

/* Calendrier par projet, C5 : créer un projet est UNE écriture — le
 * calendrier part avec le projet, dans la même transaction.
 *
 * LE DÉFAUT. Depuis C3, supabaseStore.upsertProject() écrit le projet par
 * la RPC upsert_project, PUIS son calendrier par un second appel (PATCH
 * projects), la RPC ne connaissant pas la colonne. Deux conséquences :
 *   - la création n'est pas atomique : si le second appel échoue, le
 *     projet existe en base avec le calendrier par défaut (033), pas avec
 *     celui du compte ;
 *   - l'utilisateur attend un aller-retour de plus avant de voir son
 *     projet. MESURÉ dans les journaux de Supabase le 08/12/2026 : lors des
 *     deux échecs « nom du projet absent après 10 s » de la CI (13:41 et
 *     14:03 UTC), ce second appel a pris 1,2 s puis 2,4 s, après une RPC
 *     de 4,2 s puis 3,7 s — les maxima de la journée.
 *
 * LA RÈGLE : upsert_project reçoit le calendrier (p_calendar) et l'écrit
 * avec le projet. Créer un projet n'envoie qu'une écriture de projet.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « une seule écriture de projet » (reçu : la RPC, puis le PATCH).
 * Les discriminants passent. */

test('créer un projet n\'envoie qu\'une écriture : le calendrier part avec le projet', async ({ page }) => {
    const nom = `E2E CreationUneEcriture ${Date.now()}`;
    await page.goto('index.html');
    await waitForAppReady(page);

    /* Le calendrier du COMPTE ouvre le samedi le temps du test (restauré en
       fin de test par le filet de nettoyage). Sans cela, il vaudrait le
       défaut de colonne (033) : un projet créé SANS écriture de calendrier
       relirait le même lundi-vendredi, et le discriminant plus bas ne
       prouverait rien. */
    await snapshotCustomization(page);
    const ouvresCompte = await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const c = store.getSettings().customization || {};
        await store.updateSettings({ customization: { ...c, calendar: { ...(c.calendar || {}), workingDays: [1, 2, 3, 4, 5, 6] } } });
        return store.getCalendrierCompte().workingDays;
    });
    /* DISCRIMINANT — LE COMPTE OUVRE BIEN LE SAMEDI. */
    expect(ouvresCompte, 'calendrier du compte : samedi ouvré').toEqual([1, 2, 3, 4, 5, 6]);

    /* Les écritures de LIGNE PROJET envoyées pendant la création : la RPC,
       et toute mise à jour directe de la table. */
    const ecritures = [];
    const surRequete = (r) => {
        const chemin = new URL(r.url()).pathname;
        if (r.method() === 'POST' && chemin.endsWith('/rest/v1/rpc/upsert_project')) ecritures.push('rpc upsert_project');
        if (r.method() === 'PATCH' && chemin.endsWith('/rest/v1/projects')) ecritures.push('PATCH projects');
    };
    page.on('request', surRequete);
    /* createProject attend le toast « créé », émis après addProject() et
       setActiveProject() : toutes les écritures de la création sont parties. */
    await createProject(page, nom);
    page.off('request', surRequete);

    /* DISCRIMINANT — LA CRÉATION PASSE PAR LA RPC, ET L'ÉCOUTE LA VOIT.
       Ferme « aucune requête n'est vue » : un tableau vide passerait
       l'assertion centrale... à tort. */
    expect(ecritures, 'la RPC upsert_project est vue une fois').toContain('rpc upsert_project');
    expect(ecritures.filter(e => e === 'rpc upsert_project'), 'une seule RPC de création').toHaveLength(1);

    /* DISCRIMINANT — LE CALENDRIER EST BIEN EN BASE (règle de C3), relu
       après rechargement : la copie de celui du compte, samedi ouvert — et
       non le défaut de colonne. Ferme « le correctif retire l'écriture du
       calendrier au lieu de la déplacer ». Passe avant comme après. */
    await page.reload();
    await waitForAppReady(page);
    const relu = await page.evaluate(async (nom) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const p = store.getProjects().find(x => x.name === nom);
        return p?.calendar?.workingDays ?? null;
    }, nom);
    expect(relu, 'calendrier du projet relu de la base : copie du compte, samedi ouvert').toEqual([1, 2, 3, 4, 5, 6]);

    // --- L'ASSERTION CENTRALE ---
    expect(ecritures, 'une seule écriture de projet').toEqual(['rpc upsert_project']);
});
