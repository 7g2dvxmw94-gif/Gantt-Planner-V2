-- ============================================================
-- Migration 039 : un utilisateur connecté n'exécute plus
-- upsert_resource.
--
-- LE DÉFAUT. upsert_resource s'exécute avec les droits de son
-- propriétaire (SECURITY DEFINER), et tout compte connecté pouvait
-- l'appeler par /rest/v1/rpc/upsert_resource. Elle vérifie les droits
-- de l'appelant sur le projet qu'il nomme (p_project_id), puis fait
-- INSERT … ON CONFLICT (id) DO UPDATE : si p_id désigne une ressource
-- d'un AUTRE projet, elle en réécrit le nom, le rôle, l'avatar, la
-- couleur et le taux horaire. delete_resource, elle, vérifie le projet
-- de la ligne.
--
-- POURQUOI RETIRER LE DROIT PLUTÔT QUE CORRIGER LA FONCTION.
-- L'application ne l'appelle pas : elle écrit les ressources dans la
-- table resources, sous les règles d'accès (js/supabase-store.js).
-- Aucune règle d'accès ni aucune autre fonction ne s'en sert (relevé
-- dans pg_policies et dans le source des fonctions, le 16/12/2026).
-- Le droit d'exécution ne servait qu'à l'attaque.
--
-- Test : e2e/tests/upsert-resource-api.spec.js
-- ============================================================

revoke all on function public.upsert_resource(uuid, uuid, text, text, text, text, numeric)
    from public, anon, authenticated;
