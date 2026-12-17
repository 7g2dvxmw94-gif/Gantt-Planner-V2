import { test, expect } from '../fixtures.js';

/* Fiabilité, décision du 16/12/2026 : l'application démarre même si
 * cdn.jsdelivr.net ne répond pas.
 *
 * LE DÉFAUT. js/supabase-client.js importe la bibliothèque Supabase depuis
 * cdn.jsdelivr.net, au démarrage, et toutes les pages en dépendent
 * (index.html, auth.html, invite.html). Si ce site est lent, bloqué par un
 * réseau d'entreprise ou en panne, l'application ne démarre pas : pas de
 * connexion, pas de projets.
 *
 * LA RÈGLE : la bibliothèque Supabase est servie par le site lui-même.
 * MSAL (OneDrive), pptxgenjs (export PowerPoint) et SheetJS (Excel)
 * restent chargés depuis leur CDN, et seulement quand on s'en sert.
 *
 * Le test bloque toute requête vers cdn.jsdelivr.net, puis ouvre
 * l'application.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : l'application n'est pas prête, et la bibliothèque Supabase a
 * été demandée à jsDelivr. Le discriminant passe. */

const DELAI = 30_000;

test('l\'application démarre sans cdn.jsdelivr.net', async ({ page }) => {
    const demandees = [];
    await page.route('https://cdn.jsdelivr.net/**', (route) => {
        demandees.push(new URL(route.request().url()).pathname);
        return route.abort();
    });

    /* DISCRIMINANT — LE BLOCAGE PREND. Une requête de la page vers
       jsDelivr échoue. Ferme « jsDelivr n'est pas vraiment bloqué, et
       l'application démarre grâce à lui ». */
    await page.goto('about:blank');
    const essai = await page.evaluate(() => fetch('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/package.json')
        .then(() => 'passée', () => 'bloquée'));
    expect(essai, 'requête vers jsDelivr').toBe('bloquée');
    demandees.length = 0;

    await page.goto('index.html');
    const prete = await page.locator('body[data-app-ready="true"]').waitFor({ timeout: DELAI })
        .then(() => true, () => false);
    const supabaseDemandee = demandees.filter(p => p.includes('@supabase/supabase-js'));

    // --- L'ASSERTION CENTRALE ---
    expect({ prete, supabaseDemandee }, 'démarrage sans jsDelivr').toEqual({ prete: true, supabaseDemandee: [] });
});
