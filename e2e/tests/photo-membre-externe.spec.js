import { test, expect } from '../fixtures.js';
import { createProject } from '../helpers.js';

/* La photo de profil d'un membre ne fait charger aucune adresse extérieure
 * chez les autres membres.
 *
 * LE DÉFAUT, DE VIE PRIVÉE (relevé le 26/12/2026) : profiles.avatar_url est
 * un texte libre. Chaque compte l'écrit pour lui-même par l'API (politique
 * « profiles: update own »), et le déclencheur d'inscription le recopie
 * depuis les métadonnées choisies à l'inscription ; l'application, elle,
 * ne l'écrit jamais. La fenêtre Partager affiche chaque membre du projet
 * avec img.src = avatar_url (collaboration-ui.js, _avatarEl), et la CSP
 * autorise toute image https:. Le navigateur de chaque membre qui ouvre la
 * fenêtre demande donc l'adresse choisie par un autre membre, qui apprend
 * ainsi son adresse IP et l'heure de sa visite.
 *
 * LA RÈGLE : seule une image data: s'affiche, car elle ne quitte pas la
 * page. Sinon, l'initiale du membre.
 *
 * LE MONTAGE : le compte de test donne à son propre profil une adresse
 * fictive (example.org), interceptée : aucune requête ne quitte la CI. Il
 * est seul membre de son projet, et sa ligne passe par le même code que
 * celle d'un autre membre. Le profil retrouve sa valeur d'origine dans
 * afterEach, qui s'exécute même si le test échoue ou dépasse son délai. Le
 * projet est supprimé par le store, dont la promesse suit l'écriture en
 * base : aucune attente du toast « Projet supprimé », sensible aux lenteurs
 * de l'API. Si le test échoue avant, le filet de nettoyage, où
 * createProject l'inscrit, le supprime.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : l'adresse est demandée et une image l'affiche. Les
 * discriminants passent. */

// Valeur d'avatar_url avant le test ; undefined tant que rien n'est modifié.
let origine;

test.afterEach(async ({ page }) => {
    if (origine === undefined || page.isClosed()) return;
    const valeur = origine;
    origine = undefined;
    await page.evaluate(async (valeur) => {
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { data: { user } } = await supabase.auth.getUser();
        const { error } = await supabase.from('profiles').update({ avatar_url: valeur }).eq('id', user.id);
        if (error) throw new Error(`photo du profil non restaurée : ${error.code}`);
    }, valeur);
});

test('la photo d\'un membre ne fait charger aucune adresse extérieure', async ({ page }) => {
    const s = Date.now();
    const sonde = `https://example.org/e2e-photo-${s}.png`;
    const demandes = [];
    await page.route('https://example.org/**', (route) => {
        demandes.push(route.request().url());
        return route.fulfill({ status: 404, contentType: 'text/plain', body: '' });
    });

    await page.goto('index.html');
    await createProject(page, `E2E PhotoMembre ${s}`);

    const lu = await page.evaluate(async () => {
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { data: { user } } = await supabase.auth.getUser();
        const rep = await supabase.from('profiles').select('avatar_url').eq('id', user.id).single();
        return { valeur: rep.data ? rep.data.avatar_url : undefined, erreur: rep.error ? rep.error.code : null };
    });
    expect(lu.erreur, 'le profil se lit').toBe(null);
    origine = lu.valeur;

    const ecrite = await page.evaluate(async (sonde) => {
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { data: { user } } = await supabase.auth.getUser();
        const rep = await supabase.from('profiles').update({ avatar_url: sonde }).eq('id', user.id).select('avatar_url');
        return rep.error ? rep.error.code : (rep.data && rep.data[0] ? rep.data[0].avatar_url : null);
    }, sonde);

    /* DISCRIMINANT — LE PROFIL PORTE L'ADRESSE. Ferme le mensonge d'un
       profil que la base aurait refusé de modifier : aucune demande ne
       prouverait alors rien. */
    expect(ecrite, 'le profil porte l\'adresse fictive').toBe(sonde);

    await page.locator('#shareBtn').click();
    const ligne = page.locator('.share-member-row').first();
    await ligne.waitFor({ timeout: 10_000 });

    /* DISCRIMINANT — LA FENÊTRE REÇOIT L'ADRESSE. La liste des membres,
       lue comme la fenêtre la lit, porte l'adresse sur la seule ligne du
       projet. Ferme le mensonge d'une fenêtre qui n'aurait jamais eu
       l'adresse entre les mains. */
    const recues = await page.evaluate(async () => {
        const { collaboration } = await import(new URL('js/collaboration.js', document.baseURI).href);
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const membres = await collaboration.getProjectMembers(store.getActiveProject().id);
        return membres.map((m) => m.avatarUrl);
    });
    expect(recues, 'la liste des membres porte l\'adresse').toEqual([sonde]);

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
    await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.deleteProject(store.getActiveProject().id);
    });
});
