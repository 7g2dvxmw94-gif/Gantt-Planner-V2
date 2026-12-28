import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test, expect } from '../fixtures.js';

/* Sécurité, S4 : tout code tiers chargé par le navigateur l'est à une
 * version EXACTE.
 *
 * LE DÉFAUT (mesuré le 08/12/2026) : deux bibliothèques étaient chargées
 * sans version exacte —
 *   - supabase-js, par « @supabase/supabase-js@2 » : jsDelivr sert la
 *     dernière 2.x publiée (ce jour : 2.120.0, du 30/11/2026). C'est elle
 *     qui tient les jetons de session : toute nouvelle publication, y
 *     compris compromise, arrivait chez chaque utilisateur au chargement
 *     suivant, sans revue ni passage par la CI ;
 *   - pptxgenjs, par « esm.sh/pptxgenjs », sans aucune version (ce
 *     jour : 4.0.1).
 * SheetJS (0.20.3) et MSAL (2.38.3) étaient déjà épinglés.
 *
 * DEPUIS LE 17/12/2026, supabase-js n'est plus chargé d'un CDN : le site
 * le sert lui-même (js/vendor/, demarrage-sans-jsdelivr.spec.js). Sa
 * version est celle du fichier, que l'import nomme ; le test le vérifie
 * à part, l'URL d'un CDN n'existant plus.
 *
 * DEPUIS LE 26/12/2026, MSAL et pptxgenjs aussi : jsDelivr et esm.sh
 * servent n'importe quel paquet, et la CSP ne les autorise plus
 * (csp-hotes-generiques.spec.js). Leur version est dans le nom du fichier
 * que leur chargeur nomme ; vérifiée à part, comme supabase-js.
 *
 * LA RÈGLE : chaque URL de code tiers servie au navigateur nomme une
 * version x.y.z. Le chargeur de Google (apis.google.com/js/api.js) n'est
 * pas un paquet versionné : il n'entre pas dans les hôtes scrutés.
 *
 * Le harnais lit le TEXTE RÉEL des fichiers servis — js/*.js et les pages
 * de l'application — jamais une copie.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « aucune URL de code tiers sans version exacte ». Les
 * discriminants passent. */

const racine = new URL('../../', import.meta.url);
const FICHIERS = [
    ...readdirSync(new URL('js/', racine)).filter(f => f.endsWith('.js')).map(f => `js/${f}`),
    'index.html', 'auth.html', 'invite.html', 'landing.html',
];

/* Hôtes qui servent des paquets publiés, donc versionnables. */
const URL_TIERCE = /https:\/\/(?:cdn\.jsdelivr\.net\/npm|esm\.sh|unpkg\.com|cdn\.sheetjs\.com|cdnjs\.cloudflare\.com\/ajax\/libs|alcdn\.msauth\.net)\/[^'"`\s)]+/g;

/* Une version exacte : x.y.z après « @ », « - » ou « / », suivie d'un
   séparateur ou de la fin. « @2 » ou rien du tout ne le sont pas. */
const VERSION_EXACTE = /[@/-]\d+\.\d+\.\d+(?=[/?+]|$)/;

/* L'import de supabase-js servi par le site : la version est dans le nom
   du fichier. */
const IMPORT_SUPABASE = /from '\.\/vendor\/supabase-js-(\d+\.\d+\.\d+)\.js'/;

const urls = FICHIERS.flatMap(f => {
    const texte = readFileSync(new URL(f, racine), 'utf8');
    return [...texte.matchAll(URL_TIERCE)].map(m => m[0]);
});

test('tout code tiers chargé par le navigateur l\'est à une version exacte', () => {
    /* DISCRIMINANT — LE HARNAIS VOIT LES URL. Ferme « rien n'est trouvé,
       donc rien n'est non épinglé » : il doit trouver le chargement de
       SheetJS, le seul code tiers encore servi par un CDN de paquets
       (MSAL l'était aussi jusqu'au 26/12/2026). */
    const sheetjs = urls.find(u => u.startsWith('https://cdn.sheetjs.com/'));
    expect(sheetjs, 'chargement de SheetJS trouvé').toBeTruthy();

    /* DISCRIMINANT — LA RÈGLE RECONNAÎT UNE VERSION EXACTE. Ferme « la
       règle refuse tout » : SheetJS, épinglé de longue date, la satisfait
       avant comme après. */
    expect(VERSION_EXACTE.test(sheetjs), 'SheetJS reconnu comme épinglé').toBe(true);

    // --- L'ASSERTION CENTRALE ---
    const sansVersion = [...new Set(urls.filter(u => !VERSION_EXACTE.test(u)))].sort();
    expect(sansVersion, 'aucune URL de code tiers sans version exacte').toEqual([]);

    /* supabase-js, servi par le site : l'import nomme le fichier, version
       exacte comprise, et ce fichier existe. */
    const client = readFileSync(new URL('js/supabase-client.js', racine), 'utf8');
    const version = client.match(IMPORT_SUPABASE)?.[1];
    expect(version, 'supabase-js importé depuis js/vendor/, à une version exacte').toBeTruthy();
    expect(existsSync(new URL(`js/vendor/supabase-js-${version}.js`, racine)), 'fichier de supabase-js présent').toBe(true);

    /* MSAL et pptxgenjs, servis par le site : chaque chargeur nomme son
       fichier, version exacte comprise, et ce fichier existe. */
    for (const [chargeur, motif] of [
        ['js/onedrive-backup.js', /'\.\/vendor\/(msal-browser-\d+\.\d+\.\d+\.min\.js)'/],
        ['js/app.js', /'\.\/vendor\/(pptxgenjs-\d+\.\d+\.\d+\.bundle\.js)'/],
    ]) {
        const nom = readFileSync(new URL(chargeur, racine), 'utf8').match(motif)?.[1];
        expect(nom, `${chargeur} charge sa bibliothèque depuis js/vendor/, à une version exacte`).toBeTruthy();
        expect(existsSync(new URL(`js/vendor/${nom}`, racine)), `fichier ${nom} présent`).toBe(true);
    }
});
