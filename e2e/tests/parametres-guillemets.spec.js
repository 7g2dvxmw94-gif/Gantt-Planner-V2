import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { snapshotCustomization } from '../cleanup.js';

/* Un guillemet dans son nom ou dans celui de son entreprise ne coupe pas le
 * champ des Paramètres.
 *
 * LE DÉFAUT (relevé le 26/12/2026 en relisant les interpolations HTML) :
 * l'onglet Profil des Paramètres écrit le nom et l'entreprise, tels
 * qu'enregistrés dans les réglages du compte, dans l'attribut value de leur
 * champ, sans les échapper (settings-panel.js : value="${userName}",
 * value="${brandName}"). Le premier guillemet droit ferme l'attribut :
 * « SARL "Les Bâtisseurs" » s'affiche « SARL ». Le champ ne montre plus le
 * nom enregistré, et la moindre frappe dans ce champ enregistre le nom
 * tronqué à sa place (la sauvegarde suit l'événement « input »).
 *
 * Ces valeurs ne viennent que du compte lui-même et ne s'affichent que chez
 * lui : le défaut est une perte de données, pas une fuite vers un autre
 * membre.
 *
 * LA RÈGLE : les champs Nom, Initiales et Entreprise montrent la valeur
 * enregistrée, entière.
 *
 * Aucune charge active : les noms ne contiennent que des guillemets.
 *
 * LE COMPTE DE TEST EST PARTAGÉ : sa personnalisation est capturée avant
 * d'être modifiée, et le filet de nettoyage (cleanup.js) la restaure quoi
 * qu'il arrive au test.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : les deux champs s'arrêtent au premier guillemet. Les
 * discriminants passent. */

const NOM = 'Jean "JJ" Martin';
const ENTREPRISE = 'SARL "Les Bâtisseurs"';
const INITIALES = 'EG';

test('un guillemet dans le nom ou l\'entreprise ne coupe pas le champ des Paramètres', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);
    await snapshotCustomization(page);

    const relue = await page.evaluate(async (valeurs) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const actuelle = store.getSettings().customization || {};
        await store.updateSettings({ customization: {
            ...actuelle, userName: valeurs.nom, brandName: valeurs.entreprise, initials: valeurs.initiales,
        } });
        const c = store.getSettings().customization || {};
        return { nom: c.userName, entreprise: c.brandName, initiales: c.initials };
    }, { nom: NOM, entreprise: ENTREPRISE, initiales: INITIALES });

    /* DISCRIMINANT — LES RÉGLAGES TIENNENT LES NOMS ENTIERS. Ferme le
       mensonge d'un nom déjà tronqué avant tout affichage : à l'écriture,
       par la fusion des réglages ou par un refus de la base. */
    expect(relue, 'les réglages tiennent les valeurs entières').toEqual({
        nom: NOM, entreprise: ENTREPRISE, initiales: INITIALES,
    });

    await page.locator('#settingsBtn').click();
    const champ = (id) => page.locator(`#${id}`);
    await expect(champ('settingsUserName'), 'onglet Profil affiché').toBeVisible();

    /* DISCRIMINANT — LE PANNEAU MONTRE LES RÉGLAGES QUI VIENNENT D'ÊTRE
       ÉCRITS. Les initiales, sans guillemet, sont écrites dans le même
       panneau et de la même façon (value="…") : les y voir ferme le
       mensonge d'un panneau qui afficherait des réglages plus anciens, ou
       d'un test qui lirait un autre champ. */
    await expect(champ('settingsInitials'), 'les initiales, sans guillemet, s\'affichent').toHaveValue(INITIALES);

    // --- L'ASSERTION CENTRALE ---
    expect({
        nom: await champ('settingsUserName').inputValue(),
        entreprise: await champ('settingsName').inputValue(),
    }, 'les champs montrent le nom et l\'entreprise entiers').toEqual({ nom: NOM, entreprise: ENTREPRISE });
});
