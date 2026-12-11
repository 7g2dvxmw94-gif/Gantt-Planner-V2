import { test, expect } from '../fixtures.js';

/* Page de connexion : le design n°2 (« Light Modern ») choisi par
 * l'utilisateur le 11/12/2026, adapté à Gantly.
 *
 * LES BESOINS, chacun mesurable :
 *   1. la page suit le thème du SYSTÈME (choix de l'utilisateur) : sombre
 *      quand le système est sombre, claire sinon ;
 *   2. un œil affiche et masque le mot de passe, avec un état annoncé aux
 *      lecteurs d'écran (aria-pressed) ;
 *   3. les textes atteignent le contraste AA (4,5:1). MESURÉ sur la page
 *      actuelle : le bouton (blanc sur #6366F1) et les liens (#6366F1 sur
 *      blanc) sont à 4,47:1, sous le seuil.
 *
 * SESSION VIERGE : avec la session de la suite, auth.html renverrait
 * aussitôt vers l'outil (voir auth.spec.js).
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 3 failed, chacun sur son
 * assertion centrale. Les discriminants passent. */

test.use({ storageState: { cookies: [], origins: [] } });

/** Luminance relative et contraste WCAG, calculés DANS la page sur les
 *  couleurs calculées. Le fond effectif d'un élément est le premier
 *  background-color non transparent en remontant ses ancêtres. */
const mesurer = (page) => page.evaluate(() => {
    const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => {
        const l = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * l(r) + 0.7152 * l(g) + 0.0722 * l(b);
    };
    const fond = (el) => {
        for (let n = el; n; n = n.parentElement) {
            const c = rgb(getComputedStyle(n).backgroundColor);
            if (c.length >= 3 && (c.length < 4 || c[3] > 0)) return c;
        }
        return [255, 255, 255];
    };
    const contraste = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const a = lum(rgb(getComputedStyle(el).color)), b = lum(fond(el));
        return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    };
    const carte = document.querySelector('.card');
    return {
        sombreDemande: matchMedia('(prefers-color-scheme: dark)').matches,
        luminanceCarte: carte ? Math.round(lum(fond(carte)) * 100) / 100 : null,
        contrastes: {
            titre: contraste('#viewLogin h1'),
            libelle: contraste('label[for="loginEmail"]'),
            oublie: contraste('#btnForgot'),
            creerCompte: contraste('#goRegister'),
            bouton: contraste('#btnLogin .btn-label'),
        },
    };
});

async function ouvrir(page, schema) {
    await page.emulateMedia({ colorScheme: schema });
    await page.goto('auth.html');
    await expect(page.locator('#loginEmail'), 'le formulaire de connexion s\'affiche').toBeVisible();
}

test('la page de connexion suit le thème du système', async ({ page }) => {
    await ouvrir(page, 'dark');
    const sombre = await mesurer(page);
    /* DISCRIMINANT — L'ÉMULATION A PRIS : le navigateur annonce bien un
       système sombre. Ferme « la page ne pouvait pas le savoir ». */
    expect(sombre.sombreDemande, 'système sombre annoncé à la page').toBe(true);

    await ouvrir(page, 'light');
    const clair = await mesurer(page);
    /* DISCRIMINANT — EN CLAIR, LA CARTE EST CLAIRE, avant comme après. */
    expect(clair.sombreDemande, 'système clair annoncé à la page').toBe(false);
    expect(clair.luminanceCarte, 'carte claire en thème clair').toBeGreaterThan(0.8);

    // --- L'ASSERTION CENTRALE ---
    expect(sombre.luminanceCarte, 'carte sombre quand le système est sombre').toBeLessThan(0.2);
});

test('l\'œil affiche puis masque le mot de passe', async ({ page }) => {
    await ouvrir(page, 'light');
    const champ = page.locator('#loginPassword');
    /* DISCRIMINANT — LE CHAMP EST MASQUÉ ET ACCEPTE LA SAISIE. */
    await champ.fill('essai-oeil');
    await expect(champ, 'mot de passe masqué au départ').toHaveAttribute('type', 'password');

    // --- L'ASSERTION CENTRALE ---
    const oeil = page.locator('button[aria-controls="loginPassword"]');
    await expect(oeil, 'un bouton œil pour le mot de passe').toHaveCount(1);
    await expect(oeil, 'l\'œil a un nom accessible').toHaveAttribute('aria-label', 'Afficher le mot de passe');
    await oeil.click();
    await expect(champ, 'mot de passe affiché').toHaveAttribute('type', 'text');
    await expect(oeil, 'état annoncé : affiché').toHaveAttribute('aria-pressed', 'true');
    await expect(champ, 'la saisie est conservée').toHaveValue('essai-oeil');
    await oeil.click();
    await expect(champ, 'mot de passe masqué à nouveau').toHaveAttribute('type', 'password');
    await expect(oeil, 'état annoncé : masqué').toHaveAttribute('aria-pressed', 'false');
});

test('les textes de la page de connexion atteignent le contraste AA, en clair comme en sombre', async ({ page }) => {
    const mesures = {};
    for (const schema of ['light', 'dark']) {
        await ouvrir(page, schema);
        mesures[schema] = (await mesurer(page)).contrastes;
    }
    /* DISCRIMINANT — CHAQUE TEXTE EST TROUVÉ ET MESURÉ. Ferme « un
       sélecteur ne résout pas, la mesure vaut null et rien n'est jugé ». */
    for (const schema of ['light', 'dark']) {
        expect(Object.values(mesures[schema]).every(v => typeof v === 'number' && v >= 1),
            `${schema} : tous les textes mesurés`).toBe(true);
    }

    // --- L'ASSERTION CENTRALE ---
    const sousLeSeuil = Object.entries(mesures).flatMap(([schema, m]) =>
        Object.entries(m).filter(([, v]) => v < 4.5).map(([cle, v]) => `${schema} ${cle} ${v}`));
    expect(sousLeSeuil, 'aucun texte sous 4,5:1').toEqual([]);
});
