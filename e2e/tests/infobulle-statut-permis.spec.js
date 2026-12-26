import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Infobulle du Gantt : un statut de permis hors liste s'affiche comme du
 * texte.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : au survol d'une barre de permis,
 * _buildTooltipHTML (gantt-interactions.js) écrit le statut par
 *     <span>${t(`permit.status.${task.permitStatus}`)}</span>
 * Pour un statut hors liste, t() ne trouve pas la clé et la renvoie telle
 * quelle, statut compris, sans l'échapper. Le statut est un texte libre en
 * base, que les éditeurs écrivent (par l'API ou un import ; la fiche ne
 * propose qu'une liste), et l'infobulle s'affiche chez chaque membre qui
 * survole la barre. infobulle-echappement couvre le nom de la tâche et
 * celui des assignés ; notifications-echappement n'emploie que des statuts
 * valides.
 *
 * Le test se garde d'écrire une charge active : le statut porte une
 * balise inerte, <MOA>, et montrer qu'il n'arrive pas intact suffit.
 *
 * LE MONTAGE : un projet, un permis ajouté par le store avec un statut
 * hors liste et un numéro de dossier, puis le survol de sa barre.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : l'infobulle montre « permit.status.Statut  spécial … », sans
 * « <MOA> ». Les discriminants passent. */

test('l\'infobulle du Gantt affiche un statut de permis hors liste comme du texte', async ({ page }) => {
    const s = Date.now();
    const nomPermis = `Permis infobulle ${s}`;
    const statut = `Statut <MOA> spécial ${s}`;
    const dossier = `PC-${s}`;

    await page.goto('index.html');
    await createProject(page, `E2E InfobullePermis ${s}`);
    await page.evaluate(async ({ nomPermis, statut, dossier }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        store.addTask({ name: nomPermis, startDate: '2027-01-04', endDate: '2027-01-29',
            isPermit: true, permitType: 'PC', permitStatus: statut, permitDossier: dossier });
        await store.attendreEcritures();
    }, { nomPermis, statut, dossier });

    /* DISCRIMINANT 1 — LA BARRE DU PERMIS EST RENDUE, nom entier (écrit en
       texte). Ferme « aucune barre à survoler ». Passe avant comme après. */
    const barre = page.locator('.gantt-permit[data-task-id]').filter({ hasText: nomPermis });
    await expect(barre, 'barre du permis').toBeVisible({ timeout: 10_000 });
    /* Près du bord gauche : l'élément peut dépasser la largeur de l'écran. */
    await barre.hover({ position: { x: 10, y: 5 } });
    const infobulle = page.locator('.gantt-hover-tooltip');

    /* DISCRIMINANT 2 — L'INFOBULLE MONTRE LE BLOC DU PERMIS, par son numéro
       de dossier (échappé, lui). Ferme « l'infobulle ne rend pas les lignes
       du permis, et un statut absent ne prouverait rien ». Passe avant
       comme après. */
    await expect(infobulle, 'infobulle').toBeVisible({ timeout: 10_000 });
    await expect(infobulle, 'numéro de dossier dans l\'infobulle').toContainText(`N° ${dossier}`);

    // --- L'ASSERTION CENTRALE ---
    await expect(infobulle, 'statut du permis dans l\'infobulle').toContainText(statut);

    await deleteActiveProject(page);
});
