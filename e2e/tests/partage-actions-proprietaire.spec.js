import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';

/* Partage : seul le propriétaire se voit proposer d'inviter et d'annuler
 * une invitation.
 *
 * LE DÉFAUT : la fenêtre Partager montre le formulaire « Inviter » et le
 * bouton « Annuler l'invitation » au propriétaire ET à l'éditeur
 * (collaboration-ui.js, isOwnerOrEditor). La base réserve ces deux actions
 * au propriétaire :
 *   - invite_to_project refuse l'éditeur (« Seul le propriétaire du projet
 *     peut inviter des collaborateurs. ») ;
 *   - la politique « invitations: delete if owner or inviter » n'accorde
 *     l'annulation qu'au propriétaire et à l'auteur de l'invitation, qui est
 *     le propriétaire puisque lui seul invite. Pour l'éditeur, elle filtre
 *     la suppression sans erreur : cancelInvitation ne vérifie rien, la
 *     ligne disparaît de la fenêtre, et l'invitation reste valable.
 * L'éditeur se voit donc proposer une action qui échoue, et une autre qui
 * fait mine de réussir.
 *
 * LA RÈGLE, celle de la base : seul le propriétaire invite et annule une
 * invitation. La fenêtre en décide sur le rôle de membre, comme pour les
 * changements de rôle et le retrait des membres.
 *
 * LE MONTAGE, avec le seul compte de test, comme historique-lecteur : il
 * crée un projet et une invitation en attente, par la RPC
 * invite_to_project (aucun e-mail ne part ; l'adresse est fictive). Il
 * ouvre la fenêtre en propriétaire (le témoin), puis se rétrograde en
 * éditeur et la rouvre. Il reste propriétaire de la ligne projects
 * (owner_id) : c'est par elle que delete_project autorise la suppression
 * du projet en fin de test, et l'invitation part avec lui (ON DELETE
 * CASCADE).
 *
 * LA LIMITE DU MONTAGE : rétrogradé, le compte reste créateur du projet et
 * auteur de l'invitation, et la base le laisserait inviter et annuler. Le
 * test ne clique donc pas : il mesure ce que la fenêtre propose au rôle
 * éditeur, sur le même chemin de code que pour tout éditeur.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : l'éditeur voit le formulaire et un bouton d'annulation. Les
 * discriminants passent. */

/* Ouvre la fenêtre Partager, attend la ligne de l'invitation en attente
 * (la liste se charge après le rôle et le formulaire), relève ce qu'elle
 * propose, puis la ferme. */
async function etatFenetre(page, invite) {
    /* La fenêtre est créée une fois, puis seulement masquée : à la seconde
       ouverture, la ligne de la première serait visible aussitôt, avant que
       le rôle soit relu, et le test lirait l'état du propriétaire. La liste
       vidée, la ligne attendue est celle de la nouvelle ouverture. */
    await page.evaluate(() => {
        const liste = document.getElementById('sharePendingList');
        if (liste) liste.innerHTML = '';
    });
    await page.locator('#shareBtn').click();
    const ligne = page.locator('.share-pending-row', { hasText: invite });
    await expect(ligne).toBeVisible({ timeout: 10_000 });
    const etat = {
        role: await page.evaluate(async () => {
            const { collaborationUI } = await import(new URL('js/collaboration-ui.js', document.baseURI).href);
            return collaborationUI._currentRole;
        }),
        formulaire: await page.locator('#shareInviteSection').isVisible(),
        annulations: await ligne.locator('button.share-action-btn.danger').count(),
    };
    await page.locator('#shareModalClose').click();
    return etat;
}

test('seul le propriétaire se voit proposer d\'inviter et d\'annuler une invitation', async ({ page }) => {
    const s = Date.now();
    const invite = `e2e-partage-${s}@example.com`;

    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E PartageProprietaire ${s}`);

    // Une invitation en attente, par la RPC : aucun e-mail ne part.
    const invitation = await page.evaluate(async (invite) => {
        const base = document.baseURI;
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { store } = await import(new URL('js/store.js', base).href);
        await store.attendreEcritures();
        const { data, error } = await supabase.rpc('invite_to_project', {
            p_project_id: store.getActiveProject().id, p_email: invite, p_role: 'viewer',
        });
        return { type: data?.type ?? null, erreur: error?.message ?? null };
    }, invite);
    expect(invitation, 'invitation en attente créée').toEqual({ type: 'invited', erreur: null });

    /* DISCRIMINANT 1 — LE PROPRIÉTAIRE SE VOIT PROPOSER LES DEUX ACTIONS.
       Ferme « la fenêtre ne les montre à personne » : les cacher à
       l'éditeur ne prouverait alors rien. Passe avant comme après. */
    expect(await etatFenetre(page, invite), 'fenêtre du propriétaire').toEqual({
        role: 'owner', formulaire: true, annulations: 1,
    });

    const retro = await page.evaluate(async () => {
        const base = document.baseURI;
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { store } = await import(new URL('js/store.js', base).href);
        const { data: { user } } = await supabase.auth.getUser();
        const { data, error } = await supabase.from('project_members').update({ role: 'editor' })
            .eq('project_id', store.getActiveProject().id).eq('user_id', user.id).select('role');
        return { role: data?.[0]?.role ?? null, erreur: error?.message ?? null };
    });

    /* DISCRIMINANT 2 — LA RÉTROGRADATION A EU LIEU, ET LA FENÊTRE LA LIT ;
       l'invitation y figure encore. Ferme « la fenêtre se rouvre en
       propriétaire » et « sans ligne en attente, aucun bouton d'annulation
       n'est possible ». Passe avant comme après. */
    expect(retro, 'rôle après rétrogradation').toEqual({ role: 'editor', erreur: null });
    const editeur = await etatFenetre(page, invite);
    expect(editeur.role, 'la fenêtre lit le rôle éditeur').toBe('editor');

    // --- L'ASSERTION CENTRALE ---
    expect({ formulaire: editeur.formulaire, annulations: editeur.annulations },
        'l\'éditeur ne se voit proposer ni d\'inviter ni d\'annuler une invitation').toEqual({
        formulaire: false, annulations: 0,
    });

    await deleteActiveProject(page);
});
