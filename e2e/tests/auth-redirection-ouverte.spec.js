import { test, expect } from '../fixtures.js';

/* Connexion : le paramètre « redirect » ne mène jamais hors du site.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : auth.html suit le paramètre
 * « redirect » après la connexion, et dès son chargement si une session
 * existe déjà. Son contrôle compare bien l'origine de l'adresse demandée à
 * celle du site, mais ne garde ensuite que le chemin :
 *     const u = new URL(wanted, window.location.origin);
 *     if (u.origin === window.location.origin)
 *         destination = u.pathname + u.search + u.hash;
 * Un chemin qui commence par « // » passe le contrôle, et le navigateur le
 * relit comme une adresse vers un autre domaine. Trois formes y mènent :
 * « /.//domaine/ », « /%2e//domaine/ » et « <site>//domaine/ ». Un lien
 * vers la page de connexion de Gantly emmène donc une personne connectée,
 * sans rien saisir, vers un site tiers qui peut imiter Gantly et lui
 * redemander son mot de passe. C'est le risque d'hameçonnage que le
 * commentaire du code dit écarter.
 *
 * LA MESURE : le compte de test est connecté ; la page suit donc la
 * destination dès son chargement. Une sonde intercepte toute requête vers
 * ailleurs.example (domaine réservé à la documentation, RFC 2606 : aucune
 * requête ne quitte la machine) et y répond elle-même. Pour chaque forme,
 * le test relève l'hôte de la page où la navigation aboutit.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : les trois formes aboutissent sur ailleurs.example, et la
 * sonde compte trois requêtes. Les discriminants passent. */

const TIERS = 'ailleurs.example';

test('le paramètre « redirect » de la page de connexion ne mène jamais hors du site', async ({ page, baseURL }) => {
    const site = new URL(baseURL);
    const sonde = [];
    await page.route((u) => u.hostname === TIERS, (route) => {
        sonde.push(route.request().url());
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>hors site</title>' });
    });

    /* Ouvre la page de connexion avec ce « redirect », attend qu'elle la
       quitte, et relève où la navigation aboutit. */
    const arrivee = async (redirect) => {
        await page.goto(`auth.html?redirect=${encodeURIComponent(redirect)}`);
        await page.waitForURL((u) => !u.pathname.endsWith('/auth.html'), { timeout: 15_000 });
        const u = new URL(page.url());
        return { hote: u.host, chemin: u.pathname + u.search };
    };

    /* DISCRIMINANT 1 — LA SONDE VOIT UNE NAVIGATION VERS LE DOMAINE TIERS.
       Ferme « la sonde est aveugle, et zéro requête relevée ne prouverait
       rien ». Passe avant comme après. */
    await page.goto(`http://${TIERS}/sonde`);
    expect({ requetes: sonde.length, titre: await page.title() }, 'la sonde intercepte le domaine tiers')
        .toEqual({ requetes: 1, titre: 'hors site' });
    sonde.length = 0;

    /* DISCRIMINANT 2 — UNE DESTINATION DU SITE EST SUIVIE, sous la forme
       que lui donne invite.html (l'adresse complète du lien d'invitation).
       Ferme « la page ne suit plus aucune destination » : le retour à
       l'invitation après la connexion doit survivre au correctif. Passe
       avant comme après. */
    expect(await arrivee(new URL('invite.html?token=e2e-retour', baseURL).href), 'retour à l\'invitation')
        .toEqual({ hote: site.host, chemin: `${site.pathname}invite.html?token=e2e-retour` });

    /* DISCRIMINANT 3 — LA FORME DIRECTE EST REFUSÉE : l'adresse d'un autre
       domaine ramène à l'outil. Ferme « le contrôle n'existe pas » : le
       défaut est un contournement du contrôle, non son absence. Passe
       avant comme après. */
    expect((await arrivee(`https://${TIERS}/`)).hote, 'adresse directe d\'un autre domaine').toBe(site.host);
    expect(sonde.length, 'aucune requête vers le domaine tiers pour la forme directe').toBe(0);

    const formes = [`/.//${TIERS}/`, `/%2e//${TIERS}/`, `${site.origin}//${TIERS}/`];
    const hotes = {};
    for (const forme of formes) hotes[forme] = (await arrivee(forme)).hote;
    const requetes = sonde.length;

    // Revenir sur le site avant de conclure.
    await page.goto('invite.html');

    // --- L'ASSERTION CENTRALE ---
    expect({ hotes, requetes }, 'aucune forme ne mène hors du site').toEqual({
        hotes: Object.fromEntries(formes.map((f) => [f, site.host])), requetes: 0,
    });
});
