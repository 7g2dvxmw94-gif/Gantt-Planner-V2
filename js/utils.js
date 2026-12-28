/* ========================================
   UTILITIES - Gantly
   ======================================== */

/**
 * Generate a unique ID (UUID v4, compatible with Supabase primary keys)
 */
export function generateId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    // Fallback for older environments
    return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

/* ---- Date Utilities ---- */

const _LANG_LOCALE = { fr: 'fr-FR', en: 'en-US', es: 'es-ES' };
function _getLocale() {
    return _LANG_LOCALE[localStorage.getItem('gantt_lang')] || 'fr-FR';
}

/* ============================================================
   CORRECTIF FUSEAU HORAIRE (lot 3)
   ------------------------------------------------------------
   Toutes les fonctions ci-dessous faisaient `new Date(date)` puis
   lisaient des composantes LOCALES (getDate/getMonth/getFullYear/
   getDay) ou formataient en local (toLocaleDateString). Or
   `new Date('2026-05-04')` est interprete comme minuit UTC — pour un
   utilisateur a l'ouest de Greenwich (Ameriques, Pacifique), lire
   .getDate() dessus renvoie le jour PRECEDENT.

   Verifie avec le vrai moteur JS, sous plusieurs fuseaux simules :
     TZ=America/New_York : new Date('2026-05-04').getDate() -> 3 (FAUX)
     TZ=Europe/Paris      : new Date('2026-05-04').getDate() -> 4 (correct)
   Le bug est invisible depuis la France — d'ou son absence de
   detection jusqu'ici — mais actif pour tout client se connectant
   depuis les Ameriques.

   Ces fonctions utilisent desormais parseISO() (definie plus bas,
   disponible ici par hoisting des declarations de fonction) qui
   construit la date depuis ses composantes plutot que de les faire
   passer par une interpretation UTC intermediaire.

   Les COMPARAISONS et SOUSTRACTIONS pures (tri, <, >, difference de
   dates) restaient deja correctes quel que soit le fuseau — elles ne
   sont pas touchees ici, seule l'extraction de composantes l'etait.
   ============================================================ */

/**
 * Format a date as YYYY-MM-DD
 */
