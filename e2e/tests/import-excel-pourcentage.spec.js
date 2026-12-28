import { test, expect } from '../fixtures.js';
import { deleteActiveProject, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';
import { classeurXlsx, importerXlsx } from '../tableur.js';

/* Import Excel : une colonne d'avancement au format pourcentage.
 *
 * LE DÉFAUT (relevé le 28/12/2026) : importFromExcel() (js/store.js) lit
 * l'avancement par
 *
 *     const progress = colProgress ? (parseInt(row[colProgress]) || 0) : 0;
 *
 * sur les lignes TYPÉES de sheet_to_json (_importExcelFile, app.js). Or
 * dans un .xlsx, une cellule « 65 % » n'est pas le nombre 65 : c'est la
 * fraction 0.65, qu'un format de cellule (« 0% ») affiche en pourcentage.
 * parseInt(0.65) vaut 0, parseInt(1) vaut 1 : une tâche à 65 % arrive à
 * 0 %, une tâche terminée à 1 %. Sans un mot : l'import se dit réussi.
 *
 * Le format pourcentage est le format naturel d'une colonne « % achevé »
 * dans un tableur. Les lignes lues en TEXTE (raw:false), que l'import
 * reçoit déjà pour les codes WBS, portent « 65% » et « 100% ».
 *
 * MESURÉ HORS NAVIGATEUR, SheetJS 0.20.3 (la version que charge
 * l'application), le classeur de classeurXlsx() relu comme
 * _importExcelFile, puis la ligne de lecture ci-dessus :
 *
 *     cellule        typée   texte    lue par l'import
 *     65 %           0.65    65%      0
 *     100 %          1       100%     1
 *     nombre 40      40      40       40
 *
 * LE CLASSEUR (un vrai .xlsx, classeurXlsx) — Nom, Début, Fin, Avancement.
 * Une tâche témoin porte un NOMBRE (40) ; deux autres une cellule
 * POURCENTAGE (65 % et 100 %). Le test relit l'avancement en mémoire et
 * en base, après l'import qu'attend l'application.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les deux tâches au format pourcentage arrivent à 0 et à 1, en
 * mémoire comme en base. Les discriminants passent. */

test('import Excel : un avancement au format pourcentage est lu en pourcentage', async ({ page }) => {
    const s = Date.now();
    /* Le nom du fichier devient le nom du projet : il porte l'horodatage,
       la CI partageant un seul compte. */
    const nomProjet = `E2E Excel Pourcentage ${s}`;
    const TEMOIN = `Nombre ${s}`;
    const P65 = `Pourcent 65 ${s}`;
    const P100 = `Pourcent 100 ${s}`;

    await page.goto('index.html');
    await waitForAppReady(page);

    await importerXlsx(page, nomProjet, classeurXlsx([
        ['Nom', 'Debut', 'Fin', 'Avancement'],
        [TEMOIN, { date: '2027-01-04' }, { date: '2027-01-08' }, { nombre: 40 }],
        [P65, { date: '2027-01-11' }, { date: '2027-01-15' }, { pourcent: 0.65 }],
        [P100, { date: '2027-01-18' }, { date: '2027-01-22' }, { pourcent: 1 }],
    ]));

    /* L'import a eu lieu : toast et nom du projet. Le chargement de SheetJS
       depuis son CDN précède l'import : délai généreux. */
    await expect(page.locator('#toastContainer .toast', { hasText: nomProjet }),
        'toast de l\'import Excel').toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#projectName')).toHaveText(nomProjet);
    await trackActiveProject(page);

    const r = await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const projet = store.getActiveProject();
        const memoire = Object.fromEntries(store.getTasks(projet.id).map((t) => [t.name, t.progress]));
        const lu = await supabase.from('tasks').select('name, progress').eq('project_id', projet.id);
        const base = lu.error ? { erreur: lu.error.code }
            : Object.fromEntries((lu.data || []).map((t) => [t.name, t.progress]));
        return { memoire, base };
    });

    /* DISCRIMINANT — LES TROIS LIGNES SONT IMPORTÉES. Ferme le mensonge d'un
       fichier mal lu, ou d'une colonne du nom non reconnue : l'avancement
       manquerait alors pour d'autres raisons que son format. */
    expect(Object.keys(r.memoire).sort(), 'les trois tâches sont importées').toEqual([P100, P65, TEMOIN].sort());

    /* DISCRIMINANT — LA COLONNE D'AVANCEMENT EST RECONNUE, ET LUE, EN
       MÉMOIRE COMME EN BASE. La tâche témoin, un nombre, arrive à 40. Ferme
       le mensonge d'une colonne ignorée (tout serait à 0, pour une autre
       raison que le format pourcentage), et d'une base où rien n'aurait été
       écrit. */
    expect({ memoire: r.memoire[TEMOIN], base: r.base[TEMOIN] ?? null },
        'la tâche témoin garde son avancement, en mémoire et en base').toEqual({ memoire: 40, base: 40 });

    // --- L'ASSERTION CENTRALE ---
    expect({
        p65: { memoire: r.memoire[P65], base: r.base[P65] ?? null },
        p100: { memoire: r.memoire[P100], base: r.base[P100] ?? null },
    }, 'un avancement au format pourcentage est lu en pourcentage').toEqual({
        p65: { memoire: 65, base: 65 },
        p100: { memoire: 100, base: 100 },
    });

    await deleteActiveProject(page);
});
