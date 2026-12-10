-- ============================================================
-- Calendrier par projet, C5 : le calendrier part AVEC le projet,
-- dans la meme transaction (upsert_project recoit p_calendar)
--
-- LE DEFAUT : depuis C3, supabaseStore.upsertProject() ecrivait le projet
-- par cette RPC, PUIS son calendrier par un second appel (PATCH projects),
-- la RPC ne connaissant pas la colonne (031). Creation non atomique — un
-- second appel en echec laissait le calendrier par defaut (033) au lieu
-- de celui du compte —, et un aller-retour de plus avant que
-- l'utilisateur voie son projet. MESURE dans les journaux de Supabase le
-- 08/12/2026 : lors des deux echecs de la CI ou le nom du projet n'avait
-- pas paru en 10 s (13:41 et 14:03 UTC), ce second appel a pris 1,2 s puis
-- 2,4 s.
--
-- LA REGLE : p_calendar (jsonb, NULL par defaut).
--   - creation : le projet nait avec le defaut de colonne (033), puis
--     recoit p_calendar s'il est donne — dans la meme transaction ; le
--     defaut reste defini a un seul endroit, la colonne ;
--   - mise a jour : calendar = coalesce(p_calendar, calendar) — NULL
--     laisse le calendrier tel quel (client anterieur a C5).
-- Le reste du corps est celui en service (lu dans la base le 08/12/2026).
--
-- L'ancienne signature (10 arguments) est SUPPRIMEE : deux fonctions de
-- meme nom rendraient l'appel ambigu pour PostgREST. Le defaut NULL de
-- p_calendar garde compatible un client qui n'envoie que 10 arguments.
--
-- A APPLIQUER AVANT le client qui envoie p_calendar.
-- ============================================================

drop function if exists public.upsert_project(uuid, uuid, text, text, date, date, numeric, numeric, text, text);

create function public.upsert_project(
    p_id          uuid,
    p_owner_id    uuid,
    p_name        text,
    p_description text    default '',
    p_start_date  date    default null,
    p_end_date    date    default null,
    p_budget      numeric default 0,
    p_budget_used numeric default 0,
    p_color       text    default null,
    p_zoom_level  text    default 'week',
    p_calendar    jsonb   default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_user_id        uuid := auth.uid();
    v_existing_owner uuid;
    v_limit          int;
    v_count          int;
begin
    if v_user_id is null then
        raise exception 'Not authenticated' using errcode = '42501';
    end if;

    select owner_id into v_existing_owner
      from public.projects where id = p_id;

    if v_existing_owner is not null then
        -- ── MISE A JOUR d'un projet existant ──
        -- L'appelant doit etre owner ou editor de CE projet.
        if not (v_existing_owner = v_user_id
                or public.can_edit_project(p_id)) then
            raise exception 'Permission denied' using errcode = '42501';
        end if;

        update public.projects set
            name        = p_name,
            description = p_description,
            start_date  = p_start_date,
            end_date    = p_end_date,
            budget      = p_budget,
            budget_used = p_budget_used,
            color       = p_color,
            zoom_level  = p_zoom_level,
            calendar    = coalesce(p_calendar, calendar),
            updated_at  = now()
            -- owner_id volontairement absent : non transferable ici
        where id = p_id;

    else
        -- ── CREATION ──
        -- On ne peut creer un projet que pour soi-meme.
        if p_owner_id is distinct from v_user_id then
            raise exception 'Permission denied' using errcode = '42501';
        end if;

        -- Quota de projets (controle ici car SECURITY DEFINER
        -- contournerait le trigger de la migration 024).
        select max_projects into v_limit
          from public.plan_limits
         where plan = public.effective_plan(v_user_id);

        if v_limit is not null then
            select count(*) into v_count
              from public.projects where owner_id = v_user_id;
            if v_count >= v_limit then
                raise exception
                    'Votre offre est limitée à % projet(s). Passez à Pro pour en créer davantage.',
                    v_limit;
            end if;
        end if;

        insert into public.projects (
            id, owner_id, name, description, start_date, end_date,
            budget, budget_used, color, zoom_level, updated_at
        ) values (
            p_id, v_user_id, p_name, p_description, p_start_date, p_end_date,
            p_budget, p_budget_used, p_color, p_zoom_level, now()
        );

        -- Le calendrier donne remplace le defaut de colonne (033), dans la
        -- meme transaction que l'insertion.
        if p_calendar is not null then
            update public.projects set calendar = p_calendar where id = p_id;
        end if;

        insert into public.project_members (project_id, user_id, role, joined_at)
        values (p_id, v_user_id, 'owner', now())
        on conflict (project_id, user_id) do nothing;
    end if;
end;
$$;

-- Droits de 034 : authenticated et service_role, pas anon.
revoke all on function public.upsert_project(uuid, uuid, text, text, date, date, numeric, numeric, text, text, jsonb) from public, anon;
grant execute on function public.upsert_project(uuid, uuid, text, text, date, date, numeric, numeric, text, text, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
