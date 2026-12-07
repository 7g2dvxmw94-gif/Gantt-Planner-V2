-- ============================================================
-- Journal du projet : l'auteur est l'utilisateur CONNECTE
-- (audit de securite, point S2)
--
-- MESURE dans la base le 18/11/2026 :
--   - log_project_history(p_project_id, p_actor_id, p_actor_name, ...)
--     en service (celle de la migration 014, absente du depot) verifie
--     seulement que p_actor_id est membre du projet, puis recopie
--     p_actor_id et p_actor_name tels que l'appelant les envoie ; elle
--     est executable par anon et authenticated ;
--   - la politique « history: insert if editor » (013) laisse tout editeur
--     inserer une ligne directement, auteur et nom au choix.
-- Un membre pouvait donc ecrire au nom d'un autre.
--
-- LA REGLE, posee la ou les deux voies se rejoignent : un declencheur
-- BEFORE INSERT remplace actor_id par auth.uid() et actor_name par le nom
-- du profil — full_name, sinon l'email —, la regle meme de
-- supabaseStore.logHistory(). Hors requete d'un utilisateur (auth.uid()
-- nul : service_role, taches planifiees), la ligne reste telle quelle.
--
-- La RPC garde sa signature (le client l'appelle avec six arguments) mais
-- ne croit plus p_actor_id ni p_actor_name : elle exige que l'APPELANT
-- soit membre du projet. auth.uid() se lit bien dans une fonction
-- SECURITY DEFINER : il vient des reglages de la requete
-- (request.jwt.claims), pas du role courant.
-- ============================================================

create or replace function public.history_actor_is_caller()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid  uuid := auth.uid();
    v_nom  text;
begin
    if v_uid is null then
        return new;
    end if;
    select coalesce(nullif(btrim(full_name), ''), email)
      into v_nom
      from public.profiles where id = v_uid;
    new.actor_id   := v_uid;
    new.actor_name := coalesce(v_nom, 'Quelqu''un');
    return new;
end;
$$;

revoke all on function public.history_actor_is_caller() from public, anon, authenticated;

drop trigger if exists trg_history_actor_is_caller on public.project_history;
create trigger trg_history_actor_is_caller
    before insert on public.project_history
    for each row execute function public.history_actor_is_caller();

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
    -- p_actor_id et p_actor_name ne sont plus lus : l'auteur est
    -- l'appelant (declencheur trg_history_actor_is_caller).
    if auth.uid() is null or not exists (
        select 1 from public.project_members
         where project_id = p_project_id and user_id = auth.uid()
    ) then
        return;
    end if;

    insert into public.project_history
        (project_id, actor_id, actor_name, action, entity_type, entity_name)
    -- actor_name est NOT NULL : une valeur provisoire, que le declencheur
    -- remplace par le nom du profil (les contraintes se verifient APRES
    -- les declencheurs BEFORE).
    values (p_project_id, auth.uid(), 'Quelqu''un', p_action, p_entity_type, p_entity_name);
end;
$$;

revoke all on function public.log_project_history(uuid, uuid, text, text, text, text) from public, anon;
grant execute on function public.log_project_history(uuid, uuid, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
