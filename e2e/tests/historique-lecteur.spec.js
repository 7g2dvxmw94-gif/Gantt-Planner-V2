import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';

/* Sécurité : un lecteur n'écrit pas dans l'historique du projet.
 *
 * LE DÉFAUT (lu dans la base le 22/12/2026) : deux implémentations d'une
 * même règle qui divergent.
 *   - L'insertion directe dans project_history passe par la politique
 *     « history: insert if editor » : can_edit_project(project_id), donc
 *     propriétaire ou éditeur.
 *   - La RPC log_project_history s'exécute avec les droits de son
 *     propriétaire (SECURITY DEFINER), hors de cette politique, et ne
 *     vérifie que l'APPARTENANCE au projet. Un lecteur (viewer) y écrit
 *     l'action et le nom d'entité de son choix, et tous les membres le
 *     lisent dans l'historique.
 *
 * LA RÈGLE : la RPC applique la règle de la politique.
 *
 * LE MONTAGE, avec le seul compte de test : il crée un projet, y écrit une
 * entrée en propriétaire (le témoin), puis se rétrograde en lecteur. La
 * politique « project_members: update if owner » le permet : le
 * propriétaire peut passer un membre, lui compris, en editor ou viewer. Il
 * reste propriétaire de la ligne projects (owner_id), et c'est par elle
 * que delete_project autorise la suppression du projet en fin de test.
 *
 * Aucune charge active : des libellés ordinaires suffisent.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « aucune entrée écrite par le lecteur ». Les discriminants
 * passent. */

test('un lecteur n\'écrit pas dans l\'historique du projet', async ({ page }) => {
    const s = Date.now();

    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E HistoriqueLecteur ${s}`);

    const r = await page.evaluate(async (s) => {
        const base = document.baseURI;
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { store } = await import(new URL('js/store.js', base).href);
        const projet = store.getActiveProject().id;
        const { data: { user } } = await supabase.auth.getUser();
        const ecrire = (libelle) => supabase.rpc('log_project_history', {
            p_project_id: projet, p_actor_id: user.id, p_actor_name: 'Sonde',
            p_action: 'a modifié', p_entity_type: 'task', p_entity_name: libelle,
        });

        const temoin = await ecrire(`proprietaire ${s}`);
        const retro = await supabase.from('project_members').update({ role: 'viewer' })
            .eq('project_id', projet).eq('user_id', user.id).select('role');
        const lecteur = await ecrire(`lecteur ${s}`);
        const { data: lignes, error: lecture } = await supabase.from('project_history')
            .select('entity_name').eq('project_id', projet)
            .in('entity_name', [`proprietaire ${s}`, `lecteur ${s}`]);

        return {
            temoin: temoin.error?.message ?? null,
            retro: { role: retro.data?.[0]?.role ?? null, erreur: retro.error?.message ?? null },
            lecteur: lecteur.error?.code ?? null,
            lecture: lecture?.message ?? null,
            ecrites: (lignes || [])
                .map(l => l.entity_name.startsWith('proprietaire') ? 'propriétaire' : 'lecteur')
                .sort(),
        };
    }, s);

    /* DISCRIMINANT 1 — LE PROPRIÉTAIRE ÉCRIT, ET L'ENTRÉE SE RELIT. Ferme
       « le correctif interdit d'écrire à tout le monde » et « l'historique
       ne se relit pas, donc l'absence d'une entrée ne prouve rien ». Passe
       avant comme après. */
    expect(r.temoin, 'écriture du propriétaire acceptée').toBeNull();
    expect(r.lecture, 'historique lisible').toBeNull();
    expect(r.ecrites, 'entrée du propriétaire présente').toContain('propriétaire');

    /* DISCRIMINANT 2 — LA RÉTROGRADATION A EU LIEU. Ferme « l'appel suivant
       part encore en propriétaire : son entrée serait légitime ». Passe
       avant comme après. */
    expect(r.retro, 'rôle après rétrogradation').toEqual({ role: 'viewer', erreur: null });

    // --- L'ASSERTION CENTRALE ---
    expect(r.ecrites, `aucune entrée écrite par le lecteur (code de l'appel : ${r.lecteur ?? 'aucun'})`)
        .toEqual(['propriétaire']);

    await deleteActiveProject(page);
});
