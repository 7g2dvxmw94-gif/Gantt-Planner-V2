import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Sécurité : la CSP de l'application ne laisse charger aucune image d'un
 * autre site.
 *
 * LE DÉFAUT (relevé le 27/12/2026) : img-src autorise `https:`, donc
 * toute image de tout site. Une image n'exécute rien, mais sa requête
 * suffit à une fuite : le serveur qui la sert apprend l'adresse IP de
 * chaque visiteur et l'heure de sa visite. Deux chemins l'ont ouverte,
 * fermés chacun à sa source : une couleur url() (#248) et la photo d'un
 * membre dans la fenêtre Partager. La CSP, seconde défense, laissait
 * passer la famille entière : le prochain chemin oublié rouvrirait la
 * fuite.
 *
 * LA RÈGLE. Les images légitimes de l'application sont toutes locales
 * (relevé du 28/12/2026) : fichiers du site, data: (logo, favicon et photo
 * téléversés, captures), blob:. img-src se réduit à 'self' data: blob:.
 *
 * LA SONDE. Une image créée par le test (new Image()), sans balisage ni
 * script. Les requêtes vers l'hôte sondé sont interceptées et reçoivent un
 * 404 vide : rien ne quitte la CI. Deux témoins pour l'image extérieure :
 * la requête atteint-elle le réseau (route), le navigateur signale-t-il un
 * refus (securitypolicyviolation, directive img-src) ?
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

const EXTERNE = 'https://example.org/sonde-csp-image.png';
// PNG de 1 × 1 pixel.
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('la CSP de l\'application ne laisse charger aucune image d\'un autre site', async ({ page }) => {
    let requete = false;
    await page.route(EXTERNE, (route) => {
        requete = true;
        return route.fulfill({ status: 404, contentType: 'image/png', body: '' });
    });

    await page.goto('index.html');
    await waitForAppReady(page);

    const mesure = await page.evaluate(async ({ externe, png }) => {
        const refus = [];
        document.addEventListener('securitypolicyviolation', (e) => refus.push({ directive: e.violatedDirective, uri: e.blockedURI }));
        const charger = (src) => new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(true);
            img.onerror = () => resolve(false);
            img.src = src;
        });
        const octets = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const blob = URL.createObjectURL(new Blob([octets], { type: 'image/png' }));
        const charge = {
            site: await charger(new URL('assets/logo.svg', document.baseURI).href),
            data: await charger(`data:image/png;base64,${png}`),
            blob: await charger(blob),
        };
        await charger(externe);
        /* Le signalement d'un refus arrive en tâche, parfois après
           l'événement error : l'attendre un peu, sans en faire une
           condition. */
        const t0 = Date.now();
        while (!refus.some((r) => r.uri.startsWith('https://example.org')) && Date.now() - t0 < 2000) {
            await new Promise((r) => setTimeout(r, 50));
        }
        return {
            csp: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'),
            charge,
            refusLocaux: refus.filter((r) => !r.uri.startsWith('https://example.org')).length,
            refusExterne: refus.filter((r) => r.uri.startsWith('https://example.org')).map((r) => r.directive),
        };
    }, { externe: EXTERNE, png: PNG_1PX });

    /* DISCRIMINANT — LA PAGE SONDÉE EST L'APPLICATION, SOUS SA CSP. Ferme
       « la sonde tourne sur une page sans politique, où tout passe ». */
    expect(mesure.csp, 'index.html déclare sa CSP').toBe(true);

    /* DISCRIMINANT — LES IMAGES LÉGITIMES SE CHARGENT : un fichier du site,
       une image data: et une image blob:, sans aucun refus. Ferme « la
       politique, ou la sonde, refuse toute image » : l'assertion centrale
       passerait sans prouver que la CSP distingue, et l'application
       perdrait son logo, ses photos et ses captures. Passe avant comme
       après. */
    expect({ charge: mesure.charge, refusLocaux: mesure.refusLocaux }, 'les images locales se chargent').toEqual({
        charge: { site: true, data: true, blob: true }, refusLocaux: 0,
    });

    // --- L'ASSERTION CENTRALE ---
    expect({ requete, refus: mesure.refusExterne }, 'une image d\'un autre site est refusée, sans requête').toEqual({
        requete: false, refus: ['img-src'],
    });
});
