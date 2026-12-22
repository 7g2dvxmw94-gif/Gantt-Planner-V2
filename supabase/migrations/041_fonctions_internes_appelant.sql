/* 041 — Les fonctions internes ne répondent plus, depuis l'API, sur un
   projet ou un compte tiers (e2e/tests/fonctions-internes-api.spec.js).

   1. Les cinq aides de quota passent en SECURITY INVOKER, avec un garde
      qui refuse (42501) ce qui ne regarde pas l'appelant.
      Elles servent aux déclencheurs enforce_* (SECURITY INVOKER) et aux
      RPC upsert_project, invite_to_project et accept_invitation
      (SECURITY DEFINER). Un simple REVOKE casserait les déclencheurs, qui
      les appellent avec les droits de l'utilisateur ; passer ces
      déclencheurs en DEFINER rendrait is_privileged(), qui lit
      current_user, toujours vrai. En INVOKER :
        - depuis une RPC DEFINER, current_user est le propriétaire :
          is_privileged() vaut vrai et la lecture ignore les règles
          d'accès, comme avant ;
        - depuis un déclencheur, sur l'écriture d'un utilisateur, elles
          lisent sous ses règles d'accès ce qui le regarde : son projet,
          l'offre du propriétaire, dont « profiles: read project members »
          lui ouvre déjà le profil ;
        - depuis l'API, sur un projet ou un compte tiers, le garde refuse.
   2. purge_expired_invitations_batch n'est plus exécutable depuis l'API.
   3. Les quatre fonctions de déclencheur ne le sont plus non plus. Un
      déclencheur ne vérifie pas EXECUTE au déclenchement : mesuré le
      22/12/2026 par une transaction annulée, une ressource insérée en
      « authenticated » après le retrait du droit a bien reçu son
      rattachement par link_resource_to_owner_project. */

-- 1. Aides de quota -------------------------------------------------------

create or replace function public.count_project_tasks(p_project uuid)
returns integer
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
    if not public.is_privileged() and not public.is_project_member(p_project) then
        raise exception 'count_project_tasks : projet hors de portée de l''appelant'
            using errcode = '42501';
    end if;
    return (select count(*)::int from public.tasks
             where project_id = p_project
               and coalesce(is_phase, false) = false);
end;
$$;

create or replace function public.count_project_members(p_project uuid)
returns integer
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
    if not public.is_privileged() and not public.is_project_member(p_project) then
        raise exception 'count_project_members : projet hors de portée de l''appelant'
            using errcode = '42501';
    end if;
    return (select count(*)::int from public.project_members
             where project_id = p_project);
end;
$$;

create or replace function public.project_owner_id(p_project uuid)
returns uuid
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
    if not public.is_privileged() and not public.is_project_member(p_project) then
        raise exception 'project_owner_id : projet hors de portée de l''appelant'
            using errcode = '42501';
    end if;
    return (select owner_id from public.projects where id = p_project);
end;
$$;

create or replace function public.count_owner_projects(p_owner uuid)
returns integer
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
    if not public.is_privileged() and p_owner is distinct from auth.uid() then
        raise exception 'count_owner_projects : compte hors de portée de l''appelant'
            using errcode = '42501';
    end if;
    return (select count(*)::int from public.projects where owner_id = p_owner);
end;
$$;

create or replace function public.effective_plan(p_user_id uuid)
returns text
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
    /* Soi-même, ou le propriétaire d'un projet que l'appelant voit (dont
       il est membre, par « projects: read if member »). */
    if not public.is_privileged()
       and p_user_id is distinct from auth.uid()
       and not exists (select 1 from public.projects where owner_id = p_user_id) then
        raise exception 'effective_plan : compte hors de portée de l''appelant'
            using errcode = '42501';
    end if;
    return (
        select case
            when p.plan_status = 'trialing'
                 and p.trial_ends_at is not null
                 and p.trial_ends_at > now()             then 'pro'
            when p.plan_status in ('canceled', 'past_due') then 'free'
            else p.plan
        end
        from public.profiles p
        where p.id = p_user_id
    );
end;
$$;

-- 2. Purge des invitations expirées -------------------------------------

revoke execute on function public.purge_expired_invitations_batch() from public, anon, authenticated;

-- 3. Fonctions de déclencheur -------------------------------------------

revoke execute on function public.handle_new_project()             from public, anon, authenticated;
revoke execute on function public.handle_new_user()                from public, anon, authenticated;
revoke execute on function public.link_resource_to_owner_project() from public, anon, authenticated;
revoke execute on function public.sync_profile_email()             from public, anon, authenticated;
