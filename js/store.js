/* ========================================
   DATA STORE - Gantly
   Reactive store with localStorage persistence
   ======================================== */

import { generateId, daysBetween, addDays, addYears, addMonths, formatDateISO,
         parseISO, isWorkingDay, nextWorkingDay, previousWorkingDay, addWorkingDays,
         workingDaysBetween, defaultCalendar, resetCalendarCache, syncLog,
         contrainteDe, exigenceDuLien, appliquerContrainte, datesReellesDe,
         dateEffectiveContrainte, conflitsContraintes,
         normaliserRecherche, typeContrainteDepuisTexte, calendrierNormalise, avancementMoyen, couleurHex,
         statutTache, prioriteTache, zoomProjet, avancementTache } from './utils.js';
import { supabaseStore, suivreEcriture, nombreEcrituresEnCours, nombreEcrituresNonEnregistrees, attendreToutesEcritures } from './supabase-store.js';
import { auth } from './auth.js';
import { numeroterWbs, lireCodeWbs, reconstruireWbsDepuisCodes, comparerCodesWbs } from './wbs.js';

const STORAGE_KEY = 'gantt-planner-pro';

/* ============================================================
   Cloisonnement du stockage local par utilisateur
   ============================================================ */

/* Clés contenant des données propres à UN utilisateur.
   Volontairement exclues : 'gantt_lang' (préférence navigateur) et les
   client_id OAuth de sauvegarde cloud (propres à l'appareil). */
const USER_SCOPED_KEYS = [
    'gantt_active_project',
    'gantt_ui_settings',
    'gantt_dismissed_notifs',
    '_shownNotifPopups',
    'gantt_onboarding_done',
];

/* Mémorise le dernier compte utilisé, pour détecter un changement */
const LAST_USER_KEY = 'gantt_last_user_id';

/* 'gantt_ui_settings' → 'gantt_ui_settings::<uid>' */
export function userKey(base, userId) {
    return userId ? `${base}::${userId}` : base;
}

/* Supprime les données locales laissées par un AUTRE compte.
   Retourne true si une purge a eu lieu. */
export function purgeForeignLocalData(userId) {
    if (!userId) return false;

    const previous = localStorage.getItem(LAST_USER_KEY);
    if (previous === userId) return false;

    /* Données projet héritées de la version hors-ligne ou d'un autre
       compte. Ne JAMAIS tenter de les revendiquer : le serveur refuse
       et l'application se retrouve désynchronisée. */
    localStorage.removeItem('gantt-planner-pro');

    /* Clés non préfixées laissées par une version antérieure */
    USER_SCOPED_KEYS.forEach(k => localStorage.removeItem(k));

    /* Clés préfixées appartenant à d'autres comptes */
    for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (!key || !key.includes('::')) continue;
        const [base, owner] = key.split('::');
        if (USER_SCOPED_KEYS.includes(base) && owner !== userId) {
            localStorage.removeItem(key);
        }
    }

    localStorage.setItem(LAST_USER_KEY, userId);
    return previous !== null;
}

/* ---- Plan / Subscription constants ---- */
/* SEMANTIQUE DE « collaborators » : nombre TOTAL de membres du projet,
   PROPRIETAIRE INCLUS. Donc free = 2 signifie « toi + 1 invite ».
   C'est la meme convention que public.plan_limits en base — les deux
   DOIVENT rester alignes, sinon l'interface autorise une action que le
   serveur refuse, et l'utilisateur se fait rejeter apres avoir rempli
   le formulaire.

   La source de verite est la BASE (migration 020) : c'est elle qui
   protege. Ces valeurs ne servent qu'a afficher un message immediat
   sans aller-retour reseau. */
export const PLAN_LIMITS = {
    free:  { projects: 1,        tasks: 50,        collaborators: 2        },
    pro:   { projects: Infinity, tasks: Infinity,  collaborators: 6        },
    team:  { projects: Infinity, tasks: Infinity,  collaborators: Infinity },
};

/* ============================================================
   Detection de cycles dans le graphe de dependances
   ------------------------------------------------------------
   Convention du modele : task.dependencies[] contient les
   PREDECESSEURS de la tache. L'arete logique va donc du
   predecesseur vers la tache.

   Un cycle existe si, en remontant les predecesseurs depuis une
   tache, on revient sur elle-meme.

   Contraintes de performance : un planning industriel peut
   compter plusieurs milliers de taches, et la verification tourne
   a CHAQUE enregistrement de tache. Les deux fonctions sont donc
   en O(V+E), sans copie de tableau ni recursion (une chaine de
   5000 taches provoquerait un debordement de pile).
   ============================================================ */

/** Index taskId -> [ids des predecesseurs].
 *  overrideTaskId/overrideDeps permettent de simuler une
 *  modification avant de l'ecrire. */
export function buildPredecessorIndex(tasks, overrideTaskId = null, overrideDeps = null) {
    const index = new Map();
    for (const t of tasks) {
        const deps = (overrideTaskId && t.id === overrideTaskId)
            ? (overrideDeps || [])
            : (t.dependencies || []);
        index.set(t.id, deps.map(d => d && d.taskId).filter(Boolean));
    }
    if (overrideTaskId && !index.has(overrideTaskId)) {
        index.set(overrideTaskId, (overrideDeps || []).map(d => d && d.taskId).filter(Boolean));
    }
    return index;
}

/** Cherche un cycle passant par startId. Retourne le chemin ou null.
 *  Parcours en profondeur iteratif avec carte de parents : aucune
 *  copie de tableau, donc lineaire. */
export function findCyclePath(index, startId) {
    const parent  = new Map();
    const visited = new Set([startId]);
    const stack   = [startId];

    while (stack.length) {
        const current = stack.pop();
        for (const pred of index.get(current) || []) {
            if (pred === startId) {
                // Reconstruire startId -> ... -> current -> startId
                const chain = [current];
                let n = parent.get(current);
                while (n !== undefined) { chain.push(n); n = parent.get(n); }
                chain.reverse();
                chain.push(startId);
                return chain;
            }
            if (visited.has(pred) || !index.has(pred)) continue;
            visited.add(pred);
            parent.set(pred, current);
            stack.push(pred);
        }
    }
    return null;
}

/** La modification creerait-elle un cycle ? Retourne le chemin ou null. */
export function wouldCreateCycle(tasks, taskId, newDeps) {
    const ids = (newDeps || []).map(d => d && d.taskId);
    if (ids.includes(taskId)) return [taskId, taskId];      // auto-dependance
    return findCyclePath(buildPredecessorIndex(tasks, taskId, newDeps), taskId);
}

/** Detecte TOUS les cycles deja presents dans les donnees.
 *  Rien n'empechait leur creation jusqu'ici : un planning existant
 *  peut donc en contenir.
 *
 *  Parcours en profondeur colore (blanc/gris/noir) : une arriere-arete
 *  vers un noeud gris signale un cycle. Un seul passage, O(V+E). */
/* Type de lien MS Project vers le code interne.
   ------------------------------------------------------------
   Table de la documentation Microsoft — element Type, parent
   PredecessorLink :

       0 = FF (finish-to-finish)   2 = SF (start-to-finish)
       1 = FS (finish-to-start)    3 = SS (start-to-start)

   L'ordre n'est PAS celui qu'on devinerait : 1 vaut FS et 0 vaut
   FF, alors que FS est le type courant. Se fier a l'intuition ici
   produirait des liens silencieusement faux.

   Le champ est optionnel au schema. Un lien sans type est traite
   comme Fin->Debut, qui est aussi le defaut de l'application.

   Les deux sens derivent de CETTE table unique. Les ecrire
   separement les exposerait a diverger : l'import lirait 2 comme SF
   pendant que l'export emettrait SF en 3, et le round-trip
   corromprait les types sans que rien ne le signale. */
export const LIENS_MSPROJECT = { '0': 'FF', '1': 'FS', '2': 'SF', '3': 'SS' };

export function typeLienMSProject(valeur) {
    return LIENS_MSPROJECT[String(valeur ?? '').trim()] || 'FS';
}

/** Sens inverse, pour l'export. Un code inconnu retombe sur FS (1),
 *  comme un type absent a l'import. */
export function numeroLienMSProject(code) {
    const cherche = String(code ?? '').trim().toUpperCase();
    const trouve = Object.entries(LIENS_MSPROJECT).find(([, c]) => c === cherche);
    return trouve ? trouve[0] : '1';
}

/* Contrainte de date MS Project vers le code interne.
   ------------------------------------------------------------
   Documentation de l'element ConstraintType (schema MSPDI) :
   « 0=As Soon As Possible, 1=As Late As Possible, 2=Must Start On,
   3=Must Finish On, 4=Start No Earlier Than, 5=Start No Later Than,
   6=Finish No Earlier Than and 7=Finish No Later Than ».
   0 (« des que possible ») est l'absence de contrainte ; 1 (« le plus
   tard possible ») n'a pas d'equivalent ici.
   Comme pour les liens, les deux sens derivent de CETTE table unique. */
export const CONTRAINTES_MSPROJECT = { '2': 'MSO', '3': 'MFO', '4': 'SNET', '5': 'SNLT', '6': 'FNET', '7': 'FNLT' };

/** Sens export : le code MSPDI d'un type interne, ou null. */
export function numeroContrainteMSProject(type) {
    const trouve = Object.entries(CONTRAINTES_MSPROJECT).find(([, c]) => c === type);
    return trouve ? trouve[0] : null;
}

/** Sens import : la contrainte d'une <Task> MSPDI, ou null.
 *
 *  `dateHeure` est le <ConstraintDate> (« 2026-06-12T17:00:00 »). La
 *  date est tronquee au jour, sauf a une borne du jour ouvre : une
 *  contrainte de DEBUT posee a 17:00 ou plus tard ne laisse rien de ce
 *  jour, et vaut le jour ouvre suivant ; une contrainte de FIN posee a
 *  08:00 ou plus tot ne laisse rien de ce jour, et vaut le jour ouvre
 *  precedent. Les heures 08:00 et 17:00 sont celles que l'export ecrit,
 *  et celles d'un calendrier « Standard » de MS Project.
 *
 *  « Le plus tard possible » (1) et « des que possible » (0) rendent null :
 *  l'appelant avertit pour le premier (decision de l'utilisateur). */
export function contrainteDepuisMSProject(code, dateHeure, calendar = defaultCalendar()) {
    const type = CONTRAINTES_MSPROJECT[String(code ?? '').trim()];
    const texte = String(dateHeure ?? '').trim();
    if (!type || !/^\d{4}-\d{2}-\d{2}/.test(texte)) return null;
    let date = texte.substring(0, 10);
    const heure = texte.substring(11, 16);
    const debut = type === 'SNET' || type === 'SNLT' || type === 'MSO';
    if (debut && heure >= '17:00') date = formatDateISO(nextWorkingDay(addDays(date, 1), calendar));
    else if (!debut && heure && heure <= '08:00') date = formatDateISO(previousWorkingDay(addDays(date, -1), calendar));
    return { constraintType: type, constraintDate: date };
}

/** L'ordre des taches : `order`, puis l'identifiant pour departager deux
 *  ex aequo. Sans ce second critere, deux taches de meme ordre se
 *  rangeaient selon leur place dans le tableau en memoire, qui change
 *  avec un rechargement, une ecriture recue ou une annulation : le Gantt,
 *  les exports et la numerotation WBS changeaient d'ordre sans que
 *  personne n'ait rien deplace. */
export function comparerOrdreTaches(a, b) {
    return ((a.order ?? 0) - (b.order ?? 0)) || String(a.id).localeCompare(String(b.id));
}

/** Les taches rangees pour l'ecriture : chaque parent avant ses enfants,
 *  a tous les niveaux.
 *
 *  POURQUOI : tasks.parent_id reference tasks(id) (migration 001), et les
 *  taches s'ecrivent une a une ; upsertTask() n'attend que l'ecriture de
 *  son parent deja partie. Le tri « sans parent d'abord » ne rangeait que
 *  le premier niveau : une feuille placee avant sa sous-phase etait
 *  refusee (23503). C'est pourtant l'ordre de l'export (par ordre), du
 *  chargement (par sort_order), et d'une tache deposee dans une phase,
 *  qui y prend un ordre local souvent plus petit que celui de sa
 *  sous-phase. Cinq ecritures en dependent : import JSON, restauration
 *  d'une sauvegarde, duplication, annuler / retablir, import Excel et
 *  MS Project (_persisterImport).
 *
 *  Tri par profondeur, stable : a profondeur egale, l'ordre recu est
 *  garde. Un parent absent de la liste compte pour une racine ; une boucle
 *  de parents (fichier retouche) ne fait pas boucler le calcul.
 *  e2e/tests/hierarchie-parents-avant-enfants.spec.js */
function parentsAvantEnfants(taches) {
    const parId = new Map(taches.map(t => [t.id, t]));
    const profondeur = new Map(taches.map(t => {
        const vus = new Set([t.id]);
        let p = 0;
        for (let parent = parId.get(t.parentId); parent && !vus.has(parent.id); parent = parId.get(parent.parentId)) {
            vus.add(parent.id);
            p++;
        }
        return [t, p];
    }));
    return [...taches].sort((a, b) => profondeur.get(a) - profondeur.get(b));
}

export function findAllCycles(tasks) {
    const index = buildPredecessorIndex(tasks);
    const BLANC = 0, GRIS = 1, NOIR = 2;
    const couleur = new Map();
    for (const id of index.keys()) couleur.set(id, BLANC);

    const cycles = [];

    for (const racine of index.keys()) {
        if (couleur.get(racine) !== BLANC) continue;

        couleur.set(racine, GRIS);
        const chemin = [racine];
        const pile   = [{ noeud: racine, i: 0 }];

        while (pile.length) {
            const sommet = pile[pile.length - 1];
            const preds  = index.get(sommet.noeud) || [];

            if (sommet.i < preds.length) {
                const pred = preds[sommet.i++];
                if (!index.has(pred)) continue;              // predecesseur fantome
                const c = couleur.get(pred);
                if (c === GRIS) {
                    const debut = chemin.indexOf(pred);      // rare, cout acceptable
                    if (debut !== -1) cycles.push([...chemin.slice(debut), pred]);
                } else if (c === BLANC) {
                    couleur.set(pred, GRIS);
                    chemin.push(pred);
                    pile.push({ noeud: pred, i: 0 });
                }
            } else {
                couleur.set(sommet.noeud, NOIR);
                pile.pop();
                chemin.pop();
            }
        }
    }
    return cycles;
}

/* ============================================================
   Boucles de rattachement (parentId)
   ------------------------------------------------------------
   L'arbre des taches doit rester une foret : en remontant les
   parents depuis n'importe quelle tache, on finit sur une racine.
   Rattacher une phase a elle-meme ou a l'une de ses descendantes
   ferme une boucle, et la boucle entiere sort de l'arbre :
   getTaskTree() part des racines, et aucune tache de la boucle
   n'en a plus. Mesure sur la chaine A > B > C > T, A rattachee
   a C : A, B, C et T disparaissaient du Gantt et du
   rechargement ; A et B, de l'export CSV aussi (C et T en sont
   absentes meme sans boucle : cet export s'arrete a deux
   niveaux). Et deleteTask() sur une boucle debordait la pile
   sans rien supprimer.

   La regle est ICI, une seule fois. La fiche s'en sert pour ne
   pas proposer de parent fautif, updateTask() pour le refuser
   sur les chemins qui passent par lui : la fiche, et le
   glisser-deposer, dont la propre garde (_isDescendant) ne
   regarde que les phases.

   Elle NE COUVRE PAS l'import JSON (importProject,
   importAllProjects) ni le chargement depuis la base : ils
   posent le parentId sans passer par updateTask(), et une
   boucle venue d'un fichier, ou deja en base, reste en place.

   Meme facture que la detection de cycles ci-dessus : index
   construit une fois, remontee iterative, sans recursion.
   ============================================================ */

/** Index taskId -> parentId (null pour une racine). */
export function buildParentIndex(tasks) {
    const index = new Map();
    for (const t of tasks) index.set(t.id, t.parentId || null);
    return index;
}

/** Rattacher taskId sous parentId fermerait-il une boucle ?
 *  Retourne la boucle [taskId, parentId, ..., taskId], ou null.
 *  On remonte les parents depuis parentId : la boucle se ferme si
 *  la remontee repasse par taskId — y compris tout de suite, quand
 *  parentId EST taskId. Une boucle deja presente plus haut, qui ne
 *  passe pas par taskId, arrete la remontee au lieu de la faire
 *  tourner sans fin. */
export function findParentLoop(index, taskId, parentId) {
    if (!parentId) return null;
    const chaine = [taskId];
    const vus = new Set();
    let courant = parentId;
    while (courant && !vus.has(courant)) {
        chaine.push(courant);
        if (courant === taskId) return chaine;
        vus.add(courant);
        courant = index.get(courant) || null;
    }
    return null;
}

/** La meme question, posee sur la liste des taches. */
export function wouldCreateParentLoop(tasks, taskId, parentId) {
    return findParentLoop(buildParentIndex(tasks), taskId, parentId);
}

/** Les taches que getTaskTree ne peut pas placer, donc sans code WBS, et
 *  pourquoi : 'boucle' (la tache est dans une boucle de parents, que la
 *  fiche refuse mais que d'anciennes donnees ou un import peuvent porter),
 *  'sous-boucle' (un de ses ancetres l'est). Un parent absent n'est pas
 *  traite ici : l'import JSON detache deja une tache dont le parent
 *  n'existe pas (mesure par wbs-hors-arborescence.spec.js).
 *  Reutilise findParentLoop : une seule definition de la boucle. */
export function tachesHorsArborescence(tasks) {
    const index = buildParentIndex(tasks);
    const hors = [];
    for (const t of tasks) {
        if (!t.parentId) continue;
        if (findParentLoop(index, t.id, t.parentId)) { hors.push({ id: t.id, raison: 'boucle' }); continue; }
        const vus = new Set([t.id]);
        let courant = t.parentId;
        let raison = null;
        while (courant && index.has(courant)) {
            if (vus.has(courant)) { raison = 'sous-boucle'; break; }
            vus.add(courant);
            courant = index.get(courant);
        }
        if (raison) hors.push({ id: t.id, raison });
    }
    return hors;
}

// Stripe Price IDs — remplacez par vos vrais IDs après création sur stripe.com
export const STRIPE_PRICES = {
    pro_monthly:  'price_PRO_MONTHLY_PLACEHOLDER',
    pro_yearly:   'price_PRO_YEARLY_PLACEHOLDER',
    team_monthly: 'price_TEAM_MONTHLY_PLACEHOLDER',
    team_yearly:  'price_TEAM_YEARLY_PLACEHOLDER',
};

export const PLAN_PRICES = {
    pro:  { monthly: 29, yearly: 278 },
    team: { monthly: 99, yearly: 950 },
};

/* ---- Building Permit Constants ---- */

/* DES MOIS, ET NON DES TRANCHES DE TRENTE JOURS. L'article R*423-23 du
   code de l'urbanisme fixe le delai d'instruction de droit commun a
   « un mois pour les declarations prealables », « deux mois pour les
   demandes de permis de demolir et pour les demandes de permis de
   construire portant sur une maison individuelle » et « trois mois pour
   les autres demandes de permis de construire et pour les demandes de
   permis d'amenager ». Les anciennes valeurs 30/60/90 etaient ces memes
   nombres de mois multiplies par trente : la magnitude etait juste,
   l'unite non. */
const PERMIT_TYPES = {
    PC:  { label: 'Permis de construire',        instructionMonths: 3 },
    PCM: { label: 'PC Maison individuelle',       instructionMonths: 2 },
    DP:  { label: 'Déclaration préalable',        instructionMonths: 1 },
    PA:  { label: "Permis d'aménager",            instructionMonths: 3 },
    PD:  { label: 'Permis de démolir',            instructionMonths: 2 },
};

const PERMIT_STATUSES = {
    draft:              { label: 'En préparation',             color: '#64748B', order: 0 },
    submitted:          { label: 'Déposé',                     color: '#3B82F6', order: 1 },
    completeness:       { label: 'Complétude notifiée',        color: '#1E40AF', order: 2 },
    additional_docs:    { label: 'Pièces complémentaires',     color: '#F59E0B', order: 3 },
    under_review:       { label: 'En instruction',             color: '#EAB308', order: 4 },
    granted:            { label: 'Accordé',                    color: '#10B981', order: 5 },
    granted_conditions: { label: 'Accordé avec réserves',      color: '#6EE7B7', order: 6 },
    refused:            { label: 'Refusé',                     color: '#EF4444', order: 7 },
    third_party_appeal: { label: 'Recours tiers',              color: '#991B1B', order: 8 },
    appeal_cleared:     { label: 'Purgé de recours',           color: '#065F46', order: 9 },
};

/* R*423-24 : le delai de droit commun est « majore d'un mois » notamment
   lorsque le projet est situe dans les abords des monuments historiques
   ou dans un site patrimonial remarquable. Un mois, pas trente jours. */
const ABF_EXTRA_MONTHS = 1;
/* R*600-2 : le delai de recours des tiers court « a compter du premier
   jour d'une periode continue de DEUX MOIS d'affichage sur le terrain ».
   Deux mois, pas soixante jours — sur les 365 dates d'affichage de 2026,
   364 donnent une fin de recours differente selon l'unite retenue. */
const THIRD_PARTY_APPEAL_MONTHS = 2;
const PERMIT_VALIDITY_YEARS = 3;

/**
 * Calculate permit regulatory deadlines from permit data
 */
function calculatePermitDeadlines(permit) {
    const deadlines = {};
    const type = PERMIT_TYPES[permit.permitType];
    if (!type) return deadlines;

    let instructionMonths = type.instructionMonths;
    if (permit.abfSector) instructionMonths += ABF_EXTRA_MONTHS;
    deadlines.instructionMonths = instructionMonths;

    if (permit.depositDate) {
        const deposit = parseISO(permit.depositDate);
        /* UN MOIS, ET NON TRENTE JOURS. Le commentaire d'origine annoncait
           deja « 1 month from deposit » — c'est le calcul qui ne suivait
           pas. Sept mois sur douze ne comptent pas trente jours, et
           addMonths() cale sur le dernier jour du mois quand le quantieme
           n'existe pas : un dossier depose le 31 janvier a sa limite au
           28 fevrier, non au 2 mars.

           Meme raison qu'addYears plus bas pour la peremption. */
        deadlines.completenessDeadline = formatDateISO(addMonths(deposit, 1));
        // Decision deadline
        /* addMonths et non addDays(…, n * 30), pour la raison meme qui
           vaut quatre lignes plus haut pour la completude : sept mois sur
           douze ne comptent pas trente jours, et addMonths cale sur le
           dernier jour du mois quand le quantieme n'existe pas. Mesure sur
           les 365 depots de 2026 : jusqu'a 364 dates fausses sur 365. */
        const baseDate = permit.completenessDate ? parseISO(permit.completenessDate) : deposit;
        if (permit.additionalDocsRequestDate) {
            // Instruction clock restarts from additional docs submission
            if (permit.additionalDocsResponseDate) {
                deadlines.decisionDeadline = formatDateISO(addMonths(parseISO(permit.additionalDocsResponseDate), instructionMonths));
            } else {
                // Waiting for docs - deadline suspended
                deadlines.decisionDeadline = null;
                deadlines.suspended = true;
            }
        } else {
            deadlines.decisionDeadline = formatDateISO(addMonths(baseDate, instructionMonths));
        }
        // Tacit approval = decision deadline
        deadlines.tacitApprovalDate = deadlines.decisionDeadline;
    }

    if (permit.decisionDate && (permit.permitStatus === 'granted' || permit.permitStatus === 'granted_conditions')) {
        const decision = parseISO(permit.decisionDate);
        // Display start (posting on site)
        if (permit.displayStartDate) {
            const displayStart = parseISO(permit.displayStartDate);
            deadlines.appealEndDate = formatDateISO(addMonths(displayStart, THIRD_PARTY_APPEAL_MONTHS));
        }
        // Permit expiry (3 years from decision)
        /* addYears et non addDays(…, n * 365) : trois ans ne font 1095
           jours que si aucun 29 fevrier ne tombe dans l'intervalle. Le
           reste du temps — environ trois annees sur quatre — le compte en
           jours retombait la veille, et le permis paraissait perime un
           jour trop tot. */
        deadlines.expiryDate = formatDateISO(addYears(decision, PERMIT_VALIDITY_YEARS));
    }

    return deadlines;
}

/* ---- Default Data ---- */

function createDefaultResources() {
    return [
        { id: generateId(), name: 'Marie Dupont',  role: 'UX Designer',      avatar: 'MD', color: '#8B5CF6', hourlyRate: 55 },
        { id: generateId(), name: 'Julie Martin',  role: 'UI Designer',      avatar: 'JM', color: '#EC4899', hourlyRate: 50 },
        { id: generateId(), name: 'Pierre Leroy',  role: 'Lead Designer',    avatar: 'PL', color: '#10B981', hourlyRate: 70 },
        { id: generateId(), name: 'Thomas Bernard', role: 'Dev Frontend',     avatar: 'TB', color: '#3B82F6', hourlyRate: 60 },
        { id: generateId(), name: 'Alex Moreau',   role: 'Dev Backend',      avatar: 'AM', color: '#6366F1', hourlyRate: 65 },
    ];
}

