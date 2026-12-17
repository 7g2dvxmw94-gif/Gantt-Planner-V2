import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';

/* Couvre TEST_PLAN.md § F2 (filtres) : la barre des filtres en puces,
 * option B retenue le 16/12/2026.
 *
 * CE QUI EST PROMIS.
 * - Chaque bouton porte le nom de son filtre et sa valeur : « Statut
 *   Tous ». La barre tient alors sur une ligne à 1024 px, barre latérale
 *   repliée.
 * - Un filtre actif se voit : sa puce change de fond.
 * - La période se choisit dans un menu, ouvert depuis une puce « Période »
 *   qui affiche ensuite les dates choisies, en dates locales.
 * - Sur téléphone, la barre garde une ligne qu'on fait défiler, et un
 *   fondu au bord droit dit qu'il en reste. Arrivé au bout, le dernier
 *   bouton se lit en entier, hors du fondu.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 3 failed, chacun sur son
 * assertion centrale ; les discriminants passent. Relevé sur banc local
 * contre la barre en carte de la PR précédente : 2 lignes et des boutons
 * sans nom à 1024 px ; puce de période absente et puce active pareille
 * aux autres ; pas de fondu sur téléphone. */

const AUCUN_EFFET = '*,*::before,*::after{transition:none!important;animation:none!important}';

/* Les contrôles affichés de la barre (ceux d'un menu fermé ne le sont
   pas), le nombre de lignes qu'ils occupent, le texte visible de ses
   boutons (espaces normalisés, sans la flèche ▾). Chaque mesure du
   fichier redéfinit `texte` : une fonction passée au navigateur n'emporte
   rien de ce fichier. */
function mesurerBarre() {
    const texte = (el) => el.innerText.replace(/[▾\s   ]+/g, ' ').trim();
    const barre = document.getElementById('filterBar');
    const affiches = [...barre.querySelectorAll('button, input, select')]
        .filter(c => c.getClientRects().length > 0);
    const centres = affiches
        .map(c => { const r = c.getBoundingClientRect(); return (r.top + r.bottom) / 2; })
        .sort((a, b) => a - b);
    let lignes = 0;
    let derniere = -Infinity;
    for (const y of centres) { if (y - derniere > 6) { lignes++; derniere = y; } }
    return {
        lignes,
        boutons: affiches.filter(c => c.tagName === 'BUTTON').map(texte),
        cochees: barre.querySelectorAll('input[type="checkbox"]:checked').length,
        dates: [...barre.querySelectorAll('input[type="date"]')].map(i => i.value),
    };
}

test('à 1024 px, la barre tient sur une ligne et chaque bouton porte le nom de son filtre', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 720 });
    await page.goto('index.html');
    await waitForAppReady(page);
    await page.addStyleTag({ content: AUCUN_EFFET });

    /* DISCRIMINANT 1 — INTER EST CHARGÉE. Ferme « la largeur des boutons
       dépend d'une police de repli ». */
    const polices = await page.evaluate(async () => {
        await document.fonts.ready;
        return [400, 500, 600, 700].map(p => document.fonts.check(`${p} 14px Inter`));
    });
    expect(polices, 'Inter chargée en 400, 500, 600, 700').toEqual([true, true, true, true]);

    /* DISCRIMINANT 2 — LA BARRE LATÉRALE EST REPLIÉE, PAR DÉFAUT. Ferme
       « la place laissée aux filtres dépend d'un repli mémorisé ». */
    const repli = await page.evaluate(() => ({
        memorise: localStorage.getItem('gantt_barre'),
        replie: matchMedia(document.getElementById('barreRepliee').media).matches,
    }));
    expect(repli, 'barre latérale').toEqual({ memorise: null, replie: true });

    /* DISCRIMINANT 3 — AUCUN FILTRE ACTIF. Ferme « un filtre resté actif
       allonge un bouton ». */
    const etat = await page.evaluate(mesurerBarre);
    expect({ cochees: etat.cochees, dates: etat.dates }, 'filtres au départ')
        .toEqual({ cochees: 0, dates: ['', ''] });

    // --- L'ASSERTION CENTRALE ---
    expect({ lignes: etat.lignes, boutons: etat.boutons }, 'barre des filtres à 1024 px').toEqual({
        lignes: 1,
        boutons: ['Statut Tous', 'Ressource Toutes', 'Phase Toutes', 'Priorité Toutes', 'Période', 'Réinitialiser'],
    });
});

