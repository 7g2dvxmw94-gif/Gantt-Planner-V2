-- ============================================================
-- Calendrier du projet : la BASE le donne a tout projet qui nait
-- (calendrier par projet, C4)
--
-- MESURE dans la base le 07/12/2026 : 11 projets, tous a calendar NULL ;
-- aucun compte n'a de calendrier enregistre
-- (user_settings.customization.calendar).
--
-- Le defaut : projects.calendar n'avait pas de valeur par defaut. Un
-- projet insere par upsert_project — qui ne nomme pas la colonne — sans
-- que le client ecrive ensuite son calendrier (client anterieur a C3
-- encore ouvert, appel direct de la RPC) naissait a NULL. Depuis C1, NULL
-- veut dire « le calendrier du compte qui lit le projet » : chaque membre
-- recalculait avec le sien, ce que 031 voulait finir. Le commentaire de
-- la colonne disait en outre « Null : lundi-vendredi et feries
-- francais », dementi par C1.
--
-- LA REGLE : defaut de colonne = defaultCalendar() de js/utils.js passe
-- par calendrierNormalise. Les projets a NULL le recoivent : aucun compte
-- n'ayant de calendrier, c'est celui qu'ils suivaient deja — rien ne
-- bouge dans leurs dates. Le client (C3) remplace ce defaut par la copie
-- du calendrier du compte, ou celui du projet copie ou importe.
-- ============================================================

alter table public.projects
    alter column calendar set default
    '{"workingDays": [1, 2, 3, 4, 5], "holidays": [], "useFrenchHolidays": true, "alsaceMoselle": false}'::jsonb;

update public.projects
   set calendar = '{"workingDays": [1, 2, 3, 4, 5], "holidays": [], "useFrenchHolidays": true, "alsaceMoselle": false}'::jsonb
 where calendar is null;

comment on column public.projects.calendar is
    'Calendrier du projet (jours ouvres, feries), lu par tous ses membres. Defaut : lundi-vendredi, feries francais (033). Null : le projet suit le calendrier du compte qui le lit (cas residuel, voir C1).';