export function formatDateISO(date) {
    const d = parseISO(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Format a date for display (e.g. "15 Mar 2025")
 */
export function formatDateDisplay(date) {
    const d = parseISO(date);
    return d.toLocaleDateString(_getLocale(), {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
    });
}

/**
 * Date avec son jour de semaine, chiffres en clair : « samedi 13/06/2026 »
 * (« Saturday, 06/13/2026 » en anglais). Pour dire d'une date qu'elle
 * tombe un jour non ouvre, le jour de semaine est l'information.
 */
export function formatDateJour(date) {
    const d = parseISO(date);
    return d.toLocaleDateString(_getLocale(), {
        weekday: 'long',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
}

/**
 * Date en chiffres : « 03/06/2026 » en français, « 06/03/2026 » en anglais.
 */
export function formatDateChiffres(date) {
    const d = parseISO(date);
    return d.toLocaleDateString(_getLocale(), {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
}

/**
 * Format a short date (e.g. "15 Mar")
 */
export function formatDateShort(date) {
    const d = parseISO(date);
    return d.toLocaleDateString(_getLocale(), {
        day: 'numeric',
        month: 'short'
    });
}

/**
 * Calculate the number of business days between two dates
 */
export function businessDaysBetween(start, end) {
    const startDate = parseISO(start);
    const endDate = parseISO(end);
    let count = 0;
    const current = new Date(startDate);
    while (current <= endDate) {
        const day = current.getDay();
        if (day !== 0 && day !== 6) count++;
        current.setDate(current.getDate() + 1);
    }
    return count;
}

/**
 * Ajoute un nombre d'ANNEES CALENDAIRES a une date.
 *
 * Pas addDays(d, n * 365) : trois ans ne font 1095 jours que si aucun
 * 29 fevrier ne tombe dans l'intervalle — environ une annee sur quatre.
 * Le reste du temps, le compte en jours retombe la veille.
 *
 * LE CALAGE SE FAIT SUR LE QUANTIEME, ce que le droit entend par « trois
 * ans apres le 15 septembre 2026 » : le 15 septembre 2029.
 *
 * SEUL CAS OU CE QUANTIEME N'EXISTE PAS : une decision datee du
 * 29 fevrier, dont l'echeance tomberait sur une annee non bissextile.
 * L'article 641 du code de procedure civile le regle — « a defaut d'un
 * quantieme identique, le delai expire le DERNIER JOUR DU MOIS » : une
 * decision du 29 fevrier 2028 se perime le 28 fevrier 2031.
 *
 * L'ANCIENNE IMPLEMENTATION, fondee sur setFullYear(), reportait au
 * 1er mars et faisait paraitre le permis valide un jour de trop.
 *
 * DELEGUE A addMonths PLUTOT QUE DE RECOPIER SON CALAGE. addMonths
 * appliquait deja la bonne regle ; la reecrire ici aurait donne deux
 * implementations d'un meme article, libres de rediverger — la forme de
 * defaut qui a produit #56, #57 et #66. Douze mois font une annee, et
 * addMonths conserve le quantieme quand il existe : les annees ordinaires
 * ne bougent pas.
 */
export function addYears(date, years) {
    return addMonths(date, years * 12);
}

/**
 * Ajoute un nombre de MOIS CALENDAIRES a une date.
 *
 * Pas addDays(d, n * 30) : sept mois sur douze ne comptent pas trente
 * jours. La meme raison qu'addYears ci-dessus, mais qui mord bien plus
 * souvent — un an sur quatre pour les annees, tous les mois sauf cinq
 * pour les mois.
 *
 * LE CALAGE SUR LA FIN DE MOIS N'EST PAS UN RAFFINEMENT, c'est ce qui
 * separe cette fonction d'un setMonth() direct. JavaScript fait DEBORDER
 * un quantieme qui n'existe pas dans le mois d'arrivee : le 31 janvier
 * plus un mois y devient le 3 mars, dans un mois qui n'est meme pas le
 * bon. Aucune lecture de « un mois plus tard » ne donne cela.
 *
 * setDate(1) AVANT setMonth() pour la meme raison : sans cela le
 * debordement se produit pendant le changement de mois, avant qu'on
 * puisse le corriger.
 *
 * new Date(a, m + 1, 0) donne le dernier jour du mois m — le jour zero du
 * suivant. C'est la forme idiomatique, et la seule qui tienne compte des
 * annees bissextiles sans les nommer.
 *
 * Le calage rejoint l'article 641 du code de procedure civile, qui veut
 * qu'a defaut de quantieme identique un delai expire le dernier jour du
 * mois. Ce n'est pas la raison d'etre de la fonction — le debordement de
 * JavaScript est faux independamment du droit — mais les deux coincident.
 */
export function addMonths(date, months) {
    const d = parseISO(date);
    const quantieme = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + months);
    const dernierJour = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(quantieme, dernierJour));
    return d;
}

/**
 * Calculate the number of calendar days between two dates
 *
 * NORMALISATION UTC AVANT SOUSTRACTION.
 *
 * La version precedente soustrayait les deux minuits LOCAUX rendus par
 * parseISO() et divisait par 86 400 000. Or deux minuits locaux ne sont
 * separes de 24 h que si aucun changement d'heure ne les separe : le
 * dimanche de bascule vers l'heure d'hiver dure 25 h, et
 * Math.ceil(25 / 24) valait 2. Toute periode enjambant ce dimanche
 * gagnait un jour.
 *
 * Le printemps passait a travers les mailles — 23 h, et
 * Math.ceil(23 / 24) vaut bien 1 —, ce qui n'exposait qu'un des deux
 * changements annuels.
 *
 * Invisible en CI, qui tourne en UTC : un fuseau sans heure d'ete. Mais
 * cette application code les jours feries francais en dur et parle
 * francais — ses utilisateurs sont a Paris, la ou le calcul se trompait.
 *
 * Date.UTC() sur (annee, mois, jour) rend des instants espaces de 24 h
 * exactement, quel que soit le fuseau. Le quotient est donc deja un
 * entier, positif comme negatif : Math.round() ne corrige que la
 * poussiere de la representation flottante. Math.ceil() ferait
 * desormais l'affaire aussi — c'est l'arrondi d'une valeur FRACTIONNAIRE
 * qui posait probleme, pas l'arrondi lui-meme.
 */
export function daysBetween(start, end) {
    const startDate = parseISO(start);
    const endDate = parseISO(end);
    const jour = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.round((jour(endDate) - jour(startDate)) / (1000 * 60 * 60 * 24));
}

/* countWorkingDays(start, end) a été SUPPRIMÉE ici.
 *
 * Elle comptait les jours ouvrés en dur — lundi-vendredi, fériés ignorés,
 * jours travaillés configurés ignorés — sans accepter de calendrier. Son
 * dernier appelant était le calcul de coûts, qui facturait donc les jours
 * fériés ; il utilise désormais workingDaysBetween(start, end, calendar).
 *
 * Ne pas la réintroduire : workingDaysBetween() fait le même décompte
 * inclusif en s'appuyant sur isWorkingDay(), et prend le calendrier. La
 * laisser exportée sans appelant aurait invité à refaire le même défaut. */

/**
 * Add days to a date
 */
export function addDays(date, days) {
    const d = parseISO(date);
    d.setDate(d.getDate() + days);
    return d;
}

/**
 * Get the Monday of the week containing the given date
 */
export function getWeekStart(date) {
    const d = parseISO(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    d.setDate(diff);
    d.setHours(0, 0, 0, 0);
    return d;
}

/**
 * Get the first day of the month
 */
export function getMonthStart(date) {
    const d = parseISO(date);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
}

/**
 * Get all months between two dates
 */
export function getMonthsBetween(start, end) {
    const months = [];
    const current = getMonthStart(start);
    const endDate = parseISO(end);
    while (current <= endDate) {
        months.push(new Date(current));
        current.setMonth(current.getMonth() + 1);
    }
    return months;
}

/**
 * Get all weeks between two dates
 */
export function getWeeksBetween(start, end) {
    const weeks = [];
    let current = getWeekStart(start);
    const endDate = parseISO(end);
    while (current <= endDate) {
        weeks.push(new Date(current));
        current = addDays(current, 7);
    }
    return weeks;
}

/**
 * Get all days between two dates
 */
export function getDaysBetween(start, end) {
    const days = [];
    const current = parseISO(start);
    current.setHours(0, 0, 0, 0);
    const endDate = parseISO(end);
    endDate.setHours(0, 0, 0, 0);
    while (current <= endDate) {
        days.push(new Date(current));
        current.setDate(current.getDate() + 1);
    }
    return days;
}

/**
 * Check if a date is today
 */
export function isToday(date) {
    const d = parseISO(date);
    const today = new Date();
    return d.toDateString() === today.toDateString();
}

/**
 * Check if a date is a weekend
 */
export function isWeekend(date) {
    const d = parseISO(date);
    return d.getDay() === 0 || d.getDay() === 6;
}

/**
 * Get the ISO week number
 */
export function getWeekNumber(date) {
    const d = parseISO(date);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
    const week1 = new Date(d.getFullYear(), 0, 4);
    return 1 + Math.round(((d.getTime() - week1.getTime()) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
}

/**
 * Get month name in the current UI language
 */
export function getMonthName(date) {
    const d = parseISO(date);
    return d.toLocaleDateString(_getLocale(), { month: 'long' });
}

/**
 * Get day name in French (short)
 */
export function getDayName(date) {
    const d = parseISO(date);
    return d.toLocaleDateString('fr-FR', { weekday: 'short' });
}

/* ---- DOM Utilities ---- */

/**
 * Create a DOM element with attributes and children
 */
export function createElement(tag, attrs = {}, children = []) {
    const el = document.createElement(tag);

    for (const [key, value] of Object.entries(attrs)) {
        if (key === 'className') {
            el.className = value;
        } else if (key === 'style' && typeof value === 'object') {
            Object.assign(el.style, value);
        } else if (key.startsWith('on') && typeof value === 'function') {
            const event = key.slice(2).toLowerCase();
            el.addEventListener(event, value);
        } else if (key === 'dataset') {
            for (const [dk, dv] of Object.entries(value)) {
                el.dataset[dk] = dv;
            }
        } else {
            el.setAttribute(key, value);
        }
    }

    for (const child of Array.isArray(children) ? children : [children]) {
        if (typeof child === 'string') {
            el.appendChild(document.createTextNode(child));
        } else if (child instanceof Node) {
            el.appendChild(child);
        }
    }

    return el;
}

/**
 * Shorthand for querySelector
 */
export function $(selector, parent = document) {
    return parent.querySelector(selector);
}

/**
 * Shorthand for querySelectorAll
 */
export function $$(selector, parent = document) {
    return [...parent.querySelectorAll(selector)];
}

/* ---- Recherche ---- */

/**
 * Forme d'un texte pour la RECHERCHE : ni casse, ni accents.
 *
 * « Écran » et « ecran » donnent tous deux « ecran » : un planificateur tape
 * sans accents ni majuscules, et ses noms de tâches en portent partout. La
 * décomposition NFD sépare chaque lettre de son accent, que l'on retire.
 *
 * Trois écarts de la typographie française qu'elle ne couvre pas :
 *   - les ligatures œ et æ, qui ne se décomposent pas : « Gros œuvre » doit
 *     se trouver en tapant « oeuvre » ;
 *   - l'apostrophe courbe ’ (et ses voisines), ramenée à l'apostrophe
 *     droite du clavier ;
 *   - les tirets typographiques – et —, ramenés au trait d'union.
 */
export function normaliserRecherche(texte) {
    return String(texte ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/œ/g, 'oe')
        .replace(/æ/g, 'ae')
        .replace(/[\u2018\u2019\u02bc]/g, "'")
        .replace(/[\u2010-\u2015\u2212]/g, '-');
}

/* ---- Color Utilities ---- */

/**
 * Predefined task color palette
 */
export const TASK_COLORS = [
    { name: 'Indigo',  value: '#6366F1', gradient: 'linear-gradient(135deg, #6366F1, #4F46E5)' },
    { name: 'Violet',  value: '#8B5CF6', gradient: 'linear-gradient(135deg, #8B5CF6, #7C3AED)' },
    { name: 'Rose',    value: '#EC4899', gradient: 'linear-gradient(135deg, #EC4899, #DB2777)' },
    { name: 'Bleu',    value: '#3B82F6', gradient: 'linear-gradient(135deg, #3B82F6, #2563EB)' },
    { name: 'Cyan',    value: '#06B6D4', gradient: 'linear-gradient(135deg, #06B6D4, #0891B2)' },
    { name: 'Vert',    value: '#10B981', gradient: 'linear-gradient(135deg, #10B981, #059669)' },
    { name: 'Ambre',   value: '#F59E0B', gradient: 'linear-gradient(135deg, #F59E0B, #D97706)' },
    { name: 'Orange',  value: '#F97316', gradient: 'linear-gradient(135deg, #F97316, #EA580C)' },
    { name: 'Rouge',   value: '#EF4444', gradient: 'linear-gradient(135deg, #EF4444, #DC2626)' },
    { name: 'Gris',    value: '#64748B', gradient: 'linear-gradient(135deg, #64748B, #475569)' },
];

/**
 * Get a color from the palette by index
 */
export function getTaskColor(index) {
    return TASK_COLORS[index % TASK_COLORS.length];
}

/* ---- Currency Utilities ---- */

const CURRENCIES = {
    EUR: { symbol: '€', position: 'after', hourly: '€/h', daily: '€/j', space: true },
    USD: { symbol: '$', position: 'before', hourly: '$/h', daily: '$/d', space: false },
    GBP: { symbol: '£', position: 'before', hourly: '£/h', daily: '£/d', space: false },
    CHF: { symbol: 'CHF', position: 'after', hourly: 'CHF/h', daily: 'CHF/d', space: true },
};

export { CURRENCIES };

/**
 * Get the current currency config from store settings
 */
export function getCurrencyConfig() {
    try {
        const raw = localStorage.getItem('gantt-planner-pro');
        if (raw) {
            const data = JSON.parse(raw);
            const code = data?.settings?.customization?.currency || 'EUR';
            return CURRENCIES[code] || CURRENCIES.EUR;
        }
    } catch (_) { /* ignore */ }
    return CURRENCIES.EUR;
}

/**
 * Format a value with the current currency symbol.
 * Automatically abbreviates: K (thousands), M (millions), G (billions).
 * Examples: 1500 → "1.5 K€", 2500000 → "2.5 M€", 3000000000 → "3 G€"
 */
export function formatCurrency(value) {
    const c = getCurrencyConfig();
    const multiChar = c.symbol.length > 1;

    const fmt = v => {
        const r = Math.round(v * 10) / 10;
        return Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1);
    };

    let amount, suffix;
    const abs = Math.abs(value);
    if (value === 0) {
        amount = '0'; suffix = '';
    } else if (abs >= 999_950_000_000) {
        // >= 999.95 G → would show "1000 G" without this; G is the max unit
        amount = fmt(value / 1e9); suffix = ' G';
    } else if (abs >= 1e9) {
        amount = fmt(value / 1e9); suffix = ' G';
    } else if (abs >= 999_950_000) {
        // Would round to "1000 M" → promote to G
        amount = fmt(value / 1e9); suffix = ' G';
    } else if (abs >= 1e6) {
        amount = fmt(value / 1e6); suffix = ' M';
    } else if (abs >= 999_950) {
        // Would round to "1000 K" → promote to M
        amount = fmt(value / 1e6); suffix = ' M';
    } else if (abs >= 1e3) {
        amount = fmt(value / 1e3); suffix = ' K';
    } else {
        amount = Math.round(value).toString(); suffix = '';
    }

    const scaled = suffix !== '';
    if (c.position === 'before') {
        // e.g. "$1.5 K" or "$500"
        return c.symbol + (c.space && !scaled ? ' ' : '') + amount + suffix;
    } else {
        // e.g. "1.5 K€" or "500 €" or "1.5 K CHF"
        const sep = scaled ? (multiChar ? ' ' : '') : (c.space ? ' ' : '');
        return amount + suffix + sep + c.symbol;
    }
}

/**
 * Format a rate value (e.g. "50.00 €/h" or "$50.00/h")
 */
export function formatRate(value, type = 'hourly') {
    const c = getCurrencyConfig();
    const suffix = type === 'daily' ? c.daily : c.hourly;
    return value.toFixed(2) + ' ' + suffix;
}

/**
 * Get the current currency symbol
 */
export function getCurrencySymbol() {
    return getCurrencyConfig().symbol;
}

/* ---- Misc Utilities ---- */

/**
 * Simple debounce
 */
export function debounce(fn, ms = 300) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), ms);
    };
}

/**
 * Clamp a value between min and max
 */
export function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

/* ============================================================
   Calendrier ouvré — jours ouvrables et jours féries francais
   ------------------------------------------------------------
   Le moteur de planification ignorait totalement les week-ends :
   une tache finissant vendredi voyait son successeur demarrer
   samedi. Les fonctions isWeekend() et businessDaysBetween()
   existaient dans utils.js mais n'etaient JAMAIS appelees par
   store.js — seul gantt-renderer.js s'en servait pour griser les
   colonnes. D'ou l'incoherence visible : des taches posees sur
   des colonnes grisees.

   PIEGE DE FUSEAU HORAIRE : new Date('2026-05-01') est interprete
   en UTC, alors que new Date(2026, 4, 1) l'est en heure locale.
   Melanger les deux decale les dates d'un jour pour les
   utilisateurs a l'ouest de Greenwich. Tout ce module construit
   et lit les dates en LOCAL, exclusivement.
   ============================================================ */

/** Analyse 'AAAA-MM-JJ' en date LOCALE (jamais UTC). */
export function parseISO(value) {
    if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());

    /* CORRECTIF (lot 3) : le regex etait un match de PREFIXE (sans '$'),
     * qui capturait aussi le debut d'un horodatage complet du type
     * '2026-05-04T13:45:00.000Z' et jetait silencieusement l'heure.
     * Or cette meme fonction est desormais reutilisee par les anciennes
     * fonctions utilitaires (addDays, daysBetween, isWeekend...) qui
     * peuvent recevoir soit une date-calendrier pure ('2026-05-04', le
     * cas a corriger), soit — plus rarement — un horodatage complet.
     * Le regex EXACT (avec '$') ne matche desormais que les dates pures ;
     * tout le reste (horodatage, nombre, valeur invalide) retombe sur le
     * comportement natif de Date, correct pour un instant precis. */
    const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return new Date(value);
}

/* NOTE : formatDateISO() existe deja plus haut dans ce fichier et lit
   bien les composantes LOCALES (getFullYear/getMonth/getDate) : on la
   reutilise plutot que d'ajouter un doublon. */

/** Dimanche de Paques (algorithme gregorien anonyme, Meeus). */
export function easterSunday(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mois = Math.floor((h + l - 7 * m + 114) / 31);      // 3 = mars, 4 = avril
    const jour = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(year, mois - 1, jour);
}

/** Jours feries francais (metropole) pour une annee, en 'AAAA-MM-JJ'. */
export function frenchHolidays(year, { alsaceMoselle = false } = {}) {
    const paques = easterSunday(year);
    const decale = n => { const d = new Date(paques); d.setDate(d.getDate() + n); return d; };

    const jours = [
        new Date(year, 0, 1),    // Jour de l'an
        decale(1),               // Lundi de Paques
        new Date(year, 4, 1),    // Fete du Travail
        new Date(year, 4, 8),    // Victoire 1945
        decale(39),              // Ascension
        decale(50),              // Lundi de Pentecote
        new Date(year, 6, 14),   // Fete nationale
        new Date(year, 7, 15),   // Assomption
        new Date(year, 10, 1),   // Toussaint
        new Date(year, 10, 11),  // Armistice
        new Date(year, 11, 25),  // Noel
    ];
    if (alsaceMoselle) {
        jours.push(decale(-2));            // Vendredi saint
        jours.push(new Date(year, 11, 26)); // Saint Etienne
    }
    return jours.map(formatDateISO).sort();
}

/** Calendrier par defaut : lundi-vendredi + feries francais. */
export function defaultCalendar() {
    return { workingDays: [1, 2, 3, 4, 5], holidays: [], useFrenchHolidays: true };
}

/** Regle unique de forme d'un calendrier (projet ou modele du compte).
 *  Rend null si l'entree n'est pas un objet. Jours ouvres : entiers de 0
 *  (dimanche) a 6, sans doublon, tries — vides, ceux du defaut, comme le
 *  lit isWorkingDay(). Feries propres : AAAA-MM-JJ lisibles, sans doublon,
 *  tries ; une date illisible est ecartee. Drapeaux : booleens, feries
 *  francais vrais par defaut. */
export function calendrierNormalise(c) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    const jours = [...new Set((Array.isArray(c.workingDays) ? c.workingDays : [])
        .filter(j => Number.isInteger(j) && j >= 0 && j <= 6))].sort((a, b) => a - b);
    const feries = [...new Set((Array.isArray(c.holidays) ? c.holidays : [])
        .filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
            && formatDateISO(parseISO(d)) === d))].sort();
    return {
        workingDays: jours.length ? jours : defaultCalendar().workingDays,
        holidays: feries,
        useFrenchHolidays: c.useFrenchHolidays !== false,
        alsaceMoselle: c.alsaceMoselle === true,
    };
}

