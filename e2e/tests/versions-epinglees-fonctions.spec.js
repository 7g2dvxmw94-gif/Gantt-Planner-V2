import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { test, expect } from '../fixtures.js';

/* Sécurité, suite de S4 : le code des Edge Functions charge ses
 * bibliothèques à une version EXACTE.
 *
 * LE DÉFAUT (mesuré le 09/12/2026) : les trois fonctions du dépôt
 * (create-checkout-session, create-portal-session, stripe-webhook)
 * importent « esm.sh/stripe@14 » et « esm.sh/@supabase/supabase-js@2 » :
 * la version réelle se fige au déploiement, à ce que esm.sh sert ce
 * jour-là (le 09/12 : stripe 14.25.0, supabase-js 2.120.0). Deux
 * déploiements du même code peuvent donc embarquer des bibliothèques
 * différentes — dont celle qui manipule la clé service et la clé Stripe.
 * Ces fonctions ne sont pas déployées (404 le 09/12) : le défaut est
 * dans le code qui le serait.
 *
 * LA RÈGLE, celle de S4 (#194) : chaque URL de bibliothèque nomme une
 * version x.y.z.
 *
 * Le harnais lit le TEXTE RÉEL des fichiers de supabase/functions.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « aucune bibliothèque d'Edge Function sans version exacte »
 * (six URL : deux par fonction). Les discriminants passent. */

const racine = new URL('../../', import.meta.url);
const dossier = new URL('supabase/functions/', racine);
const FICHIERS = readdirSync(dossier, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(new URL(`${d.name}/index.ts`, dossier)))
    .map(d => `${d.name}/index.ts`)
    .sort();

/* Hôtes de paquets publiés, importés par les fonctions (Deno). */
const URL_TIERCE = /https:\/\/(?:esm\.sh|cdn\.jsdelivr\.net\/npm|unpkg\.com|deno\.land\/x)\/[^'"`\s)]+/g;

/* Une version exacte : x.y.z après « @ », suivie d'un séparateur ou de la
   fin. « @14 » ou « @2 » ne le sont pas. */
const VERSION_EXACTE = /@\d+\.\d+\.\d+(?=[/?]|$)/;

const urls = FICHIERS.flatMap(f => {
    const texte = readFileSync(new URL(f, dossier), 'utf8');
    return [...texte.matchAll(URL_TIERCE)].map(m => `${f.split('/')[0]} ${m[0]}`);
});

test('les Edge Functions chargent leurs bibliothèques à une version exacte', () => {
    /* DISCRIMINANT — LE HARNAIS VOIT LES FONCTIONS ET LEURS IMPORTS. Ferme
       « rien n'est trouvé, donc rien n'est non épinglé ». */
    expect(FICHIERS, 'les trois fonctions du dépôt').toEqual(expect.arrayContaining([
        'create-checkout-session/index.ts', 'create-portal-session/index.ts', 'stripe-webhook/index.ts',
    ]));
    expect(urls.filter(u => u.includes('/@supabase/supabase-js@')).length, 'supabase-js importé par chacune').toBeGreaterThanOrEqual(3);
    expect(urls.filter(u => u.includes('/stripe@')).length, 'stripe importé par chacune').toBeGreaterThanOrEqual(3);

    /* DISCRIMINANT — LA RÈGLE RECONNAÎT UNE VERSION EXACTE, et refuse une
       version majeure seule. Ferme « la règle refuse tout » comme « elle
       accepte tout ». */
    expect(VERSION_EXACTE.test('https://esm.sh/stripe@14.25.0?target=deno'), 'x.y.z reconnu').toBe(true);
    expect(VERSION_EXACTE.test('https://esm.sh/stripe@14?target=deno'), 'majeure seule refusée').toBe(false);

    // --- L'ASSERTION CENTRALE ---
    const sansVersion = urls.filter(u => !VERSION_EXACTE.test(u.split(' ')[1])).sort();
    expect(sansVersion, 'aucune bibliothèque d\'Edge Function sans version exacte').toEqual([]);
});
