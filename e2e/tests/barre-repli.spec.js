import { test, expect } from '../fixtures.js';
import { waitForAppReady, createProject, deleteActiveProject } from '../helpers.js';

/* Barre latérale, étape B2 : replier la barre à la demande.
 *
 * LE BESOIN. Maquette validée le 15/12/2026 : un bouton « Replier la
 * barre » dans la tête de la barre, et, repliée, un bouton « Déplier la
 * barre » à sa place. Aujourd'hui (B1), la barre ne se replie que
 * d'elle-même, sous 1 440 px : sur un grand écran, impossible de rendre sa
 * place au planning ; sur un portable, impossible de relire les libellés.
 *
 * L'ATTENDU :
 *   - à 1 600 px, « Replier la barre » la replie (icônes seules) ;
 *   - le choix tient au rechargement. Il est propre à l'appareil
 *     (localStorage) et non au compte : chaque test part d'un contexte
 *     neuf, sans choix enregistré ;
 *   - « Déplier la barre » la déplie, et rend la main au repli automatique
 *     (repliée de nouveau à 1 280 px) ;
 *   - à 1 280 px, « Déplier la barre » la déplie, le contenu restant à
 *     droite ;
 *   - le Gantt suit la largeur que la barre lui rend ou lui reprend, sans
 *     que la fenêtre change de taille. En zoom Mois, ses colonnes
 *     remplissent son cadre (gantt-renderer.js) ; or il ne se recalcule
 *     aujourd'hui qu'au redimensionnement de la FENÊTRE. Replier la barre
 *     à la demande, c'est élargir le cadre sans redimensionner la fenêtre.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 2 failed, chacun sur son
 * assertion centrale. Le premier test sur « bouton « Replier la barre »
 * dans la barre » (le bouton n'existe pas) ; le second sur « le Gantt
 * reprend la largeur libérée : même écart à son cadre qu'au départ »
 * (environ 180 px de plus, la largeur ôtée à la barre). Les discriminants
 * passent. */

const SANS_TRANSITION = '*,*::before,*::after{transition:none!important;animation:none!important}';
const largeurBarre = (page) => page.locator('.barre-panneau').evaluate(el => el.getBoundingClientRect().width);

test('la barre se replie et se déplie à la demande, et le choix tient au rechargement', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('index.html');
    await waitForAppReady(page);
    await page.addStyleTag({ content: SANS_TRANSITION });
    const libelle = page.locator('#tabBoard span[data-i18n]');

    /* DISCRIMINANT 1 — DÉPLIÉE AU DÉPART À 1 600 PX : contexte neuf, aucun
       choix enregistré, et le repli automatique ne joue pas à cette
       largeur. Ferme « la barre était déjà repliée : le clic ne mesurerait
       rien ». */
    expect(await largeurBarre(page), 'barre dépliée au départ').toBeGreaterThan(200);
    await expect(libelle, 'libellé « Tableau » visible au départ').toBeVisible();

    // --- L'ASSERTION CENTRALE ---
    const replier = page.getByRole('button', { name: 'Replier la barre' });
    await expect(replier, 'bouton « Replier la barre » dans la barre').toBeVisible();

    await replier.click();
    await expect(libelle, 'libellé « Tableau » masqué, barre repliée').toBeHidden();
    expect(await largeurBarre(page), 'barre repliée à la demande').toBeLessThan(80);
    const deplier = page.getByRole('button', { name: 'Déplier la barre' });
    await expect(deplier, 'bouton « Déplier la barre » à sa place').toBeVisible();
    await expect(replier, '« Replier la barre » masqué, barre repliée').toBeHidden();

    /* Le choix tient au rechargement. */
    await page.reload();
    await waitForAppReady(page);
    await page.addStyleTag({ content: SANS_TRANSITION });
    await expect(libelle, 'libellé masqué après rechargement').toBeHidden();
    expect(await largeurBarre(page), 'toujours repliée après rechargement').toBeLessThan(80);

    /* Déplier rend la main au repli automatique. */
    await deplier.click();
    await expect(libelle, 'libellé visible, barre dépliée').toBeVisible();
    expect(await largeurBarre(page), 'barre dépliée à la demande').toBeGreaterThan(200);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(libelle, 'repliée d\'elle-même à 1 280 px : le choix « déplier » n\'est pas resté').toBeHidden();
    expect(await largeurBarre(page), 'repliée d\'elle-même à 1 280 px').toBeLessThan(80);

    /* À 1 280 px, on peut la déplier ; le contenu reste à sa droite. */
    await deplier.click();
    await expect(libelle, 'libellé visible, dépliée à 1 280 px').toBeVisible();
    expect(await largeurBarre(page), 'dépliée à la demande à 1 280 px').toBeGreaterThan(200);
    const bords = await page.evaluate(() => ({
        barre: document.querySelector('.toolbar').getBoundingClientRect().right,
        contenu: document.getElementById('mainContent').getBoundingClientRect().left,
    }));
    expect(bords.contenu, 'le contenu reste à droite de la barre dépliée').toBeGreaterThanOrEqual(bords.barre - 1);
});

