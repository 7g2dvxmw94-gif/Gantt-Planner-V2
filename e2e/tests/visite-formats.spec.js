import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* La visite guidée ne promet que des formats que Gantly exporte et importe.
 *
 * LE DÉFAUT : l'étape « Import / Export » de la visite annonce « Exportez
 * en JSON, CSV, XML MS Project ou Excel. Importez depuis ces mêmes
 * formats. » Or le menu Exporter n'offre pas d'export Excel (JSON, Tout
 * exporter, CSV, XML, PDF, PPT), et l'import n'accepte pas le CSV
 * (.json, .xml, .xlsx, .xls). La visite s'ouvre seule à la première
 * connexion : chaque nouvel utilisateur lit ces deux promesses.
 *
 * LA MESURE : le test lit le texte que la visite affiche, les étiquettes
 * du menu Exporter tel qu'il s'ouvre, et les extensions que le sélecteur
 * d'import accepte. Aucune liste de formats disponibles n'est écrite en
 * dur : le test sait seulement reconnaître le nom d'un format.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale, avec Excel absent des exports et CSV absent des imports. Les
 * discriminants passent. */

// Reconnaître un format : par son nom dans une phrase ou une étiquette du
// menu Exporter, et par ses extensions dans le sélecteur d'import.
const FORMATS = [
    { nom: 'JSON',       motif: /\bJSON\b/i,                 ext: ['.json'] },
    { nom: 'CSV',        motif: /\bCSV\b/i,                  ext: ['.csv'] },
    { nom: 'XML',        motif: /\bXML\b/i,                  ext: ['.xml'] },
    { nom: 'Excel',      motif: /\bExcel\b|\bXLSX?\b/i,      ext: ['.xlsx', '.xls'] },
    { nom: 'PDF',        motif: /\bPDF\b/i,                  ext: ['.pdf'] },
    { nom: 'PowerPoint', motif: /\bPowerPoint\b|\bPPTX?\b/i, ext: ['.pptx', '.ppt'] },
];
const format = (nom) => FORMATS.find(f => f.nom === nom);
const cites = (phrase) => FORMATS.filter(f => f.motif.test(phrase)).map(f => f.nom);

test('la visite guidée ne promet que des formats que l\'application exporte et importe', async ({ page }) => {
    await page.goto('index.html');
    await waitForAppReady(page);

    // 1. Le texte de l'étape « Import / Export », tel que la visite l'affiche.
    //    La visite se relance depuis Réglages > Aide, comme pour l'utilisateur.
    await page.locator('#settingsBtn').click();
    await page.locator('.settings-tab[data-tab="aide"]').click();
    await page.locator('#aideGuide').click();

    const titre = page.locator('.onboarding-tooltip .onboarding-title');
    const compteur = page.locator('.onboarding-tooltip .onboarding-counter');
    // Chaque étape remplit sa bulle 350 ms après son affichage : le compteur
    // dit quand elle est prête.
    await expect(compteur).toHaveText(/^\d+ \/ \d+$/);
    for (let i = 0; i < 10; i++) {
        const t = (await titre.textContent()).trim();
        if (/import/i.test(t) && /export/i.test(t)) break;
        const avant = await compteur.textContent();
        await page.locator('.onboarding-tooltip .onboarding-next').click();
        await expect(compteur).not.toHaveText(avant);
    }
    const titreLu = (await titre.textContent()).trim();
    const texte = (await page.locator('.onboarding-tooltip .onboarding-text').textContent()).trim();
    await page.locator('.onboarding-tooltip .onboarding-skip').click();
    await expect(page.locator('.onboarding-overlay')).toHaveCount(0);

    const phrases = texte.split(/(?<=[.!?])\s+/);
    const phraseExport = phrases.find(p => /^export/i.test(p)) || '';
    const phraseImport = phrases.find(p => /^import/i.test(p)) || '';
    const exportsCites = cites(phraseExport);
    let importsCites = cites(phraseImport);
    // « Importez depuis ces mêmes formats » renvoie à la phrase d'export.
    if (importsCites.length === 0 && /m[êe]mes formats|same formats/i.test(phraseImport)) {
        importsCites = exportsCites;
    }

    // DISCRIMINANT 1 : la visite a bien été lue jusqu'à son étape
    // « Import / Export », et sa bulle nomme des formats à l'export comme à
    // l'import. Ferme le mensonge : une bulle vide, ou une autre étape, ne
    // promet rien et passerait l'assertion centrale sans rien prouver.
    expect({
        etape: /import/i.test(titreLu) && /export/i.test(titreLu),
        exportsNommes: exportsCites.length > 0,
        importsNommes: importsCites.length > 0,
    }, 'la bulle « Import / Export » a été lue et nomme des formats').toEqual({
        etape: true, exportsNommes: true, importsNommes: true,
    });

    // 2. Les étiquettes du menu Exporter, tel qu'il s'ouvre.
    await page.locator('#exportBtn').click();
    const libelles = (await page.locator('#exportDropdown .export-dropdown-label').allTextContents())
        .map(s => s.trim());
    await page.keyboard.press('Escape');

    // 3. Les extensions que le sélecteur d'import accepte.
    const [selecteur] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.locator('#importBtn').click(),
    ]);
    const acceptes = ((await selecteur.element().getAttribute('accept')) || '')
        .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

    // DISCRIMINANT 2 : le menu Exporter et le sélecteur d'import ont été
    // lus. Ferme le mensonge inverse : une référence vide rendrait chaque
    // format absent, et le rouge accuserait la visite d'une faute de
    // l'instrument.
    expect({ menuExporter: libelles.length > 0, selecteurImport: acceptes.length > 0 },
        'le menu Exporter et le sélecteur d\'import ont été lus').toEqual({
        menuExporter: true, selecteurImport: true,
    });

    // CENTRALE : chaque format promis existe.
    const exportsAbsents = exportsCites.filter(nom => !libelles.some(l => format(nom).motif.test(l)));
    const importsAbsents = importsCites.filter(nom => !format(nom).ext.some(e => acceptes.includes(e)));
    expect({ exportsAbsents, importsAbsents },
        `la visite ne promet que des formats réels (menu Exporter : ${libelles.join(', ')} ; import : ${acceptes.join(' ')})`)
        .toEqual({ exportsAbsents: [], importsAbsents: [] });
});
