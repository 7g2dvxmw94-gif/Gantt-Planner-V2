import { test, expect } from '../fixtures.js';
import { waitForAppReady } from '../helpers.js';
import { trackProject } from '../cleanup.js';

/* Calendrier par projet, C4 : la BASE donne un calendrier à tout projet
 * qui naît.
 *
 * LE BESOIN : C3 fait écrire le calendrier par le client, après la RPC
 * upsert_project. Un projet inséré autrement — un client antérieur à C3
 * encore ouvert dans un onglet, un appel direct de la RPC — naissait avec
 * projects.calendar à NULL : il suivait alors le calendrier du compte de
 * CHAQUE membre qui le lisait, exactement ce que C0 voulait finir.
 *
 * LA RÈGLE : la colonne a pour défaut le calendrier par défaut de
 * l'application (lundi-vendredi, fériés français, ni Alsace-Moselle ni
 * férié propre) — la valeur de defaultCalendar() normalisée. Les projets
 * existants à NULL le reçoivent aussi.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « la base donne un calendrier au projet inséré par la RPC ».
 * Les discriminants passent. */

test('un projet inséré par la RPC upsert_project naît avec un calendrier', async ({ page }) => {
    const nom = `E2E CalDefautBase ${Date.now()}`;
    await page.goto('index.html');
    await waitForAppReady(page);

    const r = await page.evaluate(async (nom) => {
        const { supabase } = await import(new URL('js/supabase-client.js', document.baseURI).href);
        const { data: { user } } = await supabase.auth.getUser();
        const id = crypto.randomUUID();
        const ecrit = await supabase.rpc('upsert_project', {
            p_id: id, p_owner_id: user.id, p_name: nom, p_description: '',
            p_start_date: null, p_end_date: null, p_budget: 0, p_budget_used: 0,
            p_color: null, p_zoom_level: 'week',
        });
        const { data, error } = await supabase.from('projects').select('name, calendar').eq('id', id);
        return {
            id,
            erreurs: [ecrit.error?.message || null, error?.message || null],
            lignes: (data || []).map(l => l.name === nom ? 'nom attendu' : 'autre nom'),
            calendrier: data?.[0]?.calendar ?? null,
        };
    }, nom);
    trackProject(page, r.id);

    /* DISCRIMINANT — LA RPC A ÉCRIT LA LIGNE, ET ELLE SE RELIT. Ferme « le
       projet n'a pas été créé » : un calendrier absent ne prouverait rien. */
    expect(r.erreurs, 'RPC et lecture sans erreur').toEqual([null, null]);
    expect(r.lignes, 'une ligne, le projet inséré').toEqual(['nom attendu']);

    // --- L'ASSERTION CENTRALE ---
    expect(r.calendrier, 'la base donne un calendrier au projet inséré par la RPC').not.toBeNull();
    expect(r.calendrier, 'le calendrier par défaut de l\'application').toEqual({
        workingDays: [1, 2, 3, 4, 5], holidays: [], useFrenchHolidays: true, alsaceMoselle: false,
    });
});