/** Écart entre le bord droit de la grille du Gantt et le bord droit
 *  intérieur de son cadre, CADRE RAMENÉ AU DÉBUT. En zoom Mois, les
 *  colonnes s'élargissent jusqu'à remplir le cadre : l'écart est de
 *  quelques pixels.
 *
 *  Le défilement horizontal est rajouté (scrollLeft) : à l'ouverture, le
 *  Gantt se cale sur aujourd'hui, et le cadre peut être défilé. Sans cela
 *  (run 49551451761), l'écart de départ valait 23 avec le cadre défilé de
 *  48 px, puis 155 une fois le cadre élargi et ramené au début : 132 au
 *  lieu de 180, et un Gantt bien recalculé aurait encore laissé 48 px
 *  d'écart. */
const ecartGrille = (page) => page.evaluate(() => {
    const cadre = document.querySelector('.gantt-wrapper');
    const colonnes = cadre.querySelectorAll('.gantt-timeline-grid-col');
    const derniere = colonnes[colonnes.length - 1].getBoundingClientRect();
    const c = cadre.getBoundingClientRect();
    return Math.round(c.left + cadre.clientLeft + cadre.clientWidth - (derniere.right + cadre.scrollLeft));
});
const largeurCadre = (page) => page.locator('.gantt-wrapper').evaluate(el => el.clientWidth);

test('en zoom Mois, le Gantt reprend la largeur que lui rend la barre, sans que la fenêtre change', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('index.html');
    await createProject(page, `E2E BarreRepli ${Date.now()}`);

    /* Une tâche sur un seul mois : en zoom Mois, une seule colonne, qui
       prend toute la largeur du cadre. */
    await page.locator('#addTaskBtn').click();
    await page.locator('#taskName').fill(`Tâche repli ${Date.now()}`);
    await page.locator('#taskStart').fill('2026-08-10');
    await page.locator('#taskEnd').fill('2026-08-12');
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.locator('#taskModalOverlay')).toBeHidden();
    await page.addStyleTag({ content: SANS_TRANSITION });

    /* DISCRIMINANT 1 — LA TIMELINE EN ZOOM MOIS. La vue active est relue
       des réglages du compte, partagé entre les tests : on l'épingle, et le
       zoom aussi. Ferme « le Gantt n'est pas affiché, ou à un zoom où ses
       colonnes ne dépendent pas du cadre ». */
    await page.locator('#tabTimeline').click();
    await expect(page.locator('#tabTimeline'), 'Timeline sélectionnée').toHaveAttribute('aria-selected', 'true');
    await page.locator('.zoom-btn[data-zoom="month"]').click();
    await expect(page.locator('.zoom-btn[data-zoom="month"]'), 'zoom Mois actif').toHaveClass(/active/);

    /* DISCRIMINANT 2 — AU DÉPART, LA GRILLE REMPLIT SON CADRE, à quelques
       pixels près : ses colonnes dépendent bien de la largeur du cadre.
       Ferme « grille plus large que le cadre quoi qu'il arrive : rien à
       reprendre ». Mesuré sur banc le 15/12/2026, la grille dépasse de
       25 px, sur main comme ici : c'est l'écart de départ, et l'assertion
       centrale s'y compare. */
    await expect.poll(async () => Math.abs(await ecartGrille(page)), { message: 'la grille remplit son cadre au départ' }).toBeLessThan(40);
    const ecartDepart = await ecartGrille(page);

    /* La barre rétrécit sans que la fenêtre change : c'est ce que fait un
       repli à la demande. Le style est posé à la main pour que ce test ne
       dépende que du Gantt. */
    const avant = await largeurCadre(page);
    const etroite = await page.addStyleTag({ content: '.barre-panneau{width:60px!important}' });

    /* DISCRIMINANT 3 — LE CADRE S'EST BIEN ÉLARGI. Ferme « le style posé
       n'a pas pris : rien à reprendre ». */
    expect((await largeurCadre(page)) - avant, 'le cadre du Gantt s\'élargit').toBeGreaterThan(100);

    // --- L'ASSERTION CENTRALE ---
    await expect.poll(async () => Math.abs((await ecartGrille(page)) - ecartDepart), {
        message: 'le Gantt reprend la largeur libérée : même écart à son cadre qu\'au départ',
        timeout: 5_000,
    }).toBeLessThan(10);

    /* La barre rendue à sa largeur avant le nettoyage, qui passe par le
       sélecteur de projet. */
    await etroite.evaluate(el => el.remove());
    await deleteActiveProject(page);
});
