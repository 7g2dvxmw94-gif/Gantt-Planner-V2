import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Partage : deux appuis rapides sur Entrée n'envoient qu'une invitation.
 *
 * LE DÉFAUT : _handleInvite désactive le bouton Inviter pendant l'envoi,
 * mais ne regarde pas cet état en entrée. Un bouton désactivé n'arrête que
 * les clics : un second appui sur Entrée, pendant que la première
 * invitation est en cours, relance _handleInvite avec la même adresse,
 * encore dans le champ (il n'est vidé qu'après la réponse). Deux
 * invitations sont créées, et send-invitation est appelé deux fois :
 * l'invité reçoit deux e-mails.
 *
 * LE MONTAGE : send-invitation est intercepté, aucun e-mail ne part ;
 * l'adresse est fictive (example.com). Chaque appel à invite_to_project
 * est retenu une seconde et demie avant de partir vers la base : le second
 * appui tombe ainsi pendant le premier envoi, quel que soit le temps de
 * réponse. Le test compte les appels partis de la page. L'invitation part
 * avec le projet en fin de test (ON DELETE CASCADE).
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : deux appels. Les discriminants passent. */

test('deux appuis rapides sur Entrée n\'envoient qu\'une invitation', async ({ page }) => {
    const s = Date.now();
    const adresse = `e2e-double-${s}@example.com`;

    // Aucun e-mail : la fonction répond qu'elle n'a rien envoyé.
    await page.route('**/functions/v1/send-invitation', (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({ sent: false }),
    }));
    // Chaque invitation est retenue avant de partir vers la base.
    await page.route('**/rest/v1/rpc/invite_to_project', async (route) => {
        await new Promise((r) => setTimeout(r, 1_500));
        await route.continue();
    });

    const appels = { total: 0, enCours: 0 };
    const estInvitation = (req) => req.url().includes('/rest/v1/rpc/invite_to_project');
    page.on('request', (req) => {
        if (!estInvitation(req)) return;
        appels.total += 1;
        appels.enCours += 1;
    });
    const fini = (req) => { if (estInvitation(req)) appels.enCours -= 1; };
    page.on('requestfinished', fini);
    page.on('requestfailed', fini);

    await page.goto('index.html');
    await createProject(page, `E2E PartageDouble ${s}`);

    await page.locator('#shareBtn').click();
    // Le champ et le bouton ne sont liés qu'après le chargement des membres
    // (voir invite.spec.js).
    await page.locator('.share-member-row').first().waitFor({ timeout: 10_000 });

    const champ = page.locator('#shareEmailInput');
    await champ.fill(adresse);
    await champ.press('Enter');
    const envoiEnCours = await page.locator('#shareInviteBtn').isDisabled();
    await champ.press('Enter');

    await expect(page.locator('#shareInviteMsg'), 'invitation créée')
        .toHaveText(`Invitation créée pour ${adresse}.`, { timeout: 15_000 });
    /* Les appels partent pendant la retenue. On attend qu'ils soient tous
       revenus, puis qu'aucun autre ne parte pendant une seconde. */
    await expect.poll(() => appels.enCours, { timeout: 15_000 }).toBe(0);
    await page.waitForTimeout(1_000);
    expect(appels.enCours, 'aucun appel parti en retard').toBe(0);

    /* DISCRIMINANT 1 — AU SECOND APPUI, LE PREMIER ENVOI EST EN COURS : le
       bouton est encore désactivé. Ferme « le second appui tombe après la
       réponse » : un seul appel ne prouverait alors rien. Passe avant comme
       après. */
    expect(envoiEnCours, 'premier envoi en cours au second appui').toBe(true);

    /* DISCRIMINANT 2 — ENTRÉE INVITE : le message de création s'affiche
       (attendu plus haut), et au moins un appel est parti. Ferme « le
       correctif bloque toute invitation par Entrée ». Passe avant comme
       après. */
    expect(appels.total, 'au moins un appel').toBeGreaterThanOrEqual(1);

    // --- L'ASSERTION CENTRALE ---
    expect(appels.total, 'une seule invitation pour deux appuis rapides').toBe(1);

    await page.locator('#shareModalClose').click();
    await deleteActiveProject(page);
});
