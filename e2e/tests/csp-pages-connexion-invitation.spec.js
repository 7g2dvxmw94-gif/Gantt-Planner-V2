import { test, expect } from '../fixtures.js';

/* Pages de connexion et d'invitation : une politique de sécurité (CSP)
 * y refuse tout script en ligne, comme dans l'application.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : index.html déclare une CSP (balise
 * meta) qui n'autorise que les scripts du site et de quelques CDN, jamais
 * un script en ligne. auth.html et invite.html n'en déclarent aucune.
 * Ce sont pourtant les deux pages qui affichent des données venues
 * d'ailleurs : le paramètre « redirect » et les messages d'erreur pour la
 * connexion, l'adresse, le projet et l'invitant pour l'invitation. Un
 * défaut d'échappement y devient un script exécuté. C'est arrivé : la page
 * d'invitation insérait l'adresse par innerHTML (#241).
 *
 * LA MESURE ne contient aucune charge active. La sonde est un script en
 * ligne réduit à un commentaire, inséré par le test lui-même dans la page :
 * sans politique, il « s'exécute » sans rien faire ; sous une politique,
 * il est refusé, et le navigateur émet une violation que la page relève.
 * La sonde ne passe par aucune donnée et n'écrit rien nulle part.
 *
 * LE MONTAGE : les deux pages s'ouvrent dans un contexte de navigateur
 * SANS session. Avec une session, auth.html redirige aussitôt vers
 * l'application. invite.html reçoit un jeton inconnu : elle interroge la
 * base, qui ne trouve rien, et affiche son état d'erreur. Rien n'est écrit.
 *
 * L'ÉTAT VIDE EST PASSÉ EXPLICITEMENT. Dans un test, browser.newContext()
 * reprend toute option du projet que l'appel ne fixe pas, storageState
 * compris (Playwright Test 1.62, runBeforeCreateBrowserContext) : le
 * contexte « neuf » portait la session du compte de test. auth.html
 * repartait vers l'application, et la sonde y aurait mesuré la CSP de
 * index.html (premier rouge, run 52165128449 : le discriminant 2 l'a
 * arrêté). Mesuré le 27/12/2026 : sans option, le contexte neuf a le
 * cookie du projet ; avec { cookies: [], origins: [] }, aucun.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : aucune violation pour la sonde, ni sur l'une ni sur l'autre
 * page. Les discriminants passent. */

const SONDE = '/* sonde CSP : un commentaire, aucune instruction */';
const SANS_SESSION = { cookies: [], origins: [] };

/* Ouvre `chemin`, attend que la page soit prête (`pret`), puis rend les
   violations nées au chargement et celles de la sonde (directives). */
async function mesurer(page, chemin, pret) {
    await page.addInitScript(() => {
        window.__violationsCsp = [];
        document.addEventListener('securitypolicyviolation', (e) => {
            window.__violationsCsp.push(`${e.violatedDirective} ${e.blockedURI}`);
        });
    });
    await page.goto(chemin);
    await pret(page);
    const chargement = await page.evaluate(() => [...window.__violationsCsp]);
    const sonde = await page.evaluate(async (texte) => {
        window.__violationsCsp = [];
        const s = document.createElement('script');
        s.textContent = texte;
        document.head.append(s);
        await new Promise((r) => setTimeout(r, 300));
        return window.__violationsCsp.map((v) => v.split(' ')[0]);
    }, SONDE);
    return { chargement, sonde };
}

test('les pages de connexion et d\'invitation refusent tout script en ligne', async ({ page, browser, baseURL }) => {
    /* DISCRIMINANT 1 — LA MESURE VOIT UNE POLITIQUE QUAND IL Y EN A UNE :
       dans l'application (index.html, sa CSP), la sonde est refusée. Ferme
       « la sonde n'est refusée nulle part, et son absence de refus sur les
       deux pages ne prouverait rien ». Passe avant comme après. */
    const application = await mesurer(page, 'index.html', (p) => expect(p.locator('#tabDashboard')).toBeVisible({ timeout: 20_000 }));
    expect(application.sonde, 'la sonde est refusée dans l\'application').toEqual(['script-src-elem']);

    const contexte = await browser.newContext({ baseURL, storageState: SANS_SESSION });
    try {
        /* DISCRIMINANT 2 — LES DEUX PAGES FONCTIONNENT, et sans violation au
           chargement. auth.html affiche le formulaire d'inscription demandé
           par ?view=register (c'est son script qui le fait). invite.html,
           avec un jeton inconnu, interroge la base et affiche son état
           d'erreur. Ferme « la politique casse la page » (script, styles,
           polices ou appels à la base refusés), et « le contexte porte une
           session » : auth.html serait repartie vers index.html, et la sonde
           y mesurerait sa CSP. Passe avant comme après. */
        const connexion = await mesurer(await contexte.newPage(), 'auth.html?view=register',
            (p) => expect(p.locator('#viewRegister'), 'formulaire d\'inscription').toBeVisible({ timeout: 15_000 }));
        const invitation = await mesurer(await contexte.newPage(), `invite.html?token=e2e-csp-${Date.now()}`,
            (p) => expect(p.locator('#errorState'), 'état d\'erreur de l\'invitation').toBeVisible({ timeout: 15_000 }));
        expect({ connexion: connexion.chargement, invitation: invitation.chargement },
            'aucune violation au chargement').toEqual({ connexion: [], invitation: [] });

        // --- L'ASSERTION CENTRALE ---
        expect({ connexion: connexion.sonde, invitation: invitation.sonde },
            'la sonde en ligne est refusée sur les deux pages').toEqual({
            connexion: ['script-src-elem'], invitation: ['script-src-elem'],
        });
    } finally {
        await contexte.close();
    }
});
