import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, expectProjectName, waitForAppReady } from '../helpers.js';
import { trackActiveProject } from '../cleanup.js';
import { xmlMSProject, importerXML } from '../msproject.js';

/* Couvre TEST_PLAN.md § G4 (ligne 12) : une ressource empruntée par un
 * import reste rattachée, même créée l'instant d'avant.
 *
 * LE DÉFAUT : deux écritures en vol, sans ordre (même forme que #209 et
 * #222). La fenêtre de ressource n'attend pas store.addResource() : la
 * ressource s'affiche, son écriture est encore en route. Un import MS
 * Project qui déclare une ressource du même nom l'EMPRUNTE, et écrit son
 * rattachement (project_resources) sans attendre cette écriture. Or
 * project_resources.resource_id référence resources(id) : un rattachement
 * arrivé avant la ressource est refusé, le catch de _persisterImport
 * l'avale, et la ressource n'est plus rattachée au projet importé dès le
 * rechargement suivant.
 *
 * TROUVÉ PAR LA CI : run 50178298379 (PR #222), ligne flaky sur
 * import-xml-persistance.spec.js:106, le test qui fait exactement ce
 * parcours sans retenir quoi que ce soit.
 *
 * MESURÉ AU BANC (main e06c50b) : l'écriture de la ressource retenue à
 * 63 ms, le rattachement part à 149 ms, la ressource n'est relâchée qu'à
 * 3 065 ms.
 *
 * POUR QUE LE ROUGE SOIT CERTAIN ET NON PROBABLE, le navigateur RETIENT
 * l'écriture de la ressource jusqu'à ce que le rattachement ait reçu sa
 * réponse. Une borne de 10 s la relâche quoi qu'il arrive : corrigé, le
 * rattachement attend la ressource, qui sans borne l'attendrait.
 *
 * LE ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « la ressource empruntée est rattachée au projet importé ».
 * Les discriminants passent. */

test('une ressource empruntée par un import dès sa création reste rattachée', async ({ page }) => {
    const suffixe    = Date.now();
    const nomAccueil = `E2E EmpruntEnVol Accueil ${suffixe}`;
    const nomXml     = `E2E EmpruntEnVol Importe ${suffixe}`;
    const nomTache   = `Tache empruntee ${suffixe}`;
    const ressource  = `Ressource EnVol ${suffixe}`;

    await page.goto('index.html');
    await createProject(page, nomAccueil);

    /* Le montage. Le rattachement : un POST sur project_resources. Son
       issue est notée ; l'écriture de la ressource (POST sur resources qui
       porte son nom) est retenue jusqu'à ce qu'il ait reçu sa réponse, ou
       10 s. */
    let rattachements = 0, rattachementRepondu = false;
    page.on('requestfinished', (requete) => {
        if (requete.method() === 'POST' && new URL(requete.url()).pathname.endsWith('/rest/v1/project_resources')) {
            rattachements++;
            rattachementRepondu = true;
        }
    });
    page.on('requestfailed', (requete) => {
        if (requete.method() === 'POST' && new URL(requete.url()).pathname.endsWith('/rest/v1/project_resources')) {
            rattachements++;
            rattachementRepondu = true;
        }
    });
    let retenues = 0, relachees = 0, rattachementAvantRessource = null;
    await page.route(url => url.pathname.endsWith('/rest/v1/resources'), async (route) => {
        const requete = route.request();
        if (requete.method() !== 'POST' || !(requete.postData() || '').includes(ressource) || retenues > 0) {
            return route.fallback();
        }
        retenues++;
        const debut = Date.now();
        while (!rattachementRepondu && Date.now() - debut < 10_000) await new Promise(r => setTimeout(r, 50));
        rattachementAvantRessource = rattachementRepondu;
        relachees++;
        await route.fallback().catch(() => {});
    });

    // La ressource naît dans le projet d'accueil : c'est lui son propriétaire.
    await page.locator('#tabResources').click();
    await page.locator('.resource-add-btn').click();
    const modale = page.locator('.resource-modal');
    await modale.locator('#resName').fill(ressource);
    await modale.getByRole('button', { name: 'Créer la ressource' }).click();
    await expect(page.locator('.resource-card', { hasText: ressource })).toBeVisible();

    /* DISCRIMINANT 1 — L'ÉCRITURE DE LA RESSOURCE EST RETENUE, une fois.
       Ferme « pas de course montée : l'écriture a filé, ou l'URL
       interceptée n'est pas la sienne ». */
    await expect.poll(() => retenues, { message: 'écriture de la ressource retenue' }).toBe(1);

    // Aussitôt, un XML qui déclare une ressource de MÊME NOM.
    await importerXML(page, xmlMSProject({ nomProjet: nomXml, nomTache, ressources: [ressource] }));

    /* DISCRIMINANT 2 — L'IMPORT VA À SON TERME. Délai large : corrigé, le
       rattachement attend la ressource retenue, jusqu'à la borne de 10 s. */
    await expect(page.locator('#toastContainer .toast', { hasText: nomXml }), 'import terminé')
        .toBeVisible({ timeout: 25_000 });
    await trackActiveProject(page);

    /* DISCRIMINANT 3 — LA RESSOURCE RETENUE EST PARTIE, et un rattachement
       a été écrit. Ferme « base relue avant que l'écriture de la ressource
       ne l'atteigne » et « l'import n'a rien rattaché du tout ». */
    await expect.poll(() => relachees, { message: 'écriture de la ressource relâchée', timeout: 15_000 }).toBe(1);
    expect(rattachements, 'un rattachement a été écrit').toBeGreaterThan(0);
    await page.evaluate(async () => {
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        await store.attendreEcritures();
    });

    await page.reload();
    await waitForAppReady(page);
    await page.locator('.project-selector').click();
    await page.locator('.project-dropdown-item .project-item-name', { hasText: nomXml }).click({ timeout: 10_000 });
    await expectProjectName(page, nomXml);

    // --- L'ASSERTION CENTRALE ---
    await page.locator('#tabResources').click();
    await expect(page.locator('.resource-card', { hasText: ressource }),
        `la ressource empruntée est rattachée au projet importé (rattachement répondu avant la ressource : ${rattachementAvantRessource ? 'oui' : 'non'})`)
        .toHaveCount(1, { timeout: 10_000 });

    // --- Nettoyage : projet importé, puis la ressource, puis l'accueil ---
    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
    await page.reload();
    await waitForAppReady(page);
    await page.locator('.project-selector').click();
    await page.locator('.project-dropdown-item .project-item-name', { hasText: nomAccueil }).click({ timeout: 10_000 });
    await expectProjectName(page, nomAccueil);
    await page.locator('#tabResources').click();
    await page.locator('.resource-scope-btn', { hasText: 'Toutes les ressources' }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('.resource-card', { hasText: ressource }).locator('.resource-action-delete').click();
    await expect(page.locator('.resource-card', { hasText: ressource })).toHaveCount(0);
    await page.locator('#tabTimeline').click();
    await deleteActiveProject(page);
});