/* ── Memoisation ──────────────────────────────────────────────
   Sans cache, isWorkingDay() recalculait les feries de trois annees
   a CHAQUE appel — dont le dimanche de Paques. Or le moteur de
   planification appelle cette fonction des milliers de fois par
   recalcul : 2000 x addWorkingDays(200) prenait 8,5 secondes.
   Avec memoisation par annee, on tombe sous les 50 ms. */
const _feriesParAnnee = new Map();          // cle: "annee|flags" -> Set
const _feriesPerso    = new WeakMap();      // objet calendrier -> Set

function feriesFrancaisAnnee(calendar, annee) {
    const cle = `${annee}|${calendar.useFrenchHolidays ? 1 : 0}|${calendar.alsaceMoselle ? 1 : 0}`;
    let set = _feriesParAnnee.get(cle);
    if (!set) {
        set = new Set(calendar.useFrenchHolidays ? frenchHolidays(annee, calendar) : []);
        _feriesParAnnee.set(cle, set);
    }
    return set;
}

function feriesPersonnalises(calendar) {
    let set = _feriesPerso.get(calendar);
    if (!set) {
        set = new Set(calendar.holidays || []);
        _feriesPerso.set(calendar, set);
    }
    return set;
}

/** Vide les caches. A appeler si le calendrier d'un projet change. */
export function resetCalendarCache() {
    _feriesParAnnee.clear();
}

