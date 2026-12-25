import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Partage : Entrée envoie une seule invitation, même à la seconde ouverture
 * de la fenêtre.
 *
 * LE DÉFAUT : collaborationUI.open() ajoute, à chaque ouverture, un
 * écouteur keydown au champ d'adresse (#shareEmailInput,
 * addEventListener), sans retirer le précédent. La fenêtre, créée une
 * fois, n'est que masquée à la fermeture. À la n-ième ouverture, Entrée
 * appelle donc _handleInvite n fois. Le bouton désactivé n'arrête que les
 * clics. Chaque appel crée une invitation (rien n'interdit deux
 * invitations en attente pour la même adresse) et demande son e-mail à
 * send-invitation : l'invité reçoit n e-mails.
 *
 * LE MONTAGE : send-invitation est intercepté, aucun e-mail ne part ; les
 * adresses sont fictives (example.com). Le test compte les appels à la
 * RPC invite_to_project, adresse par adresse. Il invite une première
 * adresse à la première ouverture (le témoin), ferme la fenêtre, la
 * rouvre et invite une seconde adresse. Les invitations partent avec le
 * projet en fin de test (ON DELETE CASCADE).
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : deux appels pour la seconde adresse. Les discriminants
 * passent. */

test('Entrée envoie une seule invitation, même à la seconde ouverture de la fenêtre', async ({ page }) => {
    const s = Date.now();
    const premiere = `e2e-entree-a-${s}@example.com`;
    const seconde = `e2e-entree-b-${s}@example.com`;

    // Aucun e-mail : la fonction répond qu'elle n'a rien envoyé.
    await page.route('**/functions/v1/send-invitation', (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({ sent: false }),
    }));

    const appels = { parAdresse: {}, enCours: 0 };
    const estInvitation = (req) => req.url().includes('/rest/v1/rpc/invite_to_project');
    page.on('request', (req) => {
        if (!estInvitation(req)) return;
        const adresse = req.postDataJSON()?.p_email ?? '?';
        appels.parAdresse[adresse] = (appels.parAdresse[adresse] ?? 0) + 1;
        appels.enCours += 1;
    });
    const fini = (req) => { if (estInvitation(req)) appels.enCours -= 1; };
    page.on('requestfinished', fini);
    page.on('requestfailed', fini);

    await page.goto('index.html');
    await createProject(page, `E2E PartageEntree ${s}`);

    /* Ouvre la fenêtre, invite l'adresse par Entrée, attend que tous les
       appels partis soient revenus, puis ferme. Renvoie le nombre d'appels
       pour cette adresse. */
    async function inviterParEntree(adresse) {
        /* La fenêtre est créée une fois, puis seulement masquée : à la
           seconde ouverture, la liste des membres de la première serait
           visible aussitôt, avant que l'écouteur de cette ouverture soit
           posé. La liste vidée, la ligne attendue est celle de la nouvelle
           ouverture, chargée après la pose des écouteurs. */
        await page.evaluate(() => {
            const liste = document.getElementById('shareMembersList');
            if (liste) liste.innerHTML = '';
        });
        await page.locator('#shareBtn').click();
        await page.locator('.share-member-row').first().waitFor({ timeout: 10_000 });

        const champ = page.locator('#shareEmailInput');
        await champ.fill(adresse);
        await champ.press('Enter');
        await expect(page.locator('#shareInviteMsg'), `invitation créée pour ${adresse}`)
            .toHaveText(`Invitation créée pour ${adresse}.`, { timeout: 10_000 });

        /* Les appels d'une même touche partent ensemble. On attend qu'ils
           soient tous revenus, puis qu'aucun autre ne parte pendant une
           seconde. */
        await expect.poll(() => appels.enCours, { timeout: 10_000 }).toBe(0);
        await page.waitForTimeout(1_000);
        expect(appels.enCours, 'aucun appel parti en retard').toBe(0);

        await page.locator('#shareModalClose').click();
        return appels.parAdresse[adresse] ?? 0;
    }

    /* DISCRIMINANT 1 — À LA PREMIÈRE OUVERTURE, ENTRÉE INVITE, ET LE
       COMPTEUR LE VOIT : un appel. Ferme « Entrée n'invite pas » et « le
       compteur ne voit pas les appels » : zéro appel à la seconde ouverture
       passerait alors pour un succès. Passe avant comme après. */
    expect(await inviterParEntree(premiere), 'appels pour la première adresse').toBe(1);

    /* DISCRIMINANT 2 — À LA SECONDE OUVERTURE, ENTRÉE INVITE ENCORE : le
       message de création s'affiche (attendu dans inviterParEntree), et au
       moins un appel est parti. Ferme « le correctif retire l'invitation
       par Entrée ». Passe avant comme après. */
    const secondeOuverture = await inviterParEntree(seconde);
    expect(secondeOuverture, 'au moins un appel pour la seconde adresse').toBeGreaterThanOrEqual(1);

    // --- L'ASSERTION CENTRALE ---
    expect(secondeOuverture, 'une seule invitation pour la seconde adresse').toBe(1);

    await deleteActiveProject(page);
});
