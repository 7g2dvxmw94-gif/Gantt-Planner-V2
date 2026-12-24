/**
 * ============================================================
 *  send-invitation — VERSION FICHIER UNIQUE
 * ============================================================
 *  Fonctionnellement identique a la version modulaire, mais le
 *  modele d'email est integre : deployable par copier-coller dans
 *  le dashboard Supabase, sans CLI ni dossier _shared/.
 * ============================================================
 */

/* ────────────────────────────────────────────────────────────
   MARQUEUR DE VERSION — sert a verifier ce qui est reellement
   deploye. Cherche « v4-cors-reflectif » dans le code de la fonction
   sur le dashboard Supabase : s'il est absent, une ancienne version
   tourne encore et il faut recoller ce fichier.

   Historique :
     v1  version initiale
     v2  lecture d'environnement tolerante a la casse
     v3  cle base cherchee sous plusieurs noms + diagnostic
     v4  CORS reflectif (correction de « x-client-info is not allowed »)
   ──────────────────────────────────────────────────────────── */
const FN_VERSION = 'v4-cors-reflectif';

/**
 * Edge Function : send-invitation
 *
 * Envoie l'email d'invitation via Resend.
 *
 * ─────────────────────────────────────────────────────────────
 * PRINCIPE DE SÉCURITÉ
 * ─────────────────────────────────────────────────────────────
 * Le client n'envoie QUE le token de l'invitation. Ni destinataire,
 * ni sujet, ni contenu. Tout est reconstruit côté serveur depuis la
 * base.
 *
 * Sans cette règle, la fonction deviendrait un relais d'emails
 * ouvert : n'importe qui pourrait envoyer n'importe quel message à
 * n'importe quelle adresse depuis ton domaine — et ta réputation
 * d'expéditeur serait détruite en quelques heures.
 *
 * Contrôles effectués :
 *   1. L'appelant est authentifié (JWT valide)
 *   2. L'invitation existe et n'est ni acceptée ni expirée
 *   3. L'appelant est le propriétaire du projet OU l'émetteur de
 *      l'invitation
 *
 * ─────────────────────────────────────────────────────────────
 * AUCUN IMPORT DISTANT
 * ─────────────────────────────────────────────────────────────
 * On interroge PostgREST directement avec fetch au lieu du SDK
 * supabase-js. Deux avantages : démarrage à froid plus rapide, et
 * aucune dépendance à surveiller pour des failles.
 *
 * ─────────────────────────────────────────────────────────────
 * SECRETS REQUIS
 *   supabase secrets set ...
 * ─────────────────────────────────────────────────────────────
 *   RESEND_API_KEY              re_...
 *   RESEND_FROM                 "Gantly <invitations@tondomaine.fr>"
 *   SITE_URL                    https://.../Gantt-Planner-V2
 *   SITE_ORIGIN                 https://7g2dvxmw94-gif.github.io
 *   SUPABASE_URL                (fourni automatiquement)
 *   SUPABASE_SERVICE_ROLE_KEY   (fourni automatiquement)
 */

/* ---- Modele d'email integre (version fichier unique) ---- */

/**
 * Modèle d'email d'invitation — Gantly
 *
 * Aucune dépendance externe : du HTML inline, compatible avec les
 * clients de messagerie (Outlook, Gmail, Apple Mail) qui ne gèrent ni
 * les feuilles de style externes ni la plupart des sélecteurs CSS
 * modernes. D'où les styles en attribut et les tableaux de mise en page.
 */

interface InvitationEmailData {
    projectName: string;
    inviterName: string;
    inviterEmail: string;
    role: 'editor' | 'viewer' | string;
    inviteLink: string;
    expiresAt: string;   // ISO
    recipientEmail: string;
}

const ROLE_LABELS: Record<string, string> = {
    editor: 'Éditeur',
    viewer: 'Lecteur',
};

const ROLE_DESCRIPTIONS: Record<string, string> = {
    editor: 'Vous pourrez consulter et modifier le planning.',
    viewer: 'Vous pourrez consulter le planning en lecture seule.',
};

/** Échappe le HTML : les noms de projet et d'utilisateur sont saisis
 *  librement et finiraient sinon interprétés comme du balisage. */
function esc(value: string): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatDate(iso: string): string {
    try {
        return new Date(iso).toLocaleDateString('fr-FR', {
            day: 'numeric', month: 'long', year: 'numeric',
        });
    } catch {
        return iso;
    }
}

