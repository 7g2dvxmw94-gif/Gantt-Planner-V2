-- ============================================================
-- Securite, S3 : un visiteur SANS SESSION n'execute pas les fonctions
--
-- MESURE dans la base le 08/12/2026 : 34 des 36 fonctions du schema
-- public etaient executables par le role anon — celui de n'importe qui
-- muni de la cle publique, presente dans le depot. Exemples :
-- effective_plan(id) rendait la formule d'abonnement de tout utilisateur
-- dont on connait l'identifiant ; count_owner_projects(id), son nombre de
-- projets. Seules history_actor_is_caller et log_project_history (032)
-- etaient deja fermees.
--
-- Le client n'appelle sans session que get_invitation_by_token
-- (invite.html, avant connexion). Aucune page ne lit de table sans
-- session.
--
-- LA REGLE : anon n'execute que get_invitation_by_token. authenticated
-- garde ce qu'il avait (toutes, sauf history_actor_is_caller). Les
-- fonctions de declencheur n'ont pas besoin du droit EXECUTE pour se
-- declencher : il n'est verifie qu'a la creation du declencheur.
--
-- Les fonctions creees ensuite ne sont plus executables par anon ni par
-- PUBLIC par defaut : un nouveau GRANT devra etre explicite.
-- ============================================================

do $$
declare
    f record;
begin
    for f in
        select p.oid::regprocedure as sig, p.proname
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.prokind = 'f'
    loop
        execute format('revoke execute on function %s from public, anon', f.sig);
        if f.proname = 'get_invitation_by_token' then
            execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
        elsif f.proname <> 'history_actor_is_caller' then
            execute format('grant execute on function %s to authenticated, service_role', f.sig);
        end if;
    end loop;
end;
$$;

alter default privileges in schema public revoke execute on functions from public, anon;

notify pgrst, 'reload schema';
