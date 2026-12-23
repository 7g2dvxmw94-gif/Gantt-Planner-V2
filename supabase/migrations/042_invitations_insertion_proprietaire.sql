/* 042 — Seul le propriétaire crée une invitation, même par l'API
   (e2e/tests/invitations-insertion-editeur.spec.js).

   LE DÉFAUT (lu dans la base le 23/12/2026) : la table invitations
   portait deux politiques d'insertion permissives, donc cumulées :
     - « invitations: insert if owner » : is_project_owner(project_id),
       invited_by = auth.uid(), rôle éditeur ou lecteur. C'est la règle
       d'invite_to_project, durcie : seul le propriétaire invite (règle
       écrite aussi dans la migration 035) ;
     - « invitations: insert if editor or owner » : can_edit_project
       (project_id) OR is_projects_table_owner(project_id), sans contrôle
       de l'auteur, restée en place après ce durcissement.
   Un éditeur créait donc une invitation par l'API, sans passer par
   invite_to_project qui le refuse, et pouvait l'attribuer à un autre
   auteur. Aucune de ces deux politiques n'était dans les migrations du
   dépôt : 002 créait « invitations: insert if editor ».

   LA RÈGLE : celle d'invite_to_project. La politique large disparaît,
   sous ses deux noms connus. La politique stricte est recréée à
   l'identique, pour que le dépôt la porte enfin.

   L'application n'insère jamais directement dans invitations : elle
   passe par invite_to_project (SECURITY DEFINER), que ces politiques ne
   concernent pas. */

drop policy if exists "invitations: insert if editor or owner" on public.invitations;
drop policy if exists "invitations: insert if editor" on public.invitations;

drop policy if exists "invitations: insert if owner" on public.invitations;
create policy "invitations: insert if owner"
    on public.invitations for insert
    with check (
        public.is_project_owner(project_id)
        and invited_by = auth.uid()
        and role in ('editor', 'viewer')
    );