function createDefaultProject(resources) {
    const projectId = generateId();
    const today = new Date();
    const projectStart = new Date(today);
    projectStart.setDate(projectStart.getDate() - 14); // Started 2 weeks ago

    const project = {
        id: projectId,
        name: 'Projet Alpha',
        description: 'Refonte de la plateforme client',
        startDate: formatDateISO(projectStart),
        endDate: formatDateISO(addDays(projectStart, 90)),
        budget: 0,
        budgetUsed: 0,
        resourceIds: [],
        excludeWeekends: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };

    // Phase 1
    const phase1Id = generateId();
    // Phase 2
    const phase2Id = generateId();

    const tasks = [
        // Phase 1 - Design
        {
            id: phase1Id,
            projectId,
            parentId: null,
            name: 'Phase 1 - Design',
            description: 'Phase de conception et design',
            startDate: formatDateISO(projectStart),
            endDate: formatDateISO(addDays(projectStart, 35)),
            progress: 65,
            priority: 'high',
            status: 'in_progress',
            color: '#6366F1',
            assignee: null,
            isMilestone: false,
            isPhase: true,
            order: 0,
            dependencies: [],
            collapsed: false,
        },
        // Task 1 - Recherche UX
        {
            id: generateId(),
            projectId,
            parentId: phase1Id,
            name: 'Recherche UX',
            description: 'Interviews utilisateurs et analyse des besoins',
            startDate: formatDateISO(projectStart),
            endDate: formatDateISO(addDays(projectStart, 7)),
            progress: 100,
            priority: 'high',
            status: 'done',
            color: '#8B5CF6',
            assignee: resources[0].id,
            assignees: [resources[0].id],
            fixedCosts: [{ name: 'Matériel', amount: 500 }],
            isMilestone: false,
            isPhase: false,
            order: 1,
            dependencies: [],
            collapsed: false,
        },
        // Task 2 - Wireframes
        {
            id: generateId(),
            projectId,
            parentId: phase1Id,
            name: 'Wireframes',
            description: 'Création des wireframes pour toutes les pages',
            startDate: formatDateISO(addDays(projectStart, 8)),
            endDate: formatDateISO(addDays(projectStart, 18)),
            progress: 75,
            priority: 'high',
            status: 'in_progress',
            color: '#EC4899',
            assignee: resources[1].id,
            assignees: [resources[1].id],
            isMilestone: false,
            isPhase: false,
            order: 2,
            dependencies: [],
            collapsed: false,
        },
        // Task 3 - Design système
        {
            id: generateId(),
            projectId,
            parentId: phase1Id,
            name: 'Design système',
            description: 'Création du design system complet',
            startDate: formatDateISO(addDays(projectStart, 19)),
            endDate: formatDateISO(addDays(projectStart, 32)),
            progress: 30,
            priority: 'medium',
            status: 'in_progress',
            color: '#10B981',
            assignee: resources[2].id,
            assignees: [resources[2].id],
            isMilestone: false,
            isPhase: false,
            order: 3,
            dependencies: [],
            collapsed: false,
        },
        // Milestone - Validation Design
        {
            id: generateId(),
            projectId,
            parentId: phase1Id,
            name: 'Validation Design',
            description: 'Jalon de validation de la phase design',
            startDate: formatDateISO(addDays(projectStart, 35)),
            endDate: formatDateISO(addDays(projectStart, 35)),
            progress: 0,
            priority: 'high',
            status: 'todo',
            color: '#F59E0B',
            assignee: null,
            isMilestone: true,
            isPhase: false,
            order: 4,
            dependencies: [],
            collapsed: false,
        },
        // Phase 2 - Développement
        {
            id: phase2Id,
            projectId,
            parentId: null,
            name: 'Phase 2 - Développement',
            description: 'Phase de développement frontend et backend',
            startDate: formatDateISO(addDays(projectStart, 36)),
            endDate: formatDateISO(addDays(projectStart, 75)),
            progress: 0,
            priority: 'high',
            status: 'todo',
            color: '#3B82F6',
            assignee: null,
            isMilestone: false,
            isPhase: true,
            order: 5,
            dependencies: [],
            collapsed: false,
        },
        // Task 4 - Frontend
        {
            id: generateId(),
            projectId,
            parentId: phase2Id,
            name: 'Frontend',
            description: 'Développement de l\'interface utilisateur',
            startDate: formatDateISO(addDays(projectStart, 36)),
            endDate: formatDateISO(addDays(projectStart, 56)),
            progress: 0,
            priority: 'high',
            status: 'todo',
            color: '#3B82F6',
            assignee: resources[3].id,
            assignees: [resources[3].id],
            fixedCosts: [{ name: 'Sous-traitance', amount: 1500 }, { name: 'Matériel', amount: 500 }],
            isMilestone: false,
            isPhase: false,
            order: 6,
            dependencies: [],
            collapsed: false,
        },
        // Task 5 - Backend API
        {
            id: generateId(),
            projectId,
            parentId: phase2Id,
            name: 'Backend API',
            description: 'Développement des endpoints API REST',
            startDate: formatDateISO(addDays(projectStart, 36)),
            endDate: formatDateISO(addDays(projectStart, 52)),
            progress: 0,
            priority: 'high',
            status: 'todo',
            color: '#6366F1',
            assignee: resources[4].id,
            assignees: [resources[4].id],
            isMilestone: false,
            isPhase: false,
            order: 7,
            dependencies: [],
            collapsed: false,
        },
        // Task 6 - Intégration
        {
            id: generateId(),
            projectId,
            parentId: phase2Id,
            name: 'Intégration & Tests',
            description: 'Intégration frontend/backend et tests',
            startDate: formatDateISO(addDays(projectStart, 57)),
            endDate: formatDateISO(addDays(projectStart, 70)),
            progress: 0,
            priority: 'medium',
            status: 'todo',
            color: '#06B6D4',
            assignee: resources[3].id,
            assignees: [resources[3].id],
            isMilestone: false,
            isPhase: false,
            order: 8,
            dependencies: [],
            collapsed: false,
        },
        // Milestone - Livraison MVP
        {
            id: generateId(),
            projectId,
            parentId: phase2Id,
            name: 'Livraison MVP',
            description: 'Jalon de livraison du MVP',
            startDate: formatDateISO(addDays(projectStart, 75)),
            endDate: formatDateISO(addDays(projectStart, 75)),
            progress: 0,
            priority: 'high',
            status: 'todo',
            color: '#F59E0B',
            assignee: null,
            isMilestone: true,
            isPhase: false,
            order: 9,
            dependencies: [],
            collapsed: false,
        },
        // Permit - Permis de construire
        {
            id: generateId(),
            projectId,
            parentId: null,
            name: 'Permis de construire - Extension bureaux',
            description: 'Dépôt et suivi du permis de construire pour l\'extension des locaux',
            startDate: formatDateISO(addDays(projectStart, -7)),
            endDate: formatDateISO(addDays(projectStart, 60)),
            progress: 40,
            priority: 'high',
            status: 'in_progress',
            color: '#F59E0B',
            assignee: null,
            assignees: [],
            isMilestone: false,
            isPhase: false,
            isPermit: true,
            permitType: 'PC',
            permitStatus: 'under_review',
            /* Memes noms que la fiche et les mappeurs (supabase-store.js,
               taskToRow / rowToTask). */
            permitDossier: 'PC 075 123 26 R0001',
            permitCommune: 'Paris 8e',
            permitService: 'Direction de l\'Urbanisme',
            abfSector: false,
            depositDate: formatDateISO(addDays(projectStart, -7)),
            completenessDate: formatDateISO(addDays(projectStart, 0)),
            additionalDocsRequestDate: '',
            additionalDocsResponseDate: '',
            decisionDate: '',
            displayStartDate: '',
            order: 10,
            dependencies: [],
            collapsed: false,
        },
    ];

    return { project, tasks };
}

/* ---- Store Class ---- */

class Store {
    constructor() {
        this._listeners = new Map();
        this._data = this._load();
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();
        // Undo/Redo history
        this._undoStack = [];
        this._redoStack = [];
        /* Les restaurations se synchronisent EN FILE. undo() est asynchrone
           depuis qu'il écrit en base ; deux Ctrl+Z rapprochés entrelaceraient
           sinon leurs écritures, ce que la version synchrone rendait
           impossible. */
        this._fileRestauration = Promise.resolve();
        this._maxHistory = 50;
        this._batchingUndo = false;
        // Track which projects have had their data fully loaded from Supabase
        this._loadedProjectIds = new Set();
        /* Reference stable du calendrier ouvre, reconstruite a la demande.
           Voir _getCalendar() : la memoisation des feries sur mesure est
           indexee par identite d'objet, un objet neuf a chaque appel la
           rendrait inutile. */
        this._calendarRef = null;
        /* Ecritures de ligne projet en vol, par id. deleteProject() les attend
           avant d'emettre son DELETE : cote serveur, upsert_project est un
           UPSERT, donc une ecriture arrivant apres la suppression RESSUSCITE
           la ligne (sans ses taches, deja parties en cascade). */
        this._projectWrites = new Map();
        /* Projets supprimes durant cette session. Toute ecriture de ligne
           projet arrivant apres coup pour l'un d'eux est ABANDONNEE : c'est
           le seul garde-fou qui ne suppose pas d'avoir identifie l'appelant
           en retard. Attendre les ecritures en vol (ci-dessus) ne couvre que
           celles deja parties au moment du DELETE. */
        this._deletedProjectIds = new Set();
        // Subscription plan info (loaded from profiles table after login)
        this._planInfo = { plan: 'free', planStatus: 'active', trialEndsAt: null };
        // Identifiant du compte connecté, renseigné par initFromSupabase()
        this._currentUserId = null;

        // Index des taches (voir _ensureTaskIndex)
        this._taskIndex       = null;
        this._taskIndexSource = null;
        this._taskIndexSize   = 0;

        // Index des ressources (voir _ensureResourceIndex)
        this._resourceIndex       = null;
        this._resourceIndexSource = null;
        this._resourceIndexSize   = 0;
    }

    /* ---- Persistence ---- */

