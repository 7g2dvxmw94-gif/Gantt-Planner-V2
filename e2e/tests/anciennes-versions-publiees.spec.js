import { readdirSync } from 'node:fs';
import { test, expect } from '../fixtures.js';

/* Le site ne publie que l'application en service.
 *
 * LE DÉFAUT (constaté le 22/12/2026). La racine du dépôt est publiée telle
 * quelle par GitHub Pages. Elle contenait 17 anciennes versions autonomes
 * de l'outil (gantt-planner-v3.0.html à v5.0.html, de 646 à 778 Ko,
 * produites par build.py) et une maquette (mockup_design.html). Chacune
 * s'ouvrait publiquement : …/gantt-planner-v5.0.html répondait 200. Elles
 * ne parlent pas à la base — leurs données restent dans le navigateur du
 * visiteur —, mais n'importe qui pouvait ouvrir une version périmée de
 * l'outil sous l'adresse du site. Décision de l'utilisateur, le 22/12 : les
 * retirer. L'historique Git les conserve.
 *
 * Le harnais lit le contenu RÉEL de la racine du dépôt, celle que Pages
 * publie, jamais une liste recopiée.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « aucune ancienne version ni maquette à la racine » : 18
 * fichiers. Le discriminant passe. */

const racine = new URL('../../', import.meta.url);

test('la racine publiée ne contient ni ancienne version de l\'outil ni maquette', () => {
    const fichiers = readdirSync(racine);

    /* DISCRIMINANT — LE HARNAIS LIT BIEN LA RACINE PUBLIÉE. Ferme « rien
       n'est trouvé parce que le répertoire lu n'est pas le bon » : les pages
       de l'application en service y sont. Passe avant comme après. */
    expect(fichiers, 'pages en service présentes').toEqual(expect.arrayContaining(['index.html', 'auth.html', 'invite.html', 'landing.html']));

    // --- L'ASSERTION CENTRALE ---
    const perimes = fichiers
        .filter(f => /^gantt-planner-v\d+\.\d+\.html$/.test(f) || f === 'mockup_design.html')
        .sort();
    expect(perimes, 'aucune ancienne version ni maquette à la racine').toEqual([]);
});
