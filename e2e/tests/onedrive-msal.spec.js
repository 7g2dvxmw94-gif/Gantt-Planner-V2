import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Sauvegarde OneDrive : la bibliothèque d'authentification Microsoft
 * (MSAL) se charge.
 *
 * LE DÉFAUT (mesuré le 09/12/2026) : onedrive-backup.js charge MSAL
 * depuis https://alcdn.msauth.net/browser/2.38.3/js/msal-browser.min.js.
 * Cette adresse répond 404 (« WebContentNotFound ») : Microsoft a retiré
 * ce CDN. Toute connexion à OneDrive échoue donc sur « Impossible de
 * charger Microsoft Authentication Library », avant même la fenêtre de
 * connexion. Le même fichier — même version, 376 006 octets — est servi
 * par jsDelivr depuis le paquet npm officiel @azure/msal-browser.
 *
 * LA RÈGLE : charger MSAL 2.38.3 depuis jsDelivr, hôte déjà utilisé pour
 * supabase-js. Même version : aucun changement d'API.
 *
 * DEPUIS LE 26/12/2026, le site sert lui-même ce fichier
 * (js/vendor/msal-browser-2.38.3.min.js, identique) : jsDelivr, qui sert
 * n'importe quel paquet, a quitté la CSP (csp-hotes-generiques.spec.js).
 *
 * Le test appelle le chargeur réel (_loadMsalScript) ; il ne se connecte
 * à rien chez Microsoft.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « MSAL est chargée ». Les discriminants passent. */

test('la sauvegarde OneDrive charge sa bibliothèque d\'authentification', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async () => {
        const avant = typeof window.msal;
        const { oneDriveBackup } = await import(new URL('js/onedrive-backup.js', document.baseURI).href);
        try {
            await oneDriveBackup._loadMsalScript();
            return { avant, module: typeof oneDriveBackup._loadMsalScript, erreur: null, msal: typeof window.msal?.PublicClientApplication };
        } catch (e) {
            return { avant, module: typeof oneDriveBackup._loadMsalScript, erreur: e.message, msal: typeof window.msal?.PublicClientApplication };
        }
    });

    /* DISCRIMINANT — LE MODULE SE CHARGE, ET MSAL N'ÉTAIT PAS DÉJÀ LÀ.
       Ferme « le chargeur n'est pas atteint » et « window.msal venait
       d'ailleurs » : le test mesure bien CE chargement. */
    expect(r.module, 'le chargeur de onedrive-backup.js').toBe('function');
    expect(r.avant, 'MSAL absente avant le chargement').toBe('undefined');

    // --- L'ASSERTION CENTRALE ---
    expect({ erreur: r.erreur, msal: r.msal }, 'MSAL est chargée').toEqual({ erreur: null, msal: 'function' });
});