    _load() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed.projects && parsed.tasks && parsed.resources) {
                    // Migrate: ensure all tasks have assignees array
                    parsed.tasks.forEach(t => {
                        if (!t.assignees) {
                            t.assignees = t.assignee ? [t.assignee] : [];
                        }
                        // Migrate dependencies: string[] → {taskId, type}[]
                        if (!t.dependencies) {
                            t.dependencies = [];
                        } else if (t.dependencies.length && typeof t.dependencies[0] === 'string') {
                            t.dependencies = t.dependencies.map(id => ({ taskId: id, type: 'FS' }));
                        }
                    });
                    // Migrate: add baselines array if missing
                    if (!parsed.baselines) parsed.baselines = [];
                    // Migrate: add activeBaselineId to projects
                    parsed.projects.forEach(p => {
                        if (!('activeBaselineId' in p)) p.activeBaselineId = null;
                        // Migrate: add resourceIds pool to projects
                        if (!p.resourceIds) {
                            // Seed from tasks already assigned in this project
                            const projectTaskAssignees = new Set();
                            parsed.tasks.forEach(t => {
                                if (t.projectId === p.id) {
                                    (t.assignees || []).forEach(id => projectTaskAssignees.add(id));
                                    if (t.assignee) projectTaskAssignees.add(t.assignee);
                                }
                            });
                            p.resourceIds = [...projectTaskAssignees];
                        }
                    });
                    // Migrate: add showBaseline to settings
                    if (!('showBaseline' in parsed.settings)) parsed.settings.showBaseline = true;
                    // Migrate: add excludeWeekends to existing projects
                    if (Array.isArray(parsed.projects)) {
                        parsed.projects.forEach(p => {
                            if (!('excludeWeekends' in p)) p.excludeWeekends = true;
                        });
                    }
                    return parsed;
                }
            }
        } catch (e) {
            console.warn('Failed to load from localStorage:', e);
        }

        // Initialize with default data
        return this._createDefaults();
    }

    _createDefaults() {
        // Avec Supabase on démarre vide — les données viennent du serveur
        return {
            projects: [],
            tasks: [],
            resources: [],
            baselines: [],
            settings: {
                activeProjectId: null,
                activeView: 'timeline',
                zoomLevel: 'week',
                theme: null,
                showBaseline: true,
                /* Le calendrier ouvre ne figure PLUS ici : il vit dans
                   settings.customization.calendar, seul emplacement
                   reellement persiste (synchronise vers Supabase par
                   upsert_user_settings). Il etait auparavant declare a cet
                   endroit, jamais ecrit et jamais relu d'un chargement a
                   l'autre — une constante deguisee en reglage. Sa forme
                   par defaut est defaultCalendar() (utils.js), et
                   _getCalendar() ci-dessous en est le point d'acces
                   unique. */
            },
        };
    }

    /* ---- Supabase Init (appelé au démarrage de l'app) ---- */

    async initFromSupabase() {
        try {
            const user = await auth.getUser();
            if (!user) return;

            /* Purger les données d'un autre compte AVANT tout. C'est ce qui
               empêche la revendication de projets appartenant à autrui,
               cause du blocage 403 sur "tasks". */
            if (purgeForeignLocalData(user.id)) {
                this._data.projects  = [];
                this._data.tasks     = [];
                this._invalidateTaskIndex();
        this._invalidateResourceIndex();
                this._data.resources = [];
                this._invalidateResourceIndex();
                this._data.baselines = [];
                this._data.settings.activeProjectId = null;
            }
            this._currentUserId = user.id;

            // Recharger les préférences UI depuis la clé préfixée : le
            // constructeur a lu avant de connaître l'utilisateur.
            const scopedUi = this._loadSettingsFromStorage();
            if (scopedUi) Object.assign(this._data.settings, scopedUi);

            // 1. Charger les projets de l'utilisateur depuis Supabase
            let projects = await supabaseStore.getProjects();

            /* Synchronisation des projets locaux. Ne concerne plus qu'un cas
               légitime : migration depuis la version hors-ligne, où
               l'utilisateur possède réellement ses projets. Chaque échec
               retire le projet du cache local au lieu d'être avalé — sinon
               l'application travaille sur des projets qu'elle ne possède pas. */
            if (!projects.length && this._data.projects.length) {
                const orphelins = [];

                for (const p of this._data.projects) {
                    try {
                        await this._upsertProjectGuarded(p, user.id);
                        /* Pas d'addProjectMember ici : la RPC upsert_project
                           inscrit déjà le propriétaire dans project_members,
                           côté serveur, en SECURITY DEFINER. */
                    } catch (err) {
                        console.warn(
                            `[store] projet local "${p.name}" non synchronisé ` +
                            `(${err?.message || 'erreur inconnue'}) — retiré du cache local`
                        );
                        orphelins.push(p.id);
                    }
                }

                if (orphelins.length) {
                    this._data.projects = this._data.projects.filter(p => !orphelins.includes(p.id));
                    this._data.tasks    = this._data.tasks.filter(t => !orphelins.includes(t.projectId));
                    this._invalidateTaskIndex();
        this._invalidateResourceIndex();
                }

                projects = await supabaseStore.getProjects();
            }

            if (!projects.length) {
                this._data.settings.activeProjectId = null;
                this._emit('change', {});
                return;
            }

            this._data.projects = projects;

            // Projet actif : clé préfixée par utilisateur
            const savedActiveId = localStorage.getItem(userKey('gantt_active_project', user.id));
            const activeProject = projects.find(p => p.id === savedActiveId) || projects[0];
            this._data.settings.activeProjectId = activeProject.id;

            // 3. Charger tâches/baselines du projet actif + toutes les ressources (tous projets)
            // Passer user.id pour éviter des appels auth.getUser() concurrents (warning lock)
            const [allResources] = await Promise.all([
                supabaseStore.getAllResources(user.id),
                this._loadProjectData(activeProject.id),
            ]);
            // Toutes les ressources disponibles globalement
            this._data.resources = allResources;
            this._invalidateResourceIndex();

            /* CORRECTIF : reconstruire project.resourceIds.
             *
             * rowToProject() renvoie systematiquement resourceIds: [], car
             * il n'existe AUCUNE colonne resource_ids en base : le champ
             * n'est ni envoye ni relu. Il etait donc remis a zero a chaque
             * rechargement, et l'onglet Ressources apparaissait vide.
             *
             * Le partage entre projets est exprime par la table de liaison
             * project_resources (many-to-many) ; resource.projectId ne sert
             * que de repli pour les ressources pas encore synchronisees.
             * _rebuildProjectResourceIds() fait l'UNION des deux sources —
             * ne PAS l'ecraser ensuite avec un filtre sur resource.projectId
             * seul, sinon toute ressource partagee perd son rattachement aux
             * autres projets des le rechargement suivant (c'etait le bug :
             * la ressource redevenait invisible ailleurs que sur son projet
             * proprietaire). */
            let liensPartages = null;
            try {
                if (typeof supabaseStore.getProjectResourceLinks === 'function') {
                    liensPartages = await supabaseStore.getProjectResourceLinks();
                }
            } catch (err) {
                console.warn('[store] liens projet/ressource indisponibles :',
                             err?.message || err);
            }
            this._rebuildProjectResourceIds(liensPartages);

            // 4. Purger les données locales orphelines (projets supprimés)
            const projectIds = new Set(projects.map(p => p.id));
            this._data.tasks     = this._data.tasks.filter(t => projectIds.has(t.projectId));
            this._invalidateTaskIndex();
        this._invalidateResourceIndex();
            this._data.baselines = this._data.baselines.filter(b => projectIds.has(b.projectId));

            // 4. Load customization from Supabase
            const customization = await supabaseStore.getUserSettings();
            if (customization && Object.keys(customization).length) {
                this._data.settings.customization = { ...this._data.settings.customization, ...customization };
                /* Le calendrier ouvre arrive avec la personnalisation. Sans
                   cette invalidation, un _getCalendar() appele pendant le
                   chargement figerait les valeurs par defaut pour toute la
                   session — et le recalcul des phases, quelques lignes plus
                   bas, en est justement un. */
                this._invalidateCalendar();
            }

            // 5. Restaurer les préférences UI depuis localStorage
            const savedSettings = this._loadSettingsFromStorage();
            if (savedSettings) {
                this._data.settings = { ...this._data.settings, ...savedSettings };
            }

            // 6. Charger les infos de plan/abonnement depuis le profil
            const profile = await auth.getProfile(user.id);
            if (profile) {
                this._planInfo = {
                    plan:        profile.plan        || 'free',
                    planStatus:  profile.plan_status  || 'active',
                    trialEndsAt: profile.trial_ends_at || null,
                };
            }

            this._emit('change', {});
            this._emit('plan:loaded', this._planInfo);
        } catch (e) {
            console.error('[store] initFromSupabase:', e);
        }
    }

    async _loadProjectData(projectId) {
        const [supabaseTasks, resources, baselines, liensPartages] = await Promise.all([
            supabaseStore.getTasks(projectId),
            supabaseStore.getResources(projectId),
            supabaseStore.getBaselines(projectId),
            (typeof supabaseStore.getProjectResourceLinks === 'function'
                ? supabaseStore.getProjectResourceLinks(projectId)
                : Promise.resolve([])
            ).catch(err => {
                console.warn('[store] liens projet/ressource indisponibles :', err?.message || err);
                return [];
            }),
        ]);

        // Tâches locales pour ce projet (pas encore synchées ou en attente)
        const localTasks = this._data.tasks.filter(t => t.projectId === projectId);
        const supabaseTaskIds = new Set(supabaseTasks.map(t => t.id));
        const unsynced = localTasks.filter(t => !supabaseTaskIds.has(t.id));

        /* Ressources locales pour ce projet (pas encore synchees ou en
         * attente). Meme filet de securite que pour les taches ci-dessus :
         * meme si addResource() attend desormais la fin de sa propre
         * synchronisation, ce chargement peut toujours s'executer avant
         * qu'une ressource creee ailleurs (import, migration) n'ait fini de
         * syncher. Sans cette protection, un rechargement de ce projet
         * declenche pendant cette fenetre ecrasait _data.resources avec la
         * liste Supabase encore incomplete, faisant disparaitre la
         * ressource tout juste creee. */
        const localResources = this._data.resources.filter(r => r.projectId === projectId);
        const supabaseResourceIds = new Set(resources.map(r => r.id));
        const unsyncedResources = localResources.filter(r => !supabaseResourceIds.has(r.id));

        // Remplacer avec les données Supabase + conserver les tâches locales non synchées
        this._data.tasks     = this._data.tasks.filter(t => t.projectId !== projectId)
                                                .concat(supabaseTasks)
                                                .concat(unsynced);
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();
        this._data.resources = this._data.resources.filter(r => r.projectId !== projectId)
                                                     .concat(resources)
                                                     .concat(unsyncedResources);
        this._invalidateResourceIndex();
        this._data.baselines = this._data.baselines.filter(b => b.projectId !== projectId).concat(baselines);

        // Re-syncher les tâches locales non encore dans Supabase
        for (const task of unsynced) {
            supabaseStore.upsertTask(task).catch(e => syncLog.record(`enregistrement tâche « ${task.name} »`, e));
        }
        // Re-syncher les ressources locales non encore dans Supabase
        for (const resource of unsyncedResources) {
            supabaseStore.upsertResource(resource).catch(e => syncLog.record(`enregistrement ressource « ${resource.name} »`, e));
        }

        // Reconstruire resourceIds : ressources propres au projet UNIES aux
        // ressources partagees via project_resources. Un simple
        // `resources.map(r => r.id)` ne gardait que les ressources dont
        // resource.projectId == projectId et perdait celles empruntees a un
        // autre projet a chaque (re)chargement (ex. changement de projet actif).
        const project = this._data.projects.find(p => p.id === projectId);
        if (project) {
            const ownedIds  = resources.map(r => r.id).concat(unsyncedResources.map(r => r.id));
            const linkedIds = (liensPartages || []).map(l => l.resourceId);
            project.resourceIds = [...new Set([...ownedIds, ...linkedIds])];
        }

        // Recalculate all phase dates/progress in memory so the Gantt
        // always reflects the actual children, even if Supabase has stale phase data.
        this._recalculerToutesLesPhases(this._data.tasks.filter(t => t.projectId === projectId && t.isPhase));

        this._loadedProjectIds.add(projectId);
    }

    /**
     * Ensures a project's tasks/resources are loaded in memory.
     * Returns a Promise that resolves once data is available.
     * Safe to call multiple times — skips the fetch if already loaded.
     */
    async ensureProjectLoaded(projectId) {
        if (!projectId || projectId === 'all' || this._loadedProjectIds.has(projectId)) return;
        await this._loadProjectData(projectId);
    }

    _loadSettingsFromStorage() {
        try {
            const raw = localStorage.getItem(userKey('gantt_ui_settings', this._currentUserId));
            return raw ? JSON.parse(raw) : null;
        } catch { return null; }
    }

    _save() {
        // Persister uniquement les préférences UI (pas les données métier → Supabase)
        try {
            const uiSettings = {
                activeView:  this._data.settings.activeView,
                zoomLevel:   this._data.settings.zoomLevel,
                theme:       this._data.settings.theme,
                showBaseline: this._data.settings.showBaseline,
            };
            const uid = this._currentUserId;
            localStorage.setItem(userKey('gantt_ui_settings', uid), JSON.stringify(uiSettings));
            if (this._data.settings.activeProjectId) {
                localStorage.setItem(
                    userKey('gantt_active_project', uid),
                    this._data.settings.activeProjectId
                );
            }
        } catch (e) {
            console.warn('Failed to save settings to localStorage:', e);
        }
    }

    /* ---- Event System ---- */

    on(event, callback) {
        if (!this._listeners.has(event)) {
            this._listeners.set(event, new Set());
        }
        this._listeners.get(event).add(callback);
        return () => this._listeners.get(event).delete(callback);
    }

    _emit(event, data) {
        const listeners = this._listeners.get(event);
        if (listeners) {
            listeners.forEach(cb => cb(data));
        }
        // Always emit a generic 'change' event
        if (event !== 'change') {
            const changeListeners = this._listeners.get('change');
            if (changeListeners) {
                changeListeners.forEach(cb => cb({ event, data }));
            }
        }
    }

    /* ---- Undo / Redo ---- */

    _snapshot() {
        if (this._batchingUndo) return;
        this._undoStack.push(JSON.stringify(this._data));
        if (this._undoStack.length > this._maxHistory) {
            this._undoStack.shift();
        }
        this._redoStack = [];
    }

    /** Un projet revenu par undo/redo n'est plus « supprimé » : sans cela ses
     *  écritures ultérieures seraient abandonnées par _upsertProjectGuarded()
     *  et la restauration resterait purement locale. */
    _forgetTombstones() {
        (this._data.projects || []).forEach(p => this._deletedProjectIds.delete(p.id));
    }

    /** Sérialise les synchronisations de restauration : chacune attend la
     *  précédente, et d'abord les écritures déjà parties. L'état SORTANT
     *  (`avant`) n'est celui de la base qu'une fois ces écritures réglées :
     *  « Supprimer » rend la main avant la fin du DELETE, et une suppression
     *  encore en vol, arrivée APRÈS la réécriture de l'annulation, effacerait
     *  en base la tâche que l'écran vient de rendre
     *  (annulation-suppression-en-vol.spec.js). Une erreur ne doit pas rompre
     *  la file, d'où le .catch. */
    _enfilerRestauration(avant, apres) {
        this._fileRestauration = this._fileRestauration
            .catch(() => {})
            .then(() => attendreToutesEcritures())
            .then(() => this._synchroniserRestauration(avant, apres));
        return this._fileRestauration;
    }

    /** Répercute en base une restauration d'instantané.
     *
     *  undo() remplace this._data EN BLOC : il n'y a donc pas d'« opération »
     *  à défaire, seulement deux états à réconcilier. On compare l'état
     *  SORTANT — celui que la base reflète — à l'état RESTAURÉ, et on émet
     *  les écritures qui comblent l'écart.
     *
     *  L'ordre suit les clés étrangères : suppressions des feuilles vers les
     *  racines, créations des racines vers les feuilles. Une tâche enfant
     *  référençant un parent absent serait rejetée.
     *
     *  Erreurs journalisées sans être propagées, comme partout ailleurs dans
     *  ce fichier : un échec réseau ne doit pas empêcher l'annulation locale
     *  d'avoir lieu.
     */
    async _synchroniserRestauration(avant, apres) {
        const user = await auth.getUser();
        if (!user) return;

        const index = (liste) => new Map((liste || []).map(o => [o.id, o]));
        const projAvant  = index(avant.projects),  projApres  = index(apres.projects);
        const tacheAvant = index(avant.tasks),     tacheApres = index(apres.tasks);
        const ressAvant  = index(avant.resources), ressApres  = index(apres.resources);

        /* Au journal de synchronisation, qui allume l'indicateur de la
           barre d'outils : console.error seul restait invisible, et
           « Action annulée » s'affiche quand même. */
        const echoue = (quoi) => (e) => syncLog.record(`annuler / rétablir : ${quoi}`, e);
        const differe = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

        /* --- Suppressions, des feuilles vers les racines ---
           Les entités appartenant à un projet lui-même supprimé sont
           ignorées : `on delete cascade` (migration 001) s'en charge, et les
           supprimer une à une multiplierait les requêtes pour rien. */
        for (const [id, t] of tacheAvant) {
            if (tacheApres.has(id) || !projApres.has(t.projectId)) continue;
            await supabaseStore.deleteTask(id).catch(echoue(`suppression tâche « ${t.name} »`));
        }
        for (const [id, r] of ressAvant) {
            if (ressApres.has(id) || !projApres.has(r.projectId)) continue;
            await supabaseStore.deleteResource(id).catch(echoue(`suppression ressource « ${r.name} »`));
        }
        for (const id of projAvant.keys()) {
            if (projApres.has(id)) continue;
            await supabaseStore.deleteProject(id).catch(echoue(`suppression projet « ${projAvant.get(id).name} »`));
            /* Reposer la pierre tombale : sans elle, une écriture ultérieure
               ressusciterait le projet que l'on vient de supprimer. C'est le
               pendant exact de _forgetTombstones(). */
            this._deletedProjectIds.add(id);
        }

        // --- Créations et modifications, des racines vers les feuilles ---
        for (const [id, p] of projApres) {
            if (differe(projAvant.get(id), p)) {
                await this._upsertProjectGuarded(p, user.id).catch(echoue(`projet « ${p.name} »`));
            }
        }
        for (const [id, r] of ressApres) {
            if (differe(ressAvant.get(id), r)) {
                await supabaseStore.upsertResource(r).catch(echoue(`ressource « ${r.name} »`));
            }
        }

        // Tâches : chaque parent avant ses enfants, a tous les niveaux.
        const triees = parentsAvantEnfants([...tacheApres.values()]);
        for (const t of triees) {
            if (!differe(tacheAvant.get(t.id), t)) continue;
            await supabaseStore.upsertTask(t).catch(echoue(`tâche « ${t.name} »`));
            /* Les assignés ne transitent PAS par upsertTask : rowToTask() les
               initialise à [] et attend task_assignees. Même trou qu'en #30.
               syncTaskAssignees() lève en cas d'échec : sans ce catch, la
               restauration s'arrêterait là, tâches et liens suivants
               compris. */
            await supabaseStore.syncTaskAssignees(t.id, t.assignees || [])
                .catch(echoue(`ressources affectées à « ${t.name} »`));
        }

        /* --- Partages projet-ressource ---
           resourceIds n'est pas une colonne : il vit dans project_resources,
           qui se réconcilie lien par lien. */
        for (const [id, p] of projApres) {
            const liensAvant = new Set((projAvant.get(id) || {}).resourceIds || []);
            const liensApres = new Set(p.resourceIds || []);
            for (const rid of liensApres) {
                if (liensAvant.has(rid)) continue;
                await Promise.resolve(supabaseStore.linkResourceToProject?.(id, rid))
                    .catch(echoue('rattachement d\'une ressource au projet'));
            }
            for (const rid of liensAvant) {
                if (liensApres.has(rid) || !ressApres.has(rid)) continue;
                await Promise.resolve(supabaseStore.unlinkResourceFromProject?.(id, rid))
                    .catch(echoue('détachement d\'une ressource du projet'));
            }
        }
    }

    /** ATTENTION — asynchrone depuis l'ajout de la synchronisation.
     *  L'appelant DOIT l'attendre : une promesse est toujours vraie, donc un
     *  `if (store.undo())` non attendu afficherait « Action annulée » même
     *  quand l'historique est vide. Voir js/app.js (bouton et raccourci). */
    async undo() {
        if (this._undoStack.length === 0) return false;
        const avant = this._data;
        this._redoStack.push(JSON.stringify(this._data));
        this._data = JSON.parse(this._undoStack.pop());
        this._forgetTombstones();
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();
        this._save();
        this._emit('undo', null);
        /* Attendu, et non lancé en arrière-plan : l'utilisateur doit savoir
           que son annulation est durable, et un rechargement immédiat après
           un Ctrl+Z ne doit pas courir contre l'écriture. */
        await this._enfilerRestauration(avant, this._data);
        return true;
    }

    /** Asynchrone pour la même raison qu'undo(), et avec le même impératif
     *  côté appelant. */
    async redo() {
        if (this._redoStack.length === 0) return false;
        const avant = this._data;
        this._undoStack.push(JSON.stringify(this._data));
        this._data = JSON.parse(this._redoStack.pop());
        this._forgetTombstones();
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();
        this._save();
        this._emit('redo', null);
        await this._enfilerRestauration(avant, this._data);
        return true;
    }

    canUndo() { return this._undoStack.length > 0; }
    canRedo() { return this._redoStack.length > 0; }

    /** Retourne true si l'utilisateur peut modifier le projet actif */
    canEdit() {
        const project = this.getActiveProject();
        const role = project?._role || 'owner';
        return role === 'owner' || role === 'editor';
    }

    /* ---- Projects ---- */

    getProjects() {
        return [...this._data.projects];
    }

    getActiveProject() {
        const id = this._data.settings.activeProjectId;
        return this._data.projects.find(p => p.id === id) || this._data.projects[0];
    }

    async setActiveProject(projectId) {
        this._data.settings.activeProjectId = projectId;
        this._save();
        // Charger les tâches/ressources depuis Supabase avant de notifier l'UI
        await this._loadProjectData(projectId);
        this._emit('project:change', projectId);
    }

    /** Crée un projet. Met à jour l'état local immédiatement (optimiste) et
     *  attend la synchronisation Supabase avant de retourner : sans cela,
     *  une action ultérieure qui dépend de ce projet existant côté serveur
     *  (ex. rattacher une ressource, qui vérifie can_edit_project() via RLS,
     *  ou un rechargement de page qui re-fetch tout depuis Supabase) pouvait
     *  survenir avant la fin de l'écriture réseau — même anti-pattern déjà
     *  corrigé pour deleteProject() et importProject(). */
    async addProject(project) {
        this._snapshot();
        const newProject = {
            id: generateId(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            resourceIds: [],
            ...project,
        };
        newProject.calendar = this._calendrierDeNaissance(project?.calendar);
        this._data.projects.push(newProject);
        this._save();
        this._emit('project:add', newProject);
        const user = await auth.getUser();
        if (user) {
            await this._upsertProjectGuarded(newProject, user.id)
                .catch(e => syncLog.record(`création projet « ${newProject.name} »`, e));
        }
        return newProject;
    }

    /** Enregistre une ecriture de ligne projet en vol.
     *
     *  L'enregistrement est SYNCHRONE : la fenetre de course s'ouvre des
     *  l'appel, pas au premier await. La promesse suivie avale les erreurs
     *  (l'appelant, lui, recoit la promesse d'origine) pour qu'un echec
     *  reseau ne se transforme pas en rejet non gere ni ne bloque un
     *  deleteProject() en attente. */
    /** Ecrit une ligne projet, sauf si ce projet a deja ete supprime.
     *
     *  La RPC upsert_project est un UPSERT : appliquee apres delete_project,
     *  elle RECREE la ligne — orpheline, sans ses taches deja parties en
     *  cascade. Le compte de test a accumule des dizaines de projets
     *  fantomes de cette facon, tous reconnaissables a la meme signature :
     *  0 tache, 1 membre.
     *
     *  Tous les points d'ecriture du store passent par ici, y compris les
     *  imports : la protection ne doit pas dependre du fait d'avoir su
     *  identifier quel appelant etait en retard. */
    async _upsertProjectGuarded(project, userId) {
        if (this._deletedProjectIds.has(project.id)) {
            console.warn(`[store] upsert ignoré : projet ${project.id} déjà supprimé`);
            return;
        }
        /* Inscrite dans _projectWrites, comme celle d'updateProject() :
           deleteProject() attend ainsi la création, la duplication ou
           l'import d'un projet encore en route. Sans cela, un projet importé
           puis supprimé aussitôt voyait delete_project partir avant
           upsert_project : la base répondait « Permission denied », la
           création arrivait ensuite, et le projet restait en base. */
        return this._trackProjectWrite(project.id, supabaseStore.upsertProject(project, userId));
    }

    _trackProjectWrite(projectId, promise) {
        const entry = Promise.resolve(promise)
            .catch(() => {})
            .finally(() => {
                if (this._projectWrites.get(projectId) === entry) {
                    this._projectWrites.delete(projectId);
                }
            });
        this._projectWrites.set(projectId, entry);
        return promise;
    }

    updateProject(projectId, updates) {
        return this._trackProjectWrite(projectId, this._updateProjectImpl(projectId, updates));
    }

    async _updateProjectImpl(projectId, updates) {
        this._snapshot();
        const idx = this._data.projects.findIndex(p => p.id === projectId);
        if (idx === -1) return null;
        const updatedProject = {
            ...this._data.projects[idx],
            ...updates,
            updatedAt: new Date().toISOString(),
        };
        this._data.projects[idx] = updatedProject;
        this._save();
        this._emit('project:update', updatedProject);
        /* Ne PAS ré-indexer this._data.projects[idx] après ce point : le
           await ci-dessous ouvre une fenêtre pendant laquelle une autre
           mutation (ex. deleteProject) peut réassigner this._data.projects
           (via filter()), rendant idx obsolète et provoquant un crash sur
           un élément décalé ou inexistant. La référence updatedProject,
           capturée avant le await, reste valide quoi qu'il arrive au
           tableau. */
        const user = await auth.getUser();
        if (user) {
            await this._upsertProjectGuarded(updatedProject, user.id)
                .catch(e => syncLog.record(`modification projet « ${updatedProject.name} »`, e));
        }
        return updatedProject;
    }

    /** Supprime un projet. Met a jour l'etat local immediatement (optimiste),
     *  et renvoie la promesse de l'ecriture en base : l'appelant peut
     *  l'attendre pour confirmer que la suppression a bien atteint le
     *  serveur (ex. avant de fermer la page) au lieu de simplement l'ignorer.
     *  Sans await sur cette promesse, un contexte navigateur ferme juste
     *  apres l'appel (fin d'un test E2E, fermeture d'onglet) pouvait couper
     *  la requete reseau avant qu'elle ne parte : le projet redevenait
     *  actif au prochain chargement, jamais reellement supprime cote
     *  serveur — plusieurs dizaines de projets de test se sont ainsi
     *  accumules en base avant que ce ne soit repere. */
    deleteProject(projectId) {
        this._snapshot();
        this._data.projects = this._data.projects.filter(p => p.id !== projectId);
        this._data.tasks = this._data.tasks.filter(t => t.projectId !== projectId);
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();
        if (this._data.settings.activeProjectId === projectId) {
            this._data.settings.activeProjectId = this._data.projects[0]?.id || null;
        }
        this._save();
        this._emit('project:delete', projectId);

        /* Attendre les ecritures de ce projet encore en vol AVANT de
         *  supprimer.
         *
         *  upsert_project est un UPSERT : une ecriture qui atterrit apres le
         *  DELETE recree la ligne, orpheline — sans ses taches, deja parties
         *  en cascade. C'est exactement ce qui se produisait en renommant un
         *  projet puis en le supprimant dans la foulee : le renommage n'etant
         *  pas attendu par son appelant, son upsert doublait le delete et le
         *  projet reapparaissait au rechargement suivant.
         *
         *  Le garde-fou est place ici plutot que chez les appelants : il
         *  couvre aussi ceux qui oublieraient d'attendre leur ecriture. */
        /* Marquer AVANT d'attendre quoi que ce soit : toute ecriture declenchee
           a partir de maintenant sera abandonnee par _upsertProjectGuarded(),
           y compris celles nees pendant l'attente ci-dessous. */
        this._deletedProjectIds.add(projectId);

        const pending = this._projectWrites.get(projectId);
        return Promise.resolve(pending)
            .then(() => supabaseStore.deleteProject(projectId))
            .catch(e => {
                console.error('[store] sync deleteProject:', e);
                throw e;
            });
    }

    /** Duplique un projet et ses taches, puis ATTEND la synchronisation.
     *
     *  La copie n'etait auparavant empilee que dans l'etat local : ni cette
     *  methode ni son appelant n'ecrivaient quoi que ce soit dans Supabase,
     *  et aucun ecouteur de 'project:add' ne compensait. Un toast annoncait
     *  pourtant un succes — la copie disparaissait au rechargement suivant,
     *  avec le travail fait dedans.
     *
     *  Meme famille que addProject(), importProject() et deleteProject(),
     *  corriges avant elle. Contrat retenu ici : celui de deleteProject(),
     *  qui PROPAGE l'echec pour que l'appelant puisse le signaler, plutot
     *  que celui d'importProject(), qui journalise et poursuit. Une copie
     *  qui n'atteint pas le serveur n'existe pas : l'utilisateur doit
     *  l'apprendre autrement que par sa disparition. */
    async duplicateProject(projectId) {
        this._snapshot();
        const source = this._data.projects.find(p => p.id === projectId);
        if (!source) return null;

        const newProjectId = generateId();
        const newProject = {
            ...source,
            id: newProjectId,
            name: source.name + ' (copie)',
            calendar: this._calendrierDeNaissance(source.calendar),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        this._data.projects.push(newProject);

        // Duplicate tasks with new IDs, remapping parentId and dependencies
        const sourceTasks = this._data.tasks.filter(t => t.projectId === projectId);
        const idMap = {};
        sourceTasks.forEach(t => { idMap[t.id] = generateId(); });

        sourceTasks.forEach(t => {
            const newTask = {
                ...t,
                id: idMap[t.id],
                projectId: newProjectId,
                parentId: t.parentId ? (idMap[t.parentId] || null) : null,
                dependencies: (t.dependencies || []).map(d => ({
                    ...d,
                    taskId: idMap[d.taskId] || d.taskId,
                })),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            };
            this._data.tasks.push(newTask);
        });
        /* Hors de la boucle : ces invalidations y figuraient, donc repetees
           a chaque tache copiee sans rien apporter de plus. */
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();

        this._save();

        /* Synchronisation, attendue par l'appelant : projet d'abord, puis
           les taches, les parents avant leurs enfants — meme ordre que
           importProject(), une phase devant exister avant ce qui s'y
           rattache. */
        const user = await auth.getUser();
        if (user) {
            try {
                await this._upsertProjectGuarded(newProject, user.id);

                const copies = this._data.tasks.filter(t => t.projectId === newProjectId);
                const parentsDabord = parentsAvantEnfants(copies);
                for (const tache of parentsDabord) {
                    await supabaseStore.upsertTask(tache);
                    /* Les assignes ne sont PAS portes par upsertTask :
                       taskToRow() les ignore, ils vivent dans une table de
                       liaison alimentee a part — meme decoupage que dans
                       addTask() et updateTask(). Sans cet appel, les taches
                       copiees perdent leurs ressources au rechargement.
                       syncTaskAssignees() leve en cas d'echec : l'echec va
                       au journal de synchronisation et n'annule pas la
                       copie. */
                    if (tache.assignees?.length) {
                        await supabaseStore.syncTaskAssignees(tache.id, tache.assignees)
                            .catch(e => syncLog.record(`copie : ressources affectées à « ${tache.name} »`, e));
                    }
                }

                /* Liens projet-ressource. resourceIds n'est pas une colonne
                   de `projects` (projectToRow l'ignore) : il se reconstruit
                   au chargement depuis project_resources. Les ressources
                   elles-memes existent deja — elles sont partagees, la copie
                   les reference plutot que de les dupliquer — seules les
                   lignes de liaison manquent. */
                for (const resourceId of (newProject.resourceIds || [])) {
                    await supabaseStore.linkResourceToProject(newProjectId, resourceId);
                }
            } catch (e) {
                /* Retirer la copie locale avant de propager : la laisser
                   afficherait un projet qui n'existe pas cote serveur et
                   s'evanouirait au rechargement — exactement le symptome
                   que cette correction supprime. */
                this._data.projects = this._data.projects.filter(p => p.id !== newProjectId);
                this._data.tasks    = this._data.tasks.filter(t => t.projectId !== newProjectId);
                this._invalidateTaskIndex();
                this._invalidateResourceIndex();
                console.error('[store] sync duplicateProject:', e);
                throw e;
            }
        }

        this._emit('project:add', newProject);
        return newProject;
    }

    /* ---- Baselines ---- */

    getBaselines(projectId = null) {
        const pid = projectId || this._data.settings.activeProjectId;
        return this._data.baselines.filter(b => b.projectId === pid);
    }

    getActiveBaseline(projectId = null) {
        const pid = projectId || this._data.settings.activeProjectId;
        const proj = this._data.projects.find(p => p.id === pid);
        if (!proj || !proj.activeBaselineId) return null;
        return this._data.baselines.find(b => b.id === proj.activeBaselineId) || null;
    }

    async createBaseline(name) {
        const pid = this._data.settings.activeProjectId;
        const existing = this._data.baselines.filter(b => b.projectId === pid);
        if (existing.length >= 5) return null; // max 5 per project
        const tasks = this.getTasks(pid).map(t => ({
            id: t.id,
            startDate: t.startDate,
            endDate: t.endDate,
            progress: t.progress,
        }));
        const baseline = {
            id: generateId(),
            projectId: pid,
            name: name || `Baseline ${existing.length + 1}`,
            createdAt: new Date().toISOString(),
            tasks,
        };
        this._data.baselines.push(baseline);
        // Auto-activate the new baseline
        const proj = this._data.projects.find(p => p.id === pid);
        if (proj) proj.activeBaselineId = baseline.id;
        this._save();
        // Sync to Supabase + history
        let baselineEnBase = true;
        await supabaseStore.upsertBaseline(baseline)
            .catch(e => { baselineEnBase = false; syncLog.record(`création référence « ${baseline.name} »`, e); });

        /* L'auto-activation ci-dessus n'existait qu'en mémoire : même trou
           que setActiveBaseline(). Elle est donc persistée ici — mais
           seulement si la baseline est bien arrivée en base, car
           projects.active_baseline_id porte une clé étrangère vers
           baselines (migration 001:169) et l'écriture échouerait sinon.
           Appel direct à supabaseStore plutôt qu'à this.setActiveBaseline()
           : l'état local est déjà posé et l'événement sera émis par
           'baseline:create' juste en dessous. */
        if (proj && baselineEnBase) {
            await supabaseStore.setActiveBaseline(pid, baseline.id)
                .catch(e => syncLog.record(`activation référence « ${baseline.name} »`, e));
        }

        supabaseStore.logHistory(pid, 'a créé la baseline', 'baseline', baseline.name)
            .catch(e => syncLog.record('historique : création baseline', e));
        this._emit('baseline:create', baseline);
        return baseline;
    }

    async deleteBaseline(baselineId) {
        const bl = this._data.baselines.find(b => b.id === baselineId);
        if (!bl) return;
        this._data.baselines = this._data.baselines.filter(b => b.id !== baselineId);
        const proj = this._data.projects.find(p => p.id === bl.projectId);
        /* undefined tant qu'il n'y a rien à replier : supprimer une baseline
           INACTIVE ne touche pas activeBaselineId, et la clé étrangère ne se
           déclenche pas non plus. null, lui, est une valeur de repli
           légitime — d'où la distinction avec undefined. */
        let repli;
        if (proj && proj.activeBaselineId === baselineId) {
            // Activate the most recent remaining baseline for this project, or null
            const remaining = this._data.baselines.filter(b => b.projectId === bl.projectId);
            proj.activeBaselineId = remaining.length > 0 ? remaining[remaining.length - 1].id : null;
            repli = proj.activeBaselineId;
        }
        this._save();
        // Sync to Supabase + history
        let supprimeEnBase = true;
        await supabaseStore.deleteBaseline(baselineId)
            .catch(e => { supprimeEnBase = false; syncLog.record(`suppression référence « ${bl.name} »`, e); });

        /* Le repli ci-dessus n'existait qu'en mémoire, et la base ne se
           contentait pas de l'ignorer : elle en faisait un AUTRE. La
           contrainte projects_active_baseline_fk étant `on delete set null`
           (migration 001:169), la suppression vient de mettre la colonne à
           NULL, pendant que l'écran affiche la baseline restante comme
           active. Le repli est donc réécrit ici.

           Conditionné à la réussite du DELETE : s'il a échoué, la ligne
           supprimée existe toujours en base et la colonne pointe encore
           dessus. Écrire le repli créerait alors une divergence de plus au
           lieu d'en résorber une.

           Écrit même quand repli vaut null, plutôt que de laisser faire la
           clé étrangère : l'intention doit être dans le code, pas dans un
           effet de bord du schéma. */
        if (repli !== undefined && supprimeEnBase) {
            await supabaseStore.setActiveBaseline(bl.projectId, repli)
                .catch(e => syncLog.record('activation de la référence de repli', e));
        }
        supabaseStore.logHistory(bl.projectId, 'a supprimé la baseline', 'baseline', bl.name)
            .catch(e => syncLog.record('historique : suppression baseline', e));
        this._emit('baseline:delete', baselineId);
    }

    async renameBaseline(baselineId, newName) {
        const idx = this._data.baselines.findIndex(b => b.id === baselineId);
        if (idx === -1) return;
        this._data.baselines[idx].name = newName;
        const baseline = this._data.baselines[idx];
        this._save();
        // Sync to Supabase. Ne pas ré-indexer this._data.baselines[idx]
        // après ce await : le tableau peut avoir été réassigné entre-temps
        // (ex. deleteBaseline sur une autre baseline) et idx devenir obsolète.
        await supabaseStore.upsertBaseline(baseline)
            .catch(e => syncLog.record(`renommage référence « ${baseline.name} »`, e));
        this._emit('baseline:update', baseline);
    }

    /** ATTENTION — asynchrone depuis l'ajout de l'écriture serveur.
     *  Contrairement à undo(), aucun appelant ne teste sa valeur de retour :
     *  il n'y a donc pas de piège de promesse ici. L'attente sert à autre
     *  chose — garantir que le choix est durable avant que l'utilisateur ne
     *  ferme ou ne recharge la page. */
    /** Date d'etat et echeance du projet (rapport DCMA, migration 028).
     *  Attend l'ecriture : le rapport se recalcule ensuite, et un
     *  rechargement immediat doit relire les valeurs saisies.
     *
     *  LES ECRITURES SONT MISES EN FILE. Chaque appel ecrit les DEUX
     *  colonnes ; remplir la date d'etat puis l'echeance en envoie donc
     *  deux, la premiere avec une echeance encore vide. Partis ensemble,
     *  rien ne les ordonnait : la premiere, arrivee en dernier, effacait
     *  l'echeance en base (CI, run 40594450369). Chaque ecriture attend
     *  desormais la precedente, et envoie les valeurs en memoire AU MOMENT
     *  OU ELLE PART : la derniere porte toujours l'etat le plus recent.
     *
     *  ET L'APPEL NE REND LA MAIN QU'UNE FOIS LA FILE VIDE. Le rapport se
     *  redessine au retour de cet appel, a partir de la memoire — qui porte
     *  deja les saisies suivantes. Rendre la main au retour de SA seule
     *  ecriture affichait donc comme enregistree une valeur dont l'ecriture
     *  attendait encore son tour : un rechargement a ce moment la perdait. */
    async setProjectDates(projectId, { statusDate = null, deadline = null }) {
        if (!this.canEdit()) { console.warn('[store] setProjectDates: read-only project'); return false; }
        const proj = this._data.projects.find(p => p.id === projectId);
        if (!proj) return false;
        proj.statusDate = statusDate || null;
        proj.deadline   = deadline   || null;
        const ecriture = (this._projectDatesWrite || Promise.resolve())
            .catch(() => {})
            .then(() => supabaseStore.setProjectDates(projectId, { statusDate: proj.statusDate, deadline: proj.deadline }));
        this._projectDatesWrite = ecriture;
        try {
            await ecriture;
            // Les ecritures lancees entre-temps, jusqu'a la derniere.
            let fin;
            while (fin !== this._projectDatesWrite) {
                fin = this._projectDatesWrite;
                await fin.catch(() => {});
            }
            // Base a jour : la barre d'outils (date d'etat) se redessine.
            this._emit('project:dates', projectId);
            return true;
        } catch (e) {
            syncLog.record('date d\'état et échéance du projet', e);
            return false;
        }
    }

    /** Pose le calendrier d'un projet (migration 031), normalise par la
     *  regle unique calendrierNormalise. Ne touche PAS au calendrier du
     *  compte, qui reste le modele des nouveaux projets. Rend true une
     *  fois l'ecriture en base faite, false sinon. `null` retire le
     *  calendrier du projet, qui suit alors celui du compte (« Annuler »
     *  des Parametres sur un projet qui n'en avait pas). */
    async setProjectCalendar(projectId, calendar) {
        if (!this.canEdit()) { console.warn('[store] setProjectCalendar: read-only project'); return false; }
        const proj = this._data.projects.find(p => p.id === projectId);
        const normalise = calendar === null ? null : calendrierNormalise(calendar);
        if (!proj || (calendar !== null && !normalise)) return false;
        proj.calendar = normalise;
        this._save();
        try {
            await supabaseStore.setProjectCalendar(projectId, normalise);
            return true;
        } catch (e) {
            syncLog.record('calendrier du projet', e);
            return false;
        }
    }

    async setActiveBaseline(baselineId) {
        const pid = this._data.settings.activeProjectId;
        const proj = this._data.projects.find(p => p.id === pid);
        if (proj) proj.activeBaselineId = baselineId;
        this._save();

        /* active_baseline_id est une colonne de projects (migration 001:53)
           que rowToProject() relit au chargement — mais que la RPC
           upsert_project n'écrit pas. Sans cet appel, le choix ne vivait
           qu'en mémoire et disparaissait au rechargement suivant. */
        if (proj) {
            await supabaseStore.setActiveBaseline(pid, baselineId)
                .catch(e => syncLog.record('choix de la référence active', e));
        }

        /* ÉMIS APRÈS L'ÉCRITURE, comme createBaseline, deleteBaseline et
           renameBaseline. Cette méthode était la seule des quatre à émettre
           avant, ce qui n'avait pas d'importance tant qu'elle n'écrivait
           rien — mais en a depuis #43 : le surlignage de la ligne, seul
           retour visible du geste, apparaissait pendant que la requête
           était encore en vol. Un rechargement immédiat l'annulait, et le
           choix était perdu alors que l'écran l'avait confirmé. */
        this._emit('baseline:activate', { projectId: pid, baselineId });
    }

    toggleShowBaseline() {
        this._data.settings.showBaseline = !this._data.settings.showBaseline;
        this._save();
        this._emit('baseline:toggle', this._data.settings.showBaseline);
    }

    /* ---- Tasks ---- */

    getTasks(projectId = null) {
        const pid = projectId || this._data.settings.activeProjectId;
        return this._data.tasks
            .filter(t => t.projectId === pid)
            .sort(comparerOrdreTaches);
    }

    getAllTasks() {
        return [...this._data.tasks].sort(comparerOrdreTaches);
    }

    /* ---- Index des taches ----------------------------------------
       getTask() etait un this._data.tasks.find(), donc O(n). Or il est
       appele DANS des boucles : _computeConstrainedDates() parcourt les
       predecesseurs, propagateDependencies() descend en cascade sur les
       successeurs, getCriticalPath() et le calcul de couts iterent sur
       toutes les taches. Sur un planning de 500 taches avec propagation,
       on atteignait O(n^2) voire O(n^3).

       L'index est un Map id -> tache. Le risque d'un index est de
       renvoyer une donnee PERIMEE : il est donc invalide explicitement a
       chaque mutation structurelle du tableau, avec en filet une
       verification de la reference et de la longueur.

       La mutation d'un CHAMP d'une tache (dates, nom...) n'invalide
       rien : l'index stocke les references des objets, pas des copies.
       ------------------------------------------------------------- */

    _invalidateTaskIndex() {
        this._taskIndex = null;
    }

    _ensureTaskIndex() {
        const arr = this._data.tasks;
        if (this._taskIndex
            && this._taskIndexSource === arr
            && this._taskIndexSize === arr.length) {
            return this._taskIndex;
        }
        const m = new Map();
        for (const t of arr) m.set(t.id, t);
        this._taskIndex       = m;
        this._taskIndexSource = arr;
        this._taskIndexSize   = arr.length;
        return m;
    }

    /** Dernieres erreurs de synchronisation, les plus recentes en
     *  premier. A executer depuis la console : store.getSyncErrors() */
    getSyncErrors(n = 30) {
        return syncLog.recent(n);
    }

    getTask(taskId) {
        if (!taskId) return null;
        const trouve = this._ensureTaskIndex().get(taskId);
        if (trouve !== undefined) return trouve;

        /* Repli defensif : si l'index a manque la tache alors qu'elle
           existe, il est perime. Un balayage lineaire ne peut pas
           renvoyer un MAUVAIS resultat, contrairement a un index perime.
           On reconstruit avant de conclure a l'absence. */
        const direct = this._data.tasks.find(t => t.id === taskId);
        if (direct) {
            this._invalidateTaskIndex();
        this._invalidateResourceIndex();
            return direct;
        }
        return null;
    }

    getChildTasks(parentId) {
        return this._data.tasks
            .filter(t => t.parentId === parentId)
            .sort(comparerOrdreTaches);
    }

    getTaskTree(projectId = null) {
        const tasks = this.getTasks(projectId);
        const roots = tasks.filter(t => !t.parentId);
        const buildTree = (parent) => ({
            ...parent,
            children: tasks
                .filter(t => t.parentId === parent.id)
                .sort(comparerOrdreTaches)
                .map(buildTree),
        });
        const trees = roots.map(buildTree);
        // Sort roots by the minimum order in their subtree so a phase appears
        // at the position of its earliest child, not at its own creation order.
        const minSubtreeOrder = (node) => {
            if (!node.children || node.children.length === 0) return node.order;
            return Math.min(node.order, ...node.children.map(minSubtreeOrder));
        };
        trees.sort((a, b) => (minSubtreeOrder(a) - minSubtreeOrder(b)) || comparerOrdreTaches(a, b));
        return trees;
    }

    /** Codes WBS du projet (1, 2.1, 2.1.3…), calculés sur l'arbre complet
     *  de getTaskTree : ni filtre, ni recherche, ni repli. Rien n'est
     *  stocké en base. → { codes: Map<id, code>, noeuds } (js/wbs.js). */
    getWbs(projectId = null) {
        return numeroterWbs(this.getTaskTree(projectId));
    }

    /** Les taches du projet dans l'ordre du PLANNING : celui du Gantt et
     *  des codes WBS (pre-ordre de getTaskTree), une tache sous sa phase.
     *  getTasks() suit le champ `order`, qui en differe des qu'un enfant a
     *  un `order` plus grand qu'une racine qui le suit au Gantt. Une tache
     *  hors de l'arbre (sans code) vient en dernier. */
    getTachesOrdrePlanning(projectId = null) {
        const { codes } = this.getWbs(projectId);
        return [...this.getTasks(projectId)].sort((a, b) => comparerCodesWbs(codes.get(a.id), codes.get(b.id)));
    }

    addTask(task) {
        if (!this.canEdit()) { console.warn('[store] addTask: read-only project'); return null; }
        this._snapshot();

        /* Recalage sur jours ouvres a la creation.
           updateTask() le fait pour les modifications ; sans l'equivalent
           ici, une tache pouvait naitre un samedi. */
        if (task && !task.isPhase && task.startDate && task.endDate) {
            const cale = this._snapToWorkingDays(task.startDate, task.endDate);
            task = { ...task, startDate: cale.startDate, endDate: cale.endDate };
        }

        const tasks = this.getTasks();
        /* L'ordre suivant le PLUS GRAND du projet, pas le nombre de taches :
           apres une suppression, ce nombre retombe sur un ordre deja pris
           (A0 B1 C2, B supprimee : tasks.length = 2, l'ordre de C). */
        const ordreSuivant = tasks.reduce((m, t) => Math.max(m, Number.isFinite(t.order) ? t.order : -1), -1) + 1;
        const newTask = {
            id: generateId(),
            projectId: this._data.settings.activeProjectId,
            parentId: null,
            description: '',
            progress: 0,
            priority: 'medium',
            status: 'todo',
            color: '#6366F1',
            assignee: null,
            assignees: [],
            isMilestone: false,
            isPhase: false,
            order: ordreSuivant,
            dependencies: [],
            collapsed: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            ...task,
        };

        // If milestone, endDate = startDate
        if (newTask.isMilestone) {
            newTask.endDate = newTask.startDate;
        }

        this._data.tasks.push(newTask);
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();

        /* Recaler la phase parente : une tache qui nait sous une phase en
           change l'enveloppe et l'avancement. updateTask() et deleteTask()
           le font deja — addTask() etait le seul point de mutation a ne pas
           le faire.
           Le point d'appel du formulaire (task-modal.js) enchaine bien
           applyPredecessorConstraints(), qui contient le meme recalcul, mais
           celle-ci sort avant d'y arriver quand la tache n'a aucun
           predecesseur : le cas courant. La phase restait donc figee sur les
           dates par defaut du formulaire jusqu'au rechargement suivant, ou
           initFromSupabase() recalcule toutes les phases — le symptome
           s'effacait de lui-meme, ce qui l'a rendu difficile a voir.
           Avant _emit(), pour que le rendu qui suit parte de valeurs a jour. */
        if (newTask.parentId) this._recalculatePhase(newTask.parentId);

        this._save();
        this._emit('task:add', newTask);
        // Log history
        supabaseStore.logHistory(newTask.projectId, 'a créé la tâche', newTask.isPhase ? 'phase' : 'task', newTask.name)
            .catch(e => syncLog.record('historique : création tâche', e));
        // Defer Supabase sync so applyPredecessorConstraints can adjust dates first
        const taskId = newTask.id;
        setTimeout(() => {
            const latest = this._data.tasks.find(t => t.id === taskId);
            if (!latest) return;
            supabaseStore.upsertTask(latest)
                .then(() => {
                    if (latest.assignees?.length) {
                        return supabaseStore.syncTaskAssignees(latest.id, latest.assignees);
                    }
                })
                .catch(e => syncLog.record(`création tâche « ${latest.name} »`, e));
        }, 0);
        return newTask;
    }

    updateTask(taskId, updates) {
        if (!this.canEdit()) { console.warn('[store] updateTask: read-only project'); return null; }

        /* Refus des cycles de dependances.
         *
         * Avant ce controle, rien n'empechait de creer A -> B -> C -> A.
         * propagateDependencies() ne faisait que se proteger de la
         * recursion infinie (« if (visited.has(taskId)) return »), ce qui
         * laissait le graphe cyclique en place : les dates devenaient
         * instables, differentes selon la tache modifiee en premier, et
         * SANS aucun message d'erreur. Pour un outil de planification,
         * des dates silencieusement fausses sont le pire des defauts.
         *
         * On valide donc AVANT ecriture, et on refuse. */
        if (updates && Object.prototype.hasOwnProperty.call(updates, 'dependencies')) {
            const cycle = wouldCreateCycle(this._data.tasks, taskId, updates.dependencies);
            if (cycle) {
                const noms = cycle.map(id => this.getTask(id)?.name || id).join(' → ');
                console.warn(`[store] updateTask refuse : cycle de dependances ${noms}`);
                this._emit('dependency:cycle', { taskId, cycle, path: noms });
                return null;
            }
        }

        /* Refus des boucles de rattachement (voir findParentLoop).
         *
         * Meme contrat que le refus des cycles ci-dessus : avant toute
         * ecriture, la modification entiere est refusee et l'appelant
         * recoit null. Sans ce controle, la fiche ecrivait une phase sous
         * sa propre sous-phase, et le glisser-deposer en faisait autant
         * avec une phase changee en tache qui avait garde ses enfants. */
        if (updates && Object.prototype.hasOwnProperty.call(updates, 'parentId')) {
            const boucle = wouldCreateParentLoop(this._data.tasks, taskId, updates.parentId);
            if (boucle) {
                const noms = boucle.map(id => this.getTask(id)?.name || id).join(' → ');
                console.warn(`[store] updateTask refuse : boucle de rattachement ${noms}`);
                return null;
            }
        }

        if (!this._batchingUndo) this._snapshot();
        const idx = this._data.tasks.findIndex(t => t.id === taskId);
        if (idx === -1) return null;

        /* Recalage sur jours ouvres a la saisie manuelle.
         *
         * Sans cela, l'utilisateur pourrait poser une tache un samedi en
         * tapant la date a la main, alors que le moteur ne l'y placerait
         * jamais. Le planning afficherait des barres sur des colonnes
         * grisees : incoherent, et faussant le calcul de couts qui
         * compte en jours ouvres.
         *
         * EXCEPTION : les operations de drag (deplacement ou redimensionnement)
         * ne doivent PAS etre snappees, car l'utilisateur voit visellement
         * la position exacte et doit obtenir ce qu'il a pointe a la souris. */
        const modifieDates = updates
            && (updates.startDate !== undefined || updates.endDate !== undefined)
            && !this._data.tasks[idx].isPhase
            && !updates.skipSnap;
        if (modifieDates) {
            const debut = updates.startDate ?? this._data.tasks[idx].startDate;
            const fin   = updates.endDate   ?? this._data.tasks[idx].endDate;
            const cale  = this._snapToWorkingDays(debut, fin);
            updates = { ...updates, startDate: cale.startDate, endDate: cale.endDate };
        }
        delete updates.skipSnap;

        /* La phase d'AVANT l'ecriture : si la tache change de parent,
           l'ancienne phase doit etre recalculee aussi, sans l'enfant
           qu'elle perd. Seule la nouvelle l'etait. */
        const ancienParentId = this._data.tasks[idx].parentId || null;

        this._data.tasks[idx] = {
            ...this._data.tasks[idx],
            ...updates,
            updatedAt: new Date().toISOString(),
        };

        /* CORRECTIF INDISPENSABLE : la ligne ci-dessus REMPLACE l'objet
           dans le tableau (nouvelle reference), sans changer ni la
           reference du tableau ni sa longueur. Les deux gardes de
           _ensureTaskIndex() ne detectent donc RIEN, et l'index conserve
           l'ANCIEN objet — sans les modifications qu'on vient d'ecrire.
           getTask() renvoyait alors une tache perimee : les dependances
           ajoutees semblaient ignorees et les taches restaient figees
           dans le Gantt.
           On met l'entree a jour chirurgicalement plutot que de
           reconstruire tout l'index : updateTask est appele tres souvent. */
        if (this._taskIndex) {
            this._taskIndex.set(taskId, this._data.tasks[idx]);
        }

        // Recalculate phase dates and progress
        const task = this._data.tasks[idx];
        if (task.parentId) {
            this._recalculatePhase(task.parentId);
        }
        if (ancienParentId && ancienParentId !== (task.parentId || null)) {
            this._recalculatePhase(ancienParentId);
        }

        // Propagate to successors only when dates change
        if (updates.startDate !== undefined || updates.endDate !== undefined) {
            this.propagateDependencies(taskId);
        }

        this._save();
        this._emit('task:update', this._data.tasks[idx]);
        // Defer Supabase sync so applyPredecessorConstraints (called by caller) can adjust dates first.
        // L'ecriture differee est comptee DES MAINTENANT (suivreEcriture) :
        // attendreEcritures() ne doit pas la manquer pendant le tour d'attente.
        const updatedTaskId = taskId;
        const hasAssigneeUpdate = updates.assignees !== undefined;
        suivreEcriture(new Promise(resolve => setTimeout(() => {
            const latest = this._data.tasks.find(t => t.id === updatedTaskId);
            if (!latest) { resolve(); return; }
            resolve(supabaseStore.upsertTask(latest)
                .then(() => {
                    if (hasAssigneeUpdate) {
                        return supabaseStore.syncTaskAssignees(updatedTaskId, latest.assignees || []);
                    }
                })
                .catch(e => syncLog.record(`modification tâche « ${latest.name} »`, e)));
        }, 0)));
        return this._data.tasks[idx];
    }

    /** Supprime une tache et, d'abord, toutes ses descendantes, en un seul
     *  geste annulable. Les appels recursifs (sousGeste) ne prennent pas
     *  d'instantane : chacun en prenait un, et un Ctrl+Z ne rendait que
     *  l'etat d'avant la DERNIERE suppression, soit la phase et sa derniere
     *  enfant, sans la sous-phase ni son contenu. */
    async deleteTask(taskId, sousGeste = false) {
        if (!this.canEdit()) { console.warn('[store] deleteTask: read-only project'); return; }
        if (!this._batchingUndo && !sousGeste) this._snapshot();
        const task = this.getTask(taskId);
        if (!task) return;

        // Delete children recursively, sans instantane (voir plus haut)
        const children = this.getChildTasks(taskId);
        for (const child of children) {
            await this.deleteTask(child.id, true);
        }

        const parentId = task.parentId;
        this._data.tasks = this._data.tasks.filter(t => t.id !== taskId);
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();

        if (parentId) {
            this._recalculatePhase(parentId);
        }

        this._save();
        this._emit('task:delete', taskId);
        // Sync Supabase + notification aux owners si l'acteur est éditeur/invité
        const projectId = task.projectId;
        const taskName  = task.name;
        await supabaseStore.deleteTask(taskId)
            .catch(e => syncLog.record(`suppression tâche « ${taskName} »`, e));
        // Log history
        supabaseStore.logHistory(projectId, 'a supprimé la tâche', task.isPhase ? 'phase' : 'task', taskName)
            .catch(e => syncLog.record('historique : suppression tâche', e));
        // Notifier les owners si l'acteur n'est pas owner lui-même
        const role = this.getActiveProject()?._role;
        if (role && role !== 'owner') {
            supabaseStore.notifyTaskDeleted(projectId, taskName)
                .catch(e => syncLog.record('notification : tâche supprimée', e));
        }
    }

    /**
     * Apply predecessor constraints to a task.
     * Adjusts task dates based on its predecessors and its date
     * constraint, then cascades to successors.
     */
    /* ---- Contraintes de planification ---- */

    /** Dates imposees a `task` par ses predecesseurs (et, depuis les
     *  contraintes de date, par sa contrainte : voir
     *  _computeConstrainedDates plus bas).
     *
     * Ce calcul est LE point unique de verite. Auparavant la logique
     * etait dupliquee dans applyPredecessorConstraints() et
     * propagateDependencies(), et les deux copies ne se comportaient
     * PAS de la meme facon :
     *
     *   - applyPredecessorConstraints ne deplacait la tache que si la
     *     contrainte la repoussait (« if (ns > task.startDate) »)
     *   - propagateDependencies affectait les dates sans condition
     *
     * Consequence : un ecart cree au glisser-deposer etait conserve,
     * puis disparaissait des qu'on touchait au predecesseur. L'ecart
     * n'etait donc ni respecte ni refuse, mais instable — le pire des
     * trois comportements, et sans aucun avertissement.
     *
     * Le decalage (`lag`, en jours, negatif autorise) permet desormais
     * d'exprimer un delai VOLONTAIRE, qui suit le predecesseur quand
     * celui-ci glisse. C'est le besoin central d'un planning de permis
     * de construire (delai d'instruction) ou de chantier (sechage,
     * livraison).
     *
     * @returns {{startDate: string, endDate: string}|null}
     */
    /** Calendrier ouvre du compte, avec repli sur lundi-vendredi.
     *
     *  Le calendrier stocke peut etre partiel (une version anterieure de
     *  l'interface n'ecrivait pas tous les champs) : on le fusionne sur les
     *  valeurs par defaut plutot que de le prendre tel quel, faute de quoi
     *  un workingDays absent ferait tomber isWorkingDay() sur son propre
     *  repli et un useFrenchHolidays absent vaudrait « non ».
     *
     *  La REFERENCE est mise en cache, et ce n'est pas un detail de
     *  performance : feriesPersonnalises() (utils.js) memoise les jours
     *  feries sur mesure dans une WeakMap indexee par l'OBJET calendrier.
     *  Renvoyer un objet neuf a chaque appel — et cette fonction est
     *  appelee des milliers de fois par recalcul — reconstruirait ce Set
     *  aussi souvent. Le cache est invalide par _invalidateCalendar(). */
    /** Le calendrier du MOTEUR : celui du projet actif s'il en a un
     *  (migration 031, C0), sinon celui du compte — projets anterieurs a
     *  C0. Lu a chaque appel, sans cache propre : changer de projet ne
     *  peut pas laisser servir le calendrier du precedent. L'objet du
     *  projet n'est remplace que par setProjectCalendar (objet neuf), ce
     *  qui garde juste la memoisation des feries, indexee par identite. */
    _getCalendar() {
        const pid = this._data.settings.activeProjectId;
        const projet = pid ? this._data.projects.find(p => p.id === pid) : null;
        if (projet && projet.calendar) return projet.calendar;
        return this._getCalendrierCompte();
    }

    /** Le calendrier d'un projet qui nait (creation, copie, import) :
     *  celui qu'il apporte, normalise, sinon une COPIE de celui du compte.
     *  Sans calendrier propre, un projet suivrait le compte : changer plus
     *  tard le calendrier du compte deplacerait ses dates. Ecrit en base
     *  par supabaseStore.upsertProject(). */
    _calendrierDeNaissance(calendrier) {
        return calendrierNormalise(calendrier) || calendrierNormalise(this._getCalendrierCompte());
    }

    /** Le calendrier du COMPTE (settings.customization.calendar) : modele
     *  des nouveaux projets, et calendrier des projets qui n'en ont pas. */
    _getCalendrierCompte() {
        if (!this._calendarRef) {
            const stored = this._data.settings.customization?.calendar;
            this._calendarRef = stored
                ? { ...defaultCalendar(), ...stored }
                : defaultCalendar();
        }
        return this._calendarRef;
    }

    /** A appeler des que la personnalisation change.
     *
     *  Lacher la reference suffit a purger la memoisation des feries sur
     *  mesure, celle-ci etant indexee par identite d'objet. Les feries
     *  francais, eux, sont memoises sous une cle qui inclut deja
     *  useFrenchHolidays et alsaceMoselle : les basculer ne peut donc pas
     *  rendre un resultat perime. resetCalendarCache() reste appele par
     *  precaution, le cout etant nul. */
    _invalidateCalendar() {
        this._calendarRef = null;
        resetCalendarCache();
    }

    /** Version publique : le modal en a besoin pour convertir une duree
     *  saisie en jours ouvres vers une date de fin. */
    getCalendar() {
        return this._getCalendar();
    }

    /** Le calendrier du compte, que le panneau Parametres edite. */
    getCalendrierCompte() {
        return this._getCalendrierCompte();
    }

    /** Recale une paire de dates sur des jours ouvres, duree ouvree
     *  preservee. Utilise a la saisie manuelle comme au recalcul. */
    _snapToWorkingDays(startDate, endDate) {
        const cal  = this._getCalendar();
        const span = Math.max(1, workingDaysBetween(startDate, endDate, cal) || 1);
        const s    = nextWorkingDay(startDate, cal);
        const e    = addWorkingDays(s, span - 1, cal);
        return { startDate: formatDateISO(s), endDate: formatDateISO(e) };
    }

    /** Dates imposees a `task` par ses predecesseurs ET PAR SA CONTRAINTE
     *  DE DATE, en JOURS OUVRES.
     *
     * Ce calcul est LE point unique de verite : applyPredecessorConstraints()
     * et propagateDependencies() l'utilisent tous deux. Auparavant la
     * logique etait dupliquee et les deux copies se comportaient
     * differemment — un ecart cree a la souris survivait, puis
     * disparaissait des qu'on touchait au predecesseur.
     *
     * JOURS OUVRES : le moteur ignorait totalement les week-ends. Une
     * tache finissant vendredi voyait son successeur demarrer samedi,
     * alors meme que gantt-renderer.js grisait la colonne. Les feries
     * francais sont pris en compte, Paques comprise.
     *
     * DECALAGE (lag) : compte en jours CALENDAIRES, car le besoin reel
     * est un delai d'instruction de permis ou un temps de sechage, qui
     * courent week-ends compris. Le resultat est ensuite recale sur le
     * jour ouvre suivant (exigenceDuLien, utils.js).
     *
     * CONTRAINTE DE DATE (« Doit finir le », « Debut au plus tot le »…) :
     * LA CONTRAINTE L'EMPORTE sur les liens, comme MS Project par defaut.
     * Le placement des liens — le socle — est calcule d'abord, exactement
     * comme sans contrainte ; appliquerContrainte() (utils.js) le corrige
     * ensuite, duree ouvree conservee. Une tache SANS LIEN a pour socle ses
     * propres dates : sa contrainte suffit a la placer. Sans contrainte,
     * rien ne change, au bit pres, et une tache sans lien rend toujours
     * null. La contrainte est lue par contrainteDe() : une phase n'en a
     * jamais, et une valeur illisible vaut « Des que possible ».
     *
     * DATES REELLES : une tache COMMENCEE (Debut reel, datesReellesDe) est
     * ANCREE. Ni ses liens ni sa contrainte ne la deplacent : son debut
     * est un fait. Sa fin est la Fin reelle, sinon Debut reel + duree
     * ouvree. Ses successeurs se placent d'apres elle sans rien changer a
     * leur calcul (ils lisent endDate). Une tache commencee rend donc
     * TOUJOURS son ancrage, meme sans lien ni contrainte. Comme MS
     * Project. Une phase n'est jamais ancree ici : ses dates viennent de
     * ses enfants.
     *
     * Ne lit que this.getTask et this._getCalendar : computeConstrainedDatesIn
     * l'appelle avec un faux `this` qui n'a qu'eux.
     *
     * @returns {{startDate: string, endDate: string}|null}
     */
    _computeConstrainedDates(task) {
        if (!task) return null;
        const reel = task.isPhase ? null : datesReellesDe(task);
        if (reel && reel.debut) {
            if (task.isMilestone) return { startDate: reel.debut, endDate: reel.debut };
            if (reel.fin) return { startDate: reel.debut, endDate: reel.fin };
            const calReel = this._getCalendar();
            const duree = Math.max(1, workingDaysBetween(task.startDate, task.endDate, calReel) || 1);
            return { startDate: reel.debut,
                     endDate: formatDateISO(addWorkingDays(parseISO(reel.debut), duree - 1, calReel)) };
        }
        const contrainte = contrainteDe(task);
        const aDesLiens  = !!(task.dependencies && task.dependencies.length);
        if (!aDesLiens && !contrainte) return null;

        const cal  = this._getCalendar();
        const span = Math.max(1, workingDaysBetween(task.startDate, task.endDate, cal) || 1);

        let latestStart = null;
        let latestEnd   = null;

        for (const dep of (aDesLiens ? task.dependencies : [])) {
            const pred = this.getTask(dep.taskId);
            if (!pred) continue;
            const exigence = exigenceDuLien(dep, pred, cal);
            if (!exigence) continue;
            const c = exigence.date;
            if (exigence.borne === 'debut') {
                if (!latestStart || c > latestStart) latestStart = c;
            } else {
                if (!latestEnd || c > latestEnd) latestEnd = c;
            }
        }

        let newStart = null;
        let newEnd   = null;

        if (latestStart) {
            newStart = latestStart;
            newEnd   = addWorkingDays(latestStart, span - 1, cal);
        }
        if (latestEnd && (!newEnd || latestEnd > newEnd)) {
            newEnd   = latestEnd;                        // FF/SF plus tardive prime
            newStart = addWorkingDays(latestEnd, -(span - 1), cal);
        }

        /* Le socle : le placement des liens, ou, faute de lien qui place
           (aucun, ou des predecesseurs introuvables), les dates de la tache. */
        const socle = newStart
            ? { startDate: formatDateISO(newStart), endDate: formatDateISO(newEnd) }
            : null;
        if (!contrainte) return socle;
        return appliquerContrainte(socle || { startDate: task.startDate, endDate: task.endDate },
            span, contrainte, cal);
    }

    /** Repositionne une tache selon ses predecesseurs et sa contrainte
     *  de date.
     *  Application STRICTE : la tache est placee exactement ou ses liens
     *  et sa contrainte l'exigent. Pour introduire un ecart, il faut un
     *  decalage sur le lien, ou une contrainte « au plus tot » (SNET,
     *  FNET) qui retarde la tache au-dela de ce qu'exigent ses liens, ou
     *  une « Doit commencer / finir le », dont le glisser emmene la date
     *  (contrainteApresDeplacement, utils.js) — pas le deplacement a la
     *  souris d'une tache sans contrainte, qui serait perdu au premier
     *  mouvement du predecesseur.
     *
     *  Une tache SANS LIEN mais contrainte est placee aussi, par sa seule
     *  contrainte : le glisser et la fiche, qui appellent cette fonction,
     *  la remettent donc sur sa date.
     *
     *  AUCUN SIGNAL PROPRE AU RECALAGE n'est emis : l'evenement
     *  task:constrained ne servait qu'a la marque « ! » posee sur la
     *  barre, retiree a la demande de l'utilisateur
     *  (recalage-sans-marque.spec.js). Le reemettre sans abonne serait
     *  reconstruire un mecanisme debranche ; task:update suffit au rendu. */
    applyPredecessorConstraints(taskId) {
        const task = this.getTask(taskId);
        if (!task) return;

        const cible = this._computeConstrainedDates(task);
        if (!cible) return;
        if (cible.startDate === task.startDate && cible.endDate === task.endDate) return;

        task.startDate = cible.startDate;
        task.endDate   = cible.endDate;

        if (task.parentId) this._recalculatePhase(task.parentId);
        this.propagateDependencies(taskId);
        this._save();
        this._emit('task:update', task);

        supabaseStore.upsertTask(task)
            .catch(e => syncLog.record(`dates tâche « ${task.name} » (prédécesseurs)`, e));
    }

    /** « Replacer » (liste des conflits) : place la tache selon ses liens
     *  et sa contrainte, EN UN GESTE ANNULABLE. applyPredecessorConstraints
     *  ne prend pas d'instantane (il suit une ecriture qui en a pris un) :
     *  sans celui-ci, Ctrl+Z ne rendrait pas les dates d'avant. Aucun
     *  instantane quand le placement ne change rien.
     *  @returns {boolean} la tache a bouge */
    replacerTache(taskId) {
        const task = this.getTask(taskId);
        if (!task) return false;
        const cible = this._computeConstrainedDates(task);
        if (!cible || (cible.startDate === task.startDate && cible.endDate === task.endDate)) return false;
        this._snapshot();
        this.applyPredecessorConstraints(taskId);
        return true;
    }

    /** Aperçu de l'impact du passage en jours ouvres, SANS rien modifier.
     *
     * A lancer avant migrateToWorkingDays() : les durees passant de
     * jours calendaires a jours ouvres, une tache de 5 jours devient
     * 5 jours OUVRES, donc 7 jours calendaires. Tous les plannings
     * s'allongent. Mieux vaut le voir avant.
     *
     * A executer depuis la console : store.previewWorkingDaysImpact()
     */
    previewWorkingDaysImpact() {
        const cal = this._getCalendar();
        const impacts = [];

        for (const task of this._data.tasks) {
            if (task.isPhase) continue;
            const cible = this._snapToWorkingDays(task.startDate, task.endDate);
            const bouge = cible.startDate !== task.startDate || cible.endDate !== task.endDate;
            if (!bouge) continue;
            impacts.push({
                nom:      task.name,
                avant:    `${task.startDate} → ${task.endDate}`,
                apres:    `${cible.startDate} → ${cible.endDate}`,
                surNonOuvre: !isWorkingDay(task.startDate, cal) || !isWorkingDay(task.endDate, cal),
            });
        }

        console.info(`[store] ${impacts.length} tache(s) sur ${this._data.tasks.length} seraient deplacees`);
        if (impacts.length) console.table(impacts);
        return impacts;
    }

    /** Recale toutes les taches du projet sur des jours ouvres, place
     *  les racines contraintes, puis repropage les liens. Operation
     *  UNIQUE, a lancer apres
     *  avoir verifie previewWorkingDaysImpact().
     *
     *  A executer depuis la console : store.migrateToWorkingDays()
     */
    migrateToWorkingDays() {
        let deplacees = 0;
        const echecs = [];   // taches recalees LOCALEMENT mais pas synchronisees

        // 1. Recaler chaque tache non-phase sur des jours ouvres
        for (const task of this._data.tasks) {
            if (task.isPhase) continue;
            let cible = this._snapToWorkingDays(task.startDate, task.endDate);
            /* UNE RACINE CONTRAINTE est placee ici par sa contrainte, sur
               ses dates recalees : la repropagation de l'etape 2 ne place
               que des SUCCESSEURS, et personne ne la replacerait. On le fait
               dans la meme passe pour n'envoyer qu'UNE ecriture par tache
               (upsertTask fige la ligne a l'appel). Sans contrainte,
               _computeConstrainedDates rend null pour une racine : rien ne
               change. Les taches liees sont placees, contrainte comprise,
               par l'etape 2. */
            if (!task.dependencies || !task.dependencies.length) {
                const place = this._computeConstrainedDates({ ...task, ...cible });
                if (place) cible = place;
            }
            if (cible.startDate === task.startDate && cible.endDate === task.endDate) continue;
            task.startDate = cible.startDate;
            task.endDate   = cible.endDate;
            deplacees++;
            /* CORRECTIF : un .catch(() => {}) muet masquait une divergence
             * reelle entre le local et le serveur. Sur une migration en
             * MASSE, quelques echecs de reseau sont plausibles ; sans
             * trace, l'utilisateur croit son planning migre alors que
             * certaines taches restent, cote serveur, sur leurs
             * anciennes dates. On les liste desormais pour pouvoir les
             * resynchroniser. */
            supabaseStore.upsertTask(task).catch(e => {
                syncLog.record(`migration jours ouvres : tâche "${task.name}"`, e);
                echecs.push(task.id);
            });
        }

        // 2. Repropager les liens (et les contraintes des successeurs)
        //    depuis les taches sans predecesseur
        for (const task of this._data.tasks) {
            if (task.isPhase) continue;
            if (!task.dependencies || !task.dependencies.length) {
                this.propagateDependencies(task.id);
            }
        }

        // 3. Recalculer les phases, des plus profondes aux plus hautes
        this._recalculerToutesLesPhases(this._data.tasks.filter(t => t.isPhase));

        this._save();
        this._emit('change', {});
        if (echecs.length) {
            console.warn(
                `[store] migrateToWorkingDays : ${deplacees} tache(s) recalee(s), ` +
                `dont ${echecs.length} non synchronisee(s) — relancez store.migrateToWorkingDays() ` +
                `ou verifiez store.getSyncErrors().`
            );
        } else {
            console.info(`[store] migrateToWorkingDays : ${deplacees} tache(s) recalee(s)`);
        }
        return { deplacees, echecs };
    }

    /** Convertit les ecarts DEJA presents en decalage explicite.
     *
     * A lancer UNE FOIS apres la mise en place du mode strict, sinon
     * les ecarts saisis a la souris dans les plannings existants
     * seraient ecrases au premier recalcul.
     *
     * A executer depuis la console : store.migrateGapsToLag()
     * @returns {number} nombre de liens dont le decalage a ete renseigne
     */
    migrateGapsToLag() {
        let modifies = 0;
        const echecs = [];

        for (const task of this._data.tasks) {
            if (!task.dependencies || !task.dependencies.length) continue;

            for (const dep of task.dependencies) {
                if (dep.lag !== undefined && dep.lag !== null) continue;
                const pred = this.getTask(dep.taskId);
                if (!pred) { dep.lag = 0; continue; }

                let attendu = null;
                if (dep.type === 'FS')      attendu = addDays(parseISO(pred.endDate), 1);
                else if (dep.type === 'SS') attendu = parseISO(pred.startDate);

                if (attendu) {
                    const ecart = daysBetween(formatDateISO(attendu), task.startDate);
                    dep.lag = ecart;
                    if (ecart !== 0) modifies++;
                } else {
                    dep.lag = 0;
                }
            }
            /* Meme raisonnement que migrateToWorkingDays : un lag calcule
             * mais non synchronise ferait revenir l'ancien ecart au
             * prochain chargement depuis Supabase. */
            supabaseStore.upsertTask(task).catch(e => {
                syncLog.record(`migration décalages : tâche "${task.name}"`, e);
                echecs.push(task.id);
            });
        }

        if (modifies) { this._save(); this._emit('change', {}); }
        if (echecs.length) {
            console.warn(
                `[store] migrateGapsToLag : ${modifies} decalage(s) renseigne(s), ` +
                `dont ${echecs.length} non synchronise(s) — relancez store.migrateGapsToLag().`
            );
        } else {
            console.info(`[store] migrateGapsToLag : ${modifies} decalage(s) renseigne(s)`);
        }
        return { modifies, echecs };
    }

    /* ---- Cycles de dependances ---- */

    /** Verifie une modification de dependances SANS l'appliquer.
     *  A appeler depuis l'interface avant d'enregistrer, pour afficher
     *  un message clair au lieu d'un echec silencieux.
     *  @returns {{valid: boolean, cycle: string[]|null, message: string}} */
    validateDependencies(taskId, dependencies) {
        const cycle = wouldCreateCycle(this._data.tasks, taskId, dependencies);
        if (!cycle) return { valid: true, cycle: null, message: '' };
        const noms = cycle.map(id => this.getTask(id)?.name || id).join(' → ');
        return {
            valid: false,
            cycle,
            message: `Dependance circulaire : ${noms}`,
        };
    }

    /** Valide un LOT de modifications de dependances sans l'appliquer.
     *
     * INDISPENSABLE : le modal d'edition ecrit PLUSIEURS taches d'affilee
     * — les predecesseurs de la tache editee, puis les dependances de
     * chaque successeur (liens inverses). Valider chaque ecriture
     * isolement ne suffit pas : un cycle peut naitre de la COMBINAISON.
     *
     * Exemple concret : on edite B, on ajoute A comme successeur.
     * Vu depuis B seule, aucun cycle. Mais l'ecriture sur A cree
     * A -> B -> A.
     *
     * @param {{taskId: string, dependencies: Array}[]} changes
     * @returns {{valid: boolean, cycles: string[][], message: string}}
     */
    validateDependencyChanges(changes) {
        const map = new Map((changes || []).map(c => [c.taskId, c.dependencies || []]));
        const simule = this._data.tasks.map(t =>
            map.has(t.id) ? { ...t, dependencies: map.get(t.id) } : t
        );
        const cycles = findAllCycles(simule);
        if (!cycles.length) return { valid: true, cycles: [], message: '' };

        const nom = id => this.getTask(id)?.name || id;
        return {
            valid: false,
            cycles,
            message: 'Dépendance circulaire : ' + cycles[0].map(nom).join(' → '),
        };
    }

    /** Liste les cycles DEJA presents dans le projet courant.
     *  Utile car rien n'empechait leur creation auparavant : un
     *  planning existant peut en contenir. */
    findDependencyCycles() {
        return findAllCycles(this._data.tasks).map(cycle => ({
            ids: cycle,
            path: cycle.map(id => this.getTask(id)?.name || id).join(' → '),
        }));
    }

    /**
     * Get tasks that depend on this task (successors)
     */
    getSuccessors(taskId) {
        return this._data.tasks.filter(t =>
            t.dependencies && t.dependencies.some(d => d.taskId === taskId)
        );
    }

    /**
     * Propagate date changes to successors based on link type.
     * For each successor, the new dates are computed from ALL its predecessors
     * (taking the latest constraint), not just the one that triggered propagation.
     * This correctly handles tasks with multiple predecessors (critical path logic).
     */
    propagateDependencies(taskId, enCours = new Set(), aEcrire = null) {
        /* UNE SEULE ECRITURE PAR TACHE, ET APRES COUP.
         *
         * upsertTask() FIGE LA LIGNE AU MOMENT DE L'APPEL : taskToRow()
         * est synchrone et s'execute avant le premier await. Ecrire a
         * chaque deplacement envoyait donc les valeurs INTERMEDIAIRES —
         * et une jonction de losange, recalculee une fois par branche,
         * partait deux fois, la premiere perimee.
         *
         * Deux requetes HTTP independantes sur la meme ligne, sans ordre
         * d'arrivee garanti : si la perimee passe en second, la base
         * garde une date fausse pendant que l'ecran affiche la bonne.
         *
         * On accumule donc les taches touchees et on ecrit une fois, a la
         * fin du parcours complet — la ou les dates sont stabilisees. */
        const sommet = aEcrire === null;
        if (sommet) aEcrire = new Set();

        /* LE GARDE MARQUE LE CHEMIN COURANT, PAS LES TACHES DEJA VUES.
           La distinction decide de la correction du resultat.

           Un ensemble GLOBAL empechait la redescente sous une tache deja
           traversee — alors que le RECALCUL de cette tache, lui, avait
           bien lieu une seconde fois, dans la boucle du predecesseur
           suivant. Une tache a plusieurs predecesseurs pouvait donc bouger
           au dernier de ces passages sans que ses successeurs en soient
           informes, et le planning enregistrait un successeur place AVANT
           la fin de son predecesseur.

               A -> {B, C} -> D -> E : par B, D bouge et E suit ; par C,
               plus tardive, D bouge ENCORE et E reste en arriere.

           Le retrait en fin de parcours rend l'ordre des predecesseurs
           indifferent : chaque chemin peut redescendre.

           LA PROTECTION CONTRE LA RECURSION INFINIE EST INTACTE. Un cycle
           se referme necessairement sur une tache du chemin courant, que
           le garde arrete. Les cycles sont d'ailleurs refuses des la
           creation (updateTask + validateDependencyChanges) ; ceci reste
           la ligne de defense pour des donnees anterieures.

           LE COUT NE S'EMBALLE PAS : la sortie anticipee plus bas — le
           successeur ne bouge pas, donc on ne redescend pas — elague
           l'essentiel des chemins des que les dates se stabilisent. */
        if (enCours.has(taskId)) return;
        enCours.add(taskId);

        const task = this.getTask(taskId);
        if (!task) return;

        this.getSuccessors(taskId).forEach(succ => {
            /* MEME calcul que applyPredecessorConstraints : c'est ce qui
               garantit qu'un ecart ne se comporte pas differemment selon
               qu'on deplace le predecesseur ou le successeur. */
            const cible = this._computeConstrainedDates(succ);
            if (!cible) return;
            if (cible.startDate === succ.startDate && cible.endDate === succ.endDate) return;

            succ.startDate = cible.startDate;
            succ.endDate   = cible.endDate;

            if (succ.parentId) this._recalculatePhase(succ.parentId);
            aEcrire.add(succ.id);

            this.propagateDependencies(succ.id, enCours, aEcrire);
        });

        /* Le retrait est ce qui distingue un marqueur de chemin d'un
           ensemble de taches vues : sans lui, le garde ci-dessus
           redeviendrait global et le defaut avec. */
        enCours.delete(taskId);

        /* Seul l'appel RACINE ecrit : les appels imbriques n'ont pas fini
           de deplacer, et leurs valeurs peuvent encore changer. */
        if (sommet) {
            aEcrire.forEach(id => {
                const t = this.getTask(id);
                if (!t) return;
                supabaseStore.upsertTask(t)
                    .catch(e => syncLog.record(`dates tâche « ${t.name} » (dépendances)`, e));
            });
        }

        this._save();
    }

    /** Nombre d'appels a la base non regles (ecritures en arriere-plan
     *  comprises, et celle qu'updateTask differe d'un tour). */
    ecrituresEnCours() {
        return nombreEcrituresEnCours();
    }

    /** Ecritures en base non terminees, lectures exclues : ce qu'on perdrait
     *  en quittant la page (avertissement beforeunload). */
    ecrituresNonEnregistrees() {
        return nombreEcrituresNonEnregistrees();
    }

    /** Rend la main une fois toutes les ecritures en base terminees : a
     *  attendre avant un rechargement qui doit relire la base. */
    attendreEcritures() {
        return attendreToutesEcritures();
    }

    /** « Mettre a jour le projet », comme MS Project : porte l'avancement
     *  jusqu'au SOIR de la date d'etat (vide : aujourd'hui). Regles choisies
     *  par l'utilisateur (19/11/2026) :
     *   - de 0 a 100 % : fin prevue au plus tard a la date d'etat -> 100 %,
     *     Debut et Fin reels aux dates prevues ; a cheval -> jours ouvres
     *     ecoules / duree ouvree (99 % au plus : elle n'est pas finie), Debut
     *     reel au debut prevu ; apres -> rien ;
     *   - rien ne recule : une date reelle posee ne bouge pas, un
     *     avancement n'est jamais diminue, une tache finie est laissee ;
     *   - un jalon atteint est franchi.
     *  Phases (deduites de leurs enfants) et permis ne sont pas touches.
     *  `ids` : la portee (null : tout le projet). Un seul instantane : un
     *  Ctrl+Z defait tout. Rend le nombre de taches modifiees. */
    mettreAJourAvancement(dateEtat, ids = null) {
        if (!this.canEdit()) return 0;
        const de = dateEtat || formatDateISO(new Date());
        const cal = this._getCalendar();
        const portee = ids ? new Set(ids) : null;
        const lisible = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(parseISO(d));
        const modifs = [];
        for (const t of this.getTasks()) {
            if (t.isPhase || t.isPermit || (portee && !portee.has(t.id))) continue;
            const reel = datesReellesDe(t);
            if (reel.fin) continue;
            const debut = t.startDate, fin = t.endDate;
            if (!lisible(debut)) continue;
            const debutReel = reel.debut || debut;
            if (t.isMilestone) {
                if (debut <= de) modifs.push([t.id, { progress: 100, status: 'done', actualStart: debutReel, actualFinish: debutReel }]);
                continue;
            }
            if (!lisible(fin)) continue;
            if (fin <= de) {
                modifs.push([t.id, { progress: 100, status: 'done', actualStart: debutReel,
                    actualFinish: fin >= debutReel ? fin : debutReel }]);
            } else if (debut <= de) {
                const duree = Math.max(1, workingDaysBetween(debut, fin, cal));
                const ecoule = workingDaysBetween(debut, de, cal);
                const calcule = Math.min(99, Math.round(100 * ecoule / duree));
                const avancement = Math.max(Number(t.progress) || 0, calcule);
                const maj = { actualStart: debutReel, progress: avancement };
                if (!t.status || t.status === 'todo') maj.status = 'in_progress';
                if (avancement !== t.progress || debutReel !== t.actualStart || maj.status) modifs.push([t.id, maj]);
            }
        }
        if (!modifs.length) return 0;
        this._snapshot();
        this._batchingUndo = true;
        try {
            modifs.forEach(([id, maj]) => this.updateTask(id, maj));
        } finally {
            this._batchingUndo = false;
        }
        return modifs.length;
    }

    /** Duplique une tache JUSTE APRES elle, en un geste annulable.
     *
     *  La copie prend l'ordre suivant ; les taches du projet d'ordre
     *  superieur sont decalees d'un cran. Copier le champ `order` tel quel
     *  rendait la copie ex aequo avec l'original, et leur rang dependait
     *  de l'ordre du tableau en memoire.
     *
     *  Un seul instantane : _batchingUndo est leve le temps des ecritures
     *  (updateTask et addTask n'en prennent pas), puis rabaisse quoi qu'il
     *  arrive. Un Ctrl+Z retire la copie ET rend leur ordre aux taches
     *  decalees. */
    dupliquerTache(taskId, nom) {
        const task = this.getTask(taskId);
        if (!task || !this.canEdit()) return null;
        const { id, createdAt, updatedAt, ...data } = task;
        this._snapshot();
        this._batchingUndo = true;
        try {
            this.getTasks()
                .filter(t => t.id !== taskId && Number.isFinite(t.order) && t.order > task.order)
                .forEach(t => this.updateTask(t.id, { order: t.order + 1 }));
            return this.addTask({ ...data, name: nom, dependencies: [], order: task.order + 1 });
        } finally {
            this._batchingUndo = false;
        }
    }

    toggleTaskCollapse(taskId) {
        const task = this.getTask(taskId);
        if (!task) return;
        this.updateTask(taskId, { collapsed: !task.collapsed });
    }

    /** Recalcule les dates et l'avancement d'une phase d'apres ses enfants
     *  directs, PUIS REMONTE a sa phase parente, et ainsi de suite : une
     *  phase grand-parente suit l'avancement de ses petits-enfants.
     *  L'ensemble `vus` arrete la remontee sur une boucle de parents
     *  (donnees anciennes ou importees : la fiche les refuse, #107).
     *
     *  `remonter: false` sert au recalcul de TOUTES les phases
     *  (_recalculerToutesLesPhases), qui les parcourt deja des plus
     *  profondes aux plus hautes : remonter y recalculerait chaque
     *  ancetre une fois par descendant. */
    _recalculatePhase(phaseId, { remonter = true } = {}, vus = new Set()) {
        if (vus.has(phaseId)) return;
        vus.add(phaseId);
        const phase = this._data.tasks.find(t => t.id === phaseId);
        if (!phase || !phase.isPhase) return;

        const children = this._data.tasks.filter(t => t.parentId === phaseId);
        if (children.length === 0) {
            if (remonter && phase.parentId) this._recalculatePhase(phase.parentId, { remonter }, vus);
            return;
        }

        /* AUCUNE CONVERSION EN Date : la borne se prend sur les CHAINES.
         *
         * L'en-tete d'utils.js interdit en toutes lettres le melange que
         * cette fonction faisait :
         * new Date('2026-05-01') est interprete en UTC, tandis que
         * formatDateISO — qui passe par parseISO — lit les composantes
         * LOCALES. Melanger les deux faisait reculer la phase d'un jour,
         * aux DEUX bouts, pour tout utilisateur a l'ouest de Greenwich :
         * minuit UTC y tombe la veille.
         *
         * Le defaut etait invisible depuis l'integration continue, dont
         * les machines tournent en UTC, et la phase decalee partait en
         * base par l'upsert de fin de fonction.
         *
         * parseISO() aurait suffi a corriger le defaut. Comparer les
         * chaines va plus loin : les dates ISO s'ordonnent
         * lexicographiquement comme chronologiquement, si bien que l'ordre
         * ne passe par aucune conversion — donc aucune ne peut le fausser.
         * Le meme raisonnement sert pour l'origine du reseau dans
         * analyzeNetwork(), que getCriticalPath() lit.
         *
         * MAIS CET ORDRE NE VAUT QU'ENTRE DATES. La chaine vide precede
         * toute date ISO : un seul enfant sans dates — start_date nulle en
         * base, que rowToTask rend en '', ou date illisible a l'import
         * Excel — donnait a la phase une date de debut VIDE, que l'upsert
         * de fin de fonction envoyait en base. SEULES LES DATES VALIDES
         * CONCOURENT donc, aux deux bornes. parseISO() ne sert qu'a ce
         * tri : la comparaison reste celle des chaines.
         *
         * A la fin, la chaine vide ne l'emportait pas : au maximum, elle
         * ne bat aucune date. Le meme filtre s'y applique, pour que les
         * deux bornes suivent une seule regle — et une date ABSENTE
         * (undefined) chez le premier enfant, elle, restait aux deux.
         *
         * Sans AUCUN enfant date, la phase reste sans dates, comme avant :
         * la chaine vide, celle que rowToTask donne a une tache sans
         * dates. PAS null : parseISO('') est une date invalide, mais
         * parseISO(null) est l'instant zero — le 1er janvier 1970 en UTC —,
         * une date VALIDE. */
        const datee = (d) => !!d && !isNaN(parseISO(d).getTime());
        phase.startDate = children.reduce(
            (mini, c) => (datee(c.startDate) && (mini === '' || c.startDate < mini)) ? c.startDate : mini, '');
        phase.endDate = children.reduce(
            (maxi, c) => (datee(c.endDate) && (maxi === '' || c.endDate > maxi)) ? c.endDate : maxi, '');

        // Recalculate progress
        const totalProgress = children.reduce((sum, c) => sum + (c.progress || 0), 0);
        phase.progress = Math.round(totalProgress / children.length);

        /* DATES REELLES, comme MS Project : le Debut reel de la phase est le
           plus tot de ceux de ses enfants ; sa Fin reelle, la plus tardive
           des leurs, SEULEMENT quand TOUS en ont une. Une sous-phase compte
           comme un enfant, avec le reel qu'elle vient de recevoir (les
           phases sont recalculees des plus profondes aux plus hautes). Les
           reels de chaque enfant passent par datesReellesDe : une Fin
           reelle sans Debut reel y prend le debut prevu. Comparaison de
           CHAINES, comme les dates ci-dessus. */
        const reels = children.map(c => datesReellesDe(c));
        phase.actualStart = reels.reduce((mini, r) => (r.debut && (!mini || r.debut < mini)) ? r.debut : mini, null);
        phase.actualFinish = reels.every(r => r.fin)
            ? reels.reduce((maxi, r) => (!maxi || r.fin > maxi) ? r.fin : maxi, null)
            : null;

        // Persist updated phase dates to Supabase
        supabaseStore.upsertTask(phase)
            .catch(e => syncLog.record(`dates phase « ${phase.name} »`, e));

        if (remonter && phase.parentId) this._recalculatePhase(phase.parentId, { remonter }, vus);
    }

    /** Recalcule toutes les phases de `phases`, des PLUS PROFONDES aux plus
     *  hautes : chacune l'est apres ses sous-phases, quel que soit l'ordre
     *  du tableau. Recalculer dans l'ordre du tableau laissait fausse une
     *  phase qui precede sa sous-phase (P0 avant P1 : P0 calculee sur
     *  l'ancienne valeur de P1). La profondeur se compte par la chaine des
     *  parents, bornee par un ensemble des vus (boucle de parents). */
    _recalculerToutesLesPhases(phases) {
        const profondeur = (p) => {
            let n = 0; const vus = new Set([p.id]);
            let parent = this._data.tasks.find(t => t.id === p.parentId);
            while (parent && !vus.has(parent.id)) { vus.add(parent.id); n++; parent = this._data.tasks.find(t => t.id === parent.parentId); }
            return n;
        };
        phases.map(p => [p, profondeur(p)])
            .sort((a, b) => b[1] - a[1])
            .forEach(([p]) => this._recalculatePhase(p.id, { remonter: false }));
    }

    /* ---- Resources ---- */

    getResources() {
        return [...this._data.resources];
    }

    /* ---- Index des ressources -------------------------------------
       Meme principe que l'index des taches. Le gain n'est pas dans
       getResource() lui-meme (4 appels, hors boucle) mais dans le calcul
       de couts : pour CHAQUE tache, il faisait
           assigneeIds.map(id => resources.find(r => r.id === id))
       soit un find lineaire dans un map, dans une boucle sur les taches.
       Avec 500 taches, 3 assignes et 50 ressources : 75 000 comparaisons
       a chaque recalcul, et le recalcul suit chaque rendu.
       ------------------------------------------------------------- */

    _invalidateResourceIndex() {
        this._resourceIndex = null;
    }

    _ensureResourceIndex() {
        const arr = this._data.resources;
        if (this._resourceIndex
            && this._resourceIndexSource === arr
            && this._resourceIndexSize === arr.length) {
            return this._resourceIndex;
        }
        const m = new Map();
        for (const r of arr) m.set(r.id, r);
        this._resourceIndex       = m;
        this._resourceIndexSource = arr;
        this._resourceIndexSize   = arr.length;
        return m;
    }

    getResource(resourceId) {
        if (!resourceId) return null;
        const trouve = this._ensureResourceIndex().get(resourceId);
        if (trouve !== undefined) return trouve;

        /* Repli defensif, comme pour getTask : un balayage lineaire ne
           peut pas renvoyer un MAUVAIS resultat, contrairement a un
           index perime. */
        const direct = this._data.resources.find(r => r.id === resourceId);
        if (direct) {
            this._invalidateResourceIndex();
            return direct;
        }
        return null;
    }

    async addResource(resource) {
        if (!this.canEdit()) { console.warn('[store] addResource: read-only project'); return null; }
        this._snapshot();
        const newResource = {
            id: generateId(),
            projectId: this._data.settings.activeProjectId,
            ...resource,
        };
        this._data.resources.push(newResource);
        this._invalidateResourceIndex();

        /* CORRECTIF : rattacher la ressource au projet actif.
         *
         * addResource() renseignait seulement resource.projectId, sans
         * ajouter l'identifiant a project.resourceIds. Or l'onglet
         * Ressources affiche par defaut la portee « projet », qui filtre
         * justement sur resourceIds. La ressource etait donc creee (le
         * message de confirmation s'affichait) mais INVISIBLE, sauf en
         * basculant le selecteur sur « toutes ». */
        const projetActif = this._data.projects.find(p => p.id === newResource.projectId);
        if (projetActif) {
            if (!projetActif.resourceIds) projetActif.resourceIds = [];
            if (!projetActif.resourceIds.includes(newResource.id)) {
                projetActif.resourceIds.push(newResource.id);
            }
        }

        this._save();
        this._emit('resource:add', newResource);
        // Sync Supabase + history
        await supabaseStore.upsertResource(newResource)
            .catch(e => syncLog.record(`création ressource « ${newResource.name} »`, e));
        supabaseStore.logHistory(newResource.projectId, 'a ajouté la ressource', 'resource', newResource.name)
            .catch(e => syncLog.record('historique : ajout ressource', e));
        return newResource;
    }

    async updateResource(resourceId, updates) {
        if (!this.canEdit()) { console.warn('[store] updateResource: read-only project'); return null; }
        this._snapshot();
        const idx = this._data.resources.findIndex(r => r.id === resourceId);
        if (idx === -1) return null;
        const updatedResource = { ...this._data.resources[idx], ...updates };
        this._data.resources[idx] = updatedResource;
        /* Remplacement d'objet : ni la reference du tableau ni sa longueur
           ne changent, les gardes de _ensureResourceIndex() ne detectent
           donc rien. C'est exactement l'oubli qui, sur les taches, a rendu
           les dependances invisibles et les barres figees dans le Gantt.
           On met l'entree a jour chirurgicalement. */
        if (this._resourceIndex) {
            this._resourceIndex.set(resourceId, updatedResource);
        }
        this._save();
        this._emit('resource:update', updatedResource);
        // Ne pas ré-indexer this._data.resources[idx] après ce await : idx
        // peut devenir obsolète si une autre mutation (ex. deleteResource)
        // réassigne le tableau entre-temps.
        await supabaseStore.upsertResource(updatedResource)
            .catch(e => syncLog.record(`modification ressource « ${updatedResource.name} »`, e));
        return updatedResource;
    }

    async deleteResource(resourceId) {
        if (!this.canEdit()) { console.warn('[store] deleteResource: read-only project'); return; }
        this._snapshot();
        const resource = this._data.resources.find(r => r.id === resourceId);
        this._data.resources = this._data.resources.filter(r => r.id !== resourceId);
        this._invalidateResourceIndex();

        /* Retirer la reference de TOUS les projets. Sans cela, des
           identifiants orphelins s'accumulaient dans resourceIds et
           faussaient les compteurs de l'onglet. */
        this._data.projects.forEach(p => {
            if (Array.isArray(p.resourceIds)) {
                p.resourceIds = p.resourceIds.filter(id => id !== resourceId);
            }
        });

        // Unassign from tasks
        this._data.tasks.forEach(t => {
            if (t.assignee === resourceId) t.assignee = null;
            if (t.assignees) {
                t.assignees = t.assignees.filter(id => id !== resourceId);
            }
        });
        this._save();
        this._emit('resource:delete', resourceId);
        // Sync Supabase + history
        await supabaseStore.deleteResource(resourceId)
            .catch(e => syncLog.record(`suppression ressource « ${resource?.name ?? resourceId} »`, e));
        if (resource) {
            supabaseStore.logHistory(resource.projectId, 'a supprimé la ressource', 'resource', resource.name)
                .catch(e => syncLog.record('historique : suppression ressource', e));
        }
    }

    /* ---- Resource ↔ Project membership ---- */

    getProjectResources(projectId) {
        const project = this._data.projects.find(p => p.id === projectId);
        if (!project) return [];
        /* On parcourt les identifiants du projet (souvent quelques
           unites) au lieu de filtrer TOUTES les ressources. */
        return (project.resourceIds || [])
            .map(id => this.getResource(id))
            .filter(Boolean);
    }

    /** Reconstitue project.resourceIds a partir de resource.projectId.
     *  Necessaire car resourceIds n'est pas persiste (voir le commentaire
     *  dans initFromSupabase). */
    _rebuildProjectResourceIds(liens = null) {
        const parProjet = new Map();

        /* Source privilegiee : la table de liaison project_resources
           (migration 027), qui exprime le PARTAGE entre projets. */
        if (Array.isArray(liens)) {
            for (const l of liens) {
                if (!l || !l.projectId || !l.resourceId) continue;
                if (!parProjet.has(l.projectId)) parProjet.set(l.projectId, []);
                parProjet.get(l.projectId).push(l.resourceId);
            }
        }

        /* Repli : projet proprietaire. Couvre les ressources creees hors
           ligne, pas encore synchronisees. */
        for (const r of this._data.resources) {
            if (!r.projectId) continue;
            if (!parProjet.has(r.projectId)) parProjet.set(r.projectId, []);
            parProjet.get(r.projectId).push(r.id);
        }
        for (const p of this._data.projects) {
            const depuisBase = parProjet.get(p.id) || [];
            const existants  = Array.isArray(p.resourceIds) ? p.resourceIds : [];
            // Union : on ne perd pas un rattachement local plus recent
            p.resourceIds = [...new Set([...existants, ...depuisBase])];
        }
    }

    /** Rattache une ressource a un projet.
     *  Met a jour l'etat local IMMEDIATEMENT (optimiste), et renvoie la
     *  promesse de l'ecriture en base : l'appelant peut l'ignorer (le cas
     *  courant, UI reactive sans attendre le reseau) ou l'attendre quand il
     *  a besoin d'une confirmation que le rattachement a bien atteint le
     *  serveur avant d'agir (ex. avant un rechargement de page) — sans ce
     *  await, un reload immediatement apres le clic pouvait survenir avant
     *  la fin de l'ecriture reseau et faire disparaitre le partage. */
    async addResourceToProject(projectId, resourceId) {
        const project = this._data.projects.find(p => p.id === projectId);
        if (!project) return;
        if (!project.resourceIds) project.resourceIds = [];
        if (project.resourceIds.includes(resourceId)) return;

        this._snapshot();
        project.resourceIds.push(resourceId);
        this._save();
        this._emit('change', null);

        const resource = this.getResource(resourceId);
        if (resource) {
            /* On ne touche PLUS a resource.projectId : il designe le
               projet PROPRIETAIRE, et l'ecraser transfererait la
               propriete au lieu de partager. C'est la table de liaison
               qui exprime l'emprunt. */
            await supabaseStore.upsertResource(resource)
                .catch(e => syncLog.record(`ressource « ${resource.name} » ajoutée au projet`, e));
        }

        /* Persister le rattachement dans project_resources.
           Avant la migration 027, project.resourceIds n'etait stocke
           NULLE PART : il etait remis a zero a chaque rechargement,
           et l'onglet Ressources apparaissait vide. */
        await Promise.resolve(supabaseStore.linkResourceToProject?.(projectId, resourceId))
            .catch(e => {
                syncLog.record('rattachement d\'une ressource au projet', e);
                /* Rollback optimiste : le serveur a refuse le rattachement
                   (RLS, reseau...). Laisser l'etat local tel quel afficherait
                   la ressource comme rattachee alors qu'un rechargement la
                   ferait disparaitre — incoherent et trompeur pour
                   l'utilisateur. */
                project.resourceIds = project.resourceIds.filter(id => id !== resourceId);
                this._save();
                this._emit('change', null);
                throw e;
            });
    }

    /** Detache une ressource d'un projet. Meme contrat que addResourceToProject
     *  : mise a jour locale immediate, promesse de sync renvoyee, rollback
     *  optimiste si le serveur refuse. */
    removeResourceFromProject(projectId, resourceId) {
        const project = this._data.projects.find(p => p.id === projectId);
        if (!project || !project.resourceIds) return Promise.resolve();
        if (!project.resourceIds.includes(resourceId)) return Promise.resolve();
        this._snapshot();
        project.resourceIds = project.resourceIds.filter(id => id !== resourceId);
        this._save();
        this._emit('change', null);

        /* Detacher aussi en base, sinon le rattachement revenait au
           prochain rechargement : _rebuildProjectResourceIds() le
           relisait depuis project_resources. */
        return Promise.resolve(supabaseStore.unlinkResourceFromProject?.(projectId, resourceId))
            .catch(e => {
                syncLog.record('détachement d\'une ressource du projet', e);
                // Rollback optimiste : le serveur n'a pas detache le lien.
                if (!project.resourceIds.includes(resourceId)) {
                    project.resourceIds.push(resourceId);
                    this._save();
                    this._emit('change', null);
                }
                throw e;
            });
    }

    isResourceInProject(projectId, resourceId) {
        const project = this._data.projects.find(p => p.id === projectId);
        return project ? (project.resourceIds || []).includes(resourceId) : false;
    }

    /* ---- Settings ---- */

    getSettings() {
        return { ...this._data.settings };
    }

    async updateSettings(updates) {
        this._data.settings = { ...this._data.settings, ...updates };
        /* Le calendrier voyage dans customization : toute ecriture de
           celle-ci peut l'avoir change. Invalider AVANT d'emettre, pour que
           les abonnes qui re-rendent lisent deja le nouveau calendrier. */
        if (updates.customization) this._invalidateCalendar();
        this._save();
        this._emit('settings:change', this._data.settings);
        // Sync customization to Supabase
        if (updates.customization) {
            await supabaseStore.upsertUserSettings(updates.customization)
                .catch(e => syncLog.record('réglages de personnalisation', e));
        }
    }

    /* ---- Computed Data ---- */

    getProjectStats() {
        const tasks = this.getTasks();
        const nonPhaseTasks = tasks.filter(t => !t.isPhase);
        const activeTasks = nonPhaseTasks.filter(t => t.status !== 'done');
        const project = this.getActiveProject();

        /* La regle de l'organigramme OBS aussi : avancementMoyen (utils.js). */
        const totalProgress = avancementMoyen(tasks) ?? 0;

        const daysRemaining = project
            ? Math.max(0, daysBetween(new Date(), project.endDate))
            : 0;

        const costs = this.getTaskCosts();

        return {
            totalTasks: nonPhaseTasks.length,
            activeTasks: activeTasks.length,
            completedTasks: nonPhaseTasks.filter(t => t.status === 'done').length,
            progress: totalProgress,
            daysRemaining,
            budget: costs.totalCost,
            budgetUsed: costs.totalCostDone,
        };
    }

    /**
     * Compute costs for each task based on assigned resources' rates + fixed costs.
     * For hourly resources: billable_days × 8h × hourlyRate
     * For daily resources (TJM): billable_days × dailyRate
     * billable_days = working days (Mon–Fri) unless project.excludeWeekends=false OR resource.worksWeekends=true
     * Total cost = resource cost + fixedCost
     * Returns { tasks: [{task, durationDays, assignedResources, resourceCost, fixedCost, cost, costDone}], totalCost, totalCostDone }
     */
    getTaskCosts(projectId) {
        const pid = projectId || this._data.activeProjectId;
        const tasks = this.getTasks(pid).filter(t => !t.isPhase && !t.isMilestone);
        const resources = this.getResources();
        const HOURS_PER_DAY = 8;
        // Lu une fois : _getCalendar() mémoïse, mais la boucle est par tâche.
        const cal = this._getCalendar();

        // Whether the project excludes weekends by default (true if not set)
        const project = this._data.projects.find(p => p.id === pid);
        const projectExcludesWeekends = project?.excludeWeekends !== false;

        const result = [];
        let totalCost = 0;
        let totalCostDone = 0;

        for (const task of tasks) {
            const assigneeIds = task.assignees || (task.assignee ? [task.assignee] : []);
            /* Index au lieu d'un find lineaire : on passait de
               O(taches x assignes x ressources) a O(taches x assignes). */
            const assignedResources = assigneeIds
                .map(id => this.getResource(id))
                .filter(Boolean);

            /* Calendar days used for display; working days computed per resource for billing.
               Le décompte ouvré passe par le CALENDRIER du projet, comme
               partout ailleurs dans le moteur. countWorkingDays() ne
               prenait aucun calendrier et tranchait en dur sur
               `day !== 0 && day !== 6` : les jours fériés étaient facturés,
               et les jours ouvrés configurés — un samedi travaillé — ne
               l'étaient pas.
               Le plancher à 1 jour est celui que countWorkingDays()
               appliquait déjà ; le conserver évite qu'une tâche entièrement
               posée sur des jours chômés ne se facture zéro. */
            const calendarDays = Math.max(1, daysBetween(task.startDate, task.endDate) + 1);
            const workingDays  = Math.max(1, workingDaysBetween(task.startDate, task.endDate, cal));

            let resourceCost = 0;
            for (const r of assignedResources) {
                // Resource works weekends if: project doesn't exclude them OR resource override is set
                const billableDays = (projectExcludesWeekends && !r.worksWeekends)
                    ? workingDays
                    : calendarDays;
                if (r.rateType === 'daily' && r.dailyRate) {
                    resourceCost += billableDays * r.dailyRate;
                } else {
                    resourceCost += billableDays * HOURS_PER_DAY * (r.hourlyRate || 0);
                }
            }

            const durationDays = calendarDays; // kept for display
            // Support both new fixedCosts array and legacy fixedCost number
            const fixedCosts = Array.isArray(task.fixedCosts) ? task.fixedCosts : [];
            const fixedCost = fixedCosts.length > 0
                ? fixedCosts.reduce((s, fc) => s + (fc.amount || 0), 0)
                : (task.fixedCost || 0);
            const cost = resourceCost + fixedCost;
            const costDone = cost * (task.progress || 0) / 100;

            totalCost += cost;
            totalCostDone += costDone;

            result.push({
                task,
                durationDays,
                assignedResources: assignedResources.map(r => ({
                    id: r.id, name: r.name,
                    rateType: r.rateType || 'hourly',
                    hourlyRate: r.hourlyRate || 0,
                    dailyRate: r.dailyRate || 0,
                })),
                resourceCost,
                fixedCost,
                fixedCosts,
                cost,
                costDone,
            });
        }

        return { tasks: result, totalCost, totalCostDone };
    }

    getTimelineRange(zoomLevel) {
        const tasks = this.getTasks();

        /* parseISO, jamais `new Date(chaine)` : cette derniere interprete
           'AAAA-MM-JJ' en UTC, alors que les .getFullYear()/.getMonth()
           ci-dessous lisent les composantes LOCALES. A l'ouest de
           Greenwich, minuit UTC du 1er septembre est le 31 aout a 20 h :
           getMonth() repondait AOUT, et la frise s'arretait la veille du
           jour ou finit la derniere tache. C'est la regle que l'en-tete
           d'utils.js pose pour tout le projet.

           SEULES LES DATES VALIDES CONCOURENT AUX BORNES. parseISO('') vaut
           NaN, et Math.min / Math.max propagent NaN : une seule tache sans
           dates — start_date nulle en base, que rowToTask rend en '', ou
           date illisible a l'import Excel — faisait partir les DEUX bornes
           en Invalid Date, a tous les zooms. getDaysBetween() et
           getMonthsBetween() rendaient alors zero colonne, et la frise
           n'avait plus de largeur. Meme forme, et meme predicat, que
           l'origine d'analyzeNetwork() (#91).

           LES DEUX BORNES SE PRENNENT SUR L'UNION des debuts et des fins
           valides, pas sur le plus petit debut et la plus grande fin.
           L'import Excel lit chaque colonne a part : une tache peut n'avoir
           que son debut, ou que sa fin. Bornes prises cote par cote, un
           debut seul posterieur a toutes les fins resterait hors de la
           frise, et un debut seul posterieur a une fin seule INVERSERAIT la
           plage — zero colonne, le symptome meme qu'on corrige. Pour des taches
           entierement datees, debut avant fin, l'union ne change rien.
           Sans AUCUNE date valide, c'est le repli « aucune tache ». */
        const datee = (d) => !!d && !isNaN(parseISO(d).getTime());
        const toutes = tasks.flatMap(t => [t.startDate, t.endDate]).filter(datee).map(d => parseISO(d).getTime());
        if (toutes.length === 0) {
            const today = new Date();
            return {
                start: new Date(today.getFullYear(), today.getMonth(), 1),
                end: addDays(today, 90),
            };
        }
        const minDate = new Date(Math.min(...toutes));
        const maxDate = new Date(Math.max(...toutes));

        if (zoomLevel === 'quarter') {
            // Snap to quarter boundaries with a small margin
            const qStart = new Date(minDate.getFullYear(), Math.floor(minDate.getMonth() / 3) * 3, 1);
            const endQ = Math.floor(maxDate.getMonth() / 3) * 3 + 2;
            const qEnd = new Date(maxDate.getFullYear(), endQ + 1, 0); // last day of end quarter
            return { start: qStart, end: qEnd };
        } else if (zoomLevel === 'month') {
            // Snap to month boundaries (no extra day padding to avoid inflating month count)
            const mStart = new Date(minDate.getFullYear(), minDate.getMonth(), 1);
            const mEnd = new Date(maxDate.getFullYear(), maxDate.getMonth() + 1, 0); // last day of end month
            return { start: mStart, end: mEnd };
        } else {
            // Day/Week: add some padding in days
            return {
                start: addDays(minDate, -7),
                end: addDays(maxDate, 14),
            };
        }
    }

    /* ---- Critical Path ---- */

    /**
     * Compute the critical path: the longest chain of dependent tasks
     * that determines the project minimum duration.
     * Returns an array of task IDs on the critical path.
     */
    getCriticalPath() {
        return this.analyzeNetwork().critical;
    }

    /** Analyse du reseau du projet actif : chemin critique ET marge totale.
     *
     *  C'EST LE CALCUL DE getCriticalPath(), PAS UN SECOND. Le controle DCMA
     *  a besoin de la marge totale de chaque tache (points 6, 7, 12) ; la
     *  recalculer ailleurs aurait ouvert une quatrieme divergence entre deux
     *  implementations de la meme regle — voir plus bas #56, #57 et #66.
     *  getCriticalPath() renvoie donc .critical de cette analyse, inchange.
     *
     *  @returns {{critical: string[], float: Object<string, number>, projectEnd: number|null,
     *            margeFin: Object<string, number>, margeContrainte: Object<string, number>}}
     *           float : marge totale par tache (hors phases), en jours OUVRES :
     *             le minimum de margeFin et de margeContrainte ;
     *           margeFin : la marge bornee par la seule fin du projet (par
     *             les liens) ;
     *           margeContrainte : la marge bornee par les seules contraintes
     *             de date, Infinity sans contrainte en aval ;
     *           projectEnd : fin du projet en rang de jour ouvre (borne exclusive). */
    analyzeNetwork() {
        const tasks = this.getTasks().filter(t => !t.isPhase);
        if (tasks.length === 0) return { critical: [], float: {}, projectEnd: null, margeFin: {}, margeContrainte: {} };

        const taskMap = {};
        tasks.forEach(t => { taskMap[t.id] = t; });

        /* Adjacence PORTEUSE DU LIEN, pas seulement de l'identifiant : le
           TYPE fait partie de la contrainte au meme titre que le
           predecesseur. L'ignorer revenait a lire tout lien comme un
           Fin->Debut — voir la passe arriere.

           Le DECALAGE l'est aussi : il sert plus bas a calculer, par les
           fonctions memes du planificateur, la date que le lien exige du
           successeur. */
        const successorsOf = {};
        const predecessorsOf = {};
        tasks.forEach(t => {
            successorsOf[t.id] = [];
            predecessorsOf[t.id] = [];
        });
        tasks.forEach(t => {
            (t.dependencies || []).forEach(dep => {
                const predId = dep.taskId;
                if (taskMap[predId]) {
                    const lien = {
                        predId,
                        succId: t.id,
                        type: dep.type || 'FS',
                        lag: Number(dep.lag) || 0,   // absent ou invalide => 0
                    };
                    successorsOf[predId].push(lien);
                    predecessorsOf[t.id].push(lien);
                }
            });
        });

        /* TOUT LE RESEAU EST EN JOURS OUVRES, comme le planificateur.
         *
         * _computeConstrainedDates() ne connait que les jours ouvres — span
         * par workingDaysBetween(), placement par nextWorkingDay() et
         * addWorkingDays(). Compter ici en jours CALENDAIRES revenait a
         * mesurer un planning avec une autre regle que celle qui l'a
         * construit : une tache enjambant un week-end paraissait plus
         * longue qu'elle n'est, et un successeur en Fin->Debut etait place
         * le lendemain calendaire de son predecesseur, samedi compris. Les
         * deux erreurs s'ajoutaient, et le verdict pouvait s'inverser.
         *
         * L'origine est la date de debut la plus precoce du projet. Les
         * dates ISO se comparent comme des chaines, l'ordre lexicographique
         * etant ici l'ordre chronologique.
         *
         * SEULES LES DATES VALIDES Y CONCOURENT. La chaine vide precede
         * toute date ISO : une tache sans dates — start_date nulle en base,
         * que rowToTask rend en '', ou date illisible a l'import Excel —
         * devenait l'origine. rang() rendait alors 0 pour toutes les dates,
         * et les marges de TOUT le reseau etaient fausses.
         *
         * Sans AUCUNE date de debut valide, il n'y a pas d'origine, et rang()
         * reste a 0 : null, passe a workingDaysBetween(), se lirait comme le
         * 1er janvier 1970 et creuserait des marges de milliers de jours. */
        const cal = this._getCalendar();
        const datee = (d) => !!d && !isNaN(parseISO(d).getTime());
        const origine = tasks.reduce(
            (mini, t) => (datee(t.startDate) && (mini === null || t.startDate < mini)) ? t.startDate : mini, null);
        /* workingDaysBetween compte les jours ouvres de l'intervalle FERME :
           il vaut 1 pour l'origine elle-meme, d'ou le -1 pour obtenir un
           rang qui part de zero. */
        const rang = (date) => origine === null ? 0 : Math.max(0, workingDaysBetween(origine, date, cal) - 1);

        /* ES ET EF SONT LUS SUR LE PLANNING, PAS RECALCULES.
         *
         * C'est le changement de principe de cette version, et il vise la
         * cause commune de #56, #57 et du present defaut : la fonction
         * RE-DERIVAIT le placement des taches a partir des liens, alors que
         * _computeConstrainedDates() l'avait deja fait. Deux implementations
         * de la meme regle, qui ont diverge trois fois.
         *
         * Les taches sont deja la ou leurs contraintes les mettent —
         * applyPredecessorConstraints() s'en charge a chaque edition. Leur
         * date de debut EST leur debut au plus tot. Le reseau n'a donc plus
         * a la deviner, et l'ancrage des racines introduit par #57 s'en
         * trouve generalise : toute tache est ancree sur sa date reelle. */
        const es = {};          // debut au plus tot, en rang de jour ouvre
        const ef = {};          // fin au plus tot, borne EXCLUSIVE
        const duration = {};
        tasks.forEach(t => {
            duration[t.id] = Math.max(1, workingDaysBetween(t.startDate, t.endDate, cal) || 1);
            es[t.id] = rang(t.startDate);
            ef[t.id] = es[t.id] + duration[t.id];
        });

        // Tri topologique : la passe arriere remonte les successeurs d'abord.
        const visited = new Set();
        const order = [];
        const visit = (id) => {
            if (visited.has(id)) return;
            visited.add(id);
            predecessorsOf[id].forEach(lien => visit(lien.predId));
            order.push(id);
        };
        tasks.forEach(t => visit(t.id));

        /* ECART EXIGE PAR CHAQUE LIEN, EN JOURS OUVRES.
         *
         * C'est ici que le decalage entre dans le calcul, et la nuance
         * decide de tout : l'ecart est celui que le lien EXIGE, pas la
         * distance qu'on observe entre les deux taches.
         *
         * Lire la distance constatee serait tentant — le planificateur a
         * deja tout place — mais cela figerait la MARGE dans le reseau.
         * Une branche courte qui finit trois jours avant que son successeur
         * n'ait besoin d'elle a precisement trois jours de marge ; prendre
         * ces trois jours pour une contrainte revient a la lui retirer, et
         * toutes les taches deviennent critiques.
         *
         * L'ecart est donc calcule en appliquant le lien aux dates REELLES
         * du predecesseur, PAR LA FONCTION MEME DE _computeConstrainedDates :
         * exigenceDuLien() (utils.js). C'est ce qui empeche les deux calculs
         * de diverger a nouveau : ils ne se ressemblent pas, ils appellent
         * le meme code.
         *
         * Cela resout aussi la question des unites. Les decalages sont en
         * jours CALENDAIRES a dessein — instruction d'un permis, sechage,
         * livraison — et il n'existe PAS de conversion constante vers les
         * jours ouvres : cinq jours poses un mardi n'en recouvrent pas
         * autant que cinq jours poses un jeudi. En passant par la date que
         * le lien impose, la conversion se fait au bon endroit du
         * calendrier, une fois, sans avoir a etre formulee. */
        /* rang() attend une chaine ISO ; exigenceDuLien() et
           dateEffectiveContrainte() rendent une Date. */
        const rangDate = (d) => rang(formatDateISO(d));

        const liens = [];
        tasks.forEach(t => liens.push(...predecessorsOf[t.id]));
        liens.forEach(lien => {
            const { predId, type, lag } = lien;
            /* Un type inconnu se lit en Fin->Debut, comme dans la passe
               arriere ; exigenceDuLien() rendrait null. */
            const typeLu = (type === 'SS' || type === 'FF' || type === 'SF') ? type : 'FS';
            const { borne, date } = exigenceDuLien({ type: typeLu, lag }, taskMap[predId], cal);
            /* Le successeur DEBUTE au plus tot a `date` (FS, SS) ou TERMINE
               au plus tot a `date` (FF, SF) ; ef est la borne EXCLUSIVE,
               d'ou le +1 pour une fin. L'ecart part de la fin du
               predecesseur (FS, FF) ou de son debut (SS, SF). */
            const exige = borne === 'debut' ? rangDate(date) : rangDate(date) + 1;
            const depuis = (typeLu === 'FS' || typeLu === 'FF') ? ef[predId] : es[predId];
            lien.ecart = exige - depuis;
        });

        const projectEnd = Math.max(...tasks.map(t => ef[t.id]));

        /* BORNES DES CONTRAINTES DE DATE, en rang de jour ouvre de la date
           EFFECTIVE — celle du placement, dateEffectiveContrainte() —, et
           sur la fin au plus tard (borne exclusive, comme lf) :
             SNLT, MSO   debut au plus tard <= D  =>  lf <= rang(D) + duree
             FNLT, MFO   fin au plus tard   <= D  =>  lf <= rang(D) + 1
             SNET, FNET  rien : « au plus tot » ne retient pas une tache
                         qui glisse, comme dans MS Project.
           Une MSO ou une MFO tenue a donc une marge au plus nulle : elle ne peut pas
           bouger d'un jour sans violer sa contrainte, et elle est critique,
           comme dans MS Project et P6. La contrainte est lue par
           contrainteDe() : une valeur illisible ne borne rien. */
        const borneContrainte = {};
        tasks.forEach(t => {
            const c = contrainteDe(t);
            let b = Infinity;
            if (c) {
                const D = rangDate(dateEffectiveContrainte(c.type, c.date, cal));
                if (c.type === 'SNLT' || c.type === 'MSO') b = D + duration[t.id];
                else if (c.type === 'FNLT' || c.type === 'MFO') b = D + 1;
            }
            borneContrainte[t.id] = b;
        });

        /* Passe arriere : DEUX TABLEAUX, DANS LA MEME PASSE.
             lsFin, lfFin  bornes par la seule fin du projet (projectEnd) :
                           la marge PAR LES LIENS, celle d'avant les
                           contraintes ;
             lsC, lfC      bornes par les seules contraintes de date
                           (Infinity sans contrainte en aval).
           La passe n'est faite que de min et de soustractions d'un ecart
           fixe : bornee par les deux a la fois, elle donnerait, tache par
           tache, le minimum des deux. Les garder separes ne coute qu'un
           calcul de plus par lien, et dit d'ou vient la marge : le point 12
           du DCMA ne retient que les taches critiques par les liens, et une
           echeance ne deplace que margeFin (points 6 et 7 de dcma.js). */
        const lsFin = {}, lfFin = {};
        const lsC = {}, lfC = {};

        /* Passe arriere, symetrique de la passe avant : un lien qui contraint
           le DEBUT du successeur borne le DEBUT du predecesseur, un lien qui
           contraint sa FIN borne la FIN du predecesseur.

           LA BORNE projectEnd RESTE APPLIQUEE MEME QUAND LA TACHE A DES
           SUCCESSEURS, et ce n'est pas une precaution : une tache qui n'a que
           des successeurs en SS ne voit sa FIN contrainte par personne. La
           retarder retarderait pourtant la fin du projet, puisque c'est elle
           qui la porte. Sans cette borne, elle recevrait une marge qu'elle
           n'a pas. */
        const remonter = (id, ls, lf, borne) => {
            let finMaxi   = null;   // contrainte portant sur la fin
            let debutMaxi = null;   // contrainte portant sur le debut
            successorsOf[id].forEach(({ succId, type, ecart }) => {
                if (type === 'SS') {
                    const c = ls[succId] - ecart;
                    if (debutMaxi === null || c < debutMaxi) debutMaxi = c;
                } else if (type === 'FF') {
                    const c = lf[succId] - ecart;
                    if (finMaxi === null || c < finMaxi) finMaxi = c;
                } else if (type === 'SF') {
                    const c = lf[succId] - ecart;
                    if (debutMaxi === null || c < debutMaxi) debutMaxi = c;
                } else {                                   // FS
                    const c = ls[succId] - ecart;
                    if (finMaxi === null || c < finMaxi) finMaxi = c;
                }
            });
            let fin = finMaxi !== null ? Math.min(finMaxi, borne) : borne;
            if (debutMaxi !== null && debutMaxi + duration[id] < fin) {
                fin = debutMaxi + duration[id];
            }
            lf[id] = fin;
            ls[id] = fin - duration[id];
        };
        for (let i = order.length - 1; i >= 0; i--) {
            const id = order[i];
            remonter(id, lsFin, lfFin, projectEnd);
            remonter(id, lsC, lfC, borneContrainte[id]);
        }

        /* Chemin critique : les taches de marge (ls - es) NULLE OU NEGATIVE.
           Une marge negative dit que la tache est deja en retard sur ce que
           ses successeurs exigent (un lien qui n'est pas tenu) : elle est
           plus que critique, pas hors du chemin. C'est la regle de MS
           Project et de P6, « critique si marge <= 0 ». Ne retenir que la
           marge nulle (Math.abs(float) < 0.001) l'en faisait sortir : elle
           n'etait pas surlignee, et le point 12 du DCMA ne pouvait pas la
           choisir pour le retard. Seule la borne basse tombe ; la borne
           haute, 0.001, est celle d'avant.

           La marge est le minimum des deux : une tache contrainte peut etre
           critique par sa contrainte seule. Sans contrainte, margeContrainte
           vaut Infinity partout, et la marge est margeFin, au bit pres. */
        const critical = [];
        const floatById = {};
        const margeFin = {};
        const margeContrainte = {};
        tasks.forEach(t => {
            margeFin[t.id] = lsFin[t.id] - es[t.id];
            margeContrainte[t.id] = lsC[t.id] - es[t.id];
            const float = Math.min(margeFin[t.id], margeContrainte[t.id]);
            floatById[t.id] = float;
            if (float < 0.001) {
                critical.push(t.id);
            }
        });

        return { critical, float: floatById, projectEnd, margeFin, margeContrainte };
    }

    /** Placement qu'obtiendra `task` une fois enregistree par la fiche, SANS
     *  RIEN ECRIRE : ses dates recalees sur des jours ouvres comme le font
     *  updateTask() et addTask() (_snapToWorkingDays), puis placees par
     *  _computeConstrainedDates(), comme le fera ensuite
     *  applyPredecessorConstraints(). Les predecesseurs sont lus dans le
     *  store.
     *
     *  C'est l'apercu de la fiche (task-modal.js) : il annonce le placement
     *  et les liens rompus PAR LE CALCUL MEME de l'enregistrement, et non
     *  par une copie de la regle qui finirait par en diverger.
     *
     *  @returns {{startDate: string, endDate: string}|null} null pour une
     *           phase ou des dates manquantes */
    placementPrevu(task) {
        if (!task || task.isPhase || !task.startDate || !task.endDate) return null;
        const cale = this._snapToWorkingDays(task.startDate, task.endDate);
        return this._computeConstrainedDates({ ...task, ...cale }) || cale;
    }

    /** Les conflits de contrainte du projet ACTIF : chaque lien qu'une
     *  contrainte dure rompt, et chaque contrainte que les dates de sa
     *  tache ne tiennent pas (conflitsContraintes, utils.js). Le calendrier
     *  est celui de l'UTILISATEUR (ses reglages) : un collegue dont le
     *  calendrier differe peut voir une autre liste, et la liste le dit. */
    getConflitsContraintes() {
        return conflitsContraintes(this.getTasks(), (id) => this.getTask(id), this._getCalendar());
    }

    /** Dates qu'imposeraient a `task` ses predecesseurs, lus dans `getTask`
     *  plutot que dans le store, et sa contrainte de date.
     *
     *  C'est _computeConstrainedDates() — le calcul meme du placement —
     *  applique a une COPIE des taches. Le test du chemin critique (DCMA,
     *  point 12) rejoue ainsi le planning avec un retard injecte, sans rien
     *  modifier ni ecrire : applyPredecessorConstraints(),
     *  propagateDependencies() et _recalculatePhase() ecrivent dans
     *  Supabase, et ne doivent jamais toucher une copie. */
    computeConstrainedDatesIn(task, getTask) {
        const cal = this._getCalendar();
        return this._computeConstrainedDates.call({ getTask, _getCalendar: () => cal }, task);
    }

    /* ---- Import ---- */

    /** Importe un projet depuis un JSON exporté. Attend la fin de la
     *  synchronisation Supabase avant de retourner : sans cela, un rechargement
     *  de page juste après l'import (ex. fin de test E2E) repartait de l'état
     *  serveur précédent et le projet importé disparaissait purement et
     *  simplement, jamais persisté (même anti-pattern que deleteProject). */
    async importProject(jsonData) {
        this._snapshot();
        try {
            const data = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
            if (data.project && data.tasks) {
                // Assign new IDs to avoid conflicts
                const idMap = {};
                const newProjectId = generateId();
                idMap[data.project.id] = newProjectId;

                const newProject = {
                    ...data.project,
                    color: couleurHex(data.project.color, null),
                    zoomLevel: zoomProjet(data.project.zoomLevel),   // hors liste : projet refuse par la base
                    id: newProjectId,
                    calendar: this._calendrierDeNaissance(data.project.calendar),
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                };
                this._data.projects.push(newProject);

                // Map task IDs
                data.tasks.forEach(t => {
                    idMap[t.id] = generateId();
                });

                // Import tasks with remapped IDs
                data.tasks.forEach(t => {
                    const newTask = {
                        ...t,
                        color: couleurHex(t.color),   // le fichier est du texte libre (migration 043)
                        status: statutTache(t.status),       // hors liste : refusee par la base
                        priority: prioriteTache(t.priority), // (tasks_status_check, tasks_priority_check)
                        progress: avancementTache(t.progress), // entier de 0 a 100, sinon refusee
                        id: idMap[t.id],
                        projectId: newProjectId,
                        parentId: t.parentId ? (idMap[t.parentId] || null) : null,
                        assignees: t.assignees || (t.assignee ? [t.assignee] : []),
                        dependencies: (t.dependencies || []).map(d => {
                            if (typeof d === 'string') {
                                return { taskId: idMap[d] || d, type: 'FS' };
                            }
                            /* Le decalage voyage avec le lien : l'export le
                               contient, l'omettre ici effacait toute avance et
                               tout retard au reimport. Meme forme que la
                               modale (task-modal.js, _getSelectedPredecessors). */
                            return { taskId: idMap[d.taskId] || d.taskId, type: d.type || 'FS', lag: Number(d.lag) || 0 };
                        }),
                    };
                    this._data.tasks.push(newTask);
                    this._invalidateTaskIndex();
        this._invalidateResourceIndex();
                });

                /* Ressources du fichier. Une ressource qui existe deja (meme
                   nom, meme role) est EMPRUNTEE : la copie la rattache par une
                   ligne project_resources, et son projet proprietaire
                   (resources.project_id, migration 027) ne change pas. La
                   reecrire avec projectId = la copie la donnait a la copie, et
                   supprimer la copie la supprimait en cascade, avec ses
                   affectations dans tous les projets. L'export JSON ecrit
                   toutes les ressources du compte : reimporte, il les donnait
                   toutes. Une ressource nouvelle, elle, appartient a la copie.
                   Meme partage qu'a l'import Excel et MS Project
                   (_persisterImport). */
                const ressourcesCreees = [];
                const ressourcesEmpruntees = [];
                if (data.resources) {
                    data.resources.forEach(r => {
                        const exists = this._data.resources.find(
                            existing => existing.name === r.name && existing.role === r.role
                        );
                        if (!exists) {
                            const newId = generateId();
                            idMap[r.id] = newId;
                            const creee = { ...r, id: newId, projectId: newProjectId, color: couleurHex(r.color) };
                            this._data.resources.push(creee);
                            ressourcesCreees.push(creee);
                            this._invalidateResourceIndex();
                        } else {
                            idMap[r.id] = exists.id;
                            if (!ressourcesCreees.includes(exists) && !ressourcesEmpruntees.includes(exists)) {
                                ressourcesEmpruntees.push(exists);
                            }
                        }
                    });

                    // Remap assignee IDs in imported tasks
                    this._data.tasks
                        .filter(t => t.projectId === newProjectId)
                        .forEach(t => {
                            if (t.assignee && idMap[t.assignee]) t.assignee = idMap[t.assignee];
                            if (t.assignees) {
                                t.assignees = t.assignees.map(id => idMap[id] || id);
                            }
                        });
                }

                this._data.settings.activeProjectId = newProjectId;
                this._save();

                // Sync to Supabase (project → resources → tasks), attendu par
                // l'appelant avant de considérer l'import terminé.
                const user = await auth.getUser();
                if (user) {
                    try {
                        await this._upsertProjectGuarded(newProject, user.id);
                    } catch (e) {
                        syncLog.record(`import : projet « ${newProject.name} »`, e);
                    }
                    /* Ressources : celles que l'import cree lui appartiennent ;
                       les autres sont empruntees, sans toucher a leur projet
                       proprietaire (voir plus haut). */
                    for (const res of ressourcesCreees) {
                        await supabaseStore.upsertResource(res).catch(e =>
                            syncLog.record(`import : ressource « ${res.name} »`, e)
                        );
                    }
                    for (const res of ressourcesEmpruntees) {
                        await Promise.resolve(supabaseStore.linkResourceToProject?.(newProjectId, res.id))
                            .catch(e => syncLog.record(`import : partage ressource « ${res.name} »`, e));
                    }
                    // Tasks: chaque parent avant ses enfants, a tous les niveaux
                    const sorted = parentsAvantEnfants(data.tasks);
                    for (const t of sorted) {
                        const newTask = this._data.tasks.find(tk => tk.id === idMap[t.id]);
                        if (newTask) {
                            await supabaseStore.upsertTask(newTask).catch(e =>
                                syncLog.record(`import : tâche « ${newTask.name} »`, e)
                            );
                            /* Les assignes ne sont PAS portes par upsertTask :
                               rowToTask() les initialise a [] avec la mention
                               « recharge separement via task_assignees ». Les
                               ids sont pourtant deja remappes ci-dessus — ils
                               ne manquaient qu'a l'ecriture, et disparaissaient
                               donc au rechargement suivant.
                               syncTaskAssignees() leve en cas d'echec : sans
                               ce catch, tout l'import s'arreterait sur
                               « Import failed ». */
                            if (newTask.assignees?.length) {
                                await supabaseStore.syncTaskAssignees(newTask.id, newTask.assignees)
                                    .catch(e => syncLog.record(`import : ressources affectées à « ${newTask.name} »`, e));
                            }
                        }
                    }
                }

                /* Les phases suivent leurs enfants dès l'import, comme au
                   chargement (_loadProjectData) : sans cela, elles gardaient
                   les dates et l'avancement du fichier jusqu'au
                   rechargement suivant. APRÈS les écritures ci-dessus :
                   _recalculatePhase écrit chaque phase en base sans
                   attendre, et une sous-phase ne doit pas y partir avant sa
                   phase parente. */
                this._recalculerToutesLesPhases(this._data.tasks.filter(t => t.projectId === newProjectId && t.isPhase));
                this._save();

                this._emit('project:import', newProjectId);
                return newProject;
            }
        } catch (e) {
            console.error('Import failed:', e);
        }
        return null;
    }

    exportAllProjects() {
        const projects = this.getProjects();
        const allTasks = [];
        projects.forEach(p => {
            const tasks = this.getTasks(p.id);
            allTasks.push(...tasks);
        });
        return {
            version: 2,
            type: 'full-backup',
            projects,
            tasks: allTasks,
            resources: this.getResources(),
            customization: this._data.settings.customization || {},
            exportedAt: new Date().toISOString(),
        };
    }

    async importAllProjects(jsonData) {
        this._snapshot();
        try {
            const data = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
            if (data.type !== 'full-backup' || !data.projects || !data.tasks) return null;

            const idMap = {};
            let lastProjectId = null;

            // 1. Préparer les IDs des ressources (sans les ajouter encore)
            /* Une ressource qui existe deja (meme nom, meme role) est
               EMPRUNTEE par le projet restaure, comme a l'import d'un projet
               (voir importProject) : son projet proprietaire ne change pas. */
            const empruntees = new Set();
            if (data.resources) {
                data.resources.forEach(r => {
                    const exists = this._data.resources.find(
                        existing => existing.name === r.name && existing.role === r.role
                    );
                    idMap[r.id] = exists ? exists.id : generateId();
                    if (exists) empruntees.add(exists.id);
                });
            }

            // 2. Importer les projets (et remplir idMap pour les projets)
            data.projects.forEach(proj => {
                const newProjectId = generateId();
                idMap[proj.id] = newProjectId;
                lastProjectId = newProjectId;

                // Remap resourceIds du projet
                const resourceIds = (proj.resourceIds || []).map(id => idMap[id] || id);

                this._data.projects.push({
                    ...proj,
                    color: couleurHex(proj.color, null),
                    zoomLevel: zoomProjet(proj.zoomLevel),   // hors liste : projet refuse par la base
                    id: newProjectId,
                    resourceIds,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                });
            });

            // 3. Ajouter les ressources avec projectId remappé
            if (data.resources) {
                data.resources.forEach(r => {
                    const exists = this._data.resources.find(res => res.id === idMap[r.id]);
                    if (!exists) {
                        this._data.resources.push({
                            ...r,
                            color: couleurHex(r.color),
                            id: idMap[r.id],
                            projectId: idMap[r.projectId] || r.projectId,
                        });
                        this._invalidateResourceIndex();
                    }
                });
            }

            // Remap task IDs
            data.tasks.forEach(t => {
                idMap[t.id] = generateId();
            });

            // Import tasks with remapped IDs
            data.tasks.forEach(t => {
                const newTask = {
                    ...t,
                    color: couleurHex(t.color),   // le fichier est du texte libre (migration 043)
                    status: statutTache(t.status),       // hors liste : refusee par la base
                    priority: prioriteTache(t.priority), // (tasks_status_check, tasks_priority_check)
                    progress: avancementTache(t.progress), // entier de 0 a 100, sinon refusee
                    id: idMap[t.id],
                    projectId: idMap[t.projectId] || t.projectId,
                    parentId: t.parentId ? (idMap[t.parentId] || null) : null,
                    assignees: (t.assignees || (t.assignee ? [t.assignee] : [])).map(id => idMap[id] || id),
                    assignee: t.assignee ? (idMap[t.assignee] || t.assignee) : null,
                    dependencies: (t.dependencies || []).map(d => {
                        if (typeof d === 'string') {
                            return { taskId: idMap[d] || d, type: 'FS' };
                        }
                        // Le decalage voyage avec le lien : voir importProject().
                        return { taskId: idMap[d.taskId] || d.taskId, type: d.type || 'FS', lag: Number(d.lag) || 0 };
                    }),
                };
                this._data.tasks.push(newTask);
                this._invalidateTaskIndex();
        this._invalidateResourceIndex();
            });

            if (lastProjectId) {
                this._data.settings.activeProjectId = lastProjectId;
            }
            // Restore customization (logo, avatar, etc.)
            if (data.customization) {
                this._data.settings.customization = { ...this._data.settings.customization, ...data.customization };
            }
            this._save();

            // Sync imported projects and resources to Supabase
            // NOTE: emit is deferred until AFTER Supabase sync to avoid race conditions
            // (task upsert would fail if project doesn't exist in Supabase yet)
            const user = await auth.getUser();
            console.log('[import] Supabase sync start, user:', user?.id);
            if (user) {
                // 1. Projects first
                for (const proj of data.projects) {
                    const mappedProj = this._data.projects.find(p => p.id === idMap[proj.id]);
                    console.log('[import] syncing project:', mappedProj?.id, mappedProj?.name);
                    if (mappedProj) {
                        try {
                            await this._upsertProjectGuarded(mappedProj, user.id);
                            console.log('[import] project saved OK:', mappedProj.id);
                        } catch (e) {
                            syncLog.record(`import : projet « ${mappedProj.name} »`, e);
                        }
                    }
                }
                /* 2. Ressources : une ressource creee appartient au projet
                   restaure ; une ressource existante est empruntee, son
                   projet proprietaire ne change pas (voir plus haut). */
                for (const res of (data.resources || [])) {
                    const mappedRes = this._data.resources.find(r => r.id === idMap[res.id]);
                    if (mappedRes && empruntees.has(mappedRes.id)) {
                        const emprunteur = idMap[res.projectId];
                        if (emprunteur) {
                            await Promise.resolve(supabaseStore.linkResourceToProject?.(emprunteur, mappedRes.id))
                                .catch(e => syncLog.record(`import : partage ressource « ${mappedRes.name} »`, e));
                        }
                    } else if (mappedRes) {
                        const syncRes = { ...mappedRes, projectId: idMap[res.projectId] || mappedRes.projectId };
                        try {
                            await supabaseStore.upsertResource(syncRes);
                        } catch (e) {
                            syncLog.record(`import : ressource « ${syncRes.name} »`, e);
                        }
                    }
                }
                // 3. Tasks: chaque parent avant ses enfants, a tous les niveaux
                const sortedTasks = parentsAvantEnfants(data.tasks);
                for (const task of sortedTasks) {
                    const newTask = this._data.tasks.find(t => t.id === idMap[task.id]);
                    if (newTask) {
                        try {
                            await supabaseStore.upsertTask(newTask);
                            /* Même omission que dans importProject ci-dessus,
                               et même correctif. Les ids d'assignés sont déjà
                               remappés au moment de la construction de la
                               tâche ; seule l'écriture manquait.
                               Couvert depuis par import-json.spec.js, « la
                               restauration d'une sauvegarde globale conserve
                               les assignés ». Ce test filtre la sauvegarde
                               pour n'en garder qu'un projet : cette fonction
                               ne renomme pas les copies, et restaurer la
                               sauvegarde entière du compte de test y
                               dupliquerait le seed persistant à l'identique. */
                            if (newTask.assignees?.length) {
                                await supabaseStore.syncTaskAssignees(newTask.id, newTask.assignees);
                            }
                        } catch (e) {
                            syncLog.record(`import : tâche « ${newTask.name} »`, e);
                        }
                    }
                }
                console.log('[import] Supabase sync complete');
            } else {
                console.warn('[import] no authenticated user, skipping Supabase sync');
            }

            // Emit AFTER sync so _loadProjectData doesn't race against Supabase writes
            this._emit('project:import', lastProjectId);

            return { count: data.projects.length };
        } catch (e) {
            console.error('Import all projects failed:', e);
        }
        return null;
    }

    /** ATTENTION — asynchrone depuis l'ajout de la persistance. L'appelant
     *  DOIT l'attendre : une promesse est toujours vraie, donc un `if
     *  (result)` posé sur l'appel non attendu rendrait la garde d'entrée
     *  inopérante et réafficherait un toast de succès sur un import refusé.
     *  Voir js/app.js, branche ext === 'xml'. */
    /** Les avertissements du dernier import MS Project, une seule fois :
     *  la lecture les vide. [{ type: 'alap', nom }] */
    getAvertissementsImport() {
        const a = this._avertissementsImport || [];
        this._avertissementsImport = [];
        return a;
    }

    async importFromMSProjectXML(xmlString) {
        try {
            const parser = new DOMParser();
            const doc = parser.parseFromString(xmlString, 'application/xml');
            const ns = 'http://schemas.microsoft.com/project';

            const getTag = (el, tag) => {
                const node = el.getElementsByTagNameNS(ns, tag)[0] || el.getElementsByTagName(tag)[0];
                return node ? node.textContent.trim() : '';
            };

            const taskEls = Array.from(doc.getElementsByTagNameNS(ns, 'Task').length
                ? doc.getElementsByTagNameNS(ns, 'Task')
                : doc.getElementsByTagName('Task'));

            /* Refuser ce qui n'est pas un planning MS Project.
             *
             * DOMParser ne lève pas sur du XML mal formé : il renvoie un
             * document dont la racine est <parsererror>. Sans ce garde-fou,
             * n'importe quel .xml — y compris du HTML, un fichier vide ou un
             * XML d'une autre application — produisait un projet vide nommé
             * « Projet importé (XML) », le rendait actif, et l'appelant
             * affichait un toast de SUCCÈS : l'utilisateur perdait de vue son
             * projet en cours sans le moindre avertissement.
             *
             * Le critère est l'absence de <Task>, pas l'absence de contenu :
             * un vrai fichier MS Project vide porte malgré tout la tâche
             * récapitulative UID 0, et reste donc importable.
             *
             * Ce contrôle précède _snapshot() à dessein. L'instantané vide la
             * pile de redo (voir _snapshot) ; le prendre avant de savoir si
             * l'import aura lieu ferait payer à l'utilisateur son historique
             * pour un fichier finalement rejeté. */
            if (doc.getElementsByTagName('parsererror').length || !taskEls.length) {
                console.error('MS Project XML import failed: aucune tâche trouvée (fichier non MS Project ou XML invalide)');
                return null;
            }

            this._snapshot();

            const projectName = getTag(doc.documentElement, 'Name') || 'Projet importé (XML)';
            const resEls = Array.from(doc.getElementsByTagNameNS(ns, 'Resource').length
                ? doc.getElementsByTagNameNS(ns, 'Resource')
                : doc.getElementsByTagName('Resource'));
            const assignEls = Array.from(doc.getElementsByTagNameNS(ns, 'Assignment').length
                ? doc.getElementsByTagNameNS(ns, 'Assignment')
                : doc.getElementsByTagName('Assignment'));

            const newProjectId = generateId();
            /* Avertissements de l'import, lus ensuite par l'appelant
               (getAvertissementsImport) : ce que le fichier porte et que
               l'application ne sait pas garder. */
            this._avertissementsImport = [];
            const calendrier = this._getCalendar();
            const uidToId = {};
            const resUidToId = {};
            const tasks = [];
            const resources = [];

            // Parse resources (skip UID 0 which is the blank resource)
            resEls.forEach(el => {
                const uid = getTag(el, 'UID');
                const name = getTag(el, 'Name');
                if (uid === '0' || !name) return;
                const id = generateId();
                resUidToId[uid] = id;
                /* projectId est indispensable, et pas seulement pour l'affichage :
                   resources.project_id est `uuid not null` (migration 001), donc
                   une ressource sans projet propriétaire ne peut PAS être écrite
                   en base. C'est aussi la source de repli de
                   _rebuildProjectResourceIds() au rechargement. */
                resources.push({ id, name, projectId: newProjectId, role: '', color: this._randomColor() });
            });

            // Parse tasks (skip UID 0 which is the project summary)
            const parentMap = {};
            taskEls.forEach(el => {
                const uid = getTag(el, 'UID');
                if (uid === '0') return;

                /* Ligne nulle. MS Project marque ainsi les lignes vides d'un
                   planning : <IsNull>1</IsNull>, défini par la documentation
                   pour Task comme pour Resource.

                   Sans ce garde, une telle ligne devenait une tâche à part
                   entière : le repli `getTag(el,'Name') || 'Tâche sans nom'`
                   ci-dessous lui fabriquait un nom, la rendant indistinguable
                   d'une vraie tâche. Elle occupait de surcroît son niveau dans
                   parentMap et volait la paternité des tâches suivantes.

                   La boucle des ressources, elle, échappe au défaut par
                   accident : son garde `!name` écarte les ressources nulles,
                   qui n'ont pas de Name. Rien d'équivalent ne protégeait les
                   tâches, précisément à cause du nom de repli. */
                if (getTag(el, 'IsNull') === '1') return;

                const outlineLevel = parseInt(getTag(el, 'OutlineLevel')) || 1;
                const isSummary = getTag(el, 'Summary') === '1';
                const startStr = getTag(el, 'Start');
                const finishStr = getTag(el, 'Finish');
                const name = getTag(el, 'Name') || 'Tâche sans nom';
                const pct = parseInt(getTag(el, 'PercentComplete')) || 0;

                const startDate = startStr ? startStr.substring(0, 10) : '';
                const endDate = finishStr ? finishStr.substring(0, 10) : '';

                /* Dates reelles (<ActualStart>, <ActualFinish>), leur partie
                   date, par la regle unique (datesReellesDe) : une Fin
                   reelle seule prend le debut prevu, une date illisible est
                   ecartee. Une recapitulative n'en porte pas : la phase les
                   tire de ses enfants (_recalculatePhase). */
                const reel = isSummary ? { debut: null, fin: null } : datesReellesDe({
                    startDate,
                    actualStart: (getTag(el, 'ActualStart') || '').substring(0, 10),
                    actualFinish: (getTag(el, 'ActualFinish') || '').substring(0, 10),
                });

                /* Contrainte de date (<ConstraintType>, <ConstraintDate>).
                   Une recapitulative n'en porte pas : une phase suit ses
                   enfants. « Le plus tard possible » n'existe pas ici
                   (decision de l'utilisateur) : la tache arrive en « des
                   que possible », et l'avertissement la nomme. Les dates
                   de la tache sont gardees telles quelles : une contrainte
                   qu'elles ne tiennent pas est signalee « non tenue ». */
                const codeContrainte = getTag(el, 'ConstraintType');
                const contrainte = isSummary ? null
                    : contrainteDepuisMSProject(codeContrainte, getTag(el, 'ConstraintDate'), calendrier);
                if (!isSummary && codeContrainte === '1') {
                    this._avertissementsImport.push({ type: 'alap', nom: name });
                }

                const id = generateId();
                uidToId[uid] = id;

                /* Purger les niveaux au moins aussi profonds AVANT de lire le
                   parent. Sans cela, les entrées d'une branche précédente
                   survivaient au retour à un niveau supérieur : une tâche
                   dont le niveau saute (1 → 3, ce que produisent des fichiers
                   générés par d'autres outils) lisait une entrée PÉRIMÉE et
                   se retrouvait rattachée à un parent pris dans un tout autre
                   sous-arbre.

                   Le niveau courant est purgé lui aussi — il est réécrit juste
                   après — pour que la condition reste simple à lire. */
                Object.keys(parentMap).forEach(niveau => {
                    if (Number(niveau) >= outlineLevel) delete parentMap[niveau];
                });

                const parentId = outlineLevel > 1 ? (parentMap[outlineLevel - 1] || null) : null;
                parentMap[outlineLevel] = id;

                tasks.push({
                    id,
                    projectId: newProjectId,
                    name,
                    startDate,
                    endDate,
                    progress: pct,
                    actualStart: reel.debut,
                    actualFinish: reel.fin,
                    isPhase: isSummary,
                    parentId,
                    assignees: [],
                    dependencies: [],
                    order: tasks.length,
                    color: isSummary ? '#6366F1' : '#3B82F6',
                    ...(contrainte || {}),
                });
            });

            /* --- Liens de précédence ---
             *
             * Deuxième passe, et pas par confort : un <PredecessorLink> peut
             * désigner une tâche déclarée PLUS LOIN dans le fichier. Résoudre
             * les UID pendant la première passe perdrait silencieusement
             * ces liens-là.
             *
             * Aucune inversion de sens à opérer : dependencies[] porte les
             * PRÉDÉCESSEURS de la tâche (voir l'en-tête de ce fichier), et
             * <PredecessorLink> vit à l'intérieur de la <Task> qu'il contraint.
             */
            const enfants = (el, tag) => Array.from(
                el.getElementsByTagNameNS(ns, tag).length
                    ? el.getElementsByTagNameNS(ns, tag)
                    : el.getElementsByTagName(tag)
            );

            taskEls.forEach(el => {
                const uid = getTag(el, 'UID');
                if (uid === '0') return;
                const tache = tasks.find(t => t.id === uidToId[uid]);
                if (!tache) return;

                enfants(el, 'PredecessorLink').forEach(lien => {
                    const predId = uidToId[getTag(lien, 'PredecessorUID')];
                    /* PredecessorUID est optionnel au schéma, et un lien
                       CrossProject désigne une tâche absente du fichier :
                       sans prédécesseur identifiable, il n'y a rien à écrire. */
                    if (!predId || predId === tache.id) return;
                    if (tache.dependencies.some(d => d.taskId === predId)) return;

                    const type = typeLienMSProject(getTag(lien, 'Type'));

                    /* Un cycle rend le planning incalculable. MS Project les
                       refuse, mais un fichier fabriqué à la main peut en
                       porter, et l'import contournerait sinon la garde que
                       les deux chemins d'écriture de tâche appliquent déjà.
                       On écarte le lien fautif plutôt que de corrompre le
                       graphe. Coût : O(V+E) par lien, comme à chaque
                       enregistrement de tâche — acceptable pour une opération
                       ponctuelle, à revoir si des fichiers de plusieurs
                       milliers de liens se présentaient. */
                    const cycle = wouldCreateCycle(tasks, tache.id,
                        [...tache.dependencies, { taskId: predId, type }]);
                    if (cycle) {
                        console.warn('[import] lien ignoré, il créerait un cycle :', cycle);
                        return;
                    }

                    tache.dependencies.push({
                        taskId: predId,
                        type,
                        /* LinkLag n'est PAS converti. Il compte en dixièmes de
                           minute sur calendrier ouvré, quand dep.lag compte en
                           jours CALENDAIRES : les deux unités ne disent pas la
                           même chose, et la conversion exigerait le calendrier
                           du projet. Importer le lien sans son décalage vaut
                           mieux que le perdre, mais ce n'est pas un round-trip
                           complet. */
                        lag: 0,
                    });
                });
            });

            // Parse assignments
            assignEls.forEach(el => {
                const taskUID = getTag(el, 'TaskUID');
                const resUID = getTag(el, 'ResourceUID');
                const taskId = uidToId[taskUID];
                const resId = resUidToId[resUID];
                if (taskId && resId) {
                    const task = tasks.find(t => t.id === taskId);
                    if (task) task.assignees.push(resId);
                }
            });

            // Commit to store
            const newProject = {
                id: newProjectId,
                name: projectName,
                calendar: this._calendrierDeNaissance(null),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                /* Sans ce tableau, les ressources importées existent mais
                   n'appartiennent à aucun projet : getProjectResources() le
                   parcourt directement, et la portée par défaut de l'onglet
                   Ressources est « Ce projet ». Elles étaient donc invisibles
                   dès l'import, sans même attendre un rechargement. */
                resourceIds: [],
            };
            this._data.projects.push(newProject);
            tasks.forEach(t => this._data.tasks.push(t));
            this._invalidateTaskIndex();
            this._invalidateResourceIndex();

            /* Les deux branches du dédoublonnage ne se persistent pas de la
               même façon : une ressource créée appartient au projet importé
               (upsertResource suffit, projectId la rattache), une ressource
               empruntée appartient à un AUTRE projet et n'est rattachée que
               par une ligne project_resources. Les collecter séparément ici
               évite de redevoir distinguer les cas plus bas. */
            const ressourcesCreees = [];
            const ressourcesEmpruntees = [];

            resources.forEach(r => {
                const exists = this._data.resources.find(e => e.name === r.name);
                if (!exists) {
                    this._data.resources.push(r);
                    this._invalidateResourceIndex();
                    newProject.resourceIds.push(r.id);
                    ressourcesCreees.push(r);
                } else {
                    // Remap assignees to existing resource
                    tasks.filter(t => t.projectId === newProjectId).forEach(t => {
                        t.assignees = t.assignees.map(id => id === r.id ? exists.id : id);
                    });
                    /* Le rattachement doit suivre le remappage. Une ressource
                       homonyme déjà connue du compte n'est PAS recréée : c'est
                       son identifiant existant qui est rattaché au projet, sans
                       quoi les tâches importées pointeraient une ressource que
                       le projet ne déclare pas.

                       Ce rattachement ne survivait pas : _loadProjectData()
                       écrase resourceIds par `ownedIds ∪ linkedIds`, et une
                       ressource empruntée à un autre projet n'est ni l'un ni
                       l'autre. Il lui faut sa ligne project_resources, que
                       _persisterImport() écrit désormais. */
                    if (!newProject.resourceIds.includes(exists.id)) {
                        newProject.resourceIds.push(exists.id);
                        ressourcesEmpruntees.push(exists);
                    }
                }
            });

            this._data.settings.activeProjectId = newProjectId;
            this._save();

            /* Sans cette écriture, tout ce qui précède ne vivait qu'en
               mémoire et dans le stockage local : au rechargement suivant,
               initFromSupabase() reconstruisait l'état depuis la base et
               l'import disparaissait en entier. */
            await this._persisterImport(newProject, tasks, ressourcesCreees, ressourcesEmpruntees);

            /* Les phases suivent leurs enfants dès l'import, comme aux
               imports JSON et Excel et au chargement (_loadProjectData).
               Sans cela, une phase gardait l'avancement du fichier (MS
               Project le pondère par la durée) et restait sans dates
               réelles — écartées plus haut au motif qu'elle « les tire de
               ses enfants » — jusqu'au rechargement suivant. APRÈS
               l'écriture : _recalculatePhase écrit chaque phase sans
               attendre (#145). */
            this._recalculerToutesLesPhases(this._data.tasks.filter(t => t.projectId === newProjectId && t.isPhase));
            this._save();

            this._emit('project:import', newProjectId);
            return newProject;
        } catch (e) {
            console.error('MS Project XML import failed:', e);
        }
        return null;
    }

    /** Écrit en base ce que l'import XML vient de construire localement.
     *
     *  Même contrat que importProject() (import JSON) : les erreurs sont
     *  journalisées sans être propagées. Un échec réseau laisse donc un
     *  projet visible localement qui ne survivra pas au rechargement — c'est
     *  le comportement déjà retenu pour l'import JSON, et s'en écarter ici
     *  seulement rendrait les deux chemins incohérents.
     */
    async _persisterImport(project, tasks, ressourcesCreees, ressourcesEmpruntees) {
        const user = await auth.getUser();
        if (!user) return;

        try {
            await this._upsertProjectGuarded(project, user.id);
        } catch (e) {
            syncLog.record(`import : projet « ${project.name} »`, e);
        }

        /* Ressources créées par l'import : elles portent projectId = projet
           importé (depuis #33), ce qui satisfait resources.project_id, qui est
           `uuid not null` (migration 001). C'est cette contrainte qui imposait
           de livrer le rattachement AVANT la persistance. */
        for (const r of ressourcesCreees) {
            await supabaseStore.upsertResource(r).catch(e =>
                syncLog.record(`import : ressource « ${r.name} »`, e)
            );
        }

        /* Ressources empruntées : déjà en base, propriété d'un autre projet.
           Rien à upserter — ce serait leur voler leur project_id. Seul le
           partage doit être écrit, et c'est project_resources qui l'exprime. */
        for (const r of ressourcesEmpruntees) {
            await Promise.resolve(supabaseStore.linkResourceToProject?.(project.id, r.id))
                .catch(e => syncLog.record(`import : partage ressource « ${r.name} »`, e));
        }

        /* Tâches : chaque parent avant ses enfants, a tous les niveaux, une
           ligne enfant référençant un parent absent étant rejetée. */
        const triees = parentsAvantEnfants(tasks);

        for (const t of triees) {
            await supabaseStore.upsertTask(t).catch(e =>
                syncLog.record(`import : tâche « ${t.name} »`, e)
            );
            /* Les assignés ne sont PAS portés par upsertTask : rowToTask() les
               initialise à [] et attend task_assignees. Exactement le trou
               corrigé en #30 pour l'import JSON. syncTaskAssignees() lève en
               cas d'échec : sans ce catch, l'import s'arrêterait là. */
            if (t.assignees?.length) {
                await supabaseStore.syncTaskAssignees(t.id, t.assignees)
                    .catch(e => syncLog.record(`import : ressources affectées à « ${t.name} »`, e));
            }
        }
    }

    /* ATTENTION — asynchrone depuis l'ajout de la persistance, comme
     *  importFromMSProjectXML(). L'appelant DOIT l'attendre : une promesse
     *  est toujours vraie, donc un `if (result)` posé sur l'appel non
     *  attendu annoncerait un succès sur un import raté. Voir
     *  js/app.js, _importExcelFile(). */
    /* `textes` : les mêmes lignes lues en TEXTE (sheet_to_json raw:false).
       Les lignes typées rendent « 1.10 » en nombre 1.1 : une colonne de
       codes WBS ne se lit que sur le texte. */
    async importFromExcel(rows, fileName, { textes = null } = {}) {
        this._snapshot();
        try {
            // Auto-detect column mapping from headers
            const headers = Object.keys(rows[0]).map(h => h.toLowerCase().trim());
            const headerMap = Object.keys(rows[0]);

            const find = (keywords) => {
                for (const kw of keywords) {
                    const idx = headers.findIndex(h => h.includes(kw));
                    if (idx >= 0) return headerMap[idx];
                }
                return null;
            };

            const colName = find(['nom', 'name', 'tâche', 'tache', 'task', 'titre', 'title', 'libellé', 'libelle']);
            const colStart = find(['début', 'debut', 'start', 'date début', 'date debut', 'begin', 'from']);
            const colEnd = find(['fin', 'end', 'finish', 'date fin', 'to', 'échéance', 'echeance']);
            const colProgress = find(['progress', 'avancement', '%', 'pct', 'percent', '% achevé', 'acheve']);
            const colPhase = find(['phase', 'groupe', 'group', 'catégorie', 'categorie', 'section', 'wbs']);
            const colAssignee = find(['ressource', 'resource', 'assigné', 'assigne', 'assignee', 'responsable']);

            /* Contrainte de date : deux colonnes reconnues par leur en-tete
               ENTIER, jamais par un mot qu'il contient. Une colonne de
               notes « Contraintes » (acces, livraisons...) n'est pas un
               type, et « date » seul est trop commun. */
            const entete = (variantes) => {
                const i = headerMap.findIndex(h => variantes.includes(normaliserRecherche(h).trim().replace(/\s+/g, ' ')));
                return i >= 0 ? headerMap[i] : null;
            };
            const colConstraintType = entete(['type de contrainte', 'constraint type']);
            const colConstraintDate = entete(['date de contrainte', 'constraint date']);
            this._avertissementsImport = [];

            /* COLONNE DE CODES WBS. Candidate : un MOT de l'en-tête (sans
               accents, découpé sur tout caractère non alphanumérique) vaut
               wbs, otp ou sdp. Elle passe en mode code si toutes ses valeurs
               non vides, lues en texte, sont des codes. Sinon : le
               comportement d'avant (une colonne « WBS » de noms reste lue
               comme une colonne de phases), avec un avertissement si elle
               mêle codes et non-codes. */
            let codesLignes = null;
            const colCode = headerMap.find(h => normaliserRecherche(h).split(/[^a-z0-9]+/).some(m => ['wbs', 'otp', 'sdp'].includes(m))) || null;
            if (colCode && textes && textes.length === rows.length) {
                const valeurs = textes.map(r => String(r[colCode] ?? '').trim());
                const nonVides = valeurs.filter(Boolean);
                const lus = valeurs.map(v => v ? lireCodeWbs(v) : null);
                const fautive = valeurs.find((v, i) => v && !lus[i]);
                if (nonVides.length && !fautive) {
                    codesLignes = lus;
                    if (colPhase && colPhase !== colCode) {
                        this._avertissementsImport.push({ type: 'wbs-phase-ignoree' });
                    }
                } else if (nonVides.length && fautive && nonVides.some(v => lireCodeWbs(v))) {
                    this._avertissementsImport.push({ type: 'wbs-mixte', valeur: fautive });
                }
            }
            const colPhaseLue = codesLignes ? null : colPhase;

            /* AVANCEMENT. Une cellule au format pourcentage est stockée en
               fraction (0.65 pour 65 %) : la ligne typée la rend 0.65, que
               parseInt lisait 0 (et 1 pour 100 %). Seule la ligne TEXTE
               (« 65% ») dit qu'elle est en pourcentage : elle est lue là
               quand elle porte « % », sur la valeur typée sinon, puis
               ramenée à un entier de 0 à 100 (avancementTache).
               e2e/tests/import-excel-pourcentage.spec.js */
            const textesAlignes = Boolean(textes) && textes.length === rows.length;
            const avancementLu = (row, i) => {
                const texte = textesAlignes ? String(textes[i][colProgress] ?? '').trim() : '';
                const pourcent = /^(-?\d+(?:[.,]\d+)?)\s*%$/.exec(texte);
                return avancementTache(pourcent ? pourcent[1].replace(',', '.') : row[colProgress]);
            };

            if (!colName) {
                console.error('No name column found. Headers:', headers);
                return null;
            }

            const projectName = fileName.replace(/\.(xlsx|xls)$/i, '').replace(/_/g, ' ') || 'Projet importé (Excel)';
            const newProjectId = generateId();
            const tasks = [];
            const phaseMap = {};
            const resourceMap = {};

            const fmtDate = (v) => {
                if (!v) return '';
                /* Une cellule date d'un .xlsx est un numéro de série, sans
                   heure ni fuseau. SheetJS (XLSX.read cellDates puis
                   sheet_to_json, app.js _importExcelFile) rend une Date à
                   MINUIT LOCAL : son jour se lit donc en champs LOCAUX, par
                   formatDateISO — la règle écrite dans le commentaire qui
                   précède parseISO() dans utils.js. toISOString() l'écrivait
                   en UTC, où minuit local est encore la veille à l'est de
                   Greenwich : chaque date importée reculait d'un jour, en
                   France comme ailleurs à l'est.
                   Une Date invalide (SheetJS en rend une pour un numéro de
                   série hors de toute plage) faisait lever toISOString() et
                   refuser tout le fichier ; formatDateISO l'écrirait
                   'NaN-NaN-NaN'. Elle est traitée comme une chaîne
                   illisible : pas de date. */
                if (v instanceof Date) return isNaN(v) ? '' : formatDateISO(v);
                const s = String(v).trim();
                // Try ISO
                if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
                // Try DD/MM/YYYY
                const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
                if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
                return '';
            };

            rows.forEach((row, i) => {
                const name = String(row[colName] || '').trim();
                if (!name) return;

                const startDate = colStart ? fmtDate(row[colStart]) : '';
                const endDate = colEnd ? fmtDate(row[colEnd]) : '';
                const progress = colProgress ? avancementLu(row, i) : 0;
                const phaseName = colPhaseLue ? String(row[colPhaseLue] || '').trim() : '';
                const assigneeName = colAssignee ? String(row[colAssignee] || '').trim() : '';

                /* La contrainte : un type reconnu ET une date lisible, ou
                   rien. « Le plus tard possible » n'existe pas ici (decision
                   de l'utilisateur) : la tache arrive en « des que
                   possible », et l'avertissement la nomme, comme a l'import
                   MS Project. */
                const typeLu = colConstraintType ? typeContrainteDepuisTexte(row[colConstraintType]) : null;
                const dateLue = colConstraintDate ? fmtDate(row[colConstraintDate]) : '';
                if (typeLu === 'ALAP') this._avertissementsImport.push({ type: 'alap', nom: name });
                const contrainte = (typeLu && typeLu !== 'ALAP' && dateLue)
                    ? { constraintType: typeLu, constraintDate: dateLue } : {};

                let parentId = null;
                if (phaseName && phaseName !== name) {
                    if (!phaseMap[phaseName]) {
                        const phaseId = generateId();
                        phaseMap[phaseName] = phaseId;
                        tasks.push({
                            id: phaseId,
                            projectId: newProjectId,
                            name: phaseName,
                            startDate: '',
                            endDate: '',
                            progress: 0,
                            isPhase: true,
                            parentId: null,
                            assignees: [],
                            dependencies: [],
                            order: tasks.length,
                            color: '#6366F1',
                        });
                    }
                    parentId = phaseMap[phaseName];
                }

                // Handle assignee
                const assignees = [];
                if (assigneeName) {
                    if (!resourceMap[assigneeName]) {
                        const resId = generateId();
                        resourceMap[assigneeName] = resId;
                    }
                    assignees.push(resourceMap[assigneeName]);
                }

                tasks.push({
                    id: generateId(),
                    projectId: newProjectId,
                    name,
                    startDate,
                    endDate,
                    progress,
                    isPhase: false,
                    parentId,
                    assignees,
                    dependencies: [],
                    order: tasks.length,
                    color: '#3B82F6',
                    ...contrainte,
                });
                if (codesLignes) tasks[tasks.length - 1]._codeWbs = codesLignes[i];
            });

            /* Mode code : la hiérarchie et l'ordre viennent des codes. Une
               ligne qui a des enfants devient une phase ; ses dates et son
               avancement seront ceux de _recalculatePhase, après
               l'enregistrement. Des doublons rendent la hiérarchie
               inutilisable : import à plat, avertissement. */
            if (codesLignes) {
                const r = reconstruireWbsDepuisCodes(tasks.map(t => t._codeWbs || null));
                if (r.anomalies.doublons.length) {
                    this._avertissementsImport.push({ type: 'wbs-doublons', codes: r.anomalies.doublons });
                } else {
                    tasks.forEach((t, i) => {
                        t.parentId = r.parentDe[i] === null ? null : tasks[r.parentDe[i]].id;
                        if (r.aDesEnfants.has(i)) { t.isPhase = true; t.color = '#6366F1'; }
                    });
                    r.ordre.forEach((i, rang) => { tasks[i].order = rang; });
                    if (r.anomalies.parentsAbsents) {
                        this._avertissementsImport.push({ type: 'wbs-parents-absents', n: r.anomalies.parentsAbsents });
                    }
                }
                tasks.forEach(t => { delete t._codeWbs; });
            }

            // Auto-calculate phase dates
            tasks.filter(t => t.isPhase).forEach(phase => {
                const children = tasks.filter(t => t.parentId === phase.id && t.startDate && t.endDate);
                if (children.length) {
                    phase.startDate = children.reduce((min, c) => (!min || c.startDate < min) ? c.startDate : min, '');
                    phase.endDate = children.reduce((max, c) => (!max || c.endDate > max) ? c.endDate : max, '');
                    const totalPct = children.reduce((s, c) => s + c.progress, 0);
                    phase.progress = Math.round(totalPct / children.length);
                }
            });

            // Commit to store
            const newProject = {
                id: newProjectId,
                name: projectName,
                calendar: this._calendrierDeNaissance(null),
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                /* Sans ce tableau, les ressources importées n'appartiennent à
                   aucun projet : getProjectResources() le parcourt directement
                   et la portée par défaut de l'onglet Ressources est
                   « Ce projet ». Elles étaient invisibles dès l'import. */
                resourceIds: [],
            };
            this._data.projects.push(newProject);
            tasks.forEach(t => this._data.tasks.push(t));
            this._invalidateTaskIndex();
            this._invalidateResourceIndex();

            /* Les deux branches du dédoublonnage ne se persistent pas de la
               même façon — une ressource créée appartient au projet importé,
               une ressource homonyme appartient à un AUTRE projet et n'est
               rattachée que par une ligne project_resources. Même distinction
               qu'à l'import XML. */
            const ressourcesCreees = [];
            const ressourcesEmpruntees = [];

            // Add resources
            Object.entries(resourceMap).forEach(([name, id]) => {
                const exists = this._data.resources.find(e => e.name === name);
                if (!exists) {
                    /* projectId n'est pas décoratif : resources.project_id est
                       `uuid not null` (migration 001), donc une ressource sans
                       projet propriétaire ne peut PAS être écrite en base. */
                    const ressource = { id, name, projectId: newProjectId, role: '', color: this._randomColor() };
                    this._data.resources.push(ressource);
                    this._invalidateResourceIndex();
                    newProject.resourceIds.push(id);
                    ressourcesCreees.push(ressource);
                } else {
                    // Remap
                    tasks.filter(t => t.projectId === newProjectId).forEach(t => {
                        t.assignees = t.assignees.map(aid => aid === id ? exists.id : aid);
                    });
                    if (!newProject.resourceIds.includes(exists.id)) {
                        newProject.resourceIds.push(exists.id);
                        ressourcesEmpruntees.push(exists);
                    }
                }
            });

            this._data.settings.activeProjectId = newProjectId;
            this._save();

            /* Sans cette écriture, tout ce qui précède ne vivait qu'en mémoire
               et dans le stockage local : au rechargement suivant,
               initFromSupabase() reconstruisait l'état depuis la base et
               l'import disparaissait en entier. Même défaut, même correctif
               qu'à l'import XML — la fonction est partagée. */
            await this._persisterImport(newProject, tasks, ressourcesCreees, ressourcesEmpruntees);

            /* Les phases suivent leurs enfants, des plus profondes aux plus
               hautes (une phase de niveau 1 dont le seul enfant est une
               sous-phase n'aurait sinon pas de dates). APRÈS l'écriture :
               _recalculatePhase écrit chaque phase sans attendre (#145). */
            this._recalculerToutesLesPhases(this._data.tasks.filter(t => t.projectId === newProjectId && t.isPhase));
            this._save();

            this._emit('project:import', newProjectId);
            return newProject;
        } catch (e) {
            console.error('Excel import failed:', e);
        }
        return null;
    }

    _randomColor() {
        const colors = ['#6366F1', '#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6'];
        return colors[Math.floor(Math.random() * colors.length)];
    }

    /* ---- Building Permits ---- */

    getPermitDeadlines(taskId) {
        const task = this.getTask(taskId);
        if (!task || !task.isPermit) return null;
        return calculatePermitDeadlines(task);
    }

    getPermitNotifications(alertDaysBefore = 7) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const notifications = [];
        const tasks = this.getTasks();
        const permits = tasks.filter(t => t.isPermit);

        permits.forEach(permit => {
            const deadlines = calculatePermitDeadlines(permit);
            const name = permit.name;

            // Alert: decision deadline approaching
            if (deadlines.decisionDeadline) {
                /* parseISO : sans ca, sous un fuseau negatif, l'alerte de
                   decision imminente pouvait se declencher un jour trop tard
                   (le compte de jours restants etait sous-estime). */
                const dl = parseISO(deadlines.decisionDeadline);
                const daysLeft = Math.ceil((dl - today) / (1000 * 60 * 60 * 24));
                if (daysLeft >= 0 && daysLeft <= alertDaysBefore) {
                    notifications.push({
                        type: 'permit_decision',
                        level: daysLeft <= 3 ? 'urgent' : 'warning',
                        message: `${name} : décision dans ${daysLeft} jour${daysLeft > 1 ? 's' : ''}`,
                        taskId: permit.id,
                        date: deadlines.decisionDeadline,
                    });
                }
            }

            // Alert: instruction suspended (waiting for docs)
            if (deadlines.suspended) {
                notifications.push({
                    type: 'permit_suspended',
                    level: 'warning',
                    message: `${name} : instruction suspendue (pièces complémentaires attendues)`,
                    taskId: permit.id,
                });
            }

            // Alert: appeal end date approaching
            if (deadlines.appealEndDate) {
                const appeal = parseISO(deadlines.appealEndDate);  // meme raison
                const daysLeft = Math.ceil((appeal - today) / (1000 * 60 * 60 * 24));
                if (daysLeft >= 0 && daysLeft <= alertDaysBefore) {
                    notifications.push({
                        type: 'permit_appeal',
                        level: 'info',
                        message: `${name} : purge de recours dans ${daysLeft} jour${daysLeft > 1 ? 's' : ''}`,
                        taskId: permit.id,
                        date: deadlines.appealEndDate,
                    });
                } else if (daysLeft < 0) {
                    notifications.push({
                        type: 'permit_appeal_cleared',
                        level: 'success',
                        message: `${name} : recours purgé`,
                        taskId: permit.id,
                    });
                }
            }

            // Alert: permit expiry
            if (deadlines.expiryDate) {
                const expiry = parseISO(deadlines.expiryDate);  // meme raison
                const daysLeft = Math.ceil((expiry - today) / (1000 * 60 * 60 * 24));
                if (daysLeft >= 0 && daysLeft <= 90) {
                    notifications.push({
                        type: 'permit_expiry',
                        level: daysLeft <= 30 ? 'urgent' : 'warning',
                        message: `${name} : péremption dans ${daysLeft} jour${daysLeft > 1 ? 's' : ''}`,
                        taskId: permit.id,
                        date: deadlines.expiryDate,
                    });
                }
            }
        });

        return notifications;
    }

    /* ---- Reset ---- */

    /* ---- Plan / Subscription helpers ---- */

    /** Retourne le plan effectif : 'pro' pendant l'essai, sinon le plan réel */
    getEffectivePlan() {
        const { plan, planStatus, trialEndsAt } = this._planInfo;
        if (planStatus === 'trialing' && trialEndsAt && new Date(trialEndsAt) > new Date()) {
            return 'pro';
        }
        if (planStatus === 'canceled' || planStatus === 'past_due') return 'free';
        return plan;
    }

    getPlanInfo() {
        return { ...this._planInfo };
    }

    /** Nombre de jours restants dans l'essai (0 si expiré ou non en essai) */
    getTrialDaysLeft() {
        const { planStatus, trialEndsAt } = this._planInfo;
        if (planStatus !== 'trialing' || !trialEndsAt) return 0;
        const diff = Math.ceil((new Date(trialEndsAt) - new Date()) / 86400000);
        return Math.max(0, diff);
    }

    isTrialing() {
        return this._planInfo.planStatus === 'trialing' && this.getTrialDaysLeft() > 0;
    }

    canAddProject() {
        const limit = PLAN_LIMITS[this.getEffectivePlan()].projects;
        return this._data.projects.length < limit;
    }

    canAddTask(projectId) {
        const pid = projectId || this._data.settings.activeProjectId;
        const limit = PLAN_LIMITS[this.getEffectivePlan()].tasks;
        if (limit === Infinity) return true;
        const count = this._data.tasks.filter(t => t.projectId === pid && !t.isPhase).length;
        return count < limit;
    }

    /* Verifie s'il reste de la place pour un collaborateur.
     *
     * CORRECTIF : l'ancienne version comptait project.resourceIds, soit
     * les RESSOURCES du planning (les personnes affectees aux taches),
     * et non les MEMBRES du projet (les comptes ayant acces). Deux
     * notions differentes : on peut avoir 20 ressources nommees dans un
     * planning et un seul utilisateur connecte.
     *
     * store.js ne charge pas la liste des membres, il ne peut donc pas
     * la compter lui-meme. Le nombre doit etre fourni par l'appelant —
     * collaboration-ui.js le connait, puisqu'il l'affiche.
     *
     * @param {number} currentMemberCount  membres actuels, proprietaire inclus
     * @returns {boolean} true s'il reste de la place
     */
    canAddCollaborator(currentMemberCount) {
        const limit = PLAN_LIMITS[this.getEffectivePlan()].collaborators;
        if (limit === Infinity) return true;
        if (typeof currentMemberCount !== 'number') {
            /* Sans information fiable, on laisse passer : le serveur
               tranchera (trigger enforce_collaborator_quota, migration
               024). Mieux vaut un refus serveur explicite qu'un blocage
               client fonde sur une donnee fausse. */
            return true;
        }
        return currentMemberCount < limit;
    }

    /** Met à jour les infos de plan localement (après paiement ou changement webhook) */
    updatePlanInfo(updates) {
        this._planInfo = { ...this._planInfo, ...updates };
        this._emit('plan:loaded', this._planInfo);
    }

    reset() {
        this._data = this._createDefaults();
        this._invalidateTaskIndex();
        this._invalidateResourceIndex();
        this._save();
        this._emit('reset', null);
    }
}

// Singleton export
export const store = new Store();
export { PERMIT_TYPES, PERMIT_STATUSES, calculatePermitDeadlines };
