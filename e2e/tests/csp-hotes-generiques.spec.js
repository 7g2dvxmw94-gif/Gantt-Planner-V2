import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Sécurité : la CSP de l'application n'autorise aucun hôte qui sert
 * n'importe quel paquet.
 *
 * LE DÉFAUT (mesuré le 26/12/2026). La CSP de index.html autorise les
 * scripts de https://cdn.jsdelivr.net (pour MSAL) et de https://esm.sh
 * (pour pptxgenjs). Ces deux hôtes servent TOUT paquet npm publié, par
 * n'importe qui, à la demande. Un balisage parvenu dans la page par un
 * échappement manqué peut donc encore exécuter du code : un <iframe
 * srcdoc> inséré par innerHTML hérite de la CSP de la page et de son
 * origine, et y charge sans refus un script de cdn.jsdelivr.net/npm/<un
 * paquet quelconque>. La CSP ne tient plus son rôle, la seconde défense
 * qui vaut le jour où un échappement manque.
 *
 * LA RÈGLE. Le site sert lui-même MSAL et pptxgenjs (js/vendor/, comme
 * supabase-js), et ces deux hôtes quittent script-src. cdn.sheetjs.com
 * reste : il ne sert que SheetJS.
 *
 * LA SONDE. <link rel="preload" as="script"> : le navigateur l'autorise ou
 * la refuse selon script-src, comme un script, mais elle n'exécute rien.
 * Aucune balise <script>, aucune charge : les requêtes des hôtes sondés
 * sont interceptées et reçoivent un 404 vide. Deux témoins par sonde :
 * la requête atteint-elle le réseau (route), le navigateur signale-t-il
 * un refus (securitypolicyviolation) ?
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

const PAQUET = 'sonde-csp-inexistante@0.0.1';
const SONDES = {
    jsdelivr: `https://cdn.jsdelivr.net/npm/${PAQUET}/index.js`,
    esm:      `https://esm.sh/${PAQUET}`,
    horsListe: 'https://example.org/sonde-csp.js',
    sheetjs:  'https://cdn.sheetjs.com/sonde-csp/inexistant.js',
};

test('la CSP de l\'application ne laisse charger aucun script d\'un hôte qui sert n\'importe quel paquet', async ({ page }) => {
    const vues = new Set();
    for (const url of Object.values(SONDES)) {
        await page.route(url, (route) => {
            vues.add(route.request().url());
            return route.fulfill({ status: 404, contentType: 'application/javascript', body: '' });
        });
    }

    await page.goto('index.html');
    await waitForAppReady(page);

    const signalees = await page.evaluate(async (sondes) => {
        const violations = [];
        document.addEventListener('securitypolicyviolation', (e) => violations.push(e.blockedURI));
        const origine = (u) => { try { return new URL(u).origin; } catch { return u; } };
        const sonder = (url) => new Promise((resolve) => {
            const lien = document.createElement('link');
            lien.rel = 'preload';
            lien.as = 'script';
            lien.href = url;
            const fin = () => {
                /* Le signalement d'un refus arrive en tâche, parfois après
                   l'événement error : l'attendre un peu, sans en faire une
                   condition. */
                const t0 = Date.now();
                const attendre = () => (violations.some(v => origine(v) === origine(url)) || Date.now() - t0 > 2000)
                    ? (lien.remove(), resolve()) : setTimeout(attendre, 50);
                attendre();
            };
            lien.onload = fin;
            lien.onerror = fin;
            document.head.appendChild(lien);
        });
        for (const url of Object.values(sondes)) await sonder(url);
        return {
            csp: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'),
            origines: violations.map(origine),
        };
    }, SONDES);

    const issue = (cle) => ({
        requete: vues.has(SONDES[cle]),
        refus: signalees.origines.includes(new URL(SONDES[cle]).origin),
    });

    /* DISCRIMINANT — LA PAGE SONDÉE EST L'APPLICATION, SOUS SA CSP. Ferme
       « la sonde tourne sur une page sans politique, où tout passe ». */
    expect(signalees.csp, 'index.html déclare sa CSP').toBe(true);

    /* DISCRIMINANT — LA SONDE VOIT UN REFUS. Un hôte absent de script-src :
       aucune requête, un refus signalé. Ferme « aucune requête parce que
       la sonde ne part jamais » : l'assertion centrale ne prouverait rien. */
    expect(issue('horsListe'), 'sonde vers un hôte hors de la CSP').toEqual({ requete: false, refus: true });

    /* DISCRIMINANT — LA SONDE VOIT UNE AUTORISATION. cdn.sheetjs.com, qui
       reste dans script-src : la requête part, aucun refus. Ferme « la
       sonde est refusée partout, l'assertion centrale passerait sans que
       la CSP ait changé ». */
    expect(issue('sheetjs'), 'sonde vers cdn.sheetjs.com, autorisé').toEqual({ requete: true, refus: false });

    // --- L'ASSERTION CENTRALE ---
    expect({ jsdelivr: issue('jsdelivr'), esm: issue('esm') }, 'un paquet quelconque de jsDelivr ou d\'esm.sh est refusé')
        .toEqual({ jsdelivr: { requete: false, refus: true }, esm: { requete: false, refus: true } });
});
