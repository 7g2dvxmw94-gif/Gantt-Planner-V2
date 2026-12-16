import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Couvre TEST_PLAN.md § F2 (filtres) : la barre des filtres ne coupe
 * aucun contrôle, de 769 à 2 600 px, et c'est une carte arrondie décollée
 * du bord droit.
 *
 * LE DÉFAUT. `.filter-bar` défile horizontalement, barre de défilement
 * masquée (css/gantt.css). Quand ses contrôles ne tiennent pas, les
 * derniers sont coupés à droite, sans aucun signe qu'il en reste :
 * « Réinitialiser » d'abord, puis la Période. La barre touche aussi le
 * bord droit de l'écran, à angle droit, alors que la recherche juste
 * au-dessus s'arrête à 24 px du bord, coins arrondis.
 *
 * MESURÉ SUR LE BANC (main 1d6884b, sans aucun filtre actif) : le contenu
 * de la barre, marges intérieures comprises, demande 1 259 px. Il déborde
 * de 43 px à 1366, de 129 à 1280, de 149 à 1440, de 385 à 1024, et de 0 à
 * 1600 comme à 1920.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale, et sur ses trois champs à la fois. Relevé sur le banc avec ce
 * test :
 *   coupes       : « 769-1384, 1440-1564 » (la barre latérale est repliée
 *                  jusqu'à 1439 px et dépliée au-delà : il y a moins de
 *                  place à 1440 qu'à 1439) ;
 *   colleeAuBord : « 769-2600 » ;
 *   angleDroit   : « 769-2600 ».
 * Les discriminants passent. */

test.setTimeout(180_000);

/* Ce qui est mesuré, à chaque largeur : les contrôles affichés de la
   barre (boutons et champs ; ceux d'un menu fermé ne sont pas affichés),
   ceux dont le bord droit dépasse ce que la barre et l'écran laissent
   voir, la distance de la barre au bord droit de l'écran, et le rayon de
   son coin haut droit. */
function mesurer() {
    const barre = document.getElementById('filterBar');
    const b = barre.getBoundingClientRect();
    const s = getComputedStyle(barre);
    const droiteVisible = Math.min(b.right - parseFloat(s.borderRightWidth), innerWidth);
    const nom = (c) => c.id || c.closest('.filter-multi')?.id || c.className || c.tagName;
    const controles = [...barre.querySelectorAll('button, input, select')]
        .filter(c => c.getClientRects().length > 0);
    return {
        controles: controles.map(nom),
        coupes: controles.filter(c => c.getBoundingClientRect().right > droiteVisible + 0.5).map(nom),
        marge: Math.round(innerWidth - b.right),
        rayon: parseFloat(s.borderTopRightRadius),
        defilement: barre.scrollLeft,
    };
}

function plages(largeurs) {
    const p = [];
    for (const l of largeurs) {
        const der = p[p.length - 1];
        if (der && der[1] === l - 1) der[1] = l; else p.push([l, l]);
    }
    return p.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`).join(', ');
}

test('la barre des filtres ne coupe aucun contrôle de 769 à 2 600 px, dans une carte arrondie', async ({ page }) => {
    await page.setViewportSize({ width: 2600, height: 800 });
    await page.goto('index.html');
    await waitForAppReady(page);
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });

    /* DISCRIMINANT 1 — INTER EST CHARGÉE (400 à 700). Ferme « la largeur
       mesurée dépend d'une police de repli ». */
    const polices = await page.evaluate(async () => {
        await document.fonts.ready;
        return [400, 500, 600, 700].map(p => document.fonts.check(`${p} 14px Inter`));
    });
    expect(polices, 'Inter chargée en 400, 500, 600, 700').toEqual([true, true, true, true]);

    /* DISCRIMINANT 2 — AUCUN REPLI DE LA BARRE LATÉRALE N'EST MÉMORISÉ.
       Ferme « la place laissée à la barre des filtres dépend d'un choix
       de repli resté d'un autre test » : chaque largeur garde le repli par
       défaut (replié de 769 à 1439 px, déplié au-delà). */
    expect(await page.evaluate(() => localStorage.getItem('gantt_barre')), 'repli mémorisé').toBeNull();

    /* DISCRIMINANT 3 — C'EST LA BARRE DES FILTRES DE L'APPLICATION : les
       quatre filtres, la période et « Réinitialiser ». Écrit pour rester
       vrai si la période change de forme. */
    for (const id of ['filterStatus', 'filterAssignee', 'filterPhase', 'filterPriority']) {
        await expect(page.locator(`#filterBar #${id} .filter-multi-toggle`), `filtre ${id}`).toBeVisible();
    }
    await expect(page.locator('#filterBar #filterDateStart'), 'début de période').toBeAttached();
    await expect(page.locator('#filterBar #filterDateEnd'), 'fin de période').toBeAttached();
    await expect(page.locator('#filterBar .filter-reset-btn'), '« Réinitialiser »').toBeVisible();

    /* DISCRIMINANT 4 — L'INSTRUMENT NE VOIT PAS DE COUPURE OÙ IL N'Y EN A
       PAS. À 2 600 px, la barre a deux fois la place qu'il lui faut : la
       mesure doit y trouver des contrôles, n'en trouver aucun coupé, et
       une barre non défilée. Ferme « la mesure déclare coupé ce qui ne
       l'est pas » et « des contrôles sont cachés parce que la barre a
       défilé ». */
    const large = await page.evaluate(mesurer);
    expect(large.controles.length, 'contrôles affichés à 2 600 px').toBeGreaterThanOrEqual(6);
    expect(large.coupes, 'contrôles coupés à 2 600 px').toEqual([]);
    expect(large.defilement, 'défilement de la barre').toBe(0);

    const coupes = [];
    const collee = [];
    const angle = [];
    const exemples = {};
    for (let l = 769; l <= 2600; l++) {
        await page.setViewportSize({ width: l, height: 800 });
        const m = await page.evaluate(mesurer);
        if (m.coupes.length) { coupes.push(l); exemples[l] = m.coupes.join(' '); }
        if (m.marge < 12) collee.push(l);
        if (m.rayon < 8) angle.push(l);
    }
    const premier = coupes.length ? `${coupes[0]} px : ${exemples[coupes[0]]}` : 'aucun';
    const a1280 = exemples[1280] || 'rien';

    // --- L'ASSERTION CENTRALE ---
    expect({ coupes: plages(coupes), colleeAuBord: plages(collee), angleDroit: plages(angle) },
        `largeurs où un filtre est coupé (premier cas ${premier} ; à 1280 px : ${a1280}), ` +
        'où la barre touche le bord droit (moins de 12 px), où son coin reste droit (moins de 8 px)')
        .toEqual({ coupes: '', colleeAuBord: '', angleDroit: '' });
});
