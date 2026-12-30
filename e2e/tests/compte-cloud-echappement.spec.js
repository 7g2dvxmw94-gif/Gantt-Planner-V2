import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Les fenêtres Google Drive et OneDrive, compte connecté, et ce qu'elles
 * font du nom de ce compte.
 *
 * LE DÉFAUT : _cloudLoggedInHTML() et _onedriveLoggedInHTML() (app.js)
 * assemblent la barre du compte par innerHTML et y interpolent son nom
 * sans l'échapper :
 *
 *     const name = user ? (user.displayName || user.email || …) : …;
 *     <span class="cloud-user-name">${name}</span>
 *
 * L'adresse, juste à côté, passe pourtant par escapeHtml(). Le nom vient du
 * compte Google (userinfo, champ name) ou Microsoft (Graph, displayName, à
 * défaut userPrincipalName) de l'utilisateur lui-même. Drive le garde dans
 * localStorage. Seul ce compte le choisit et le voit : le défaut est d'abord
 * un défaut d'affichage, de priorité basse. Un nom qui contient « < » ou
 * « & » n'arrive pas tel quel.
 *
 * Sans nom, la barre affiche l'adresse à sa place, par la même ligne, et
 * donc sans l'échapper. Le test couvre ce cas aussi : échapper le seul
 * displayName laisserait le défaut en place.
 *
 * Comme les autres tests d'échappement, celui-ci n'écrit AUCUNE charge
 * active : des balises inertes, <b> et <i>, suffisent à montrer que le nom
 * n'arrive pas intact.
 *
 * AUCUNE CONNEXION RÉELLE, AUCUN APPEL RÉSEAU. Le test appelle les vraies
 * méthodes de rendu, _renderCloudPanel() et _renderOneDrivePanel(), sur
 * window.app, dans des conteneurs détachés du document. Il remplace
 * isSignedIn() et getUser() sur les instances de cloud-backup.js et de
 * onedrive-backup.js, les mêmes que celles d'app.js : un import par URL
 * relative à la page désigne le module déjà chargé. Pour OneDrive, deux
 * bouchons de plus : le rafraîchissement de la liste des sauvegardes, qui
 * interrogerait Microsoft Graph, et l'abonnement à l'événement « auth ».
 * Bouchons, rendus et mesures tiennent dans un seul appel synchrone,
 * rétabli dans un finally : aucun autre code de la page ne voit les
 * bouchons.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : un échec, sur l'assertion
 * centrale. Des balises nées du nom apparaissent là où il n'en faut aucune. */

const ORDINAIRE = { displayName: 'Marie Dupont', email: 'marie.dupont@example.com' };
const NOM_BALISE = { displayName: 'Marie <b>D.</b>', email: 'marie.d@example.com' };
const SANS_NOM = { displayName: '', email: 'marie.<i>d</i>@example.com' };

