import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* La photo de profil d'un membre ne fait charger aucune adresse extérieure
 * chez les autres membres.
 *
 * LE DÉFAUT, DE VIE PRIVÉE (relevé le 26/12/2026) : profiles.avatar_url est
 * un texte libre, que l'application n'écrit jamais. Le déclencheur
 * d'inscription le recopie depuis les métadonnées choisies à l'inscription
 * (handle_new_user), et la politique « profiles: update own » l'ouvre à son
 * propriétaire. La fenêtre Partager affiche chaque membre du projet avec
 * img.src = avatar_url (collaboration-ui.js, _avatarEl), et la CSP autorise
 * toute image https:. Le navigateur de chaque membre qui ouvre la fenêtre
 * demande donc l'adresse choisie par un autre membre, qui apprend ainsi son
 * adresse IP et l'heure de sa visite.
 *
 * LA RÈGLE : seule une image data: s'affiche, car elle ne quitte pas la
 * page. Sinon, l'initiale du membre.
 *
 * LE MONTAGE : la liste des membres est servie par le test. Elle contient
 * un membre fictif, dont la photo est une adresse fictive (example.org),
 * interceptée : aucune requête ne quitte la CI, et rien n'est écrit en base.
 * La fenêtre la reçoit par la requête même qui la lit en base.
 *
 * POURQUOI PAS LE PROFIL DU COMPTE DE TEST : le premier rouge (run
 * 52252075628) a montré qu'aujourd'hui la base refuse TOUTE modification de
 * profil par son propriétaire (42703 : le déclencheur
 * protect_subscription_columns lit deux colonnes absentes de profiles). Ce
 * défaut est traité à part. Et le chemin ouvert à un attaquant, les
 * métadonnées d'inscription, exigerait un nouveau compte.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : l'adresse est demandée et une image l'affiche. Les
 * discriminants passent. */

const SONDE = 'https://example.org/e2e-photo-membre.png';
const MEMBRE = {
    id: '00000000-0000-4000-8000-00000000e2e1',
    email: 'membre-e2e@example.com',
    full_name: 'Membre E2E',
    avatar_url: SONDE,
};

test('la photo d\'un membre ne fait charger aucune adresse extérieure', async ({ page }) => {
    const demandes = [];
    await page.route('https://example.org/**', (route) => {
        demandes.push(route.request().url());
        return route.fulfill({ status: 404, contentType: 'text/plain', body: '' });
    });
    /* La liste des membres (collaboration.getProjectMembers) : la seule
       lecture de project_members qui joint les profils. Toute autre requête
       suit son cours. */
    await page.route('**/rest/v1/project_members**', (route) => {
        const u = new URL(route.request().url());
        if (route.request().method() !== 'GET' || !(u.searchParams.get('select') || '').includes('profiles!')) {
            return route.fallback();
        }
        return route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify([{ role: 'editor', invited_at: null, joined_at: null, profiles: MEMBRE }]),
        });
    });

    await page.goto('index.html');
    await waitForAppReady(page);
    await page.locator('#shareBtn').click();
    const ligne = page.locator('.share-member-row', { hasText: MEMBRE.full_name });

    /* DISCRIMINANT — LA FENÊTRE A REÇU LA LISTE SERVIE. Le membre fictif y
       est affiché, et la liste, lue comme la fenêtre la lit, porte son
       adresse. Ferme le mensonge d'une route qui n'aurait rien intercepté,
       ou d'une adresse perdue en chemin : la fenêtre montrerait des membres
       sans photo, et l'assertion centrale passerait sans rien prouver. */
    await expect(ligne, 'la fenêtre affiche le membre servi').toBeVisible({ timeout: 10_000 });
    const recues = await page.evaluate(async () => {
        const { collaboration } = await import(new URL('js/collaboration.js', document.baseURI).href);
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const membres = await collaboration.getProjectMembers(store.getActiveProject().id);
        return membres.map((m) => m.avatarUrl);
    });
    expect(recues, 'la liste des membres porte l\'adresse').toEqual([SONDE]);

    /* Une image a fini de charger, ou d'échouer, quand complete est vrai :
       sa demande a alors été vue par la route ci-dessus. Sans image, rien
       n'est demandé. */
    await page.waitForFunction(() => [...document.querySelectorAll('.share-avatar img')].every((i) => i.complete));
    const avatar = ligne.locator('.share-avatar');

    // --- L'ASSERTION CENTRALE ---
    expect({
        demandes: demandes.length,
        images: await avatar.locator('img').count(),
        initiale: /^\S$/.test((await avatar.textContent()) || ''),
    }, 'aucune adresse extérieure n\'est demandée, l\'initiale s\'affiche').toEqual({
        demandes: 0, images: 0, initiale: true,
    });

    await page.locator('#shareModalClose').click();
});
