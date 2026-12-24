import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Le lien copié depuis une invitation en attente mène à la page d'invitation.
 *
 * LE DÉFAUT : dans la fenêtre Partager, chaque invitation en attente a un
 * bouton « Copier le lien d'invitation ». collaboration-ui.js construit ce
 * lien depuis la seule origine : `${window.location.origin}/invite.html`.
 * Sur GitHub Pages, l'application vit sous /Gantt-Planner-V2/ : le lien
 * copié mène à https://<compte>.github.io/invite.html, une page 404, et
 * l'invité ne peut pas rejoindre le projet. collaboration.js a corrigé ce
 * même défaut pour le lien affiché à la création de l'invitation ; la
 * liste des invitations en attente l'a gardé.
 *
 * LE MONTAGE : la CI sert l'application sous /Gantt-Planner-V2/, comme
 * GitHub Pages (playwright.config.js), et répond 404 hors de ce chemin. Le
 * test invite une adresse fictive, note le lien affiché à la création,
 * puis copie celui de la ligne en attente. Une sonde remplace le
 * presse-papiers dans la page. Aucun e-mail ne part : l'appel à la
 * fonction send-invitation est intercepté.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : le lien copié répond 404 et diffère du lien de création. Les
 * discriminants passent. */

test('le lien copié d\'une invitation en attente mène à la page d\'invitation', async ({ page, baseURL }) => {
    const s = Date.now();
    const invite = `e2e-attente-${s}@example.com`;
    const chemin = new URL(baseURL).pathname;   // /Gantt-Planner-V2/

    // Aucun e-mail : la fonction répond qu'elle n'a rien envoyé.
    await page.route('**/functions/v1/send-invitation', (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({ sent: false }),
    }));

    await page.goto('index.html');
    await createProject(page, `E2E InvitationAttente ${s}`);

    await page.locator('#shareBtn').click();
    // Le bouton « Inviter » n'est lié qu'après le chargement des membres
    // (voir invite.spec.js).
    await page.locator('.share-member-row').first().waitFor({ timeout: 10_000 });
    await page.locator('#shareEmailInput').fill(invite);
    await page.locator('#shareInviteBtn').click();

    const champLien = page.locator('.share-link-input');
    await expect(champLien).toBeVisible({ timeout: 10_000 });
    const lienCreation = await champLien.inputValue();

    // DISCRIMINANT 1 : la référence est juste. Le lien affiché à la
    // création vit sous le sous-chemin et répond 200. Ferme le mensonge :
    // comparer le lien copié à une référence elle-même cassée ne prouverait
    // rien.
    const statutCreation = (await page.request.get(lienCreation)).status();
    expect({ chemin: new URL(lienCreation).pathname, statut: statutCreation },
        'le lien de création mène à la page d\'invitation').toEqual({
        chemin: `${chemin}invite.html`, statut: 200,
    });

    // Le lien copié depuis la ligne en attente.
    const ligne = page.locator('.share-pending-row', { hasText: invite });
    await expect(ligne).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() => {
        window.__copie = null;
        Object.defineProperty(navigator.clipboard, 'writeText', {
            configurable: true,
            value: (texte) => { window.__copie = texte; return Promise.resolve(); },
        });
    });
    await ligne.locator('button[title="Copier le lien d\'invitation"]').click();
    const copie = await (await page.waitForFunction(() => window.__copie)).jsonValue();

    // DISCRIMINANT 2 : la sonde a reçu un lien d'invitation, avec son
    // jeton. Ferme le mensonge : un bouton qui ne copie rien ne serait pas
    // le défaut mesuré ici.
    expect(/[?&]token=[^&]+/.test(copie), 'un lien d\'invitation a été copié').toBe(true);

    // --- L'ASSERTION CENTRALE ---
    const statut = (await page.request.get(copie)).status();
    expect({ statut, memeLien: copie === lienCreation },
        `le lien copié mène à la page d'invitation (copié : ${new URL(copie).pathname})`).toEqual({
        statut: 200, memeLien: true,
    });

    await page.locator('#shareModalClose').click();
    await deleteActiveProject(page);
});
