import { readFileSync } from 'node:fs';
import { test, expect } from '../fixtures.js';

/* Sécurité, S3 : un visiteur SANS SESSION n'exécute pas les fonctions de
 * la base.
 *
 * LE DÉFAUT (mesuré dans la base le 08/12/2026) : 34 des 36 fonctions du
 * schéma public sont exécutables par le rôle `anon` — celui
 * de n'importe qui muni de la clé publique, qui est dans le dépôt.
 * Exemple : effective_plan(id) rend la formule d'abonnement de tout
 * utilisateur dont on connaît l'identifiant ; count_owner_projects(id),
 * son nombre de projets. Aucune n'est appelée sans session par le client,
 * sauf get_invitation_by_token (invite.html, avant connexion).
 *
 * LA RÈGLE : `anon` n'exécute que get_invitation_by_token.
 *
 * Le test parle à l'API REST avec la seule clé publique, sans session :
 * exactement ce que ferait un tiers. Il n'appelle que des fonctions de
 * LECTURE, avec un identifiant tiré au hasard : il n'écrit rien.
 *
 * ROUGE ATTENDU POUR LE COMMIT DE TEST : 1 failed, sur l'assertion
 * centrale « anon ne lit plus rien par les fonctions ». Le discriminant
 * passe. */

/* L'URL et la clé publique, lues du fichier réel du client — jamais une
   copie recopiée à la main. */
const source = readFileSync(new URL('../../js/supabase-client.js', import.meta.url), 'utf8');
const URL_BASE = source.match(/SUPABASE_URL\s*=\s*'([^']+)'/)?.[1];
const CLE_ANON = source.match(/SUPABASE_ANON_KEY\s*=\s*'([^']+)'/)?.[1];

const LECTURES = [
    ['effective_plan', 'p_user_id'],
    ['count_owner_projects', 'p_owner'],
    ['count_project_members', 'p_project'],
    ['count_project_tasks', 'p_project'],
    ['project_owner_id', 'p_project'],
    ['is_project_member', 'p_project_id'],
    ['can_edit_project', 'p_project_id'],
];

test('un visiteur sans session n\'exécute que la lecture d\'invitation', async ({ request }) => {
    expect(URL_BASE && CLE_ANON, 'URL et clé publique lues de js/supabase-client.js').toBeTruthy();
    const appeler = (nom, corps) => request.post(`${URL_BASE}/rest/v1/rpc/${nom}`, {
        headers: { apikey: CLE_ANON, Authorization: `Bearer ${CLE_ANON}`, 'Content-Type': 'application/json' },
        data: corps,
    });

    /* DISCRIMINANT — LA LECTURE D'INVITATION RESTE OUVERTE SANS SESSION.
       Ferme « l'URL ou la clé sont fausses » (tout serait refusé, avant
       comme après) et « le correctif ferme aussi invite.html ». Un jeton
       trop court : la fonction répond « invalid » sans rien lire. */
    const invitation = await appeler('get_invitation_by_token', { p_token: 'court' });
    expect(invitation.status(), 'get_invitation_by_token accessible sans session').toBe(200);
    expect(await invitation.json(), 'et répond sur le jeton invalide').toEqual({ error: 'invalid' });

    // --- L'ASSERTION CENTRALE ---
    const id = crypto.randomUUID();
    const statuts = {};
    for (const [nom, param] of LECTURES) {
        statuts[nom] = (await appeler(nom, { [param]: id })).status();
    }
    const ouvertes = Object.entries(statuts).filter(([, s]) => s === 200).map(([nom]) => nom);
    expect(ouvertes, 'anon ne lit plus rien par les fonctions').toEqual([]);
});
