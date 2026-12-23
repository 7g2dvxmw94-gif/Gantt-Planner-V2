import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';

/* Sécurité : seul le propriétaire crée une invitation, même par l'API.
 *
 * LE DÉFAUT (lu dans la base le 23/12/2026) : la table invitations porte
 * deux politiques d'insertion permissives, donc cumulées.
 *   - « invitations: insert if owner » : l'appelant est propriétaire
 *     (membre de rôle owner), il est l'auteur (invited_by = auth.uid()), et
 *     le rôle est éditeur ou lecteur. C'est la règle d'invite_to_project,
 *     durcie volontairement : seul le propriétaire invite (règle écrite
 *     aussi dans la migration 035).
 *   - « invitations: insert if editor or owner », restée en place :
 *     can_edit_project(project_id) OR is_projects_table_owner(project_id),
 *     sans contrôle de l'auteur.
 * Un éditeur crée donc une invitation par l'API (POST /rest/v1/invitations),
 * sans passer par invite_to_project qui le refuse. Il choisit l'auteur
 * inscrit : un autre membre, ou lui-même, et send-invitation, qui accepte
 * l'auteur d'une invitation, ferait alors partir l'e-mail. Aucune des deux
 * politiques n'est dans les migrations du dépôt (002 créait « invitations:
 * insert if editor »).
 *
 * LA RÈGLE : celle d'invite_to_project. Seul le propriétaire invite.
 *
 * LE MONTAGE, avec le seul compte de test, comme historique-lecteur : il
 * crée un projet, y insère une invitation en propriétaire (le témoin), puis
 * se rétrograde en éditeur et tente une seconde insertion. Il reste
 * propriétaire de la ligne projects (owner_id) : c'est par elle que
 * delete_project autorise la suppression du projet en fin de test, et les
 * invitations partent avec lui (ON DELETE CASCADE). Aucun e-mail ne part :
 * une insertion directe n'appelle pas send-invitation. Les adresses sont
 * fictives (example.com).
 *
 * LA LIMITE DU MONTAGE : rétrogradé, le compte reste propriétaire de la
 * ligne projects, et la politique large l'accepte par ses deux branches.
 * Le rouge montre qu'un membre non propriétaire insère ; qu'un éditeur
 * ordinaire passe par can_edit_project se lit dans l'expression de la
 * politique. Après le correctif, même ce compte n'insère plus.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « l'éditeur ne crée pas d'invitation ». Les discriminants
 * passent. */

test('un éditeur ne crée pas d\'invitation, même par l\'API', async ({ page }) => {
    const s = Date.now();

    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E InvitationEditeur ${s}`);

    const r = await page.evaluate(async (s) => {
        const base = document.baseURI;
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { store } = await import(new URL('js/store.js', base).href);
        /* Le projet et l'adhésion de son propriétaire doivent être en base
           avant l'insertion directe : sinon le témoin échouerait pour une
           raison étrangère à la règle. */
        await store.attendreEcritures();
        const projet = store.getActiveProject().id;
        const { data: { user } } = await supabase.auth.getUser();
        const inviter = (email) => supabase.from('invitations')
            .insert({ project_id: projet, invited_by: user.id, email, role: 'viewer' })
            .select('id');

        const temoin = await inviter(`e2e-temoin-${s}@example.com`);
        const retro = await supabase.from('project_members').update({ role: 'editor' })
            .eq('project_id', projet).eq('user_id', user.id).select('role');
        const editeur = await inviter(`e2e-editeur-${s}@example.com`);

        return {
            temoin: { lignes: temoin.data?.length ?? 0, erreur: temoin.error?.message ?? null },
            retro: { role: retro.data?.[0]?.role ?? null, erreur: retro.error?.message ?? null },
            editeur: { lignes: editeur.data?.length ?? 0, code: editeur.error?.code ?? null },
        };
    }, s);

    /* DISCRIMINANT 1 — LE PROPRIÉTAIRE INSÈRE. Ferme « le correctif refuse
       l'insertion à tout le monde », et « l'insertion échoue pour une autre
       raison (droit de table, colonne) » : le refus fait à l'éditeur ne
       prouverait alors rien. Passe avant comme après. */
    expect(r.temoin, 'insertion du propriétaire acceptée').toEqual({ lignes: 1, erreur: null });

    /* DISCRIMINANT 2 — LA RÉTROGRADATION A EU LIEU. Ferme « l'appel suivant
       part encore en propriétaire : son invitation serait légitime ». Passe
       avant comme après. */
    expect(r.retro, 'rôle après rétrogradation').toEqual({ role: 'editor', erreur: null });

    // --- L'ASSERTION CENTRALE ---
    expect(r.editeur, 'l\'éditeur ne crée pas d\'invitation (refus RLS, code 42501)')
        .toEqual({ lignes: 0, code: '42501' });

    await deleteActiveProject(page);
});