/** Le jour est-il ouvre ? */
export function isWorkingDay(date, calendar = defaultCalendar()) {
    const d = parseISO(date);
    if (isNaN(d.getTime())) return false;

    const jours = calendar.workingDays && calendar.workingDays.length
        ? calendar.workingDays : [1, 2, 3, 4, 5];
    if (!jours.includes(d.getDay())) return false;

    const iso = formatDateISO(d);
    if (feriesPersonnalises(calendar).has(iso)) return false;
    return !feriesFrancaisAnnee(calendar, d.getFullYear()).has(iso);
}

/** Premier jour ouvre a partir de `date` (incluse). */
export function nextWorkingDay(date, calendar = defaultCalendar()) {
    const d = parseISO(date);
    let garde = 0;
    while (!isWorkingDay(d, calendar)) {
        d.setDate(d.getDate() + 1);
        if (++garde > 400) return d;   // calendrier sans aucun jour ouvre
    }
    return d;
}

/** Dernier jour ouvre jusqu'a `date` (incluse), en reculant. */
export function previousWorkingDay(date, calendar = defaultCalendar()) {
    const d = parseISO(date);
    let garde = 0;
    while (!isWorkingDay(d, calendar)) {
        d.setDate(d.getDate() - 1);
        if (++garde > 400) return d;
    }
    return d;
}

/** Ajoute `n` jours OUVRES a une date. n peut etre negatif.
 *  n = 0 renvoie le jour ouvre courant (avance si necessaire). */
export function addWorkingDays(date, n, calendar = defaultCalendar()) {
    const pas = n < 0 ? -1 : 1;
    let restant = Math.abs(Math.trunc(n));
    const d = pas > 0 ? nextWorkingDay(date, calendar) : previousWorkingDay(date, calendar);

    let garde = 0;
    while (restant > 0) {
        d.setDate(d.getDate() + pas);
        if (isWorkingDay(d, calendar)) restant--;
        if (++garde > 100000) break;
    }
    return d;
}

/** Nombre de jours OUVRES entre deux dates, bornes incluses.
 *  Une tache d'un seul jour ouvre renvoie 1. */
export function workingDaysBetween(start, end, calendar = defaultCalendar()) {
    const s = parseISO(start);
    const e = parseISO(end);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0;
    let n = 0;
    const cur = new Date(s);
    let garde = 0;
    while (cur <= e) {
        if (isWorkingDay(cur, calendar)) n++;
        cur.setDate(cur.getDate() + 1);
        if (++garde > 100000) break;
    }
    return n;
}

/** Ecart, en jours OUVRES, d'une date actuelle a sa date de reference
 *  (baseline) : les jours ouvres de l'intervalle ]reference, actuelle],
 *  positif en retard, negatif en avance, 0 a l'heure. Comme les champs
 *  « Ecart de debut / de fin » de MS Project : un week-end ne compte pas. */
export function ecartJoursOuvres(reference, actuelle, calendar = defaultCalendar()) {
    if (!reference || !actuelle || reference === actuelle) return 0;
    const signe = actuelle > reference ? 1 : -1;
    const [bas, haut] = signe > 0 ? [reference, actuelle] : [actuelle, reference];
    const d = parseISO(bas);
    d.setDate(d.getDate() + 1);
    return signe * workingDaysBetween(formatDateISO(d), haut, calendar);
}

/* ============================================================
   Contraintes de date (« Doit finir le », « Debut au plus tot le »...)
   ------------------------------------------------------------
   Les six contraintes a date de MS Project. « Des que possible »
   n'a pas de code : c'est l'absence de contrainte, null. En base,
   colonnes constraint_type et constraint_date (migration 029).
   ============================================================ */

/** Les six codes : debut au plus tot le, debut au plus tard le, fin au
 *  plus tot le, fin au plus tard le, doit commencer le, doit finir le.
 *  La fiche (task-modal.js) les propose dans cet ordre, apres « Des que
 *  possible ». */
export const CONTRAINTES = Object.freeze(['SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO']);

/** Les contraintes DURES : les seules qui peuvent l'emporter contre un
 *  lien (appliquerContrainte), et celles que compte le point 5 du
 *  rapport DCMA. Deux lecteurs : le detecteur de conflits
 *  (conflitsContraintes), pour les liens rompus, et le point 5 (dcma.js) ;
 *  le moteur applique la regle de chaque type sans la consulter. */
export const CONTRAINTES_DURES = Object.freeze(['SNLT', 'FNLT', 'MSO', 'MFO']);