test.describe('à l\'ouest de Greenwich', () => {
    test.use({ timezoneId: 'America/Los_Angeles' });

    test('un filtre actif se voit ; la période se choisit dans un menu et s\'affiche en dates locales', async ({ page }) => {
        await page.goto('index.html');
        await waitForAppReady(page);
        await page.addStyleTag({ content: AUCUN_EFFET });

        /* DISCRIMINANT 1 — LE FUSEAU A PRIS, ET LE PIÈGE EST ARMÉ : lue
           comme une date UTC, « 2027-01-05 » tombe ici le 4 janvier. Ferme
           « le test ne distingue pas une lecture locale d'une lecture UTC ». */
        const fuseau = await page.evaluate(() => ({
            nom: Intl.DateTimeFormat().resolvedOptions().timeZone,
            jourSiUtc: new Date('2027-01-05').getDate(),
        }));
        expect(fuseau, 'fuseau du navigateur').toEqual({ nom: 'America/Los_Angeles', jourSiUtc: 4 });

        /* DISCRIMINANT 2 — L'INTERFACE EST EN FRANÇAIS. Ferme « les textes
           attendus ne sont pas dans la langue affichée ». */
        expect(await page.evaluate(() => localStorage.getItem('gantt_lang') || 'fr'), 'langue').toBe('fr');

        /* DISCRIMINANT 3 — AU DÉPART, LES QUATRE FILTRES ONT LE MÊME FOND.
           Ferme « une puce paraît active pour une autre raison ». */
        const fonds = await page.evaluate(() => ['filterStatus', 'filterAssignee', 'filterPhase', 'filterPriority']
            .map(id => getComputedStyle(document.querySelector(`#${id} .filter-multi-toggle`)).backgroundColor));
        expect(new Set(fonds).size, 'fonds des quatre filtres au départ').toBe(1);

        await page.locator('#filterPriority .filter-multi-toggle').click();
        await page.locator('#filterPriority .filter-multi-option', { hasText: 'Haute' })
            .locator('input[type="checkbox"]').check();

        /* La puce de période, si elle existe, ouvre le menu des dates.
           Avant elle, les deux champs étaient dans la barre : le test les
           remplit alors directement, pour que son rouge tombe sur
           l'assertion centrale plutôt que sur une puce introuvable. */
        const pucePeriode = page.locator('#filterPeriod .filter-multi-toggle');
        if (await pucePeriode.count()) await pucePeriode.click();
        await page.locator('#filterDateStart').fill('2027-01-05');
        await page.locator('#filterDateEnd').fill('2027-03-27');
        await page.locator('.contenu-titre').click();

        const puces = await page.evaluate((fondInactif) => {
            const texte = (el) => el.innerText.replace(/[▾\s   ]+/g, ' ').trim();
            const puce = (id) => {
                const b = document.querySelector(`#${id} .filter-multi-toggle`);
                if (!b) return 'absente';
                return { texte: texte(b), active: getComputedStyle(b).backgroundColor !== fondInactif };
            };
            return { statut: puce('filterStatus'), priorite: puce('filterPriority'), periode: puce('filterPeriod') };
        }, fonds[0]);

        // --- L'ASSERTION CENTRALE ---
        expect(puces, 'puces après « Priorité : Haute » et une période du 5 janvier au 27 mars 2027').toEqual({
            statut: { texte: 'Statut Tous', active: false },
            priorite: { texte: 'Priorité Haute', active: true },
            periode: { texte: 'Période 5 janv. → 27 mars 2027', active: true },
        });
    });
});

test('sur téléphone, la barre défile sur une ligne, avec un fondu au bord droit', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('index.html');
    await waitForAppReady(page);
    await page.addStyleTag({ content: AUCUN_EFFET });

    /* DISCRIMINANT 1 — C'EST LA MISE EN PAGE DU TÉLÉPHONE : la pilule des
       vues est affichée. Ferme « la mise en page d'ordinateur, à une
       largeur étroite ». */
    await expect(page.locator('.mobile-nav'), 'pilule des vues').toBeVisible();

    const m = await page.evaluate(() => {
        const texte = (el) => el.innerText.replace(/[▾\s   ]+/g, ' ').trim();
        const barre = document.getElementById('filterBar');
        const b = barre.getBoundingClientRect();
        const droite = b.right - parseFloat(getComputedStyle(barre).borderRightWidth);
        const affiches = [...barre.querySelectorAll('button, input, select')]
            .filter(c => c.getClientRects().length > 0);
        const centres = affiches
            .map(c => { const r = c.getBoundingClientRect(); return (r.top + r.bottom) / 2; })
            .sort((a, x) => a - x);
        let lignes = 0;
        let derniere = -Infinity;
        for (const y of centres) { if (y - derniere > 6) { lignes++; derniere = y; } }
        /* Le fondu : un élément de la barre, à fond dégradé, d'au moins
           16 px, dont le bord droit est celui de la partie visible. */
        const fondu = () => [...barre.children].find(c => {
            const s = getComputedStyle(c);
            if (s.display === 'none' || !s.backgroundImage.includes('gradient')) return false;
            const r = c.getBoundingClientRect();
            return r.width >= 16 && Math.abs(r.right - droite) <= 2;
        });
        const defilementInitial = barre.scrollLeft;
        const fonduAuDebut = !!fondu();
        barre.scrollLeft = barre.scrollWidth;
        const dernier = affiches[affiches.length - 1];
        const rd = dernier.getBoundingClientRect();
        const f = fondu();
        const finLisible = rd.right <= Math.min(droite, f ? f.getBoundingClientRect().left : Infinity) + 1;
        return {
            largeur: innerWidth, defilementInitial, dernier: texte(dernier),
            lignes, defile: barre.scrollWidth > barre.clientWidth, fondu: fonduAuDebut, finLisible,
        };
    });

    /* DISCRIMINANT 2 — LA MESURE PART DU DÉBUT DE LA BARRE, À 390 PX, ET
       LE BOUT DE LA BARRE EST « RÉINITIALISER ». Ferme « le fondu ou la
       fin ont été lus ailleurs qu'aux deux bouts ». */
    expect({ largeur: m.largeur, defilementInitial: m.defilementInitial, dernier: m.dernier }, 'bouts de la barre')
        .toEqual({ largeur: 390, defilementInitial: 0, dernier: 'Réinitialiser' });

    // --- L'ASSERTION CENTRALE ---
    expect({ lignes: m.lignes, defile: m.defile, fondu: m.fondu, finLisible: m.finLisible }, 'barre des filtres sur téléphone')
        .toEqual({ lignes: 1, defile: true, fondu: true, finLisible: true });
});
