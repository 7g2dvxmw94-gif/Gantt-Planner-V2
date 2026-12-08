-- ============================================================
-- Notifications : seul un membre du projet peut en emettre pour lui
-- (audit de securite, point N1)
--
-- LU dans la base le 08/12/2026 : les trois RPC qui ecrivent une
-- notification — notify_task_deleted (008), notify_project_shared (009),
-- notify_project_removed (011) — ne verifiaient que l'existence d'une
-- session. Aucune ne verifiait que l'appelant appartient au projet nomme.
-- Tout compte connecte pouvait donc faire ecrire, a des destinataires de
-- son choix, un message dont il fournit le texte : « X a supprime
-- "<texte libre>" » aux proprietaires de N'IMPORTE QUEL projet.
--
-- LA REGLE, celle des actions que ces notifications annoncent :
--   - notify_task_deleted : l'appelant peut modifier le projet
--     (can_edit_project), comme pour supprimer une tache ;
--   - notify_project_shared, notify_project_removed : l'appelant est le
--     proprietaire, condition exacte d'invite_to_project (owner_id du
--     projet, ou membre de role owner) — seul le proprietaire invite et
--     retire.
-- Sinon : refus, code 42501.
--
-- Le corps de chaque fonction est inchange au-dela de ce controle ; le
-- search_path est fixe, comme dans 032.
-- ============================================================

create or replace function public.notify_task_deleted(p_project_id uuid, p_task_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_actor_id   uuid := auth.uid();
    v_actor_name text;
    v_owner      record;
begin
    if v_actor_id is null then return; end if;
    if not public.can_edit_project(p_project_id) then
        raise exception 'Seul un membre pouvant modifier le projet peut notifier ses proprietaires.'
            using errcode = '42501';
    end if;
    select coalesce(nullif(full_name, ''), email) into v_actor_name from public.profiles where id = v_actor_id;
    for v_owner in
        select distinct pm.user_id from public.project_members pm
         where pm.project_id = p_project_id and pm.role = 'owner' and pm.user_id <> v_actor_id
    loop
        insert into public.notifications (project_id, recipient_id, actor_id, actor_name, type, message, task_name)
        values (p_project_id, v_owner.user_id, v_actor_id, v_actor_name, 'task_deleted',
                v_actor_name || ' a supprimé "' || p_task_name || '"', p_task_name);
    end loop;
end;
$$;

create or replace function public.notify_project_shared(p_project_id uuid, p_email text, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_actor_id    uuid := auth.uid();
    v_actor_name  text;
    v_recipient   uuid;
    v_project     text;
    v_role_label  text;
begin
    if v_actor_id is null then return; end if;
    if not (public.is_projects_table_owner(p_project_id) or public.is_project_owner(p_project_id)) then
        raise exception 'Seul le proprietaire du projet peut annoncer un partage.'
            using errcode = '42501';
    end if;
    select coalesce(nullif(full_name, ''), email)
        into v_actor_name from public.profiles where id = v_actor_id;
    select id into v_recipient
        from public.profiles where email = lower(trim(p_email));
    if v_recipient is null then return; end if;
    select name into v_project
        from public.projects where id = p_project_id;
    v_role_label := case p_role
        when 'editor'  then 'écriture'
        when 'viewer'  then 'lecture seule'
        else p_role end;
    insert into public.notifications
        (project_id, recipient_id, actor_id, actor_name, type, message, task_name)
    values (
        p_project_id, v_recipient, v_actor_id, v_actor_name,
        'project_shared',
        v_actor_name || ' vous a partagé le projet "' || v_project || '" en ' || v_role_label,
        v_project || '|' || p_role
    );
end;
$$;

create or replace function public.notify_project_removed(p_project_id uuid, p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_actor_id    uuid := auth.uid();
    v_actor_name  text;
    v_project     text;
    v_role_label  text;
begin
    if v_actor_id is null then return; end if;
    if not (public.is_projects_table_owner(p_project_id) or public.is_project_owner(p_project_id)) then
        raise exception 'Seul le proprietaire du projet peut annoncer un retrait.'
            using errcode = '42501';
    end if;
    if p_user_id = v_actor_id then return; end if;

    select coalesce(nullif(full_name, ''), email)
    into v_actor_name
    from public.profiles where id = v_actor_id;

    select name into v_project
    from public.projects where id = p_project_id;

    v_role_label := case p_role
        when 'editor'  then 'écriture'
        when 'viewer'  then 'lecture seule'
        else p_role
    end;

    insert into public.notifications
        (project_id, recipient_id, actor_id, actor_name, type, message, task_name)
    values (
        p_project_id,
        p_user_id,
        v_actor_id,
        v_actor_name,
        'project_removed',
        v_actor_name || ' vous a retiré du projet "' || v_project || '"',
        v_project || '|' || p_role
    );
end;
$$;

notify pgrst, 'reload schema';