/**
 * La contrainte de date d'une tache : { type, date }, ou null.
 *
 * Tout ce qui INTERPRETERA les champs constraintType et constraintDate
 * devra passer par lui (le moteur, les marges, la fiche, le rendu, le
 * DCMA, l'export MS Project, l'export CSV) : undefined, '', 'ASAP' ou
 * une valeur illisible vaudront alors partout « Des que possible ».
 * Aujourd'hui, six appelants : taskToRow (supabase-store.js), pour
 * l'ECRITURE EN BASE, _computeConstrainedDates (store.js), pour le
 * PLACEMENT, analyzeNetwork (store.js), pour les MARGES, la fiche
 * (task-modal.js), qui relit la contrainte a l'ouverture et juge la
 * saisie avant de l'enregistrer, et le Gantt : le repere de chaque
 * ligne (gantt-renderer.js) et l'infobulle (gantt-interactions.js).
 *
 * DEUX EXCEPTIONS lisent ou gardent les champs BRUTS, sans passer par
 * lui :
 * - l'export JSON serialise les taches du store telles quelles :
 *   _exportJSON et _exportAllJSON (app.js), ainsi que les sauvegardes
 *   Drive et OneDrive, qui ecrivent le meme contenu ;
 * - l'etat en memoire d'un import non recharge : importProject()
 *   (store.js) recopie la tache du fichier par `...t`. Jusqu'au
 *   rechargement, elle garde donc la valeur du fichier, meme illisible
 *   ('XYZ', '2026-02-30', '12/06/2026'), et un export JSON fait a ce
 *   moment la porte. Apres rechargement, la memoire est celle de la base.
 *
 * null pour une phase (ses dates sont celles de ses enfants), pour un
 * type hors CONTRAINTES, et pour une date qui n'est pas EXACTEMENT
 * 'AAAA-MM-JJ' d'un jour qui existe. Le controle passe par un
 * aller-retour, et non par parseISO seul : parseISO('2026-02-30') rend
 * le 2 mars, et ne dit donc pas que ce jour n'existe pas. Une telle date
 * ne doit jamais partir en base. Mesure sur un Postgres 16 local :
 * '2026-02-30' est refusee, et la ligne ENTIERE est alors rejetee, dates
 * de la tache comprises ; '12/06/2026' est acceptee, mais lue au
 * 6 decembre sous le DateStyle « ISO, MDY ».
 */
/**
 * Les dates reelles d'une tache, normalisees : { debut, fin }, chacune une
 * date ISO lisible ou null. Une date illisible est ecartee ; une Fin
 * reelle sans Debut reel prend pour debut le debut prevu (regle MS
 * Project) ; une fin qui precede le debut est ecartee. Regle unique, lue
 * par taskToRow (supabase-store.js) avant toute ecriture : les CHECK de la
 * migration 030 ne rejettent donc jamais une ligne, ce qui ferait perdre
 * la tache entiere.
 */
export function datesReellesDe(tache) {
    if (!tache) return { debut: null, fin: null };
    const lisible = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && formatDateISO(parseISO(d)) === d;
    let debut = lisible(tache.actualStart) ? tache.actualStart : null;
    let fin = lisible(tache.actualFinish) ? tache.actualFinish : null;
    /* Fin sans debut : le debut reel est le debut prevu (regle MS Project),
       s'il est lisible et ne suit pas la fin. */
    if (fin && !debut && lisible(tache.startDate) && tache.startDate <= fin) debut = tache.startDate;
    if (fin && (!debut || fin < debut)) fin = null;
    return { debut, fin };
}

export function contrainteDe(tache) {
    if (!tache || tache.isPhase) return null;
    const type = tache.constraintType;
    const date = tache.constraintDate;
    if (!CONTRAINTES.includes(type)) return null;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    if (formatDateISO(parseISO(date)) !== date) return null;
    return { type, date };
}

/**
 * Le responsable d'une tache (OBS), range : un nom en texte, sans espace en
 * tete ni en fin, chaque suite d'espaces reduite a une seule (sauts de
 * ligne, tabulations et autres caracteres de controle comptent pour des
 * espaces : le caractere nul, que Postgres refuse dans un texte, ferait
 * perdre la ligne entiere). null s'il n'en reste rien, ou si la valeur
 * n'est pas du texte.
 *
 * Regle unique, lue par taskToRow (supabase-store.js) avant toute
 * ecriture. Pas d'heritage : une tache sans responsable n'emprunte pas
 * celui de sa phase (decision du 18/11/2026).
 */
export function responsableDe(tache) {
    const brut = tache?.responsable;
    if (typeof brut !== 'string') return null;
    return brut.replace(/[\s\u0000-\u001F\u007F]+/g, ' ').trim() || null;
}

/**
 * La cle de regroupement d'un nom de responsable : deux graphies qui ne
 * different que par les majuscules, les accents ou les espaces sont un
 * meme nom (« jean  dupont » et « Jean Dupont » ; « Elodie » et
 * « Élodie »). null sans nom. Le nom range (responsableDe), puis la forme
 * de recherche (normaliserRecherche) : la meme regle que la recherche de
 * taches, pas une seconde. Lue par les propositions de la fiche
 * (task-modal.js) et, plus tard, par le regroupement de l'organigramme
 * OBS.
 */
export function cleResponsable(nom) {
    const range = responsableDe({ responsable: nom });
    return range ? normaliserRecherche(range) : null;
}

/**
 * Les responsables de `taches`, regroupes : un groupe par cle
 * (cleResponsable), nomme par sa graphie la plus frequente ; a egalite, la
 * premiere vue dans `taches` (seule une graphie STRICTEMENT plus frequente
 * remplace la premiere). Passer les taches dans l'ordre du planning
 * (store.getTachesOrdrePlanning) : « a egalite, la tache la plus haute du
 * planning ». Les taches sans responsable sont ecartees. Groupes tries par
 * nom (collation francaise), leurs taches dans l'ordre recu.
 *
 * Regle unique des propositions de la fiche (task-modal.js) et des boites
 * de l'organigramme OBS : un responsable porte le meme nom partout.
 * @returns {Array<{cle: string, nom: string, taches: Array}>}
 */
