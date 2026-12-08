/* ========================================
   SUPABASE CLIENT — Singleton
   ======================================== */

/* Version EXACTE : « @2 » servait la derniere 2.x publiee, sans revue ni
   passage par la CI — et c'est ce module qui tient les jetons de session.
   2.120.0 est celle que « @2 » servait le 08/12/2026 (publiee le
   30/11/2026). Monter de version = changer cette ligne, par une PR. */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

// Identifiants du projet Supabase
const SUPABASE_URL     = 'https://hwvgurxiwmvwhvjwfwru.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imh3dmd1cnhpd212d2h2andmd3J1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1ODc5NTQsImV4cCI6MjA5MTE2Mzk1NH0.iI7B5hxjnT-i-ialFICMxdvKN0DNWhWWXcO2AB6DUfc';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        // Persiste la session dans localStorage automatiquement
        persistSession: true,
        autoRefreshToken: true,
        // URL de redirection après OAuth (Google/Apple)
        redirectTo: `${window.location.origin}/index.html`,
    },
});