function buildSubject(data: InvitationEmailData): string {
    const who = data.inviterName?.trim() || data.inviterEmail;
    return `${who} vous invite sur le projet « ${data.projectName} »`;
}

/** Version texte : indispensable, certains clients bloquent le HTML et
 *  son absence pénalise fortement la délivrabilité (score anti-spam). */
function buildText(data: InvitationEmailData): string {
    const who = data.inviterName?.trim() || data.inviterEmail;
    const roleLabel = ROLE_LABELS[data.role] ?? data.role;

    return [
        `Bonjour,`,
        ``,
        `${who} vous invite à collaborer sur le projet « ${data.projectName} » dans Gantly.`,
        ``,
        `Votre rôle : ${roleLabel}`,
        `${ROLE_DESCRIPTIONS[data.role] ?? ''}`,
        ``,
        `Pour accepter, ouvrez ce lien :`,
        data.inviteLink,
        ``,
        `Cette invitation est nominative : elle ne fonctionne qu'avec l'adresse`,
        `${data.recipientEmail}. Elle expire le ${formatDate(data.expiresAt)}.`,
        ``,
        `Si vous n'attendiez pas cette invitation, ignorez simplement ce message.`,
        ``,
        `— Gantly`,
    ].join('\n');
}

function buildHtml(data: InvitationEmailData): string {
    const who = esc(data.inviterName?.trim() || data.inviterEmail);
    const roleLabel = esc(ROLE_LABELS[data.role] ?? data.role);
    const roleDesc = esc(ROLE_DESCRIPTIONS[data.role] ?? '');

    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invitation Gantly</title>
</head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:32px 16px;">
<tr><td align="center">

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e4e6ea;">

  <tr>
    <td style="padding:28px 32px 20px;border-bottom:1px solid #eef0f3;">
      <span style="font-size:20px;font-weight:700;color:#1a1f36;letter-spacing:-0.3px;">Gantly</span>
    </td>
  </tr>

  <tr>
    <td style="padding:28px 32px 8px;">
      <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#3c4257;">Bonjour,</p>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.55;color:#3c4257;">
        <strong>${who}</strong> vous invite à collaborer sur le projet
        <strong>&laquo;&nbsp;${esc(data.projectName)}&nbsp;&raquo;</strong>.
      </p>

      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f7f8fa;border-radius:8px;width:100%;">
        <tr><td style="padding:14px 16px;">
          <p style="margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:0.5px;color:#8792a2;">Votre rôle</p>
          <p style="margin:0;font-size:15px;font-weight:600;color:#1a1f36;">${roleLabel}</p>
          <p style="margin:4px 0 0;font-size:13px;color:#697386;">${roleDesc}</p>
        </td></tr>
      </table>
    </td>
  </tr>

  <tr>
    <td align="center" style="padding:0 32px 28px;">
      <a href="${esc(data.inviteLink)}"
         style="display:inline-block;background:#3d5afe;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:13px 28px;border-radius:8px;">
        Accepter l'invitation
      </a>
    </td>
  </tr>

  <tr>
    <td style="padding:0 32px 28px;">
      <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#697386;">
        Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :
      </p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#8792a2;word-break:break-all;">
        ${esc(data.inviteLink)}
      </p>
    </td>
  </tr>

  <tr>
    <td style="padding:18px 32px;background:#fafbfc;border-top:1px solid #eef0f3;">
      <p style="margin:0 0 6px;font-size:12px;line-height:1.5;color:#8792a2;">
        Cette invitation est nominative : elle ne fonctionne qu'avec l'adresse
        <strong style="color:#697386;">${esc(data.recipientEmail)}</strong>.
        Elle expire le ${esc(formatDate(data.expiresAt))}.
      </p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#8792a2;">
        Si vous n'attendiez pas cette invitation, ignorez simplement ce message.
      </p>
    </td>
  </tr>

</table>

<p style="margin:16px 0 0;font-size:11px;color:#a3acb9;">Envoyé par Gantly</p>

</td></tr>
</table>
</body>
</html>`;
}


/** Lit une variable d'environnement en tolerant la casse.
 *
 *  Selon l'endroit ou le secret est enregistre, Supabase impose parfois
 *  un nom en minuscules (« Name can only contain lowercased letters,
 *  digits and underscore »). Or Deno.env est sensible a la casse : un
 *  secret nomme « resend_api_key » serait invisible pour
 *  env('RESEND_API_KEY').
 *
 *  On essaie donc les deux formes, ce qui evite un echec silencieux
 *  au deploiement. */
function env(name: string): string | undefined {
    return Deno.env.get(name)
        ?? Deno.env.get(name.toUpperCase())
        ?? Deno.env.get(name.toLowerCase());
}

const SUPABASE_URL      = env('SUPABASE_URL') ?? '';
/* Clé privilégiée d'accès à la base.
 *
 * Supabase a fait évoluer son format de clés (« sb_secret_... » et
 * « publishable » remplacent progressivement service_role / anon).
 * Le nom de la variable injectée automatiquement peut donc varier
 * selon la génération du projet. On essaie les noms plausibles plutôt
 * que d'échouer sur un seul. */
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY')
                 ?? env('SUPABASE_SECRET_KEY')
                 ?? env('SB_SECRET_KEY')
                 ?? env('SUPABASE_SERVICE_KEY')
                 ?? '';
const RESEND_API_KEY    = env('RESEND_API_KEY') ?? '';
const RESEND_FROM       = env('RESEND_FROM') ?? '';
const SITE_URL          = (env('SITE_URL') ?? '').replace(/\/+$/, '');
const SITE_ORIGIN       = env('SITE_ORIGIN')
                          ?? (SITE_URL ? new URL(SITE_URL).origin : '*');

/* En-tetes autorises par defaut.
 *
 * CORRECTIF : la liste precedente ne contenait que « authorization,
 * content-type ». Or supabase.functions.invoke() ajoute
 * automatiquement « x-client-info » (et selon les versions « apikey »
 * ou « x-supabase-api-version »). La requete preliminaire echouait donc :
 *
 *   Request header field x-client-info is not allowed by
 *   Access-Control-Allow-Headers in preflight response
 *
 * On renvoie desormais les en-tetes que le navigateur declare vouloir
 * envoyer, ce qui reste valide si le SDK Supabase en ajoute d'autres
 * a l'avenir. Repli sur la liste connue si l'en-tete est absent. */
const DEFAULT_ALLOWED_HEADERS =
    'authorization, x-client-info, apikey, content-type, x-supabase-api-version';

function corsHeaders(req: Request): Record<string, string> {
    const requested = req.headers.get('Access-Control-Request-Headers');
    return {
        'Access-Control-Allow-Origin':  SITE_ORIGIN,
        'Access-Control-Allow-Headers': requested || DEFAULT_ALLOWED_HEADERS,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Max-Age':       '86400',
        'Vary':                         'Origin, Access-Control-Request-Headers',
    };
}

interface InvitationRow {
    id: string;
    email: string;
    role: string;
    expires_at: string;
    accepted_at: string | null;
    invited_by: string;
    project_id: string;
}

function json(req: Request, body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
    });
}

function fail(req: Request, message: string, status: number): Response {
    return json(req, { error: message }, status);
}

/** Requête PostgREST avec la clé service (contourne la RLS). */
async function db<T>(path: string): Promise<T> {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        headers: {
            apikey:        SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            Accept:        'application/json',
        },
    });
    if (!res.ok) {
        throw new Error(`PostgREST ${res.status}: ${await res.text()}`);
    }
    return await res.json() as T;
}

console.info(`[send-invitation] demarrage ${FN_VERSION}`);

Deno.serve(async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: corsHeaders(req) });
    if (req.method !== 'POST')    return fail(req, 'Method Not Allowed', 405);

    // Vérifier la configuration avant tout : une erreur de secret doit
    // être visible dans les logs, pas silencieuse.
    if (!RESEND_API_KEY || !RESEND_FROM) {
        console.error('[send-invitation] RESEND_API_KEY ou RESEND_FROM manquant');
        return fail(req, "L'envoi d'emails n'est pas configuré côté serveur.", 500);
    }
    if (!SITE_URL) {
        console.error('[send-invitation] SITE_URL manquant');
        return fail(req, 'Configuration serveur incomplète.', 500);
    }
    if (!SERVICE_KEY || !SUPABASE_URL) {
        /* Diagnostic : on journalise les NOMS des variables disponibles,
           jamais leurs valeurs. Sans cela, une variable renommee par
           Supabase produit un echec opaque tres difficile a diagnostiquer. */
        let dispo = '(illisible)';
        try {
            dispo = Object.keys(Deno.env.toObject()).sort().join(', ');
        } catch { /* permission env non accordee */ }
        console.error(
            '[send-invitation] cle base introuvable. Noms cherches : ' +
            'SUPABASE_SERVICE_ROLE_KEY, SUPABASE_SECRET_KEY, SB_SECRET_KEY, ' +
            'SUPABASE_SERVICE_KEY. Variables presentes : ' + dispo,
        );
        return fail(req, "La cle d'acces a la base n'est pas configuree.", 500);
    }

    try {
        // ── 1. Authentifier l'appelant ────────────────────────
        const authHeader = req.headers.get('Authorization') ?? '';
        if (!authHeader.startsWith('Bearer ')) return fail(req, 'Non authentifié', 401);

        const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
            headers: { apikey: SERVICE_KEY, Authorization: authHeader },
        });
        if (!userRes.ok) return fail(req, 'Non authentifié', 401);

        const user = await userRes.json() as { id?: string };
        if (!user?.id) return fail(req, 'Non authentifié', 401);

        // ── 2. Lire le token depuis le corps ──────────────────
        const body = await req.json().catch(() => ({})) as { token?: string };
        const token = body.token?.trim();
        if (!token || token.length < 32) return fail(req, 'Token invalide', 400);

        // ── 3. Charger l'invitation ───────────────────────────
        const rows = await db<InvitationRow[]>(
            `invitations?token=eq.${encodeURIComponent(token)}` +
            `&select=id,email,role,expires_at,accepted_at,invited_by,project_id&limit=1`,
        );
        const inv = rows[0];
        if (!inv)                   return fail(req, 'Invitation introuvable', 404);
        if (inv.accepted_at)        return fail(req, 'Cette invitation a déjà été utilisée.', 409);
        if (new Date(inv.expires_at) < new Date()) {
            return fail(req, 'Cette invitation a expiré.', 409);
        }

        // ── 4. Charger le projet et vérifier les droits ───────
        const projects = await db<{ name: string; owner_id: string }[]>(
            `projects?id=eq.${inv.project_id}&select=name,owner_id&limit=1`,
        );
        const project = projects[0];
        if (!project) return fail(req, 'Projet introuvable', 404);

        const autorise = project.owner_id === user.id || inv.invited_by === user.id;
        if (!autorise) {
            // Ne pas révéler l'existence de l'invitation à un tiers.
            return fail(req, 'Action non autorisée.', 403);
        }

        // ── 5. Informations sur l'émetteur ────────────────────
        const inviters = await db<{ full_name: string | null; email: string }[]>(
            `profiles?id=eq.${inv.invited_by}&select=full_name,email&limit=1`,
        );
        const inviter = inviters[0];

        // ── 6. Composer l'email ───────────────────────────────
        const data: InvitationEmailData = {
            projectName:    project.name,
            inviterName:    inviter?.full_name ?? '',
            inviterEmail:   inviter?.email ?? '',
            role:           inv.role,
            inviteLink:     `${SITE_URL}/invite.html?token=${encodeURIComponent(token)}`,
            expiresAt:      inv.expires_at,
            recipientEmail: inv.email,
        };

        // ── 7. Envoyer via Resend ─────────────────────────────
        const sendRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization:  `Bearer ${RESEND_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from:     RESEND_FROM,
                to:       [inv.email],
                subject:  buildSubject(data),
                html:     buildHtml(data),
                text:     buildText(data),
                reply_to: inviter?.email || undefined,
            }),
        });

        if (!sendRes.ok) {
            const detail = await sendRes.text();
            console.error('[send-invitation] Resend', sendRes.status, detail);
            // Message généraliste au client : la réponse de Resend peut
            // contenir des éléments de configuration interne.
            return fail(req, "L'email n'a pas pu être envoyé. Le lien reste utilisable.", 502);
        }

        const sent = await sendRes.json() as { id?: string };
        console.log(`[send-invitation] envoyé à ${inv.email} (resend id ${sent.id})`);

        return json(req, { sent: true, to: inv.email });

    } catch (err) {
        console.error('[send-invitation]', err);
        return fail(req, "Une erreur est survenue lors de l'envoi.", 500);
    }
});
