/* Script de la page de connexion (auth.html).
   Il etait ecrit en ligne dans la page ; il vit ici pour que la page
   puisse declarer une CSP qui refuse tout script en ligne, comme
   index.html (e2e/tests/csp-pages-connexion-invitation.spec.js). */

import { auth } from './auth.js';

const $ = id => document.getElementById(id);

const views = ['viewLogin', 'viewRegister', 'viewReset', 'viewConfirm', 'viewNewPassword'];
function showView(viewId) {
    views.forEach(v => $(v).style.display = 'none');
    $(viewId).style.display = 'block';
    hideAlert();
}
function showAlert(msg, type = 'error') {
    const box = $('alertBox');
    box.textContent = msg;
    box.className = `alert ${type} show`;
}
function hideAlert() { $('alertBox').className = 'alert'; }
function setLoading(btnId, loading) {
    const btn = $(btnId);
    btn.classList.toggle('loading', loading);
    btn.disabled = loading;
}

(async () => {
    const params = new URLSearchParams(window.location.search);

    /* Destination apres authentification. Sans cela, un invite arrivait
       toujours sur index.html au lieu de revenir a son invitation, et
       devait retrouver l'email d'invitation pour recommencer.
       On n'accepte qu'une URL relative au meme site : une redirection
       ouverte vers un domaine tiers serait exploitable en hameconnage.
       L'origine ne suffit pas : un chemin qui commence par « // »
       (« /.//domaine/ », « /%2e//domaine/ ») passe ce controle, et le
       navigateur le relit comme une adresse vers un autre domaine. On
       garde donc l'adresse complete, et seulement sous le dossier de
       l'outil. */
    const wanted = params.get('redirect') || '';
    let destination = 'index.html';
    if (wanted) {
        try {
            const u = new URL(wanted, window.location.origin);
            const dossier = window.location.pathname.replace(/[^/]*$/, '');
            if (u.origin === window.location.origin && u.pathname.startsWith(dossier)) {
                destination = u.href;
            }
        } catch { /* URL invalide : on garde index.html */ }
    }
    window.__authRedirect = destination;

    const session = await auth.getSession();

    /* Arrivee par le lien « mot de passe oublie » (auth.resetPassword,
       redirectTo auth.html?reset=1) : le lien ouvre une session de
       recuperation. Sans ce formulaire, la page renvoyait aussitot
       vers l'outil et le mot de passe ne changeait jamais
       (signale le 20/11/2026). */
    if (params.get('reset') === '1') {
        if (session) { showView('viewNewPassword'); $('newPassword').focus(); return; }
        showView('viewReset');
        showAlert('Ce lien a expiré ou a déjà servi. Demandez-en un nouveau ci-dessous.', 'error');
        return;
    }

    if (session) { window.location.href = destination; return; }

    /* Retour après une déconnexion pour inactivité (js/inactivite.js) :
       le dire, une fois. */
    let inactivite = false;
    try {
        inactivite = sessionStorage.getItem('gp.deconnexionInactivite') === '1';
        sessionStorage.removeItem('gp.deconnexionInactivite');
    } catch { /* stockage indisponible */ }
    if (inactivite) {
        showView('viewLogin');
        showAlert('Vous avez été déconnecté après 30 minutes d\'inactivité. Reconnectez-vous pour continuer.', 'info');
    }

    if (params.get('confirmed') === '1') {
        showView('viewLogin');
        showAlert('Email confirmé ! Vous pouvez vous connecter.', 'success');
    }

    /* Ouvrir directement le formulaire demande (?view=register) */
    if (params.get('view') === 'register') showView('viewRegister');

    /* Preremplir l'adresse quand elle est connue (lien d'invitation) */
    const presetEmail = params.get('email');
    if (presetEmail) {
        const rEmail = document.getElementById('registerEmail');
        const lEmail = document.getElementById('loginEmail');
        if (rEmail) rEmail.value = presetEmail;
        if (lEmail) lEmail.value = presetEmail;
    }
})();

$('goRegister').onclick         = () => showView('viewRegister');
$('goLogin').onclick            = () => showView('viewLogin');
$('btnForgot').onclick          = () => showView('viewReset');
$('goLoginFromReset').onclick   = () => showView('viewLogin');
$('goLoginFromConfirm').onclick = () => showView('viewLogin');

$('formLogin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email    = $('loginEmail').value.trim();
    const password = $('loginPassword').value;
    if (!email || !password) return;
    setLoading('btnLogin', true);
    hideAlert();
    try {
        await auth.signIn(email, password);
        window.location.href = window.__authRedirect || 'index.html';
    } catch (err) {
        showAlert(err.message === 'Invalid login credentials' ? 'Email ou mot de passe incorrect.' : err.message);
    } finally { setLoading('btnLogin', false); }
});

$('formRegister').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name     = $('registerName').value.trim();
    const email    = $('registerEmail').value.trim();
    const password = $('registerPassword').value;
    if (!name || !email || !password) return;
    if (password.length < 8) { showAlert('Le mot de passe doit contenir au moins 8 caractères.'); return; }
    setLoading('btnRegister', true);
    hideAlert();
    try {
        await auth.signUp(email, password, name);
        showView('viewConfirm');
    } catch (err) { showAlert(err.message); }
    finally { setLoading('btnRegister', false); }
});

$('formNewPassword').addEventListener('submit', async (e) => {
    e.preventDefault();
    const motDePasse = $('newPassword').value;
    const confirmation = $('newPasswordConfirm').value;
    hideAlert();
    if (motDePasse.length < 8) { showAlert('Le mot de passe doit contenir au moins 8 caractères.'); return; }
    if (motDePasse !== confirmation) { showAlert('Les deux mots de passe doivent être identiques.'); return; }
    setLoading('btnNewPassword', true);
    try {
        await auth.updatePassword(motDePasse);
        showAlert('Mot de passe enregistré. Ouverture de l\'outil…', 'success');
        setTimeout(() => { window.location.href = window.__authRedirect || 'index.html'; }, 1200);
    } catch (err) {
        showAlert(err.message);
        setLoading('btnNewPassword', false);
    }
});

$('formReset').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('resetEmail').value.trim();
    if (!email) return;
    setLoading('btnReset', true);
    hideAlert();
    try {
        await auth.resetPassword(email);
        $('confirmText').textContent = `Un email de réinitialisation a été envoyé à ${email}.`;
        showView('viewConfirm');
    } catch (err) { showAlert(err.message); }
    finally { setLoading('btnReset', false); }
});

/* Œil des mots de passe : affiche ou masque la saisie. Le nom
   accessible reste « Afficher le mot de passe » ; l'état passe par
   aria-pressed (bouton bascule). */
document.querySelectorAll('.oeil').forEach((bouton) => {
    bouton.addEventListener('click', () => {
        const champ = $(bouton.getAttribute('aria-controls'));
        const afficher = champ.type === 'password';
        champ.type = afficher ? 'text' : 'password';
        bouton.setAttribute('aria-pressed', String(afficher));
    });
});
