import { test, expect } from '../fixtures.js';
import { createProject, waitForAppReady } from '../helpers.js';

/* Notifications : seul un membre du projet peut en émettre pour ce projet.
 *
 * LE DÉFAUT (lu dans la base le 08/12/2026) : les trois RPC qui écrivent
 * une notification — notify_task_deleted, notify_project_shared,
 * notify_project_removed (migrations 008, 009, 011) — ne vérifient que
 * l'existence d'une session. Aucune ne vérifie que l'appelant appartient
 * au projet nommé. Tout compte connecté pouvait donc faire écrire, à des
 * destinataires de son choix, un message dont il fournit le texte :
 * « X a supprimé "<texte libre>" » aux propriétaires de N'IMPORTE QUEL
 * projet, « X vous a retiré du projet » à n'importe quel utilisateur.
 *
 * LA RÈGLE : notify_task_deleted exige que l'appelant puisse modifier le
 * projet ; notify_project_shared et notify_project_removed, qu'il en soit
 * le propriétaire. Sinon : refus, code 42501.
 *
 * Le test n'écrit AUCUNE notification : hors projet, il vise un projet
 * tiré au hasard ; dans son propre projet, il n'a pas d'autre
 * propriétaire à notifier, et partage vers une adresse sans compte.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « hors de ses projets, les trois RPC refusent ». Les
 * discriminants passent. */

const appels = (page, projet, autre) => page.evaluate(async ({ projet, autre }) => {
    const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
    const code = async (p) => { const { error } = await p; return error ? (error.code || 'erreur') : null; };
    return {
        supprime: await code(supabase.rpc('notify_task_deleted', { p_project_id: projet, p_task_name: 'Tache E2E' })),
        partage: await code(supabase.rpc('notify_project_shared', { p_project_id: projet, p_email: 'personne@example.invalid', p_role: 'viewer' })),
        retire: await code(supabase.rpc('notify_project_removed', { p_project_id: projet, p_user_id: autre, p_role: 'viewer' })),
    };
}, { projet, autre });

test('une notification ne s\'émet que depuis un projet dont on est membre', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E NotifAppelant ${Date.now()}`);
    const { projet, moi } = await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { data: { user } } = await supabase.auth.getUser();
        return { projet: store.getActiveProject().id, moi: user.id };
    });

    /* DISCRIMINANT — DANS SON PROPRE PROJET, LES TROIS RPC ACCEPTENT.
       Ferme « le correctif interdit tout » : le partage et le retrait par
       le propriétaire doivent continuer d'avertir. Aucune ligne écrite :
       pas d'autre propriétaire, adresse sans compte, et se retirer
       soi-même ne notifie personne. */
    expect(await appels(page, projet, moi), 'propre projet : aucune erreur')
        .toEqual({ supprime: null, partage: null, retire: null });

    // --- L'ASSERTION CENTRALE ---
    const ailleurs = await appels(page, crypto.randomUUID(), crypto.randomUUID());
    expect(ailleurs, 'hors de ses projets, les trois RPC refusent')
        .toEqual({ supprime: '42501', partage: '42501', retire: '42501' });
});
