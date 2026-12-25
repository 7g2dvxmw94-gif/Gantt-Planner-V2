import { test, expect } from '../fixtures.js';
import { createProject, deleteActiveProject, waitForAppReady } from '../helpers.js';

/* Page d'invitation : l'adresse de l'invitation s'affiche comme du texte.
 *
 * LE DÉFAUT (relevé le 25/12/2026) : invite.html insère l'adresse de
 * l'invitation par insertAdjacentHTML, à deux endroits :
 *   - à l'ouverture du lien, « Invitation destinée à
 *     <strong>${inv.email}</strong> », avec l'adresse que renvoie
 *     get_invitation_by_token ;
 *   - au refus de l'acceptation, le message de accept_invitation
 *     (« Cette invitation est destinée à %. Connectez-vous avec cette
 *     adresse. »), qui reprend la même adresse.
 * L'adresse est choisie par celui qui crée l'invitation, et tout compte
 * peut créer un projet et inviter. invite_to_project ne refuse que les
 * espaces et un second @ (^[^@\s]+@[^@\s]+\.[^@\s]+$) : les chevrons
 * passent. Un lien d'invitation, sur le domaine de Gantly, fait donc
 * interpréter du balisage dans le navigateur de qui l'ouvre, là où se
 * trouve sa session.
 *
 * Le test se garde d'écrire une charge active : montrer que l'adresse
 * n'arrive pas intacte suffit à établir le défaut, et échapper traite les
 * deux conséquences. La balise de l'adresse, <moa>, n'existe pas en HTML :
 * le navigateur en fait un élément vide de sens, et le texte la perd.
 *
 * LE MONTAGE, avec le seul compte de test : il crée un projet et, par la
 * RPC invite_to_project, une invitation à une adresse fictive (aucun
 * e-mail ne part). Il ouvre le lien d'invitation dans un second onglet,
 * qui partage la session, puis clique « Accepter » : l'adresse du compte
 * n'est pas celle de l'invitation, accept_invitation refuse, et rien
 * n'est écrit. Le projet, supprimé en fin de test depuis le premier
 * onglet, emporte l'invitation (ON DELETE CASCADE).
 *
 * DEUX PORTEURS, car ils empruntent des chemins différents : l'en-tête
 * vient de get_invitation_by_token, l'alerte du message d'erreur de
 * accept_invitation. Corriger l'un sans l'autre laisserait le défaut en
 * place.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale : l'en-tête et l'alerte ont perdu « <moa> », et la page compte
 * deux éléments moa. Les discriminants passent. */

const REFUS = 'Cette invitation est destinée à ';

test('la page d\'invitation affiche l\'adresse de l\'invitation comme du texte', async ({ page }) => {
    const s = Date.now();
    const adresse = `e2e-<moa>-${s}@example.com`;
    const nomProjet = `E2E InvitationEchap ${s}`;

    await page.goto('index.html');
    await waitForAppReady(page);
    await createProject(page, nomProjet);

    // Une invitation en attente, par la RPC : aucun e-mail ne part.
    const invitation = await page.evaluate(async (adresse) => {
        const base = document.baseURI;
        const { supabase } = await import(new URL('js/supabase-client.js', base).href);
        const { store } = await import(new URL('js/store.js', base).href);
        await store.attendreEcritures();
        const { data, error } = await supabase.rpc('invite_to_project', {
            p_project_id: store.getActiveProject().id, p_email: adresse, p_role: 'viewer',
        });
        const relue = data?.token
            ? (await supabase.rpc('get_invitation_by_token', { p_token: data.token })).data
            : null;
        return {
            type: data?.type ?? null, token: data?.token ?? null,
            erreur: error?.message ?? null, adresseRelue: relue?.email ?? null,
        };
    }, adresse);

    /* DISCRIMINANT 1 — LA BASE ACCEPTE L'ADRESSE ET LA RENVOIE ENTIÈRE à
       la page d'invitation. Ferme « l'adresse est refusée ou altérée avant
       la page » : une mutilation constatée plus bas sera imputable au rendu
       de la page. Passe avant comme après. */
    expect({ type: invitation.type, erreur: invitation.erreur, adresseRelue: invitation.adresseRelue },
        'invitation créée, adresse relue par get_invitation_by_token').toEqual({
        type: 'invited', erreur: null, adresseRelue: adresse,
    });

    const onglet = await page.context().newPage();
    await onglet.goto(`invite.html?token=${encodeURIComponent(invitation.token)}`);

    /* DISCRIMINANT 2 — LA PAGE MONTRE CETTE INVITATION au compte connecté :
       le nom du projet (écrit par textContent), le bouton « Accepter », et
       la ligne du destinataire. Ferme « la page montre une erreur ou
       l'écran de connexion, et l'adresse n'y est pas lue ». Passe avant
       comme après. */
    await expect(onglet.locator('#projectName')).toHaveText(nomProjet, { timeout: 15_000 });
    await expect(onglet.locator('#acceptBtn')).toBeVisible();
    const destinataire = onglet.locator('#inviteState p', { hasText: 'Invitation destinée à' });
    await expect(destinataire).toHaveCount(1);
    const entete = await destinataire.locator('strong').textContent();

    await onglet.locator('#acceptBtn').click();
    const alerte = onglet.locator('#inviteState .alert-error');
    await expect(alerte).toBeVisible({ timeout: 15_000 });
    const texteAlerte = await alerte.textContent();

    /* DISCRIMINANT 3 — L'ALERTE EST CELLE DU REFUS NOMINATIF, le seul
       message qui reprend l'adresse. Ferme « l'alerte dit autre chose
       (invitation introuvable, session absente) et l'adresse n'a pas à y
       figurer ». Passe avant comme après. */
    expect(texteAlerte.startsWith(REFUS), `refus nominatif (alerte : « ${texteAlerte} »)`).toBe(true);

    const balises = await onglet.locator('moa').count();

    // --- L'ASSERTION CENTRALE ---
    expect({ entete, alerte: texteAlerte.includes(adresse), balises },
        `l'adresse s'affiche comme du texte (alerte : « ${texteAlerte} »)`).toEqual({
        entete: adresse, alerte: true, balises: 0,
    });

    await onglet.close();
    await deleteActiveProject(page);
});