test('le nom du compte Google Drive ou OneDrive s\'affiche comme du texte', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async (cas) => {
        const base = document.baseURI;
        const { cloudBackup } = await import(new URL('js/cloud-backup.js', base).href);
        const { oneDriveBackup } = await import(new URL('js/onedrive-backup.js', base).href);

        const appels = [];
        let courant = null;
        const remplacer = (objet, cle, bouchon) => {
            const propre = Object.prototype.hasOwnProperty.call(objet, cle);
            const original = objet[cle];
            objet[cle] = bouchon;
            return () => { if (propre) objet[cle] = original; else delete objet[cle]; };
        };
        /* Un champ : son texte, tel que l'utilisateur le lit, et le nombre
           d'éléments nés dedans. */
        const champ = (racine, selecteur) => {
            const el = racine.querySelector(selecteur);
            return el ? { texte: el.textContent, balises: el.querySelectorAll('*').length } : null;
        };
        const mesurer = (racine, deconnexion) => ({
            connecte: !!racine.querySelector(deconnexion),
            nom: champ(racine, '.cloud-user-name'),
            adresse: champ(racine, '.cloud-user-email'),
        });

        const retablir = [];
        const resultats = {};
        try {
            retablir.push(
                remplacer(cloudBackup, 'isSignedIn', () => true),
                remplacer(cloudBackup, 'getUser', () => courant),
                remplacer(oneDriveBackup, 'isSignedIn', () => true),
                remplacer(oneDriveBackup, 'getUser', () => courant),
                remplacer(oneDriveBackup, 'on', () => { appels.push('on'); }),
                remplacer(window.app, '_refreshOneDriveBackupList', async () => { appels.push('liste'); }),
            );
            for (const [cle, user] of Object.entries(cas)) {
                courant = user;
                const drive = document.createElement('div');
                window.app._renderCloudPanel(drive);
                const onedrive = document.createElement('div');
                window.app._renderOneDrivePanel(onedrive);
                resultats[cle] = {
                    drive: mesurer(drive, '#cloudSignOut'),
                    onedrive: mesurer(onedrive, '#onedriveSignOut'),
                };
            }
        } finally {
            retablir.reverse().forEach((f) => f());
        }
        return { resultats, appels };
    }, { ordinaire: ORDINAIRE, balise: NOM_BALISE, sansNom: SANS_NOM });

    const { ordinaire, balise, sansNom } = r.resultats;

    /* DISCRIMINANT 1 — AVEC UN NOM ORDINAIRE, LES DEUX FENÊTRES MONTRENT LA
       BARRE DU COMPTE CONNECTÉ, AVEC LE NOM ET L'ADRESSE. Écarte une méthode
       qui n'aurait rien rendu, ou aurait rendu le panneau de connexion :
       l'absence de balises, plus bas, ne prouverait alors rien. Les appels
       aux bouchons de OneDrive (liste et abonnement, une fois par rendu)
       montrent que sa branche « connecté » a bien été suivie. */
    const attenduOrdinaire = {
        connecte: true,
        nom: { texte: ORDINAIRE.displayName, balises: 0 },
        adresse: { texte: ORDINAIRE.email, balises: 0 },
    };
    expect(ordinaire, 'avec un nom ordinaire, la barre du compte connecté montre le nom et l\'adresse')
        .toEqual({ drive: attenduOrdinaire, onedrive: attenduOrdinaire });
    const compter = (nom) => r.appels.filter((a) => a === nom).length;
    expect({ liste: compter('liste'), on: compter('on') }, 'OneDrive a suivi sa branche « connecté » à chaque rendu')
        .toEqual({ liste: 3, on: 3 });

    /* DISCRIMINANT 2 — LA MÊME CHAÎNE BALISÉE, DANS LE MÊME RENDU, ARRIVE
       INTACTE DANS LE CHAMP DÉJÀ ÉCHAPPÉ. Sans nom, l'adresse s'affiche deux
       fois : comme nom, et dans son propre champ, qui passe par escapeHtml().
       Écarte une mesure qui ne saurait pas reconnaître un champ échappé, et
       une chaîne altérée en route (bouchon, passage par page.evaluate) :
       tout écart dans le champ du nom ne peut venir que de son rendu. */
    expect({ drive: sansNom.drive.adresse, onedrive: sansNom.onedrive.adresse },
        'l\'adresse balisée arrive intacte dans son champ, échappé').toEqual({
        drive: { texte: SANS_NOM.email, balises: 0 },
        onedrive: { texte: SANS_NOM.email, balises: 0 },
    });

    // --- L'ASSERTION CENTRALE ---
    expect({
        drive: [balise.drive.nom, sansNom.drive.nom],
        onedrive: [balise.onedrive.nom, sansNom.onedrive.nom],
    }, 'le nom du compte s\'affiche comme du texte, dans les deux fenêtres').toEqual({
        drive: [{ texte: NOM_BALISE.displayName, balises: 0 }, { texte: SANS_NOM.email, balises: 0 }],
        onedrive: [{ texte: NOM_BALISE.displayName, balises: 0 }, { texte: SANS_NOM.email, balises: 0 }],
    });
});
