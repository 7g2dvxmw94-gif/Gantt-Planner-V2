/* ========================================
   AUTH SERVICE
   Gestion de l'authentification Supabase
   ======================================== */

import { supabase } from './supabase-client.js';

/* Calcule le base URL correct même en sous-dossier (ex: GitHub Pages /Gantt-Planner-V2/) */
function getBaseUrl() {
    const { origin, pathname } = window.location;
    const dir = pathname.substring(0, pathname.lastIndexOf('/'));
    return origin + dir;
}

/* L'UTILISATEUR VÉRIFIÉ UNE FOIS PAR SESSION.
   supabase.auth.getUser() redemande l'utilisateur au serveur
   (GET /auth/v1/user) à chaque appel : jusqu'à 4,5 s mesurés en
   intégration continue. Le store l'appelait avant ses écritures, et
   app-session.js à chaque modification du projet. La base vérifie de
   toute façon le jeton à chaque requête, par ses règles d'accès : ces
   vérifications répétées ne protégeaient rien et retardaient chaque
   enregistrement.
   Désormais, le serveur confirme l'utilisateur une fois ; les appels
   simultanés du démarrage partagent cette vérification. Ensuite,
   l'utilisateur est relu dans la session locale, sans réseau, tant
   qu'elle porte le même identifiant. La vérification est oubliée à la
   déconnexion ou au changement de compte. */
let _idVerifie = null;
let _verificationEnCours = null;

supabase.auth.onAuthStateChange((evenement, session) => {
    if (evenement === 'SIGNED_OUT' || !session || session.user?.id !== _idVerifie) _idVerifie = null;
});

export const auth = {

    /* ---- Récupérer la session courante ---- */
    async getSession() {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) console.error('[auth] getSession:', error);
        return session;
    },

    /* ---- Récupérer l'utilisateur courant (vérifié une fois, voir plus haut) ---- */
    async getUser() {
        if (_idVerifie) {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user?.id === _idVerifie) return session.user;
            _idVerifie = null;
        }
        if (!_verificationEnCours) {
            _verificationEnCours = supabase.auth.getUser()
                .then(({ data: { user }, error }) => {
                    if (error) console.error('[auth] getUser:', error);
                    _idVerifie = user?.id ?? null;
                    return user;
                })
                .finally(() => { _verificationEnCours = null; });
        }
        return _verificationEnCours;
    },

    /* ---- Récupérer le profil Supabase (table profiles) ---- */
    async getProfile(userId) {
        const { data, error } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .single();
        if (error) console.error('[auth] getProfile:', error);
        return data;
    },

    /* ---- Connexion email / mot de passe ---- */
    async signIn(email, password) {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        return data;
    },

    /* ---- Inscription email / mot de passe ---- */
    async signUp(email, password, fullName) {
        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: { full_name: fullName },
                emailRedirectTo: `${getBaseUrl()}/auth.html?confirmed=1`,
            },
        });
        if (error) throw error;
        return data;
    },

    /* ---- OAuth Google ---- */
    async signInWithGoogle() {
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: `${getBaseUrl()}/index.html`,
                queryParams: { access_type: 'offline', prompt: 'consent' },
            },
        });
        if (error) throw error;
    },

    /* ---- OAuth Apple ---- */
    async signInWithApple() {
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'apple',
            options: {
                redirectTo: `${getBaseUrl()}/index.html`,
            },
        });
        if (error) throw error;
    },

    /* ---- Mot de passe oublié ---- */
    async resetPassword(email) {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: `${getBaseUrl()}/auth.html?reset=1`,
        });
        if (error) throw error;
    },

    /* ---- Nouveau mot de passe (session de récupération ou connecté) ---- */
    async updatePassword(password) {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
    },

    /* ---- Déconnexion ---- */
    async signOut() {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        /* Oublier le dernier compte utilise : la prochaine connexion
           declenchera systematiquement purgeForeignLocalData() dans
           store.js, ce qui evite qu'un compte herite des donnees
           locales du precedent (cause des erreurs 403 sur "tasks"). */
        localStorage.removeItem('gantt_last_user_id');
        window.location.href = 'auth.html';
    },

    /* ---- Écouter les changements de session ---- */
    onAuthStateChange(callback) {
        return supabase.auth.onAuthStateChange((event, session) => {
            callback(event, session);
        });
    },

    /* ---- Mettre à jour le profil ---- */
    async updateProfile(updates) {
        const user = await this.getUser();
        if (!user) throw new Error('Non connecté');

        const { data, error } = await supabase
            .from('profiles')
            .update({ ...updates, updated_at: new Date().toISOString() })
            .eq('id', user.id)
            .select()
            .single();
        if (error) throw error;
        return data;
    },

    /* ---- Vérifier si l'utilisateur est connecté, sinon rediriger ---- */
    async requireAuth() {
        const session = await this.getSession();
        if (!session) {
            window.location.href = 'auth.html';
            return null;
        }
        return session;
    },
};
