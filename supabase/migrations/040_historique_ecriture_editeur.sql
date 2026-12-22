/* 040 — Un lecteur n'écrit pas dans l'historique du projet
   (e2e/tests/historique-lecteur.spec.js).

   L'insertion directe dans project_history passe par la politique
   « history: insert if editor » : can_edit_project(project_id),
   propriétaire ou éditeur. La RPC log_project_history, SECURITY DEFINER
   donc hors de cette politique, ne vérifiait que l'APPARTENANCE au
   projet : un lecteur y écrivait l'action et le nom d'entité de son
   choix. Elle applique désormais la règle de la politique.

   Signature, valeurs par défaut et droits inchangés (CREATE OR REPLACE).
   L'auteur reste fixé par le déclencheur history_actor_is_caller
   (migration 032). Un appel refusé rend la main sans erreur, comme celui
   d'un non-membre jusqu'ici. */

create or replace function public.log_project_history(
    p_project_id  uuid,
    p_actor_id    uuid,
    p_actor_name  text,
    p_action      text,
    p_entity_type text default null,
    p_entity_name text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is null or not public.can_edit_project(p_project_id) then
        return;
    end if;

    insert into public.project_history
        (project_id, actor_id, actor_name, action, entity_type, entity_name)
    values (p_project_id, auth.uid(), 'Quelqu''un', p_action, p_entity_type, p_entity_name);
end;
$$;
