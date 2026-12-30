import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject } from '../helpers.js';

/* Tableau de bord : le bouton « Tout supprimer » des alertes rougit au
 * survol.
 *
 * LE DÉFAUT (relevé le 26/12/2026) : le bouton portait son effet de survol
 * dans deux attributs, onmouseenter et onmouseleave. La politique de
 * sécurité de la page (CSP, index.html) n'autorise aucun script en ligne,
 * attributs d'événement compris : le navigateur les refuse dès le rendu
 * (une violation « script-src-attr » par attribut, écrite dans la
 * console), et le survol n'a jamais rien changé. Le clic, branché par
 * l'id, fonctionne.
 *
 * LE MONTAGE : un projet et une tâche en retard (fin passée, avancement
 * nul) ; son alerte fait paraître le bouton.
 *
 * Les violations sont relevées dès avant l'ouverture du Tableau de bord,
 * puisqu'elles naissent au rendu.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : couleur inchangée au survol, et deux violations
 * « script-src-attr » par rendu du tableau. Les discriminants passent. */

test('le bouton « Tout supprimer » des alertes rougit au survol, sans violer la CSP', async ({ page }) => {
    const s = Date.now();
    const jour = 86_400_000;
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const nomTache = `Retard survol ${s}`;

    await page.goto('index.html');
    await createProject(page, `E2E SurvolAlertes ${s}`);
    await page.evaluate(async ({ nomTache, debut, fin }) => {
        window.__violationsCsp = [];
        document.addEventListener('securitypolicyviolation', (e) => window.__violationsCsp.push(e.violatedDirective));
        const { store } = await import(new URL('js/store.js', document.baseURI).href);
        store.addTask({ name: nomTache, startDate: debut, endDate: fin, progress: 0 });
        await store.attendreEcritures();
    }, { nomTache, debut: iso(Date.now() - 21 * jour), fin: iso(Date.now() - 10 * jour) });

    await page.locator('#tabDashboard').click();

    /* DISCRIMINANT — L'ALERTE DE RETARD ET LE BOUTON SONT LÀ, le bouton gris
       au repos. Ferme « aucune alerte, donc aucun bouton à survoler » et
       « le bouton est rouge en permanence, et la couleur relevée au survol
       ne prouverait rien ». Passe avant comme après. */
    await expect(page.locator('#dashAlertList li', { hasText: nomTache }), 'alerte de retard').toHaveCount(1, { timeout: 10_000 });
    const bouton = page.locator('#dashClearAllAlerts');
    await expect(bouton, 'bouton gris au repos').toHaveCSS('color', 'rgb(156, 163, 175)');

    await bouton.hover();
    await page.waitForTimeout(400); // transition de 0,15 s
    const mesure = await bouton.evaluate((b) => ({ couleur: getComputedStyle(b).color, violations: window.__violationsCsp }));

    // --- L'ASSERTION CENTRALE ---
    expect(mesure, 'couleur au survol et violations de la CSP').toEqual({ couleur: 'rgb(239, 68, 68)', violations: [] });

    await page.mouse.move(0, 0);
    await deleteActiveProject(page);
});
