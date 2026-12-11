-- ============================================================
-- OBS : le responsable d'une tache (« Responsable »)
--
-- Une colonne NULLABLE, sans valeur par defaut : une tache sans
-- responsable garde exactement son comportement d'avant. Aucune ligne
-- existante n'est modifiee.
--
-- Un nom simple, en saisie libre (decision du 18/11/2026). Pas
-- d'heritage : une tache sans responsable n'emprunte pas celui de sa
-- phase.
--
-- Le nom est range par le client avant toute ecriture (responsableDe,
-- js/utils.js, par laquelle passe taskToRow) : pas d'espace en tete ni en
-- fin, une seule espace entre les mots, NULL s'il n'en reste rien. Aucun
-- CHECK ne double cette regle, a la difference des dates reelles (030) :
-- un CHECK rejetterait TOUTE l'ecriture de la tache, dates comprises, pour
-- une simple question de presentation du nom.
--
-- A APPLIQUER AVANT de deployer le code qui envoie cette colonne :
-- PostgREST rejette une ligne qui nomme une colonne inconnue (PGRST204).
-- Le code d'avant ne l'envoie pas : la migration est sans effet sur lui.
-- ============================================================

alter table public.tasks
    add column if not exists responsable text;

comment on column public.tasks.responsable is
    'OBS : responsable de la tache, nom en saisie libre, range par le client (responsableDe, js/utils.js). NULL : sans responsable ; aucun heritage de la phase.';
