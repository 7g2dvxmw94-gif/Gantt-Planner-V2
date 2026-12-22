import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* L'avatar de la barre latérale montre l'utilisateur, pas « JD ».
 *
 * LE DÉFAUT : un mécanisme construit puis laissé débranché. index.html
 * écrit « JD » en dur dans l'avatar (#settingsBtn). Au démarrage,
 * settings-panel.js (applyStoredCustomizations) doit le remplacer par la
 * photo de profil, les initiales personnalisées ou celles du nom saisi
 * dans Réglages > Profil. Mais _applyUserInitials() et
 * _applyAvatarPhoto() cherchent l'avatar dans « .header-actions », un
 * conteneur que la refonte de la barre latérale (#210) a supprimé : elles
 * rendent la main sans rien faire, et chaque utilisateur voit « JD ».
 *
 * LA RÈGLE, celle du code : la photo si elle existe ; sinon les initiales
 * personnalisées ; sinon les initiales du nom ; sinon « ? ».
 *
 * Le test calcule l'attendu dans la page, depuis la personnalisation du
 * compte, et ne rend que des étiquettes : ni le nom ni les initiales du
 * compte ne sortent de la page, le dépôt étant public.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « l'avatar reflète le profil ». Les discriminants passent. */

test('l\'avatar de la barre latérale reflète le profil de l\'utilisateur', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const c = store.getSettings().customization || {};
        const avatar = document.getElementById('settingsBtn');
        const initialesDe = (nom) => nom.trim().split(/\s+/).map(w => w[0]).join('').substring(0, 2).toUpperCase();

        let attendu;
        if (c.avatarPhoto) attendu = 'photo';
        else if (c.initials) attendu = c.initials;
        else if ((c.userName || '').trim()) attendu = initialesDe(c.userName);
        else attendu = '?';

        const texte = (avatar?.textContent || '').trim();
        const obtenu = avatar?.style.backgroundImage ? 'photo' : texte;
        return {
            present: !!avatar && avatar.offsetParent !== null,
            attenduEstLeTexteFixe: attendu === 'JD',
            regle: c.avatarPhoto ? 'photo' : c.initials ? 'initiales personnalisées' : (c.userName || '').trim() ? 'initiales du nom' : 'point d\'interrogation',
            conforme: obtenu === attendu,
            obtenuEstLeTexteFixe: obtenu === 'JD',
        };
    });

    /* DISCRIMINANT 1 — L'AVATAR EST AFFICHÉ. Ferme « il ne reflète rien
       parce qu'il n'est pas rendu ». Passe avant comme après. */
    expect(r.present, 'avatar affiché').toBe(true);

    /* DISCRIMINANT 2 — L'ATTENDU N'EST PAS LE TEXTE ÉCRIT EN DUR. Ferme
       « le compte de test a pour initiales JD : l'égalité ne prouverait
       rien ». Passe avant comme après. */
    expect(r.attenduEstLeTexteFixe, 'attendu différent de « JD »').toBe(false);

    // --- L'ASSERTION CENTRALE ---
    expect({ conforme: r.conforme, texteFixe: r.obtenuEstLeTexteFixe },
        `l'avatar reflète le profil (règle appliquée : ${r.regle})`)
        .toEqual({ conforme: true, texteFixe: false });
});
