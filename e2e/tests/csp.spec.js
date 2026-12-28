import { test, expect } from '../fixtures.js';
import { createProject, waitForAppReady } from '../helpers.js';

/* Sécurité : une politique de sécurité du contenu (CSP) interdit tout
 * script en ligne dans l'application.
 *
 * LE DÉFAUT. index.html ne déclare aucune CSP. Un script parvenu dans la
 * page — un nom de tâche, une notification, un fichier importé, mal
 * échappé une seule fois — s'exécuterait avec la session de
 * l'utilisateur. Les échappements, corrigés un à un au fil des PR, sont
 * la première défense ; la CSP est la seconde, celle qui tient le jour où
 * un échappement manque.
 *
 * LA RÈGLE. Une balise <meta http-equiv="Content-Security-Policy"> —
 * GitHub Pages ne permet pas d'en-tête HTTP —, avant tout script :
 * scripts de l'application et des hôtes de bibliothèques mesurés
 * (SheetJS, Google, Microsoft ; jsDelivr et esm.sh en sont sortis le
 * 26/12/2026, csp-hotes-generiques.spec.js), aucun script en ligne,
 * aucun gestionnaire en ligne (les trois que app.js générait sont
 * remplacés).
 *
 * Le test n'injecte AUCUNE charge active : un script en ligne qui pose un
 * drapeau (window.__cspSonde), un gestionnaire onclick qui en pose un
 * autre.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « aucun script en ligne n'est exécuté ». Les discriminants
 * passent. */

test('la CSP de l\'application refuse les scripts en ligne, et l\'application fonctionne sous elle', async ({ page }) => {
    /* DISCRIMINANT 1 — L'APPLICATION DÉMARRE (supabase-js servi par le
       site, polices, session) et crée un projet. Ferme « la CSP casse le
       démarrage » : toute la suite échouerait, mais ce test le dit le
       premier. */
    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, `E2E Csp ${Date.now()}`);

    /* DISCRIMINANT 2 — L'EXPORT PPT FONCTIONNE : il charge pptxgenjs à la
       demande, depuis js/vendor/ (esm.sh jusqu'au 26/12/2026), chemin
       qu'aucun autre test n'emprunte. Ferme « la CSP bloque la
       bibliothèque de l'export PPT ». */
    const telechargement = page.waitForEvent('download', { timeout: 30_000 });
    await page.evaluate(() => window.app._showPDFExportDialog('ppt'));
    await page.locator('.pdf-export-confirm').click();
    const fichier = await telechargement;
    expect(fichier.suggestedFilename(), 'un fichier .pptx est téléchargé').toMatch(/\.pptx$/);

    /* DISCRIMINANT 3 — LE BOUTON DE LA BANNIÈRE D'ESSAI OUVRE LA FENÊTRE
       PRO. Il portait un onclick en ligne, qu'une CSP bloquerait : ferme
       « un gestionnaire en ligne a été oublié ». La bannière est forcée
       (essai simulé dans le store de CETTE page), puis tout est retiré :
       une fenêtre laissée ouverte intercepterait le nettoyage. */
    await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        store.isTrialing = () => true;
        store.getTrialDaysLeft = () => 5;
        window.app._renderTrialBanner();
    });
    await page.locator('#trialBanner button').click();
    await expect(page.locator('#upgradeModalOverlay'), 'la fenêtre Pro s\'ouvre').toBeVisible();
    await page.evaluate(() => {
        document.getElementById('upgradeModalOverlay')?.remove();
        document.getElementById('trialBanner')?.remove();
        const entete = document.querySelector('.header');
        if (entete) entete.style.top = '';
    });

    // --- L'ASSERTION CENTRALE ---
    const sonde = await page.evaluate(() => new Promise((resolve) => {
        const violations = [];
        const noter = (e) => violations.push(e.violatedDirective);
        document.addEventListener('securitypolicyviolation', noter);
        delete window.__cspSonde;
        delete window.__cspSondeClic;
        const script = document.createElement('script');
        script.textContent = 'window.__cspSonde = 1;';
        document.body.appendChild(script);
        const bouton = document.createElement('button');
        bouton.setAttribute('onclick', 'window.__cspSondeClic = 1;');
        document.body.appendChild(bouton);
        bouton.click();
        script.remove();
        bouton.remove();
        /* Les violations sont signalées de façon asynchrone. */
        setTimeout(() => {
            document.removeEventListener('securitypolicyviolation', noter);
            resolve({ script: window.__cspSonde ?? null, clic: window.__cspSondeClic ?? null, violations });
        }, 300);
    }));
    expect({ script: sonde.script, clic: sonde.clic }, 'aucun script en ligne n\'est exécuté').toEqual({ script: null, clic: null });
    expect(sonde.violations.length, 'et le navigateur signale les deux refus').toBeGreaterThanOrEqual(2);
});
