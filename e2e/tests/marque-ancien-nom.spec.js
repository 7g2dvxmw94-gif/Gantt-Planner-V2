import { readFileSync, readdirSync } from 'node:fs';
import { test, expect } from '../fixtures.js';

/* Marque : l'ancien nom « Gantt Planner » n'apparaît plus à l'utilisateur.
 *
 * LE DÉFAUT (relevé le 25/12/2026) : l'application s'appelle Gantly
 * (titre, logo, guide, e-mail envoyé par send-invitation), mais l'ancien
 * nom reste dans des textes que l'utilisateur voit :
 *   - invite.html, la page d'arrivée d'un invité : titre de l'onglet,
 *     en-tête (« GP » et « Gantt Planner Pro ») et phrase d'accueil ;
 *   - le message que prépare « Envoyer par email » après une invitation
 *     (collaboration-ui.js) ;
 *   - l'infobulle de l'export JSON, l'auteur des fichiers PowerPoint, la
 *     signature de l'e-mail de retour d'expérience et l'exemple de nom de
 *     l'aide OneDrive (app.js).
 * L'en-tête de css/variables.css le porte aussi : ce commentaire n'est pas
 * affiché, mais il est publié, et il change avec le reste.
 *
 * LA MESURE : le harnais lit le texte réel de ce que le site publie : les
 * pages HTML de la racine, les modules de js/ (hors js/vendor) et les
 * feuilles de css/, commentaires compris. Il relève chaque ligne qui
 * contient « Gantt Planner », quelle que soit la casse.
 *
 * L'EXCEPTION : le dossier de sauvegarde « Gantt Planner Backups », sur
 * Google Drive et OneDrive. Le renommer couperait l'accès aux sauvegardes
 * déjà faites : la décision revient au propriétaire de l'application. Les
 * lignes qui le nomment restent permises.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale, avec les dix lignes ci-dessus. Les discriminants passent. */

const racine = new URL('../../', import.meta.url);
const fichiersDe = (dossier, extension) => readdirSync(new URL(dossier, racine), { withFileTypes: true })
    .filter(d => d.isFile() && d.name.endsWith(extension))
    .map(d => `${dossier}${d.name}`);
const PUBLIES = [
    ...fichiersDe('', '.html'),
    ...fichiersDe('js/', '.js'),
    ...fichiersDe('css/', '.css'),
];

const lignes = PUBLIES.flatMap(f => readFileSync(new URL(f, racine), 'utf8')
    .split('\n')
    .map((texte, i) => ({ ou: `${f}:${i + 1}`, texte }))
    .filter(l => /Gantt Planner/i.test(l.texte)));
const dossierSauvegarde = (l) => l.texte.includes('Gantt Planner Backups');

test('l\'ancien nom « Gantt Planner » n\'apparaît plus à l\'utilisateur', () => {
    /* DISCRIMINANT 1 — LE HARNAIS LIT LES FICHIERS PUBLIÉS : les trois
       familles sont là, et la page principale porte le nom actuel. Ferme
       « aucun fichier n'est lu, donc rien ne reste ». Passe avant comme
       après. */
    expect({
        pages: PUBLIES.includes('invite.html'),
        modules: PUBLIES.includes('js/collaboration-ui.js'),
        feuilles: PUBLIES.some(f => f.startsWith('css/')),
        titre: readFileSync(new URL('index.html', racine), 'utf8').includes('<title>Gantly</title>'),
    }, 'fichiers publiés lus').toEqual({ pages: true, modules: true, feuilles: true, titre: true });

    /* DISCRIMINANT 2 — LA RECHERCHE TROUVE L'ANCIEN NOM LÀ OÙ IL RESTE
       PERMIS : le dossier de sauvegarde, dans ses deux modules et dans les
       deux fenêtres de configuration qui le nomment. Ferme « la recherche
       ne trouve rien parce qu'elle ne sait rien trouver ». Passe avant comme
       après. */
    expect(lignes.filter(dossierSauvegarde).map(l => l.ou.split(':')[0]).sort(),
        'dossier de sauvegarde relevé').toEqual([
        'js/app.js', 'js/app.js', 'js/cloud-backup.js', 'js/onedrive-backup.js',
    ]);

    // --- L'ASSERTION CENTRALE ---
    expect(lignes.filter(l => !dossierSauvegarde(l)).map(l => l.ou).sort(),
        'lignes qui montrent encore l\'ancien nom').toEqual([]);
});
