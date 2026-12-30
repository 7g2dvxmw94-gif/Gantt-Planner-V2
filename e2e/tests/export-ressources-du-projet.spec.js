import { test, expect } from '../fixtures.js';
import fs from 'node:fs/promises';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Exporter un projet en JSON ou en MS Project XML n'écrit que SES
 * ressources : celles de son onglet Ressources et celles affectées à ses
 * tâches. Les ressources des autres projets du compte n'y figurent pas.
 *
 * LE DÉFAUT (relevé le 28/12/2026, par lecture du code) :
 * _exportJSON() écrit `resources: store.getResources()`, et
 * _exportMSProjectXML() écrit le nom de chacune dans <Resources>. Or
 * store.getResources() renvoie toutes les ressources chargées, celles de
 * tous les projets du compte. Un fichier envoyé à un client porte donc le
 * nom des équipes des autres clients ; en JSON, il porte aussi leur rôle et
 * leurs taux. L'export PowerPoint, lui, se limite déjà aux ressources
 * affectées.
 *
 * Attendu d'après le code : les deux fichiers du projet A contiennent la
 * ressource du projet B. Le rouge le mesure.
 *
 * LA RÈGLE : l'export d'un projet ne porte que les ressources de ce projet.
 *
 * Aucune charge active. Les deux projets sont supprimés par le store ; si
 * le test échoue avant, le filet de nettoyage s'en charge.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale. Les discriminants passent. */

test('exporter un projet n\'écrit que ses ressources, pas celles des autres projets du compte', async ({ page }) => {
    const s = Date.now();
    const NOM_A = `E2E ExportRessourcesA ${s}`;
    const NOM_B = `E2E ExportRessourcesB ${s}`;
    const DU_PROJET = `Ressource du projet ${s}`;
    const AUTRE = `Ressource autre ${s}`;

    const projet = (id, name) => ({ id, name, description: '', startDate: '2027-01-04', endDate: '2027-01-15' });
    const ressource = (id, pid, name) => ({ id, projectId: pid, name, role: 'Role', color: '#3b82f6', hourlyRate: 50 });
    /* Le projet B et sa ressource, que A n'utilise pas. */
    const fichierB = { project: projet(`pb-${s}`, NOM_B), tasks: [], resources: [ressource(`rb-${s}`, `pb-${s}`, AUTRE)] };
    /* Le projet A : sa tâche est affectée à sa ressource. */
    const fichierA = {
        project: projet(`pa-${s}`, NOM_A),
        tasks: [{ id: `ta-${s}`, projectId: `pa-${s}`, parentId: null, name: `Tache ${s}`, order: 0,
            startDate: '2027-01-04', endDate: '2027-01-08', progress: 0, status: 'todo', priority: 'medium', assignees: [`ra-${s}`] }],
        resources: [ressource(`ra-${s}`, `pa-${s}`, DU_PROJET)],
    };

    await page.goto('index.html');
    await waitForAppReady(page);

    /* B, puis A : importProject() rend actif le projet importé, et
       l'export porte sur le projet actif. */
    const r = await page.evaluate(async ({ fichierA, fichierB, DU_PROJET, AUTRE }) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        const b = await store.importProject(fichierB);
        const a = await store.importProject(fichierA);
        return {
            ids: { a: a?.id ?? null, b: b?.id ?? null },
            actif: store.getActiveProject()?.id ?? null,
            chargees: store.getResources().map((x) => x.name).filter((n) => n === DU_PROJET || n === AUTRE).sort(),
        };
    }, { fichierA, fichierB, DU_PROJET, AUTRE });
    for (const id of Object.values(r.ids)) if (id) trackProject(page, id);

    /* Exporte le projet actif dans un format, et renvoie le texte du
       fichier réellement téléchargé. */
    const exporter = async (libelle) => {
        await page.locator('#exportBtn').click();
        const telechargement = page.waitForEvent('download');
        await page.locator('.export-dropdown-item')
            .filter({ has: page.locator('.export-dropdown-label', { hasText: libelle }) })
            .click();
        return fs.readFile(await (await telechargement).path(), 'utf-8');
    };
    const json = JSON.parse(await exporter(/^JSON$/));
    const xml = await exporter(/^XML$/);
    const nomsJson = (json.resources || []).map((x) => x.name).sort();
    const nomsXml = [...xml.matchAll(/<Resource>.*?<Name>([^<]*)<\/Name>.*?<\/Resource>/gs)].map((m) => m[1]).sort();

    /* DISCRIMINANT — LES DEUX RESSOURCES SONT CHARGÉES, ET A EST ACTIF.
       Ferme le mensonge d'une ressource de B absente des fichiers parce
       qu'elle ne serait pas chargée, ou d'un export qui porterait sur un
       autre projet. */
    expect({ actif: r.actif === r.ids.a && Boolean(r.ids.a), chargees: r.chargees },
        'les deux ressources chargées, le projet A actif').toEqual({ actif: true, chargees: [AUTRE, DU_PROJET].sort() });

    /* DISCRIMINANT — LES FICHIERS SONT CEUX DE A, AVEC SA RESSOURCE. Ferme
       le mensonge d'un fichier vide, ou d'un autre projet, où l'absence de
       la ressource de B ne prouverait rien. */
    expect({
        projetJson: json.project?.name, ressourceJson: nomsJson.includes(DU_PROJET),
        tacheXml: xml.includes(`<Name>Tache ${s}</Name>`), ressourceXml: nomsXml.includes(DU_PROJET),
    }, 'les fichiers du projet A portent sa ressource').toEqual({
        projetJson: NOM_A, ressourceJson: true, tacheXml: true, ressourceXml: true,
    });

    // --- L'ASSERTION CENTRALE ---
    expect({ json: nomsJson.includes(AUTRE), xml: nomsXml.includes(AUTRE) },
        'la ressource du projet B ne figure dans aucun des deux fichiers').toEqual({ json: false, xml: false });

    await page.evaluate(async (ids) => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        for (const id of ids) if (id) await store.deleteProject(id);
    }, [r.ids.a, r.ids.b]);
});
