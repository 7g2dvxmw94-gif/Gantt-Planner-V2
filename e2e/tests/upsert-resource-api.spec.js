import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Sécurité : un utilisateur connecté n'exécute plus upsert_resource.
 *
 * LE DÉFAUT (lu dans la base le 16/12/2026). upsert_resource(p_id,
 * p_project_id, …) s'exécute avec les droits de son propriétaire
 * (SECURITY DEFINER), et tout compte connecté peut l'appeler. Elle
 * vérifie les droits de l'appelant sur p_project_id, puis fait
 * INSERT … ON CONFLICT (id) DO UPDATE. Si p_id désigne une ressource d'un
 * AUTRE projet, elle en réécrit le nom, le rôle, l'avatar, la couleur et
 * le taux horaire. Un éditeur d'un projet A qui connaît l'identifiant
 * d'une ressource d'un projet B, un ancien membre de B par exemple, peut
 * donc la modifier. delete_resource, elle, vérifie le projet de la ligne :
 * deux implémentations d'une même règle qui divergent.
 *
 * L'application n'appelle jamais upsert_resource : elle écrit les
 * ressources dans la table elle-même, sous les règles d'accès
 * (js/supabase-store.js). LA RÈGLE : un utilisateur connecté ne
 * l'exécute plus ; la base refuse l'appel (42501).
 *
 * Le test appelle la fonction depuis la session réelle de l'application,
 * avec un projet tiré au hasard dont il n'est pas membre. Avant le
 * correctif, elle s'exécute et refuse d'elle-même (« Permission denied »,
 * P0001), sans rien écrire. Après, la base refuse de l'exécuter.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : code P0001 au lieu de 42501. Les discriminants passent. */

test('upsert_resource n\'est pas exécutable par un utilisateur connecté', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async () => {
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { data: { session } } = await supabase.auth.getSession();
        const temoin = await supabase.rpc('is_project_member', { p_project_id: crypto.randomUUID() });
        const appel = await supabase.rpc('upsert_resource', {
            p_id: crypto.randomUUID(),
            p_project_id: crypto.randomUUID(),
            p_name: 'Sonde de droits',
            p_role: '',
            p_avatar: '',
            p_color: '#64748B',
            p_hourly_rate: 0,
        });
        return {
            connecte: !!session?.user?.id,
            temoin: { erreur: temoin.error?.code ?? null, valeur: temoin.data },
            appel: { code: appel.error?.code ?? 'exécutée', message: appel.error?.message ?? '' },
        };
    });

    /* DISCRIMINANT 1 — L'APPEL PART D'UNE SESSION CONNECTÉE. Ferme « la
       base refuse parce que l'appel part sans session » : le rôle anon
       n'exécute déjà plus rien depuis la migration 034, ce qui ferait
       passer ce test à tort. */
    expect(r.connecte, 'session connectée').toBe(true);

    /* DISCRIMINANT 2 — CETTE SESSION EXÉCUTE TOUJOURS UNE FONCTION
       LÉGITIME. Ferme « tout appel de fonction échoue » (client ou réseau
       en panne) et « le correctif retire trop » : is_project_member sert
       aux règles d'accès et doit le rester. Sur un projet tiré au hasard,
       elle répond false. */
    expect(r.temoin, 'is_project_member').toEqual({ erreur: null, valeur: false });

    // --- L'ASSERTION CENTRALE ---
    expect(r.appel.code, `upsert_resource : ${r.appel.message}`).toBe('42501');
});