export function regrouperParResponsable(taches) {
    const parCle = new Map();
    for (const tache of taches) {
        const nom = responsableDe(tache);
        if (!nom) continue;
        const cle = cleResponsable(nom);
        if (!parCle.has(cle)) parCle.set(cle, { graphies: new Map(), taches: [] });
        const groupe = parCle.get(cle);
        groupe.graphies.set(nom, (groupe.graphies.get(nom) || 0) + 1);
        groupe.taches.push(tache);
    }
    return [...parCle].map(([cle, groupe]) => {
        let nom = null;
        let compte = 0;
        groupe.graphies.forEach((n, graphie) => { if (n > compte) { nom = graphie; compte = n; } });
        return { cle, nom, taches: groupe.taches };
    }).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

/**
 * L'avancement moyen de `taches`, arrondi, phases exclues : une phase tire
 * le sien de ses enfants, la compter les compterait deux fois. null sans
 * tache hors phase. Regle unique de l'avancement du projet
 * (store.getProjectStats) et des boites de l'organigramme OBS.
 */
export function avancementMoyen(taches) {
    const comptees = taches.filter(t => !t.isPhase);
    if (!comptees.length) return null;
    return Math.round(comptees.reduce((somme, t) => somme + t.progress, 0) / comptees.length);
}

/**
 * Ce qu'exige UN lien de son successeur : la borne visee (debut ou fin)
 * et la date au plus tot de cette borne, en JOURS OUVRES. `date` est une
 * Date LOCALE.
 *
 * La regle des quatre liens : Fin->Debut (FS) et Debut->Debut (SS)
 * contraignent le debut ; Fin->Fin (FF) et Debut->Fin (SF) la fin. Le
 * decalage (`lag`, negatif autorise, absent ou invalide => 0) se compte en
 * jours CALENDAIRES — delai d'instruction, sechage, qui courent week-ends
 * compris —, puis le resultat est recale sur le jour ouvre suivant.
 *
 * Extraite de _computeConstrainedDates (store.js) : la regle, inchangee
 * (les memes expressions, rendues sous forme de { borne, date } au lieu
 * d'une cascade if/else), pour etre appelee aussi par ce qui devra dire
 * si un lien est tenu (detecteur de conflits, marges). analyzeNetwork
 * (store.js) l'appelle aussi : l'ecart de chaque lien, en rangs de jours
 * ouvres, part de cette date.
 *
 * @returns {{borne: 'debut'|'fin', date: Date}|null} null pour un type
 *          inconnu
 */
export function exigenceDuLien(dep, pred, calendar = defaultCalendar()) {
    const lag = Number(dep.lag) || 0;
    const decalerCalendaire = (date, n) => {
        const d = parseISO(date);
        d.setDate(d.getDate() + n);
        return d;
    };
    switch (dep.type) {
        case 'FS': return { borne: 'debut', date: nextWorkingDay(decalerCalendaire(pred.endDate, 1 + lag), calendar) };
        case 'SS': return { borne: 'debut', date: nextWorkingDay(decalerCalendaire(pred.startDate, lag), calendar) };
        case 'FF': return { borne: 'fin',   date: nextWorkingDay(decalerCalendaire(pred.endDate, lag), calendar) };
        case 'SF': return { borne: 'fin',   date: nextWorkingDay(decalerCalendaire(pred.startDate, lag), calendar) };
        default:   return null;
    }
}

/**
 * Les liens entrants d'une tache que son placement `place`
 * ({ startDate, endDate } ISO) ne tient pas : borne visee avant la date
 * qu'exige le lien. L'ecart se compte en jours ouvres, de la date tenue
 * a la date exigee, toutes deux ouvrees : ]tenue, exigee].
 *
 * UNE SEULE REGLE pour l'apercu de la fiche (task-modal.js), qui juge un
 * placement PREVU, et pour le detecteur de conflits ci-dessous, qui juge
 * le placement ACTUEL : les deux ne peuvent pas diverger.
 *
 * @returns {Array<{dep, pred, exige: string, tient: string, ecart: number}>}
 */
export function liensNonTenus(tache, place, getTask, calendar = defaultCalendar()) {
    const rompus = [];
    for (const dep of (tache.dependencies || [])) {
        const pred = getTask(dep.taskId);
        if (!pred || !pred.startDate || !pred.endDate) continue;
        const exigence = exigenceDuLien(dep, pred, calendar);
        if (!exigence) continue;
        const exige = formatDateISO(exigence.date);
        const tient = exigence.borne === 'debut' ? place.startDate : place.endDate;
        if (!tient || tient >= exige) continue;
        rompus.push({ dep, pred, exige, tient, ecart: workingDaysBetween(tient, exige, calendar) - 1 });
    }
    return rompus;
}

/**
 * Les conflits de contrainte d'un ensemble de taches, de deux sortes :
 * - 'lien' : chaque lien qu'une contrainte DURE (CONTRAINTES_DURES) rompt,
 *   en l'emportant sur lui ;
 * - 'non-tenue' : la tache viole sa PROPRE contrainte, quel qu'en soit le
 *   type (« Doit commencer le 15 » posee le 17, « au plus tot le 10 »
 *   posee le 8...). Le moteur ne laisse jamais une tache ainsi ; des dates
 *   arrivees sans placement le peuvent : un import, un changement de
 *   calendrier, l'ecriture d'un client reste sur l'ancien code.
 *
 * Un etat derive du planning, jamais un evenement : il disparait des que
 * le planning est coherent. Une tache « Des que possible », SNET ou FNET
 * n'est jamais en conflit : le moteur ne les fait pas l'emporter sur un
 * lien. Un lien non tenu SANS contrainte dure (donnees anciennes, import
 * qui perd un decalage negatif) n'est pas un conflit de contrainte : le
 * DCMA le signale en marge negative.
 *
 * Ne parcourt que les taches contraintes (contrainteDe), pas le reseau.
 *
 * Une tache COMMENCEE (Debut reel, datesReellesDe) n'est jamais en conflit
 * de contrainte : ses dates reelles l'emportent sur sa contrainte, et le
 * moteur l'ancre (_computeConstrainedDates, store.js) — « Replacer » n'y
 * pourrait rien. Comme MS Project. Une tache commencee hors sequence
 * releve du DCMA.
 *
 * Pour 'non-tenue', `exige` est la date effective de la contrainte
 * (dateEffectiveContrainte) et `tient` la borne visee de la tache.
 *
 * @returns {Array<{sorte: 'lien'|'non-tenue', tache, contrainte, pred?, type?, exige, tient, ecart?}>}
 */
export function conflitsContraintes(taches, getTask, calendar = defaultCalendar()) {
    const conflits = [];
    for (const tache of taches) {
        const contrainte = contrainteDe(tache);
        if (!contrainte) continue;
        if (!tache.startDate || !tache.endDate) continue;
        if (datesReellesDe(tache).debut) continue;   // le reel l'emporte

        const { type } = contrainte;
        const exige = formatDateISO(dateEffectiveContrainte(type, contrainte.date, calendar));
        const tient = (type === 'SNET' || type === 'SNLT' || type === 'MSO') ? tache.startDate : tache.endDate;
        const violee = (type === 'SNET' || type === 'FNET') ? tient < exige
                     : (type === 'SNLT' || type === 'FNLT') ? tient > exige
                     : tient !== exige;
        if (violee) conflits.push({ sorte: 'non-tenue', tache, contrainte, exige, tient });

        if (!CONTRAINTES_DURES.includes(type)) continue;
        for (const r of liensNonTenus(tache, tache, getTask, calendar)) {
            conflits.push({ sorte: 'lien', tache, contrainte, pred: r.pred, type: r.dep.type || 'FS',
                            exige: r.exige, tient: r.tient, ecart: r.ecart });
        }
    }
    return conflits;
}

/**
 * Ce que devient une tache CONTRAINTE glissee a la souris. Une « Doit
 * commencer le » (MSO) ou une « Doit finir le » (MFO) suit toujours la
 * souris (decision 3). Une contrainte souple (SNET, SNLT, FNET, FNLT) ne
 * suit que si elle bloquait, et jamais au prix d'un lien rompu (decision
 * 7) : il faut alors `placer` (le calcul du moteur) et `getTask` ; sans
 * eux, une souple rend null.
 *
 * - Bout VISE : le debut pour MSO, SNET et SNLT, la fin pour MFO, FNET et
 *   FNLT. Bouts bouges : les deux
 *   en deplacement ('move') ou pour un jalon, le debut en 'resize-left', la
 *   fin en 'resize-right'. Si le bout vise n'a pas bouge, null : la
 *   contrainte reste, et le placement ordinaire s'applique.
 * - Cible : le bord AFFICHE du bout vise au lacher (debutAffiche pour un
 *   debut, finAffichee pour une fin, meme en deplacement : c'est le seul
 *   repere de l'utilisateur), ramene comme la date effective
 *   (dateEffectiveContrainte) : jour ouvre suivant pour MSO, precedent
 *   pour MFO.
 * - Dates : le bout vise a la cible ; en deplacement, l'autre bout par
 *   `duree` jours ouvres ; en redimensionnement, l'autre bout ne bouge
 *   pas ; un jalon prend la cible.
 * - Le type ne change jamais ; tout part en un seul updateTask, appele par
 *   _finishDrag (gantt-interactions.js) : un instantane, un Ctrl+Z.
 *
 * @param {object} p
 * @param {object} p.avant         la tache avant le glisser
 * @param {string} p.mode          'move' | 'resize-left' | 'resize-right'
 * @param {Date}   p.debutAffiche  bord gauche affiche au lacher
 * @param {Date}   p.finAffichee   dernier jour couvert par la barre au lacher
 * @param {number} p.duree         duree ouvree d'origine
 * @returns {{startDate, endDate, constraintDate}|null}
 */
export function contrainteApresDeplacement({ avant, mode, debutAffiche, finAffichee, duree, placer, getTask, cal = defaultCalendar() }) {
    const c = contrainteDe(avant);
    if (!c) return null;
    const dure = c.type === 'MSO' || c.type === 'MFO';
    if (!dure && !placer) return null;
    const jalon = !!avant.isMilestone;
    const viseDebut = c.type === 'MSO' || c.type === 'SNET' || c.type === 'SNLT';
    const bouge = jalon || mode === 'move' || (viseDebut ? mode === 'resize-left' : mode === 'resize-right');
    if (!bouge) return null;

    const cible = dateEffectiveContrainte(c.type, viseDebut ? debutAffiche : finAffichee, cal);
    const iso = formatDateISO(cible);
    /* V : le bout vise a la cible, l'autre par la duree (deplacement) ou
       immobile (redimensionnement). */
    const n = Math.max(1, duree || 1) - 1;
    const V = jalon ? { startDate: iso, endDate: iso }
        : viseDebut
            ? { startDate: iso, endDate: mode === 'move' ? formatDateISO(addWorkingDays(cible, n, cal)) : avant.endDate }
            : { startDate: mode === 'move' ? formatDateISO(addWorkingDays(cible, -n, cal)) : avant.startDate, endDate: iso };
    if (dure) return { ...V, constraintDate: iso };

    /* Souples (decision 7) : la date ne suit que si (i) la contrainte
       inchangee empecherait le bout vise d'aller a la cible, (ii) la
       cible l'y met, et (iii) cela ne rompt aucun lien de plus. Sinon la
       contrainte reste, et V part : le moteur place. */
    const bout = viseDebut ? 'startDate' : 'endDate';
    const avec = (date) => {
        const t = { ...avant, ...V, constraintDate: date };
        const p = placer(t, getTask);
        return p ? { ...t, startDate: p.startDate, endDate: p.endDate } : t;
    };
    const sansSuivre = avec(c.date);
    const enSuivant = avec(iso);
    const liens = (t) => conflitsContraintes([t], getTask, cal).filter(x => x.sorte === 'lien').length;
    const suit = sansSuivre[bout] !== iso && enSuivant[bout] === iso && liens(enSuivant) <= liens(sansSuivre);
    return suit ? { ...V, constraintDate: iso } : V;
}

/**
 * Les liens qu'un glisser ROMPRAIT, sans rien ecrire (decision 8 de
 * l'utilisateur, regle 6 du plan) : le placement FINAL de la tache
 * glissee (`placer`, le calcul meme du moteur) compare a son etat d'avant.
 * Rend les conflits « lien rompu » (conflitsContraintes) de la tache
 * placee qui n'existaient pas avant le glisser. Un lien deja rompu ne
 * compte pas ; un lien d'un SUCCESSEUR non plus (le toast le dira).
 *
 * @param {object}   p.avant    la tache avant le glisser
 * @param {object}   p.updates  ce que le glisser ecrirait (dates, contrainte)
 * @param {Function} p.placer   (tache, getTask) → { startDate, endDate } | null
 */
export function liensRompusAuLacher({ avant, updates, placer, getTask, cal = defaultCalendar() }) {
    const cle = (c) => `${c.pred.id}|${c.type}`;
    const liens = (t) => conflitsContraintes([t], getTask, cal).filter(c => c.sorte === 'lien');
    const avantCles = new Set(liens(avant).map(cle));
    const apres = { ...avant, ...updates };
    const place = placer(apres, getTask);
    const final = place ? { ...apres, startDate: place.startDate, endDate: place.endDate } : apres;
    return liens(final).filter(c => !avantCles.has(cle(c)));
}

/**
 * Le type de contrainte d'un texte de tableur : son libelle (celui de la
 * fiche, ou celui de MS Project, en francais ou en anglais) ou son code
 * (MSO, SNET...), casse, accents et espaces de bord ignores
 * (normaliserRecherche, la regle de la recherche).
 *
 * @returns {string|null|'ALAP'|undefined} un code de CONTRAINTES ;
 *          null pour « des que possible » ou une case vide ; 'ALAP' pour
 *          « le plus tard possible », que l'application n'a pas ;
 *          undefined pour un texte qui n'est rien de tout cela.
 */
export function typeContrainteDepuisTexte(texte) {
    const n = normaliserRecherche(texte).trim().replace(/\s+/g, ' ');
    if (!n) return null;
    for (const [type, libelles] of Object.entries(LIBELLES_CONTRAINTES)) {
        if (libelles.includes(n)) return type === 'ASAP' ? null : type;
    }
    return undefined;
}

/** Les textes reconnus pour chaque type, deja normalises : code, libelle
 *  de la fiche (fr, en), libelle de MS Project (fr, en). */
const LIBELLES_CONTRAINTES = {
    ASAP: ['asap', 'des que possible', 'as soon as possible'],
    ALAP: ['alap', 'le plus tard possible', 'as late as possible'],
    SNET: ['snet', 'debut au plus tot le', 'start no earlier than'],
    SNLT: ['snlt', 'debut au plus tard le', 'start no later than'],
    FNET: ['fnet', 'fin au plus tot le', 'finish no earlier than'],
    FNLT: ['fnlt', 'fin au plus tard le', 'finish no later than'],
    MSO:  ['mso', 'doit commencer le', 'must start on'],
    MFO:  ['mfo', 'doit finir le', 'must finish on'],
};

/**
 * La date EFFECTIVE d'une contrainte : sa date, ramenee sur un jour ouvre.
 *
 * - « au plus tot » (SNET, FNET) et « doit commencer » (MSO) : au jour
 *   ouvre SUIVANT. « Pas avant samedi », c'est lundi ; un chantier ouvert
 *   un samedi ne commence que le lundi.
 * - « au plus tard » (SNLT, FNLT) et « doit finir » (MFO) : au jour ouvre
 *   PRECEDENT. Finir apres la date serait la violer : une echeance un
 *   samedi, c'est le vendredi.
 *
 * La date saisie est conservee telle quelle ; celle-ci se recalcule a
 * chaque placement, et suit donc un changement de calendrier.
 *
 * @returns {Date} date locale
 */
/**
 * Le nom d'une contrainte telle que le Gantt la montre, sur son repère
 * comme dans l'infobulle : « Début au plus tôt le 03/06/2026 ». `c` est ce
 * que rend contrainteDe() ; la date est la date SAISIE. Une seule règle
 * pour les deux lieux, qui ne peuvent donc pas dire deux choses.
 */
export function libelleContrainte(c) {
    // t() vient de i18n.js, script classique chargé avant les modules.
    return t('gantt.contrainte.libelle', { type: t(`task.constraint.${c.type}`), date: formatDateChiffres(c.date) });
}

export function dateEffectiveContrainte(type, date, calendar = defaultCalendar()) {
    return (type === 'SNET' || type === 'FNET' || type === 'MSO')
        ? nextWorkingDay(date, calendar)
        : previousWorkingDay(date, calendar);
}

/**
 * Applique une contrainte de date a un placement : LA CONTRAINTE
 * L'EMPORTE, comme dans MS Project par defaut (« Tasks will always honor
 * their constraint dates »).
 *
 * `socle` est le placement que donnent les liens (ou, sans lien, les
 * dates de la tache) ; `span` sa duree en jours ouvres, conservee.
 * `contrainte` est ce que rend contrainteDe() : null laisse le socle
 * intact, au bit pres.
 *
 *   SNET  debut >= D      (ne fait que retarder : ne rompt aucun lien)
 *   FNET  fin   >= D      (idem)
 *   SNLT  debut <= D      (peut rompre un lien)
 *   FNLT  fin   <= D      (peut rompre un lien)
 *   MSO   debut  = D      (rompt un lien qui exigeait plus tard)
 *   MFO   fin    = D      (idem)
 *
 * D est dateEffectiveContrainte(). Une contrainte qui fixe un bout donne
 * l'autre par la duree ; un jalon (span 1) a debut = fin.
 *
 * @returns {{startDate: string, endDate: string}}
 */
export function appliquerContrainte(socle, span, contrainte, calendar = defaultCalendar()) {
    if (!contrainte) return socle;
    const D = formatDateISO(dateEffectiveContrainte(contrainte.type, contrainte.date, calendar));
    const parDebut = (debut) => ({
        startDate: debut,
        endDate: formatDateISO(addWorkingDays(debut, span - 1, calendar)),
    });
    const parFin = (fin) => ({
        startDate: formatDateISO(addWorkingDays(fin, -(span - 1), calendar)),
        endDate: fin,
    });
    switch (contrainte.type) {
        case 'SNET': return socle.startDate < D ? parDebut(D) : socle;
        case 'SNLT': return socle.startDate > D ? parDebut(D) : socle;
        case 'FNET': return socle.endDate   < D ? parFin(D)   : socle;
        case 'FNLT': return socle.endDate   > D ? parFin(D)   : socle;
        case 'MSO':  return parDebut(D);
        case 'MFO':  return parFin(D);
        default:     return socle;
    }
}

/**
 * Une couleur de tache, de ressource ou de projet : un code #rrggbb, seule
 * forme que l'application produit (selecteurs, palettes, imports MS Project
 * et Excel) et que la base accepte (migration 043). Toute autre valeur
 * devient `defaut`. L'import JSON recopiait la couleur du fichier telle
 * quelle ; ecrite dans une propriete CSS (style.background) ou un attribut
 * style, une « couleur » comme url(...) y etait chargee par le navigateur
 * de chaque membre du projet, et un attribut style acceptait d'autres
 * declarations.
 */
export function couleurHex(couleur, defaut = '#6366F1') {
    return typeof couleur === 'string' && /^#[0-9A-Fa-f]{6}$/.test(couleur) ? couleur : defaut;
}

/**
 * Statut et priorite d'une tache : une valeur hors liste devient celle d'une
 * tache nouvelle (e2e/tests/import-json-statut-priorite.spec.js).
 *
 * POURQUOI : la base n'accepte que ces valeurs (tasks_status_check,
 * tasks_priority_check) et refuse la ligne ENTIERE sinon. L'import JSON
 * recopiait le fichier tel quel : la tache s'affichait avec son statut
 * brut, l'import se disait reussi, et elle disparaissait au rechargement.
 * Les deux listes suivent ces contraintes : en ajouter une valeur, c'est
 * d'abord changer la contrainte.
 */
export const STATUTS_TACHE = ['todo', 'in_progress', 'done'];
export const PRIORITES_TACHE = ['low', 'medium', 'high'];

export function statutTache(statut) {
    return STATUTS_TACHE.includes(statut) ? statut : 'todo';
}

export function prioriteTache(priorite) {
    return PRIORITES_TACHE.includes(priorite) ? priorite : 'medium';
}

/**
 * Zoom d'un projet : une valeur hors liste devient celui d'un projet
 * nouveau, la semaine (e2e/tests/import-json-zoom.spec.js).
 *
 * POURQUOI : la base n'accepte que ces valeurs (projects_zoom_level_check)
 * et refuse sinon le projet ENTIER, puis ses taches faute de projet.
 * L'import JSON recopiait le fichier tel quel : le projet s'affichait,
 * l'import se disait reussi, et tout disparaissait au rechargement. La
 * liste suit la contrainte et les boutons de zoom de l'interface.
 */
export const ZOOMS_PROJET = ['day', 'week', 'month', 'quarter'];

export function zoomProjet(zoom) {
    return ZOOMS_PROJET.includes(zoom) ? zoom : 'week';
}

/**
 * Avancement d'une tache : un entier de 0 a 100
 * (e2e/tests/import-json-avancement.spec.js).
 *
 * POURQUOI : la colonne est `integer check (progress between 0 and 100)`
 * (migration 001), et la base refuse la ligne ENTIERE hors de ces bornes,
 * ou pour un non-entier. L'import JSON recopiait le fichier tel quel : la
 * tache s'affichait, puis disparaissait au rechargement. Un nombre est
 * arrondi puis borne (150 devient 100, -5 devient 0) ; ce qui n'est pas un
 * nombre devient 0, l'avancement d'une tache nouvelle.
 */
export function avancementTache(avancement) {
    const n = typeof avancement === 'number' ? avancement
        : typeof avancement === 'string' && avancement.trim() !== '' ? Number(avancement) : NaN;
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0;
}

/**
 * Echappe les caracteres speciaux HTML.
 *
 * POURQUOI : aucune fonction d'echappement partagee n'existait. Seul
 * collaboration-ui.js en avait une copie privee (_escape), et le reste
 * du code injectait directement dans innerHTML. Un message d'erreur
 * Postgres, un nom de projet ou de tache contenant du balisage etait
 * donc interprete par le navigateur.
 *
 * A utiliser SYSTEMATIQUEMENT des qu'une donnee non maitrisee entre
 * dans un template destine a innerHTML. Quand c'est possible, preferer
 * textContent, qui n'interprete rien par construction.
 */
export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/* ============================================================
   Journal des erreurs de synchronisation
   ------------------------------------------------------------
   17 echecs etaient .catch(() => {}) : aucune trace, nulle part.
   On a deja vu ce que ca cause deux fois dans cette session —
   l'application continuant sur des donnees fausses sans le
   signaler. Ce module donne un endroit UNIQUE et testable pour
   les tracer, sans casser le comportement existant (l'action
   principale continue meme si la synchronisation echoue : c'est
   voulu, l'utilisateur ne doit pas perdre son travail local a
   cause d'un probleme reseau passager).
   ============================================================ */

const MAX_ENTRIES = 30;

/** Cree un journal independant (utilise par le store, teste isolement). */
export function createSyncLog() {
    const entries = [];
    const listeners = new Set();

    return {
        /** Enregistre un echec. Toujours en console (visible en debogage),
         *  dans un tampon borne (consultable via store.getSyncErrors()),
         *  et notifie les abonnes — c'est ce qui alimente l'icone
         *  discrete de la barre d'outils sans qu'elle ait a sonder le
         *  journal en boucle. */
        record(scope, err) {
            const entry = {
                scope,
                message: err?.message || String(err),
                at: new Date().toISOString(),
            };
            entries.push(entry);
            if (entries.length > MAX_ENTRIES) entries.shift();
            console.warn(`[sync] ${scope} : ${entry.message}`);
            listeners.forEach(fn => { try { fn(entry); } catch { /* abonne defaillant : ignore */ } });
            return entry;
        },

        /** S'abonne aux nouvelles erreurs. Retourne une fonction de
         *  desabonnement. */
        subscribe(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },

        /** Dernieres erreurs, les plus recentes en premier. */
        recent(n = MAX_ENTRIES) {
            return entries.slice(-n).reverse();
        },

        count() {
            return entries.length;
        },

        clear() {
            entries.length = 0;
        },
    };
}

/* Instance partagee : un seul journal pour toute l'application. */
export const syncLog = createSyncLog();
