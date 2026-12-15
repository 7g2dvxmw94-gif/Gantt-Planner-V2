/* Barre latérale : la replier ou la déplier à la demande (étape B2).
 *
 * D'elle-même, la barre se replie entre 769 et 1 439 px : c'est le media
 * de la feuille css/barre-repliee.css, écrit dans index.html. Le moteur de
 * styles l'applique seul, dans le rendu même d'un redimensionnement
 * (barre-outils-noms.spec.js mesure aussitôt après). Ce script ne fait que
 * changer ce media quand l'utilisateur en décide :
 *   - repliée à la demande : à toute largeur de bureau ;
 *   - dépliée à la demande : à aucune ;
 *   - un choix qui rejoint ce que donne déjà la largeur est oublié : la
 *     règle automatique reprend la main.
 * Le choix est propre à l'appareil (localStorage), pas au compte : un grand
 * écran et un portable n'appellent pas le même.
 *
 * SCRIPT CLASSIQUE, DANS <head>, APRÈS LA FEUILLE. Il s'exécute avant le
 * premier rendu. Un module comme app.js s'exécute après l'analyse du
 * document : la barre s'afficherait d'abord dans l'état automatique, puis
 * basculerait sous les yeux à chaque chargement. */
(function () {
    'use strict';

    var CLE = 'gantt_barre';
    var feuille = document.getElementById('barreRepliee');
    if (!feuille) return;

    var AUTO = feuille.media;
    var MEDIA = { repliee: '(min-width: 769px)', depliee: 'not all' };

    function lire() {
        try { return localStorage.getItem(CLE); } catch (e) { return null; }
    }

    function ecrire(choix) {
        try {
            if (choix) localStorage.setItem(CLE, choix);
            else localStorage.removeItem(CLE);
        } catch (e) { /* stockage refusé : le choix vaut pour cette page */ }
    }

    function appliquer(choix) {
        feuille.media = MEDIA[choix] || AUTO;
    }

    appliquer(lire());

    document.addEventListener('click', function (e) {
        var bouton = e.target.closest ? e.target.closest('[data-barre-bascule]') : null;
        if (!bouton) return;

        var repliee = window.matchMedia(feuille.media).matches;
        var voulue = !repliee;
        var choix = voulue === window.matchMedia(AUTO).matches ? null : (voulue ? 'repliee' : 'depliee');
        ecrire(choix);
        appliquer(choix);

        /* Le bouton cliqué disparaît : le clavier passe à celui qui le
           remplace. */
        if (document.activeElement === bouton) {
            var autre = document.querySelector('[data-barre-bascule="' + (voulue ? 'deplier' : 'replier') + '"]');
            if (autre) autre.focus();
        }
    });
})();
