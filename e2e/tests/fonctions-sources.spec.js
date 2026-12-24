import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { test, expect } from '../fixtures.js';

/* Chaque Edge Function que l'application appelle a sa source dans le dépôt.
 *
 * LE DÉFAUT (relevé le 23/12/2026) : collaboration.js appelle
 * « send-invitation », la fonction qui envoie l'e-mail d'invitation via
 * Resend. Elle est déployée sur le projet Supabase (version 2), mais sa
 * source n'a jamais été versionnée : supabase/functions ne contient que
 * les trois fonctions Stripe. Le code qui écrit à des tiers, avec le nom
 * du projet et celui de l'invitant, échappe donc à la relecture, et un
 * redéploiement n'a pas de source de vérité.
 *
 * LA MESURE : le harnais lit le TEXTE RÉEL des modules de js/ (hors
 * js/vendor) et relève les fonctions appelées, sous leurs deux formes :
 * supabase.functions.invoke('…') et l'URL /functions/v1/…. Il cherche
 * ensuite supabase/functions/<nom>/index.ts.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale, avec send-invitation sans source. Les discriminants passent. */

const racine = new URL('../../', import.meta.url);
const dossierJs = new URL('js/', racine);
const dossierFonctions = new URL('supabase/functions/', racine);

const MODULES = readdirSync(dossierJs, { withFileTypes: true })
    .filter(d => d.isFile() && d.name.endsWith('.js'))
    .map(d => d.name);

const APPELS = [
    /functions\.invoke\(\s*['"`]([\w-]+)['"`]/g,
    /\/functions\/v1\/([\w-]+)/g,
];
const appelees = [...new Set(MODULES.flatMap(m => {
    const texte = readFileSync(new URL(m, dossierJs), 'utf8');
    return APPELS.flatMap(re => [...texte.matchAll(re)].map(x => x[1]));
}))].sort();

const aSaSource = (nom) => existsSync(new URL(`${nom}/index.ts`, dossierFonctions));

test('chaque Edge Function appelée par l\'application a sa source dans le dépôt', () => {
    /* DISCRIMINANT — LE HARNAIS VOIT LES APPELS, sous les deux formes :
       send-invitation par functions.invoke, les deux fonctions Stripe par
       l'URL /functions/v1/. Ferme « rien n'est relevé, donc rien ne
       manque ». */
    expect(appelees, 'appels relevés dans js/').toEqual(expect.arrayContaining([
        'send-invitation', 'create-checkout-session', 'create-portal-session',
    ]));

    /* DISCRIMINANT — LA RECHERCHE DE SOURCE DISTINGUE. Elle trouve une
       fonction du dépôt et ne trouve pas un nom inventé. Ferme « tout est
       trouvé » comme « rien ne l'est ». */
    expect({ stripe: aSaSource('create-checkout-session'), inventee: aSaSource('fonction-inexistante') },
        'la recherche de source distingue').toEqual({ stripe: true, inventee: false });

    // --- L'ASSERTION CENTRALE ---
    expect(appelees.filter(nom => !aSaSource(nom)), 'Edge Functions appelées sans source au dépôt')
        .toEqual([]);
});
