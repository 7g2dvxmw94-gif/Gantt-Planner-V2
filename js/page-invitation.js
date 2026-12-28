/* Script de la page d'invitation (invite.html).
   Il etait ecrit en ligne dans la page ; il vit ici pour que la page
   puisse declarer une CSP qui refuse tout script en ligne, comme
   index.html (e2e/tests/csp-pages-connexion-invitation.spec.js). */

import { collaboration } from './collaboration.js';
import { auth } from './auth.js';
import { supabase } from './supabase-client.js';

const params = new URLSearchParams(window.location.search);
const token = params.get('token');

function show(id) {
    ['loadingState', 'inviteState', 'successState', 'errorState', 'loginState'].forEach(s => {
        document.getElementById(s).style.display = s === id ? 'block' : 'none';
    });
}

async function init() {
    if (!token) {
        show('errorState');
        document.getElementById('errorMessage').textContent = 'Lien d\'invitation invalide.';
        return;
    }

    show('loadingState');

    /* Lecture via la RPC get_invitation_by_token (migration 021).
       La table invitations n'est plus lisible directement : la
       politique USING(true) exposait TOUS les tokens et emails de
       TOUS les clients. La RPC ne renvoie que l'utile, sans le
       project_id ni le token.

       Effet de bord corrige : l'ancien select('*, projects(name)')
       renvoyait toujours null pour le nom du projet, car la RLS sur
       projects exige d'etre deja membre. L'ecran affichait donc le
       libelle de repli « Projet ». La RPC, en SECURITY DEFINER,
       renvoie le vrai nom. */
    const { data: inv, error } = await supabase.rpc(
        'get_invitation_by_token',
        { p_token: token }
    );

    if (error || !inv) {
        show('errorState');
        return;
    }

    if (inv.error) {
        show('errorState');
        const messages = {
            expired:          'Cette invitation a expiré.',
            already_accepted: 'Cette invitation a déjà été utilisée.',
            not_found:        'Cette invitation est introuvable.',
            invalid:          'Lien d\'invitation invalide.',
        };
        document.getElementById('errorMessage').textContent =
            messages[inv.error] || 'Cette invitation n\'est plus valide.';
        return;
    }

    // Show invitation details
    document.getElementById('projectName').textContent = inv.project_name;

    /* L'invitation est desormais nominative : accept_invitation refuse
       si l'utilisateur connecte n'a pas cette adresse. On l'affiche
       donc en clair pour eviter toute confusion.
       En texte, jamais en HTML : l'adresse est choisie par celui qui
       invite, et invite_to_project laisse passer les chevrons. Inseree
       par insertAdjacentHTML, elle faisait interpreter du balisage a
       qui ouvrait le lien. */
    const destinataire = document.createElement('p');
    destinataire.style.cssText = 'font-size:.85rem;opacity:.7;margin:.4rem 0 0';
    const adresse = document.createElement('strong');
    adresse.textContent = inv.email;
    destinataire.append('Invitation destinée à ', adresse);
    document.getElementById('projectName').after(destinataire);

    const roleLabels = { editor: 'Éditeur', viewer: 'Lecteur', owner: 'Propriétaire' };
    const roleEl = document.getElementById('roleBadge');
    roleEl.textContent = roleLabels[inv.role] || inv.role;
    roleEl.className = `role-badge ${inv.role}`;

    // Update register link with redirect
    const registerLink = document.getElementById('registerLink');
    registerLink.href = `auth.html?view=register`
        + `&email=${encodeURIComponent(inv.email)}`
        + `&redirect=${encodeURIComponent(window.location.href)}`;

    // Check if user is logged in
    const user = await auth.getUser();
    if (!user) {
        show('loginState');
        const currentUrl = encodeURIComponent(window.location.href);
        document.getElementById('loginLink').href = `auth.html?redirect=${currentUrl}`;
        document.getElementById('registerLink2').href = `auth.html?view=register&redirect=${currentUrl}`;
        return;
    }

    show('inviteState');

    document.getElementById('acceptBtn').addEventListener('click', async () => {
        const btn = document.getElementById('acceptBtn');
        btn.disabled = true;
        btn.innerHTML = '<div style="width:16px;height:16px;border:2px solid rgba(255,255,255,0.4);border-top-color:white;border-radius:50%;animation:spin 0.8s linear infinite;"></div> Acceptation...';

        try {
            await collaboration.acceptInvitation(token);
            show('successState');
        } catch (err) {
            btn.disabled = false;
            btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> Accepter l\'invitation';
            /* En texte : le refus de accept_invitation reprend l'adresse
               de l'invitation (« Cette invitation est destinee a … »). */
            const alerte = document.createElement('div');
            alerte.className = 'alert alert-error';
            alerte.textContent = err.message || 'Une erreur est survenue.';
            document.querySelector('#inviteState').prepend(alerte);
        }
    });

    document.getElementById('declineBtn').addEventListener('click', () => {
        window.location.href = 'index.html';
    });
}

init();
