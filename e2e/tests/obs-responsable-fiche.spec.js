import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, expectProjectName, waitForAppReady } from '../helpers.js';

/* OBS, O1 : la fiche saisit le responsable d'une tâche.
 *
 * LE BESOIN. Depuis O0, une tâche garde son responsable en base, mais rien
 * ne permet de le saisir. Plan validé le 18/11/2026 : dans la fiche, un
 * champ « Responsable » en saisie libre, qui propose les noms déjà saisis
 * dans le projet. Les propositions limitent les doublons : « jean dupont »
 * et « Jean Dupont » feraient deux boîtes dans l'organigramme OBS.
 *
 * LES RÈGLES :
 *  - le champ est dans l'onglet Général ;
 *  - il propose chaque nom du projet une fois. Deux graphies qui ne
 *    diffèrent que par les majuscules, les accents ou les espaces sont un
 *    même nom, proposé sous sa graphie la plus fréquente (à égalité, celle
 *    de la tâche la plus haute dans le planning). Les noms sont triés ;
 *  - à l'enregistrement, le nom est rangé comme en base (O0 : espaces en
 *    trop retirés) ; vider le champ retire le responsable.
 *
 * LE JEU, posé par le store :
 *   A, B  « Jean Dupont » ; C  « jean dupont » ; D  « Élodie Martin » ;
 *   E     sans responsable.
 * Propositions attendues : « Élodie Martin », « Jean Dupont ».
 * Puis une tâche F est créée avec « ␣␣Paul␣␣␣Durand␣ », et le responsable
 * de D est effacé.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « champ « Responsable » absent de l'onglet Général ». Les
 * discriminants passent. */

const panneauGeneral = (page) => page.locator('#taskModalOverlay #fichePanneau-general');
const champResponsable = (page) => panneauGeneral(page).getByLabel('Responsable', { exact: true });

/** Responsables des tâches « X OBS-fiche s » du projet actif, par lettre,
 *  rendus en texte (« null », « undefined » ou le nom). */
const responsables = (page, s) => page.evaluate(async (s) => {
    const { store } = await import(new URL('js/store.js', document.baseURI).href);
    const r = {};
    for (const t of store.getTasks()) {
        const m = t.name.match(new RegExp(`^([A-Z]) OBS-fiche ${s}$`));
        if (m) r[m[1]] = String(t.responsable);
    }
    return r;
}, s);

test('la fiche saisit le responsable, propose les noms du projet et range le nom', async ({ page }) => {
    const s = String(Date.now());
    const nomProjet = `E2E OBS fiche ${s}`;
    await page.goto('index.html');
    await createProject(page, nomProjet);

    await page.evaluate(async (s) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        /* Une semaine chacune, du lundi au vendredi : des barres assez
           larges pour le double-clic. */
        const jeu = [
            ['A', 'Jean Dupont', '2026-09-07', '2026-09-11'],
            ['B', 'Jean Dupont', '2026-09-14', '2026-09-18'],
            ['C', 'jean dupont', '2026-09-21', '2026-09-25'],
            ['D', 'Élodie Martin', '2026-09-28', '2026-10-02'],
            ['E', null, '2026-10-05', '2026-10-09'],
        ];
        jeu.forEach(([cle, responsable, startDate, endDate]) => {
            store.addTask({ name: `${cle} OBS-fiche ${s}`, startDate, endDate, ...(responsable ? { responsable } : {}) });
        });
        await store.attendreEcritures();
    }, s);

    await page.locator('#addTaskBtn').click();
    const modal = page.locator('#taskModalOverlay');

    /* DISCRIMINANT 1 — LA FICHE S'OUVRE SUR GÉNÉRAL. Ferme « pas de champ
       parce que la fiche ne s'est pas ouverte, ou sur un autre onglet ». */
    await expect(modal, 'la fiche s\'ouvre').toBeVisible();
    await expect(modal.locator('[role="tab"][data-onglet="general"]'), 'sur l\'onglet Général')
        .toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#taskStart'), 'Général montre le début prévu').toBeVisible();

    /* DISCRIMINANT 2 — LE JEU EST EN MÉMOIRE, avec ses responsables. Ferme
       « aucune proposition parce que le projet n'a aucun nom ». */
    expect(await responsables(page, s), 'responsables du jeu, en mémoire').toEqual({
        A: 'Jean Dupont', B: 'Jean Dupont', C: 'jean dupont', D: 'Élodie Martin', E: 'undefined',
    });

    // --- L'ASSERTION CENTRALE ---
    await expect(champResponsable(page), 'champ « Responsable » absent de l\'onglet Général').toHaveCount(1);

    /* Les propositions : chaque nom une fois, sous sa graphie la plus
       fréquente, triés. */
    const propositions = await champResponsable(page).evaluate(el => [...(el.list?.options || [])].map(o => o.value));
    expect(propositions, 'noms du projet proposés, une fois chacun').toEqual(['Élodie Martin', 'Jean Dupont']);

    /* Création : le nom est rangé à l'enregistrement. */
    await page.locator('#taskName').fill(`F OBS-fiche ${s}`);
    await page.locator('#taskStart').fill('2026-10-12');
    await page.locator('#taskEnd').fill('2026-10-16');
    await champResponsable(page).fill('  Paul   Durand ');
    await modal.getByRole('button', { name: 'Créer' }).click();
    await expect(modal).toBeHidden();

    /* Modification : la fiche montre le responsable ; le vider le retire. */
    const barreD = page.locator('.gantt-bar[data-task-id]').filter({ hasText: `D OBS-fiche ${s}` });
    await expect(barreD).toBeVisible({ timeout: 10_000 });
    await barreD.dblclick();
    await expect(modal).toBeVisible();
    await expect(champResponsable(page), 'la fiche de D montre son responsable').toHaveValue('Élodie Martin');
    await champResponsable(page).fill('');
    await modal.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(modal).toBeHidden();

    const attendus = { A: 'Jean Dupont', B: 'Jean Dupont', C: 'jean dupont', D: 'null', E: 'undefined', F: 'Paul Durand' };
    expect(await responsables(page, s), 'responsables en mémoire après la saisie').toEqual(attendus);

    /* Après rechargement, relus de la base (O0) : E, jamais écrite avec un
       responsable, est relue « null ». */
    await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.attendreEcritures();
    });
    await page.reload();
    await waitForAppReady(page);
    /* Le projet rouvert est celui du test : les tâches lues sont les
       siennes, relues de la base au démarrage. */
    await expectProjectName(page, nomProjet);
    expect(await responsables(page, s), 'responsables relus de la base')
        .toEqual({ ...attendus, E: 'null' });

    await deleteActiveProject(page);
});
