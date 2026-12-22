import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';

/* Sécurité : les fonctions internes de la base ne répondent pas, depuis
 * l'API, sur un projet ou un compte tiers.
 *
 * LE DÉFAUT (lu dans la base le 22/12/2026). Six fonctions s'exécutent
 * avec les droits de leur propriétaire (SECURITY DEFINER), et tout compte
 * connecté peut les appeler par /rest/v1/rpc, sans aucun contrôle de
 * l'appelant :
 *   - count_project_tasks, count_project_members, project_owner_id : le
 *     nombre de tâches, de membres et le propriétaire de N'IMPORTE QUEL
 *     projet dont on connaît l'identifiant ;
 *   - count_owner_projects, effective_plan : le nombre de projets et
 *     l'offre (gratuite, Pro, essai) de N'IMPORTE QUEL compte ;
 *   - purge_expired_invitations_batch : la purge des invitations
 *     expirées, que tout compte déclenche.
 * L'application n'en appelle aucune. Les cinq premières servent aux
 * déclencheurs de quota (enforce_*), qui s'exécutent avec les droits de
 * l'utilisateur : leur retirer simplement le droit d'exécution casserait
 * les limites de l'offre gratuite.
 *
 * LA RÈGLE : depuis l'API, ces fonctions ne répondent que sur ce qui
 * regarde l'appelant (un projet dont il est membre, son propre compte) ;
 * sinon, la base refuse (42501).
 *
 * Le test appelle chacune depuis la session réelle de l'application, sur
 * un projet et un compte tirés au hasard. AVANT LE CORRECTIF, l'appel de
 * la purge la déclenche vraiment : elle supprime les invitations expirées
 * depuis plus de trente jours, ce qui est son travail ordinaire.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : les six appels « exécutée » au lieu de 42501. Les
 * discriminants passent. */

test('les fonctions internes ne répondent pas sur un projet ou un compte tiers', async ({ page }) => {
    const s = Date.now();

    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E FonctionsInternes ${s}`);

    const r = await page.evaluate(async () => {
        const base = document.baseURI;
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { store } = await import(new URL('js/store.js', base).href);
        const projet = store.getActiveProject().id;
        const { data: { session } } = await supabase.auth.getSession();
        const moi = session?.user?.id ?? null;
        const issue = (rep) => rep.error ? (rep.error.code || rep.error.message) : 'exécutée';
        const projetTiers = crypto.randomUUID();
        const compteTiers = crypto.randomUUID();

        const propreTaches = await supabase.rpc('count_project_tasks', { p_project: projet });
        const proprePlan = await supabase.rpc('effective_plan', { p_user_id: moi });

        return {
            connecte: !!moi,
            propres: {
                taches: { erreur: propreTaches.error?.code ?? null, valeur: propreTaches.data },
                plan: { erreur: proprePlan.error?.code ?? null, lu: typeof proprePlan.data === 'string' },
            },
            tiers: {
                count_project_tasks: issue(await supabase.rpc('count_project_tasks', { p_project: projetTiers })),
                count_project_members: issue(await supabase.rpc('count_project_members', { p_project: projetTiers })),
                project_owner_id: issue(await supabase.rpc('project_owner_id', { p_project: projetTiers })),
                count_owner_projects: issue(await supabase.rpc('count_owner_projects', { p_owner: compteTiers })),
                effective_plan: issue(await supabase.rpc('effective_plan', { p_user_id: compteTiers })),
                purge_expired_invitations_batch: issue(await supabase.rpc('purge_expired_invitations_batch')),
            },
        };
    });

    /* DISCRIMINANT 1 — LES APPELS PARTENT D'UNE SESSION CONNECTÉE. Ferme
       « la base refuse parce que l'appel part sans session » : le rôle anon
       n'exécute déjà aucune de ces fonctions. */
    expect(r.connecte, 'session connectée').toBe(true);

    /* DISCRIMINANT 2 — SUR CE QUI LE REGARDE, L'APPELANT EST TOUJOURS
       SERVI. Ferme « le correctif retire trop » : les quotas appellent ces
       fonctions avec les droits de l'utilisateur, sur son projet et sur
       l'offre de son propriétaire. Le projet neuf n'a aucune tâche. Passe
       avant comme après. */
    expect(r.propres, 'son propre projet, son propre compte').toEqual({
        taches: { erreur: null, valeur: 0 },
        plan: { erreur: null, lu: true },
    });

    // --- L'ASSERTION CENTRALE ---
    expect(r.tiers, 'projet et compte tiers : la base refuse (42501)').toEqual({
        count_project_tasks: '42501',
        count_project_members: '42501',
        project_owner_id: '42501',
        count_owner_projects: '42501',
        effective_plan: '42501',
        purge_expired_invitations_batch: '42501',
    });

    await deleteActiveProject(page);
});
