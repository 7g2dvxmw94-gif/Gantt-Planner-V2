-- ============================================================
-- Securite, S6 : search_path fixe sur les fonctions qui n'en avaient pas
--
-- MESURE dans la base le 09/12/2026 : 13 fonctions du schema public sans
-- search_path fixe (alerte Supabase « function_search_path_mutable » :
-- 16 le 08/12, 13 apres 035, qui a fixe celui des trois notify_*). 11
-- d'entre elles sont SECURITY
-- DEFINER : leur resolution de noms dependait du search_path de
-- l'APPELANT.
--
-- LA REGLE, celle des migrations 032, 035 et 036 : search_path = public.
-- Lu le 09/12 : chaque corps qualifie deja ses tables (public.*) et
-- auth.uid() ; le reste (now(), random(), operateurs) vient de
-- pg_catalog, toujours consulte. Aucune resolution de nom ne change.
--
-- ALTER FUNCTION ... SET : ni le corps ni les droits ne bougent.
--
-- Pas de test navigateur : rien d'observable depuis l'application.
-- Preuve par l'alerte Supabase (13 avant, 0 apres), et par la suite E2E
-- complete, verte avec la migration appliquee (choix de l'utilisateur).
-- ============================================================

alter function public.can_edit_project(uuid)                                         set search_path = public;
alter function public.delete_project(uuid)                                           set search_path = public;
alter function public.delete_resource(uuid)                                          set search_path = public;
alter function public.ensure_project_owner(uuid)                                     set search_path = public;
alter function public.handle_new_project()                                           set search_path = public;
alter function public.handle_new_user()                                              set search_path = public;
alter function public.is_project_member(uuid)                                        set search_path = public;
alter function public.is_project_owner(uuid)                                         set search_path = public;
alter function public.is_projects_table_owner(uuid)                                  set search_path = public;
alter function public.purge_project_history()                                        set search_path = public;
alter function public.set_updated_at()                                               set search_path = public;
alter function public.upsert_resource(uuid, uuid, text, text, text, text, numeric)   set search_path = public;
alter function public.upsert_user_settings(jsonb)                                    set search_path = public;
