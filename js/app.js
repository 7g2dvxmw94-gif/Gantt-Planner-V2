/* ========================================
   APP - Main Entry Point
   Gantly
   ======================================== */

import { store, tachesHorsArborescence, PERMIT_TYPES, PERMIT_STATUSES, calculatePermitDeadlines, PLAN_PRICES, STRIPE_PRICES, numeroLienMSProject,
         numeroContrainteMSProject } from './store.js';
import { supabaseStore } from './supabase-store.js';
import { themeManager } from './theme.js';
import { ganttRenderer, VIRTUAL_THRESHOLD } from './gantt-renderer.js';
import { taskModal } from './task-modal.js';
import { ganttInteractions } from './gantt-interactions.js';
import { $, $$, debounce, formatDateISO, formatDateDisplay, formatDateShort, ecartJoursOuvres, addDays, daysBetween, formatCurrency, formatRate, getCurrencySymbol, getCurrencyConfig, escapeHtml, syncLog, parseISO, isWorkingDay,
         createElement, formatDateChiffres, libelleContrainte, contrainteDe, datesReellesDe, responsableDe,
         regrouperParResponsable, avancementMoyen } from './utils.js';
import { onboarding } from './onboarding.js';
import { cloudBackup } from './cloud-backup.js';
import { oneDriveBackup } from './onedrive-backup.js';
import { settingsPanel } from './settings-panel.js';
import { auth } from './auth.js';
import { collaborationUI } from './collaboration-ui.js';
import { evaluerDcma } from './dcma.js';
import { comparerCodesWbs } from './wbs.js';

class App {
    constructor() {
        this._activeView = 'timeline';
        this._showCriticalPath = false;
        this._filters = { status: [], assignee: [], phase: [], priority: [], dateStart: '', dateEnd: '', search: '' };
        this._tableSortKey = 'name';
        this._tableSortDir = 'asc';
        this._selectedTaskIds = new Set();
        this._dashboardFilterProjectId = null;
        this._costsFilterProjectId = null;
    }

    init() {
        // Initialize theme
        themeManager.init();

        // Apply i18n to static HTML
        applyI18n();

        // Initialize settings panel
        settingsPanel.init();
        settingsPanel.applyStoredCustomizations();

        // Re-render active view when currency changes
        document.addEventListener('currency-changed', () => {
            this._refreshCurrentView();
            this._renderStats();
        });

        // Re-render Gantt when links visibility changes
        document.addEventListener('links-visibility-changed', () => {
            ganttRenderer.refreshDependencies();
        });

        // Afficher ou masquer le code WBS du Gantt
        document.addEventListener('wbs-visibility-changed', () => {
            ganttRenderer.render();
        });

        // Initialize Gantt renderer
        ganttRenderer.init();

        // Initialize task modal
        taskModal.init(() => {
            ganttRenderer.render();
            this._renderStats();
            this._refreshCurrentView();
            this._showToast(t('toast.taskUpdated'), 'success');
            this._signalerConflitsApparus();
        }, { avantEcriture: () => this._garderClesConflits() });

        // Initialize Gantt interactions (drag, resize, click)
        ganttInteractions.init({
            onTaskClick: (taskId, { append } = {}) => {
                if (append) this._toggleTaskSelection(taskId, true);
                else this._selectTaskExclusively(taskId);
            },
            onTaskDblClick: (taskId) => taskModal.openEdit(taskId),
            avantEcriture: () => this._garderClesConflits(),
            confirmerRuptureLien: (details) => this._demanderRuptureLien(details),
            onUpdate: () => {
                ganttRenderer.render();
                this._renderStats();
                this._signalerConflitsApparus();
            },
            getColWidth: () => ganttRenderer.effectiveColWidth || 50,
            getZoomLevel: () => ganttRenderer.zoomLevel,
            getTimelineStart: () => store.getTimelineRange().start,
            positionToDate: (px) => ganttRenderer.positionToDate(px),
            getMinBarWidth: () => ganttRenderer.minBarWidth,
            onPinchZoom: (direction) => this._handlePinchZoom(direction),
        });

        // Bind UI events
        this._bindTabs();
        this._bindToolbar();
        this._bindSearch();
        this._bindMobileNav();
        this._bindZoomControls();
        this._bindKeyboardShortcuts();
        this._bindContextMenu();
        this._bindProjectSelector();
        this._bindNotifications();
        this._bindSyncStatus();
        this._buildFilterBar();
        this._bindHistoryBtn();

        // Render stats
        this._renderStats();

        // Render project name
        this._renderProjectName();

        // Listen for store changes
        store.on('change', () => {
            this._renderStats();
            this._renderProjectName();
            this._majConflitsBtn();
            this._applyRoleGating();
            this._refreshPhaseFilter();
            // Keep board view in sync when it's visible
            if (document.getElementById('boardView')?.style.display !== 'none') {
                this._renderBoardView();
            }
            // Idem pour l'organigramme WBS
            if (document.getElementById('wbsView')?.style.display !== 'none') {
                this._planifierRenduWbs();
            }
        });

        /* Annuler et Rétablir remplacent les données d'un bloc. L'écouteur
           ci-dessus redessine le Gantt (le sien, gantt-renderer.js), le
           Tableau et le WBS ; ces trois vues-ci n'ont pas d'écouteur, et
           gardaient l'état d'avant l'annulation jusqu'au prochain
           changement de vue (annulation-vues-a-jour.spec.js). 'undo' et
           'redo' sont émis avant l'enregistrement en base : la vue suit
           aussitôt, comme le Gantt. */
        const vuesSansEcouteur = new Set(['resources', 'dashboard', 'costs']);
        const suivreAnnulation = () => {
            if (vuesSansEcouteur.has(this._activeView)) this._refreshCurrentView();
        };
        store.on('undo', suivreAnnulation);
        store.on('redo', suivreAnnulation);

        store.on('project:change', () => { this._applyRoleGating(); this._majConflitsBtn(); });
        this._majConflitsBtn();

        // Render trial banner when plan info is loaded
        store.on('plan:loaded', () => this._renderTrialBanner());

        // Initial role gating
        this._applyRoleGating();

        // Charger les notifications Supabase et s'abonner au Realtime
        this._supabaseNotifs = [];
        supabaseStore.getNotifications().then(notifs => {
            this._supabaseNotifs = notifs;
            this._updateNotifications();
            // Show popup for any unread project_shared/project_removed notifications
            // (missed while page was closed). Use a short delay so the page is
            // fully rendered before the overlay is injected.
            const shown = JSON.parse(localStorage.getItem('_shownNotifPopups') || '[]');
            const pending = notifs.filter(n =>
                (n.type === 'project_shared' || n.type === 'project_removed') &&
                !shown.includes(n.id)
            );
            if (pending.length > 0) {
                setTimeout(() => this._showProjectSharedPopup(pending), 600);
            }
        });
        // Buffer for realtime project_shared/removed notifications — collect for
        // 800 ms so multiple simultaneous shares appear in a single popup.
        this._realtimePopupBuffer = [];
        this._realtimePopupTimer  = null;

        supabaseStore.subscribeToNotifications((row) => {
            // Nouvelle notification en temps réel
            const notif = {
                id:        row.id,
                projectId: row.project_id,
                actorName: row.actor_name,
                type:      row.type,
                message:   row.message,
                taskName:  row.task_name,
                readAt:    row.read_at,
                createdAt: row.created_at,
            };
            this._supabaseNotifs.unshift(notif);
            this._updateNotifications();

            if (notif.type === 'project_shared' || notif.type === 'project_removed') {
                // Batch notifications that arrive within 800 ms into a single popup
                this._realtimePopupBuffer.push(notif);
                clearTimeout(this._realtimePopupTimer);
                this._realtimePopupTimer = setTimeout(() => {
                    const batch = this._realtimePopupBuffer.splice(0);
                    if (batch.length > 0) this._showProjectSharedPopup(batch);
                }, 800);
            } else {
                // Toast discret pour les autres
                this._showToast(`🗑 ${notif.message}`, 'info');
            }
        });

        // Restore saved active view (persisted across refreshes)
        const savedView = store.getSettings().activeView;
        if (savedView && savedView !== 'timeline') {
            this._activeView = savedView;
            const tabs = $$('.tab[role="tab"]');
            tabs.forEach(t => {
                const active = t.dataset.view === savedView;
                t.classList.toggle('active', active);
                t.setAttribute('aria-selected', active ? 'true' : 'false');
            });
            this._switchView(savedView);
        }

        // Announce to screen readers
        this._announceToSR('Gantly');

        // Onboarding for new users
        onboarding.tryAutoStart();

        // Signale que l'app est prête (utilisé par les tests E2E Playwright :
        // le bootstrap attend initFromSupabase() avant d'appeler init(), donc
        // les listeners comme celui du sélecteur de projet ne sont attachés
        // qu'à ce moment — un clic avant ce marqueur ne fait rien).
        document.body.setAttribute('data-app-ready', 'true');
    }

    /* ---- Tab Navigation ---- */

    _bindTabs() {
        const tabs = $$('.tab[role="tab"]');
        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                const view = tab.dataset.view;
                if (!view) return;
                this._clearSelection();
                this._switchView(view);

                // Update tabs
                tabs.forEach(t => {
                    t.classList.remove('active');
                    t.setAttribute('aria-selected', 'false');
                });
                tab.classList.add('active');
                tab.setAttribute('aria-selected', 'true');
            });

            // Keyboard navigation for tabs
            tab.addEventListener('keydown', (e) => {
                const currentIndex = tabs.indexOf(tab);
                let nextIndex;
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    nextIndex = (currentIndex + 1) % tabs.length;
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
                } else if (e.key === 'Home') {
                    e.preventDefault();
                    nextIndex = 0;
                } else if (e.key === 'End') {
                    e.preventDefault();
                    nextIndex = tabs.length - 1;
                }
                if (nextIndex !== undefined) {
                    tabs[nextIndex].focus();
                    tabs[nextIndex].click();
                }
            });
        });
    }

    _switchView(view) {
        this._activeView = view;
        store.updateSettings({ activeView: view });
        /* Le rail de chaque vue (css/layout.css) se lit sur cet attribut. */
        document.body.dataset.vue = view;

        const ganttWrapper = $('.gantt-wrapper');
        const boardView = $('#boardView');
        const resourceView = $('#resourceView');
        const dashboardView = $('#dashboardView');
        const costsView = $('#costsView');
        const wbsView = $('#wbsView');

        // Hide all views
        if (ganttWrapper) ganttWrapper.style.display = 'none';
        if (boardView) boardView.style.display = 'none';
        if (resourceView) resourceView.style.display = 'none';
        if (dashboardView) dashboardView.style.display = 'none';
        if (costsView) costsView.style.display = 'none';
        if (wbsView) wbsView.style.display = 'none';

        // Show active view
        switch (view) {
            case 'timeline':
                if (ganttWrapper) ganttWrapper.style.display = '';
                ganttRenderer.render();
                this._applyFiltersToTimeline();
                break;
            case 'board':
                if (boardView) {
                    boardView.style.display = '';
                    this._renderBoardView();
                }
                break;
            case 'resources':
                if (resourceView) {
                    resourceView.style.display = '';
                    this._renderResourceView();
                    // Précharger tous les projets en arrière-plan : la détection
                    // de surcharge croise les tâches de TOUS les projets qui
                    // partagent une ressource, mais getAllTasks() ne contient
                    // que les projets déjà chargés en mémoire. Sans ce
                    // préchargement, une ressource partagée avec un projet
                    // jamais ouvert dans la session semblait libre alors
                    // qu'elle est en surcharge.
                    Promise.all(
                        store.getProjects().map(p =>
                            store.ensureProjectLoaded(p.id).catch(e => syncLog.record(`chargement projet « ${p.name} »`, e))
                        )
                    ).then(() => {
                        if (this._activeView === 'resources') this._renderResourceView();
                    });
                }
                break;
            case 'dashboard':
                if (dashboardView) {
                    dashboardView.style.display = '';
                    this._renderDashboard();
                }
                break;
            case 'costs':
                if (costsView) {
                    costsView.style.display = '';
                    this._renderCostsView();
                    // Preload all other projects in background so the filter
                    // dropdown works without a visible delay on first selection
                    store.getProjects().forEach(p =>
                        store.ensureProjectLoaded(p.id).catch(e => syncLog.record(`chargement projet « ${p.name} »`, e))
                    );
                }
                break;
            case 'wbs':
                if (wbsView) {
                    wbsView.style.display = '';
                    this._renderWbsView();
                }
                break;
        }

        // Update mobile nav
        $$('.mobile-nav-item').forEach(item => {
            item.classList.toggle('active', item.dataset.view === view);
        });
    }

    _refreshCurrentView() {
        switch (this._activeView) {
            case 'timeline':
                this._applyFiltersToTimeline();
                break;
            case 'board':
                this._renderBoardView();
                break;
            case 'resources':
                this._renderResourceView();
                break;
            case 'dashboard':
                this._renderDashboard();
                break;
            case 'costs':
                this._renderCostsView();
                break;
            case 'wbs':
                this._renderWbsView();
                break;
        }
    }

    /* ---- Board / Table View (Vue Tableau) ---- */

    _getFilteredTasks(includePhases = false, projectId = null) {
        let tasks = store.getTasks(projectId);
        const { status, assignee, phase, priority, dateStart, dateEnd, search } = this._filters;

        return tasks.filter(task => {
            if (!includePhases && task.isPhase) return false;
            if (task.isPhase) return true;

            if (status.length > 0 && !status.includes(task.status)) return false;

            if (assignee.length > 0) {
                const assigneeIds = task.assignees || (task.assignee ? [task.assignee] : []);
                if (assignee.includes('none')) {
                    if (assigneeIds.length > 0 && !assignee.some(a => a !== 'none' && assigneeIds.includes(a))) return false;
                } else {
                    if (!assignee.some(a => assigneeIds.includes(a))) return false;
                }
            }

            if (phase.length > 0) {
                if (phase.includes('none')) {
                    if (task.parentId && !phase.includes(task.parentId)) return false;
                } else {
                    if (!phase.includes(task.parentId || 'none')) return false;
                }
            }

            if (priority.length > 0 && !priority.includes(task.priority)) return false;

            if (dateStart && parseISO(task.endDate) < parseISO(dateStart)) return false;
            if (dateEnd && parseISO(task.startDate) > parseISO(dateEnd)) return false;

            if (search) {
                const q = search.toLowerCase();
                const nameMatch = task.name.toLowerCase().includes(q);
                const descMatch = (task.description || '').toLowerCase().includes(q);
                const assigneeMatch = (task.assignees || []).some(id => {
                    const r = store.getResource(id);
                    return r && r.name.toLowerCase().includes(q);
                });
                if (!nameMatch && !descMatch && !assigneeMatch) return false;
            }

            return true;
        });
    }

    /* ============================================================
       Vue WBS : organigramme des tâches (onglet « WBS »)

       Disposition : les nœuds de niveau 1 en boîtes côte à côte, qui
       passent à la ligne ; sous chacun, ses descendants en liste
       indentée. L'ordre du DOM est celui des codes (pré-ordre de
       getTaskTree) : aucun placement en JS.

       Tout le texte passe par createElement/textContent : un nom de
       tâche n'est jamais interprété comme du HTML.
       ============================================================ */

    /** Données pures de l'organigramme : rien du DOM. */
    _wbsPresentation() {
        const projet = store.getActiveProject();
        const { codes } = store.getWbs();
        const datee = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(parseISO(v));
        const pct = (v) => `${Math.round(Number(v) || 0)}%`;
        const noeud = (task, niveau, rang, nbFreres) => {
            const code = codes.get(task.id) || '';
            const debut = datee(task.startDate) ? formatDateDisplay(task.startDate) : null;
            const fin = datee(task.endDate) ? formatDateDisplay(task.endDate) : null;
            let type = 'tache', etat = pct(task.progress);
            if (task.isMilestone) {
                type = 'jalon';
                etat = task.progress >= 100 ? t('gantt.milestone.reached') : t('gantt.milestone.pending');
            } else if (task.isPermit) {
                type = 'permis';
                etat = t(`permit.status.${task.permitStatus}`);
            } else if (task.isPhase) {
                type = 'phase';
            }
            const dates = task.isMilestone ? (debut || '—') : (debut && fin ? `${debut} → ${fin}` : '—');
            let libelle;
            if (task.isMilestone && debut) libelle = t('wbs.label.milestone', { code, nom: task.name, date: debut, etat: etat.toLowerCase() });
            else if (!task.isMilestone && debut && fin) libelle = t('wbs.label.range', { code, nom: task.name, debut, fin, avancement: etat });
            else libelle = t('wbs.label.noDates', { code, nom: task.name, avancement: etat });
            /* Responsable (OBS), range comme en base ; le nom accessible
               le dit aussi, la boite n'etant lue que par lui. */
            const responsable = responsableDe(task);
            if (responsable) libelle = t('wbs.label.owner', { libelle, responsable });
            const enfants = (task.children || []).filter(e => codes.has(e.id));
            const sousNoeuds = enfants.map((e, i) => noeud(e, niveau + 1, i + 1, enfants.length));
            return {
                id: task.id, code, nom: task.name, niveau, rang, nbFreres, type,
                nbDescendants: sousNoeuds.reduce((somme, e) => somme + 1 + e.nbDescendants, 0),
                couleur: task.color || '', dates, etat, libelle, responsable,
                avancement: task.isMilestone || task.isPermit ? null : Math.max(0, Math.min(100, Math.round(Number(task.progress) || 0))),
                enfants: sousNoeuds,
            };
        };
        const racines = store.getTaskTree().filter(r => codes.has(r.id));
        return {
            projet: { nom: projet?.name || '', avancement: pct(store.getProjectStats().progress) },
            racines: racines.map((r, i) => noeud(r, 1, i + 1, racines.length)),
        };
    }

    /** Données pures de l'organigramme OBS : une boîte par responsable,
     *  regroupée et nommée par regrouperParResponsable (la règle des
     *  propositions de la fiche), triées par nom, « Sans responsable » en
     *  dernier ; sous chacune, ses tâches, phases comprises, dans l'ordre du
     *  planning, avec les données de leur boîte WBS. Résumé : « N tâche(s)
     *  · P% », P l'avancement moyen hors phases (avancementMoyen, la règle
     *  du projet), omis sans tâche hors phase ; « Sans responsable » : le
     *  nombre seul (maquette du plan, 18/11/2026). */
    _obsPresentation(pr = this._wbsPresentation()) {
        const noeuds = new Map();
        const parcourir = (ns) => ns.forEach(n => { noeuds.set(n.id, n); parcourir(n.enfants); });
        parcourir(pr.racines);
        const taches = store.getTachesOrdrePlanning().filter(x => noeuds.has(x.id));
        const groupe = (cle, nom, ts, sans) => {
            const nombre = t(ts.length === 1 ? 'obs.tasks.one' : 'obs.tasks.many', { n: ts.length });
            const avancement = sans ? null : avancementMoyen(ts);
            const resume = avancement === null ? nombre : `${nombre} · ${avancement}%`;
            return {
                cle, nom, sans, resume,
                libelle: t('obs.label', { nom, resume }),
                /* Le responsable est le nom de la boîte : pas de ligne
                   répétée sous chaque tâche. */
                taches: ts.map(x => ({ ...noeuds.get(x.id), responsable: null, enfants: [] })),
            };
        };
        const groupes = regrouperParResponsable(taches).map(g => groupe(g.cle, g.nom, g.taches, false));
        const sans = taches.filter(x => !responsableDe(x));
        if (sans.length) groupes.push(groupe('', t('obs.none'), sans, true));
        return { projet: pr.projet, groupes };
    }

    /** WBS ou OBS : l'organigramme des tâches, ou celui de leurs
     *  responsables. Choix de la session, comme le repli ; le focus revient
     *  au bouton enfoncé, que le re-rendu a remplacé. */
    _wbsBasculer(mode) {
        if ((this._wbsMode || 'wbs') === mode) return;
        this._wbsMode = mode;
        this._renderWbsView();
        $(`#wbsView .wbs-bascule-btn[data-mode="${mode}"]`)?.focus();
    }

    _renderWbsView() {
        const container = $('#wbsView');
        if (!container) return;
        const pr = this._wbsPresentation();
        const obs = (this._wbsMode || 'wbs') === 'obs';
        if (container.contains(document.activeElement) && document.activeElement !== container) this._wbsAvaitFocus = true;
        container.innerHTML = '';
        container.className = 'wbs-view';

        const tete = createElement('div', { className: 'wbs-projet' }, [
            createElement('span', { className: 'wbs-projet-nom', title: pr.projet.nom }, pr.projet.nom),
            createElement('span', { className: 'wbs-projet-avancement' }, pr.projet.avancement),
        ]);
        /* Niveaux affichés : 1 | 2 | Tout. */
        const niveaux = createElement('div', { className: 'wbs-niveaux', role: 'group', 'aria-label': t('wbs.levels') },
            [createElement('span', { className: 'wbs-niveaux-libelle', 'aria-hidden': 'true' }, t('wbs.levels'))]);
        [['1', '1'], ['2', '2'], ['tout', t('wbs.levels.all')]].forEach(([valeur, libelle]) => {
            niveaux.appendChild(createElement('button', {
                type: 'button', className: 'btn btn-secondary wbs-niveau-btn', dataset: { niveau: valeur },
                onClick: () => this._wbsAfficherNiveaux(valeur === 'tout' ? Infinity : Number(valeur)),
            }, libelle));
        });
        /* Zoom : −, valeur courante (clic : retour à 100 %), +. */
        const zoom = this._wbsZoom();
        const regler = (valeur) => { this._wbsZoomer(valeur); };
        const boutonsZoom = createElement('div', { className: 'wbs-zoom', role: 'group', 'aria-label': t('wbs.zoom') }, [
            createElement('button', { type: 'button', className: 'btn btn-secondary wbs-zoom-moins', 'aria-label': t('wbs.zoom.out'), title: t('wbs.zoom.out'), onClick: () => regler(this._wbsZoom() - 10) }, '−'),
            createElement('button', { type: 'button', className: 'btn btn-secondary wbs-zoom-valeur', title: t('wbs.zoom.reset'), onClick: () => regler(100) }, `${zoom}%`),
            createElement('button', { type: 'button', className: 'btn btn-secondary wbs-zoom-plus', 'aria-label': t('wbs.zoom.in'), title: t('wbs.zoom.in'), onClick: () => regler(this._wbsZoom() + 10) }, '+'),
        ]);
        /* Bascule WBS / OBS : ce qu'il faut faire, ou qui en répond. */
        const bascule = createElement('div', { className: 'wbs-bascule', role: 'group', 'aria-label': t('wbs.mode') },
            [['wbs', 'WBS'], ['obs', 'OBS']].map(([mode, libelle]) => createElement('button', {
                type: 'button', className: 'btn btn-secondary wbs-bascule-btn', dataset: { mode },
                'aria-pressed': String(obs === (mode === 'obs')),
                onClick: () => this._wbsBasculer(mode),
            }, libelle)));
        container.appendChild(createElement('div', { className: 'wbs-barre-vue' }, [tete, bascule, niveaux, boutonsZoom]));

        /* Tâches que l'arbre ne peut pas placer (boucle de parents, parent
           absent) : sans code WBS et absentes du Gantt, elles seraient
           sinon invisibles. Elles sont nommées, avec la raison. */
        const taches = store.getTasks();
        const hors = tachesHorsArborescence(taches);
        if (hors.length) {
            const nomDe = new Map(taches.map(x => [x.id, x.name]));
            container.appendChild(createElement('details', { className: 'wbs-hors' }, [
                createElement('summary', {}, t('wbs.outside', { n: hors.length })),
                createElement('ul', {}, hors.map(h => createElement('li', { dataset: { taskId: h.id, raison: h.raison } },
                    `${nomDe.get(h.id) || ''} — ${t(`wbs.outside.${h.raison}`)}`))),
            ]));
        }

        if (pr.racines.length === 0) {
            container.appendChild(createElement('p', { className: 'wbs-vide' }, t('wbs.empty')));
            return;
        }

        /* Le focus était-il dans l'arbre ? Le re-rendu le rendra à la boîte
           sélectionnée (sinon il retomberait sur le <body>). */
        const avaitFocus = this._wbsAvaitFocus || false;
        this._wbsAvaitFocus = false;
        const replies = this._wbsRepliesDuProjet(pr.racines);
        const tous = [];
        const arbre = createElement('ul', { className: 'wbs-arbre', role: 'tree' });
        arbre.setAttribute('aria-label', t(obs ? 'obs.tree' : 'wbs.tree', { projet: pr.projet.nom }));
        arbre.style.zoom = String(this._wbsZoom() / 100);
        /* La boîte d'une tâche, la même dans les deux organigrammes. */
        const boiteTache = (n, replie) => createElement('div', { className: `wbs-boite wbs-${n.type}`, style: { borderLeftColor: n.couleur } }, [
            createElement('div', { className: 'wbs-boite-tete' }, [
                createElement('span', { className: 'wbs-code' }, n.code),
                /* Replié : le nombre de descendants masqués. */
                ...(replie ? [createElement('span', { className: 'wbs-masques', title: t('wbs.hidden', { n: n.nbDescendants }) }, `+${n.nbDescendants}`)] : []),
            ]),
            createElement('div', { className: 'wbs-nom', title: n.nom }, n.nom),
            /* Qui en repond, sous ce qu'il faut faire ; rien sans
               responsable. */
            ...(n.responsable ? [createElement('div', { className: 'wbs-responsable', title: n.responsable }, n.responsable)] : []),
            createElement('div', { className: 'wbs-dates' }, n.dates),
            createElement('div', { className: 'wbs-etat' }, [
                ...(n.avancement === null ? [] : [createElement('span', { className: 'wbs-barre', 'aria-hidden': 'true' }, [
                    createElement('span', { className: 'wbs-barre-remplie', style: { width: `${n.avancement}%` } }),
                ])]),
                createElement('span', { className: 'wbs-etat-texte' }, n.etat),
            ]),
        ]);
        const construire = (n) => {
            const li = createElement('li', {
                className: `wbs-noeud wbs-niveau-${Math.min(n.niveau, 4)}`,
                role: 'treeitem',
                'aria-level': n.niveau,
                'aria-setsize': n.nbFreres,
                'aria-posinset': n.rang,
                'aria-selected': 'false',
                'aria-label': n.libelle,
                tabindex: '-1',
                dataset: { taskId: n.id, wbsCode: n.code },
            });
            const replie = n.enfants.length > 0 && replies.has(n.id);
            if (n.enfants.length) li.setAttribute('aria-expanded', replie ? 'false' : 'true');
            li.appendChild(boiteTache(n, replie));
            tous.push(li);
            if (n.enfants.length) {
                const groupe = createElement('ul', { className: 'wbs-groupe', role: 'group' });
                if (replie) groupe.hidden = true;
                n.enfants.forEach(e => groupe.appendChild(construire(e)));
                li.appendChild(groupe);
            }
            return li;
        };
        /* OBS : une boîte par responsable au niveau 1, sa clé de repli
           « obs:<clé> » (data-noeud) ; ses tâches au niveau 2, sans enfants,
           qui ouvrent leur fiche comme en WBS. */
        const construireGroupe = (g, rang, nb) => {
            const cle = `obs:${g.cle}`;
            const li = createElement('li', {
                className: 'wbs-noeud wbs-niveau-1 obs-noeud',
                role: 'treeitem',
                'aria-level': 1,
                'aria-setsize': nb,
                'aria-posinset': rang,
                'aria-selected': 'false',
                'aria-label': g.libelle,
                tabindex: '-1',
                dataset: { noeud: cle },
            });
            const replie = replies.has(cle);
            li.setAttribute('aria-expanded', replie ? 'false' : 'true');
            li.appendChild(createElement('div', { className: `wbs-boite obs-groupe${g.sans ? ' obs-sans' : ''}` }, [
                createElement('div', { className: 'wbs-nom', title: g.nom }, g.nom),
                createElement('div', { className: 'obs-resume' }, g.resume),
            ]));
            tous.push(li);
            const groupe = createElement('ul', { className: 'wbs-groupe', role: 'group' });
            if (replie) groupe.hidden = true;
            g.taches.forEach((n, i) => {
                const tache = createElement('li', {
                    className: 'wbs-noeud wbs-niveau-2',
                    role: 'treeitem',
                    'aria-level': 2,
                    'aria-setsize': g.taches.length,
                    'aria-posinset': i + 1,
                    'aria-selected': 'false',
                    'aria-label': n.libelle,
                    tabindex: '-1',
                    dataset: { taskId: n.id, wbsCode: n.code },
                });
                tache.appendChild(boiteTache(n, false));
                tous.push(tache);
                groupe.appendChild(tache);
            });
            li.appendChild(groupe);
            return li;
        };
        if (obs) {
            const { groupes } = this._obsPresentation(pr);
            groupes.forEach((g, i) => arbre.appendChild(construireGroupe(g, i + 1, groupes.length)));
        } else {
            pr.racines.forEach(r => arbre.appendChild(construire(r)));
        }
        container.appendChild(arbre);

        /* Un seul arrêt de tabulation : la boîte sélectionnée, sinon la
           première (motif d'arbre de l'APG ARIA). Une boîte se reconnaît à
           sa clé : la tâche, ou « obs:<clé> » pour un responsable. */
        const choisi = tous.find(li => (li.dataset.taskId || li.dataset.noeud) === this._wbsSelection && this._wbsVisible(li)) || null;
        if (choisi) this._wbsSelectionner(choisi, avaitFocus);
        else tous[0].tabIndex = 0;

        this._bindWbsView(container);
    }

    /** Sélectionne une boîte : arrêt de tabulation, aria-selected et bouton
     *  « Ouvrir la fiche » (hors tabulation : le clavier passe par Entrée). */
    _wbsSelectionner(li, focus = true) {
        const arbre = li.closest('[role="tree"]');
        arbre.querySelectorAll('[role="treeitem"]').forEach(x => {
            x.tabIndex = -1;
            x.setAttribute('aria-selected', 'false');
        });
        arbre.querySelectorAll('.wbs-ouvrir').forEach(b => b.remove());
        li.tabIndex = 0;
        li.setAttribute('aria-selected', 'true');
        this._wbsSelection = li.dataset.taskId || li.dataset.noeud;
        /* Une boîte de responsable n'a pas de fiche. */
        if (!li.dataset.taskId) { if (focus) li.focus(); return; }
        const bouton = createElement('button', { type: 'button', className: 'wbs-ouvrir btn btn-secondary', tabindex: '-1' }, t('wbs.openTask'));
        li.querySelector(':scope > .wbs-boite').appendChild(bouton);
        if (focus) li.focus();
    }

    _bindWbsView(container) {
        if (container.dataset.wbsLie) return;
        container.dataset.wbsLie = '1';
        const noeudDe = (e) => e.target.closest('[role="treeitem"]');
        /* Clé de repli et de sélection : la tâche, ou « obs:<clé> » pour
           une boîte de responsable (organigramme OBS), qui n'a pas de
           fiche. */
        const cleNoeud = (li) => li.dataset.taskId || li.dataset.noeud;
        container.addEventListener('click', (e) => {
            const li = noeudDe(e);
            if (!li) return;
            if (e.target.closest('.wbs-ouvrir')) {
                taskModal.openEdit(li.dataset.taskId);
                return;
            }
            this._wbsSelectionner(li);
        });
        container.addEventListener('dblclick', (e) => {
            const li = noeudDe(e);
            if (li?.dataset.taskId) taskModal.openEdit(li.dataset.taskId);
        });
        container.addEventListener('keydown', (e) => {
            const li = noeudDe(e);
            if (!li || e.target !== li) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const arbre = li.closest('[role="tree"]');
            const visibles = [...arbre.querySelectorAll('[role="treeitem"]')].filter(x => this._wbsVisible(x));
            const i = visibles.indexOf(li);
            const aller = (cible) => { if (cible) this._wbsSelectionner(cible); };
            const deplie = li.getAttribute('aria-expanded');
            const parent = li.parentElement.closest('[role="treeitem"]');
            let fait = true;
            /* Motif d'arbre de l'APG ARIA. */
            switch (e.key) {
                case 'Enter':
                    if (li.dataset.taskId) taskModal.openEdit(li.dataset.taskId);
                    else if (deplie) this._wbsReplier(cleNoeud(li), deplie === 'true');
                    break;
                case 'ArrowDown': aller(visibles[i + 1]); break;
                case 'ArrowUp': aller(visibles[i - 1]); break;
                case 'Home': aller(visibles[0]); break;
                case 'End': aller(visibles[visibles.length - 1]); break;
                case 'ArrowRight':
                    if (deplie === 'false') this._wbsReplier(cleNoeud(li), false);
                    else if (deplie === 'true') aller(li.querySelector(':scope > [role="group"] > [role="treeitem"]'));
                    break;
                case 'ArrowLeft':
                    if (deplie === 'true') this._wbsReplier(cleNoeud(li), true);
                    else aller(parent);
                    break;
                case '*': {
                    /* Déplie tous les frères du nœud focalisé. */
                    const freres = [...li.parentElement.children].filter(x => x.getAttribute('aria-expanded') === 'false');
                    const replies = this._wbsRepliesDuProjet();
                    freres.forEach(x => replies.delete(cleNoeud(x)));
                    this._wbsAvaitFocus = true;
                    this._renderWbsView();
                    break;
                }
                default: fait = false;
            }
            if (fait) e.preventDefault();
        });

        /* La fiche ouverte depuis l'organigramme rend le focus à sa boîte
           en se fermant. */
        document.addEventListener('taskmodal:fermee', () => {
            if (container.style.display === 'none' || !this._wbsSelection) return;
            const li = container.querySelector(`[role="treeitem"][data-task-id="${CSS.escape(this._wbsSelection)}"]`);
            if (li) this._wbsSelectionner(li);
        });
    }

    /** Ensemble des nœuds repliés du projet actif : état de la SESSION,
     *  jamais task.collapsed (persisté et partagé avec l'équipe). */
    _wbsRepliesDuProjet(racines = null) {
        if (!this._wbsReplies) this._wbsReplies = new Map();
        const id = store.getActiveProject()?.id || '';
        if (!this._wbsReplies.has(id)) {
            /* Repli par défaut, à la première ouverture du projet dans la
               session : tout déplié jusqu'au seuil du Gantt, niveaux 1 et 2
               au-delà, et toujours niveaux 1 et 2 sur mobile. */
            const compter = (ns) => ns.reduce((somme, n) => somme + 1 + compter(n.enfants), 0);
            const gros = racines && compter(racines) > VIRTUAL_THRESHOLD;
            const mobile = window.matchMedia('(max-width: 768px)').matches;
            this._wbsReplies.set(id, (racines && (gros || mobile)) ? this._wbsRepliesAuNiveau(racines, 2) : new Set());
        }
        return this._wbsReplies.get(id);
    }

    /** Les nœuds à replier pour n'afficher que les niveaux 1 à `niveau`. */
    _wbsRepliesAuNiveau(racines, niveau) {
        const replies = new Set();
        const parcourir = (ns) => ns.forEach(n => {
            if (n.enfants.length && n.niveau >= niveau) replies.add(n.id);
            parcourir(n.enfants);
        });
        parcourir(racines);
        return replies;
    }

    /** Zoom de l'organigramme, en %, de 30 à 150 par pas de 10. Préférence
     *  du navigateur (localStorage), lue et écrite sous try/catch : une
     *  navigation privée peut la refuser. */
    _wbsZoom() {
        if (this._wbsZoomValeur === undefined) {
            let lu = null;
            try { lu = Number(localStorage.getItem('gantt_wbs_zoom')); } catch { lu = null; }
            this._wbsZoomValeur = this._wbsZoomBorne(lu || 100);
        }
        return this._wbsZoomValeur;
    }

    _wbsZoomBorne(valeur) {
        return Math.min(150, Math.max(30, Math.round(valeur / 10) * 10));
    }

    _wbsZoomer(valeur) {
        this._wbsZoomValeur = this._wbsZoomBorne(valeur);
        try { localStorage.setItem('gantt_wbs_zoom', String(this._wbsZoomValeur)); } catch { /* préférence non gardée */ }
        /* Le re-rendu détruit le bouton cliqué : le focus lui est rendu,
           pour qu'on puisse enchaîner les + au clavier. */
        const classe = ['wbs-zoom-moins', 'wbs-zoom-valeur', 'wbs-zoom-plus'].find(c => document.activeElement?.classList?.contains(c));
        this._renderWbsView();
        if (classe) $(`#wbsView .${classe}`)?.focus();
    }

    _wbsAfficherNiveaux(niveau) {
        const id = store.getActiveProject()?.id || '';
        /* OBS : niveau 1, les responsables seuls ; au-delà, leurs tâches. */
        const replies = (this._wbsMode || 'wbs') === 'obs'
            ? new Set(niveau <= 1 ? this._obsPresentation().groupes.map(g => `obs:${g.cle}`) : [])
            : this._wbsRepliesAuNiveau(this._wbsPresentation().racines, niveau);
        this._wbsReplies.set(id, replies);
        this._renderWbsView();
    }

    _wbsReplier(taskId, replier) {
        const replies = this._wbsRepliesDuProjet();
        if (replier) replies.add(taskId); else replies.delete(taskId);
        this._wbsSelection = taskId;
        this._wbsAvaitFocus = true;
        this._renderWbsView();
    }

    /** Un treeitem est visible si aucun de ses groupes ancêtres n'est replié. */
    _wbsVisible(li) {
        return !li.closest('[role="group"][hidden]');
    }

    /** Re-rendu sur changement du store, seulement si la vue est visible,
     *  regroupé en une passe par image. */
    _planifierRenduWbs() {
        if (this._wbsRenduPrevu) return;
        this._wbsRenduPrevu = true;
        requestAnimationFrame(() => {
            this._wbsRenduPrevu = false;
            if (document.getElementById('wbsView')?.style.display !== 'none') this._renderWbsView();
        });
    }

    _renderBoardView() {
        const container = $('#boardView');
        if (!container) return;

        const tasks = this._getFilteredTasks(false);
        container.innerHTML = '';
        container.className = 'table-view';
        /* Codes de l'arbre complet : la recherche filtre les lignes, elle ne
           renumérote pas. */
        const codesWbs = store.getWbs().codes;

        // Sort tasks
        const sorted = [...tasks].sort((a, b) => {
            const dir = this._tableSortDir === 'asc' ? 1 : -1;
            const key = this._tableSortKey;
            let va, vb;

            switch (key) {
                case 'name': va = a.name.toLowerCase(); vb = b.name.toLowerCase(); break;
                /* Tri naturel : 1.2 avant 1.10, ce que ne fait ni < ni la
                   collation. */
                case 'wbs': return comparerCodesWbs(codesWbs.get(a.id), codesWbs.get(b.id)) * dir;
                case 'phase': {
                    const pa = a.parentId ? (store.getTask(a.parentId)?.name || '') : '';
                    const pb = b.parentId ? (store.getTask(b.parentId)?.name || '') : '';
                    va = pa.toLowerCase(); vb = pb.toLowerCase(); break;
                }
                case 'startDate': va = a.startDate; vb = b.startDate; break;
                case 'endDate': va = a.endDate; vb = b.endDate; break;
                /* Dates reelles : une tache SANS date reelle vient apres les
                   autres, dans les deux sens — non commencee, elle n'est ni
                   la plus tot ni la plus tard. */
                case 'actualStart':
                case 'actualFinish': {
                    const da = datesReellesDe(a)[key === 'actualStart' ? 'debut' : 'fin'];
                    const db = datesReellesDe(b)[key === 'actualStart' ? 'debut' : 'fin'];
                    if (!da || !db) return (da ? -1 : 0) + (db ? 1 : 0);
                    return (da < db ? -1 : da > db ? 1 : 0) * dir;
                }
                /* Responsable (OBS) : le nom range, en ordre alphabetique
                   francais par la collation commune ci-dessous. Une tache
                   SANS responsable vient apres les autres, dans les deux
                   sens, comme une tache sans date reelle. */
                case 'responsable': {
                    const ra = responsableDe(a);
                    const rb = responsableDe(b);
                    if (!ra || !rb) return (ra ? -1 : 0) + (rb ? 1 : 0);
                    va = ra.toLowerCase(); vb = rb.toLowerCase(); break;
                }
                case 'status': va = a.status; vb = b.status; break;
                case 'priority': {
                    const po = { high: 0, medium: 1, low: 2 };
                    va = po[a.priority] ?? 1; vb = po[b.priority] ?? 1; break;
                }
                case 'progress': va = a.progress; vb = b.progress; break;
                case 'type': {
                    const typeOrder = t => t.isPhase ? 0 : t.isMilestone ? 1 : t.isPermit ? 2 : 3;
                    va = typeOrder(a); vb = typeOrder(b); break;
                }
                case 'assignees': {
                    const na = (a.assignees || []).map(id => store.getResource(id)?.name || '').join(',');
                    const nb = (b.assignees || []).map(id => store.getResource(id)?.name || '').join(',');
                    va = na.toLowerCase(); vb = nb.toLowerCase(); break;
                }
                default: va = a.name.toLowerCase(); vb = b.name.toLowerCase();
            }
            /* COLLATION FRANÇAISE pour les clés textuelles. L'opérateur <
               compare unité de code par unité de code : les lettres
               accentuées étant au-dessus de « z » dans Unicode, « étude »
               passait après « zonage », et « aménagement » après
               « amiante ». Dans une application française, « tri
               alphabétique » désigne l'ordre français, où é se range avec e.

               Les clés numériques — priorité, avancement, type — gardent la
               comparaison arithmétique : localeCompare() les convertirait en
               chaînes et classerait 10 avant 9.

               Les dates sont des chaînes ISO ; leur ordre lexicographique
               coïncide avec l'ordre chronologique, et la collation le
               préserve. */
            if (typeof va === 'string' && typeof vb === 'string') {
                return va.localeCompare(vb, 'fr') * dir;
            }
            if (va < vb) return -1 * dir;
            if (va > vb) return 1 * dir;
            return 0;
        });

        if (sorted.length === 0) {
            container.innerHTML = `<div class="table-empty">${t('board.empty')}</div>`;
            return;
        }

        const table = document.createElement('table');
        table.className = 'task-table';

        // Header
        const thead = document.createElement('thead');
        const headerRow = document.createElement('tr');

        // Checkbox column
        const thCb = document.createElement('th');
        thCb.className = 'table-cb-col';
        const selectAllCb = document.createElement('input');
        selectAllCb.type = 'checkbox';
        selectAllCb.id = 'tableSelectAll';
        const _isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform) || (navigator.userAgentData && navigator.userAgentData.platform === 'macOS');
        selectAllCb.title = t('board.selectAll');
        selectAllCb.addEventListener('change', (e) => {
            e.stopPropagation();
            if (selectAllCb.checked) this._selectAllTasks();
            else this._clearSelection();
        });
        thCb.appendChild(selectAllCb);
        headerRow.appendChild(thCb);

        /* Rend un en-tete de colonne triable : etat visuel, etat ANNONCE, et
           activation a la souris COMME au clavier.
           Cette fabrique existe parce que les deux blocs qui suivaient
           etaient des copies l'une de l'autre — d'ou un meme oubli present
           en deux exemplaires. Une seule definition, desormais, et la
           prochaine colonne en heritera. */
        const rendreTriable = (th, cle) => {
            th.classList.add('sortable');
            const actif = this._tableSortKey === cle;
            const croissant = this._tableSortDir === 'asc';
            if (actif) th.classList.add(croissant ? 'sort-asc' : 'sort-desc');

            /* L'etat du tri n'etait porte que par la classe CSS, donc par la
               seule apparence. aria-sort est l'attribut normalise par
               WAI-ARIA ; 'none' sur les colonnes triables non triees dit
               qu'elles peuvent l'etre. */
            th.setAttribute('aria-sort', actif ? (croissant ? 'ascending' : 'descending') : 'none');

            /* Un <th> n'est pas focalisable par nature : sans tabindex, la
               colonne n'etait ni atteignable par Tab ni activable par
               Entree. Meme famille que #53 sur le choix d'une baseline. */
            th.tabIndex = 0;
            /* Repere stable a travers la reconstruction du tableau : le
               noeud, lui, ne survit pas. Sert a retrouver le nouvel en-tete
               pour lui rendre le focus, juste en dessous. */
            th.dataset.sortKey = cle;

            const trier = () => {
                if (this._tableSortKey === cle) {
                    this._tableSortDir = this._tableSortDir === 'asc' ? 'desc' : 'asc';
                } else {
                    this._tableSortKey = cle;
                    this._tableSortDir = 'asc';
                }
                this._renderBoardView();

                /* RENDRE LE FOCUS. _renderBoardView() reconstruit tout le
                   tableau : le <th> qui portait le focus est detruit et
                   celui-ci retombe sur le <body>. Sans cela, qui navigue au
                   clavier devrait reparcourir toutes les tabulations apres
                   chaque tri — et ne pourrait pas inverser l'ordre d'une
                   colonne, qui demande une seconde activation du MEME
                   en-tete.
                   base.css distingue :focus-visible de :focus, si bien que
                   ce focus rendu n'affiche un lisere que pour qui vient du
                   clavier ; a la souris, il reste invisible. */
                const nouveau = $(`#boardView th.sortable[data-sort-key="${cle}"]`);
                if (nouveau) nouveau.focus();
            };
            th.addEventListener('click', trier);
            th.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                /* Sur Espace, sans quoi la page defilerait en meme temps. */
                e.preventDefault();
                trier();
            });
        };

        // Type column header (sortable)
        const thType = document.createElement('th');
        thType.className = 'table-type-col';
        thType.textContent = t('board.type');
        rendreTriable(thType, 'type');
        headerRow.appendChild(thType);

        // Columns: BL columns appear whenever a baseline is active (regardless of showBaseline toggle)
        const activeBaseline = store.getActiveBaseline();

        const columns = [
            { key: 'wbs', label: t('board.wbs') },
            { key: 'name', label: t('board.taskName') },
            { key: 'phase', label: t('board.phase') },
            { key: 'startDate', label: t('board.start') },
            { key: 'endDate', label: t('board.end') },
            { key: 'actualStart', label: t('board.actualStart') },
            { key: 'actualFinish', label: t('board.actualFinish') },
            ...(activeBaseline ? [
                { key: '_blStart', label: t('board.blStart'), baseline: true, tooltip: t('baseline.startTooltip', { name: activeBaseline.name }) },
                { key: '_blEnd',   label: t('board.blEnd'),   baseline: true, tooltip: t('baseline.endTooltip', { name: activeBaseline.name }) },
                { key: '_blStartVariance', label: t('board.blStartVariance'), baseline: true, tooltip: t('baseline.startVarianceTooltip', { name: activeBaseline.name }) },
                { key: '_blVariance', label: t('board.blVariance'), baseline: true, tooltip: t('baseline.varianceTooltip', { name: activeBaseline.name }) },
            ] : []),
            { key: 'responsable', label: t('board.responsable') },
            { key: 'assignees', label: t('board.assignees') },
            { key: 'status', label: t('board.status') },
            { key: 'priority', label: t('board.priority') },
            { key: 'progress', label: t('board.progress') },
        ];

        columns.forEach(col => {
            const th = document.createElement('th');
            th.textContent = col.label;
            if (col.baseline) {
                th.className = 'table-bl-col table-bl-col--header';
                if (col.tooltip) th.title = col.tooltip;
            } else {
                rendreTriable(th, col.key);
            }
            headerRow.appendChild(th);
        });
        thead.appendChild(headerRow);
        table.appendChild(thead);

        // Body
        const statusLabels = { todo: t('task.status.todo'), in_progress: t('task.status.inProgress'), done: t('task.status.done') };
        const priorityLabels = { high: t('task.priority.high'), medium: t('task.priority.medium'), low: t('task.priority.low') };
        const criticalIds = this._showCriticalPath ? store.getCriticalPath() : [];
        const tbody = document.createElement('tbody');

        sorted.forEach(task => {
            const row = document.createElement('tr');
            row.dataset.taskId = task.id;
            if (this._selectedTaskIds.has(task.id)) row.classList.add('selected');
            const isCritical = criticalIds.includes(task.id);
            if (isCritical) row.classList.add('critical-path');
            /* Memes regles que sur le Gantt : clic simple = selection,
               double-clic = ouverture de la fiche. Les deux vues doivent
               repondre pareil, sans quoi le meme geste aurait deux effets
               selon l'onglet ouvert. */
            row.addEventListener('click', (e) => {
                if (e.target.type === 'checkbox') return;
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    this._toggleTaskSelection(task.id, true);
                    return;
                }
                this._selectTaskExclusively(task.id);
            });
            row.addEventListener('dblclick', (e) => {
                if (e.target.type === 'checkbox') return;
                taskModal.openEdit(task.id);
            });

            // Checkbox
            const tdCb = document.createElement('td');
            tdCb.className = 'table-cb-col';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.className = 'table-select-cb';
            cb.dataset.taskId = task.id;
            cb.checked = this._selectedTaskIds.has(task.id);
            cb.addEventListener('change', (e) => {
                e.stopPropagation();
                this._toggleTaskSelection(task.id, true);
            });
            tdCb.appendChild(cb);
            row.appendChild(tdCb);

            // Type icon
            const tdType = document.createElement('td');
            tdType.className = 'table-type-col';
            let typeIcon, typeTitle;
            if (task.isMilestone) {
                typeIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>';
                typeTitle = t('task.type.milestone');
            } else if (task.isPermit) {
                typeIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15l2 2 4-4"/></svg>';
                typeTitle = t('task.type.permit');
            } else {
                typeIcon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 12l2 2 4-4"/></svg>';
                typeTitle = t('task.type.task');
            }
            const typeSpan = document.createElement('span');
            typeSpan.className = 'table-type-icon';
            typeSpan.innerHTML = typeIcon;
            typeSpan.title = typeTitle;
            if (task.isMilestone) typeSpan.classList.add('type-milestone');
            else if (task.isPermit) typeSpan.classList.add('type-permit');
            else typeSpan.classList.add('type-task');
            tdType.appendChild(typeSpan);
            row.appendChild(tdType);

            // Code WBS
            const tdWbs = document.createElement('td');
            tdWbs.className = 'table-wbs-col';
            tdWbs.textContent = codesWbs.get(task.id) || '';
            row.appendChild(tdWbs);

            // Name
            const tdName = document.createElement('td');
            const nameWrap = document.createElement('div');
            nameWrap.className = 'table-task-name';
            const colorBar = document.createElement('span');
            colorBar.className = 'table-task-color';
            colorBar.style.background = task.color;
            nameWrap.appendChild(colorBar);
            const nameText = document.createElement('span');
            nameText.textContent = task.name;
            nameWrap.appendChild(nameText);
            tdName.appendChild(nameWrap);
            row.appendChild(tdName);

            // Phase
            const tdPhase = document.createElement('td');
            if (task.parentId) {
                const phase = store.getTask(task.parentId);
                if (phase) {
                    const phaseChip = document.createElement('span');
                    phaseChip.className = 'table-phase-chip';
                    phaseChip.style.borderLeft = `3px solid ${phase.color || 'var(--border-default)'}`;
                    phaseChip.textContent = phase.name;
                    tdPhase.appendChild(phaseChip);
                } else {
                    tdPhase.textContent = '—';
                    tdPhase.style.color = 'var(--text-muted)';
                }
            } else {
                tdPhase.textContent = '—';
                tdPhase.style.color = 'var(--text-muted)';
            }
            row.appendChild(tdPhase);

            // Start Date
            const tdStart = document.createElement('td');
            tdStart.textContent = formatDateDisplay(task.startDate);
            row.appendChild(tdStart);

            // End Date
            const tdEnd = document.createElement('td');
            tdEnd.textContent = formatDateDisplay(task.endDate);
            row.appendChild(tdEnd);

            /* Dates reelles, par la regle unique (datesReellesDe) : ce que
               le moteur ancre est ce qui s'affiche. « — » sans date. */
            const reel = datesReellesDe(task);
            for (const d of [reel.debut, reel.fin]) {
                const td = document.createElement('td');
                td.className = 'table-reel-col';
                td.textContent = d ? formatDateDisplay(d) : '—';
                if (!d) td.style.color = 'var(--text-muted)';
                row.appendChild(td);
            }

            // Baseline columns
            if (activeBaseline) {
                const blTask = activeBaseline.tasks.find(t => t.id === task.id);

                const tdBlStart = document.createElement('td');
                tdBlStart.className = 'table-bl-col';
                tdBlStart.textContent = blTask ? formatDateDisplay(blTask.startDate) : '—';
                row.appendChild(tdBlStart);

                const tdBlEnd = document.createElement('td');
                tdBlEnd.className = 'table-bl-col';
                tdBlEnd.textContent = blTask ? formatDateDisplay(blTask.endDate) : '—';
                row.appendChild(tdBlEnd);

                /* Ecarts de debut et de fin, en jours OUVRES (ecartJoursOuvres) :
                   +Nj retard, -Nj avance, ±0j a l'heure. */
                const calendrierEcarts = store.getCalendar();
                const celluleEcart = (actuelle, reference) => {
                    const td = document.createElement('td');
                    td.className = 'table-bl-col';
                    if (!blTask) { td.textContent = '—'; return td; }
                    const ecart = ecartJoursOuvres(reference, actuelle, calendrierEcarts);
                    const badge = document.createElement('span');
                    badge.className = ecart > 0 ? 'bl-variance-late' : ecart < 0 ? 'bl-variance-early' : 'bl-variance-ok';
                    badge.textContent = ecart > 0 ? `+${ecart}j` : ecart < 0 ? `${ecart}j` : '±0j';
                    td.appendChild(badge);
                    return td;
                };
                row.appendChild(celluleEcart(task.startDate, blTask?.startDate));
                row.appendChild(celluleEcart(task.endDate, blTask?.endDate));
            }

            /* Responsable (OBS), range comme en base (responsableDe) :
               « — » sans nom. textContent : le nom saisi n'est jamais lu
               comme du HTML. */
            const tdResponsable = document.createElement('td');
            const responsable = responsableDe(task);
            tdResponsable.textContent = responsable || '—';
            if (!responsable) tdResponsable.style.color = 'var(--text-muted)';
            row.appendChild(tdResponsable);

            // Assignees
            const tdAssignees = document.createElement('td');
            const assignees = (task.assignees || []).map(id => store.getResource(id)).filter(Boolean);
            if (assignees.length) {
                const wrap = document.createElement('div');
                wrap.className = 'table-assignees';
                assignees.forEach(r => {
                    const chip = document.createElement('span');
                    chip.className = 'table-assignee-chip';
                    const dot = document.createElement('span');
                    dot.className = 'table-assignee-dot';
                    dot.style.background = r.color;
                    chip.appendChild(dot);
                    chip.appendChild(document.createTextNode(r.name.split(' ')[0]));
                    wrap.appendChild(chip);
                });
                tdAssignees.appendChild(wrap);
            } else {
                tdAssignees.textContent = '—';
                tdAssignees.style.color = 'var(--text-muted)';
            }
            row.appendChild(tdAssignees);

            // Status — milestones use "Franchi"/"Non franchi" based on progress, not status
            const tdStatus = document.createElement('td');
            const statusBadge = document.createElement('span');
            if (task.isMilestone) {
                const franchi = task.progress >= 100;
                statusBadge.className = franchi ? 'badge-status-done' : 'badge-status-todo';
                statusBadge.textContent = franchi ? t('gantt.milestone.reached') : t('gantt.milestone.pending');
            } else {
                statusBadge.className = `badge-status-${task.status}`;
                statusBadge.textContent = statusLabels[task.status] || task.status;
            }
            tdStatus.appendChild(statusBadge);
            if (isCritical) {
                const critBadge = document.createElement('span');
                critBadge.className = 'badge-critical';
                critBadge.textContent = t('task.badge.critical');
                tdStatus.appendChild(critBadge);
            }
            row.appendChild(tdStatus);

            // Priority
            const tdPriority = document.createElement('td');
            const priorityBadge = document.createElement('span');
            priorityBadge.className = `badge-priority-${task.priority}`;
            priorityBadge.textContent = priorityLabels[task.priority] || task.priority;
            tdPriority.appendChild(priorityBadge);
            row.appendChild(tdPriority);

            // Progress — milestones don't have meaningful progress (Franchi/Non franchi only)
            const tdProgress = document.createElement('td');
            if (task.isMilestone) {
                tdProgress.textContent = '—';
                tdProgress.style.color = 'var(--text-muted)';
            } else {
                const progressWrap = document.createElement('div');
                progressWrap.className = 'table-progress';
                const track = document.createElement('div');
                track.className = 'table-progress-track';
                const bar = document.createElement('div');
                bar.className = 'table-progress-bar';
                bar.style.width = task.progress + '%';
                bar.style.background = task.color;
                track.appendChild(bar);
                progressWrap.appendChild(track);
                const label = document.createElement('span');
                label.className = 'table-progress-label';
                label.textContent = task.progress + '%';
                progressWrap.appendChild(label);
                tdProgress.appendChild(progressWrap);
            }
            row.appendChild(tdProgress);

            tbody.appendChild(row);
        });

        table.appendChild(tbody);
        container.appendChild(table);
    }

    /* ---- Resource View (Vue Ressources) ---- */

    _showResourceModal(resource = null) {
        if (!store.canEdit()) return;  // Lecture seule
        const isEdit = !!resource;
        const RESOURCE_COLORS = [
            { name: 'Indigo',  value: '#6366F1' },
            { name: 'Violet',  value: '#8B5CF6' },
            { name: 'Rose',    value: '#EC4899' },
            { name: 'Bleu',    value: '#3B82F6' },
            { name: 'Cyan',    value: '#06B6D4' },
            { name: 'Vert',    value: '#10B981' },
            { name: 'Ambre',   value: '#F59E0B' },
            { name: 'Orange',  value: '#F97316' },
            { name: 'Rouge',   value: '#EF4444' },
            { name: 'Gris',    value: '#64748B' },
        ];
        const currentColor = isEdit ? resource.color : '#3B82F6';

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';

        const modal = document.createElement('div');
        modal.className = 'modal resource-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-label', isEdit ? t('resource.edit.title') : t('resource.create.title'));

        // ---- Header ----
        const header = document.createElement('div');
        header.className = 'modal-header';
        const title = document.createElement('h2');
        title.className = 'modal-title';
        title.textContent = isEdit ? t('resource.edit.title') : t('resource.create.title');
        const closeBtn = document.createElement('button');
        closeBtn.className = 'icon-btn';
        closeBtn.setAttribute('aria-label', t('task.btnCancel'));
        closeBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
        header.appendChild(title);
        header.appendChild(closeBtn);
        modal.appendChild(header);

        // ---- Body ----
        const body = document.createElement('div');
        body.className = 'modal-body';

        // Avatar preview + Name/Role row
        const topSection = document.createElement('div');
        topSection.className = 'res-modal-top';

        const avatarPreview = document.createElement('div');
        avatarPreview.className = 'res-modal-avatar-preview';
        avatarPreview.style.background = `linear-gradient(135deg, ${currentColor}, ${currentColor}dd)`;
        avatarPreview.textContent = isEdit ? (resource.avatar || '?') : '?';

        const topFields = document.createElement('div');
        topFields.className = 'res-modal-top-fields';

        // Name field
        const nameGroup = document.createElement('div');
        nameGroup.className = 'form-group';
        const nameLabel = document.createElement('label');
        nameLabel.className = 'form-label';
        nameLabel.textContent = t('resource.name.label');
        const nameInput = document.createElement('input');
        nameInput.className = 'input';
        nameInput.type = 'text';
        nameInput.id = 'resName';
        nameInput.placeholder = t('resource.name.placeholder');
        nameInput.value = isEdit ? resource.name : '';
        nameGroup.appendChild(nameLabel);
        nameGroup.appendChild(nameInput);
        topFields.appendChild(nameGroup);

        // Role field
        const roleGroup = document.createElement('div');
        roleGroup.className = 'form-group';
        const roleLabel = document.createElement('label');
        roleLabel.className = 'form-label';
        roleLabel.textContent = t('resource.role.label');
        const roleInput = document.createElement('input');
        roleInput.className = 'input';
        roleInput.type = 'text';
        roleInput.id = 'resRole';
        roleInput.placeholder = t('resource.role.placeholder');
        roleInput.value = isEdit ? (resource.role || '') : '';
        roleGroup.appendChild(roleLabel);
        roleGroup.appendChild(roleInput);
        topFields.appendChild(roleGroup);

        topSection.appendChild(avatarPreview);
        topSection.appendChild(topFields);
        body.appendChild(topSection);

        // Avatar initials + Hourly rate row
        const row2 = document.createElement('div');
        row2.className = 'form-row';

        const avatarGroup = document.createElement('div');
        avatarGroup.className = 'form-group';
        const avatarLabel = document.createElement('label');
        avatarLabel.className = 'form-label';
        avatarLabel.textContent = t('resource.initials.label');
        const avatarHint = document.createElement('span');
        avatarHint.className = 'form-hint';
        avatarHint.textContent = t('resource.initials.hint');
        const avatarInput = document.createElement('input');
        avatarInput.className = 'input';
        avatarInput.type = 'text';
        avatarInput.id = 'resAvatar';
        avatarInput.maxLength = 3;
        avatarInput.placeholder = t('resource.initials.placeholder');
        avatarInput.value = isEdit ? (resource.avatar || '') : '';
        avatarGroup.appendChild(avatarLabel);
        avatarGroup.appendChild(avatarInput);
        avatarGroup.appendChild(avatarHint);
        row2.appendChild(avatarGroup);

        const rateGroup = document.createElement('div');
        rateGroup.className = 'form-group';
        const rateLabel = document.createElement('label');
        rateLabel.className = 'form-label';
        rateLabel.textContent = t('resource.rate.label');

        // Rate type toggle
        let currentRateType = (isEdit && resource.rateType === 'daily') ? 'daily' : 'hourly';
        // Montants saisis pour chaque type, conserves independamment le temps
        // de l'edition : sans cela, basculer hourly -> daily -> hourly effacait
        // le montant deja saisi pour le type qu'on quitte.
        let hourlyValue = isEdit ? (resource.hourlyRate || '') : '';
        let dailyValue  = isEdit ? (resource.dailyRate  || '') : '';
        const rateToggle = document.createElement('div');
        rateToggle.className = 'res-rate-toggle';
        const btnHourly = document.createElement('button');
        btnHourly.type = 'button';
        btnHourly.className = 'res-rate-toggle-btn' + (currentRateType === 'hourly' ? ' active' : '');
        btnHourly.textContent = t('resource.rate.hourly');
        const btnDaily = document.createElement('button');
        btnDaily.type = 'button';
        btnDaily.className = 'res-rate-toggle-btn' + (currentRateType === 'daily' ? ' active' : '');
        btnDaily.textContent = t('resource.rate.daily');
        rateToggle.appendChild(btnHourly);
        rateToggle.appendChild(btnDaily);

        const rateWrap = document.createElement('div');
        rateWrap.className = 'res-rate-input-wrap';
        const rateInput = document.createElement('input');
        rateInput.className = 'input';
        rateInput.type = 'number';
        rateInput.id = 'resRate';
        rateInput.min = '0';
        rateInput.step = '0.01';
        rateInput.placeholder = '0.00';
        if (isEdit) {
            rateInput.value = currentRateType === 'daily'
                ? (resource.dailyRate || '')
                : (resource.hourlyRate || '');
        }
        const rateSuffix = document.createElement('span');
        rateSuffix.className = 'res-rate-suffix';
        rateSuffix.textContent = currentRateType === 'daily' ? getCurrencyConfig().daily : getCurrencyConfig().hourly;

        const switchRateType = (type) => {
            // Memoriser la valeur du type qu'on quitte avant de basculer.
            if (currentRateType === 'daily') dailyValue = rateInput.value;
            else hourlyValue = rateInput.value;

            currentRateType = type;
            btnHourly.classList.toggle('active', type === 'hourly');
            btnDaily.classList.toggle('active', type === 'daily');
            rateSuffix.textContent = type === 'daily' ? getCurrencyConfig().daily : getCurrencyConfig().hourly;
            rateInput.value = type === 'daily' ? dailyValue : hourlyValue;
            rateInput.focus();
        };
        btnHourly.addEventListener('click', () => switchRateType('hourly'));
        btnDaily.addEventListener('click', () => switchRateType('daily'));

        rateWrap.appendChild(rateInput);
        rateWrap.appendChild(rateSuffix);
        rateGroup.appendChild(rateLabel);
        rateGroup.appendChild(rateToggle);
        rateGroup.appendChild(rateWrap);
        row2.appendChild(rateGroup);
        body.appendChild(row2);

        // Color picker
        const colorGroup = document.createElement('div');
        colorGroup.className = 'form-group';
        const colorLabel = document.createElement('label');
        colorLabel.className = 'form-label';
        colorLabel.textContent = t('task.color');
        colorGroup.appendChild(colorLabel);
        const colorPicker = document.createElement('div');
        colorPicker.className = 'color-picker';
        let selectedColor = currentColor;
        RESOURCE_COLORS.forEach(c => {
            const swatch = document.createElement('button');
            swatch.className = 'color-swatch' + (c.value === currentColor ? ' active' : '');
            swatch.style.background = c.value;
            swatch.title = c.name;
            swatch.setAttribute('aria-label', c.name);
            swatch.dataset.color = c.value;
            swatch.addEventListener('click', (e) => {
                e.preventDefault();
                colorPicker.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
                swatch.classList.add('active');
                selectedColor = c.value;
                avatarPreview.style.background = `linear-gradient(135deg, ${c.value}, ${c.value}dd)`;
            });
            colorPicker.appendChild(swatch);
        });
        colorGroup.appendChild(colorPicker);
        body.appendChild(colorGroup);

        // Weekend option
        const weekendGroup = document.createElement('div');
        weekendGroup.className = 'form-group';
        const weekendRow = document.createElement('label');
        weekendRow.className = 'res-weekend-row';
        weekendRow.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;';

        const weekendCheckbox = document.createElement('input');
        weekendCheckbox.type = 'checkbox';
        weekendCheckbox.id = 'resWorksWeekends';
        weekendCheckbox.checked = isEdit ? !!resource.worksWeekends : false;
        weekendCheckbox.style.cssText = 'width:16px;height:16px;cursor:pointer;accent-color:var(--accent,#6366F1);flex-shrink:0;';

        const weekendLabelText = document.createElement('span');
        weekendLabelText.style.cssText = 'font-size:13px;color:var(--text-primary,#1e293b);';
        weekendLabelText.textContent = t('resource.worksWeekends.label');

        // Info icon with tooltip
        const infoIcon = document.createElement('span');
        infoIcon.style.cssText = 'display:inline-flex;align-items:center;cursor:help;color:var(--text-muted,#94a3b8);flex-shrink:0;';
        infoIcon.title = t('resource.worksWeekends.tooltip');
        infoIcon.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;

        weekendRow.appendChild(weekendCheckbox);
        weekendRow.appendChild(weekendLabelText);
        weekendRow.appendChild(infoIcon);
        weekendGroup.appendChild(weekendRow);

        // Hint shown below
        const weekendHint = document.createElement('p');
        weekendHint.className = 'form-hint';
        weekendHint.style.cssText = 'margin-top:4px;margin-left:24px;';
        weekendHint.textContent = t('resource.worksWeekends.hint');
        weekendGroup.appendChild(weekendHint);

        body.appendChild(weekendGroup);

        modal.appendChild(body);

        // ---- Footer ----
        const footer = document.createElement('div');
        footer.className = 'modal-footer';
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn btn-ghost';
        cancelBtn.textContent = t('task.btnCancel');
        const saveBtn = document.createElement('button');
        saveBtn.className = 'btn btn-primary';
        saveBtn.textContent = isEdit ? t('task.btnSave') : t('resource.create.btn');
        footer.appendChild(cancelBtn);
        footer.appendChild(saveBtn);
        modal.appendChild(footer);

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        // ---- Events ----
        const close = () => { overlay.remove(); };
        closeBtn.addEventListener('click', close);
        cancelBtn.addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

        nameInput.focus();

        // Live avatar preview
        const updateAvatarPreview = () => {
            const av = avatarInput.value.trim().toUpperCase();
            const nm = nameInput.value.trim();
            if (av) {
                avatarPreview.textContent = av;
            } else if (nm) {
                avatarPreview.textContent = nm.split(/\s+/).map(w => w[0]).join('').substring(0, 2).toUpperCase();
            } else {
                avatarPreview.textContent = '?';
            }
        };
        nameInput.addEventListener('input', updateAvatarPreview);
        avatarInput.addEventListener('input', updateAvatarPreview);

        // Save
        saveBtn.addEventListener('click', () => {
            const name = nameInput.value.trim();
            if (!name) {
                this._showToast(t('toast.resourceNameRequired'), 'warning');
                nameInput.focus();
                return;
            }
            const role = roleInput.value.trim();
            let avatar = avatarInput.value.trim().toUpperCase();
            if (!avatar) {
                avatar = name.split(/\s+/).map(w => w[0]).join('').substring(0, 2).toUpperCase();
            }
            const rateValue = rateInput.value ? parseFloat(rateInput.value) : null;
            const rateType = currentRateType;
            const hourlyRate = rateType === 'hourly' ? rateValue : null;
            const dailyRate = rateType === 'daily' ? rateValue : null;
            const worksWeekends = weekendCheckbox.checked;

            if (isEdit) {
                store.updateResource(resource.id, { name, role, avatar, color: selectedColor, rateType, hourlyRate, dailyRate, worksWeekends });
                this._showToast(t('toast.resourceUpdated'), 'success');
            } else {
                store.addResource({ name, role, avatar, color: selectedColor, rateType, hourlyRate, dailyRate, worksWeekends });
                this._showToast(t('toast.resourceCreated'), 'success');
            }
            close();
            this._renderResourceView();
        });

        // Keyboard shortcuts
        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) saveBtn.click();
            if (e.key === 'Escape') close();
        });
    }

    _deleteResource(resource) {
        if (!confirm(t('confirm.deleteResource', { name: resource.name }))) return;
        store.deleteResource(resource.id);
        this._showToast(t('toast.resourceDeleted'), 'success');
        this._renderResourceView();
    }

    _calculateResourceWorkload(resource, assignedTasks, rangeStart, rangeEnd) {
        if (assignedTasks.length === 0) return { percent: 0, concurrent: 0 };

        const project = store.getActiveProject();
        if (!project) return { percent: 0, concurrent: 0 };

        const projectStart = rangeStart ? parseISO(rangeStart) : parseISO(project.startDate);
        const projectEnd   = rangeEnd   ? parseISO(rangeEnd)   : parseISO(project.endDate);

        let totalWorkDays = 0;
        let allocatedDays = 0;
        let maxConcurrent = 0;

        /* Le calendrier ouvré du projet, et non un lundi-vendredi codé en
           dur. isWorkingDay() honore les jours travaillés configurés ET les
           jours fériés — c'est déjà ce dont se servent les durées, le
           recalage et les dépendances ; ce calcul était le seul du moteur à
           s'en passer.

           Une équipe travaillant le samedi perdait cette journée DEUX fois :
           au numérateur, la journée allouée n'était pas comptée ; au
           dénominateur, elle n'était pas reconnue comme ouvrée. Une
           ressource occupée à plein temps un samedi affichait 0 %. Les
           fériés, eux, gonflaient le dénominateur et diluaient la charge.

           Lu une seule fois : _getCalendar() mémoïse, mais la boucle peut
           parcourir plusieurs centaines de jours. */
        const calendrier = store.getCalendar();

        const current = new Date(projectStart);
        while (current <= projectEnd) {
            if (isWorkingDay(current, calendrier)) {
                totalWorkDays++;
                const active = assignedTasks.filter(t => {
                    const ts = parseISO(t.startDate);
                    const te = parseISO(t.endDate);
                    return current >= ts && current <= te;
                }).length;
                allocatedDays += active;
                if (active > maxConcurrent) maxConcurrent = active;
            }
            current.setDate(current.getDate() + 1);
        }

        const percent = totalWorkDays > 0 ? Math.round((allocatedDays / totalWorkDays) * 100) : 0;
        return { percent, concurrent: maxConcurrent, totalWorkDays, allocatedDays };
    }

    _calculateGlobalWorkload(resource) {
        // All tasks across all projects assigned to this resource
        const allTasks = store.getAllTasks();
        const assignedAll = allTasks.filter(t =>
            (t.assignees || []).includes(resource.id) || t.assignee === resource.id
        );
        if (assignedAll.length === 0) return { percent: 0, concurrent: 0, projectCount: 0 };

        // Derive date range spanning all assigned tasks
        const dates = assignedAll.flatMap(t => [parseISO(t.startDate), parseISO(t.endDate)]);
        const rangeStart = new Date(Math.min(...dates));
        const rangeEnd   = new Date(Math.max(...dates));

        const projectIds = [...new Set(assignedAll.map(t => t.projectId).filter(Boolean))];
        const workload = this._calculateResourceWorkload(resource, assignedAll, rangeStart, rangeEnd);
        return { ...workload, projectCount: projectIds.length, projectIds };
    }

    _renderResourceView() {
        const container = $('#resourceView');
        if (!container) return;

        if (!this._resourceScope) this._resourceScope = 'project';

        const activeProject = store.getActiveProject();
        const allResources = store.getResources();
        const projectTasks = this._getFilteredTasks(false);
        const allProjects = store.getProjects();

        // Resources in scope
        const projectResourceIds = new Set(activeProject ? (activeProject.resourceIds || []) : []);
        const scopedResources = this._resourceScope === 'all'
            ? allResources
            : allResources.filter(r => projectResourceIds.has(r.id));

        container.innerHTML = '';
        container.className = 'resource-view';

        // ---- Header ----
        const header = document.createElement('div');
        header.className = 'resource-view-header';

        // Scope toggle (left side)
        const scopeToggle = document.createElement('div');
        scopeToggle.className = 'resource-scope-toggle';

        ['all', 'project'].forEach(scope => {
            const btn = document.createElement('button');
            btn.className = 'resource-scope-btn' + (this._resourceScope === scope ? ' active' : '');
            btn.textContent = t(`resource.scope.${scope}`);
            btn.addEventListener('click', () => {
                this._resourceScope = scope;
                this._renderResourceView();
            });
            scopeToggle.appendChild(btn);
        });
        header.appendChild(scopeToggle);

        // Add resource button (right side)
        const addBtn = document.createElement('button');
        addBtn.className = 'resource-add-btn';
        addBtn.innerHTML = `<span>+</span> ${t('resource.addBtn')}`;
        addBtn.addEventListener('click', () => this._showResourceModal());
        header.appendChild(addBtn);
        container.appendChild(header);

        // ---- Empty state ----
        if (scopedResources.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'resource-empty';
            empty.textContent = t(this._resourceScope === 'all' ? 'resource.emptyAll' : 'resource.emptyProject');
            container.appendChild(empty);
            return;
        }

        // ---- Grid ----
        const grid = document.createElement('div');
        grid.className = 'resource-view-grid';

        scopedResources.forEach(resource => {
            const inProject = projectResourceIds.has(resource.id);

            // Tasks on the current project
            const projectAssignedTasks = projectTasks.filter(t =>
                (t.assignees || []).includes(resource.id) || t.assignee === resource.id
            );
            // Global workload across all projects
            const globalWorkload = this._calculateGlobalWorkload(resource);
            // Workload on current project only
            const projectWorkload = this._calculateResourceWorkload(resource, projectAssignedTasks);

            const card = document.createElement('div');
            card.className = 'resource-card' + (inProject ? ' resource-card--in-project' : '');

            // ---- Card header ----
            const cardHeader = document.createElement('div');
            cardHeader.className = 'resource-card-header';

            const avatar = document.createElement('div');
            avatar.className = 'avatar resource-card-avatar';
            avatar.style.background = `linear-gradient(135deg, ${resource.color}, ${resource.color}dd)`;
            avatar.textContent = resource.avatar;
            cardHeader.appendChild(avatar);

            const info = document.createElement('div');
            info.className = 'resource-card-info';

            const nameEl = document.createElement('div');
            nameEl.className = 'resource-card-name';
            nameEl.textContent = resource.name;
            info.appendChild(nameEl);

            const roleEl = document.createElement('div');
            roleEl.className = 'resource-card-role';
            roleEl.textContent = resource.role || '';
            info.appendChild(roleEl);

            if (resource.dailyRate || resource.hourlyRate) {
                const rateEl = document.createElement('div');
                rateEl.className = 'resource-card-rate';
                if (resource.rateType === 'daily' && resource.dailyRate) {
                    rateEl.textContent = formatRate(resource.dailyRate, 'daily') + ' (TJM)';
                } else if (resource.hourlyRate) {
                    rateEl.textContent = formatRate(resource.hourlyRate, 'hourly');
                }
                info.appendChild(rateEl);
            }
            cardHeader.appendChild(info);

            // Multi-project badge
            if (globalWorkload.projectCount > 0) {
                const projBadge = document.createElement('div');
                projBadge.className = 'resource-project-badge';
                const n = globalWorkload.projectCount;
                projBadge.textContent = t('resource.projects', { n, s: n > 1 ? 's' : '' });
                projBadge.title = globalWorkload.projectIds
                    .map(id => allProjects.find(p => p.id === id)?.name || id)
                    .join(', ');
                cardHeader.appendChild(projBadge);
            }

            // Edit / Delete actions
            const actions = document.createElement('div');
            actions.className = 'resource-card-actions';

            const editBtn = document.createElement('button');
            editBtn.className = 'resource-action-btn';
            editBtn.title = t('resource.edit.btn');
            editBtn.innerHTML = '&#9998;';
            editBtn.addEventListener('click', (e) => { e.stopPropagation(); this._showResourceModal(resource); });
            actions.appendChild(editBtn);

            const delBtn = document.createElement('button');
            delBtn.className = 'resource-action-btn resource-action-delete';
            delBtn.title = t('resource.delete.btn');
            delBtn.innerHTML = '&times;';
            delBtn.addEventListener('click', (e) => { e.stopPropagation(); this._deleteResource(resource); });
            actions.appendChild(delBtn);

            cardHeader.appendChild(actions);
            card.appendChild(cardHeader);

            // ---- Assign / unassign button ----
            if (activeProject) {
                const assignRow = document.createElement('div');
                assignRow.className = 'resource-assign-row';

                if (inProject) {
                    const unassignBtn = document.createElement('button');
                    unassignBtn.className = 'resource-assign-btn resource-assign-btn--in';
                    unassignBtn.title = t('resource.unassignTooltip');
                    unassignBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg> ${t('resource.projectBadge')}`;
                    unassignBtn.addEventListener('click', async () => {
                        unassignBtn.disabled = true;
                        try {
                            await store.removeResourceFromProject(activeProject.id, resource.id);
                            this._showToast(t('toast.resourceUnassigned'), 'success');
                        } catch (e) {
                            this._showToast(t('toast.error', { message: e.message }), 'error');
                        }
                        this._renderResourceView();
                    });
                    assignRow.appendChild(unassignBtn);
                } else {
                    const assignBtn = document.createElement('button');
                    assignBtn.className = 'resource-assign-btn resource-assign-btn--out';
                    assignBtn.title = t('resource.assignTooltip');
                    assignBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> ${t('resource.assign')}`;
                    assignBtn.addEventListener('click', async () => {
                        assignBtn.disabled = true;
                        try {
                            await store.addResourceToProject(activeProject.id, resource.id);
                            this._showToast(t('toast.resourceAssigned'), 'success');
                        } catch (e) {
                            this._showToast(t('toast.error', { message: e.message }), 'error');
                        }
                        this._renderResourceView();
                    });
                    assignRow.appendChild(assignBtn);
                }
                card.appendChild(assignRow);
            }

            // ---- Global workload bar ----
            card.appendChild(this._buildWorkloadBar(
                t('resource.globalWorkload'),
                globalWorkload.percent,
                globalWorkload.concurrent
            ));

            // ---- Project workload bar (only if resource is in project) ----
            if (inProject && projectAssignedTasks.length > 0) {
                card.appendChild(this._buildWorkloadBar(
                    t('resource.projectWorkload'),
                    projectWorkload.percent,
                    projectWorkload.concurrent
                ));
            }

            // ---- Task list (current project tasks only) ----
            if (projectAssignedTasks.length > 0) {
                const taskList = document.createElement('div');
                taskList.className = 'resource-task-list';

                projectAssignedTasks.forEach(task => {
                    const item = document.createElement('div');
                    item.className = 'resource-task-item';
                    item.dataset.taskId = task.id;

                    const colorDot = document.createElement('span');
                    colorDot.className = 'resource-task-color';
                    colorDot.style.background = task.color;
                    item.appendChild(colorDot);

                    const taskName = document.createElement('span');
                    taskName.className = 'resource-task-name';
                    taskName.textContent = task.name;
                    item.appendChild(taskName);

                    const dates = document.createElement('span');
                    dates.className = 'resource-task-dates';
                    const daysLeft = daysBetween(new Date(), task.endDate);
                    if (task.status === 'done') {
                        dates.textContent = t('resource.tasks.done');
                    } else if (daysLeft < 0) {
                        dates.textContent = t('resource.tasks.late');
                        dates.style.color = '#EF4444';
                    } else {
                        dates.textContent = daysLeft + 'j';
                    }
                    item.appendChild(dates);

                    const badge = document.createElement('span');
                    badge.className = `badge-status-${task.status}`;
                    badge.textContent = task.progress + '%';
                    item.appendChild(badge);

                    item.addEventListener('click', () => taskModal.openEdit(task.id));
                    taskList.appendChild(item);
                });

                card.appendChild(taskList);
            }

            grid.appendChild(card);
        });

        container.appendChild(grid);
    }

    _buildWorkloadBar(label, percent, concurrent) {
        const section = document.createElement('div');
        section.className = 'resource-workload';

        const wHeader = document.createElement('div');
        wHeader.className = 'resource-workload-header';
        const wLabel = document.createElement('span');
        wLabel.textContent = label;
        wHeader.appendChild(wLabel);
        const wValue = document.createElement('span');
        wValue.textContent = percent + '%';
        if (percent > 100) wValue.className = 'overload';
        wHeader.appendChild(wValue);
        section.appendChild(wHeader);

        const track = document.createElement('div');
        track.className = 'resource-workload-track';
        const fill = document.createElement('div');
        fill.className = 'resource-workload-fill';
        if (percent > 100) fill.classList.add('overload');
        else if (percent > 80) fill.classList.add('warning');
        fill.style.width = Math.min(percent, 100) + '%';
        track.appendChild(fill);
        section.appendChild(track);

        if (percent > 100) {
            const warning = document.createElement('div');
            warning.className = 'resource-overload-warning';
            warning.textContent = t('resource.workload.overload', { count: concurrent });
            section.appendChild(warning);
        }

        return section;
    }

    /* ---- Toolbar ---- */

    _bindToolbar() {
        const addBtn = $('#addTaskBtn');
        if (addBtn) {
            addBtn.addEventListener('click', () => this._showAddTaskDialog());
        }

        const exportBtn = $('#exportBtn');
        if (exportBtn) {
            exportBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._showExportDropdown(exportBtn);
            });
        }

        const importBtn = $('#importBtn');
        if (importBtn) {
            importBtn.addEventListener('click', () => this._importProject());
        }

        // Share modal
        const shareBtn = $('#shareBtn');
        if (shareBtn) {
            shareBtn.addEventListener('click', () => {
                const project = store.getActiveProject();
                if (project) collaborationUI.open(project.id);
            });
        }

        // Google Drive modal triggered from settings panel via custom event
        document.addEventListener('open-cloud-backup', () => this._showCloudBackupModal());

        // OneDrive modal triggered from settings panel via custom event
        document.addEventListener('open-onedrive-backup', () => this._showOneDriveBackupModal());

        const criticalPathBtn = $('#criticalPathBtn');
        if (criticalPathBtn) {
            criticalPathBtn.addEventListener('click', () => this._toggleCriticalPath());
        }

        /* Rapport DCMA : une analyse en LECTURE SEULE. Il n'a donc pas sa
           place dans editOnlyIds, contrairement au chemin critique qui y
           figure sans raison — un lecteur doit pouvoir le consulter. */
        const conflitsBtn = $('#conflitsBtn');
        if (conflitsBtn) conflitsBtn.addEventListener('click', () => this._showConflits());

        const dcmaBtn = $('#dcmaBtn');
        if (dcmaBtn) {
            dcmaBtn.addEventListener('click', () => this._showDcmaReport());
        }

        const undoBtn = $('#undoBtn');
        if (undoBtn) {
            /* async + await : store.undo() est asynchrone depuis qu'il
               synchronise. Sans le await, la condition porterait sur une
               promesse — toujours vraie — et « Action annulée » s'afficherait
               même avec un historique vide. Même piège qu'en #36 et #40. */
            undoBtn.addEventListener('click', async () => {
                if (await store.undo()) {
                    ganttRenderer.render();
                    this._renderStats();
                    this._renderProjectName();
                    this._showToast(t('toast.actionUndone'), 'info');
                }
            });
        }

        const redoBtn = $('#redoBtn');
        if (redoBtn) {
            redoBtn.addEventListener('click', async () => {
                if (await store.redo()) {
                    ganttRenderer.render();
                    this._renderStats();
                    this._renderProjectName();
                    this._showToast(t('toast.actionRedone'), 'info');
                }
            });
        }

        // Settings panel events dispatched from Aide tab
        document.addEventListener('show-keyboard-help', () => this._showKeyboardHelp());
        document.addEventListener('launch-onboarding', () => onboarding.start());
        document.addEventListener('settings-saved', () => this._showToast(t('toast.settingsSaved'), 'success'));
        /* Le calendrier ouvre decide des colonnes grisees : sans ce
           rafraichissement, activer le samedi ne se verrait qu'au prochain
           rechargement — le reglage aurait l'air sans effet. */
        document.addEventListener('calendar-changed', () => this._refreshCurrentView());
        document.addEventListener('gantt:addTask', () => this._showAddTaskDialog());

        // Baseline
        this._bindBaseline();
        this._bindDateEtat();
    }

    /* ---- Role-based UI gating ---- */

    _applyRoleGating() {
        const project = store.getActiveProject();
        const role = project?._role || 'owner';
        const canEdit = role === 'owner' || role === 'editor';

        // Elements to disable for viewers
        const editOnlyIds = [
            'addTaskBtn', 'importBtn', 'undoBtn', 'redoBtn',
            'baselineBtn', 'criticalPathBtn', 'addResourceBtn',
        ];
        editOnlyIds.forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.disabled = !canEdit;
                el.style.opacity = canEdit ? '' : '0.45';
                el.style.pointerEvents = canEdit ? '' : 'none';
                el.title = canEdit ? (el.title || '') : 'Accès lecture seule';
            }
        });

        // Curseur "interdit" sur les barres Gantt pour les viewers
        const style = document.getElementById('_readonlyStyle') || (() => {
            const s = document.createElement('style');
            s.id = '_readonlyStyle';
            document.head.appendChild(s);
            return s;
        })();
        style.textContent = canEdit ? '' : `
            .gantt-bar, .gantt-bar-handle, .gantt-milestone, .gantt-permit { cursor: not-allowed !important; }
            .gantt-bar:hover { opacity: 0.85; }
        `;

        // Show viewer badge if read-only
        let badge = document.getElementById('viewerBadge');
        if (!canEdit) {
            if (!badge) {
                badge = document.createElement('span');
                badge.id = 'viewerBadge';
                badge.title = 'Lecture seule';
                badge.style.cssText = 'display:inline-flex;align-items:center;gap:0.3rem;padding:0.2rem 0.6rem;background:#F3F4F6;color:#6B7280;border-radius:4px;font-size:0.75rem;font-weight:600;';
                badge.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg> Lecture seule';
                const toolbar = document.querySelector('.toolbar-actions');
                if (toolbar) toolbar.prepend(badge);
            }
        } else if (badge) {
            badge.remove();
        }
    }

    /* ---- Date d'etat (barre d'outils) ----
       Le champ projects.status_date, celui du rapport DCMA : les deux
       ecrivent par store.setProjectDates(), qui ordonne les ecritures
       (#87) et emet 'project:dates' une fois la base a jour. Vide, la
       date d'etat est la date du jour. */

    _bindDateEtat() {
        const btn = document.getElementById('dateEtatBtn');
        const pop = document.getElementById('dateEtatPopover');
        if (!btn || !pop) return;
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (pop.style.display !== 'none') this._fermerDateEtat(); else this._ouvrirDateEtat();
        });
        document.addEventListener('click', (e) => {
            if (!document.getElementById('dateEtatWrap')?.contains(e.target)) this._fermerDateEtat(false);
        });
        pop.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this._fermerDateEtat(); }
        });
        /* Fermer le panneau quand l'evenement porte sur un AUTRE projet que
           celui affiche A SON OUVERTURE (_ouvrirDateEtat pose la reference).
           setActiveProject() pose l'id tout de suite et n'emet
           'project:change' qu'apres le chargement depuis Supabase : comparer
           au precedent evenement (#175) refermait un panneau ouvert dans
           l'intervalle, sur le nouveau projet (runs 44603256000,
           44649900013). */
        this._dateEtatProjetId = null;
        store.on('project:change', () => {
            const id = store.getActiveProject()?.id ?? null;
            if (id !== this._dateEtatProjetId) this._fermerDateEtat(false);
            this._majBoutonDateEtat();
        });
        store.on('project:dates', () => this._majBoutonDateEtat());
        this._majBoutonDateEtat();
    }

    _majBoutonDateEtat() {
        const btn = document.getElementById('dateEtatBtn');
        if (!btn) return;
        const iso = store.getActiveProject()?.statusDate || null;
        const texte = iso
            ? t('toolbar.dateEtat.valeur', { date: formatDateDisplay(iso) })
            : t('toolbar.dateEtat.aujourdhui', { date: formatDateDisplay(formatDateISO(new Date())) });
        btn.setAttribute('aria-label', texte);
        btn.setAttribute('title', texte);
        btn.classList.toggle('date-etat-reglee', !!iso);
        const libelle = btn.querySelector('.date-etat-libelle');
        if (libelle) libelle.textContent = iso ? formatDateDisplay(iso) : t('toolbar.dateEtat');
    }

    /** Place un panneau flottant (position fixe) près de son bouton. Sur
     *  ordinateur, ses boutons sont dans la barre latérale ou son rail : le
     *  panneau s'ouvre À DROITE de la barre, haut aligné sur le bouton et
     *  borné à la fenêtre. Placé sous le bouton et aligné sur son bord droit,
     *  comme avant, il sortait de l'écran par la gauche. Ailleurs (téléphone),
     *  sous le bouton, comme avant. À appeler une fois le panneau rempli et
     *  affiché : sa hauteur en dépend. */
    _placerPanneau(bouton, panneau, ecart = 4) {
        const r = bouton.getBoundingClientRect();
        const barre = window.innerWidth > 768 ? bouton.closest('.toolbar') : null;
        if (barre) {
            const bord = Math.max(r.right, barre.getBoundingClientRect().right);
            panneau.style.right = 'auto';
            panneau.style.left = (bord + 8) + 'px';
            const haut = Math.max(8, Math.min(r.top, window.innerHeight - panneau.offsetHeight - 8));
            panneau.style.top = haut + 'px';
        } else {
            panneau.style.left = 'auto';
            panneau.style.top = (r.bottom + ecart) + 'px';
            panneau.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
        }
    }

    _ouvrirDateEtat() {
        const btn = document.getElementById('dateEtatBtn');
        const pop = document.getElementById('dateEtatPopover');
        const projet = store.getActiveProject();
        if (!btn || !pop || !projet) return;
        this._dateEtatProjetId = projet.id;
        const desactive = store.canEdit() ? '' : ' disabled';
        pop.innerHTML = `
            <div class="bl-pop-header"><span class="bl-pop-title" id="dateEtatTitre">${escapeHtml(t('toolbar.dateEtat'))}</span></div>
            <div class="date-etat-corps">
                <label class="sr-only" for="dateEtatChamp">${escapeHtml(t('toolbar.dateEtat'))}</label>
                <input type="date" class="input" id="dateEtatChamp" value="${escapeHtml(projet.statusDate || '')}"${desactive}>
                <button type="button" class="btn btn-secondary" id="dateEtatAujourdhui"${desactive}>${escapeHtml(t('toolbar.dateEtat.effacer'))}</button>
                <p class="date-etat-aide">${escapeHtml(t('toolbar.dateEtat.aide'))}</p>
                <button type="button" class="btn btn-primary date-etat-maj" id="mettreAJourBtn" aria-haspopup="dialog"${desactive}>${escapeHtml(t('maj.ouvrir'))}</button>
                <label class="date-etat-option"><input type="checkbox" id="lignesAvancementCase"${store.getSettings().customization?.lignesAvancement === true ? ' checked' : ''}> ${escapeHtml(t('toolbar.dateEtat.lignes'))}</label>
            </div>`;
        /* Lignes d'avancement : reglage d'affichage du compte (lecture
           seule comprise : il ne modifie pas le projet). */
        const caseLignes = pop.querySelector('#lignesAvancementCase');
        caseLignes.addEventListener('change', async () => {
            const customization = { ...(store.getSettings().customization || {}), lignesAvancement: caseLignes.checked };
            const ecriture = store.updateSettings({ customization });
            ganttRenderer.refreshDependencies();
            await ecriture;
        });
        pop.querySelector('#mettreAJourBtn').addEventListener('click', (e) => {
            e.stopPropagation();
            this._fermerDateEtat(false);
            this._ouvrirMettreAJour();
        });
        const champ = pop.querySelector('#dateEtatChamp');
        const ecrire = async (valeur) => {
            const p = store.getActiveProject();
            if (!p) return;
            await store.setProjectDates(p.id, { statusDate: valeur || null, deadline: p.deadline || null });
            this._majBoutonDateEtat();
        };
        champ.addEventListener('change', () => ecrire(champ.value));
        pop.querySelector('#dateEtatAujourdhui').addEventListener('click', async (e) => {
            e.stopPropagation();
            /* Inscrit la date du jour et l'enregistre (l'ancien comportement,
               effacer, ne se voyait pas : champ vide avant comme apres). */
            champ.value = formatDateISO(new Date());
            await ecrire(champ.value);
        });
        pop.style.display = 'block';
        this._placerPanneau(btn, pop);
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('active');
        champ.focus();
    }

    /** Fenetre « Mettre a jour le projet » (store.mettreAJourAvancement). */
    _ouvrirMettreAJour() {
        const projet = store.getActiveProject();
        if (!projet || !store.canEdit()) return;
        const iso = projet.statusDate || formatDateISO(new Date());
        const nbSel = this._selectedTaskIds.size;
        const overlay = document.createElement('div');
        overlay.id = 'mettreAJourModal';
        overlay.className = 'modal-overlay active';
        overlay.innerHTML = `
            <div class="modal maj-modal" role="dialog" aria-modal="true" aria-labelledby="majTitre" aria-describedby="majIntro">
                <div class="modal-header"><h2 class="modal-title" id="majTitre"></h2></div>
                <div class="modal-body">
                    <p id="majIntro"></p>
                    <fieldset class="maj-portee">
                        <legend class="sr-only"></legend>
                        <label><input type="radio" name="majPortee" value="tout" checked> <span class="maj-tout"></span></label>
                        <label><input type="radio" name="majPortee" value="selection"${nbSel ? '' : ' disabled'}> <span class="maj-sel"></span></label>
                    </fieldset>
                    <p class="maj-regles"></p>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary maj-annuler"></button>
                    <button type="button" class="btn btn-primary maj-valider"></button>
                </div>
            </div>`;
        overlay.querySelector('#majTitre').textContent = t('maj.titre');
        overlay.querySelector('#majIntro').textContent = t('maj.intro', { date: formatDateDisplay(iso) });
        overlay.querySelector('legend').textContent = t('maj.portee');
        overlay.querySelector('.maj-tout').textContent = t('maj.tout');
        overlay.querySelector('.maj-sel').textContent = t('maj.selection', { n: nbSel });
        overlay.querySelector('.maj-regles').textContent = t('maj.regles');
        overlay.querySelector('.maj-annuler').textContent = t('maj.annuler');
        overlay.querySelector('.maj-valider').textContent = t('maj.valider');
        document.body.appendChild(overlay);

        const bouton = document.getElementById('dateEtatBtn');
        const fermer = () => { overlay.remove(); if (bouton) bouton.focus(); };
        overlay.querySelector('.maj-annuler').addEventListener('click', fermer);
        overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); fermer(); } });
        overlay.addEventListener('click', (e) => { if (e.target === overlay) fermer(); });
        overlay.querySelector('.maj-valider').addEventListener('click', () => {
            const selection = overlay.querySelector('input[name="majPortee"]:checked')?.value === 'selection';
            const n = store.mettreAJourAvancement(projet.statusDate || null, selection ? [...this._selectedTaskIds] : null);
            fermer();
            this._showToast(t(n ? 'maj.fait' : 'maj.rien', { n, date: formatDateDisplay(iso) }), n ? 'success' : 'info');
        });
        overlay.querySelector('.maj-valider').focus();
    }

    /** Ferme le panneau ; rend le focus au bouton s'il etait dedans. */
    _fermerDateEtat(rendreFocus = true) {
        const btn = document.getElementById('dateEtatBtn');
        const pop = document.getElementById('dateEtatPopover');
        if (!pop || pop.style.display === 'none') return;
        const focusDedans = pop.contains(document.activeElement);
        pop.style.display = 'none';
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            btn.classList.remove('active');
            if (rendreFocus || focusDedans) btn.focus();
        }
    }

    /* ---- Baseline ---- */

    _bindBaseline() {
        const btn = document.getElementById('baselineBtn');
        const popover = document.getElementById('baselinePopover');
        if (!btn || !popover) return;

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = popover.style.display !== 'none';
            if (isOpen) {
                this._closeBaselinePopover();
            } else {
                this._openBaselinePopover();
            }
        });

        // Close on outside click
        document.addEventListener('click', (e) => {
            if (!document.getElementById('baselineWrap')?.contains(e.target)) {
                this._closeBaselinePopover();
            }
        });

        // Re-render popover when project changes
        store.on('project:change', () => this._renderBaselinePopover());
        store.on('baseline:create', () => { this._renderBaselinePopover(); ganttRenderer.render(); this._renderBoardView(); });
        store.on('baseline:delete', () => { this._renderBaselinePopover(); ganttRenderer.render(); this._renderBoardView(); });
        store.on('baseline:update', () => this._renderBaselinePopover());
        store.on('baseline:activate', () => { this._renderBaselinePopover(); ganttRenderer.render(); this._renderBoardView(); });

        this._updateBaselineBtnState();
    }

    _openBaselinePopover() {
        const popover = document.getElementById('baselinePopover');
        const btn = document.getElementById('baselineBtn');
        if (!popover || !btn) return;
        this._renderBaselinePopover();
        popover.style.display = 'block';
        this._placerPanneau(btn, popover);
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('active');
    }

    _closeBaselinePopover() {
        const popover = document.getElementById('baselinePopover');
        const btn = document.getElementById('baselineBtn');
        if (!popover) return;
        popover.style.display = 'none';
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            btn.classList.remove('active');
        }
        // Clear rename mode
        this._baselineRenaming = null;
    }

    _updateBaselineBtnState() {
        const btn = document.getElementById('baselineBtn');
        if (!btn) return;
        const active = store.getActiveBaseline();
        btn.classList.toggle('baseline-has-active', !!active);
    }

    _renderBaselinePopover() {
        const popover = document.getElementById('baselinePopover');
        if (!popover) return;

        const baselines = store.getBaselines();
        const active = store.getActiveBaseline();
        const MAX = 5;

        popover.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'bl-pop-header';
        header.innerHTML = `<span class="bl-pop-title">Baselines</span>` +
            `<span class="bl-pop-count">${baselines.length}/${MAX}</span>`;
        popover.appendChild(header);

        // List
        const list = document.createElement('div');
        list.className = 'bl-pop-list';

        if (baselines.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'bl-pop-empty';
            empty.textContent = t('baseline.empty');
            list.appendChild(empty);
        } else {
            baselines.forEach(bl => {
                const isActive = active && active.id === bl.id;
                const item = document.createElement('div');
                item.className = 'bl-pop-item' + (isActive ? ' bl-pop-item--active' : '');
                item.dataset.blId = bl.id;
                // Clicking anywhere on the row activates/deactivates this baseline
                /* async + await : store.setActiveBaseline() écrit désormais
                   en base. Aucune condition ne porte sur sa valeur de retour,
                   donc pas de piège de promesse ici — l'attente garantit
                   seulement que le choix est durable avant que l'utilisateur
                   ne recharge. */
                /* ATTEIGNABLE ET OPÉRABLE AU CLAVIER. La ligne portait un
                   gestionnaire de clic sans tabindex ni gestionnaire de
                   touches : choisir une baseline était impossible autrement
                   qu'à la souris. Le bouton radio qu'elle contient est
                   volontairement hors de l'ordre de tabulation — « item row
                   handles activation » —, il fallait donc que la ligne y
                   entre à sa place.

                   role="switch" plutôt que "button" : le geste bascule
                   l'activation (isActive ? null : bl.id) au lieu de
                   déclencher une action unique, et aria-checked expose cet
                   état, que la classe --active ne signalait qu'à l'œil. */
                item.tabIndex = 0;
                item.setAttribute('role', 'switch');
                item.setAttribute('aria-checked', isActive ? 'true' : 'false');

                const basculer = async (e) => {
                    e.stopPropagation();
                    await store.setActiveBaseline(isActive ? null : bl.id);
                    this._updateBaselineBtnState();
                };
                item.addEventListener('click', basculer);
                /* Entrée et Espace, les deux touches d'activation attendues
                   sur un contrôle. preventDefault() sur Espace : sans lui,
                   le popover défilerait sous la frappe. */
                item.addEventListener('keydown', (e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    basculer(e);
                });

                // Radio-style activate button
                const radio = document.createElement('button');
                radio.className = 'bl-radio' + (isActive ? ' bl-radio--on' : '');
                radio.title = isActive ? t('baseline.active') : t('baseline.activate');
                radio.tabIndex = -1; // item row handles activation
                radio.innerHTML = isActive
                    ? `<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="currentColor"/></svg>`
                    : `<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3.5" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>`;
                item.appendChild(radio);

                // Name (or rename input)
                if (this._baselineRenaming === bl.id) {
                    const input = document.createElement('input');
                    input.className = 'bl-rename-input';
                    input.value = bl.name;
                    input.addEventListener('click', e => e.stopPropagation());

                    const confirmRename = () => {
                        if (input.value.trim()) store.renameBaseline(bl.id, input.value.trim());
                        this._baselineRenaming = null;
                        this._renderBaselinePopover();
                    };
                    const cancelRename = () => {
                        this._baselineRenaming = null;
                        this._renderBaselinePopover();
                    };

                    input.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') confirmRename();
                        else if (e.key === 'Escape') cancelRename();
                    });
                    item.appendChild(input);
                    requestAnimationFrame(() => { input.focus(); input.select(); });

                    // OK / Cancel buttons replace the normal actions
                    const renameActions = document.createElement('div');
                    renameActions.className = 'bl-actions';

                    const okBtn = document.createElement('button');
                    okBtn.className = 'bl-icon-btn bl-icon-btn--ok';
                    okBtn.title = t('baseline.rename.validate');
                    okBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`;
                    okBtn.addEventListener('click', (e) => { e.stopPropagation(); confirmRename(); });

                    const cancelBtn = document.createElement('button');
                    cancelBtn.className = 'bl-icon-btn';
                    cancelBtn.title = t('task.btnCancel');
                    cancelBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
                    cancelBtn.addEventListener('click', (e) => { e.stopPropagation(); cancelRename(); });

                    renameActions.appendChild(okBtn);
                    renameActions.appendChild(cancelBtn);
                    item.appendChild(renameActions);
                } else {
                    const nameWrap = document.createElement('div');
                    nameWrap.className = 'bl-name-wrap';
                    const name = document.createElement('span');
                    name.className = 'bl-name';
                    name.textContent = bl.name;
                    const date = document.createElement('span');
                    date.className = 'bl-date';
                    date.textContent = new Date(bl.createdAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
                    nameWrap.appendChild(name);
                    nameWrap.appendChild(date);
                    item.appendChild(nameWrap);
                }

                // Actions
                const actions = document.createElement('div');
                actions.className = 'bl-actions';

                const renameBtn = document.createElement('button');
                renameBtn.className = 'bl-icon-btn';
                renameBtn.title = t('baseline.rename');
                renameBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
                renameBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this._baselineRenaming = bl.id;
                    this._renderBaselinePopover();
                });
                actions.appendChild(renameBtn);

                const delBtn = document.createElement('button');
                delBtn.className = 'bl-icon-btn bl-icon-btn--danger';
                delBtn.title = t('baseline.delete');
                delBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`;
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    store.deleteBaseline(bl.id);
                    this._updateBaselineBtnState();
                });
                actions.appendChild(delBtn);

                item.appendChild(actions);
                list.appendChild(item);
            });
        }
        popover.appendChild(list);

        // Footer: create new + toggle
        const footer = document.createElement('div');
        footer.className = 'bl-pop-footer';

        if (baselines.length < MAX) {
            const createRow = document.createElement('div');
            createRow.className = 'bl-create-row';
            const input = document.createElement('input');
            input.className = 'bl-create-input';
            input.type = 'text';
            input.placeholder = t('baseline.namePlaceholder');
            input.addEventListener('click', e => e.stopPropagation());
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') createBtn.click();
            });
            const createBtn = document.createElement('button');
            createBtn.className = 'bl-create-btn';
            createBtn.title = t('baseline.create.title');
            createBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> ${t('baseline.create')}`;
            createBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const name = input.value.trim() || null;
                const bl = await store.createBaseline(name);
                if (bl) {
                    input.value = '';
                    this._updateBaselineBtnState();
                    this._showToast(t('toast.baselineCreated', { name: bl.name }), 'success');
                } else {
                    this._showToast(t('toast.baselineMaxReached'), 'error');
                }
            });
            createRow.appendChild(input);
            createRow.appendChild(createBtn);
            footer.appendChild(createRow);
        }

        popover.appendChild(footer);
        this._updateBaselineBtnState();
    }

    _showAddTaskDialog() {
        if (!store.canAddTask()) {
            this._showUpgradeModal('tasks');
            return;
        }
        taskModal.openCreate();
    }

    _showExportDropdown(btn) {
        const existing = document.getElementById('exportDropdown');
        if (existing) { existing.remove(); return; }

        const dd = document.createElement('div');
        dd.id = 'exportDropdown';
        dd.className = 'export-dropdown';

        const formats = [
            { label: 'JSON', icon: '{ }', desc: t('export.json.desc'), tooltip: 'Exporte le projet actif au format JSON. Ce fichier peut être réimporté dans Gantly pour restaurer toutes les tâches, ressources et paramètres.', action: () => this._exportJSON() },
            { label: t('export.all.label'), icon: '★', desc: t('export.all.desc'), tooltip: 'Exporte l\'ensemble de vos projets en un seul fichier JSON. Idéal pour créer une sauvegarde complète ou migrer vers un autre appareil.', action: () => this._exportAllJSON() },
            { label: 'CSV', icon: 'CSV', desc: t('export.csv.desc'), tooltip: 'Exporte les tâches au format CSV (valeurs séparées par des virgules). Compatible avec Excel, Google Sheets, LibreOffice Calc et MS Project.', action: () => this._exportCSV() },
            { label: 'XML', icon: 'XML', desc: t('export.xml.desc'), tooltip: 'Exporte au format XML compatible Microsoft Project. Format recommandé pour une importation fidèle dans MS Project avec les dépendances et les ressources.', action: () => this._exportMSProjectXML() },
            { label: 'PDF', icon: 'PDF', desc: t('export.pdf.desc'), tooltip: 'Génère un document PDF du diagramme de Gantt, prêt à imprimer ou à partager. Vous pouvez personnaliser les options d\'impression.', action: () => this._showPDFExportDialog() },
            { label: 'PPT', icon: 'PPT', desc: t('export.ppt.desc'), tooltip: 'Génère une présentation PowerPoint (.pptx) avec les mêmes sections que le PDF.', action: () => this._showPDFExportDialog('ppt') },
        ];

        formats.forEach(f => {
            const item = document.createElement('button');
            item.className = 'export-dropdown-item';
            item.title = f.tooltip;
            item.innerHTML = `<span class="export-dropdown-icon">${f.icon}</span><div><div class="export-dropdown-label">${f.label}</div><div class="export-dropdown-desc">${f.desc}</div></div>`;
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                dd.remove();
                f.action();
            });
            dd.appendChild(item);
        });

        document.body.appendChild(dd);
        this._placerPanneau(btn, dd);
        const close = () => { dd.remove(); document.removeEventListener('click', close); };
        setTimeout(() => document.addEventListener('click', close), 0);
    }

    /** Les ressources d'un projet, pour un export : celles de son onglet
     *  Ressources, et celles qu'affectent ses taches. store.getResources()
     *  renvoie celles de TOUS les projets du compte : un fichier envoye a
     *  un client portait donc le nom, le role et les taux des equipes des
     *  autres clients. L'export PowerPoint se limitait deja aux ressources
     *  affectees. */
    _ressourcesDuProjet(project, tasks) {
        const ids = new Set(project ? store.getProjectResources(project.id).map(r => r.id) : []);
        tasks.forEach(t => {
            (t.assignees || []).forEach(id => ids.add(id));
            if (t.assignee) ids.add(t.assignee);
        });
        return [...ids].map(id => store.getResource(id)).filter(Boolean);
    }

    _exportJSON() {
        const project = store.getActiveProject();
        const tasks = store.getTasks();
        const resources = this._ressourcesDuProjet(project, tasks);

        const data = { project, tasks, resources, exportedAt: new Date().toISOString() };
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        this._downloadBlob(blob, `${project.name.replace(/\s+/g, '_')}_export.json`);
        this._showToast(t('toast.projectExportedJSON'), 'success');
    }

    _exportAllJSON() {
        const data = store.exportAllProjects();
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const date = new Date().toISOString().slice(0, 10);
        this._downloadBlob(blob, `gantt_planner_backup_${date}.json`);
        this._showToast(t('toast.exportAll', { count: data.projects.length }), 'success');
    }

    /** L'ordre et la profondeur des exports : ceux du Gantt. Un parcours en
     *  profondeur de store.getTaskTree(), l'arbre meme que le Gantt dessine
     *  (racines par le plus petit ordre de leur sous-arbre, chaque noeud
     *  suivi de TOUS ses descendants, a toute profondeur, phase ou non).
     *  Les exports CSV, XML et PDF (tableau et frise) avaient chacun leur
     *  copie d'un autre parcours : racines par leur ordre propre, puis les
     *  seuls enfants directs des seules phases.
     *  @returns {Array<{task, niveau}>} niveau 1 pour une racine */
    _parcoursExport() {
        const liste = [];
        const parcourir = (noeuds, niveau) => noeuds.forEach(n => {
            liste.push({ task: store.getTask(n.id) || n, niveau });
            if (n.children && n.children.length) parcourir(n.children, niveau + 1);
        });
        parcourir(store.getTaskTree(), 1);
        return liste;
    }

    _exportCSV() {
        const project = store.getActiveProject();
        const allTasks = store.getTasks();
        const resources = store.getResources();
        const SEP = ';';

        const fmtDate = (d) => {
            if (!d) return '';
            const [y, m, day] = d.split('-');
            return `${day}/${m}/${y}`;
        };
        const dur = (task) => {
            if (!task.startDate || !task.endDate) return '';
            const days = Math.max(1, Math.round((parseISO(task.endDate) - parseISO(task.startDate)) / 86400000) + 1);
            return days + ' jour' + (days > 1 ? 's' : '');
        };
        const assigneeNames = (task) => (task.assignees || [])
            .map(id => { const r = resources.find(r => r.id === id); return r ? r.name : ''; })
            .filter(Boolean).join(', ');
        /* La contrainte de date, lue par contrainteDe comme partout : son
           libelle (celui de la fiche) et sa date SAISIE, ou « Des que
           possible » et une case vide. */
        const contrainte = (task) => {
            const c = contrainteDe(task);
            return c ? [t(`task.constraint.${c.type}`), fmtDate(c.date)] : [t('task.constraint.asap'), ''];
        };
        const codesWbs = store.getWbs().codes;
        const row = (task, level) => [
            codesWbs.get(task.id) || '',
            level,
            this._csvEscape(task.name, SEP),
            dur(task),
            fmtDate(task.startDate),
            fmtDate(task.endDate),
            this._csvEscape(assigneeNames(task), SEP),
            task.progress,
            ...contrainte(task).map(v => this._csvEscape(v, SEP)),
            /* Dates reelles, par la regle unique ; vides sans date. */
            ...(r => [fmtDate(r.debut), fmtDate(r.fin)])(datesReellesDe(task)),
        ].join(SEP);

        /* Les huit premieres colonnes gardent leur ordre : l'aide d'import
           MS Project les designe, le code WBS en tete. Les colonnes de
           contrainte viennent apres. */
        const headers = [t('csv.col.wbs'), t('csv.col.level'), t('csv.col.name'), t('csv.col.duration'), t('csv.col.start'), t('csv.col.end'), t('csv.col.resources'), t('csv.col.progress'),
                         t('csv.col.constraintType'), t('csv.col.constraintDate'),
                         t('csv.col.actualStart'), t('csv.col.actualFinish')];
        const rows = this._parcoursExport().map(({ task, niveau }) => row(task, niveau));

        const csvStr = headers.join(SEP) + '\n' + rows.join('\n');
        const bytes = new Uint8Array(csvStr.length);
        for (let i = 0; i < csvStr.length; i++) {
            bytes[i] = csvStr.charCodeAt(i) & 0xFF;
        }
        const blob = new Blob([bytes], { type: 'text/csv;charset=windows-1252' });
        this._downloadBlob(blob, `${project.name.replace(/\s+/g, '_')}_msproject.csv`);
        this._showToast(t('toast.projectExportedCSV'), 'success');
        this._showMSProjectImportHelp();
    }

    _exportMSProjectXML() {
        const project = store.getActiveProject();
        const allTasks = store.getTasks();
        const resources = this._ressourcesDuProjet(project, allTasks);

        const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const fmtDateTime = (d, time) => d ? `${d}T${time}` : '';
        const durISO = (task) => {
            if (!task.startDate || !task.endDate) return 'PT8H0M0S';
            const days = Math.max(1, Math.round((parseISO(task.endDate) - parseISO(task.startDate)) / 86400000) + 1);
            return `PT${days * 8}H0M0S`;
        };

        let assignUID = 0;
        const taskUIDMap = {};
        const resUIDMap = {};

        /* --- Passe 1 : attribuer TOUS les UID avant d'émettre quoi que ce soit
         *
         * Séparée de l'émission, et pas par élégance : un <PredecessorLink>
         * peut désigner une tâche émise PLUS LOIN dans le fichier, dont l'UID
         * n'existerait pas encore. L'ancienne boucle unique n'avait pas ce
         * besoin — elle n'émettait aucun lien.
         *
         * L'ordre d'émission est celui du Gantt (_parcoursExport). */
        const ordreExport = this._parcoursExport();
        ordreExport.forEach(({ task }, i) => { taskUIDMap[task.id] = i + 1; });
        /* Recapitulative (<Summary>) : tout noeud qui a des enfants, phase
           ou non. MS Project calcule ses dates d'apres eux. */
        const aEnfants = new Set(allTasks.map(t => t.parentId).filter(Boolean));
        /* Code WBS de chaque tâche (F1), sur le même arbre que l'ordre
           d'émission : <WBS> et <OutlineNumber>, le numéro hiérarchique de
           MS Project. */
        const codesWbs = store.getWbs().codes;

        /** Liens de précédence d'une tâche. dependencies[] porte ses
         *  PRÉDÉCESSEURS et <PredecessorLink> vit dans la <Task> qu'il
         *  contraint : aucune inversion de sens. */
        const liensDe = (task) => (task.dependencies || []).map(dep => {
            const predUID = taskUIDMap[dep.taskId];
            /* Une dépendance peut viser une tâche que l'export N'ÉMET PAS :
               la descente ne se fait que sous les phases, donc ni les
               petites-filles ni les enfants d'une tâche ordinaire ne sortent.
               La référencer produirait un PredecessorUID pointant dans le
               vide, qu'un lecteur MS Project rejetterait. */
            if (predUID === undefined) return '';

            /* LinkLag reste à 0 : dep.lag compte en jours CALENDAIRES quand
               LinkLag compte en dixièmes de minute sur calendrier ouvré.
               Convertir supposerait que les deux coïncident, ce qui décalerait
               le planning d'un montant faux — pire qu'un décalage absent. On
               journalise la perte plutôt que de la taire. */
            if (Number(dep.lag)) {
                console.warn(
                    `[exportXML] décalage de ${dep.lag} j non exporté sur « ${task.name} » : ` +
                    `jours calendaires et LinkLag ne sont pas convertibles sans le calendrier du projet.`
                );
            }

            return `<PredecessorLink><PredecessorUID>${predUID}</PredecessorUID>` +
                `<Type>${numeroLienMSProject(dep.type)}</Type>` +
                `<LinkLag>0</LinkLag><LagFormat>7</LagFormat></PredecessorLink>`;
        }).join('');

        /* Contrainte de date : <ConstraintType> et <ConstraintDate>, rangs 64
           et 66 de la sequence de <Task> (schema MSPDI), donc apres
           <PercentComplete> (44) et avant <PredecessorLink> (85). L'heure
           suit celle des dates de la tache : 08:00 pour une contrainte de
           debut, 17:00 pour une contrainte de fin. Rien pour « des que
           possible » : 0 est le defaut du schema. */
        const contrainteXML = (task) => {
            const c = contrainteDe(task);
            const code = c && numeroContrainteMSProject(c.type);
            if (!code) return '';
            const heure = (c.type === 'SNET' || c.type === 'SNLT' || c.type === 'MSO') ? '08:00:00' : '17:00:00';
            return `<ConstraintType>${code}</ConstraintType><ConstraintDate>${fmtDateTime(c.date, heure)}</ConstraintDate>`;
        };

        /* Dates reelles : <ActualStart> et <ActualFinish>, qui suivent
           <PercentComplete> dans la sequence de <Task> (schema MSPDI) et
           precedent <ConstraintType>. Par la regle unique (datesReellesDe) ;
           08:00 pour un debut, 17:00 pour une fin, comme les dates de la
           tache. Rien quand la date manque. */
        const reelXML = (task) => {
            const r = datesReellesDe(task);
            return (r.debut ? `<ActualStart>${fmtDateTime(r.debut, '08:00:00')}</ActualStart>` : '')
                 + (r.fin ? `<ActualFinish>${fmtDateTime(r.fin, '17:00:00')}</ActualFinish>` : '');
        };

        // --- Passe 2 : émettre les tâches ---
        const taskLines = [];
        // Root summary task (UID 0)
        taskLines.push(`      <Task><UID>0</UID><ID>0</ID><Name>${esc(project.name)}</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>`);

        ordreExport.forEach(({ task, niveau }) => {
            const uid = taskUIDMap[task.id];
            taskLines.push(`      <Task>` +
                `<UID>${uid}</UID><ID>${uid}</ID>` +
                `<Name>${esc(task.name)}</Name>` +
                (codesWbs.has(task.id) ? `<WBS>${codesWbs.get(task.id)}</WBS><OutlineNumber>${codesWbs.get(task.id)}</OutlineNumber>` : '') +
                `<OutlineLevel>${niveau}</OutlineLevel>` +
                (aEnfants.has(task.id) ? `<Summary>1</Summary>` : '') +
                (task.startDate ? `<Start>${fmtDateTime(task.startDate, '08:00:00')}</Start>` : '') +
                (task.endDate ? `<Finish>${fmtDateTime(task.endDate, '17:00:00')}</Finish>` : '') +
                `<Duration>${durISO(task)}</Duration>` +
                `<PercentComplete>${task.progress || 0}</PercentComplete>` +
                reelXML(task) +
                contrainteXML(task) +
                liensDe(task) +
                `</Task>`);
        });

        // Build resources XML
        const resLines = [];
        resLines.push(`      <Resource><UID>0</UID><ID>0</ID><Name/></Resource>`);
        resources.forEach((r, i) => {
            resUIDMap[r.id] = i + 1;
            resLines.push(`      <Resource><UID>${i + 1}</UID><ID>${i + 1}</ID><Name>${esc(r.name)}</Name></Resource>`);
        });

        // Build assignments XML
        const assignLines = [];
        allTasks.forEach(task => {
            const tUID = taskUIDMap[task.id];
            if (tUID === undefined) return;
            (task.assignees || []).forEach(resId => {
                const rUID = resUIDMap[resId];
                if (rUID === undefined) return;
                assignLines.push(`      <Assignment><UID>${assignUID}</UID><TaskUID>${tUID}</TaskUID><ResourceUID>${rUID}</ResourceUID></Assignment>`);
                assignUID++;
            });
        });

        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
   <Name>${esc(project.name)}</Name>
   <Tasks>
${taskLines.join('\n')}
   </Tasks>
   <Resources>
${resLines.join('\n')}
   </Resources>
   <Assignments>
${assignLines.join('\n')}
   </Assignments>
</Project>`;

        const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
        this._downloadBlob(blob, `${project.name.replace(/\s+/g, '_')}_msproject.xml`);
        this._showToast(t('toast.projectExportedXML'), 'success');
    }

    _showMSProjectImportHelp() {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.innerHTML = `
            <div class="modal" style="max-width:560px" role="dialog" aria-modal="true" aria-label="Import dans MS Project">
                <div class="modal-header">
                    <h3>Import dans MS Project</h3>
                    <button class="modal-close" id="msHelpClose">&times;</button>
                </div>
                <div class="modal-body" style="font-size:13px;line-height:1.7">
                    <p><strong>Si erreur « ancien format de fichier » :</strong></p>
                    <ol style="padding-left:18px;margin:8px 0">
                        <li><strong>Fichier → Options → Centre de gestion de la confidentialité</strong></li>
                        <li>Cliquez sur <strong>Paramètres du Centre de gestion de la confidentialité</strong></li>
                        <li>Onglet <strong>Formats hérités</strong> → cochez <strong>« Autoriser le chargement des fichiers avec des formats hérités ou non définis par défaut »</strong></li>
                        <li>OK → relancez l'import</li>
                    </ol>
                    <hr style="margin:12px 0;border:none;border-top:1px solid #e0e0e0">
                    <p><strong>Procédure d'import :</strong></p>
                    <ol style="padding-left:18px;margin:8px 0">
                        <li><strong>Fichier → Ouvrir</strong> → type « Fichiers CSV » → sélectionnez le .csv</li>
                        <li>L'assistant d'importation s'ouvre → <strong>Suivant</strong></li>
                        <li>Choisissez <strong>« Nouveau mappage »</strong> → <strong>Suivant</strong></li>
                        <li>Vérifiez : <em>Type de données</em> = <strong>Tâches</strong>, cochez <strong>« Importer les en-têtes »</strong>, séparateur = <strong>Point-virgule</strong></li>
                        <li>À l'étape <strong>Mappage</strong>, vérifiez la correspondance :</li>
                    </ol>
                    <table style="width:100%;font-size:12px;border-collapse:collapse;margin:6px 0 8px">
                        <tr style="background:#f5f5f5"><th style="text-align:left;padding:4px 8px;border:1px solid #ddd">Colonne CSV (De)</th><th style="text-align:left;padding:4px 8px;border:1px solid #ddd">Champ MS Project (Vers)</th></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">WBS</td><td style="padding:3px 8px;border:1px solid #eee">WBS</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">Niveau hiérarchique</td><td style="padding:3px 8px;border:1px solid #eee">Niveau hiérarchique</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">Nom</td><td style="padding:3px 8px;border:1px solid #eee">Nom</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">Durée</td><td style="padding:3px 8px;border:1px solid #eee">Durée</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">Début</td><td style="padding:3px 8px;border:1px solid #eee">Début</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">Fin</td><td style="padding:3px 8px;border:1px solid #eee">Fin</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">Noms ressources</td><td style="padding:3px 8px;border:1px solid #eee">Noms ressources</td></tr>
                        <tr><td style="padding:3px 8px;border:1px solid #eee">% achevé</td><td style="padding:3px 8px;border:1px solid #eee">% achevé</td></tr>
                    </table>
                    <ol start="6" style="padding-left:18px;margin:4px 0">
                        <li>Cliquez <strong>Terminer</strong> → le projet s'importe avec la hiérarchie phases/tâches</li>
                    </ol>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-primary" id="msHelpOk">Compris</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        const close = () => overlay.remove();
        overlay.querySelector('#msHelpClose').addEventListener('click', close);
        overlay.querySelector('#msHelpOk').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    }

    _csvEscape(value, sep = ',') {
        if (!value) return '';
        const str = String(value);
        if (str.includes(sep) || str.includes('"') || str.includes('\n')) {
            return '"' + str.replace(/"/g, '""') + '"';
        }
        return str;
    }

    async _exportPPT(sections = ['table', 'timeline', 'resources', 'costs'], tlStart, tlEnd) {
        this._showToast(t('toast.pptGenerating'), 'info');
        try {
            /* Servie par le site (js/vendor/, version exacte), comme
               supabase-js : esm.sh, qui sert n'importe quel paquet, a quitte
               la CSP (csp-hotes-generiques.spec.js). Le paquet UMD embarque
               JSZip et pose window.PptxGenJS. */
            if (typeof window.PptxGenJS === 'undefined') {
                await new Promise((resolve, reject) => {
                    const script = document.createElement('script');
                    script.src = new URL('./vendor/pptxgenjs-4.0.1.bundle.js', import.meta.url).href;
                    script.onload = resolve;
                    script.onerror = () => reject(new Error('Impossible de charger la bibliothèque PowerPoint'));
                    document.head.appendChild(script);
                });
            }
            const PptxGenJS = window.PptxGenJS;
            const project  = store.getActiveProject();
            const allTasks = store.getTasks();
            const resources = store.getResources();
            const stats    = store.getProjectStats();

            const pptx = new PptxGenJS();
            pptx.layout  = 'LAYOUT_WIDE';   // 13.33" × 7.5"
            pptx.author  = 'Gantly';
            pptx.title   = project.name;
            pptx.subject = project.description || '';

            const AC   = '6366F1';   // accent indigo
            const DARK = '1e293b';
            const GRAY = '64748b';
            const STATUS_CLR = { todo: 'cbd5e1', in_progress: '3b82f6', done: '10b981' };
            const STATUS_LBL = { todo: t('task.status.todo'), in_progress: t('task.status.inProgress'), done: t('task.status.done') };
            const ff = 'Segoe UI';

            // ── Slide 1 : Couverture ──────────────────────────────────────
            const s1 = pptx.addSlide();
            s1.background = { color: DARK };
            s1.addShape('rect', { x: 0, y: 0, w: 0.1, h: 7.5, fill: { color: AC } });
            s1.addText(project.name, {
                x: 0.5, y: 2.2, w: 12.3, h: 1.4,
                fontSize: 38, bold: true, color: 'FFFFFF', fontFace: ff,
            });
            if (project.description) {
                s1.addText(project.description, {
                    x: 0.5, y: 3.7, w: 12.3, h: 0.55,
                    fontSize: 16, color: '94a3b8', fontFace: ff,
                });
            }
            const prog = stats.progress || 0;
            s1.addText(`${prog}% ${t('pdf.stats.progress')}`, {
                x: 0.5, y: 6.5, w: 4, h: 0.4,
                fontSize: 13, color: 'FFFFFF', fontFace: ff,
            });
            s1.addShape('rect', { x: 0.5, y: 7.0, w: 12.3, h: 0.14, fill: { color: '334155' } });
            if (prog > 0) s1.addShape('rect', { x: 0.5, y: 7.0, w: 12.3 * prog / 100, h: 0.14, fill: { color: AC } });
            s1.addText(new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }), {
                x: 9, y: 6.5, w: 4, h: 0.4,
                fontSize: 11, color: '475569', align: 'right', fontFace: ff,
            });

            const nonPhase = allTasks.filter(tk => !tk.isPhase && !tk.isMilestone);
            const phases   = allTasks.filter(tk => tk.isPhase);

            // ── Helper: slide header bar ──────────────────────────────────
            const addHeader = (sl, title) => {
                sl.background = { color: 'FFFFFF' };
                sl.addShape('rect', { x: 0, y: 0, w: 13.33, h: 0.75, fill: { color: AC } });
                sl.addText(title, { x: 0.4, y: 0, w: 12.5, h: 0.75, fontSize: 20, bold: true, color: 'FFFFFF', fontFace: ff, valign: 'middle' });
            };

            // ── SECTION : Tableau des tâches ──────────────────────────────
            if (sections.includes('table')) {
                const orderedRows = [];
                phases.forEach(ph => {
                    orderedRows.push({ isPhase: true, task: ph });
                    nonPhase.filter(tk => tk.parentId === ph.id).forEach(tk => orderedRows.push({ isPhase: false, task: tk }));
                });
                nonPhase.filter(tk => !tk.parentId).forEach(tk => orderedRows.push({ isPhase: false, task: tk }));

                const PAGE = 17;
                const totalPages = Math.ceil(orderedRows.length / PAGE) || 1;
                for (let ci = 0; ci < totalPages; ci++) {
                    const chunk = orderedRows.slice(ci * PAGE, (ci + 1) * PAGE);
                    const sl = pptx.addSlide();
                    const pageLabel = totalPages > 1 ? ` (${ci + 1}/${totalPages})` : '';
                    addHeader(sl, t('pdf.table.title') + pageLabel);

                    const hOpts = { bold: true, color: 'FFFFFF', fill: { color: AC }, valign: 'middle', fontSize: 10, fontFace: ff };
                    const hdr = [
                        { text: t('pdf.table.task'),      options: { ...hOpts, align: 'left'   } },
                        { text: t('pdf.table.start'),     options: { ...hOpts, align: 'center' } },
                        { text: t('pdf.table.end'),       options: { ...hOpts, align: 'center' } },
                        { text: t('pdf.table.assignees'), options: { ...hOpts, align: 'left'   } },
                        { text: t('pdf.table.status'),    options: { ...hOpts, align: 'center' } },
                        { text: t('pdf.table.priority'),  options: { ...hOpts, align: 'center' } },
                        { text: '%',                      options: { ...hOpts, align: 'center' } },
                    ];
                    const PRIO_CLR = { high: 'ef4444', medium: 'f59e0b', low: '10b981' };
                    const PRIO_LBL = { high: t('task.priority.high'), medium: t('task.priority.medium'), low: t('task.priority.low') };

                    const tableRows = [hdr, ...chunk.map(row => {
                        const task = row.task;
                        if (row.isPhase) {
                            const ph = { bold: true, color: DARK, fill: { color: 'e2e8f0' }, fontSize: 10, fontFace: ff, align: 'left' };
                            return Array(7).fill(0).map((_, i) => ({ text: i === 0 ? task.name : '', options: ph }));
                        }
                        const assigneeNames = (task.assignees || []).map(id => {
                            const r = resources.find(r => r.id === id);
                            return r ? r.name : '';
                        }).filter(Boolean).join(', ') || '—';
                        const sc = STATUS_CLR[task.status] || 'cbd5e1';
                        const pc = PRIO_CLR[task.priority] || 'cbd5e1';
                        const base = { fontSize: 9, fontFace: ff };
                        return [
                            { text: '  ' + task.name,                        options: { ...base, color: DARK, align: 'left' } },
                            { text: formatDateDisplay(task.startDate),        options: { ...base, color: GRAY, align: 'center' } },
                            { text: formatDateDisplay(task.endDate),          options: { ...base, color: GRAY, align: 'center' } },
                            { text: assigneeNames,                            options: { ...base, color: GRAY, align: 'left' } },
                            { text: STATUS_LBL[task.status] || task.status,   options: { ...base, color: 'FFFFFF', fill: { color: sc }, align: 'center', bold: true } },
                            { text: PRIO_LBL[task.priority] || task.priority, options: { ...base, color: 'FFFFFF', fill: { color: pc }, align: 'center', bold: true } },
                            { text: `${task.progress || 0}%`,                 options: { ...base, color: DARK, align: 'center' } },
                        ];
                    })];
                    sl.addTable(tableRows, {
                        x: 0.3, y: 0.9, w: 12.7,
                        colW: [3.5, 1.4, 1.4, 2.5, 1.7, 1.4, 0.8],
                        rowH: 0.27,
                        border: { type: 'solid', color: 'e2e8f0', pt: 0.5 },
                        autoPage: false,
                    });
                }
            }

            // ── SECTION : Timeline (Gantt visuel) ─────────────────────────
            if (sections.includes('timeline')) {
                const ganttTasks = nonPhase.filter(tk => tk.startDate && tk.endDate);
                if (ganttTasks.length > 0) {
                    const rangeStartDate = tlStart ? parseISO(tlStart) : new Date(Math.min(...ganttTasks.map(tk => parseISO(tk.startDate).getTime())));
                    const rangeEndDate   = tlEnd   ? parseISO(tlEnd)   : new Date(Math.max(...ganttTasks.map(tk => parseISO(tk.endDate).getTime())));
                    rangeStartDate.setDate(1);
                    rangeEndDate.setMonth(rangeEndDate.getMonth() + 1); rangeEndDate.setDate(0);
                    const totalDays = Math.max(1, daysBetween(formatDateISO(rangeStartDate), formatDateISO(rangeEndDate)));

                    const LEFT = 2.9; const ML = 0.15;
                    const TLW = 13.33 - LEFT - ML - 0.15;
                    const HDR_H = 0.75; const TH = 0.38; const RH = 0.27;
                    const MAX_R = Math.floor((7.5 - HDR_H - TH - 0.3) / RH);

                    const ganttRows = [];
                    phases.forEach(ph => {
                        const children = ganttTasks.filter(tk => tk.parentId === ph.id);
                        if (children.length === 0) return;
                        ganttRows.push({ isPhase: true, task: ph, children });
                        children.forEach(tk => ganttRows.push({ isPhase: false, task: tk }));
                    });
                    ganttTasks.filter(tk => !tk.parentId).forEach(tk => ganttRows.push({ isPhase: false, task: tk }));

                    const months = [];
                    const mcur = new Date(rangeStartDate);
                    while (mcur <= rangeEndDate) {
                        const mEnd = new Date(mcur.getFullYear(), mcur.getMonth() + 1, 0);
                        const days = Math.min(daysBetween(formatDateISO(mcur), formatDateISO(mEnd)) + 1, totalDays);
                        months.push({ label: mcur.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }), days });
                        mcur.setMonth(mcur.getMonth() + 1);
                    }

                    const todayOffset = daysBetween(formatDateISO(rangeStartDate), formatDateISO(new Date()));
                    const totalChunks = Math.ceil(ganttRows.length / MAX_R) || 1;

                    for (let ci = 0; ci < totalChunks; ci++) {
                        const chunk = ganttRows.slice(ci * MAX_R, (ci + 1) * MAX_R);
                        const sl = pptx.addSlide();
                        const gtLabel = totalChunks > 1 ? ` (${ci + 1}/${totalChunks})` : '';
                        addHeader(sl, t('export.ppt.ganttSlide') + gtLabel);

                        let mxOffset = 0;
                        months.forEach(m => {
                            const mw = (m.days / totalDays) * TLW;
                            sl.addShape('rect', { x: ML + LEFT + mxOffset, y: HDR_H, w: mw, h: TH, fill: { color: 'f1f5f9' }, line: { color: 'cbd5e1', pt: 0.5 } });
                            sl.addText(m.label, { x: ML + LEFT + mxOffset, y: HDR_H, w: mw, h: TH, fontSize: 8, color: DARK, align: 'center', valign: 'middle', fontFace: ff });
                            mxOffset += mw;
                        });

                        chunk.forEach((row, ri) => {
                            const ry = HDR_H + TH + ri * RH;
                            const bgC = row.isPhase ? 'f1f5f9' : (ri % 2 === 0 ? 'FFFFFF' : 'fafafa');
                            sl.addShape('rect', { x: ML, y: ry, w: 13.33 - ML - 0.1, h: RH, fill: { color: bgC }, line: { color: 'f1f5f9', pt: 0.3 } });
                            sl.addText((row.isPhase ? '' : '   ') + row.task.name, {
                                x: ML + 0.05, y: ry + 0.02, w: LEFT - 0.1, h: RH - 0.04,
                                fontSize: row.isPhase ? 9 : 8, bold: row.isPhase,
                                color: row.isPhase ? DARK : '334155', fontFace: ff, valign: 'middle',
                            });
                            if (row.isPhase) {
                                const pDates = row.children.flatMap(tk => [parseISO(tk.startDate), parseISO(tk.endDate)]);
                                const pStart = new Date(Math.min(...pDates.map(d => d.getTime())));
                                const pEnd   = new Date(Math.max(...pDates.map(d => d.getTime())));
                                const pOff = Math.max(0, daysBetween(formatDateISO(rangeStartDate), formatDateISO(pStart)));
                                const pDur = daysBetween(formatDateISO(pStart), formatDateISO(pEnd)) + 1;
                                const bx = ML + LEFT + (pOff / totalDays) * TLW;
                                const bw = Math.max(0.04, (pDur / totalDays) * TLW);
                                sl.addShape('rect', { x: bx, y: ry + 0.06, w: bw, h: RH - 0.14, fill: { color: AC, transparency: 60 }, line: { color: AC, pt: 0.7 } });
                            } else {
                                const task = row.task;
                                const tOff = Math.max(0, daysBetween(formatDateISO(rangeStartDate), task.startDate));
                                const tDur = daysBetween(task.startDate, task.endDate) + 1;
                                const bx = ML + LEFT + (tOff / totalDays) * TLW;
                                const bw = Math.max(0.04, (tDur / totalDays) * TLW);
                                const tc = (task.color || '#6366F1').replace('#', '');
                                // Soft background: task color at ~75% transparency
                                sl.addShape('rect', { x: bx, y: ry + 0.05, w: bw, h: RH - 0.12, fill: { color: tc, transparency: 75 }, line: { color: tc, pt: 0.5 } });
                                // Progress fill: task color solid
                                if ((task.progress || 0) > 0) {
                                    sl.addShape('rect', { x: bx, y: ry + 0.05, w: bw * task.progress / 100, h: RH - 0.12, fill: { color: tc } });
                                }
                            }
                        });

                        // Today line drawn LAST so it appears on top of all bars
                        if (todayOffset >= 0 && todayOffset <= totalDays) {
                            const tx = ML + LEFT + (todayOffset / totalDays) * TLW;
                            sl.addShape('line', { x: tx, y: HDR_H, w: 0, h: 7.5 - HDR_H, line: { color: 'ef4444', pt: 1.5, dashType: 'dash' } });
                        }
                    }
                }
            }

            // ── SECTION : Ressources ──────────────────────────────────────
            if (sections.includes('resources')) {
                const projectResources = resources.filter(r =>
                    nonPhase.some(tk => (tk.assignees || []).includes(r.id) || tk.assignee === r.id)
                );
                const sl = pptx.addSlide();
                addHeader(sl, t('pdf.dialog.resources.label') || 'Ressources');

                if (projectResources.length === 0) {
                    sl.addText('Aucune ressource assignée à ce projet.', { x: 0.4, y: 1.5, w: 12.5, h: 0.5, fontSize: 13, color: '94a3b8', fontFace: ff });
                } else {
                    const hOpts = { bold: true, color: 'FFFFFF', fill: { color: AC }, valign: 'middle', fontSize: 10, fontFace: ff };
                    const hdr = [
                        { text: 'Ressource',  options: { ...hOpts, align: 'left'   } },
                        { text: 'Rôle',       options: { ...hOpts, align: 'left'   } },
                        { text: 'Charge',     options: { ...hOpts, align: 'center' } },
                        { text: 'Tâches assignées', options: { ...hOpts, align: 'left' } },
                    ];

                    const PAGE_R = 15;
                    const totalPR = Math.ceil(projectResources.length / PAGE_R) || 1;
                    for (let pi = 0; pi < totalPR; pi++) {
                        const slR = pi === 0 ? sl : pptx.addSlide();
                        if (pi > 0) addHeader(slR, `${t('pdf.dialog.resources.label') || 'Ressources'} (${pi + 1}/${totalPR})`);
                        const chunk = projectResources.slice(pi * PAGE_R, (pi + 1) * PAGE_R);

                        const tableRows = [hdr, ...chunk.map(resource => {
                            const assignedTasks = nonPhase.filter(tk =>
                                (tk.assignees || []).includes(resource.id) || tk.assignee === resource.id
                            );
                            const workload = this._calculateResourceWorkload(resource, assignedTasks);
                            const wColor = workload.percent > 100 ? 'ef4444' : workload.percent > 80 ? 'f59e0b' : '10b981';
                            const taskNames = assignedTasks.map(tk => tk.name).join(', ') || '—';
                            const base = { fontSize: 9, fontFace: ff };
                            return [
                                { text: resource.name,                         options: { ...base, color: DARK, bold: true, align: 'left' } },
                                { text: resource.role || '—',                  options: { ...base, color: GRAY, align: 'left' } },
                                { text: `${workload.percent}%${workload.percent > 100 ? ' ⚠' : ''}`,
                                                                               options: { ...base, color: wColor, bold: workload.percent > 100, align: 'center' } },
                                { text: taskNames,                             options: { ...base, color: GRAY, align: 'left' } },
                            ];
                        })];
                        slR.addTable(tableRows, {
                            x: 0.3, y: 0.9, w: 12.7,
                            colW: [2.8, 2.2, 1.4, 6.3],
                            rowH: 0.3,
                            border: { type: 'solid', color: 'e2e8f0', pt: 0.5 },
                            autoPage: false,
                        });
                    }
                }
            }

            // ── SECTION : Coûts ───────────────────────────────────────────
            if (sections.includes('costs')) {
                const costs = store.getTaskCosts(project.id);
                const fmt = v => formatCurrency(v);

                const totalEstimated = costs.tasks.reduce((s, tc) => s + tc.cost, 0);
                const totalActual    = costs.tasks.reduce((s, tc) => s + (typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone), 0);
                const variance       = totalEstimated - totalActual;
                const pctConsumed    = totalEstimated > 0 ? Math.round((totalActual / totalEstimated) * 100) : 0;
                const varColor       = variance < 0 ? 'ef4444' : variance < totalEstimated * 0.1 ? 'f59e0b' : '10b981';

                const phaseMap = new Map();
                allTasks.filter(tk => tk.isPhase).forEach(ph => phaseMap.set(ph.id, ph));
                const grouped = new Map();
                costs.tasks.forEach(tc => {
                    const key = tc.task.parentId && phaseMap.has(tc.task.parentId) ? tc.task.parentId : '__none__';
                    if (!grouped.has(key)) grouped.set(key, { phase: key !== '__none__' ? phaseMap.get(key) : null, items: [] });
                    grouped.get(key).items.push(tc);
                });

                const slC = pptx.addSlide();
                addHeader(slC, 'Coûts');

                // KPI boxes
                const kpiDefs = [
                    { label: 'Coût estimé',   value: fmt(totalEstimated), color: AC },
                    { label: 'Coût réel',     value: fmt(totalActual),    color: '10b981' },
                    { label: 'Écart',         value: (-variance > 0 ? '+' : '') + fmt(-variance), color: varColor },
                    { label: 'Consommé',      value: `${pctConsumed}%`,   color: 'f59e0b' },
                ];
                kpiDefs.forEach((kpi, i) => {
                    const x = 0.4 + i * 3.15;
                    slC.addShape('rect', { x, y: 0.9, w: 2.9, h: 1.4, fill: { color: 'f8fafc' }, line: { color: 'e2e8f0', pt: 1 } });
                    slC.addShape('rect', { x, y: 0.9, w: 2.9, h: 0.08, fill: { color: kpi.color } });
                    slC.addText(kpi.value, { x, y: 1.1, w: 2.9, h: 0.7, fontSize: 24, bold: true, color: kpi.color, align: 'center', fontFace: ff });
                    slC.addText(kpi.label, { x, y: 1.9, w: 2.9, h: 0.3, fontSize: 10, color: GRAY, align: 'center', fontFace: ff });
                });

                // Cost table
                const hOpts = { bold: true, color: 'FFFFFF', fill: { color: AC }, valign: 'middle', fontSize: 9, fontFace: ff };
                const costHdr = [
                    { text: 'Tâche',          options: { ...hOpts, align: 'left'   } },
                    { text: 'Ressource(s)',    options: { ...hOpts, align: 'left'   } },
                    { text: 'Durée',          options: { ...hOpts, align: 'center' } },
                    { text: 'Coût fixe',      options: { ...hOpts, align: 'right'  } },
                    { text: 'Coût estimé',    options: { ...hOpts, align: 'right'  } },
                    { text: 'Coût réel',      options: { ...hOpts, align: 'right'  } },
                    { text: 'Écart',          options: { ...hOpts, align: 'right'  } },
                ];
                const costRows = [costHdr];
                for (const [, group] of grouped) {
                    if (group.phase) {
                        const gEst    = group.items.reduce((s, tc) => s + tc.cost, 0);
                        const gActual = group.items.reduce((s, tc) => s + (typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone), 0);
                        const gFixed  = group.items.reduce((s, tc) => s + (tc.fixedCost || 0), 0);
                        const gVar    = gEst - gActual;
                        const gVC     = gVar < 0 ? 'ef4444' : gVar < gEst * 0.1 ? 'f59e0b' : '10b981';
                        const ph = { bold: true, color: DARK, fill: { color: 'e2e8f0' }, fontSize: 9, fontFace: ff };
                        costRows.push([
                            { text: group.phase.name, options: { ...ph, align: 'left' } },
                            { text: '',               options: ph },
                            { text: '',               options: ph },
                            { text: gFixed > 0 ? fmt(gFixed) : '—', options: { ...ph, align: 'right' } },
                            { text: fmt(gEst),        options: { ...ph, align: 'right' } },
                            { text: fmt(gActual),     options: { ...ph, align: 'right' } },
                            { text: (-gVar > 0 ? '+' : '') + fmt(-gVar), options: { ...ph, color: gVC, align: 'right' } },
                        ]);
                    }
                    group.items.forEach(tc => {
                        const resNames = tc.assignedResources.map(r => r.name).join(', ') || '—';
                        const actual   = typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone;
                        const ecart    = tc.cost - actual;
                        const eC       = ecart < 0 ? 'ef4444' : ecart < tc.cost * 0.1 ? 'f59e0b' : '10b981';
                        const base = { fontSize: 9, fontFace: ff };
                        const indent = group.phase ? '   ' : '';
                        costRows.push([
                            { text: indent + tc.task.name,                      options: { ...base, color: DARK, align: 'left' } },
                            { text: resNames,                                    options: { ...base, color: GRAY, align: 'left' } },
                            { text: `${tc.durationDays} j`,                     options: { ...base, color: GRAY, align: 'center' } },
                            { text: tc.fixedCost > 0 ? fmt(tc.fixedCost) : '—', options: { ...base, color: GRAY, align: 'right' } },
                            { text: fmt(tc.cost),                               options: { ...base, color: DARK, bold: true, align: 'right' } },
                            { text: fmt(actual),                                options: { ...base, color: DARK, align: 'right' } },
                            { text: (-ecart > 0 ? '+' : '') + fmt(-ecart),      options: { ...base, color: eC, bold: true, align: 'right' } },
                        ]);
                    });
                }
                // Total row
                costRows.push([
                    { text: 'Total', options: { bold: true, color: DARK, fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff, align: 'left' } },
                    { text: '',      options: { fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff } },
                    { text: '',      options: { fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff } },
                    { text: '',      options: { fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff } },
                    { text: fmt(totalEstimated), options: { bold: true, color: DARK, fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff, align: 'right' } },
                    { text: fmt(totalActual),    options: { bold: true, color: DARK, fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff, align: 'right' } },
                    { text: (-variance > 0 ? '+' : '') + fmt(-variance), options: { bold: true, color: varColor, fill: { color: 'f1f5f9' }, fontSize: 9, fontFace: ff, align: 'right' } },
                ]);

                slC.addTable(costRows, {
                    x: 0.3, y: 2.45, w: 12.7,
                    colW: [3.2, 2.4, 0.9, 1.4, 1.6, 1.6, 1.6],
                    rowH: 0.26,
                    border: { type: 'solid', color: 'e2e8f0', pt: 0.5 },
                    autoPage: true,
                });
            }

            await pptx.writeFile({ fileName: `${project.name}.pptx` });
            this._showToast(t('toast.pptReady'), 'success');
        } catch (err) {
            console.error('[export PPT]', err);
            this._showToast(t('toast.pptError'), 'error');
        }
    }

    _showPDFExportDialog(mode = 'pdf') {
        const existing = document.getElementById('pdfExportDialog');
        if (existing) existing.remove();

        // Compute default date range from project tasks
        const range = store.getTimelineRange();
        const project = store.getActiveProject();
        const defaultStart = project?.startDate || formatDateISO(range.start);
        const defaultEnd = project?.endDate || formatDateISO(range.end);

        const overlay = document.createElement('div');
        overlay.id = 'pdfExportDialog';
        overlay.className = 'pdf-export-overlay';

        const dialog = document.createElement('div');
        dialog.className = 'pdf-export-dialog';
        /* SE DECLARER MODALE, comme toute fenetre a voile le doit. La garde
           des raccourcis (modaleOuverte()) et le piege a focus generique de
           _bindKeyboardShortcuts() ne connaissent que `aria-modal="true"` :
           sans cette declaration, fenetre ouverte et focus sur son bouton de
           generation, Suppr proposait de supprimer la selection
           d'arriere-plan, « ? » ouvrait l'aide par-dessus, et Tab sortait
           vers la page masquee. */
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'pdfExportTitle');

        dialog.innerHTML = `
            <div class="pdf-export-header">
                <h3 id="pdfExportTitle">${mode === 'ppt' ? 'Export PowerPoint' : 'Export PDF'}</h3>
                <button class="pdf-export-close" aria-label="Fermer">&times;</button>
            </div>
            <p class="pdf-export-desc">${t('pdf.dialog.desc')}</p>
            <div class="pdf-export-options">
                <label class="pdf-export-option">
                    <input type="checkbox" value="table" checked>
                    <span class="pdf-export-option-icon">☰</span>
                    <div>
                        <div class="pdf-export-option-label">${t('pdf.dialog.table.label')}</div>
                        <div class="pdf-export-option-desc">${t('pdf.dialog.table.desc')}</div>
                    </div>
                </label>
                <label class="pdf-export-option">
                    <input type="checkbox" value="timeline" checked>
                    <span class="pdf-export-option-icon">▸</span>
                    <div>
                        <div class="pdf-export-option-label">Timeline (Gantt)</div>
                        <div class="pdf-export-option-desc">${t('pdf.dialog.timeline.desc')}</div>
                    </div>
                </label>
                <label class="pdf-export-option">
                    <input type="checkbox" value="resources" checked>
                    <span class="pdf-export-option-icon">👤</span>
                    <div>
                        <div class="pdf-export-option-label">${t('pdf.dialog.resources.label')}</div>
                        <div class="pdf-export-option-desc">${t('pdf.dialog.resources.desc')}</div>
                    </div>
                </label>
                <label class="pdf-export-option">
                    <input type="checkbox" value="costs" checked>
                    <span class="pdf-export-option-icon">€</span>
                    <div>
                        <div class="pdf-export-option-label">Coûts</div>
                        <div class="pdf-export-option-desc">Tableau des coûts estimés, réels et écarts par tâche.</div>
                    </div>
                </label>${mode === 'ppt' ? '' : `
                <label class="pdf-export-option">
                    <input type="checkbox" value="dcma">
                    <span class="pdf-export-option-icon">✓</span>
                    <div>
                        <div class="pdf-export-option-label">${escapeHtml(t('pdf.dialog.dcma.label'))}</div>
                        <div class="pdf-export-option-desc">${escapeHtml(t('pdf.dialog.dcma.desc'))}</div>
                    </div>
                </label>
                <label class="pdf-export-option">
                    <input type="checkbox" value="wbs">
                    <span class="pdf-export-option-icon">✓</span>
                    <div>
                        <div class="pdf-export-option-label">${escapeHtml(t('pdf.dialog.wbs.label'))}</div>
                        <div class="pdf-export-option-desc">${escapeHtml(t('pdf.dialog.wbs.desc'))}</div>
                    </div>
                </label>
                <label class="pdf-export-option">
                    <input type="checkbox" value="obs">
                    <span class="pdf-export-option-icon">✓</span>
                    <div>
                        <div class="pdf-export-option-label">${escapeHtml(t('pdf.dialog.obs.label'))}</div>
                        <div class="pdf-export-option-desc">${escapeHtml(t('pdf.dialog.obs.desc'))}</div>
                    </div>
                </label>`}
            </div>
            <div class="pdf-export-date-section" id="pdfDateSection">
                <div class="pdf-export-date-label">${t('pdf.dialog.dateLabel')}</div>
                <div class="pdf-export-date-row">
                    <label class="pdf-export-date-field">
                        <span>${t('pdf.dialog.from')}</span>
                        <input type="date" id="pdfDateStart" class="input" value="${defaultStart}">
                    </label>
                    <span class="pdf-export-date-arrow">→</span>
                    <label class="pdf-export-date-field">
                        <span>${t('pdf.dialog.to')}</span>
                        <input type="date" id="pdfDateEnd" class="input" value="${defaultEnd}">
                    </label>
                </div>
            </div>
            <div class="pdf-export-actions">
                <button class="btn btn-secondary pdf-export-cancel">${t('pdf.dialog.cancel')}</button>
                <button class="btn btn-primary pdf-export-confirm">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M6 9l6 6 6-6"/></svg>
                    ${mode === 'ppt' ? t('ppt.dialog.generate') : t('pdf.dialog.generate')}
                </button>
            </div>`;

        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        // Show/hide date section based on timeline checkbox
        const timelineCb = dialog.querySelector('input[value="timeline"]');
        const dateSection = dialog.querySelector('#pdfDateSection');
        const updateDateVisibility = () => {
            dateSection.style.display = timelineCb.checked ? '' : 'none';
        };
        updateDateVisibility();
        timelineCb.addEventListener('change', updateDateVisibility);

        // Close handlers
        const close = () => overlay.remove();
        overlay.querySelector('.pdf-export-close').addEventListener('click', close);
        overlay.querySelector('.pdf-export-cancel').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

        // Confirm handler
        overlay.querySelector('.pdf-export-confirm').addEventListener('click', () => {
            const checks = overlay.querySelectorAll('.pdf-export-options input[type="checkbox"]');
            const sections = [];
            checks.forEach(cb => { if (cb.checked) sections.push(cb.value); });
            if (sections.length === 0) {
                this._showToast(t('toast.selectAtLeastOneView'), 'warning');
                return;
            }
            const tlStart = document.getElementById('pdfDateStart').value;
            const tlEnd = document.getElementById('pdfDateEnd').value;
            close();
            if (mode === 'ppt') this._exportPPT(sections, tlStart, tlEnd);
            else this._exportPDF(sections, tlStart, tlEnd);
        });

        setTimeout(() => dialog.querySelector('.pdf-export-confirm').focus(), 50);
    }

    _exportPDF(sections = ['table'], tlStart, tlEnd) {
        const project = store.getActiveProject();
        const tasks = store.getTasks();
        const resources = store.getResources();

        const statusLabels = { todo: t('task.status.todo'), in_progress: t('task.status.inProgress'), done: t('task.status.done') };
        const priorityLabels = { high: t('task.priority.high'), medium: t('task.priority.medium'), low: t('task.priority.low') };
        const stats = store.getProjectStats();

        let html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escapeHtml(project.name)}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;color-adjust:exact}
body{font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;font-size:11px;color:#1e293b;padding:30px}
h1{font-size:20px;margin-bottom:4px;color:#6366F1}
h2{font-size:15px;color:#1e293b;margin:24px 0 10px;padding-bottom:6px;border-bottom:2px solid #6366F1}
.subtitle{color:#64748b;font-size:12px;margin-bottom:20px}
.stats{display:flex;gap:20px;margin-bottom:20px;padding:12px;background:#f8fafc;border-radius:6px}
.stat{text-align:center;flex:1}.stat-val{font-size:18px;font-weight:700;color:#6366F1}.stat-lbl{color:#64748b;font-size:10px}
table{width:100%;border-collapse:collapse;margin-bottom:20px}
th{background:#f1f5f9;padding:6px 8px;text-align:left;font-size:10px;text-transform:uppercase;border-bottom:2px solid #e2e8f0;color:#64748b}
td{padding:6px 8px;border-bottom:1px solid #f1f5f9;font-size:11px}
tr:nth-child(even){background:#fafbfc}
tr{page-break-inside:avoid;break-inside:avoid}
thead{display:table-header-group}
.phase-row{background:#f1f5f9;font-weight:600}
.badge{padding:1px 6px;border-radius:10px;font-size:9px;font-weight:500}
.badge-high{background:#fef2f2;color:#ef4444}.badge-medium{background:#fffbeb;color:#f59e0b}.badge-low{background:#f0fdf4;color:#10b981}
.badge-done{background:#f0fdf4;color:#10b981}.badge-in_progress{background:#eff6ff;color:#3b82f6}.badge-todo{background:#f8fafc;color:#64748b}
.progress-bar{width:60px;height:6px;background:#e2e8f0;border-radius:3px;display:inline-block;vertical-align:middle}
.progress-fill{height:100%;border-radius:3px;background:#6366F1}
.footer{margin-top:20px;text-align:center;color:#94a3b8;font-size:9px;border-top:1px solid #e2e8f0;padding-top:10px}
.gantt-section{margin-bottom:20px;width:100%}
.gantt-tl-header{display:flex;border-bottom:2px solid #e2e8f0;font-size:9px;color:#64748b;text-transform:uppercase;font-weight:600}
.gantt-tl-track-header{flex:1;display:flex;min-width:0}
.gantt-tl-track-header div{padding:4px 0;text-align:center;border-left:1px solid #e2e8f0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gantt-tl-row{display:flex;align-items:center;height:32px;border-bottom:1px solid #f8fafc;page-break-inside:avoid;break-inside:avoid}
.gantt-tl-row:nth-child(even){background:#fafbfc}
.gantt-tl-label{width:180px;min-width:180px;max-width:180px;flex-shrink:0;font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:8px;color:#1e293b}
.gantt-tl-label.phase{font-weight:600;color:#6366F1}
.gantt-tl-track{flex:1;position:relative;height:24px;min-width:0}
.gantt-tl-bar{position:absolute;height:18px;border-radius:4px;top:3px;display:flex;align-items:center;padding:0 6px;font-size:8px;color:#fff;font-weight:500;overflow:hidden;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,0.1)}
.gantt-tl-phase{position:absolute;height:8px;border-radius:2px;top:8px;opacity:0.7}
.gantt-tl-phase::before,.gantt-tl-phase::after{content:'';position:absolute;bottom:0;width:6px;height:10px;background:inherit;clip-path:polygon(0 0,100% 0,50% 100%)}
.gantt-tl-phase::before{left:0}.gantt-tl-phase::after{right:0}
.gantt-tl-milestone{position:absolute;width:14px;height:14px;top:5px;transform:rotate(45deg);border-radius:2px;box-shadow:0 1px 2px rgba(0,0,0,0.15)}
.resource-section{display:flex;flex-wrap:wrap;gap:16px;margin-bottom:20px}
.res-card{border:1px solid #e2e8f0;border-radius:8px;padding:12px;width:calc(50% - 8px);box-sizing:border-box;page-break-inside:avoid;break-inside:avoid}
.res-header{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.res-avatar{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:600;flex-shrink:0}
.res-name{font-weight:600;font-size:12px}.res-role{font-size:10px;color:#64748b}
.res-workload{height:6px;background:#e2e8f0;border-radius:3px;margin:6px 0;overflow:hidden}
.res-workload-fill{height:100%;border-radius:3px}
.res-workload-label{font-size:9px;color:#64748b;margin-bottom:6px}
.res-task{font-size:10px;padding:3px 0;border-top:1px solid #f1f5f9;display:flex;justify-content:space-between}
.res-task-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.res-task-dates{color:#64748b;white-space:nowrap;margin-left:8px}
@media print{body{padding:15px}@page{margin:10mm;size:landscape}*{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important;color-adjust:exact !important}}
.page-break{page-break-before:always}
</style></head><body>
<h1>${escapeHtml(project.name)}</h1>
<div class="subtitle">${escapeHtml(project.description) || t('pdf.exportedOn', { date: new Date().toLocaleDateString() })}</div>
<div class="stats">
<div class="stat"><div class="stat-val">${stats.totalTasks}</div><div class="stat-lbl">${t('pdf.stats.tasks')}</div></div>
<div class="stat"><div class="stat-val">${stats.progress}%</div><div class="stat-lbl">${t('pdf.stats.progress')}</div></div>
<div class="stat"><div class="stat-val">${stats.daysRemaining}</div><div class="stat-lbl">${t('pdf.stats.daysRemaining')}</div></div>
<div class="stat"><div class="stat-val">${stats.completedTasks}/${stats.totalTasks}</div><div class="stat-lbl">${t('pdf.stats.done')}</div></div>
</div>`;

        // ---- TABLE SECTION ----
        if (sections.includes('table')) {
            html += `<h2>${t('pdf.table.title')}</h2>`;
            /* Code WBS en première colonne (F1), phases comprises. */
            const codesWbs = store.getWbs().codes;
            html += `<table><thead><tr><th>${t('pdf.table.wbs')}</th><th>${t('pdf.table.task')}</th><th>${t('pdf.table.start')}</th><th>${t('pdf.table.end')}</th><th>${t('pdf.table.assignees')}</th><th>${t('pdf.table.status')}</th><th>${t('pdf.table.priority')}</th><th>${t('pdf.table.progress')}</th></tr></thead><tbody>`;
            this._parcoursExport().forEach(({ task }) => {
                const code = escapeHtml(codesWbs.get(task.id) || '');
                html += task.isPhase
                    ? `<tr class="phase-row"><td>${code}</td><td colspan="7">${escapeHtml(task.name)} (${task.progress}%)</td></tr>`
                    : this._pdfTaskRow(task, resources, statusLabels, priorityLabels, code);
            });
            html += `</tbody></table>`;
        }

        // ---- TIMELINE SECTION ----
        if (sections.includes('timeline')) {
            if (sections.includes('table')) html += `<div class="page-break"></div>`;
            html += this._pdfTimelineSection(tasks, resources, tlStart, tlEnd);
        }

        // ---- RESOURCES SECTION ----
        if (sections.includes('resources')) {
            if (sections.includes('table') || sections.includes('timeline')) html += `<div class="page-break"></div>`;
            html += this._pdfResourceSection(tasks, resources, statusLabels);
        }

        if (sections.includes('costs')) {
            if (sections.length > 1) html += `<div class="page-break"></div>`;
            html += this._pdfCostsSection(project);
        }

        // ---- RAPPORT DCMA 14 POINTS ----
        if (sections.includes('dcma')) {
            if (sections.length > 1) html += `<div class="page-break"></div>`;
            html += this._pdfDcmaSection(project);
        }

        if (sections.includes('wbs')) {
            if (sections.length > 1) html += `<div class="page-break"></div>`;
            html += this._pdfWbsSection();
        }

        if (sections.includes('obs')) {
            if (sections.length > 1) html += `<div class="page-break"></div>`;
            html += this._pdfObsSection();
        }

        html += `<div class="footer">${t('pdf.footer', { name: escapeHtml(project.name), date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString() })}</div>
</body></html>`;

        const printWindow = window.open('', '_blank');
        printWindow.document.write(html);
        printWindow.document.close();
        printWindow.onload = () => { printWindow.print(); };
        this._showToast(t('toast.pdfPrintReady'), 'success');
    }

    /** Le rapport DCMA pour l'export PDF : la meme mise en forme que la
     *  fenetre (_dcmaPresentation), dans les styles du document imprime. */
    _pdfDcmaSection(project) {
        const pr = this._dcmaPresentation(project);
        const e = escapeHtml;
        const COULEURS = { ok: 'badge-done', alerte: 'badge-high', info: 'badge-in_progress', na: 'badge-todo', 'sans-objet': 'badge-todo' };
        let html = `<h2 class="dcma-pdf">${e(t('dcma.title'))}</h2>`;
        html += `<div class="subtitle">${e(t('dcma.intro'))}</div>`;
        html += `<table><tbody>${[
            ['dcma.dateEtat', pr.meta.dateEtat], ['dcma.echeance', pr.meta.echeance], ['dcma.calendrier', pr.meta.calendrier],
            ['dcma.baseline', pr.meta.baseline], ['dcma.perimetre', pr.meta.perimetre],
        ].map(([cle, v]) => `<tr><td>${e(t(cle))}</td><td>${e(v)}</td></tr>`).join('')}</tbody></table>`;
        html += `<table><thead><tr><th>${e(t('dcma.col.n'))}</th><th>${e(t('dcma.col.controle'))}</th><th>${e(t('dcma.col.valeur'))}</th><th>${e(t('dcma.col.seuil'))}</th><th>${e(t('dcma.col.etat'))}</th><th>${e(t('dcma.col.note'))}</th></tr></thead><tbody>`;
        html += pr.lignes.map(l => `<tr data-dcma-point="${l.n}"><td>${l.n}</td><td>${e(l.controle)}</td><td>${e(l.valeur)}</td><td>${e(l.seuil)}</td><td><span class="badge ${COULEURS[l.etat]}">${e(l.etatLibelle)}</span></td><td>${e(l.note)}</td></tr>`).join('');
        html += `</tbody></table>`;
        if (pr.anomalies.length) {
            html += `<h2>${e(t('dcma.anomalies'))}</h2><ul>${pr.anomalies.map(an => `<li>${e(an.texte)}</li>`).join('')}</ul>`;
        }
        if (pr.permis.length) {
            html += `<h2>${e(t('dcma.permis'))}</h2><div class="subtitle">${e(t('dcma.permisNote'))}</div><ul>${pr.permis.map(n => `<li>${e(n)}</li>`).join('')}</ul>`;
        }
        return html;
    }

    _pdfTimelineSection(tasks, resources, tlStart, tlEnd) {
        const range = store.getTimelineRange();
        /* range.start/range.end proviennent de store.getTimelineRange() —
           des chaines de date calendaire, pas des horodatages. */
        const start = tlStart ? parseISO(tlStart) : parseISO(range.start);
        const end = tlEnd ? parseISO(tlEnd) : parseISO(range.end);
        const DAY = 86400000;
        // End date is inclusive; use exclusive boundary for calculations
        const endExcl = new Date(end.getTime() + DAY);
        const totalDays = Math.max(1, Math.round((endExcl - start) / DAY));

        // Determine best time scale based on duration
        let scale;
        if (totalDays <= 45) scale = 'days';
        else if (totalDays <= 120) scale = 'weeks';
        else if (totalDays <= 730) scale = 'months';
        else scale = 'quarters';

        const fmtDate = (d) => d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
        const scaleLabels = { days: t('pdf.scale.days'), weeks: t('pdf.scale.weeks'), months: t('pdf.scale.months'), quarters: t('pdf.scale.quarters') };

        let html = `<h2>${t('pdf.timeline.title')}</h2>`;
        html += `<p style="font-size:10px;color:#64748b;margin-bottom:10px">${t('pdf.timeline.period', { start: fmtDate(start), end: fmtDate(end), scale: scaleLabels[scale] })}</p>`;

        // Build header columns based on scale
        const headerCols = [];
        if (scale === 'days') {
            const cursor = new Date(start);
            while (cursor < endExcl) {
                const nextDay = new Date(cursor.getTime() + DAY);
                const sliceEnd = nextDay > endExcl ? endExcl : nextDay;
                const pct = ((sliceEnd - cursor) / DAY / totalDays) * 100;
                const label = totalDays <= 14
                    ? cursor.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit' })
                    : String(cursor.getDate());
                headerCols.push({ pct, label });
                cursor.setTime(nextDay.getTime());
            }
        } else if (scale === 'weeks') {
            const cursor = new Date(start);
            while (cursor < endExcl) {
                let daysToMon = (8 - cursor.getDay()) % 7;
                if (daysToMon === 0) daysToMon = 7;
                const nextMonday = new Date(cursor.getTime() + daysToMon * DAY);
                const sliceEnd = nextMonday > endExcl ? endExcl : nextMonday;
                const daysSpan = Math.max(1, Math.round((sliceEnd - cursor) / DAY));
                const pct = (daysSpan / totalDays) * 100;
                const label = cursor.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
                headerCols.push({ pct, label });
                cursor.setTime(sliceEnd.getTime());
            }
        } else if (scale === 'months') {
            const mCur = new Date(start.getFullYear(), start.getMonth(), 1);
            while (mCur < endExcl) {
                const mStart = new Date(Math.max(mCur.getTime(), start.getTime()));
                const nextM = new Date(mCur.getFullYear(), mCur.getMonth() + 1, 1);
                const mEnd = new Date(Math.min(nextM.getTime(), endExcl.getTime()));
                const daysSpan = Math.max(1, Math.round((mEnd - mStart) / DAY));
                const pct = (daysSpan / totalDays) * 100;
                const label = mCur.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
                headerCols.push({ pct, label });
                mCur.setMonth(mCur.getMonth() + 1);
            }
        } else {
            const qCur = new Date(start.getFullYear(), Math.floor(start.getMonth() / 3) * 3, 1);
            while (qCur < endExcl) {
                const qStart = new Date(Math.max(qCur.getTime(), start.getTime()));
                const nextQ = new Date(qCur.getFullYear(), qCur.getMonth() + 3, 1);
                const qEnd = new Date(Math.min(nextQ.getTime(), endExcl.getTime()));
                const daysSpan = Math.max(1, Math.round((qEnd - qStart) / DAY));
                const pct = (daysSpan / totalDays) * 100;
                const qNum = Math.floor(qCur.getMonth() / 3) + 1;
                headerCols.push({ pct, label: `T${qNum} ${qCur.getFullYear()}` });
                qCur.setMonth(qCur.getMonth() + 3);
            }
        }

        // Build flat list of rows with indent info
        const flatRows = this._parcoursExport().map(({ task, niveau }) => ({ task, indent: niveau - 1 }));

        const estTrackPx = 860; // Approx track width in A4 landscape print
        const ROWS_PER_PAGE = 20; // Max rows per page to avoid overflow

        // Render header HTML for reuse
        const headerHtml = (() => {
            let h = `<div class="gantt-tl-header">`;
            h += `<div class="gantt-tl-label" style="padding-left:4px">Tâche</div>`;
            h += `<div class="gantt-tl-track-header">`;
            headerCols.forEach(col => {
                h += `<div style="width:${col.pct}%">${col.label}</div>`;
            });
            h += `</div></div>`;
            return h;
        })();

        const renderRow = (task, indent) => {
            const ts = parseISO(task.startDate);
            const te = parseISO(task.endDate);
            const visStart = new Date(Math.max(ts.getTime(), start.getTime()));
            const visEnd = new Date(Math.min(te.getTime() + DAY, endExcl.getTime()));

            let rowHtml = `<div class="gantt-tl-row">`;
            rowHtml += `<div class="gantt-tl-label${task.isPhase ? ' phase' : ''}" style="padding-left:${4 + indent * 16}px">${task.isPhase ? '▾ ' : (task.isMilestone ? '◆ ' : '')}${escapeHtml(task.name)}</div>`;
            rowHtml += `<div class="gantt-tl-track">`;

            if (visStart < endExcl && visEnd > start) {
                const leftPct = ((visStart - start) / DAY / totalDays) * 100;
                const widthPct = Math.min(100 - leftPct, Math.max(0.5, ((visEnd - visStart) / DAY / totalDays) * 100));
                const color = task.color || '#6366F1';

                if (task.isPhase) {
                    rowHtml += `<div class="gantt-tl-phase" style="left:${leftPct}%;width:${widthPct}%;background:${escapeHtml(color)}"></div>`;
                } else if (task.isMilestone) {
                    rowHtml += `<div class="gantt-tl-milestone" style="left:calc(${leftPct}% - 7px);background:${escapeHtml(color)}"></div>`;
                } else {
                    const approxPx = (widthPct / 100) * estTrackPx;
                    const barLabel = approxPx > 60
                        ? `${escapeHtml(task.name.substring(0, Math.floor(approxPx / 8)))} ${task.progress}%`
                        : (approxPx > 25 ? `${task.progress}%` : '');
                    rowHtml += `<div class="gantt-tl-bar" style="left:${leftPct}%;width:${widthPct}%;background:${escapeHtml(color)}">${barLabel}</div>`;
                }
            }

            rowHtml += `</div></div>`;
            return rowHtml;
        };

        // Paginate rows into chunks with repeated header
        for (let i = 0; i < flatRows.length; i += ROWS_PER_PAGE) {
            if (i > 0) html += `<div class="page-break"></div>`;
            html += `<div class="gantt-section">`;
            html += headerHtml;
            const chunk = flatRows.slice(i, i + ROWS_PER_PAGE);
            chunk.forEach(({ task, indent }) => {
                html += renderRow(task, indent);
            });
            html += `</div>`;
        }
        if (flatRows.length === 0) {
            html += `<div class="gantt-section">`;
            html += headerHtml;
            html += `</div>`;
        }
        return html;
    }

    _pdfCostsSection(project) {
        const costs = store.getTaskCosts(project.id);
        const allTasks = store.getTasks(project.id);
        const fmt = (v) => formatCurrency(v);

        const totalEstimated = costs.tasks.reduce((s, tc) => s + tc.cost, 0);
        const totalActual = costs.tasks.reduce((s, tc) => s + (typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone), 0);
        const variance = totalEstimated - totalActual;
        const pctConsumed = totalEstimated > 0 ? Math.round((totalActual / totalEstimated) * 100) : 0;
        const varianceColor = variance < 0 ? '#ef4444' : variance < totalEstimated * 0.1 ? '#f59e0b' : '#10b981';

        // Build phase map
        const phaseMap = new Map();
        allTasks.filter(t => t.isPhase).forEach(ph => phaseMap.set(ph.id, ph));

        // Group tasks by phase
        const grouped = new Map();
        costs.tasks.forEach(tc => {
            const key = tc.task.parentId && phaseMap.has(tc.task.parentId) ? tc.task.parentId : '__none__';
            if (!grouped.has(key)) grouped.set(key, { phase: key !== '__none__' ? phaseMap.get(key) : null, items: [] });
            grouped.get(key).items.push(tc);
        });

        let html = `<h2>Coûts</h2>`;

        // KPI summary boxes
        html += `<div style="display:flex;gap:16px;margin-bottom:16px;flex-wrap:wrap;">`;
        html += `<div style="flex:1;min-width:120px;padding:10px 14px;background:#f8fafc;border-radius:6px;border-left:3px solid #6366F1;">
            <div style="font-size:9px;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Coût estimé total</div>
            <div style="font-size:16px;font-weight:700;color:#6366F1;">${fmt(totalEstimated)}</div>
        </div>`;
        html += `<div style="flex:1;min-width:120px;padding:10px 14px;background:#f8fafc;border-radius:6px;border-left:3px solid #10b981;">
            <div style="font-size:9px;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Coût réel</div>
            <div style="font-size:16px;font-weight:700;color:#10b981;">${fmt(totalActual)}</div>
        </div>`;
        html += `<div style="flex:1;min-width:120px;padding:10px 14px;background:#f8fafc;border-radius:6px;border-left:3px solid ${varianceColor};">
            <div style="font-size:9px;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Écart</div>
            <div style="font-size:16px;font-weight:700;color:${varianceColor};">${-variance > 0 ? '+' : ''}${fmt(-variance)}</div>
        </div>`;
        html += `<div style="flex:1;min-width:120px;padding:10px 14px;background:#f8fafc;border-radius:6px;border-left:3px solid #f59e0b;">
            <div style="font-size:9px;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Consommé</div>
            <div style="font-size:16px;font-weight:700;color:#f59e0b;">${pctConsumed}%</div>
        </div>`;
        html += `</div>`;

        // Cost table
        html += `<table>
<thead><tr>
<th>Tâche</th>
<th>Ressource(s)</th>
<th style="text-align:center;">Durée</th>
<th style="text-align:right;">Coût fixe</th>
<th style="text-align:right;">Coût estimé</th>
<th style="text-align:right;">Coût réel</th>
<th style="text-align:right;">Écart</th>
</tr></thead><tbody>`;

        for (const [key, group] of grouped) {
            if (group.phase) {
                const gEst = group.items.reduce((s, tc) => s + tc.cost, 0);
                const gActual = group.items.reduce((s, tc) => s + (typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone), 0);
                const gFixed = group.items.reduce((s, tc) => s + (tc.fixedCost || 0), 0);
                const gVar = gEst - gActual;
                const gVarColor = gVar < 0 ? '#ef4444' : gVar < gEst * 0.1 ? '#f59e0b' : '#10b981';
                html += `<tr class="phase-row">
<td colspan="3">${escapeHtml(group.phase.name)} <span style="font-weight:400;font-size:9px;color:#64748b;">(${group.items.length} tâche${group.items.length !== 1 ? 's' : ''})</span></td>
<td style="text-align:right;">${gFixed > 0 ? fmt(gFixed) : '—'}</td>
<td style="text-align:right;">${fmt(gEst)}</td>
<td style="text-align:right;">${fmt(gActual)}</td>
<td style="text-align:right;color:${gVarColor};">${-gVar > 0 ? '+' : ''}${fmt(-gVar)}</td>
</tr>`;
            }

            group.items.forEach(tc => {
                const resNames = tc.assignedResources.map(r => r.name).join(', ') || '—';
                const actual = typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone;
                const ecart = tc.cost - actual;
                const ecartColor = ecart < 0 ? '#ef4444' : ecart < tc.cost * 0.1 ? '#f59e0b' : '#10b981';
                const indent = group.phase ? '&nbsp;&nbsp;&nbsp;' : '';
                html += `<tr>
<td>${indent}${escapeHtml(tc.task.name)}</td>
<td>${escapeHtml(resNames)}</td>
<td style="text-align:center;">${tc.durationDays} j</td>
<td style="text-align:right;">${tc.fixedCost > 0 ? fmt(tc.fixedCost) : '—'}</td>
<td style="text-align:right;font-weight:600;">${fmt(tc.cost)}</td>
<td style="text-align:right;">${fmt(actual)}</td>
<td style="text-align:right;color:${ecartColor};font-weight:500;">${-ecart > 0 ? '+' : ''}${fmt(-ecart)}</td>
</tr>`;
            });
        }

        // Total row
        html += `<tr style="background:#f1f5f9;font-weight:700;border-top:2px solid #e2e8f0;">
<td colspan="4">Total</td>
<td style="text-align:right;">${fmt(totalEstimated)}</td>
<td style="text-align:right;">${fmt(totalActual)}</td>
<td style="text-align:right;color:${varianceColor};">${-variance > 0 ? '+' : ''}${fmt(-variance)}</td>
</tr>`;

        html += `</tbody></table>`;
        return html;
    }

    _pdfResourceSection(tasks, resources, statusLabels) {
        const nonPhaseTasks = tasks.filter(t => !t.isPhase);

        // Only show resources actually assigned to a task in this project
        const projectResources = resources.filter(r =>
            nonPhaseTasks.some(t => (t.assignees || []).includes(r.id) || t.assignee === r.id)
        );

        if (projectResources.length === 0) {
            return `<h2>Ressources</h2><p style="color:#94a3b8;font-size:11px">Aucune ressource assignée à ce projet.</p>`;
        }

        let html = `<h2>Ressources</h2><div class="resource-section">`;

        projectResources.forEach(resource => {
            const assignedTasks = nonPhaseTasks.filter(t =>
                (t.assignees || []).includes(resource.id) || t.assignee === resource.id
            );
            const workload = this._calculateResourceWorkload(resource, assignedTasks);
            const fillColor = workload.percent > 100 ? '#ef4444' : workload.percent > 80 ? '#f59e0b' : '#6366F1';

            html += `<div class="res-card">`;
            html += `<div class="res-header">`;
            html += `<div class="res-avatar" style="background:${escapeHtml(resource.color)}">${escapeHtml(resource.avatar)}</div>`;
            html += `<div><div class="res-name">${escapeHtml(resource.name)}</div><div class="res-role">${escapeHtml(resource.role) || ''}</div></div>`;
            html += `<div style="margin-left:auto;font-size:10px;color:#64748b">${assignedTasks.length} tâche${assignedTasks.length !== 1 ? 's' : ''}</div>`;
            html += `</div>`;

            html += `<div class="res-workload-label">${t('pdf.resources.workload', { percent: workload.percent })}${workload.percent > 100 ? ' ⚠' : ''}</div>`;
            html += `<div class="res-workload"><div class="res-workload-fill" style="width:${Math.min(workload.percent, 100)}%;background:${fillColor}"></div></div>`;

            if (assignedTasks.length > 0) {
                assignedTasks.sort((a, b) => parseISO(a.startDate) - parseISO(b.startDate)).forEach(task => {
                    html += `<div class="res-task">`;
                    html += `<span class="res-task-name"><span class="badge badge-${task.status}">${statusLabels[task.status] || task.status}</span> ${escapeHtml(task.name)}</span>`;
                    html += `<span class="res-task-dates">${formatDateDisplay(task.startDate)} → ${formatDateDisplay(task.endDate)}</span>`;
                    html += `</div>`;
                });
            } else {
                html += `<div class="res-task" style="color:#94a3b8">Aucune tâche assignée</div>`;
            }
            html += `</div>`;
        });

        html += `</div>`;
        return html;
    }

    /** Organigramme WBS imprimé : les données de la vue (_wbsPresentation),
     *  arbre entièrement déplié, rendues en chaîne. CHAQUE texte passe par
     *  escapeHtml, attributs compris : un nom de tâche n'est jamais du
     *  HTML. Styles en ligne, couleurs claires, une boîte jamais coupée. */
    _pdfWbsSection() {
        const e = escapeHtml;
        const pr = this._wbsPresentation();
        const boite = (n) => `<li class="wbs-pdf-noeud" data-wbs-code="${e(n.code)}">` +
            `<div class="wbs-pdf-boite" style="border-left-color:${e(n.couleur || '#64748B')}">` +
            `<div class="wbs-pdf-code">${e(n.code)}</div>` +
            `<div class="wbs-pdf-nom" title="${e(n.nom)}">${e(n.nom)}</div>` +
            (n.responsable ? `<div class="wbs-pdf-ligne wbs-pdf-responsable">${e(n.responsable)}</div>` : '') +
            `<div class="wbs-pdf-ligne">${e(n.dates)}</div>` +
            `<div class="wbs-pdf-ligne">${e(n.etat)}</div></div>` +
            (n.enfants.length ? `<ul class="wbs-pdf-groupe">${n.enfants.map(boite).join('')}</ul>` : '') +
            `</li>`;
        return `<h2>${e(t('pdf.wbs.title'))}</h2>
<style>
.wbs-pdf { list-style:none; margin:0; padding:0; display:flex; flex-wrap:wrap; gap:12px; align-items:flex-start; }
.wbs-pdf-groupe { list-style:none; margin:0 0 0 7px; padding:0 0 0 8px; border-left:1px solid #CBD5E1; }
.wbs-pdf-groupe > .wbs-pdf-noeud { margin-top:6px; }
.wbs-pdf-boite { width:160px; box-sizing:border-box; padding:6px 8px; border:1px solid #CBD5E1; border-left:3px solid #64748B; border-radius:6px; background:#fff; break-inside:avoid; page-break-inside:avoid; }
.wbs-pdf-code { font-size:9px; color:#64748B; }
.wbs-pdf-nom { font-size:11px; font-weight:600; color:#1E293B; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.wbs-pdf-ligne { font-size:9px; color:#64748B; }
</style>
<p class="wbs-pdf-projet"><strong>${e(pr.projet.nom)}</strong> — ${e(pr.projet.avancement)}</p>
<ul class="wbs-pdf">${pr.racines.map(boite).join('')}</ul>`;
    }

    /** Organigramme OBS imprimé : les données de l'onglet
     *  (_obsPresentation), dans le même ordre, toutes les boîtes dépliées.
     *  Une boîte par responsable, nom et résumé, puis ses tâches : code
     *  WBS, nom, dates, état. CHAQUE texte passe par escapeHtml, attributs
     *  compris : un nom n'est jamais du HTML. Styles en ligne, couleurs
     *  claires, une boîte jamais coupée. */
    _pdfObsSection() {
        const e = escapeHtml;
        const obs = this._obsPresentation();
        const tache = (n) => `<li class="obs-pdf-tache" data-wbs-code="${e(n.code)}">` +
            `<span class="obs-pdf-code">${e(n.code)}</span> ` +
            `<span class="obs-pdf-tache-nom" title="${e(n.nom)}">${e(n.nom)}</span>` +
            `<div class="obs-pdf-ligne">${e(n.dates)} · ${e(n.etat)}</div></li>`;
        const groupe = (g) => `<li class="obs-pdf-groupe${g.sans ? ' obs-pdf-sans' : ''}" data-obs-cle="${e(g.cle)}">` +
            `<div class="obs-pdf-boite"><div class="obs-pdf-nom" title="${e(g.nom)}">${e(g.nom)}</div>` +
            `<div class="obs-pdf-resume">${e(g.resume)}</div></div>` +
            `<ul class="obs-pdf-taches">${g.taches.map(tache).join('')}</ul></li>`;
        return `<h2>${e(t('pdf.obs.title'))}</h2>
<style>
.obs-pdf { list-style:none; margin:0; padding:0; display:flex; flex-wrap:wrap; gap:12px; align-items:flex-start; }
.obs-pdf-groupe { width:180px; break-inside:avoid; page-break-inside:avoid; }
.obs-pdf-boite { box-sizing:border-box; padding:6px 8px; border:1px solid #CBD5E1; border-left:3px solid #6366F1; border-radius:6px; background:#fff; }
.obs-pdf-sans .obs-pdf-boite { border-left-color:#94A3B8; border-style:dashed; }
.obs-pdf-nom { font-size:11px; font-weight:600; color:#1E293B; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.obs-pdf-resume { font-size:9px; color:#64748B; }
.obs-pdf-taches { list-style:none; margin:0 0 0 7px; padding:0 0 0 8px; border-left:1px solid #CBD5E1; }
.obs-pdf-tache { margin-top:4px; font-size:10px; color:#1E293B; }
.obs-pdf-code { font-size:9px; color:#64748B; }
.obs-pdf-ligne { font-size:9px; color:#64748B; }
</style>
<p class="obs-pdf-projet"><strong>${e(obs.projet.nom)}</strong> — ${e(obs.projet.avancement)}</p>
<ul class="obs-pdf">${obs.groupes.map(groupe).join('')}</ul>`;
    }

    _pdfTaskRow(task, resources, statusLabels, priorityLabels, code = '') {
        const assignees = (task.assignees || []).map(id => {
            const r = resources.find(r => r.id === id);
            return r ? r.name : '';
        }).filter(Boolean).join(', ');
        return `<tr>
<td>${code}</td>
<td>&nbsp;&nbsp;${escapeHtml(task.name)}</td>
<td>${formatDateDisplay(task.startDate)}</td>
<td>${formatDateDisplay(task.endDate)}</td>
<td>${escapeHtml(assignees) || '—'}</td>
<td><span class="badge badge-${task.status}">${statusLabels[task.status] || task.status}</span></td>
<td><span class="badge badge-${task.priority}">${priorityLabels[task.priority] || task.priority}</span></td>
<td><div class="progress-bar"><div class="progress-fill" style="width:${task.progress}%"></div></div> ${task.progress}%</td>
</tr>`;
    }

    _downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    /* ---- Search ---- */

    _bindSearch() {
        const searchInput = $('#searchInput');
        if (!searchInput) return;

        searchInput.addEventListener('input', debounce((e) => {
            this._filters.search = e.target.value.toLowerCase().trim();
            this._refreshCurrentView();
        }, 200));
    }

    /* ---- Mobile Nav ---- */

    _bindMobileNav() {
        $$('.mobile-nav-item').forEach(item => {
            item.addEventListener('click', () => {
                const view = item.dataset.view;
                if (!view) return;
                this._switchView(view);

                // Sync desktop tabs
                $$('.tab[role="tab"]').forEach(tab => {
                    tab.classList.toggle('active', tab.dataset.view === view);
                    tab.setAttribute('aria-selected', tab.dataset.view === view ? 'true' : 'false');
                });
            });
        });
    }

    /* ---- Zoom Controls ---- */

    _bindZoomControls() {
        const zoomBtns = $$('.zoom-btn[data-zoom]');

        // Sync UI buttons with the actual zoom level stored in settings
        const currentLevel = ganttRenderer.zoomLevel;
        zoomBtns.forEach(b => b.classList.toggle('active', b.dataset.zoom === currentLevel));
        const label = $('.zoom-label');
        if (label) {
            label.textContent = t(ganttRenderer.zoomConfig[currentLevel]?.labelKey || '');
        }

        zoomBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const level = btn.dataset.zoom;
                ganttRenderer.setZoom(level);
                ganttRenderer.render();
                ganttRenderer.scrollToToday();

                // Update active state
                zoomBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                // Update label
                const lbl = $('.zoom-label');
                if (lbl) {
                    lbl.textContent = t(ganttRenderer.zoomConfig[level]?.labelKey || '');
                }
            });
        });
    }

    _handlePinchZoom(direction) {
        const levels = ['quarter', 'month', 'week', 'day'];
        const current = levels.indexOf(ganttRenderer.zoomLevel);
        const next = direction === 'in'
            ? Math.min(current + 1, levels.length - 1)
            : Math.max(current - 1, 0);
        if (next === current) return;
        const level = levels[next];
        ganttRenderer.setZoom(level);
        ganttRenderer.render();
        ganttRenderer.scrollToToday();
        // Update zoom UI
        $$('.zoom-btn[data-zoom]').forEach(b => b.classList.toggle('active', b.dataset.zoom === level));
        const label = $('.zoom-label');
        if (label) label.textContent = t(ganttRenderer.zoomConfig[level]?.labelKey || '');
    }

    /* ---- Keyboard Shortcuts ---- */

    _bindKeyboardShortcuts() {
        const _prevent = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

        /* Un raccourci de l'application ne doit pas se substituer a l'edition
           de texte. Ctrl+Z, Ctrl+Y et Ctrl+A ont un sens NATIF dans un champ
           de saisie — annuler la frappe, la retablir, tout selectionner — et
           _prevent() supprime ce sens en meme temps qu'il le detourne : ni le
           comportement du navigateur, ni rien d'inoffensif.

           La definition est celle que les branches Suppr et 1/2/3 posaient
           deja chacune de leur cote ; elle est ici factorisee pour qu'il n'y
           en ait qu'une, et que les prochaines branches en heritent.

           Elle doit se trouver DANS ce gestionnaire : le champ de recherche
           de projets tente de s'en proteger par un `keydown → stopPropagation`
           qui reste sans effet, puisque ce gestionnaire-ci est pose en phase
           de CAPTURE et s'execute avant celui du champ. */
        const saisieDeTexte = () => {
            const el = document.activeElement;
            return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
        };

        /* Une fenetre modale est-elle affichee ? La question est posee aux
           elements qui le declarent EUX-MEMES — `aria-modal="true"` — et non
           a une liste de noms de classes, parce que l'application en emploie
           trois familles fermees de trois facons differentes :
           `.modal-overlay` masquee par `visibility`, `.cloud-modal-overlay`
           creee puis retiree du DOM, `.share-modal-overlay` masquee par
           `display`. Une enumeration de classes serait juste aujourd'hui et
           fausse a la prochaine fenetre ajoutee.

           checkVisibility() couvre les trois cas, A CONDITION de lui demander
           de tenir compte de `visibility` : par defaut il ne regarde que
           `display`, et laisserait donc passer la famille la plus courante. */
        const modaleOuverte = () => Array.from(
            document.querySelectorAll('[aria-modal="true"]')
        ).some(el => el.checkVisibility({ visibilityProperty: true }));

        /* La fenetre modale actuellement affichee, ou null. Meme question
           que modaleOuverte(), mais on veut l'element : c'est la racine du
           piege a focus ci-dessous. */
        const modaleAffichee = () => Array.from(
            document.querySelectorAll('[aria-modal="true"]')
        ).find(el => el.checkVisibility({ visibilityProperty: true })) || null;

        /* PIEGE A FOCUS GENERIQUE, ADOSSE A LA MEME CONVENTION.
           `aria-modal="true"` promet que rien au dehors n'est atteignable —
           c'est ce que dit deja le commentaire de Ctrl+F ci-dessous. Seules
           les fenetres de PIEGES_PROPRES ci-dessous (task-modal.js,
           settings-panel.js) tiennent cette promesse par elles-memes ;
           toutes les autres qui la declarent s'en remettent au piege
           generique — sans lui, Tab sortait vers la page masquee. Pas de
           decompte ni de liste ici : l'un et l'autre seraient faux a la
           prochaine fenetre declaree.

           GENERIQUE PLUTOT QU'UN PIEGE PAR FENETRE : la convention est deja
           interrogee ici, et des pieges ecrits separement finiraient par
           diverger — la forme de defaut qui a produit #56, #57 et #66.

           `e.defaultPrevented` LAISSE LA PRIORITE AUX PIEGES EXISTANTS.
           task-modal.js et settings-panel.js ecoutent `document` et
           appellent preventDefault() quand ils bouclent ; ce gestionnaire-ci
           intercepte sur `window` en phase de CAPTURE, donc plus tot, et ne
           peut pas voir leur decision. Il se borne donc a ne rien faire
           quand la racine trouvee est celle qu'ils couvrent deja —
           task-modal.js pose justement aria-modal sur l'element que son
           propre piege prend pour racine, de sorte que les deux calculs
           coincideraient, mais deux gestionnaires qui deplacent le focus
           pour le meme evenement restent une source de surprises. */
        const PIEGES_PROPRES = ['.task-modal', '.settings-panel'];
        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab' || e.defaultPrevented) return;
            const modale = modaleAffichee();
            if (!modale) return;
            if (PIEGES_PROPRES.some(sel => modale.matches(sel) || modale.closest(sel))) return;

            const focalisables = modale.querySelectorAll(
                'button, [href], input:not([type="hidden"]):not([style*="display: none"]), select, textarea, [tabindex]:not([tabindex="-1"])');
            if (!focalisables.length) return;
            const premier = focalisables[0];
            const dernier = focalisables[focalisables.length - 1];

            /* Focus DEHORS : la fenetre s'est ouverte sans le prendre, ou
               une tabulation l'a deja fait sortir. On le ramene dedans
               plutot que de laisser la page masquee se faire parcourir. */
            if (!modale.contains(document.activeElement)) {
                e.preventDefault();
                (e.shiftKey ? dernier : premier).focus();
                return;
            }
            if (e.shiftKey) {
                if (document.activeElement === premier) { e.preventDefault(); dernier.focus(); }
            } else {
                if (document.activeElement === dernier) { e.preventDefault(); premier.focus(); }
            }
        }, true);

        // Use capture phase on window (earliest possible interception)
        window.addEventListener('keydown', async (e) => {
            /* AUCUN RACCOURCI DE LA PAGE TANT QU'UNE FENETRE QUI SE DECLARE
               aria-modal EST OUVERTE. Chacun agit sur ce qui est DERRIERE le
               voile — la selection, l'historique, la vue —, ce que
               `aria-modal="true"` promet d'empecher. La garde ne valait que
               pour Ctrl+F : Suppr
               proposait de supprimer la selection d'arriere-plan, Ctrl+Z
               annulait une action derriere la fenetre, « ? » ouvrait l'aide
               par-dessus, et Echap vidait la selection en fermant la fenetre.
               Les fenetres qui donnent le focus a un bouton y etaient
               exposees des leur ouverture : saisieDeTexte() n'y voit rien.

               Rendre la touche plutot que la confisquer : sans _prevent(),
               la fenetre garde ses propres touches (Echap la ferme) et le
               navigateur les siennes (Ctrl+F lance sa recherche).

               LA GARDE NE VOIT QUE CE QUI SE DECLARE (voir modaleOuverte()).
               Toute fenetre a voile doit donc porter role="dialog" et
               aria-modal="true". La boite d'export PDF / PowerPoint
               (#pdfExportDialog) et la popup de partage de projet le portent
               desormais. La fenetre d'abonnement (#upgradeModalOverlay,
               _showUpgradeModal()) ne se declare pas encore, et les
               raccourcis agissent toujours derriere elle. La declarer est un
               autre correctif. */
            if (modaleOuverte()) return;

            const mod = e.ctrlKey || e.metaKey;
            // Ctrl+Z / Cmd+Z: Undo
            if (mod && !e.shiftKey && e.key === 'z') {
                if (saisieDeTexte()) return;
                _prevent(e);
                if (await store.undo()) {
                    ganttRenderer.render();
                    this._renderStats();
                    this._renderProjectName();
                    this._showToast(t('toast.actionUndone'), 'info');
                }
                return;
            }

            // Ctrl+Y / Cmd+Y or Ctrl+Shift+Z / Cmd+Shift+Z: Redo
            if ((mod && e.key === 'y') || (mod && e.shiftKey && e.key === 'Z')) {
                if (saisieDeTexte()) return;
                _prevent(e);
                if (await store.redo()) {
                    ganttRenderer.render();
                    this._renderStats();
                    this._renderProjectName();
                    this._showToast(t('toast.actionRedone'), 'info');
                }
                return;
            }

            // Ctrl+F / Cmd+F: Focus search
            if (mod && e.key === 'f') {
                /* Pas tant qu'une fenetre modale est ouverte — la garde en
                   tete de ce gestionnaire s'en charge. `#searchInput` est
                   dans l'en-tete, DERRIERE le voile : y envoyer le focus
                   dement le `aria-modal="true"` que la fenetre pose — sa
                   promesse que rien au dehors n'est atteignable — et le piege
                   a focus que task-modal.js fait respecter a Tab. Ce piege ne
                   peut rien voir d'ici : il ecoute `document`, quand ce
                   gestionnaire-ci intercepte sur `window` en phase de CAPTURE,
                   donc plus tot. La garde doit donc etre DANS ce
                   gestionnaire. */
                const searchInput = $('#searchInput');
                if (searchInput) {
                    _prevent(e);
                    searchInput.focus();
                }
            }

            // Ctrl+A / Cmd+A: Select all tasks (in table view)
            if (mod && e.key === 'a' && this._activeView === 'board' && !saisieDeTexte()) {
                _prevent(e);
                this._selectAllTasks();
            }

            // Delete/Backspace: Delete selected tasks
            if ((e.key === 'Delete' || e.key === 'Backspace') && this._selectedTaskIds.size > 0) {
                if (!saisieDeTexte()) {
                    _prevent(e);
                    this._batchDelete();
                }
            }

            // Escape: Close modals / clear search / close context menu / clear selection
            if (e.key === 'Escape') {
                if (this._selectedTaskIds.size > 0) {
                    this._clearSelection();
                    return;
                }
                this._closeContextMenu();
                const searchInput = $('#searchInput');
                if (searchInput && document.activeElement === searchInput) {
                    searchInput.value = '';
                    searchInput.dispatchEvent(new Event('input'));
                    searchInput.blur();
                }
            }

            // 1,2,3: Switch views
            if (!mod && !e.altKey) {
                if (!saisieDeTexte()) {
                    if (e.key === '1') this._switchViewByIndex(0);
                    if (e.key === '2') this._switchViewByIndex(1);
                    if (e.key === '3') this._switchViewByIndex(2);
                    if (e.key === '?') this._showKeyboardHelp();
                }
            }
        }, { capture: true });
    }

    _showKeyboardHelp() {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        const shortcuts = [
            ['Ctrl/⌘+Z', t('shortcuts.undo')],
            ['Ctrl/⌘+Y', t('shortcuts.redo')],
            ['Ctrl/⌘+F', t('shortcuts.search')],
            ['Ctrl/⌘+D', t('shortcuts.darkMode')],
            ['1 / 2 / 3', t('shortcuts.changeView')],
            ['Suppr', t('shortcuts.delete')],
            ['Échap', t('shortcuts.escape')],
            ['?', t('shortcuts.help')],
        ];
        const rows = shortcuts.map(([key, desc]) =>
            `<tr><td style="padding:6px 12px 6px 0;font-weight:600;white-space:nowrap"><kbd style="background:var(--bg-muted,#f0f0f0);padding:2px 8px;border-radius:4px;font-size:12px;border:1px solid var(--border-default,#e0e0e0)">${key}</kbd></td><td style="padding:6px 0;font-size:13px">${desc}</td></tr>`
        ).join('');
        overlay.innerHTML = `
            <div class="modal" style="max-width:420px" role="dialog" aria-modal="true" aria-label="${t('shortcuts.title')}">
                <div class="modal-header">
                    <h2 class="modal-title">${t('shortcuts.title')}</h2>
                    <button class="icon-btn kbd-close" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
                </div>
                <div class="modal-body" style="padding:12px 20px 20px">
                    <table style="width:100%">${rows}</table>
                    <button class="btn btn-secondary" id="restartTour" style="margin-top:16px;width:100%">${t('shortcuts.restart')}</button>
                    <button class="btn btn-primary" id="openContact" style="margin-top:8px;width:100%;gap:8px">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
                        ${t('shortcuts.contact')}
                    </button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        const close = () => overlay.remove();
        overlay.querySelector('.kbd-close').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        overlay.querySelector('#restartTour').addEventListener('click', () => {
            close();
            onboarding.start();
        });
        overlay.querySelector('#openContact').addEventListener('click', () => {
            close();
            this._showContactModal();
        });
    }

    _showContactModal() {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.innerHTML = `
            <div class="modal" style="max-width:520px" role="dialog" aria-modal="true" aria-label="Contact / Signaler un bug">
                <div class="modal-header">
                    <h2 class="modal-title">Contact / Signaler un bug</h2>
                    <button class="icon-btn contact-close" aria-label="Fermer"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
                </div>
                <div class="modal-body" style="padding:16px 20px 20px">
                    <div class="form-group">
                        <label class="form-label">Type de message</label>
                        <div class="type-switcher" id="contactTypeSwitcher">
                            <button type="button" class="type-switcher-btn active" data-type="bug">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                                Signaler un bug
                            </button>
                            <button type="button" class="type-switcher-btn" data-type="question">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><circle cx="12" cy="17.5" r="1" fill="currentColor" stroke="none"/></svg>
                                Poser une question
                            </button>
                        </div>
                    </div>
                    <div class="form-group" style="margin-top:16px">
                        <label class="form-label" for="contactSubject">Sujet</label>
                        <input class="input" type="text" id="contactSubject" placeholder="Résumé en quelques mots…" maxlength="120" />
                    </div>
                    <div class="form-group" style="margin-top:16px">
                        <label class="form-label" for="contactDesc">Description</label>
                        <textarea class="input" id="contactDesc" rows="5" style="resize:vertical;min-height:100px" placeholder="Décrivez le problème rencontré ou votre question…"></textarea>
                    </div>
                    <div class="form-group" style="margin-top:16px" id="contactScreenshotGroup">
                        <label class="form-label">Captures d'écran <span style="font-weight:400;color:var(--text-muted)">(optionnel, plusieurs possibles)</span></label>
                        <div id="contactDropZone" style="border:2px dashed var(--border-default);border-radius:var(--radius-md);padding:20px;text-align:center;cursor:pointer;transition:all var(--transition-fast);background:var(--bg-subtle)">
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom:8px"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                            <p style="font-size:var(--font-size-sm);color:var(--text-muted);margin:0">Cliquez ou glissez-déposez des images ici</p>
                            <input type="file" id="contactFileInput" accept="image/*" multiple style="display:none" />
                        </div>
                        <div id="contactPreviewList" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px"></div>
                    </div>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-secondary" id="contactCancel">Annuler</button>
                    <button class="btn btn-primary" id="contactSend" style="gap:8px">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                        Envoyer
                    </button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const close = () => overlay.remove();
        overlay.querySelector('.contact-close').addEventListener('click', close);
        overlay.querySelector('#contactCancel').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

        // Type switcher
        let contactType = 'bug';
        const switcherBtns = overlay.querySelectorAll('#contactTypeSwitcher .type-switcher-btn');
        switcherBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                switcherBtns.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                contactType = btn.dataset.type;
                const desc = overlay.querySelector('#contactDesc');
                desc.placeholder = contactType === 'bug'
                    ? 'Décrivez le problème rencontré ou votre question…'
                    : 'Posez votre question ici…';
                // Show/hide screenshot section for question type
                overlay.querySelector('#contactScreenshotGroup').style.display = contactType === 'bug' ? '' : 'none';
            });
        });

        // Screenshot handling (multiple)
        const screenshotFiles = [];
        const dropZone = overlay.querySelector('#contactDropZone');
        const fileInput = overlay.querySelector('#contactFileInput');
        const previewList = overlay.querySelector('#contactPreviewList');

        const renderPreviews = () => {
            previewList.innerHTML = '';
            screenshotFiles.forEach((entry, idx) => {
                const wrapper = document.createElement('div');
                wrapper.style.cssText = 'position:relative;display:inline-block';
                const img = document.createElement('img');
                img.src = entry.dataUrl;
                img.style.cssText = 'max-width:120px;max-height:100px;border-radius:var(--radius-md);border:1px solid var(--border-default);object-fit:cover';
                img.alt = entry.file.name;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.innerHTML = '&times;';
                btn.title = 'Supprimer';
                btn.style.cssText = 'position:absolute;top:2px;right:2px;background:var(--bg-overlay);color:#fff;border:none;border-radius:var(--radius-full);width:20px;height:20px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:12px;line-height:1';
                btn.addEventListener('click', () => {
                    screenshotFiles.splice(idx, 1);
                    renderPreviews();
                });
                wrapper.appendChild(img);
                wrapper.appendChild(btn);
                previewList.appendChild(wrapper);
            });
        };

        const handleFiles = (files) => {
            Array.from(files).forEach(file => {
                if (!file || !file.type.startsWith('image/')) return;
                const reader = new FileReader();
                reader.onload = (e) => {
                    screenshotFiles.push({ file, dataUrl: e.target.result });
                    renderPreviews();
                };
                reader.readAsDataURL(file);
            });
        };

        dropZone.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', (e) => { if (e.target.files.length) handleFiles(e.target.files); fileInput.value = ''; });
        dropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropZone.style.borderColor = 'var(--color-primary)';
            dropZone.style.background = 'var(--color-primary-light)';
        });
        dropZone.addEventListener('dragleave', () => {
            dropZone.style.borderColor = 'var(--border-default)';
            dropZone.style.background = 'var(--bg-subtle)';
        });
        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.style.borderColor = 'var(--border-default)';
            dropZone.style.background = 'var(--bg-subtle)';
            if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
        });

        // Send via mailto + auto-download screenshots
        overlay.querySelector('#contactSend').addEventListener('click', () => {
            const subject = overlay.querySelector('#contactSubject').value.trim();
            const desc = overlay.querySelector('#contactDesc').value.trim();
            if (!subject) {
                overlay.querySelector('#contactSubject').style.borderColor = 'var(--color-error)';
                overlay.querySelector('#contactSubject').focus();
                return;
            }
            if (!desc) {
                overlay.querySelector('#contactDesc').style.borderColor = 'var(--color-error)';
                overlay.querySelector('#contactDesc').focus();
                return;
            }
            const prefix = contactType === 'bug' ? '[Bug]' : '[Question]';
            const mailSubject = encodeURIComponent(`${prefix} ${subject}`);
            let body = desc;
            if (screenshotFiles.length > 0) {
                // Auto-download each screenshot so the user can easily attach them
                screenshotFiles.forEach((entry, i) => {
                    const a = document.createElement('a');
                    a.href = entry.dataUrl;
                    const ext = entry.file.name.split('.').pop() || 'png';
                    a.download = screenshotFiles.length === 1
                        ? `capture.${ext}`
                        : `capture_${i + 1}.${ext}`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                });
                const plural = screenshotFiles.length > 1;
                body += `\n\n---\n[${screenshotFiles.length} capture${plural ? 's' : ''} d'écran téléchargée${plural ? 's' : ''} dans votre dossier Téléchargements. Veuillez l${plural ? 'es' : 'a'} joindre en pièce${plural ? 's' : ''} jointe${plural ? 's' : ''} à cet email.]`;
            }
            // Informations techniques pour la reproduction du bug
            const ua = navigator.userAgent;
            let browserName = 'Inconnu', browserVersion = '';
            if (ua.includes('Firefox/')) { browserName = 'Firefox'; browserVersion = ua.match(/Firefox\/([\d.]+)/)?.[1] || ''; }
            else if (ua.includes('Edg/')) { browserName = 'Edge'; browserVersion = ua.match(/Edg\/([\d.]+)/)?.[1] || ''; }
            else if (ua.includes('OPR/') || ua.includes('Opera')) { browserName = 'Opera'; browserVersion = (ua.match(/OPR\/([\d.]+)/) || ua.match(/Opera\/([\d.]+)/))?.[1] || ''; }
            else if (ua.includes('Chrome/')) { browserName = 'Chrome'; browserVersion = ua.match(/Chrome\/([\d.]+)/)?.[1] || ''; }
            else if (ua.includes('Safari/') && !ua.includes('Chrome')) { browserName = 'Safari'; browserVersion = ua.match(/Version\/([\d.]+)/)?.[1] || ''; }
            let osName = 'Inconnu';
            if (ua.includes('Windows NT 10')) osName = ua.includes('Windows NT 10.0; Win64') ? 'Windows 10/11' : 'Windows 10';
            else if (ua.includes('Windows NT')) osName = 'Windows';
            else if (ua.includes('Mac OS X')) { const v = ua.match(/Mac OS X ([\d_]+)/)?.[1]?.replace(/_/g, '.') || ''; osName = `macOS ${v}`.trim(); }
            else if (ua.includes('Linux')) osName = 'Linux';
            else if (ua.includes('Android')) osName = 'Android';
            else if (/iPhone|iPad|iPod/.test(ua)) osName = 'iOS';
            body += `\n\n---\nInformations techniques :\n- OS : ${osName}\n- Navigateur : ${browserName} ${browserVersion}\n- Résolution : ${screen.width}x${screen.height}\n- Langue : ${navigator.language}`;
            body += '\n\n---\nEnvoyé depuis Gantly';
            const mailBody = encodeURIComponent(body);
            window.open(`mailto:ganttprohelp2025@gmail.com?subject=${mailSubject}&body=${mailBody}`, '_self');
            close();
        });

        // Reset border on input
        overlay.querySelector('#contactSubject').addEventListener('input', function() {
            this.style.borderColor = '';
        });
        overlay.querySelector('#contactDesc').addEventListener('input', function() {
            this.style.borderColor = '';
        });

        overlay.querySelector('#contactSubject').focus();
    }

    _switchViewByIndex(index) {
        const views = ['timeline', 'board', 'resources'];
        if (index < views.length) {
            this._switchView(views[index]);
            const tabs = $$('.tab[role="tab"]');
            tabs.forEach((tab, i) => {
                tab.classList.toggle('active', i === index);
                tab.setAttribute('aria-selected', i === index ? 'true' : 'false');
            });
        }
    }

    /* ---- Stats ---- */

    _renderStats() {
        // Update notification badge
        this._updateNotifications();
    }

    /* ---- Notifications ---- */

    _notifKey(n) {
        return `${n.type}:${n.projectId || ''}:${n.taskId || ''}`;
    }

    _getDismissedNotifs() {
        return this._dismissedNotifs || (this._dismissedNotifs = new Set(
            JSON.parse(localStorage.getItem('gantt_dismissed_notifs') || '[]')
        ));
    }

    _dismissNotification(key) {
        const dismissed = this._getDismissedNotifs();
        dismissed.add(key);
        localStorage.setItem('gantt_dismissed_notifs', JSON.stringify([...dismissed]));
        this._updateNotifications();
    }

    /* ECHAPPEMENT A LA SOURCE. text et sub sont du HTML : les deux surfaces
       qui lisent cette liste, le panneau des notifications
       (_toggleNotifPanel) et les alertes du tableau de bord
       (_renderDashboard), les inserent tels quels par innerHTML. Deux
       alertes y portent un balisage VOULU : le <strong> du jalon (i18n
       'dashboard.notif.milestone') et celui du budget. Echapper a
       l'insertion le detruirait ; chaque valeur venue des donnees est donc
       echappee ICI, une fois, et elle seule.
       Ces valeurs viennent souvent d'UN AUTRE COMPTE : le message d'une
       notification Supabase, que redigent les RPC notify_task_deleted,
       notify_project_shared et notify_project_removed (migrations 008, 009
       et 011) avec profiles.full_name (ou l'e-mail) et le nom du projet ou
       de la tache ; le nom du projet, tire de task_name ou du projet charge ;
       dans un projet partage, les noms de taches et de projet des alertes
       locales. Inseres bruts, ce qu'un compte ecrivait devenait du balisage
       dans la page d'un autre.
       Le reste n'est pas une donnee : type et icon sont des constantes
       (getCurrencySymbol() lit une table de devises), days et les montants
       sont calcules, et le texte du budget echappait deja p.name. */
    _getNotifications() {
        const today = formatDateISO(new Date());
        const soon = formatDateISO(addDays(new Date(), 3));
        const notifications = [];
        const dismissed = this._getDismissedNotifs();

        // Notifications Supabase (activité collaborateurs)
        (this._supabaseNotifs || []).forEach(n => {
            const icon = n.type === 'project_shared' ? '📩' : n.type === 'project_removed' ? '🚫' : '🗑';
            const type = n.readAt ? 'info' : (n.type === 'project_shared' || n.type === 'project_removed' ? 'info' : 'warning');
            const sub  = (n.type === 'project_shared' || n.type === 'project_removed')
                ? (n.taskName || '').split('|')[0]   // nom du projet
                : store.getProjects().find(p => p.id === n.projectId)?.name || '';
            notifications.push({
                type,
                icon,
                text:     escapeHtml(n.message),
                sub:      escapeHtml(sub),
                _supId:   n.id,
                _supRead: !!n.readAt,
            });
        });

        const projects = store.getProjects();
        projects.forEach(p => {
            const tasks = store.getTasks(p.id);
            const nonPhase = tasks.filter(t => !t.isPhase);

            // Overdue tasks
            nonPhase.filter(tk => tk.endDate && tk.endDate < today && tk.progress < 100).forEach(tk => {
                const days = daysBetween(parseISO(tk.endDate), new Date());
                notifications.push({
                    type: 'danger',
                    icon: '\u26A0',
                    text: t('dashboard.notif.late', { name: escapeHtml(tk.name), days }),
                    sub: escapeHtml(p.name),
                    taskId: tk.id,
                    projectId: p.id,
                });
            });

            // Milestones approaching (within 3 days)
            nonPhase.filter(tk => tk.isMilestone && tk.endDate >= today && tk.endDate <= soon && tk.progress < 100).forEach(tk => {
                const days = daysBetween(new Date(), parseISO(tk.endDate));
                notifications.push({
                    type: 'warning',
                    icon: '\u25C6',
                    text: t('dashboard.notif.milestone', { name: escapeHtml(tk.name), days }),
                    sub: escapeHtml(p.name),
                    taskId: tk.id,
                    projectId: p.id,
                });
            });

            // Permit alerts
            const permitNotifs = store.getPermitNotifications(7);
            permitNotifs.forEach(pn => {
                const iconMap = { permit_decision: '\uD83D\uDCC4', permit_suspended: '\u23F8', permit_appeal: '\u2696', permit_appeal_cleared: '\u2705', permit_expiry: '\u23F0' };
                const typeMap = { urgent: 'danger', warning: 'warning', info: 'info', success: 'success' };
                notifications.push({
                    type: typeMap[pn.level] || 'info',
                    icon: iconMap[pn.type] || '\uD83D\uDCC4',
                    text: escapeHtml(pn.message),
                    sub: escapeHtml(p.name),
                    taskId: pn.taskId,
                    projectId: p.id,
                });
            });

            // Budget alert (based on computed costs)
            const projCosts = store.getTaskCosts(p.id);
            if (p.budget > 0 && projCosts.totalCostDone > 0) {
                const pct = Math.round((projCosts.totalCostDone / p.budget) * 100);
                if (pct > 90) {
                    notifications.push({
                        type: pct >= 100 ? 'danger' : 'warning',
                        icon: getCurrencySymbol(),
                        text: `Budget <strong>${escapeHtml(p.name)}</strong> à ${pct}%`,
                        sub: `${formatCurrency(projCosts.totalCostDone)} / ${formatCurrency(p.budget)}`,
                        projectId: p.id,
                    });
                }
            }
        });

        return notifications.filter(n => !dismissed.has(this._notifKey(n)));
    }

    _updateNotifications() {
        const badge = $('#notifBadge');
        if (!badge) return;
        const notifs = this._getNotifications();
        if (notifs.length > 0) {
            badge.textContent = notifs.length > 99 ? '99+' : notifs.length;
            badge.style.display = '';
        } else {
            badge.style.display = 'none';
        }
    }

    _bindHistoryBtn() {
        const btn = $('#historyBtn');
        if (!btn) return;
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._showHistoryPanel();
        });
    }

    async _showHistoryPanel() {
        // Remove existing panel
        const existing = document.getElementById('_historyPanel');
        if (existing) { existing.remove(); return; }

        const projectId = store.getSettings().activeProjectId;
        if (!projectId) return;

        const panel = document.createElement('div');
        panel.id = '_historyPanel';
        panel.style.cssText = [
            'position:fixed', 'top:56px', 'right:8px', 'width:340px', 'max-height:calc(100vh - 80px)',
            'background:var(--bg-elevated)', 'border:1px solid var(--border-default)',
            'border-radius:12px', 'box-shadow:0 8px 32px rgba(0,0,0,0.15)',
            'z-index:2000', 'display:flex', 'flex-direction:column', 'overflow:hidden',
        ].join(';');

        panel.innerHTML = `
            <div style="padding:1rem 1.25rem 0.75rem;border-bottom:1px solid var(--border-default);display:flex;align-items:center;justify-content:space-between;">
                <span style="font-weight:700;font-size:0.95rem;color:var(--text-primary);display:flex;align-items:center;gap:6px;">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="display:inline;flex-shrink:0;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                    Journal du projet
                </span>
                <button id="_historyClose" style="background:none;border:none;cursor:pointer;color:var(--text-secondary);font-size:1.1rem;line-height:1;">✕</button>
            </div>
            <div id="_historyBody" style="overflow-y:auto;padding:0.5rem 0;flex:1;">
                <div style="text-align:center;padding:2rem;color:var(--text-secondary);font-size:0.85rem;">Chargement…</div>
            </div>
            <div style="padding:0.6rem 1rem;border-top:1px solid var(--border-default);font-size:0.75rem;color:var(--text-secondary);text-align:center;">
                7 derniers jours · purge automatique
            </div>
        `;

        document.body.appendChild(panel);

        panel.querySelector('#_historyClose').addEventListener('click', () => panel.remove());
        const onOutside = (e) => { if (!panel.contains(e.target) && e.target.id !== 'historyBtn') { panel.remove(); document.removeEventListener('click', onOutside); } };
        setTimeout(() => document.addEventListener('click', onOutside), 10);

        // Load history
        const result = await supabaseStore.getProjectHistory(projectId);
        const body = panel.querySelector('#_historyBody');

        // If getProjectHistory returned an error object instead of an array
        if (result && result.error) {
            const code = result.error.code || '';
            const msg  = result.error.message || JSON.stringify(result.error);
            const hint = code === '42P01'
                ? 'La table project_history n\'existe pas — exécutez la migration SQL 012 dans Supabase.'
                : 'Vérifiez la console pour plus de détails.';
            /* CORRECTIF INJECTION HTML : msg provient de result.error.message,
               c'est-a-dire d'une erreur Postgres. Or ces messages citent
               souvent la donnee fautive — donc du contenu saisi par
               l'utilisateur. Injecte tel quel dans innerHTML, un nom de
               tache contenant du balisage etait interprete par le
               navigateur. hint est une constante, mais on l'echappe aussi
               par principe : le jour ou elle deviendra dynamique, la
               protection sera deja en place. */
            body.innerHTML = `<div style="padding:1rem 1.25rem;color:var(--color-error);font-size:0.82rem;"><strong>Erreur :</strong> ${escapeHtml(msg)}<br><br><em>${escapeHtml(hint)}</em></div>`;
            return;
        }

        const entries = Array.isArray(result) ? result : [];
        if (!entries.length) {
            body.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-secondary);font-size:0.85rem;">Aucune activité ces 7 derniers jours</div>';
            return;
        }

        // Group by day
        const groups = {};
        const today = new Date(); today.setHours(0,0,0,0);
        const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
        entries.forEach(e => {
            const d = new Date(e.createdAt); d.setHours(0,0,0,0);
            let label;
            if (d.getTime() === today.getTime()) label = "Aujourd'hui";
            else if (d.getTime() === yesterday.getTime()) label = 'Hier';
            else label = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
            if (!groups[label]) groups[label] = [];
            groups[label].push(e);
        });

        const entityIcon = { task: '📋', phase: '📁', resource: '👤', baseline: '📊', share: '🔗' };

        /* ECHAPPEMENT : les entrees de project_history sont ecrites par les
           AUTRES MEMBRES du projet. La RPC log_project_history (migration
           018) recopie l'action et le nom de l'entite tels que le client les
           envoie ; le nom de l'acteur y est reduit a des initiales
           (to_initials), et la version de 012 le lit dans le profil, que
           chacun choisit. La politique "history: insert if editor"
           (migration 013) laisse tout editeur inserer une ligne directement,
           avec le nom d'acteur qu'il veut ; et l'action porte elle-meme des
           noms ("a retire
           ${m.name} du projet", collaboration-ui.js). Interpoles tels quels
           dans innerHTML, ce qu'un membre ecrit devenait du balisage dans la
           page des autres. Tout ce qui vient d'une entree passe donc par
           escapeHtml, une seule fois, la ou il est insere : actorName,
           action, entityName, et les initiales -- tirees du nom BRUT puis
           echappees, car un nom qui commence par "<" donne "<D", lu comme le
           debut d'une balise ; les echapper avant de les tirer donnerait
           "&D". Le libelle du jour et l'heure sont formates depuis
           createdAt par Date et ne peuvent porter de balisage ("Invalid
           Date" au pire) : ils sont echappes aussi, pour que la regle soit
           sans exception. L'icone vient d'une table constante. */
        body.innerHTML = Object.entries(groups).map(([day, items]) => `
            <div style="padding:0.5rem 1.25rem 0.25rem;font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-secondary,#9ca3af);">${escapeHtml(day)}</div>
            ${items.map(e => {
                const time = new Date(e.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                const initials = (e.actorName || '?').split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
                const icon = entityIcon[e.entityType] || '•';
                return `
                <div class="historique-entree" style="display:flex;align-items:flex-start;gap:0.625rem;padding:0.5rem 1.25rem;transition:background .15s;">
                    <div style="flex-shrink:0;width:28px;height:28px;border-radius:50%;background:var(--color-primary);color:var(--text-inverse);font-size:0.65rem;font-weight:700;display:flex;align-items:center;justify-content:center;">${escapeHtml(initials)}</div>
                    <div style="flex:1;min-width:0;">
                        <div style="font-size:0.82rem;color:var(--text-primary);line-height:1.35;">
                            <strong>${escapeHtml(e.actorName)}</strong> ${escapeHtml(e.action)}
                            ${e.entityName ? `<span style="color:var(--color-primary);font-weight:600;"> "${escapeHtml(e.entityName)}"</span>` : ''}
                            <span style="margin-left:4px;">${icon}</span>
                        </div>
                        <div style="font-size:0.7rem;color:var(--text-secondary);margin-top:1px;">${escapeHtml(time)}</div>
                    </div>
                </div>`;
            }).join('')}
        `).join('');
    }

    _bindNotifications() {
        const btn = $('#notifBtn');
        if (!btn) return;

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleNotifPanel();
        });

        document.addEventListener('click', () => {
            const panel = document.getElementById('notifPanel');
            if (panel) panel.remove();
        });
    }

    /* ---- Indicateur de synchronisation --------------------------------
       Icone discrete signalant un echec de synchronisation (voir syncLog
       dans utils.js). Cachee tant qu'aucun echec n'est survenu dans la
       session ; une fois apparue, elle reste visible pour consultation,
       meme apres lecture, mais son badge et son eclat disparaissent des
       que le panneau a ete ouvert.
       ------------------------------------------------------------- */

    _bindSyncStatus() {
        const btn = $('#syncStatusBtn');
        if (!btn) return;

        this._syncErrorCount    = 0;   // depuis la derniere consultation
        this._syncErrorsAllTime = 0;   // total de la session, pour l'affichage "vu"

        syncLog.subscribe(() => {
            this._syncErrorCount++;
            this._syncErrorsAllTime++;
            this._updateSyncStatus();
        });

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleSyncPanel();
        });

        document.addEventListener('click', () => {
            const panel = document.getElementById('syncStatusPanel');
            if (panel) panel.remove();
        });
    }

    _updateSyncStatus() {
        const btn   = $('#syncStatusBtn');
        const badge = $('#syncStatusBadge');
        if (!btn || !badge) return;

        /* Premiere erreur de la session : l'icone sort de sa discretion
           et reste presente pour le reste de la session. */
        if (this._syncErrorsAllTime > 0) btn.style.display = '';

        if (this._syncErrorCount > 0) {
            badge.textContent  = this._syncErrorCount > 99 ? '99+' : String(this._syncErrorCount);
            badge.style.display = '';
            btn.classList.add('sync-status-alert');
        } else {
            badge.style.display = 'none';
            btn.classList.remove('sync-status-alert');
        }
    }

    _toggleSyncPanel() {
        const existing = document.getElementById('syncStatusPanel');
        if (existing) { existing.remove(); return; }

        /* Ouvrir le panneau vaut consultation : on eteint l'alerte, mais
           le contenu (l'historique) reste affichable ensuite via l'icone
           qui demeure visible. */
        this._syncErrorCount = 0;
        this._updateSyncStatus();

        const btn  = $('#syncStatusBtn');

        const panel = document.createElement('div');
        panel.id = 'syncStatusPanel';
        panel.className = 'notif-panel';
        panel.addEventListener('click', (e) => e.stopPropagation());

        const errors = store.getSyncErrors ? store.getSyncErrors(20) : [];

        const header = document.createElement('div');
        header.className = 'notif-panel-title';
        header.textContent = 'Synchronisation';
        panel.appendChild(header);

        if (!errors.length) {
            const empty = document.createElement('div');
            empty.className = 'notif-empty';
            empty.textContent = 'Aucun incident de synchronisation.';
            panel.appendChild(empty);
        } else {
            errors.forEach(err => {
                const item = document.createElement('div');
                item.className = 'notif-item';

                const heure = new Date(err.at).toLocaleTimeString('fr-FR',
                    { hour: '2-digit', minute: '2-digit' });

                /* escapeHtml : err.scope et err.message peuvent contenir un
                   nom de tache ou de ressource saisi par l'utilisateur —
                   memes precautions que le reste de l'interface. */
                item.innerHTML = `
                    <div class="notif-icon warning">!</div>
                    <div class="notif-text">
                        <strong>${escapeHtml(err.scope)}</strong>
                        <div class="notif-sub">${escapeHtml(err.message)} · ${heure}</div>
                    </div>
                `;
                panel.appendChild(item);
            });
        }

        document.body.appendChild(panel);
        this._placerPanneau(btn, panel, 6);
    }

    _toggleNotifPanel() {
        const existing = document.getElementById('notifPanel');
        if (existing) { existing.remove(); return; }

        const btn = $('#notifBtn');

        const panel = document.createElement('div');
        panel.id = 'notifPanel';
        panel.className = 'notif-panel';
        panel.addEventListener('click', (e) => e.stopPropagation());

        // Header: title + "Tout supprimer" button
        // Absorb the padding/border-bottom from .notif-panel-title into the wrapper
        const header = document.createElement('div');
        header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 16px;border-bottom:1px solid var(--border-default,#E2E8F0);';

        const title = document.createElement('div');
        title.className = 'notif-panel-title';
        // Remove padding/border already applied by the wrapper
        title.style.cssText = 'padding:0;border:none;margin:0;';
        title.textContent = t('notif.title');
        header.appendChild(title);

        const notifs = this._getNotifications();

        if (notifs.length > 0) {
            const clearAllBtn = document.createElement('button');
            clearAllBtn.textContent = 'Tout supprimer';
            clearAllBtn.style.cssText = 'background:none;border:none;cursor:pointer;font-size:0.75rem;color:#9ca3af;padding:0;margin:0;transition:color .15s;';
            clearAllBtn.addEventListener('mouseenter', () => { clearAllBtn.style.color = '#EF4444'; });
            clearAllBtn.addEventListener('mouseleave', () => { clearAllBtn.style.color = '#9ca3af'; });
            clearAllBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                // Delete all Supabase notifications
                const supIds = notifs.filter(n => n._supId).map(n => n._supId);
                supIds.forEach(id => {
                    supabaseStore.deleteNotification(id).catch(e => syncLog.record('suppression notification', e));
                });
                this._supabaseNotifs = this._supabaseNotifs.filter(s => !supIds.includes(s.id));

                // Dismiss all local notifications
                notifs.filter(n => !n._supId).forEach(n => {
                    const dismissed = this._getDismissedNotifs();
                    dismissed.add(this._notifKey(n));
                    localStorage.setItem('gantt_dismissed_notifs', JSON.stringify([...dismissed]));
                });
                this._updateNotifications();

                // Replace list with empty state
                panel.querySelectorAll('.notif-item').forEach(el => el.remove());
                const empty = document.createElement('div');
                empty.className = 'notif-empty';
                empty.textContent = t('notif.noAlerts');
                panel.appendChild(empty);
                clearAllBtn.remove();
            });
            header.appendChild(clearAllBtn);
        }

        panel.appendChild(header);

        if (notifs.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'notif-empty';
            empty.textContent = t('notif.noAlerts');
            panel.appendChild(empty);
        } else {
            notifs.forEach(n => {
                const item = document.createElement('div');
                item.className = 'notif-item';
                if (n.taskId) item.style.cursor = 'pointer';

                item.innerHTML = `<div class="notif-icon ${n.type}">${n.icon}</div>` +
                    `<div class="notif-text">${n.text}` +
                    (n.sub ? `<div class="notif-sub">${n.sub}</div>` : '') +
                    `</div>` +
                    `<button class="notif-dismiss" title="${t('notif.dismiss')}">&times;</button>`;

                const dismissBtn = item.querySelector('.notif-dismiss');
                dismissBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    item.style.transition = 'opacity .2s, max-height .2s';
                    item.style.opacity = '0';
                    item.style.maxHeight = '0';
                    item.style.overflow = 'hidden';
                    setTimeout(() => {
                        item.remove();
                        // Notification Supabase → supprimer en base
                        if (n._supId) {
                            supabaseStore.deleteNotification(n._supId);
                            this._supabaseNotifs = this._supabaseNotifs.filter(s => s.id !== n._supId);
                        } else {
                            this._dismissNotification(this._notifKey(n));
                        }
                        // If no more items, show empty state + hide clear-all button
                        if (!panel.querySelector('.notif-item')) {
                            const empty = document.createElement('div');
                            empty.className = 'notif-empty';
                            empty.textContent = t('notif.noAlerts');
                            panel.appendChild(empty);
                            panel.querySelector('button[data-clearall]')?.remove();
                        }
                    }, 200);
                });

                if (n.taskId) {
                    item.addEventListener('click', async () => {
                        panel.remove();
                        if (n.projectId) {
                            await store.setActiveProject(n.projectId);
                            this._dashboardFilterProjectId = null;
                            this._costsFilterProjectId = null;
                            ganttRenderer.render();
                            this._renderProjectName();
                        }
                        taskModal.openEdit(n.taskId);
                    });
                }
                panel.appendChild(item);
            });
        }

        document.body.appendChild(panel);
        this._placerPanneau(btn, panel, 6);
    }

    _showProjectSharedPopup(notifOrArray) {
        // Accept a single notification or an array
        const notifs = Array.isArray(notifOrArray) ? notifOrArray : [notifOrArray];
        if (notifs.length === 0) return;

        // Mark ALL notifications in localStorage BEFORE showing so we never loop
        const shown = JSON.parse(localStorage.getItem('_shownNotifPopups') || '[]');
        notifs.forEach(n => {
            if (n.id && !shown.includes(n.id)) shown.push(n.id);
        });
        if (shown.length > 100) shown.splice(0, shown.length - 100);
        localStorage.setItem('_shownNotifPopups', JSON.stringify(shown));

        // Split by type
        const sharedNotifs  = notifs.filter(n => n.type === 'project_shared');
        const removedNotifs = notifs.filter(n => n.type === 'project_removed');

        // Determine dominant type for layout
        const hasShared  = sharedNotifs.length  > 0;
        const hasRemoved = removedNotifs.length > 0;
        const mixedTypes = hasShared && hasRemoved;

        /* ECHAPPEMENT : le nom du projet (task_name avant le "|") et celui de
           l'acteur viennent d'UN AUTRE COMPTE. Les RPC notify_project_shared
           et notify_project_removed (migrations 009 et 011) recopient dans la
           notification projects.name et profiles.full_name (ou l'e-mail).
           Interpoles tels quels dans innerHTML, ce qu'un compte ecrit devenait
           du balisage dans la page d'un autre. Les deux passent donc par
           escapeHtml : projectName dans les deux gabarits de ligne
           ci-dessous, actorName par bodyTxt, echappe la ou il est insere. Le
           reste du gabarit n'est pas une donnee : title ne porte qu'un
           nombre ; emoji, accentColor, roleLabel et roleColor sont des
           constantes. */
        // Helper: build project row HTML
        const projectRow = (n, forceRemoved = false) => {
            const parts       = (n.taskName || '').split('|');
            const projectName = parts[0] || '(projet)';
            const role        = parts[1] || '';
            const isRemoved   = forceRemoved || n.type === 'project_removed';
            if (isRemoved) {
                return `<div style="display:flex;align-items:center;gap:0.6rem;padding:0.55rem 0.75rem;border-radius:8px;background:#FEF2F2;margin-bottom:0.4rem;">
                    <span style="font-size:1rem;">🚫</span>
                    <span style="font-weight:600;color:#111;flex:1;text-align:left;">${escapeHtml(projectName)}</span>
                </div>`;
            }
            const roleLabel = role === 'editor' ? '✏️ Écriture' : '👁 Lecture';
            const roleColor = role === 'editor' ? '#6366F1' : '#6B7280';
            return `<div style="display:flex;align-items:center;gap:0.6rem;padding:0.55rem 0.75rem;border-radius:8px;background:#F3F4F6;margin-bottom:0.4rem;">
                <span style="font-size:1rem;">📁</span>
                <span style="font-weight:600;color:#111;flex:1;text-align:left;">${escapeHtml(projectName)}</span>
                <span style="padding:0.2rem 0.6rem;border-radius:20px;background:${roleColor}1A;color:${roleColor};font-weight:600;font-size:0.78rem;white-space:nowrap;">${roleLabel}</span>
            </div>`;
        };

        // Build header
        let emoji, title, bodyTxt, accentColor;
        if (mixedTypes) {
            emoji       = '📬';
            title       = 'Mises à jour de projets';
            const actorName = notifs[0]?.actorName || '';
            bodyTxt     = actorName ? `Modifications par ${actorName}` : 'Vous avez des mises à jour';
            accentColor = '#6366F1';
        } else if (hasRemoved) {
            const count   = removedNotifs.length;
            const actorName = removedNotifs[0]?.actorName || '';
            emoji       = '🚫';
            title       = count > 1 ? `Retiré de ${count} projets` : 'Retiré d\'un projet';
            bodyTxt     = actorName ? `${actorName} vous a retiré de ces projets` : 'Vous avez été retiré de ces projets';
            accentColor = '#EF4444';
        } else {
            const count     = sharedNotifs.length;
            const actorName = sharedNotifs[0]?.actorName || '';
            emoji       = '📩';
            title       = count > 1 ? `${count} projets partagés avec vous` : 'Projet partagé avec vous';
            bodyTxt     = actorName
                ? (count > 1 ? `${actorName} vous a donné accès à ces projets` : `${actorName} vous a donné accès au projet`)
                : 'Vous avez été ajouté à des projets';
            accentColor = '#6366F1';
        }

        // Build projects list HTML
        let projectsHtml = '';
        if (mixedTypes) {
            if (sharedNotifs.length)  projectsHtml += `<div style="font-size:0.75rem;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:.05em;margin-bottom:0.35rem;">Ajoutés</div>` + sharedNotifs.map(n => projectRow(n)).join('');
            if (removedNotifs.length) projectsHtml += `<div style="font-size:0.75rem;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:.05em;margin:0.6rem 0 0.35rem;">Retirés</div>` + removedNotifs.map(n => projectRow(n)).join('');
        } else {
            projectsHtml = notifs.map(n => projectRow(n)).join('');
        }

        // Popup
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.45);z-index:9999;display:flex;align-items:center;justify-content:center;';

        const box = document.createElement('div');
        box.style.cssText = 'background:#fff;border-radius:16px;padding:2rem;max-width:420px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,0.25);text-align:center;max-height:80vh;display:flex;flex-direction:column;';
        /* SE DECLARER MODALE, pour la meme raison que la boite d'export PDF
           (voir _showPDFExportDialog) : sans `aria-modal="true"`, les
           raccourcis agissaient derriere la popup et Tab parcourait la page
           masquee. Le nom passe par aria-label plutot que par un id : rien
           ne retire une popup deja affichee avant d'en ajouter une autre,
           et deux titres au meme id se confondraient. */
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', title);

        box.innerHTML = `
            <div style="font-size:2.5rem;margin-bottom:0.75rem;">${emoji}</div>
            <h2 style="margin:0 0 0.4rem;font-size:1.15rem;color:#111;">${title}</h2>
            <p style="margin:0 0 1rem;color:#555;font-size:0.9rem;">${escapeHtml(bodyTxt)}</p>
            <div style="overflow-y:auto;flex:1;margin-bottom:1.25rem;">${projectsHtml}</div>
            <button id="_sharedOkBtn" style="background:${accentColor};color:#fff;border:none;border-radius:8px;padding:0.65rem 2rem;font-size:0.95rem;font-weight:600;cursor:pointer;width:100%;flex-shrink:0;">OK</button>
        `;

        overlay.appendChild(box);
        document.body.appendChild(overlay);

        const close = () => {
            overlay.remove();
            // Mark all as read in Supabase
            notifs.forEach(n => {
                if (n.id) {
                    supabaseStore.markNotificationRead(n.id).catch(e => syncLog.record('notification lue', e));
                    const local = this._supabaseNotifs.find(x => x.id === n.id);
                    if (local) local.readAt = new Date().toISOString();
                }
            });
            this._updateNotifications();
            // Reload projects to reflect additions/removals
            store.initFromSupabase().then(() => {
                this._renderProjectName();
                ganttRenderer.render();
            });
        };

        box.querySelector('#_sharedOkBtn').addEventListener('click', close);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    }

    /* ---- Costs View (5e onglet) ---- */

    _renderCostsView() {
        const container = $('#costsView');
        if (!container) return;

        // Persist collapsed phase state across re-renders
        if (!this._collapsedCostPhases) this._collapsedCostPhases = new Set();

        const allProjects = store.getProjects();
        if (this._costsFilterProjectId === null) {
            const active = store.getActiveProject();
            this._costsFilterProjectId = active ? active.id : 'all';
        }
        let filterId = this._costsFilterProjectId;
        if (filterId !== 'all' && !allProjects.find(p => p.id === filterId)) {
            filterId = 'all';
            this._costsFilterProjectId = 'all';
        }
        const projects = filterId === 'all' ? allProjects : allProjects.filter(p => p.id === filterId);

        // Aggregate costs across filtered projects
        let allCostTasks = [];
        const phaseMap = new Map();
        projects.forEach(p => {
            const costs = store.getTaskCosts(p.id);
            const filteredTaskIds = new Set(this._getFilteredTasks(false, p.id).map(t => t.id));
            const tasks = store.getTasks(p.id);
            tasks.filter(t => t.isPhase).forEach(ph => phaseMap.set(ph.id, ph));
            allCostTasks = allCostTasks.concat(costs.tasks.filter(tc => filteredTaskIds.has(tc.task.id)));
        });

        const totalEstimated = allCostTasks.reduce((s, tc) => s + tc.cost, 0);
        const totalActual = allCostTasks.reduce((s, tc) => {
            return s + (typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone);
        }, 0);
        const variance = totalEstimated - totalActual;
        const pctConsumed = totalEstimated > 0 ? Math.round((totalActual / totalEstimated) * 100) : 0;

        // Variance color
        const varianceColor = variance < 0 ? '#EF4444' : variance < totalEstimated * 0.1 ? '#F59E0B' : '#10B981';
        const varianceIcon = variance < 0 ? '&#9650;' : variance > 0 ? '&#9660;' : '&#9644;';

        const fmt = (v) => formatCurrency(v);

        // Group tasks by phase
        const grouped = new Map(); // phaseId|'__none__' -> { phase, items }
        allCostTasks.forEach(tc => {
            const parentId = tc.task.parentId;
            const key = parentId && phaseMap.has(parentId) ? parentId : '__none__';
            if (!grouped.has(key)) {
                grouped.set(key, {
                    phase: key !== '__none__' ? phaseMap.get(key) : null,
                    items: [],
                });
            }
            grouped.get(key).items.push(tc);
        });

        // Check if any phases exist (to show/hide the collapse toolbar)
        const hasPhases = [...grouped.values()].some(g => g.phase);
        const allCollapsed = hasPhases && [...grouped.keys()].filter(k => k !== '__none__').every(k => this._collapsedCostPhases.has(k));

        // Build table rows with phase grouping + collapse support
        let tableRows = '';
        for (const [key, group] of grouped) {
            const groupEstimated = group.items.reduce((s, tc) => s + tc.cost, 0);
            const groupActual = group.items.reduce((s, tc) => s + (typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone), 0);
            const groupVariance = groupEstimated - groupActual;
            const gvColor = groupVariance < 0 ? '#EF4444' : groupVariance < groupEstimated * 0.1 ? '#F59E0B' : '#10B981';

            if (group.phase) {
                const isCollapsed = this._collapsedCostPhases.has(key);
                const groupFixed = group.items.reduce((s, tc) => s + (tc.fixedCost || 0), 0);
                const chevron = isCollapsed
                    ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>`
                    : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>`;
                tableRows += `<tr class="costs-phase-row costs-phase-toggle-row" data-phase-key="${key}" style="cursor:pointer;">
                    <td colspan="4" class="costs-phase-name">
                        <span class="costs-phase-chevron" style="display:inline-flex;align-items:center;margin-right:6px;opacity:0.7;vertical-align:middle;">${chevron}</span>${escapeHtml(group.phase.name)}
                        <span style="margin-left:8px;font-size:0.75rem;font-weight:400;color:var(--text-muted);">(${group.items.length})</span>
                    </td>
                    <td style="text-align:right;font-weight:600;white-space:nowrap;">${groupFixed > 0 ? fmt(groupFixed) : '—'}</td>
                    <td style="text-align:right;font-weight:600;white-space:nowrap;">${fmt(groupEstimated)}</td>
                    <td style="text-align:right;font-weight:600;white-space:nowrap;">${fmt(groupActual)}</td>
                    <td style="text-align:right;font-weight:600;color:${gvColor}">${-groupVariance > 0 ? '+' : ''}${fmt(-groupVariance)}</td>
                </tr>`;

                if (isCollapsed) continue; // skip child rows for this phase
            }

            group.items.forEach(tc => {
                const resNames = tc.assignedResources.map(r => escapeHtml(r.name)).join(', ') || '<em class="costs-no-resource">—</em>';
                const rates = tc.assignedResources.map(r => formatRate(r.rateType === 'daily' ? r.dailyRate : r.hourlyRate, r.rateType === 'daily' ? 'daily' : 'hourly')).join(', ') || '—';
                const actual = typeof tc.task.actualCost === 'number' ? tc.task.actualCost : tc.costDone;
                const ecart = tc.cost - actual;
                const ecartColor = ecart < 0 ? '#EF4444' : ecart < tc.cost * 0.1 ? '#F59E0B' : '#10B981';

                tableRows += `<tr class="costs-task-row${group.phase ? ' costs-task-indented' : ''}" data-task-id="${tc.task.id}">
                    <td class="costs-task-name">${escapeHtml(tc.task.name)}</td>
                    <td>${resNames}</td>
                    <td style="text-align:center;">${tc.durationDays} j</td>
                    <td style="text-align:center;">${rates}</td>
                    <td style="text-align:right;white-space:nowrap;color:${tc.fixedCost > 0 ? 'var(--text-primary)' : 'var(--text-muted, #999)'};"${tc.fixedCosts && tc.fixedCosts.length > 0 ? ` title="${escapeHtml(tc.fixedCosts.map(fc => fc.name + ' : ' + fmt(fc.amount)).join('\n'))}"` : ''}>${tc.fixedCost > 0 ? fmt(tc.fixedCost) : '—'}${tc.fixedCosts && tc.fixedCosts.length > 1 ? ` <span class="fixed-costs-badge" title="${escapeHtml(tc.fixedCosts.map(fc => fc.name + ' : ' + fmt(fc.amount)).join('\n'))}">${tc.fixedCosts.length}</span>` : ''}</td>
                    <td style="text-align:right;font-weight:600;white-space:nowrap;">${fmt(tc.cost)}</td>
                    <td style="text-align:right;">
                        <input type="number" class="costs-actual-input" data-task-id="${tc.task.id}"
                            value="${typeof tc.task.actualCost === 'number' ? tc.task.actualCost : Math.round(tc.costDone)}"
                            min="0" step="1" title="Coût réel (éditable)" />
                    </td>
                    <td style="text-align:right;color:${ecartColor};font-weight:500;white-space:nowrap;">
                        ${-ecart > 0 ? '+' : ''}${fmt(-ecart)}
                    </td>
                </tr>`;
            });
        }

        container.className = 'costs-view';
        container.innerHTML = `
        <div class="costs-header">
            <h2 class="costs-title">${t('costs.title')}</h2>
            <div style="display:flex; align-items:center; gap:10px; margin-bottom:8px; flex-wrap:wrap;">
                <label for="costsProjectFilter" style="font-size:13px; font-weight:600; color:var(--text-secondary);">${t('costs.filterLabel')}</label>
                <select id="costsProjectFilter" class="select filter-select" style="min-width:200px;">
                    <option value="all"${filterId === 'all' ? ' selected' : ''}>${t('dashboard.allProjects')}</option>
                    ${allProjects.map(p => `<option value="${p.id}"${filterId === p.id ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
                </select>
                ${hasPhases ? `<button id="costsToggleAllPhases" style="margin-left:auto;background:none;border:1px solid var(--border-default);border-radius:6px;padding:4px 12px;font-size:0.8rem;cursor:pointer;color:var(--text-secondary);display:flex;align-items:center;gap:5px;">
                    ${allCollapsed
                        ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg> Tout développer`
                        : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg> Tout réduire`}
                </button>` : ''}
            </div>
            <div class="costs-kpi-grid">
                <div class="costs-kpi">
                    <div class="costs-kpi-label">${t('costs.kpi.totalBudget')}</div>
                    <div class="costs-kpi-value">${fmt(totalEstimated)}</div>
                </div>
                <div class="costs-kpi">
                    <div class="costs-kpi-label">${t('costs.kpi.actualCost')}</div>
                    <div class="costs-kpi-value">${fmt(totalActual)}</div>
                </div>
                <div class="costs-kpi">
                    <div class="costs-kpi-label">${t('costs.kpi.variance')}</div>
                    <div class="costs-kpi-value" style="color:${varianceColor}">
                        <span>${varianceIcon}</span> ${-variance > 0 ? '+' : ''}${fmt(-variance)}
                    </div>
                </div>
                <div class="costs-kpi costs-kpi-progress">
                    <div class="costs-kpi-label">${t('costs.kpi.consumed')}</div>
                    <div class="costs-kpi-value">${pctConsumed}%</div>
                    <div class="costs-progress-bar">
                        <div class="costs-progress-fill" style="width:${Math.min(pctConsumed, 100)}%;background:${pctConsumed > 100 ? '#EF4444' : pctConsumed > 75 ? '#F59E0B' : '#10B981'};"></div>
                    </div>
                </div>
            </div>
        </div>
        <div class="costs-table-wrap">
            <table class="cost-table costs-full-table">
                <thead>
                    <tr>
                        <th>${t('dashboard.col.task')}</th>
                        <th>${t('dashboard.col.resourceCol')}</th>
                        <th style="text-align:center;">${t('costs.col.durationDays')}</th>
                        <th style="text-align:center;">${t('costs.col.hourlyRate')}</th>
                        <th style="text-align:right;min-width:110px;white-space:nowrap;">${t('dashboard.col.fixedCost')}</th>
                        <th style="text-align:right;min-width:110px;white-space:nowrap;">${t('costs.col.estimatedCost')}</th>
                        <th style="text-align:right;min-width:110px;white-space:nowrap;">${t('costs.col.actualCost')}</th>
                        <th style="text-align:right;min-width:110px;white-space:nowrap;">${t('costs.col.variance')}</th>
                    </tr>
                </thead>
                <tbody>${tableRows}</tbody>
                <tfoot>
                    <tr>
                        <td colspan="4" style="font-weight:700;">${t('dashboard.total')}</td>
                        <td style="text-align:right;font-weight:700;white-space:nowrap;">${fmt(allCostTasks.reduce((s, tc) => s + (tc.fixedCost || 0), 0))}</td>
                        <td style="text-align:right;font-weight:700;white-space:nowrap;">${fmt(totalEstimated)}</td>
                        <td style="text-align:right;font-weight:700;white-space:nowrap;">${fmt(totalActual)}</td>
                        <td style="text-align:right;font-weight:700;color:${varianceColor};white-space:nowrap;">${-variance > 0 ? '+' : ''}${fmt(-variance)}</td>
                    </tr>
                </tfoot>
            </table>
        </div>`;

        // Phase row collapse/expand
        container.querySelectorAll('.costs-phase-toggle-row').forEach(row => {
            row.addEventListener('click', () => {
                const key = row.dataset.phaseKey;
                if (this._collapsedCostPhases.has(key)) {
                    this._collapsedCostPhases.delete(key);
                } else {
                    this._collapsedCostPhases.add(key);
                }
                this._renderCostsView();
            });
        });

        // Tout réduire / Tout développer
        const toggleAllBtn = container.querySelector('#costsToggleAllPhases');
        if (toggleAllBtn) {
            toggleAllBtn.addEventListener('click', () => {
                if (allCollapsed) {
                    this._collapsedCostPhases.clear();
                } else {
                    [...grouped.keys()].filter(k => k !== '__none__').forEach(k => this._collapsedCostPhases.add(k));
                }
                this._renderCostsView();
            });
        }

        // Bind project filter
        const costsFilterSelect = container.querySelector('#costsProjectFilter');
        if (costsFilterSelect) {
            costsFilterSelect.addEventListener('change', async () => {
                const selected = costsFilterSelect.value;
                this._costsFilterProjectId = selected;
                // Show a loading state on the select while data is fetching
                costsFilterSelect.disabled = true;
                costsFilterSelect.style.opacity = '0.6';
                try {
                    if (selected === 'all') {
                        await Promise.all(store.getProjects().map(p => store.ensureProjectLoaded(p.id)));
                    } else {
                        await store.ensureProjectLoaded(selected);
                    }
                } catch (e) {
                    console.error('[costs filter] failed to load project data:', e);
                } finally {
                    costsFilterSelect.disabled = false;
                    costsFilterSelect.style.opacity = '';
                }
                this._renderCostsView();
            });
        }

        // Bind actual cost edits
        container.querySelectorAll('.costs-actual-input').forEach(input => {
            input.addEventListener('change', (e) => {
                const taskId = e.target.dataset.taskId;
                const val = parseFloat(e.target.value) || 0;
                store.updateTask(taskId, { actualCost: val });
                this._renderCostsView();
            });
        });

        // Click on task row to open edit modal
        container.querySelectorAll('.costs-task-row').forEach(row => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('.costs-actual-input')) return;
                const taskId = row.dataset.taskId;
                if (taskId) taskModal.openEdit(taskId);
            });
        });
    }

    /* ---- Dashboard ---- */

    _renderDashboard() {
        const container = $('#dashboardView');
        if (!container) return;

        const allProjects = store.getProjects();
        if (this._dashboardFilterProjectId === null) {
            const active = store.getActiveProject();
            this._dashboardFilterProjectId = active ? active.id : 'all';
        }
        let filterId = this._dashboardFilterProjectId;
        if (filterId !== 'all' && !allProjects.find(p => p.id === filterId)) {
            filterId = 'all';
            this._dashboardFilterProjectId = 'all';
        }
        const projects = filterId === 'all' ? allProjects : allProjects.filter(p => p.id === filterId);
        const allNotifs = this._getNotifications().filter(n => filterId === 'all' || n.projectId === filterId);
        this._dashboardNotifs = allNotifs; // keep reference for dismiss handlers
        const today = formatDateISO(new Date());

        // Global KPIs across filtered projects
        let totalTasks = 0, completedTasks = 0, activeTasks = 0, totalProgress = 0, projectCount = projects.length;
        let totalBudget = 0, totalBudgetUsed = 0;
        const projectStats = [];

        projects.forEach(p => {
            const tasks = this._getFilteredTasks(false, p.id);
            const done = tasks.filter(t => t.progress >= 100).length;
            const active = tasks.length - done;
            const avg = tasks.length ? Math.round(tasks.reduce((s, t) => s + (t.progress || 0), 0) / tasks.length) : 0;
            const overdue = tasks.filter(t => t.endDate && t.endDate < today && t.progress < 100).length;
            const costs = store.getTaskCosts(p.id);

            totalTasks += tasks.length;
            completedTasks += done;
            activeTasks += active;
            totalProgress += avg;
            totalBudget += costs.totalCost;
            totalBudgetUsed += costs.totalCostDone;

            projectStats.push({ project: p, taskCount: tasks.length, done, active, progress: avg, overdue, costs });
        });

        const avgProgress = projectCount ? Math.round(totalProgress / projectCount) : 0;
        const budgetPct = totalBudget > 0 ? Math.round((totalBudgetUsed / totalBudget) * 100) : 0;

        // Gather upcoming/overdue tasks across all projects for the dashboard
        const allUpcoming = [];
        projects.forEach(p => {
            this._getFilteredTasks(false, p.id).filter(t => t.progress < 100).forEach(t => {
                const daysLeft = Math.ceil((parseISO(t.endDate) - new Date()) / (1000 * 60 * 60 * 24));
                allUpcoming.push({ ...t, projectName: p.name, daysLeft });
            });
        });
        this._dashUpcomingItems = allUpcoming;
        if (!this._prioritySort) this._prioritySort = { col: 'daysLeft', dir: 'asc' };

        container.innerHTML = `
        <div class="dashboard-grid">
            <!-- Project filter -->
            <div style="grid-column: 1 / -1; display:flex; align-items:center; gap:10px; margin-bottom:4px;">
                <label for="dashboardProjectFilter" style="font-size:13px; font-weight:600; color:var(--text-secondary);">${t('dashboard.filterLabel')}</label>
                <select id="dashboardProjectFilter" class="select filter-select" style="min-width:200px;">
                    <option value="all"${filterId === 'all' ? ' selected' : ''}>${t('dashboard.allProjects')}</option>
                    ${allProjects.map(p => `<option value="${p.id}"${filterId === p.id ? ' selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
                </select>
            </div>
            <!-- KPI Cards -->
            <div class="dashboard-card" style="grid-column: 1 / -1;">
                <h3>${t('dashboard.overview')}</h3>
                <div class="dashboard-kpi-grid">
                    <div class="dashboard-kpi">
                        <div class="kpi-value">${projectCount}</div>
                        <div class="kpi-label">${t('dashboard.kpi.projects')}</div>
                    </div>
                    <div class="dashboard-kpi">
                        <div class="kpi-value">${totalTasks}</div>
                        <div class="kpi-label">${t('dashboard.kpi.totalTasks')}</div>
                    </div>
                    <div class="dashboard-kpi">
                        <div class="kpi-value">${activeTasks}</div>
                        <div class="kpi-label">${t('dashboard.kpi.activeTasks')}</div>
                    </div>
                    <div class="dashboard-kpi">
                        <div class="kpi-value">${completedTasks}</div>
                        <div class="kpi-label">${t('dashboard.kpi.completed')}</div>
                    </div>
                    <div class="dashboard-kpi">
                        <div class="kpi-value">${avgProgress}%</div>
                        <div class="kpi-label">${t('dashboard.kpi.avgProgress')}</div>
                    </div>
                    <div class="dashboard-kpi">
                        <div class="kpi-value" style="${budgetPct > 90 ? 'color:#EF4444' : budgetPct > 75 ? 'color:#F59E0B' : ''}">${totalBudget > 0 ? budgetPct + '%' : '-'}</div>
                        <div class="kpi-label">${t('dashboard.kpi.budgetConsumed')}</div>
                    </div>
                    <div class="dashboard-kpi">
                        <div class="kpi-value">${totalBudget > 0 ? formatCurrency(totalBudget) : '-'}</div>
                        <div class="kpi-label">${t('dashboard.kpi.totalBudget')}</div>
                    </div>
                </div>
            </div>

            <!-- Projects breakdown -->
            <div class="dashboard-card">
                <h3>${t('dashboard.projects', { count: projectCount })}</h3>
                ${projectStats.map(ps => {
                    const color = ps.progress >= 100 ? '#10B981' : ps.overdue > 0 ? '#EF4444' : '#6366F1';
                    return `<div class="dashboard-project-row" data-project-id="${ps.project.id}" style="cursor:pointer;">
                        <div class="dashboard-project-name">${escapeHtml(ps.project.name)}</div>
                        <div class="dashboard-progress-bar">
                            <div class="dashboard-progress-fill" style="width:${ps.progress}%;background:${color};"></div>
                        </div>
                        <div class="dashboard-progress-pct" style="color:${color}">${ps.progress}%</div>
                    </div>`;
                }).join('')}
            </div>

            <!-- Alerts -->
            <div class="dashboard-card">
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.75rem;">
                    <h3 style="margin:0;">${t('dashboard.alerts', { count: allNotifs.length })}</h3>
                    ${allNotifs.length > 0 ? `<button id="dashClearAllAlerts" class="dashboard-alerts-clear">Tout supprimer</button>` : ''}
                </div>
                ${allNotifs.length === 0
                    ? `<div class="notif-empty">${t('dashboard.noAlerts')}</div>`
                    : `<ul id="dashAlertList" class="dashboard-alert-list">${allNotifs.slice(0, 15).map((n, idx) => {
                        const dotColor = n.type === 'danger' ? 'red' : n.type === 'warning' ? 'orange' : 'blue';
                        return `<li class="dashboard-alert-item" data-notif-idx="${idx}" style="display:flex;align-items:center;gap:0.5rem;">
                            <span class="dashboard-alert-dot ${dotColor}" style="flex-shrink:0;"></span>
                            <span style="flex:1;">${n.text}${n.sub ? ` <span style="color:var(--text-tertiary);font-size:11px;">- ${n.sub}</span>` : ''}</span>
                            <button class="dash-alert-dismiss" data-notif-idx="${idx}" title="Supprimer" style="background:none;border:none;cursor:pointer;color:#9ca3af;font-size:1rem;line-height:1;padding:0 0 0 4px;flex-shrink:0;">&times;</button>
                        </li>`;
                    }).join('')}${allNotifs.length > 15 ? `<li class="dashboard-alert-item" style="color:var(--text-tertiary);">${t('dashboard.moreAlerts', { count: allNotifs.length - 15 })}</li>` : ''}</ul>`}
            </div>

            <!-- Tâches à venir / en retard -->
            <div class="dashboard-card" style="grid-column: 1 / -1;">
                <h3>${t('dashboard.priorityTasks', { count: this._dashUpcomingItems.length })}</h3>
                ${this._dashUpcomingItems.length === 0
                    ? `<div class="notif-empty">${t('dashboard.noTasks')}</div>`
                    : `<div style="overflow-x:auto;">
                        <table class="cost-table" id="priorityTable">
                            <thead><tr>
                                <th class="sortable" data-sort="name">${t('dashboard.col.task')} <span class="sort-icon">↕</span></th>
                                <th class="sortable" data-sort="projectName">${t('dashboard.col.project')} <span class="sort-icon">↕</span></th>
                                <th class="sortable" style="text-align:center;" data-sort="priority">${t('dashboard.col.priority')} <span class="sort-icon">↕</span></th>
                                <th class="sortable" style="text-align:center;" data-sort="daysLeft">${t('dashboard.col.deadline')} <span class="sort-icon">↕</span></th>
                                <th class="sortable" style="text-align:center;" data-sort="progress">${t('dashboard.col.progress')} <span class="sort-icon">↕</span></th>
                                <th class="sortable" style="text-align:center;" data-sort="status">${t('dashboard.col.status')} <span class="sort-icon">↕</span></th>
                            </tr></thead>
                            <tbody id="priorityTableBody">${this._renderPriorityTableRows()}</tbody>
                        </table>
                    </div>`}
            </div>

            <!-- Tableau des coûts par tâche -->
            ${this._renderDashboardCostTable(projectStats)}

            <!-- Récapitulatif Permis -->
            ${this._renderDashboardPermitSection(projects)}
        </div>`;

        // Click handler to switch to project
        container.querySelectorAll('[data-project-id]').forEach(row => {
            row.addEventListener('click', async () => {
                await store.setActiveProject(row.dataset.projectId);
                this._dashboardFilterProjectId = null;
                this._costsFilterProjectId = null;
                ganttRenderer.render();
                ganttRenderer.setVisibleTaskIds(null);
                this._renderStats();
                this._renderProjectName();
                this._refreshPhaseFilter();
                // Switch to timeline view
                this._switchView('timeline');
                const tabs = $$('.tab[role="tab"]');
                tabs.forEach(t => {
                    t.classList.toggle('active', t.dataset.view === 'timeline');
                    t.setAttribute('aria-selected', t.dataset.view === 'timeline' ? 'true' : 'false');
                });
            });
        });

        // Dashboard alerts: individual dismiss + clear-all
        const _dismissDashNotif = (idx) => {
            const n = this._dashboardNotifs[idx];
            if (!n) return;
            if (n._supId) {
                supabaseStore.deleteNotification(n._supId).catch(e => syncLog.record('suppression notification', e));
                this._supabaseNotifs = this._supabaseNotifs.filter(s => s.id !== n._supId);
            } else {
                this._dismissNotification(this._notifKey(n));
            }
            this._updateNotifications();
            this._renderDashboard();
        };

        container.querySelectorAll('.dash-alert-dismiss').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                _dismissDashNotif(parseInt(btn.dataset.notifIdx, 10));
            });
        });

        const clearAllBtn = container.querySelector('#dashClearAllAlerts');
        if (clearAllBtn) {
            clearAllBtn.addEventListener('click', () => {
                (this._dashboardNotifs || []).forEach(n => {
                    if (n._supId) {
                        supabaseStore.deleteNotification(n._supId).catch(e => syncLog.record('suppression notification', e));
                        this._supabaseNotifs = this._supabaseNotifs.filter(s => s.id !== n._supId);
                    } else {
                        const dismissed = this._getDismissedNotifs();
                        dismissed.add(this._notifKey(n));
                        localStorage.setItem('gantt_dismissed_notifs', JSON.stringify([...dismissed]));
                    }
                });
                this._updateNotifications();
                this._renderDashboard();
            });
        }

        // Project filter dropdown
        const filterSelect = container.querySelector('#dashboardProjectFilter');
        if (filterSelect) {
            filterSelect.addEventListener('change', () => {
                this._dashboardFilterProjectId = filterSelect.value;
                this._renderDashboard();
            });
        }

        // PDF export button for permits
        const permitPdfBtn = container.querySelector('#dashboardPermitPdfBtn');
        if (permitPdfBtn) {
            permitPdfBtn.addEventListener('click', () => this._exportPermitsPDF());
        }

        // Sort handlers for both tables
        this._bindDashboardSortHandlers(container);
    }

    _renderPriorityTableRows() {
        const priorityOrder = { high: 0, medium: 1, low: 2 };
        const statusOrder = { in_progress: 0, todo: 1, done: 2 };
        const { col, dir } = this._prioritySort;
        const sorted = [...this._dashUpcomingItems].sort((a, b) => {
            let va, vb;
            if (col === 'priority') { va = priorityOrder[a.priority] ?? 3; vb = priorityOrder[b.priority] ?? 3; }
            else if (col === 'status') { va = statusOrder[a.status] ?? 3; vb = statusOrder[b.status] ?? 3; }
            else if (col === 'name' || col === 'projectName') { va = (a[col] || '').toLowerCase(); vb = (b[col] || '').toLowerCase(); return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va); }
            else { va = a[col] ?? 0; vb = b[col] ?? 0; }
            return dir === 'asc' ? va - vb : vb - va;
        });
        const priorityColors  = { high: '#EF4444', medium: '#F59E0B', low: '#10B981' };
        const priorityLabels  = { high: t('task.priority.high'), medium: t('task.priority.medium'), low: t('task.priority.low') };
        const statusLabels    = { in_progress: t('task.status.inProgress'), done: t('task.status.done'), todo: t('task.status.todo') };
        return sorted.slice(0, 10).map(task => {
            const isOverdue = task.daysLeft < 0;
            const isUrgent  = !isOverdue && task.daysLeft <= 3;
            const deadlineColor = isOverdue ? '#EF4444' : isUrgent ? '#F59E0B' : 'var(--text-secondary)';
            const deadlineText  = isOverdue ? `<strong>${t('dashboard.deadline.overdue', { days: Math.abs(task.daysLeft) })}</strong>` : task.daysLeft === 0 ? `<strong>${t('dashboard.deadline.today')}</strong>` : t('dashboard.deadline.daysLeft', { days: task.daysLeft });
            const pColor   = priorityColors[task.priority] || '#64748B';
            const barColor = task.progress > 0 ? 'var(--color-primary)' : 'var(--border-default,#E2E8F0)';
            return `<tr>
                <td class="dt-name">${escapeHtml(task.name)}</td>
                <td class="dt-secondary">${escapeHtml(task.projectName)}</td>
                <td class="dt-center"><span class="dt-badge" style="background:${pColor}18;color:${pColor};border-color:${pColor}35;">${priorityLabels[task.priority] || task.priority || '—'}</span></td>
                <td class="dt-center dt-deadline" style="color:${deadlineColor};">${deadlineText}</td>
                <td class="dt-center">
                    <div class="dt-progress-wrap">
                        <div class="dt-progress-bar"><div class="dt-progress-fill" style="width:${task.progress}%;background:${barColor};"></div></div>
                        <span class="dt-secondary">${task.progress}%</span>
                    </div>
                </td>
                <td class="dt-center dt-secondary">${statusLabels[task.status] || task.status || '—'}</td>
            </tr>`;
        }).join('');
    }

    _renderCostTableRows() {
        const { col, dir } = this._costSort;
        const sorted = [...this._dashAllTaskCosts].sort((a, b) => {
            let va, vb;
            if (col === 'name') { va = (a.task.name || '').toLowerCase(); vb = (b.task.name || '').toLowerCase(); return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va); }
            if (col === 'resources') { va = (a.assignedResources[0]?.name || '').toLowerCase(); vb = (b.assignedResources[0]?.name || '').toLowerCase(); return dir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va); }
            if (col === 'progress') { va = a.task.progress ?? 0; vb = b.task.progress ?? 0; }
            else { va = a[col] ?? 0; vb = b[col] ?? 0; }
            return dir === 'asc' ? va - vb : vb - va;
        });
        return sorted.map(tc => {
            const resNames = tc.assignedResources.map(r => escapeHtml(r.name)).join(', ') || '<em>—</em>';
            const rates    = tc.assignedResources.map(r => formatRate(r.hourlyRate, 'hourly')).join(', ') || '—';
            const pct      = tc.cost > 0 ? Math.round((tc.costDone / tc.cost) * 100) : 0;
            const barColor = tc.task.progress >= 100 ? '#10B981' : tc.task.progress > 0 ? 'var(--color-primary)' : 'var(--border-default,#E2E8F0)';
            const fixedTip = tc.fixedCosts?.length > 0 ? ` title="${escapeHtml(tc.fixedCosts.map(fc => fc.name + ' : ' + formatCurrency(fc.amount)).join('\n'))}"` : '';
            return `<tr>
                <td class="dt-name">${escapeHtml(tc.task.name)}</td>
                <td>${resNames}</td>
                <td class="dt-center dt-secondary">${rates}</td>
                <td class="dt-center">${tc.durationDays}j</td>
                <td class="dt-right dt-secondary"${fixedTip} style="${tc.fixedCost > 0 ? 'color:var(--text-primary)' : ''}">${tc.fixedCost > 0 ? formatCurrency(tc.fixedCost) : '—'}${tc.fixedCosts?.length > 1 ? ` <span class="fixed-costs-badge">${tc.fixedCosts.length}</span>` : ''}</td>
                <td class="dt-right dt-bold">${formatCurrency(tc.cost)}</td>
                <td class="dt-right dt-secondary">${formatCurrency(tc.costDone)}</td>
                <td class="dt-center" style="width:80px;">
                    <div class="dt-bar"><div class="dt-bar-fill" style="width:${pct}%;background:${barColor};"></div></div>
                </td>
            </tr>`;
        }).join('');
    }

    _bindDashboardSortHandlers(container) {
        const updateHeaders = (table, sortState) => {
            table.querySelectorAll('th[data-sort]').forEach(th => {
                const icon = th.querySelector('.sort-icon');
                if (!icon) return;
                if (th.dataset.sort === sortState.col) {
                    th.classList.add(sortState.dir === 'asc' ? 'sorted-asc' : 'sorted-desc');
                    th.classList.remove(sortState.dir === 'asc' ? 'sorted-desc' : 'sorted-asc');
                    icon.textContent = sortState.dir === 'asc' ? '↑' : '↓';
                } else {
                    th.classList.remove('sorted-asc', 'sorted-desc');
                    icon.textContent = '↕';
                }
            });
        };

        const priorityTable = container.querySelector('#priorityTable');
        if (priorityTable) {
            updateHeaders(priorityTable, this._prioritySort);
            priorityTable.querySelectorAll('th[data-sort]').forEach(th => {
                th.addEventListener('click', () => {
                    const col = th.dataset.sort;
                    if (this._prioritySort.col === col) {
                        this._prioritySort.dir = this._prioritySort.dir === 'asc' ? 'desc' : 'asc';
                    } else {
                        this._prioritySort = { col, dir: 'asc' };
                    }
                    const tbody = container.querySelector('#priorityTableBody');
                    if (tbody) tbody.innerHTML = this._renderPriorityTableRows();
                    updateHeaders(priorityTable, this._prioritySort);
                });
            });
        }

        const costTable = container.querySelector('#costTable');
        if (costTable) {
            updateHeaders(costTable, this._costSort);
            costTable.querySelectorAll('th[data-sort]').forEach(th => {
                th.addEventListener('click', () => {
                    const col = th.dataset.sort;
                    if (this._costSort.col === col) {
                        this._costSort.dir = this._costSort.dir === 'asc' ? 'desc' : 'asc';
                    } else {
                        this._costSort = { col, dir: col === 'name' || col === 'resources' ? 'asc' : 'desc' };
                    }
                    const tbody = container.querySelector('#costTableBody');
                    if (tbody) tbody.innerHTML = this._renderCostTableRows();
                    updateHeaders(costTable, this._costSort);
                });
            });
        }
    }

    _renderDashboardCostTable(projectStats) {
        // Gather all task costs across projects (only tasks with actual costs)
        const allTaskCosts = [];
        projectStats.forEach(ps => {
            if (!ps.costs) return;
            ps.costs.tasks.forEach(tc => {
                if (tc.cost > 0) allTaskCosts.push({ ...tc, projectName: ps.project.name });
            });
        });

        if (allTaskCosts.length === 0) {
            return `<div class="dashboard-card" style="grid-column: 1 / -1;">
                <h3>Coûts par tâche</h3>
                <div class="notif-empty">Aucune tâche avec des coûts (ressources ou coûts fixes)</div>
            </div>`;
        }

        this._dashAllTaskCosts = allTaskCosts;
        if (!this._costSort) this._costSort = { col: 'cost', dir: 'desc' };

        const totalCost     = allTaskCosts.reduce((s, tc) => s + tc.cost, 0);
        const totalCostDone = allTaskCosts.reduce((s, tc) => s + tc.costDone, 0);
        const totalFixed    = allTaskCosts.reduce((s, tc) => s + (tc.fixedCost || 0), 0);

        return `<div class="dashboard-card" style="grid-column: 1 / -1;">
            <h3>${t('dashboard.costTable.title')}</h3>
            <div style="overflow-x:auto;">
                <table class="cost-table" id="costTable">
                    <thead>
                        <tr>
                            <th class="sortable" data-sort="name">${t('dashboard.col.task')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" data-sort="resources">${t('dashboard.col.resourceCol')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" style="text-align:center;" data-sort="rate">${t('dashboard.col.rate')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" style="text-align:center;" data-sort="durationDays">${t('dashboard.col.duration')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" style="text-align:right;min-width:100px;" data-sort="fixedCost">${t('dashboard.col.fixedCost')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" style="text-align:right;min-width:100px;" data-sort="cost">${t('dashboard.col.totalCost')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" style="text-align:right;min-width:100px;" data-sort="costDone">${t('dashboard.col.consumed')} <span class="sort-icon">↕</span></th>
                            <th class="sortable" style="text-align:center;" data-sort="progress">${t('dashboard.col.advancement')} <span class="sort-icon">↕</span></th>
                        </tr>
                    </thead>
                    <tbody id="costTableBody">${this._renderCostTableRows()}</tbody>
                    <tfoot>
                        <tr class="dt-total">
                            <td colspan="4">${t('dashboard.total')}</td>
                            <td class="dt-right">${totalFixed > 0 ? formatCurrency(totalFixed) : '—'}</td>
                            <td class="dt-right">${formatCurrency(totalCost)}</td>
                            <td class="dt-right">${formatCurrency(totalCostDone)}</td>
                            <td></td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>`;
    }

    _renderDashboardPermitSection(projects) {
        const allPermits = [];
        projects.forEach(p => {
            const tasks = store.getTasks(p.id);
            tasks.filter(t => t.isPermit).forEach(t => {
                allPermits.push({ ...t, projectName: p.name });
            });
        });

        if (allPermits.length === 0) {
            return `<div class="dashboard-card" style="grid-column: 1 / -1;">
                <h3>${t('dashboard.permit.title', { count: 0 })}</h3>
                <div class="notif-empty">${t('dashboard.permit.empty')}</div>
            </div>`;
        }

        // Sort by status order then by deposit date
        allPermits.sort((a, b) => {
            const oa = (PERMIT_STATUSES[a.permitStatus] || {}).order || 0;
            const ob = (PERMIT_STATUSES[b.permitStatus] || {}).order || 0;
            if (oa !== ob) return oa - ob;
            return (a.depositDate || '').localeCompare(b.depositDate || '');
        });

        // KPIs
        const total = allPermits.length;
        const granted = allPermits.filter(p => p.permitStatus === 'granted' || p.permitStatus === 'granted_conditions').length;
        const pending = allPermits.filter(p => ['submitted', 'completeness', 'additional_docs', 'under_review'].includes(p.permitStatus)).length;
        const refused = allPermits.filter(p => p.permitStatus === 'refused').length;
        const appealCleared = allPermits.filter(p => p.permitStatus === 'appeal_cleared').length;

        const rows = allPermits.map(permit => {
            const typeLabel = PERMIT_TYPES[permit.permitType] ? t(`permit.type.${permit.permitType}`) : (escapeHtml(permit.permitType) || '-');
            const statusInfo = PERMIT_STATUSES[permit.permitStatus] || { color: '#64748B' };
            const statusLabel = PERMIT_STATUSES[permit.permitStatus] ? t(`permit.status.${permit.permitStatus}`) : (escapeHtml(permit.permitStatus) || '-');
            const deadlines = calculatePermitDeadlines(permit);
            let nextDeadline = '';
            if (deadlines.suspended) {
                nextDeadline = `<span style="color:#F59E0B;">${t('dashboard.permit.suspended')}</span>`;
            } else if (deadlines.decisionDeadline && (permit.permitStatus !== 'granted' && permit.permitStatus !== 'granted_conditions' && permit.permitStatus !== 'refused')) {
                /* parseISO, pas new Date : deadlines.decisionDeadline est une date
                   calendaire pure. Sous un fuseau negatif, new Date() aurait
                   sous-estime le nombre de jours restants d'une unite,
                   pouvant afficher un delai comme depasse un jour trop tot. */
                const dl = parseISO(deadlines.decisionDeadline);
                const daysLeft = Math.ceil((dl - new Date()) / (1000 * 60 * 60 * 24));
                const color = daysLeft <= 3 ? '#EF4444' : daysLeft <= 14 ? '#F59E0B' : 'var(--text-secondary)';
                nextDeadline = `<span style="color:${color};">${t('dashboard.permit.decisionLabel')}: ${formatDateDisplay(deadlines.decisionDeadline)}${daysLeft >= 0 ? ` ${t('dashboard.permit.daysLeft', { days: daysLeft })}` : ` ${t('dashboard.permit.overdue')}`}</span>`;
            } else if (deadlines.appealEndDate && (permit.permitStatus === 'granted' || permit.permitStatus === 'granted_conditions')) {
                nextDeadline = `${t('dashboard.permit.appealLabel')}: ${formatDateDisplay(deadlines.appealEndDate)}`;
            } else if (deadlines.expiryDate && permit.permitStatus === 'appeal_cleared') {
                nextDeadline = `${t('dashboard.permit.expiryLabel')}: ${formatDateDisplay(deadlines.expiryDate)}`;
            }

            return `<tr class="dashboard-permit-row">
                <td style="font-weight:500;">${escapeHtml(permit.name)}</td>
                <td style="color:var(--text-secondary);">${escapeHtml(permit.projectName)}</td>
                <td>${typeLabel}</td>
                <td><span class="dashboard-permit-badge" style="background:${statusInfo.color}20;color:${statusInfo.color};border:1px solid ${statusInfo.color}40;">${statusLabel}</span></td>
                <td style="color:var(--text-secondary);">${permit.depositDate ? formatDateDisplay(permit.depositDate) : '-'}</td>
                <td style="font-size:11px;">${nextDeadline || '-'}</td>
            </tr>`;
        }).join('');

        return `<div class="dashboard-card" style="grid-column: 1 / -1;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                <h3>${t('dashboard.permit.title', { count: total })}</h3>
                <button id="dashboardPermitPdfBtn" class="btn btn-secondary" style="font-size:12px;padding:4px 12px;display:flex;align-items:center;gap:6px;">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M6 9l6 6 6-6"/></svg>
                    Export PDF
                </button>
            </div>
            <div class="dashboard-permit-kpis">
                <div class="dashboard-permit-kpi"><span class="kpi-value" style="color:#3B82F6;">${total}</span><span class="kpi-label">${t('dashboard.permit.kpi.total')}</span></div>
                <div class="dashboard-permit-kpi"><span class="kpi-value" style="color:#F59E0B;">${pending}</span><span class="kpi-label">${t('dashboard.permit.kpi.inReview')}</span></div>
                <div class="dashboard-permit-kpi"><span class="kpi-value" style="color:#10B981;">${granted}</span><span class="kpi-label">${t('dashboard.permit.kpi.granted')}</span></div>
                <div class="dashboard-permit-kpi"><span class="kpi-value" style="color:#EF4444;">${refused}</span><span class="kpi-label">${t('dashboard.permit.kpi.refused')}</span></div>
                <div class="dashboard-permit-kpi"><span class="kpi-value" style="color:#065F46;">${appealCleared}</span><span class="kpi-label">${t('dashboard.permit.kpi.cleared')}</span></div>
            </div>
            <div style="overflow-x:auto;margin-top:12px;">
                <table class="dashboard-permit-table">
                    <thead><tr>
                        <th>${t('dashboard.permit.col.permit')}</th><th>${t('dashboard.col.project')}</th><th>${t('dashboard.permit.col.type')}</th><th>${t('dashboard.col.status')}</th><th>${t('dashboard.permit.col.deposit')}</th><th>${t('dashboard.permit.col.deadline')}</th>
                    </tr></thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        </div>`;
    }

    _exportPermitsPDF() {
        const projects = store.getProjects();
        const allPermits = [];
        projects.forEach(p => {
            const tasks = store.getTasks(p.id);
            tasks.filter(t => t.isPermit).forEach(t => {
                allPermits.push({ ...t, projectName: p.name });
            });
        });

        if (allPermits.length === 0) {
            this._showToast(t('toast.noPermitsToExport'), 'warning');
            return;
        }

        allPermits.sort((a, b) => {
            const oa = (PERMIT_STATUSES[a.permitStatus] || {}).order || 0;
            const ob = (PERMIT_STATUSES[b.permitStatus] || {}).order || 0;
            if (oa !== ob) return oa - ob;
            return (a.depositDate || '').localeCompare(b.depositDate || '');
        });

        const total = allPermits.length;
        const granted = allPermits.filter(p => p.permitStatus === 'granted' || p.permitStatus === 'granted_conditions').length;
        const pending = allPermits.filter(p => ['submitted', 'completeness', 'additional_docs', 'under_review'].includes(p.permitStatus)).length;
        const refused = allPermits.filter(p => p.permitStatus === 'refused').length;
        const draft = allPermits.filter(p => p.permitStatus === 'draft').length;
        const appealCleared = allPermits.filter(p => p.permitStatus === 'appeal_cleared').length;

        let html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Récapitulatif Permis</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;color-adjust:exact}
body{font-family:'Segoe UI',Tahoma,Geneva,Verdana,sans-serif;font-size:11px;color:#1e293b;padding:30px}
h1{font-size:20px;margin-bottom:4px;color:#6366F1}
h2{font-size:15px;color:#1e293b;margin:24px 0 10px;padding-bottom:6px;border-bottom:2px solid #6366F1}
.subtitle{color:#64748b;font-size:12px;margin-bottom:20px}
.stats{display:flex;gap:16px;margin-bottom:24px;padding:14px;background:#f8fafc;border-radius:8px;flex-wrap:wrap}
.stat{text-align:center;flex:1;min-width:80px}.stat-val{font-size:22px;font-weight:700}.stat-lbl{color:#64748b;font-size:10px;margin-top:2px}
table{width:100%;border-collapse:collapse;margin-bottom:20px}
th{background:#f1f5f9;padding:8px 10px;text-align:left;font-size:10px;text-transform:uppercase;border-bottom:2px solid #e2e8f0;color:#64748b}
td{padding:8px 10px;border-bottom:1px solid #f1f5f9;font-size:11px}
tr:nth-child(even){background:#fafbfc}
.badge{display:inline-block;padding:2px 8px;border-radius:12px;font-size:9px;font-weight:600}
.section-title{font-size:13px;font-weight:600;margin:16px 0 8px;color:#334155}
.deadline-warn{color:#F59E0B}.deadline-urgent{color:#EF4444}.deadline-ok{color:#64748b}
.detail-grid{display:grid;grid-template-columns:140px 1fr;gap:4px 12px;font-size:11px;margin-bottom:12px;padding:10px;background:#f8fafc;border-radius:6px;border-left:3px solid #6366F1}
.detail-label{color:#64748b;font-weight:500}.detail-value{color:#1e293b}
.permit-block{margin-bottom:16px;page-break-inside:avoid}
.footer{margin-top:24px;text-align:center;color:#94a3b8;font-size:9px;border-top:1px solid #e2e8f0;padding-top:10px}
@media print{body{padding:15px}@page{margin:10mm;size:A4 portrait}*{-webkit-print-color-adjust:exact !important;print-color-adjust:exact !important}}
.page-break{page-break-before:always}
</style></head><body>
<h1>Récapitulatif des Permis de Construire</h1>
<div class="subtitle">Généré le ${new Date().toLocaleDateString('fr-FR')} à ${new Date().toLocaleTimeString('fr-FR')} — ${total} permis sur ${projects.length} projet${projects.length > 1 ? 's' : ''}</div>
<div class="stats">
<div class="stat"><div class="stat-val" style="color:#3B82F6;">${total}</div><div class="stat-lbl">Total permis</div></div>
<div class="stat"><div class="stat-val" style="color:#64748B;">${draft}</div><div class="stat-lbl">En préparation</div></div>
<div class="stat"><div class="stat-val" style="color:#F59E0B;">${pending}</div><div class="stat-lbl">En instruction</div></div>
<div class="stat"><div class="stat-val" style="color:#10B981;">${granted}</div><div class="stat-lbl">Accordés</div></div>
<div class="stat"><div class="stat-val" style="color:#EF4444;">${refused}</div><div class="stat-lbl">Refusés</div></div>
<div class="stat"><div class="stat-val" style="color:#065F46;">${appealCleared}</div><div class="stat-lbl">Purgés de recours</div></div>
</div>

<h2>Tableau récapitulatif</h2>
<table><thead><tr><th>Permis</th><th>Projet</th><th>Type</th><th>Statut</th><th>Dépôt</th><th>Échéance décision</th><th>Purge recours</th><th>Péremption</th></tr></thead><tbody>`;

        allPermits.forEach(permit => {
            const typeLabel = PERMIT_TYPES[permit.permitType] ? t(`permit.type.${permit.permitType}`) : (escapeHtml(permit.permitType) || '-');
            const statusInfo = PERMIT_STATUSES[permit.permitStatus] || { color: '#64748B' };
            const statusLabel = PERMIT_STATUSES[permit.permitStatus] ? t(`permit.status.${permit.permitStatus}`) : (escapeHtml(permit.permitStatus) || '-');
            const deadlines = calculatePermitDeadlines(permit);

            let decisionCol = '-';
            if (deadlines.suspended) {
                decisionCol = '<span style="color:#F59E0B;">Suspendu</span>';
            } else if (deadlines.decisionDeadline) {
                decisionCol = formatDateDisplay(deadlines.decisionDeadline);
            }

            html += `<tr>
                <td style="font-weight:500;">${escapeHtml(permit.name)}</td>
                <td>${escapeHtml(permit.projectName)}</td>
                <td>${typeLabel}</td>
                <td><span class="badge" style="background:${statusInfo.color}20;color:${statusInfo.color};">${statusLabel}</span></td>
                <td>${permit.depositDate ? formatDateDisplay(permit.depositDate) : '-'}</td>
                <td>${decisionCol}</td>
                <td>${deadlines.appealEndDate ? formatDateDisplay(deadlines.appealEndDate) : '-'}</td>
                <td>${deadlines.expiryDate ? formatDateDisplay(deadlines.expiryDate) : '-'}</td>
            </tr>`;
        });

        html += `</tbody></table>

<div class="page-break"></div>
<h2>Détail par permis</h2>`;

        allPermits.forEach(permit => {
            const typeInfo = PERMIT_TYPES[permit.permitType] || { label: permit.permitType };
            const statusInfo = PERMIT_STATUSES[permit.permitStatus] || { label: permit.permitStatus, color: '#64748B' };
            /* Calcules ici comme dans le tableau recapitulatif : ils n'etaient
               declares que dans sa boucle, et les relire dans celle-ci levait
               une ReferenceError avant window.open. La fenetre ne s'ouvrait
               jamais des qu'un permis existait. Un type ou un statut hors
               liste vient tel quel de la base (texte libre) : echappe, comme
               le titre ci-dessous, la fenetre etant remplie par
               document.write. */
            const typeLabel = PERMIT_TYPES[permit.permitType] ? t(`permit.type.${permit.permitType}`) : (escapeHtml(permit.permitType) || '-');
            const statusLabel = PERMIT_STATUSES[permit.permitStatus] ? t(`permit.status.${permit.permitStatus}`) : (escapeHtml(permit.permitStatus) || '-');
            const deadlines = calculatePermitDeadlines(permit);

            html += `<div class="permit-block">
                <div class="section-title" style="color:${statusInfo.color};">${escapeHtml(permit.name)} — ${escapeHtml(typeInfo.label)}</div>
                <div class="detail-grid">
                    <div class="detail-label">Projet</div><div class="detail-value">${escapeHtml(permit.projectName)}</div>
                    <div class="detail-label">${t('permit.type.label')}</div><div class="detail-value">${typeLabel}</div>
                    <div class="detail-label">${t('permit.status.label')}</div><div class="detail-value"><span class="badge" style="background:${statusInfo.color}20;color:${statusInfo.color};">${statusLabel}</span></div>
                    <div class="detail-label">${t('permit.abf.label')}</div><div class="detail-value">${permit.abfSector ? t('misc.yes') : t('misc.no')}</div>
                    <div class="detail-label">${t('permit.deposit.label')}</div><div class="detail-value">${permit.depositDate ? formatDateDisplay(permit.depositDate) : '-'}</div>
                    <div class="detail-label">${t('permit.completeness.label')}</div><div class="detail-value">${permit.completenessDate ? formatDateDisplay(permit.completenessDate) : '-'}</div>
                    ${permit.additionalDocsRequestDate ? `<div class="detail-label">${t('permit.addDocsReq.label')}</div><div class="detail-value">${formatDateDisplay(permit.additionalDocsRequestDate)}</div>` : ''}
                    ${permit.additionalDocsResponseDate ? `<div class="detail-label">${t('permit.addDocsResp.label')}</div><div class="detail-value">${formatDateDisplay(permit.additionalDocsResponseDate)}</div>` : ''}
                    <div class="detail-label">${t('permit.deadline.instruction')}</div><div class="detail-value">${deadlines.instructionMonths ? t('permit.deadline.instructionMonths', { months: deadlines.instructionMonths }) : '-'}</div>
                    <div class="detail-label">${t('permit.deadline.provisional')}</div><div class="detail-value">${deadlines.suspended ? `<span style="color:#F59E0B;">${t('permit.deadline.suspended')}</span>` : deadlines.decisionDeadline ? formatDateDisplay(deadlines.decisionDeadline) : '-'}</div>
                    ${permit.decisionDate ? `<div class="detail-label">${t('permit.decision.label')}</div><div class="detail-value">${formatDateDisplay(permit.decisionDate)}</div>` : ''}
                    ${permit.displayStartDate ? `<div class="detail-label">${t('permit.display.label')}</div><div class="detail-value">${formatDateDisplay(permit.displayStartDate)}</div>` : ''}
                    ${deadlines.appealEndDate ? `<div class="detail-label">${t('permit.deadline.appealPurged')}</div><div class="detail-value">${formatDateDisplay(deadlines.appealEndDate)}</div>` : ''}
                    ${deadlines.expiryDate ? `<div class="detail-label">${t('permit.deadline.expiry')}</div><div class="detail-value">${formatDateDisplay(deadlines.expiryDate)}</div>` : ''}
                </div>
            </div>`;
        });

        html += `<div class="footer">Gantly — Récapitulatif Permis — Généré le ${new Date().toLocaleDateString('fr-FR')} à ${new Date().toLocaleTimeString('fr-FR')}</div>
</body></html>`;

        const printWindow = window.open('', '_blank');
        printWindow.document.write(html);
        printWindow.document.close();
        printWindow.onload = () => { printWindow.print(); };
        this._showToast(t('toast.permitExportPdfReady'), 'success');
    }

    /* ---- Project Name ---- */

    _renderProjectName() {
        const nameEl = $('#projectName');
        if (!nameEl) return;
        const project = store.getActiveProject();
        if (project) {
            nameEl.textContent = project.name;
            /* Copie dans le sélecteur de la barre latérale ; repliée, la
               barre n'en montre que l'icône : le nom passe en infobulle. */
            const copie = $('.project-selector-nom');
            if (copie) copie.textContent = project.name;
            $('.project-selector')?.setAttribute('title', project.name);
        }

        // Bind double-click to rename (only once)
        if (!nameEl._renamebound) {
            nameEl._renamebound = true;
            nameEl.style.cursor = 'pointer';
            nameEl.title = 'Double-cliquer pour renommer';
            nameEl.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                this._startProjectRename();
            });
        }
    }

    _startProjectRename() {
        const nameEl = $('#projectName');
        if (!nameEl) return;
        const project = store.getActiveProject();
        if (!project) return;

        const input = document.createElement('input');
        input.type = 'text';
        input.value = project.name;
        input.className = 'project-rename-input';
        input.style.width = '180px';

        nameEl.textContent = '';
        nameEl.appendChild(input);
        input.focus();
        input.select();

        const finish = (save) => {
            if (input._done) return;
            input._done = true;
            const newName = input.value.trim();
            if (save && newName && newName !== project.name) {
                store.updateProject(project.id, { name: newName });
                this._showToast(t('toast.projectRenamed'), 'success');
            }
            this._renderProjectName();
        };

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); finish(true); }
            if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        });
        input.addEventListener('blur', () => finish(true));
    }

    /* ---- Toast ---- */

    _showToast(message, type = 'info') {
        const container = $('#toastContainer');
        if (!container) return;

        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;
        toast.setAttribute('role', 'alert');
        toast.setAttribute('aria-live', 'polite');
        toast.textContent = message;

        container.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('show'));

        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    /* ---- Import ---- */

    _importProject() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,.xml,.xlsx,.xls';
        input.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const ext = file.name.split('.').pop().toLowerCase();

            if (ext === 'json') {
                const reader = new FileReader();
                reader.onload = async (evt) => {
                    try {
                        const parsed = JSON.parse(evt.target.result);
                        if (parsed.type === 'full-backup') {
                            const result = await store.importAllProjects(parsed);
                            if (result) {
                                ganttRenderer.render();
                                this._renderStats();
                                this._renderProjectName();
                                this._showToast(t('toast.importProjectsCount', { count: result.count }), 'success');
                            } else {
                                this._showToast(t('toast.importErrorJson'), 'error');
                            }
                        } else {
                            const result = await store.importProject(parsed);
                            if (result) {
                                ganttRenderer.render();
                                this._renderStats();
                                this._renderProjectName();
                                this._showToast(t('toast.importProjectName', { name: result.name }), 'success');
                            } else {
                                this._showToast(t('toast.importErrorJson'), 'error');
                            }
                        }
                    } catch (e) {
                        console.error('JSON import failed:', e);
                        this._showToast(t('toast.importErrorJson'), 'error');
                    }
                };
                reader.readAsText(file);
            } else if (ext === 'xml') {
                const reader = new FileReader();
                /* async + await, et ce n'est pas cosmétique :
                   importFromMSProjectXML() est asynchrone depuis qu'elle
                   persiste. Sans le await, `result` serait une promesse —
                   toujours vraie — et le `if` ci-dessous annoncerait un succès
                   sur un import refusé, réintroduisant très exactement le
                   défaut corrigé en #32. */
                reader.onload = async (evt) => {
                    const result = await store.importFromMSProjectXML(evt.target.result);
                    if (result) {
                        ganttRenderer.render();
                        this._renderStats();
                        this._renderProjectName();
                        this._showToast(t('toast.importXmlName', { name: result.name }), 'success');
                        this._avertirImport();
                    } else {
                        this._showToast(t('toast.importErrorXml'), 'error');
                    }
                };
                reader.readAsText(file);
            } else if (ext === 'xlsx' || ext === 'xls') {
                this._importExcelFile(file);
            } else {
                this._showToast(t('toast.importFormatUnsupported'), 'error');
            }
        });
        input.click();
    }

    /** Les avertissements du dernier import (store.getAvertissementsImport) :
     *  les taches « le plus tard possible », importees en « des que
     *  possible ». Par textContent (_showToast) : les noms viennent du
     *  fichier. */
    _avertirImport() {
        const avertissements = store.getAvertissementsImport();
        /* Colonne de codes WBS (import Excel). */
        avertissements.forEach(a => {
            if (a.type === 'wbs-doublons') this._showToast(t('import.avertissement.wbsDoublons', { codes: a.codes.slice(0, 5).join(', ') }), 'warning');
            else if (a.type === 'wbs-mixte') this._showToast(t('import.avertissement.wbsMixte', { valeur: a.valeur }), 'warning');
            else if (a.type === 'wbs-phase-ignoree') this._showToast(t('import.avertissement.wbsPhaseIgnoree'), 'warning');
            else if (a.type === 'wbs-parents-absents') this._showToast(t('import.avertissement.wbsParentsAbsents', { n: a.n }), 'warning');
        });
        const alap = avertissements.filter(a => a.type === 'alap').map(a => a.nom);
        if (!alap.length) return;
        const noms = alap.slice(0, 3).map(n => `« ${n} »`).join(', ')
            + (alap.length > 3 ? ' ' + t('import.avertissement.autres', { n: alap.length - 3 }) : '');
        this._showToast(t('import.avertissement.alap', { n: alap.length, noms }), 'warning');
    }

    async _importExcelFile(file) {
        try {
            // Load SheetJS dynamically if not already loaded
            if (typeof XLSX === 'undefined') {
                await new Promise((resolve, reject) => {
                    const script = document.createElement('script');
                    script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
                    script.onload = resolve;
                    script.onerror = () => reject(new Error('Impossible de charger la bibliothèque Excel'));
                    document.head.appendChild(script);
                });
            }
            const data = await file.arrayBuffer();
            const workbook = XLSX.read(data, { type: 'array', cellDates: true });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
            /* Les mêmes lignes lues en texte : une colonne de codes WBS ne se
               lit que là (« 1.10 » serait sinon le nombre 1.1). Les dates
               restent lues sur les lignes typées. */
            const textes = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });

            if (!rows.length) {
                this._showToast(t('toast.importExcelEmpty'), 'error');
                return;
            }

            /* await : importFromExcel() est asynchrone depuis qu'elle
               persiste. Sans lui, `result` serait une promesse — toujours
               vraie — et le `if` ci-dessous annoncerait un succès même sur un
               import raté. La fonction englobante était déjà async, mais
               l'oubli aurait été silencieux. */
            const result = await store.importFromExcel(rows, file.name, { textes });
            if (result) {
                ganttRenderer.render();
                this._renderStats();
                this._renderProjectName();
                this._showToast(t('toast.importExcelName', { name: result.name, rows: rows.length }), 'success');
                this._avertirImport();
            } else {
                this._showToast(t('toast.importErrorExcel'), 'error');
            }
        } catch (e) {
            console.error('Excel import failed:', e);
            this._showToast(t('toast.error', { message: e.message }), 'error');
        }
    }

    /* ---- Cloud Backup (Google Drive) ---- */

    _showCloudBackupModal() {
        const existing = document.getElementById('cloudBackupModal');
        if (existing) { existing.remove(); return; }

        const overlay = document.createElement('div');
        overlay.id = 'cloudBackupModal';
        overlay.className = 'cloud-modal-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'cloudModalTitle');

        const modal = document.createElement('div');
        modal.className = 'cloud-modal';

        const clientId = localStorage.getItem('gantt-planner-gdrive-clientid');
        if (!clientId) {
            modal.innerHTML = this._gdriveConfigHTML();
        } else if (cloudBackup.isSignedIn()) {
            this._renderCloudPanel(modal);
        } else {
            modal.innerHTML = `
                <div class="cloud-modal-header">
                    <h2 id="cloudModalTitle">Google Drive</h2>
                    <button class="cloud-modal-close" aria-label="Fermer">&times;</button>
                </div>
                <div class="cloud-modal-body">
                    <div class="cloud-modal-loading">Connexion à Google Drive...</div>
                    <button class="btn btn-secondary" id="cloudCancelInit" style="width: 100%; margin-top: 16px; font-size: 12px;">Annuler / Modifier le Client ID</button>
                </div>`;
            const closeBtn = modal.querySelector('.cloud-modal-close');
            if (closeBtn) closeBtn.addEventListener('click', () => {
                document.getElementById('cloudBackupModal')?.remove();
            });
            const cancelBtn = modal.querySelector('#cloudCancelInit');
            if (cancelBtn) cancelBtn.addEventListener('click', () => {
                localStorage.removeItem('gantt-planner-gdrive-clientid');
                modal.innerHTML = this._gdriveConfigHTML();
                this._bindGDriveConfigForm(modal);
            });
            this._initGDriveAndShowPanel(modal, clientId);
        }

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        /* PRENDRE LE FOCUS, faute de quoi `aria-modal="true"` ment des
           l'ouverture. Le chemin d'arrivee vient des reglages, dont le
           close() rend le focus a #settingsBtn — dans l'en-tete, DERRIERE
           le voile : sans cette ligne la fenetre s'ouvre avec le focus
           deja dehors, et la premiere tabulation parcourt la page masquee.

           EXPLICITE ICI PLUTOT QUE GENERIQUE : le piege a Tab pose plus
           haut vaut pour les neuf fenetres parce qu'il applique une seule
           regle, lisible sans les voir toutes. Choisir QUOI focaliser est
           au contraire un jugement par fenetre — on le pose donc la ou un
           rouge le couvre, et les autres suivront avec le leur. */
        const premier = overlay.querySelector(
            'button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])');
        if (premier) premier.focus();

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.remove();
        });

        setTimeout(() => this._bindGDriveConfigForm(modal), 0);
    }

    _gdriveConfigHTML() {
        return `
            <div class="cloud-modal-header">
                <h2 id="cloudModalTitle">Google Drive</h2>
                <button class="cloud-modal-close" aria-label="Fermer">&times;</button>
            </div>
            <div class="cloud-modal-body">
                <div class="cloud-setup-info">
                    <div class="cloud-gdrive-logo">
                        <svg width="40" height="40" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg">
                            <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
                            <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-20.4 35.3c-.8 1.4-1.2 2.95-1.2 4.5h27.5z" fill="#00ac47"/>
                            <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l11.752 23.8z" fill="#ea4335"/>
                            <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
                            <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
                            <path d="m73.4 26.5-10.1-17.5c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 23.5h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
                        </svg>
                    </div>
                    <h3>Sauvegarde Google Drive</h3>
                    <p>Vos sauvegardes seront stockées dans un dossier <strong>"Gantt Planner Backups"</strong> de votre Google Drive personnel.</p>
                    <div class="cloud-steps-info">
                        <p><strong>Configuration (une seule fois) :</strong></p>
                        <ol>
                            <li>Allez sur <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">console.cloud.google.com</a></li>
                            <li>Créez un projet (ou sélectionnez-en un existant)</li>
                            <li>Activez l'API <strong>Google Drive</strong></li>
                            <li>Créez des <strong>Identifiants → ID client OAuth 2.0</strong> (type : Application Web)</li>
                            <li>Copiez le <strong>Client ID</strong> ci-dessous</li>
                        </ol>
                    </div>
                </div>
                <form id="gdriveConfigForm" class="cloud-config-form">
                    <div class="form-group">
                        <label for="cfgClientId">Client ID Google *</label>
                        <input type="text" id="cfgClientId" required placeholder="123456789-abc.apps.googleusercontent.com">
                    </div>
                    <button type="submit" class="btn btn-primary" style="width: 100%; margin-top: 12px;">${t('cloud.connectGDrive')}</button>
                </form>
            </div>`;
    }

    _bindGDriveConfigForm(modal) {
        const form = modal.querySelector('#gdriveConfigForm');
        if (!form) return;

        const closeBtn = modal.querySelector('.cloud-modal-close');
        if (closeBtn) closeBtn.addEventListener('click', () => {
            document.getElementById('cloudBackupModal')?.remove();
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const clientId = form.querySelector('#cfgClientId').value.trim();
            if (!clientId) return;

            try {
                form.querySelector('button[type="submit"]').textContent = t('cloud.connecting');
                localStorage.setItem('gantt-planner-gdrive-clientid', clientId);
                await cloudBackup.init(clientId);
                this._renderCloudPanel(modal);
            } catch (err) {
                this._showToast(t('toast.cloudError', { service: 'Google Drive', message: err.message }), 'error');
                form.querySelector('button[type="submit"]').textContent = t('cloud.connectGDrive');
            }
        });
    }

    async _initGDriveAndShowPanel(modal, clientId) {
        try {
            const timeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error(t('cloud.connectionTimeout'))), 15000)
            );
            await Promise.race([cloudBackup.init(clientId), timeout]);
            this._renderCloudPanel(modal);
        } catch (err) {
            modal.innerHTML = this._gdriveConfigHTML();
            this._bindGDriveConfigForm(modal);
            this._showToast(t('toast.cloudError', { service: 'Google Drive', message: err.message }), 'error');
        }
    }

    _renderCloudPanel(modal) {
        const user = cloudBackup.getUser();
        const isSignedIn = cloudBackup.isSignedIn();

        modal.innerHTML = `
            <div class="cloud-modal-header">
                <h2 id="cloudModalTitle">Google Drive</h2>
                <button class="cloud-modal-close" aria-label="Fermer">&times;</button>
            </div>
            <div class="cloud-modal-body">
                ${isSignedIn ? this._cloudLoggedInHTML(user) : this._cloudLoginHTML()}
                <div id="cloudBackupList" class="cloud-backup-list"></div>
            </div>`;

        const closeBtn = modal.querySelector('.cloud-modal-close');
        closeBtn.addEventListener('click', () => {
            document.getElementById('cloudBackupModal')?.remove();
        });

        if (isSignedIn) {
            this._bindCloudActions(modal);
            this._refreshBackupList(modal);
        } else {
            this._bindCloudLogin(modal);
        }

        cloudBackup.on('auth', () => {
            this._renderCloudPanel(modal);
        });
    }

    _cloudLoginHTML() {
        return `
            <div class="cloud-auth-section">
                <div class="cloud-gdrive-logo" style="text-align:center; margin-bottom: 16px;">
                    <svg width="36" height="36" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg">
                        <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
                        <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-20.4 35.3c-.8 1.4-1.2 2.95-1.2 4.5h27.5z" fill="#00ac47"/>
                        <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l11.752 23.8z" fill="#ea4335"/>
                        <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
                        <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
                        <path d="m73.4 26.5-10.1-17.5c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 23.5h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
                    </svg>
                </div>
                <p>${t('cloud.googleLoginDesc')}</p>
                <button class="btn btn-primary cloud-google-btn" id="cloudGoogleLogin" style="width: 100%; margin-bottom: 12px;">
                    ${t('cloud.signInGoogle')}
                </button>
                <button class="btn btn-secondary" id="cloudResetConfig" style="width: 100%; font-size: 12px;">
                    ${t('cloud.modifyClientId')}
                </button>
            </div>`;
    }

    _cloudLoggedInHTML(user) {
        const name = user ? (user.displayName || user.email || t('cloud.defaultUser')) : t('cloud.defaultUser');
        const email = user && user.email ? `<span class="cloud-user-email">${escapeHtml(user.email)}</span>` : '';
        return `
            <div class="cloud-user-bar">
                <div class="cloud-user-info">
                    <span class="cloud-user-name">${escapeHtml(name)}</span>
                    ${email}
                </div>
                <button class="btn btn-secondary btn-sm" id="cloudSignOut">${t('cloud.signOut')}</button>
            </div>
            <div class="cloud-actions">
                <button class="btn btn-primary" id="cloudSaveAll" style="flex: 1;">
                    ${t('cloud.saveAll')}
                </button>
                <button class="btn btn-secondary" id="cloudSaveCurrent" style="flex: 1;">
                    ${t('cloud.saveCurrent')}
                </button>
            </div>`;
    }

    _bindCloudLogin(modal) {
        const googleBtn = modal.querySelector('#cloudGoogleLogin');
        if (googleBtn) {
            googleBtn.addEventListener('click', async () => {
                try {
                    googleBtn.textContent = t('cloud.connecting');
                    googleBtn.disabled = true;
                    await cloudBackup.signIn();
                    this._renderCloudPanel(modal);
                } catch (err) {
                    this._showToast(t('toast.cloudConnectError', { service: 'Google', message: err.message }), 'error');
                    googleBtn.textContent = t('cloud.signInGoogle');
                    googleBtn.disabled = false;
                }
            });
        }

        const resetBtn = modal.querySelector('#cloudResetConfig');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                localStorage.removeItem('gantt-planner-gdrive-clientid');
                cloudBackup.signOut();
                modal.innerHTML = this._gdriveConfigHTML();
                this._bindGDriveConfigForm(modal);
            });
        }
    }

    _bindCloudActions(modal) {
        const signOutBtn = modal.querySelector('#cloudSignOut');
        if (signOutBtn) {
            signOutBtn.addEventListener('click', () => {
                cloudBackup.signOut();
                this._renderCloudPanel(modal);
            });
        }

        const saveAllBtn = modal.querySelector('#cloudSaveAll');
        if (saveAllBtn) {
            saveAllBtn.addEventListener('click', async () => {
                try {
                    saveAllBtn.textContent = t('cloud.saving');
                    saveAllBtn.disabled = true;
                    const data = store.exportAllProjects();
                    const date = formatDateDisplay(new Date());
                    await cloudBackup.saveBackup(`Backup complet - ${date}`, data);
                    this._showToast(t('toast.cloudSaveSuccess', { service: 'Google Drive' }), 'success');
                    this._refreshBackupList(modal);
                } catch (err) {
                    this._showToast(t('toast.error', { message: err.message }), 'error');
                } finally {
                    saveAllBtn.textContent = t('cloud.saveAll');
                    saveAllBtn.disabled = false;
                }
            });
        }

        const saveCurrentBtn = modal.querySelector('#cloudSaveCurrent');
        if (saveCurrentBtn) {
            saveCurrentBtn.addEventListener('click', async () => {
                try {
                    saveCurrentBtn.textContent = t('cloud.saving');
                    saveCurrentBtn.disabled = true;
                    const project = store.getActiveProject();
                    const tasks = store.getTasks();
                    const resources = this._ressourcesDuProjet(project, tasks);
                    const data = { project, tasks, resources, exportedAt: new Date().toISOString() };
                    await cloudBackup.saveBackup(project.name, data);
                    this._showToast(t('toast.cloudSaveProject', { name: project.name, service: 'Google Drive' }), 'success');
                    this._refreshBackupList(modal);
                } catch (err) {
                    this._showToast(t('toast.error', { message: err.message }), 'error');
                } finally {
                    saveCurrentBtn.textContent = t('cloud.saveCurrent');
                    saveCurrentBtn.disabled = false;
                }
            });
        }
    }

    async _refreshBackupList(modal) {
        const container = modal.querySelector('#cloudBackupList');
        if (!container) return;

        container.innerHTML = `<div class="cloud-loading">${t('cloud.loading')}</div>`;

        try {
            const backups = await cloudBackup.listBackups();
            if (backups.length === 0) {
                container.innerHTML = `<div class="cloud-empty">${t('cloud.noBackups', { service: 'Google Drive' })}</div>`;
                return;
            }

            container.innerHTML = `<h3 class="cloud-list-title">${t('cloud.listTitle')}</h3>`;
            backups.forEach(b => {
                const item = document.createElement('div');
                item.className = 'cloud-backup-item';
                const date = b.createdAt.toLocaleDateString('fr-FR', {
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit'
                });
                const size = b.size > 1024 * 1024
                    ? (b.size / (1024 * 1024)).toFixed(1) + ' Mo'
                    : Math.round(b.size / 1024) + ' Ko';

                item.innerHTML = `
                    <div class="cloud-backup-info">
                        <div class="cloud-backup-name">${escapeHtml(b.name)}</div>
                        <div class="cloud-backup-meta">${date} · ${b.projectCount} projet(s) · ${b.taskCount} tâche(s) · ${size}</div>
                    </div>
                    <div class="cloud-backup-actions">
                        <button class="btn btn-sm btn-primary cloud-restore-btn" data-id="${b.id}">${t('cloud.restore')}</button>
                        <button class="btn btn-sm btn-danger cloud-delete-btn" data-id="${b.id}" aria-label="${t('notif.dismiss')}">&times;</button>
                    </div>`;
                container.appendChild(item);
            });

            container.querySelectorAll('.cloud-restore-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const id = btn.dataset.id;
                    try {
                        btn.textContent = '...';
                        const data = await cloudBackup.loadBackup(id);
                        if (data.type === 'full-backup') {
                            const result = await store.importAllProjects(data);
                            if (result) {
                                ganttRenderer.render();
                                this._renderStats();
                                this._renderProjectName();
                                this._showToast(t('toast.cloudRestoreCount', { count: result.count }), 'success');
                            }
                        } else {
                            const result = await store.importProject(data);
                            if (result) {
                                ganttRenderer.render();
                                this._renderStats();
                                this._renderProjectName();
                                this._showToast(t('toast.cloudRestoreName', { name: result.name }), 'success');
                            }
                        }
                    } catch (err) {
                        this._showToast(t('toast.restoreError', { message: err.message }), 'error');
                    } finally {
                        btn.textContent = t('cloud.restore');
                    }
                });
            });

            container.querySelectorAll('.cloud-delete-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    if (!confirm(t('confirm.deleteBackup'))) return;
                    const id = btn.dataset.id;
                    try {
                        await cloudBackup.deleteBackup(id);
                        this._refreshBackupList(modal);
                        this._showToast(t('toast.backupDeleted'), 'info');
                    } catch (err) {
                        this._showToast(t('toast.error', { message: err.message }), 'error');
                    }
                });
            });
        } catch (err) {
            container.innerHTML = '<div class="cloud-empty">Erreur de chargement</div>';
            console.error('Failed to load backups:', err);
        }
    }

    /* ---- OneDrive Backup Modal ---- */

    _showOneDriveBackupModal() {
        const existing = document.getElementById('onedriveBackupModal');
        if (existing) { existing.remove(); return; }

        const overlay = document.createElement('div');
        overlay.id = 'onedriveBackupModal';
        overlay.className = 'cloud-modal-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'onedriveModalTitle');

        const modal = document.createElement('div');
        modal.className = 'cloud-modal';

        const clientId = localStorage.getItem('gantt-planner-onedrive-clientid');
        if (!clientId) {
            modal.innerHTML = this._onedriveConfigHTML();
        } else if (oneDriveBackup.isSignedIn()) {
            this._renderOneDrivePanel(modal);
        } else {
            modal.innerHTML = `
                <div class="cloud-modal-header">
                    <h2 id="onedriveModalTitle">OneDrive</h2>
                    <button class="cloud-modal-close" aria-label="Fermer">&times;</button>
                </div>
                <div class="cloud-modal-body">
                    <div class="cloud-modal-loading">Connexion à OneDrive...</div>
                    <button class="btn btn-secondary" id="onedriveCancelInit" style="width: 100%; margin-top: 16px; font-size: 12px;">Annuler / Modifier le Client ID</button>
                </div>`;
            const closeBtn = modal.querySelector('.cloud-modal-close');
            if (closeBtn) closeBtn.addEventListener('click', () => {
                document.getElementById('onedriveBackupModal')?.remove();
            });
            const cancelBtn = modal.querySelector('#onedriveCancelInit');
            if (cancelBtn) cancelBtn.addEventListener('click', () => {
                localStorage.removeItem('gantt-planner-onedrive-clientid');
                modal.innerHTML = this._onedriveConfigHTML();
                this._bindOneDriveConfigForm(modal);
            });
            this._initOneDriveAndShowPanel(modal, clientId);
        }

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.remove();
        });

        setTimeout(() => this._bindOneDriveConfigForm(modal), 0);
    }

    _onedriveConfigHTML() {
        return `
            <div class="cloud-modal-header">
                <h2 id="onedriveModalTitle">OneDrive</h2>
                <button class="cloud-modal-close" aria-label="Fermer">&times;</button>
            </div>
            <div class="cloud-modal-body">
                <div class="cloud-setup-info">
                    <div class="cloud-gdrive-logo">
                        <svg width="40" height="40" viewBox="0 0 23 23" xmlns="http://www.w3.org/2000/svg">
                            <path d="M10.813 0H0v10.813h10.813z" fill="#f25022"/>
                            <path d="M22.957 0H12.144v10.813h10.813z" fill="#7fba00"/>
                            <path d="M10.813 12.187H0V23h10.813z" fill="#00a4ef"/>
                            <path d="M22.957 12.187H12.144V23h10.813z" fill="#ffb900"/>
                        </svg>
                    </div>
                    <h3>Sauvegarde OneDrive</h3>
                    <p>Vos sauvegardes seront stockées dans un dossier <strong>"Gantt Planner Backups"</strong> de votre OneDrive personnel.</p>
                    <div class="cloud-steps-info">
                        <p><strong>Configuration (une seule fois) :</strong></p>
                        <ol>
                            <li>Allez sur <a href="https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noopener">portal.azure.com → Inscriptions d'applications</a></li>
                            <li>Cliquez sur <strong>Nouvelle inscription</strong></li>
                            <li>Donnez un nom (ex: "Gantly")</li>
                            <li>Type de compte : <strong>Comptes dans un annuaire organisationnel et comptes personnels Microsoft</strong></li>
                            <li>URI de redirection : <strong>Application monopage (SPA)</strong> → <code>https://votre-domaine.com/gantt-planner.html</code><br><small style="color:#888;">(Votre URL actuelle : <code>${window.location.origin}${window.location.pathname}</code>)</small></li>
                            <li>Copiez le <strong>ID d'application (client)</strong> ci-dessous</li>
                        </ol>
                    </div>
                </div>
                <form id="onedriveConfigForm" class="cloud-config-form">
                    <div class="form-group">
                        <label for="cfgOnedriveClientId">Client ID Microsoft *</label>
                        <input type="text" id="cfgOnedriveClientId" required placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx">
                    </div>
                    <button type="submit" class="btn btn-primary" style="width: 100%; margin-top: 12px;">${t('cloud.connectOneDrive')}</button>
                </form>
            </div>`;
    }

    _bindOneDriveConfigForm(modal) {
        const form = modal.querySelector('#onedriveConfigForm');
        if (!form) return;

        const closeBtn = modal.querySelector('.cloud-modal-close');
        if (closeBtn) closeBtn.addEventListener('click', () => {
            document.getElementById('onedriveBackupModal')?.remove();
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const clientId = form.querySelector('#cfgOnedriveClientId').value.trim();
            if (!clientId) return;

            try {
                form.querySelector('button[type="submit"]').textContent = t('cloud.connecting');
                localStorage.setItem('gantt-planner-onedrive-clientid', clientId);
                await oneDriveBackup.init(clientId);
                this._renderOneDrivePanel(modal);
            } catch (err) {
                this._showToast(t('toast.cloudError', { service: 'OneDrive', message: err.message }), 'error');
                form.querySelector('button[type="submit"]').textContent = t('cloud.connectOneDrive');
            }
        });
    }

    async _initOneDriveAndShowPanel(modal, clientId) {
        try {
            const timeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error(t('cloud.connectionTimeout'))), 15000)
            );
            await Promise.race([oneDriveBackup.init(clientId), timeout]);
            this._renderOneDrivePanel(modal);
        } catch (err) {
            modal.innerHTML = this._onedriveConfigHTML();
            this._bindOneDriveConfigForm(modal);
            this._showToast(t('toast.cloudError', { service: 'OneDrive', message: err.message }), 'error');
        }
    }

    _renderOneDrivePanel(modal) {
        const user = oneDriveBackup.getUser();
        const isSignedIn = oneDriveBackup.isSignedIn();

        modal.innerHTML = `
            <div class="cloud-modal-header">
                <h2 id="onedriveModalTitle">OneDrive</h2>
                <button class="cloud-modal-close" aria-label="Fermer">&times;</button>
            </div>
            <div class="cloud-modal-body">
                ${isSignedIn ? this._onedriveLoggedInHTML(user) : this._onedriveLoginHTML()}
                <div id="onedriveBackupList" class="cloud-backup-list"></div>
            </div>`;

        const closeBtn = modal.querySelector('.cloud-modal-close');
        closeBtn.addEventListener('click', () => {
            document.getElementById('onedriveBackupModal')?.remove();
        });

        if (isSignedIn) {
            this._bindOneDriveActions(modal);
            this._refreshOneDriveBackupList(modal);
        } else {
            this._bindOneDriveLogin(modal);
        }

        oneDriveBackup.on('auth', () => {
            this._renderOneDrivePanel(modal);
        });
    }

    _onedriveLoginHTML() {
        return `
            <div class="cloud-auth-section">
                <div class="cloud-gdrive-logo" style="text-align:center; margin-bottom: 16px;">
                    <svg width="36" height="36" viewBox="0 0 23 23" xmlns="http://www.w3.org/2000/svg">
                        <path d="M10.813 0H0v10.813h10.813z" fill="#f25022"/>
                        <path d="M22.957 0H12.144v10.813h10.813z" fill="#7fba00"/>
                        <path d="M10.813 12.187H0V23h10.813z" fill="#00a4ef"/>
                        <path d="M22.957 12.187H12.144V23h10.813z" fill="#ffb900"/>
                    </svg>
                </div>
                <p>${t('cloud.microsoftLoginDesc')}</p>
                <button class="btn btn-primary cloud-microsoft-btn" id="cloudMicrosoftLogin" style="width: 100%; margin-bottom: 12px;">
                    ${t('cloud.signInMicrosoft')}
                </button>
                <button class="btn btn-secondary" id="onedriveResetConfig" style="width: 100%; font-size: 12px;">
                    ${t('cloud.modifyClientId')}
                </button>
            </div>`;
    }

    _onedriveLoggedInHTML(user) {
        const name = user ? (user.displayName || user.email || t('cloud.defaultUser')) : t('cloud.defaultUser');
        const email = user && user.email ? `<span class="cloud-user-email">${escapeHtml(user.email)}</span>` : '';
        return `
            <div class="cloud-user-bar">
                <div class="cloud-user-info">
                    <span class="cloud-user-name">${escapeHtml(name)}</span>
                    ${email}
                </div>
                <button class="btn btn-secondary btn-sm" id="onedriveSignOut">${t('cloud.signOut')}</button>
            </div>
            <div class="cloud-actions">
                <button class="btn btn-primary" id="onedriveSaveAll" style="flex: 1;">
                    ${t('cloud.saveAll')}
                </button>
                <button class="btn btn-secondary" id="onedriveSaveCurrent" style="flex: 1;">
                    ${t('cloud.saveCurrent')}
                </button>
            </div>`;
    }

    _bindOneDriveLogin(modal) {
        const msBtn = modal.querySelector('#cloudMicrosoftLogin');
        if (msBtn) {
            msBtn.addEventListener('click', async () => {
                try {
                    msBtn.textContent = t('cloud.connecting');
                    msBtn.disabled = true;
                    await oneDriveBackup.signIn();
                    this._renderOneDrivePanel(modal);
                } catch (err) {
                    this._showToast(t('toast.cloudConnectError', { service: 'Microsoft', message: err.message }), 'error');
                    msBtn.textContent = t('cloud.signInMicrosoft');
                    msBtn.disabled = false;
                }
            });
        }

        const resetBtn = modal.querySelector('#onedriveResetConfig');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                localStorage.removeItem('gantt-planner-onedrive-clientid');
                oneDriveBackup.signOut();
                modal.innerHTML = this._onedriveConfigHTML();
                this._bindOneDriveConfigForm(modal);
            });
        }
    }

    _bindOneDriveActions(modal) {
        const signOutBtn = modal.querySelector('#onedriveSignOut');
        if (signOutBtn) {
            signOutBtn.addEventListener('click', () => {
                oneDriveBackup.signOut();
                this._renderOneDrivePanel(modal);
            });
        }

        const saveAllBtn = modal.querySelector('#onedriveSaveAll');
        if (saveAllBtn) {
            saveAllBtn.addEventListener('click', async () => {
                try {
                    saveAllBtn.textContent = t('cloud.saving');
                    saveAllBtn.disabled = true;
                    const data = store.exportAllProjects();
                    const date = formatDateDisplay(new Date());
                    await oneDriveBackup.saveBackup(`Backup complet - ${date}`, data);
                    this._showToast(t('toast.cloudSaveSuccess', { service: 'OneDrive' }), 'success');
                    this._refreshOneDriveBackupList(modal);
                } catch (err) {
                    this._showToast(t('toast.error', { message: err.message }), 'error');
                } finally {
                    saveAllBtn.textContent = t('cloud.saveAll');
                    saveAllBtn.disabled = false;
                }
            });
        }

        const saveCurrentBtn = modal.querySelector('#onedriveSaveCurrent');
        if (saveCurrentBtn) {
            saveCurrentBtn.addEventListener('click', async () => {
                try {
                    saveCurrentBtn.textContent = t('cloud.saving');
                    saveCurrentBtn.disabled = true;
                    const project = store.getActiveProject();
                    const tasks = store.getTasks();
                    const resources = this._ressourcesDuProjet(project, tasks);
                    const data = { project, tasks, resources, exportedAt: new Date().toISOString() };
                    await oneDriveBackup.saveBackup(project.name, data);
                    this._showToast(t('toast.cloudSaveProject', { name: project.name, service: 'OneDrive' }), 'success');
                    this._refreshOneDriveBackupList(modal);
                } catch (err) {
                    this._showToast(t('toast.error', { message: err.message }), 'error');
                } finally {
                    saveCurrentBtn.textContent = t('cloud.saveCurrent');
                    saveCurrentBtn.disabled = false;
                }
            });
        }
    }

    async _refreshOneDriveBackupList(modal) {
        const container = modal.querySelector('#onedriveBackupList');
        if (!container) return;

        container.innerHTML = `<div class="cloud-loading">${t('cloud.loading')}</div>`;

        try {
            const backups = await oneDriveBackup.listBackups();
            if (backups.length === 0) {
                container.innerHTML = `<div class="cloud-empty">${t('cloud.noBackups', { service: 'OneDrive' })}</div>`;
                return;
            }

            container.innerHTML = `<h3 class="cloud-list-title">${t('cloud.listTitle')}</h3>`;
            backups.forEach(b => {
                const item = document.createElement('div');
                item.className = 'cloud-backup-item';
                const date = b.createdAt.toLocaleDateString('fr-FR', {
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit'
                });
                const size = b.size > 1024 * 1024
                    ? (b.size / (1024 * 1024)).toFixed(1) + ' Mo'
                    : Math.round(b.size / 1024) + ' Ko';

                item.innerHTML = `
                    <div class="cloud-backup-info">
                        <div class="cloud-backup-name">${escapeHtml(b.name)}</div>
                        <div class="cloud-backup-meta">${date} · ${b.projectCount} projet(s) · ${b.taskCount} tâche(s) · ${size}</div>
                    </div>
                    <div class="cloud-backup-actions">
                        <button class="btn btn-sm btn-primary cloud-restore-btn" data-id="${b.id}">${t('cloud.restore')}</button>
                        <button class="btn btn-sm btn-danger cloud-delete-btn" data-id="${b.id}" aria-label="${t('notif.dismiss')}">&times;</button>
                    </div>`;
                container.appendChild(item);
            });

            container.querySelectorAll('.cloud-restore-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const id = btn.dataset.id;
                    try {
                        btn.textContent = '...';
                        const data = await oneDriveBackup.loadBackup(id);
                        if (data.type === 'full-backup') {
                            const result = await store.importAllProjects(data);
                            if (result) {
                                ganttRenderer.render();
                                this._renderStats();
                                this._renderProjectName();
                                this._showToast(t('toast.cloudRestoreCount', { count: result.count }), 'success');
                            }
                        } else {
                            const result = await store.importProject(data);
                            if (result) {
                                ganttRenderer.render();
                                this._renderStats();
                                this._renderProjectName();
                                this._showToast(t('toast.cloudRestoreName', { name: result.name }), 'success');
                            }
                        }
                    } catch (err) {
                        this._showToast(t('toast.restoreError', { message: err.message }), 'error');
                    } finally {
                        btn.textContent = t('cloud.restore');
                    }
                });
            });

            container.querySelectorAll('.cloud-delete-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    if (!confirm(t('confirm.deleteBackup'))) return;
                    const id = btn.dataset.id;
                    try {
                        await oneDriveBackup.deleteBackup(id);
                        this._refreshOneDriveBackupList(modal);
                        this._showToast(t('toast.backupDeleted'), 'info');
                    } catch (err) {
                        this._showToast(t('toast.error', { message: err.message }), 'error');
                    }
                });
            });
        } catch (err) {
            container.innerHTML = '<div class="cloud-empty">Erreur de chargement</div>';
            console.error('Failed to load OneDrive backups:', err);
        }
    }

    /* ---- Critical Path ---- */

    _toggleCriticalPath() {
        this._showCriticalPath = !this._showCriticalPath;
        const btn = $('#criticalPathBtn');
        if (btn) btn.classList.toggle('active', this._showCriticalPath);

        if (this._showCriticalPath) {
            const cp = store.getCriticalPath();
            ganttRenderer.setCriticalPath(cp);
            const total = store.getTasks().filter(t => !t.isPhase).length;
            this._showToast(t('toast.criticalPathShown', { count: cp.length, total }), 'info');
        } else {
            ganttRenderer.setCriticalPath(null);
            this._showToast(t('toast.criticalPathHidden'), 'info');
        }
        ganttRenderer.render();
        this._renderBoardView();
    }

    /* ---- Rapport DCMA 14 points ---- */

    /** Le bouton « ⚠ N conflits » : ABSENT tant que le projet actif n'a
     *  aucun conflit de contrainte, lien rompu ou contrainte non tenue
     *  (store.getConflitsContraintes).
     *  Relu a chaque changement du store et de projet actif. */
    _majConflitsBtn() {
        const bouton = $('#conflitsBtn');
        if (!bouton) return;
        const n = store.getActiveProject() ? store.getConflitsContraintes().length : 0;
        bouton.hidden = n === 0;
        const texte = n ? t(n > 1 ? 'conflits.btn.plusieurs' : 'conflits.btn.un', { n }) : '';
        bouton.querySelector('.conflits-btn-texte').textContent = texte;
        bouton.setAttribute('aria-label', texte);
        bouton.title = texte;
        /* Sans conflit, la liste ouverte n'a plus d'objet : elle se ferme. */
        if (n === 0 && document.getElementById('conflitsModal')) this._fermerConflits();
    }

    /** La cle d'un conflit : `tache|pred|type` pour un lien rompu,
     *  `tache|non-tenue` pour une contrainte non tenue. */
    _cleConflit(c) {
        return c.sorte === 'lien' ? `${c.tache.id}|${c.pred.id}|${c.type}` : `${c.tache.id}|non-tenue`;
    }

    /** Avant une ecriture de l'UTILISATEUR (fiche, glisser, « Replacer ») :
     *  les conflits d'avant sont gardes, pour _signalerConflitsApparus(). */
    _garderClesConflits() {
        this._clesAvantEcriture = new Set(store.getConflitsContraintes().map(c => this._cleConflit(c)));
    }

    /** Apres cette ecriture : un toast d'avertissement pour les conflits
     *  APPARUS. Les cles gardees sont CONSOMMEES : sans elles, rien n'est
     *  compare. Un rappel qui ne suit pas une ecriture (depot vertical d'un
     *  glisser, suppression par la fiche) ne compare donc rien a des cles
     *  perimees. Aucun toast pour un import, un changement de projet, un
     *  rechargement, une annulation ou un retablissement : ils ne passent
     *  pas par ici. */
    _signalerConflitsApparus() {
        const avant = this._clesAvantEcriture;
        this._clesAvantEcriture = null;
        if (!avant) return;
        const apparus = store.getConflitsContraintes().filter(c => !avant.has(this._cleConflit(c)));
        if (!apparus.length) return;
        const noms = apparus.slice(0, 3).map(c => c.sorte === 'lien'
            ? t('conflits.toast.lien', { tache: c.tache.name, pred: c.pred.name })
            : t('conflits.toast.nonTenue', { tache: c.tache.name }));
        let texte = t(apparus.length > 1 ? 'conflits.toast.plusieurs' : 'conflits.toast.un', { liste: noms.join(', ') });
        if (apparus.length > 3) texte += ' ' + t('conflits.toast.autres', { n: apparus.length - 3 });
        this._showToast(texte, 'warning');
    }

    /** La fenetre « Rompre un lien ? » (decision 8) : un glisser romprait
     *  les liens `liens` (liensRompusAuLacher) de `tache`. Rend une promesse
     *  de la reponse : true pour « Continuer quand meme », false pour
     *  « Annuler » ou Echap. Construite par createElement / textContent :
     *  les noms viennent peut-etre d'un autre compte. Un clic sur le voile
     *  ne repond pas : la question attend. */
    _demanderRuptureLien({ tache, liens }) {
        return new Promise((resolve) => {
            document.getElementById('ruptureLienModal')?.remove();
            const overlay = createElement('div', { id: 'ruptureLienModal', className: 'modal-overlay active' });
            const dialog = createElement('div', {
                className: 'modal rupture-lien-modal', role: 'alertdialog', 'aria-modal': 'true',
                'aria-labelledby': 'ruptureLienTitre', 'aria-describedby': 'ruptureLienMessage',
            });
            const message = createElement('div', { id: 'ruptureLienMessage', className: 'modal-body' });
            liens.slice(0, 3).forEach(c => message.appendChild(createElement('p', {}, this._ligneRuptureLien(tache, c))));
            if (liens.length > 3) message.appendChild(createElement('p', {}, t('rupture.autres', { n: liens.length - 3 })));
            message.appendChild(createElement('p', { className: 'rupture-lien-suite' }, t('rupture.suite')));
            const annuler = createElement('button', { className: 'btn btn-secondary' }, t('rupture.annuler'));
            const continuer = createElement('button', { className: 'btn btn-primary' }, t('rupture.continuer'));
            dialog.appendChild(createElement('div', { className: 'modal-header' },
                createElement('h2', { className: 'modal-title', id: 'ruptureLienTitre' }, t('rupture.titre'))));
            dialog.appendChild(message);
            dialog.appendChild(createElement('div', { className: 'modal-footer' }, [annuler, continuer]));
            overlay.appendChild(dialog);
            document.body.appendChild(overlay);

            const repondre = (oui) => { overlay.remove(); resolve(oui); };
            annuler.addEventListener('click', () => repondre(false));
            continuer.addEventListener('click', () => repondre(true));
            overlay.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); repondre(false); }
            });
            annuler.focus();
        });
    }

    /** Une ligne de la fenetre « Rompre un lien ? ». Courte quand la date
     *  tenue sur le bout que le lien exige est la date de la contrainte ;
     *  sinon elle dit aussi cette date tenue, pour que l'ecart se lise
     *  (« doit finir le 05/06, donc commencer le 03/06... »). */
    _ligneRuptureLien(tache, c) {
        const { type, date } = c.contrainte;
        const boutContrainte = (type === 'MSO' || type === 'SNLT') ? 'debut' : 'fin';
        const boutLien = (c.type === 'FF' || c.type === 'SF') ? 'fin' : 'debut';
        const valeurs = {
            tache: tache.name, pred: c.pred.name,
            verbe: t(`rupture.verbe.${type}`), date: formatDateChiffres(date),
            lien: t(`conflits.type.${c.type}`),
            exige: formatDateChiffres(c.exige), tient: formatDateChiffres(c.tient),
            ecart: t(c.ecart === 1 ? 'task.constraint.unJourOuvre' : 'task.constraint.joursOuvres', { n: c.ecart }),
        };
        if (boutContrainte === boutLien && c.tient === date) return t('rupture.ligne.courte', valeurs);
        return t(boutLien === 'debut' ? 'rupture.ligne.debut' : 'rupture.ligne.fin', valeurs);
    }

    _fermerConflits() {
        document.getElementById('conflitsModal')?.remove();
        const bouton = $('#conflitsBtn');
        if (bouton && !bouton.hidden) bouton.focus();
    }

    /** La liste des conflits de contrainte, dans une fenetre modale.
     *  Construite par createElement / textContent, jamais innerHTML : les
     *  noms des taches viennent peut-etre d'un autre compte. */
    _showConflits() {
        document.getElementById('conflitsModal')?.remove();
        const conflits = store.getConflitsContraintes();
        if (!conflits.length) return;

        const overlay = createElement('div', { id: 'conflitsModal', className: 'modal-overlay active' });
        const dialog = createElement('div', {
            className: 'modal conflits-modal', role: 'dialog',
            'aria-modal': 'true', 'aria-labelledby': 'conflitsTitre',
        });
        const croix = createElement('button', { className: 'icon-btn conflits-close', 'aria-label': t('conflits.fermer') }, '×');
        dialog.appendChild(createElement('div', { className: 'modal-header' }, [
            createElement('h2', { className: 'modal-title', id: 'conflitsTitre' },
                t(conflits.length > 1 ? 'conflits.btn.plusieurs' : 'conflits.btn.un', { n: conflits.length })),
            croix,
        ]));

        const corps = createElement('div', { className: 'modal-body' });
        corps.appendChild(createElement('p', { className: 'conflits-intro' }, t('conflits.intro')));
        const liste = createElement('ul', { className: 'conflits-liste' });
        conflits.forEach(c => {
            const ouvrir = createElement('button', { className: 'btn btn-secondary btn-sm' }, t('conflits.ouvrir'));
            ouvrir.addEventListener('click', () => {
                /* La liste QUITTE le DOM avant que la fiche s'ouvre : deux
                   fenetres aria-modal visibles a la fois tromperaient le
                   piege a focus et la garde des raccourcis. */
                document.getElementById('conflitsModal')?.remove();
                taskModal.openEdit(c.tache.id);
            });
            /* « Replacer », pour une contrainte non tenue : un geste
               annulable (store.replacerTache). La liste suit : elle se
               ferme s'il n'y a plus de conflit, se reconstruit sinon. */
            let replacer = null;
            if (c.sorte === 'non-tenue' && store.canEdit()) {
                replacer = createElement('button', { className: 'btn btn-primary btn-sm' }, t('conflits.replacer'));
                replacer.addEventListener('click', () => {
                    this._garderClesConflits();
                    store.replacerTache(c.tache.id);
                    this._signalerConflitsApparus();
                    if (document.getElementById('conflitsModal')) this._showConflits();
                });
            }
            liste.appendChild(createElement('li', { className: 'conflit-ligne' }, [
                createElement('p', { className: 'conflit-tache' }, [
                    createElement('strong', {}, c.tache.name),
                    createElement('span', { className: 'conflit-contrainte' }, ' — ' + libelleContrainte(c.contrainte)),
                ]),
                createElement('p', { className: 'conflit-detail' }, c.sorte === 'non-tenue'
                    ? t('conflits.nonTenue', {
                        exige: formatDateChiffres(c.exige),
                        tient: formatDateChiffres(c.tient),
                    })
                    : t('conflits.detail', {
                        pred: c.pred.name,
                        type: t(`conflits.type.${c.type}`),
                        exige: formatDateChiffres(c.exige),
                        tient: formatDateChiffres(c.tient),
                        ecart: t(c.ecart === 1 ? 'task.constraint.unJourOuvre' : 'task.constraint.joursOuvres', { n: c.ecart }),
                    })),
                createElement('div', { className: 'conflit-actions' }, replacer ? [replacer, ouvrir] : [ouvrir]),
            ]));
        });
        corps.appendChild(liste);
        corps.appendChild(createElement('p', { className: 'conflits-calendrier' }, t('conflits.calendrier')));
        dialog.appendChild(corps);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        croix.addEventListener('click', () => this._fermerConflits());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) this._fermerConflits(); });
        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); this._fermerConflits(); }
        });
        croix.focus();
    }

    /** Ouvre le rapport DCMA du projet ACTIF dans une fenetre modale.
     *
     *  Deux champs du projet le parametrent (migration 028) : la date
     *  d'etat et l'echeance. Ils restent en place quand on les modifie ;
     *  seuls les resultats, en dessous, sont recalcules — reconstruire les
     *  champs ferait perdre le focus a celui qu'on vient de remplir. */
    _showDcmaReport() {
        const projet = store.getActiveProject();
        if (!projet) return;
        document.getElementById('dcmaReportModal')?.remove();

        const modifiable = store.canEdit();
        const desactive = modifiable ? '' : ' disabled';
        const overlay = document.createElement('div');
        overlay.id = 'dcmaReportModal';
        overlay.className = 'modal-overlay active';
        overlay.innerHTML = `
            <div class="modal dcma-modal" role="dialog" aria-modal="true" aria-labelledby="dcmaTitle">
                <div class="modal-header">
                    <h2 class="modal-title" id="dcmaTitle">${escapeHtml(t('dcma.title'))}</h2>
                    <button class="icon-btn dcma-close" aria-label="${escapeHtml(t('dcma.close'))}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
                </div>
                <div class="modal-body">
                    <p class="dcma-intro">${escapeHtml(t('dcma.intro'))}</p>
                    <div class="dcma-dates">
                        <label class="dcma-champ">
                            <span>${escapeHtml(t('dcma.dateEtat'))}</span>
                            <input type="date" class="input" id="dcmaDateEtat" value="${escapeHtml(projet.statusDate || '')}"${desactive}>
                        </label>
                        <label class="dcma-champ">
                            <span>${escapeHtml(t('dcma.echeance'))}</span>
                            <input type="date" class="input" id="dcmaEcheance" value="${escapeHtml(projet.deadline || '')}"${desactive}>
                        </label>
                        <p class="dcma-dates-aide">${escapeHtml(t('dcma.datesAide'))}</p>
                    </div>
                    <div class="dcma-resultats"></div>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const bouton = $('#dcmaBtn');
        const fermer = () => {
            overlay.remove();
            if (bouton) bouton.focus();
        };

        const resultats = overlay.querySelector('.dcma-resultats');
        const rendre = () => { resultats.innerHTML = this._dcmaResultatsHTML(store.getActiveProject() || projet); };
        rendre();

        const champDate = overlay.querySelector('#dcmaDateEtat');
        const champEcheance = overlay.querySelector('#dcmaEcheance');
        const enregistrer = async () => {
            await store.setProjectDates(projet.id, {
                statusDate: champDate.value || null,
                deadline: champEcheance.value || null,
            });
            rendre();
        };
        champDate.addEventListener('change', enregistrer);
        champEcheance.addEventListener('change', enregistrer);

        /* Selectionner les taches en cause : la fenetre se ferme et elles
           sont selectionnees dans le Gantt et le Tableau, avec la barre
           d'actions habituelle. Delegation sur le conteneur : les boutons
           sont reconstruits a chaque recalcul. */
        resultats.addEventListener('click', (e) => {
            const declencheur = e.target.closest('[data-dcma-selection]');
            if (!declencheur) return;
            const ids = (this._dcmaFautives && this._dcmaFautives.get(declencheur.dataset.dcmaSelection)) || [];
            fermer();
            this._selectedTaskIds.clear();
            ids.forEach(id => this._selectedTaskIds.add(id));
            this._updateSelectionUI();
            this._showToast(t('dcma.selectionFaite', { n: ids.length }), 'info');
        });

        const croix = overlay.querySelector('.dcma-close');
        croix.addEventListener('click', fermer);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) fermer(); });
        overlay.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); fermer(); }
        });
        /* Focus explicite et SYNCHRONE : `.modal-overlay.active` bascule sa
           visibilite sans transition a l'ouverture (components.css), le
           bouton est donc focalisable des maintenant — aucun minuteur a
           annuler a la fermeture (voir #81). */
        croix.focus();
    }

    /** Calcule le rapport DCMA et le met en forme, EN TEXTE BRUT.
     *
     *  Une seule mise en forme pour la fenetre (_dcmaResultatsHTML) et pour
     *  l'export PDF (_pdfDcmaSection) : deux copies de ces regles de
     *  presentation finiraient par diverger. Le calcul vit dans dcma.js, qui
     *  ne lit rien lui-meme : tout ce qu'il mesure lui est passe ici. */
    _dcmaPresentation(projet) {
        const baseline = store.getActiveBaseline();
        /* Date d'etat : celle du projet, ou a defaut aujourd'hui en heure
           locale, comme l'alerte de retard — et le rapport le dit. */
        const dateEtat = projet.statusDate || formatDateISO(new Date());
        const rapport = evaluerDcma({
            taches: store.getTasks(),
            calendrier: store.getCalendar(),
            dateEtat,
            sourceDateEtat: projet.statusDate ? 'projet' : 'aujourdhui',
            echeance: projet.deadline || null,
            baseline: baseline || null,
            analyse: store.analyzeNetwork(),
            placer: (tache, getTask) => store.computeConstrainedDatesIn(tache, getTask),
        });

        const nomDe = new Map(store.getTasks().map(tk => [tk.id, tk.name]));
        const nom = (id) => nomDe.get(id) ?? id;
        const langue = getCurrentLang() === 'en' ? 'en-GB' : 'fr-FR';
        const nombre = (x, dec = 1) => x.toLocaleString(langue, { maximumFractionDigits: dec });
        const dateLisible = (iso) => iso ? formatDateDisplay(iso) : '—';

        const valeurDe = (p) => {
            if (p.valeur === null || p.valeur === undefined) return '—';
            if (p.unite === '%') return `${nombre(p.valeur)} % (${p.numerateur}/${p.denominateur})`;
            if (p.unite === 'ratio') return nombre(p.valeur, 2);
            if (p.unite === 'test') return t('dcma.test.recul', { recul: p.valeur, retard: p.retard });
            return String(p.valeur);
        };
        const seuilDe = (p) => {
            if (p.unite === 'test') return t('dcma.test.seuil');
            if (!p.seuil || p.seuil.valeur === null) return '—';
            const op = p.seuil.op === '<=' ? '≤' : '≥';
            if (p.unite === '%') return `${op} ${nombre(p.seuil.valeur)} %`;
            if (p.unite === 'ratio') return `${op} ${nombre(p.seuil.valeur, 2)}`;
            return `${op} ${p.seuil.valeur}`;
        };
        const noteDe = (p) => [
            ...(p.raison ? [t(`dcma.raison.${p.raison}`)] : []),
            ...(p.approche || []).map(a => t(`dcma.approche.${a}`)),
        ].join(' · ');
        const ETATS = { ok: 'ok', alerte: 'alerte', na: 'na', 'sans-objet': 'sansObjet', info: 'info' };

        const lignes = rapport.points.map(p => ({
            n: p.n, etat: p.etat, fautives: p.fautives,
            controle: t(`dcma.point.${p.cle}`),
            valeur: valeurDe(p),
            seuil: seuilDe(p),
            etatLibelle: t(`dcma.etat.${ETATS[p.etat]}`),
            note: noteDe(p),
        }));

        const a = rapport.anomalies;
        const anomalies = [
            ...a.liensFantomes.map(l => ({ type: 'fantome', texte: t('dcma.anomalie.fantome', { tache: nom(l.tacheId) }) })),
            ...a.liensVersPhase.map(l => ({ type: 'phase', texte: t('dcma.anomalie.phase', { tache: nom(l.tacheId), phase: nom(l.versId) }) })),
            ...a.liensDePhase.map(l => ({ type: 'dePhase', texte: t('dcma.anomalie.dePhase', { phase: nom(l.phaseId), vers: nom(l.versId) }) })),
            ...a.liensSansType.map(l => ({ type: 'sansType', texte: t('dcma.anomalie.sansType', { tache: nom(l.tacheId) }) })),
            ...a.margesNegatives.map(m => m.cause === 'contrainte'
                ? { type: 'margeNegativeContrainte', texte: t('dcma.anomalie.margeNegativeContrainte', { tache: nom(m.tacheId) }) }
                : { type: 'margeNegative', texte: t('dcma.anomalie.margeNegative', { tache: nom(m.tacheId) }) }),
        ];

        /* Le calendrier utilise est celui de l'UTILISATEUR, pas du projet :
           deux collaborateurs peuvent obtenir des resultats differents. Le
           rapport l'affiche pour que l'ecart s'explique. */
        const cal = rapport.calendrier;
        const jours = (cal.workingDays || []).map(j =>
            new Date(2026, 5, 7 + j).toLocaleDateString(langue, { weekday: 'short' })).join(' ');
        const calendrier = [jours,
            ...(cal.useFrenchHolidays ? [t('dcma.calendrier.feries')] : []),
            ...((cal.holidays || []).length ? [t('dcma.calendrier.perso', { n: cal.holidays.length })] : []),
        ].join(' · ');

        return {
            rapport,
            lignes,
            anomalies,
            permis: rapport.permisExclus.map(nom),
            meta: {
                projet: projet.name,
                dateEtat: rapport.sourceDateEtat === 'projet'
                    ? dateLisible(rapport.dateEtat)
                    : t('dcma.dateEtatAujourdhui', { date: dateLisible(rapport.dateEtat) }),
                echeance: rapport.echeance ? dateLisible(rapport.echeance) : t('dcma.echeanceAucune'),
                calendrier,
                baseline: baseline ? baseline.name : t('dcma.baselineAucune'),
                perimetre: t('dcma.perimetreValeur', { taches: rapport.population, liens: rapport.liens }),
            },
        };
    }

    /** Le rapport en HTML, pour la fenetre. Tout texte passe par escapeHtml. */
    _dcmaResultatsHTML(projet) {
        const pr = this._dcmaPresentation(projet);
        this._dcmaFautives = new Map(pr.lignes.map(l => [String(l.n), l.fautives]));
        const PASTILLES = { ok: 'badge-success', alerte: 'badge-error', na: 'badge-neutral', 'sans-objet': 'badge-neutral', info: 'badge-info' };
        const e = escapeHtml;

        const lignes = pr.lignes.map(l => `
            <tr data-dcma-point="${l.n}" data-etat="${l.etat}">
                <td class="dcma-n">${l.n}</td>
                <td class="dcma-controle">${e(l.controle)}</td>
                <td class="dcma-valeur">${e(l.valeur)}</td>
                <td class="dcma-seuil">${e(l.seuil)}</td>
                <td><span class="badge ${PASTILLES[l.etat]} dcma-etat">${e(l.etatLibelle)}</span></td>
                <td class="dcma-note">${e(l.note)}${l.fautives.length && l.etat !== 'ok' ? `
                    <button type="button" class="btn btn-ghost btn-sm dcma-selectionner" data-dcma-selection="${l.n}">${e(t('dcma.selectionner', { n: l.fautives.length }))}</button>` : ''}</td>
            </tr>`).join('');

        return `
            <dl class="dcma-meta">
                <dt>${e(t('dcma.projet'))}</dt><dd class="dcma-projet">${e(pr.meta.projet)}</dd>
                <dt>${e(t('dcma.dateEtat'))}</dt><dd class="dcma-date-etat">${e(pr.meta.dateEtat)}</dd>
                <dt>${e(t('dcma.echeance'))}</dt><dd class="dcma-echeance">${e(pr.meta.echeance)}</dd>
                <dt>${e(t('dcma.calendrier'))}</dt><dd class="dcma-calendrier">${e(pr.meta.calendrier)}</dd>
                <dt>${e(t('dcma.baseline'))}</dt><dd class="dcma-baseline">${e(pr.meta.baseline)}</dd>
                <dt>${e(t('dcma.perimetre'))}</dt><dd class="dcma-perimetre">${e(pr.meta.perimetre)}</dd>
            </dl>
            <table class="cost-table dcma-table">
                <thead><tr>
                    <th>${e(t('dcma.col.n'))}</th><th>${e(t('dcma.col.controle'))}</th>
                    <th>${e(t('dcma.col.valeur'))}</th><th>${e(t('dcma.col.seuil'))}</th>
                    <th>${e(t('dcma.col.etat'))}</th><th>${e(t('dcma.col.note'))}</th>
                </tr></thead>
                <tbody>${lignes}</tbody>
            </table>
            <h3 class="dcma-sous-titre">${e(t('dcma.anomalies'))}</h3>
            ${pr.anomalies.length
                ? `<ul class="dcma-anomalies">${pr.anomalies.map(an => `<li data-dcma-anomalie="${an.type}">${e(an.texte)}</li>`).join('')}</ul>`
                : `<p class="dcma-aucune">${e(t('dcma.anomaliesAucune'))}</p>`}
            ${pr.permis.length ? `
            <h3 class="dcma-sous-titre">${e(t('dcma.permis'))}</h3>
            <p class="dcma-permis-note">${e(t('dcma.permisNote'))}</p>
            <ul class="dcma-permis">${pr.permis.map(n => `<li>${e(n)}</li>`).join('')}</ul>` : ''}`;
    }

    /* ---- Context Menu ---- */

    _bindContextMenu() {
        const container = document.getElementById('ganttContainer');
        if (!container) return;

        container.addEventListener('contextmenu', (e) => {
            const row = e.target.closest('.gantt-row');
            const bar = e.target.closest('.gantt-bar, .gantt-milestone');
            if (!row && !bar) return;

            e.preventDefault();
            const taskId = bar?.dataset.taskId || row?.dataset.taskId;
            if (!taskId) return;

            this._showContextMenu(e.clientX, e.clientY, taskId);
        });

        // Close context menu on click outside
        document.addEventListener('click', () => this._closeContextMenu());
    }

    _showContextMenu(x, y, taskId) {
        this._closeContextMenu();

        const task = store.getTask(taskId);
        if (!task) return;

        const menu = document.createElement('div');
        menu.className = 'context-menu';
        menu.style.left = x + 'px';
        menu.style.top = y + 'px';
        menu.id = 'ctxMenu';

        const canEdit = store.canEdit();
        const items = [
            { label: t('task.action.edit'), icon: 'edit', action: () => taskModal.openEdit(taskId) },
            { label: t('task.action.duplicate'), icon: 'copy', action: () => this._duplicateTask(taskId), hide: !canEdit },
            { label: 'divider', hide: !canEdit },
            { label: t('task.action.markDone'), icon: 'check', action: () => this._markDone(taskId), hide: !canEdit || task.status === 'done' },
            { label: t('task.action.markInProgress'), icon: 'play', action: () => this._markInProgress(taskId), hide: !canEdit || task.status === 'in_progress' },
            { label: 'divider', hide: !canEdit },
            { label: t('task.action.delete'), icon: 'trash', action: () => this._deleteTask(taskId), danger: true, hide: !canEdit },
        ];

        items.forEach(item => {
            if (item.hide) return;
            if (item.label === 'divider') {
                menu.appendChild(document.createElement('hr'));
                return;
            }
            const btn = document.createElement('button');
            btn.className = 'context-menu-item' + (item.danger ? ' danger' : '');
            btn.innerHTML = `<span>${item.label}</span>`;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._closeContextMenu();
                item.action();
            });
            menu.appendChild(btn);
        });

        document.body.appendChild(menu);

        // Reposition if out of viewport
        requestAnimationFrame(() => {
            const rect = menu.getBoundingClientRect();
            if (rect.right > window.innerWidth) menu.style.left = (x - rect.width) + 'px';
            if (rect.bottom > window.innerHeight) menu.style.top = (y - rect.height) + 'px';
        });
    }

    _closeContextMenu() {
        const existing = document.getElementById('ctxMenu');
        if (existing) existing.remove();
    }

    _duplicateTask(taskId) {
        const task = store.getTask(taskId);
        if (!task) return;
        store.dupliquerTache(taskId, task.name + ' (copie)');
        ganttRenderer.render();
        this._renderStats();
        this._showToast(t('toast.taskDuplicated'), 'success');
    }

    _markDone(taskId) {
        store.updateTask(taskId, { status: 'done', progress: 100 });
        ganttRenderer.render();
        this._renderStats();
        this._showToast(t('toast.taskCompleted'), 'success');
    }

    _markInProgress(taskId) {
        store.updateTask(taskId, { status: 'in_progress' });
        ganttRenderer.render();
        this._renderStats();
    }

    _deleteTask(taskId) {
        const task = store.getTask(taskId);
        if (!task) return;
        if (confirm(t('confirm.deleteTask', { name: task.name }))) {
            store.deleteTask(taskId);
            ganttRenderer.render();
            this._renderStats();
            this._showToast(t('toast.taskDeleted'), 'success');
        }
    }

    /* ---- Filter Bar ---- */

    _buildFilterBar() {
        if ($('#filterBar')) return;
        const mainContainer = $('.main-container');
        const content = $('#mainContent');
        if (!mainContainer || !content) return;

        const filterBar = document.createElement('div');
        filterBar.className = 'filter-bar';
        filterBar.id = 'filterBar';

        // Filter icon
        const filterIcon = document.createElement('span');
        filterIcon.className = 'filter-bar-icon';
        filterIcon.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>';
        filterBar.appendChild(filterIcon);

        // Status filter (multi-select)
        const statusGroup = this._createMultiFilterGroup(t('filter.status'), 'filterStatus', [
            { value: 'todo', label: t('task.status.todo') },
            { value: 'in_progress', label: t('task.status.inProgress') },
            { value: 'done', label: t('task.status.done') },
        ], t('filter.all.m'));
        filterBar.appendChild(statusGroup);

        // Assignee filter (multi-select)
        const assigneeGroup = this._createMultiFilterGroup(t('filter.assignee'), 'filterAssignee', this._getAssigneeOptions(), t('filter.all.f'));
        filterBar.appendChild(assigneeGroup);

        // Phase filter (multi-select)
        const phaseGroup = this._createMultiFilterGroup(t('filter.phase'), 'filterPhase', this._getPhaseOptions(), t('filter.all.f'));
        filterBar.appendChild(phaseGroup);

        // Priority filter (multi-select)
        const priorityGroup = this._createMultiFilterGroup(t('filter.priority'), 'filterPriority', [
            { value: 'high', label: t('task.priority.high') },
            { value: 'medium', label: t('task.priority.medium') },
            { value: 'low', label: t('task.priority.low') },
        ], t('filter.all.f'));
        filterBar.appendChild(priorityGroup);

        // Période : une puce qui ouvre un menu avec les deux dates.
        filterBar.appendChild(this._createPeriodFilterGroup());

        // Reset button
        const resetBtn = document.createElement('button');
        resetBtn.className = 'filter-reset-btn';
        resetBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg> ${t('filter.reset')}`;
        resetBtn.title = t('filter.resetTooltip');
        resetBtn.addEventListener('click', () => this._resetFilters());
        filterBar.appendChild(resetBtn);

        // Sur téléphone, la barre défile : ce fondu, collé au bord droit,
        // dit qu'il reste des filtres plus loin (css/responsive.css).
        // Masqué ailleurs.
        const fondu = document.createElement('span');
        fondu.className = 'filter-bar-fondu';
        fondu.setAttribute('aria-hidden', 'true');
        filterBar.appendChild(fondu);

        // Close multi-filter dropdowns on outside click
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.filter-multi')) this._fermerMenusFiltres();
        });

        mainContainer.insertBefore(filterBar, content);
    }

    /* Ferme tous les menus de filtre ouverts. */
    _fermerMenusFiltres() {
        document.querySelectorAll('.filter-multi.open').forEach(el => {
            el.classList.remove('open');
            el.querySelector('.filter-multi-toggle')?.setAttribute('aria-expanded', 'false');
            const dd = el.querySelector('.filter-multi-dropdown');
            if (dd) dd.style.display = 'none';
        });
    }

    /* Ouvre ou ferme le menu d'une puce de filtre, sous la puce, sans
       qu'il sorte de l'écran à droite. Les quatre filtres à cases et la
       période passent tous par ici. Échap ferme le menu et rend la main
       à la puce. */
    _brancherMenuFiltre(wrapper, toggle) {
        toggle.setAttribute('aria-haspopup', 'true');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.addEventListener('click', (e) => {
            e.stopPropagation();
            const etaitOuvert = wrapper.classList.contains('open');
            this._fermerMenusFiltres();
            if (etaitOuvert) return;
            wrapper.classList.add('open');
            toggle.setAttribute('aria-expanded', 'true');
            const menu = wrapper.querySelector('.filter-multi-dropdown');
            if (!menu) return;
            const rect = toggle.getBoundingClientRect();
            menu.style.display = 'block';
            menu.style.top = (rect.bottom + 4) + 'px';
            menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
        });
        wrapper.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !wrapper.classList.contains('open')) return;
            e.stopPropagation();
            this._fermerMenusFiltres();
            toggle.focus();
        });
    }

    _createMultiFilterGroup(labelText, filterId, options, allLabel) {
        const group = document.createElement('div');
        group.className = 'filter-group';

        const wrapper = document.createElement('div');
        wrapper.className = 'filter-multi';
        wrapper.id = filterId;
        // La valeur « tous », traduite, est fixée ici et nulle part ailleurs :
        // _onMultiFilterChange, _refreshPhaseFilter et _resetFilters la
        // relisent sur le filtre.
        wrapper.dataset.libelleTous = allLabel;

        // Le nom du filtre est dans la puce, devant sa valeur : « Statut Tous ».
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'filter-multi-toggle';
        const nom = document.createElement('span');
        nom.className = 'filter-multi-nom';
        nom.textContent = labelText;
        toggle.appendChild(nom);
        const toggleText = document.createElement('span');
        toggleText.className = 'filter-multi-toggle-text';
        toggleText.textContent = allLabel;
        toggle.appendChild(toggleText);
        const badge = document.createElement('span');
        badge.className = 'filter-multi-badge';
        badge.style.display = 'none';
        toggle.appendChild(badge);
        const arrow = document.createElement('span');
        arrow.className = 'filter-multi-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '▾';
        toggle.appendChild(arrow);
        wrapper.appendChild(toggle);

        const dropdown = document.createElement('div');
        dropdown.className = 'filter-multi-dropdown';

        options.forEach(opt => {
            const item = document.createElement('label');
            item.className = 'filter-multi-option';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.value = opt.value;
            cb.addEventListener('change', () => this._onMultiFilterChange(wrapper));
            item.appendChild(cb);
            const span = document.createElement('span');
            span.textContent = opt.label;
            item.appendChild(span);
            dropdown.appendChild(item);
        });

        wrapper.appendChild(dropdown);
        group.appendChild(wrapper);
        this._brancherMenuFiltre(wrapper, toggle);

        return group;
    }

    /* La période : une puce « Période » ouvre un menu avec les deux
       dates, puis affiche la période choisie. Les deux champs gardent
       leurs identifiants : _applyFilters et _resetFilters les lisent comme
       avant. */
    _createPeriodFilterGroup() {
        const group = document.createElement('div');
        group.className = 'filter-group';

        const wrapper = document.createElement('div');
        wrapper.className = 'filter-multi filter-periode';
        wrapper.id = 'filterPeriod';

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'filter-multi-toggle';
        toggle.innerHTML = '<svg class="filter-periode-icone" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
        const nom = document.createElement('span');
        nom.className = 'filter-multi-nom';
        nom.textContent = t('filter.period');
        toggle.appendChild(nom);
        const valeur = document.createElement('span');
        valeur.className = 'filter-multi-toggle-text';
        toggle.appendChild(valeur);
        const arrow = document.createElement('span');
        arrow.className = 'filter-multi-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '▾';
        toggle.appendChild(arrow);
        wrapper.appendChild(toggle);

        const menu = document.createElement('div');
        menu.className = 'filter-multi-dropdown filter-periode-menu';
        const grille = document.createElement('div');
        grille.className = 'filter-periode-grille';
        const champ = (id, libelle, infobulle) => {
            const etiquette = document.createElement('label');
            etiquette.htmlFor = id;
            etiquette.textContent = libelle;
            const input = document.createElement('input');
            input.type = 'date';
            input.className = 'filter-date';
            input.id = id;
            input.title = infobulle;
            input.addEventListener('change', () => this._applyFilters());
            grille.append(etiquette, input);
        };
        champ('filterDateStart', t('filter.period.from'), t('filter.dateStartTooltip'));
        champ('filterDateEnd', t('filter.period.to'), t('filter.dateEndTooltip'));
        const effacer = document.createElement('button');
        effacer.type = 'button';
        effacer.className = 'filter-periode-effacer';
        effacer.textContent = t('filter.period.clear');
        effacer.addEventListener('click', () => {
            grille.querySelectorAll('input[type="date"]').forEach(i => { i.value = ''; });
            this._applyFilters();
        });
        grille.appendChild(effacer);
        menu.appendChild(grille);
        wrapper.appendChild(menu);
        group.appendChild(wrapper);
        this._brancherMenuFiltre(wrapper, toggle);

        return group;
    }

    /* Une puce est active quand son filtre retient quelque chose. C'est
       la seule règle de l'état des puces : _applyFilters, _resetFilters et
       _refreshPhaseFilter l'appellent après avoir changé this._filters. */
    _majPucesFiltres() {
        const multiples = { filterStatus: 'status', filterAssignee: 'assignee', filterPhase: 'phase', filterPriority: 'priority' };
        for (const [id, cle] of Object.entries(multiples)) {
            document.getElementById(id)?.classList.toggle('filtre-actif', this._filters[cle].length > 0);
        }
        const periode = document.getElementById('filterPeriod');
        if (!periode) return;
        const { dateStart, dateEnd } = this._filters;
        periode.classList.toggle('filtre-actif', !!(dateStart || dateEnd));
        periode.querySelector('.filter-multi-toggle-text').textContent = this._textePeriode(dateStart, dateEnd);
    }

    /* « 5 janv. → 27 mars 2027 » : l'année du début est omise quand c'est
       celle de la fin. Sinon « dès le 5 janv. 2027 » ou « jusqu'au 27 mars
       2027 ». Les dates passent par formatDateShort et formatDateDisplay
       (utils.js), qui les lisent en dates locales. */
    _textePeriode(debut, fin) {
        if (debut && fin) {
            const memeAnnee = debut.slice(0, 4) === fin.slice(0, 4);
            return `${memeAnnee ? formatDateShort(debut) : formatDateDisplay(debut)} → ${formatDateDisplay(fin)}`;
        }
        if (debut) return t('filter.period.since', { date: formatDateDisplay(debut) });
        if (fin) return t('filter.period.until', { date: formatDateDisplay(fin) });
        return '';
    }

    _onMultiFilterChange(wrapper) {
        const allLabel = wrapper.dataset.libelleTous;
        const checkboxes = wrapper.querySelectorAll('input[type="checkbox"]');
        const checked = [...checkboxes].filter(cb => cb.checked);
        const toggleText = wrapper.querySelector('.filter-multi-toggle-text');
        const badge = wrapper.querySelector('.filter-multi-badge');

        if (checked.length === 0) {
            toggleText.textContent = allLabel;
            badge.style.display = 'none';
        } else if (checked.length === 1) {
            toggleText.textContent = checked[0].parentElement.querySelector('span').textContent;
            badge.style.display = 'none';
        } else {
            toggleText.textContent = checked[0].parentElement.querySelector('span').textContent;
            badge.textContent = '+' + (checked.length - 1);
            badge.style.display = '';
        }

        checked.forEach(cb => cb.parentElement.classList.add('selected'));
        [...checkboxes].filter(cb => !cb.checked).forEach(cb => cb.parentElement.classList.remove('selected'));

        this._applyFilters();
    }

    _getPhaseOptions() {
        const tasks = store.getTasks();
        const phases = tasks.filter(t => t.isPhase);
        const options = [{ value: 'none', label: 'Sans phase' }];
        phases.forEach(p => options.push({ value: p.id, label: p.name }));
        return options;
    }

    _refreshPhaseFilter() {
        const wrapper = document.getElementById('filterPhase');
        if (!wrapper) return;
        const dropdown = wrapper.querySelector('.filter-multi-dropdown');
        if (!dropdown) return;
        dropdown.innerHTML = '';
        this._getPhaseOptions().forEach(opt => {
            const item = document.createElement('label');
            item.className = 'filter-multi-option';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.value = opt.value;
            cb.addEventListener('change', () => this._onMultiFilterChange(wrapper));
            item.appendChild(cb);
            const span = document.createElement('span');
            span.textContent = opt.label;
            item.appendChild(span);
            dropdown.appendChild(item);
        });
        const toggleText = wrapper.querySelector('.filter-multi-toggle-text');
        const badge = wrapper.querySelector('.filter-multi-badge');
        if (toggleText) toggleText.textContent = wrapper.dataset.libelleTous;
        if (badge) badge.style.display = 'none';
        this._filters.phase = [];
        this._majPucesFiltres();
    }

    _getAssigneeOptions() {
        const resources = store.getResources();
        const options = [{ value: 'none', label: 'Non assigné' }];
        resources.forEach(r => options.push({ value: r.id, label: r.name }));
        return options;
    }

    _getMultiFilterValues(filterId) {
        const wrapper = document.getElementById(filterId);
        if (!wrapper) return [];
        return [...wrapper.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value);
    }

    _applyFilters() {
        this._filters.status = this._getMultiFilterValues('filterStatus');
        this._filters.assignee = this._getMultiFilterValues('filterAssignee');
        this._filters.phase = this._getMultiFilterValues('filterPhase');
        this._filters.priority = this._getMultiFilterValues('filterPriority');
        this._filters.dateStart = $('#filterDateStart')?.value || '';
        this._filters.dateEnd = $('#filterDateEnd')?.value || '';
        this._majPucesFiltres();

        this._refreshCurrentView();
    }

    _resetFilters() {
        this._filters = { status: [], assignee: [], phase: [], priority: [], dateStart: '', dateEnd: '', search: '' };
        ganttRenderer.setVisibleTaskIds(null);

        // Uncheck all multi-filter checkboxes and reset labels
        ['filterStatus', 'filterAssignee', 'filterPhase', 'filterPriority'].forEach(id => {
            const wrapper = document.getElementById(id);
            if (!wrapper) return;
            wrapper.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                cb.checked = false;
                cb.parentElement.classList.remove('selected');
            });
            const toggleText = wrapper.querySelector('.filter-multi-toggle-text');
            const badge = wrapper.querySelector('.filter-multi-badge');
            if (toggleText) toggleText.textContent = wrapper.dataset.libelleTous;
            if (badge) badge.style.display = 'none';
        });

        const filterDateStart = $('#filterDateStart');
        const filterDateEnd = $('#filterDateEnd');
        const searchInput = $('#searchInput');

        if (filterDateStart) filterDateStart.value = '';
        if (filterDateEnd) filterDateEnd.value = '';
        if (searchInput) searchInput.value = '';
        this._majPucesFiltres();

        this._refreshCurrentView();
    }

    _applyFiltersToTimeline() {
        const tasks = this._getFilteredTasks(true);
        const visibleIds = new Set(tasks.map(t => t.id));

        const visibleRowIds = new Set(visibleIds);
        $$('.gantt-row').forEach(row => {
            const taskId = row.dataset.taskId;
            if (!taskId) return;
            const task = store.getTask(taskId);
            if (!task) return;

            if (task.isPhase) {
                // Show phase if any child is visible
                const children = store.getChildTasks(task.id);
                const hasVisibleChild = children.some(c => visibleIds.has(c.id));
                row.style.display = hasVisibleChild ? '' : 'none';
                if (hasVisibleChild) visibleRowIds.add(taskId);
            } else {
                row.style.display = visibleIds.has(taskId) ? '' : 'none';
            }
        });

        ganttRenderer.setVisibleTaskIds(visibleRowIds);
        ganttRenderer.refreshDependencies();
    }

    /* ---- Project Selector ---- */

    _bindProjectSelector() {
        const btn = $('.project-selector');
        if (!btn) return;

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleProjectDropdown();
        });

        document.addEventListener('click', (e) => {
            const dd = document.getElementById('projectDropdown');
            if (dd && !e.target.closest('#projectDropdown')) dd.remove();
        });
    }

    _toggleProjectDropdown() {
        const existing = document.getElementById('projectDropdown');
        if (existing) { existing.remove(); return; }

        const btn = $('.project-selector');
        const rect = btn.getBoundingClientRect();

        const dropdown = document.createElement('div');
        dropdown.id = 'projectDropdown';
        dropdown.className = 'project-dropdown';
        dropdown.style.left = rect.left + 'px';
        dropdown.style.top = (rect.bottom + 4) + 'px';

        const projects = store.getProjects();
        const activeProject = store.getActiveProject();

        // Search bar (only shown when more than 5 projects)
        if (projects.length > 5) {
            const searchWrap = document.createElement('div');
            searchWrap.className = 'project-search-wrap';
            const searchInput = document.createElement('input');
            searchInput.type = 'search';
            searchInput.className = 'project-search-input';
            searchInput.placeholder = 'Rechercher un projet…';
            searchInput.setAttribute('aria-label', 'Rechercher un projet');
            searchInput.addEventListener('input', () => {
                const q = searchInput.value.trim().toLowerCase();
                projectList.querySelectorAll('.project-dropdown-item[data-project-id]').forEach(item => {
                    const name = item.querySelector('.project-item-name')?.textContent.toLowerCase() || '';
                    item.style.display = name.includes(q) ? '' : 'none';
                });
                noResult.style.display = projectList.querySelectorAll('.project-dropdown-item[data-project-id]:not([style*="none"])').length === 0 ? '' : 'none';
            });
            searchInput.addEventListener('click', e => e.stopPropagation());
            searchInput.addEventListener('keydown', e => e.stopPropagation());
            searchWrap.appendChild(searchInput);
            dropdown.appendChild(searchWrap);
            // Ne vole le focus que si rien d'autre dans le dropdown ne l'a
            // déjà pris entre-temps (ex. le champ de renommage d'un projet,
            // ouvert en cliquant le crayon dans ce même délai de 50ms) —
            // sinon ce focus tardif déclenchait le blur du champ de
            // renommage, qui referme tout le dropdown avant que
            // l'utilisateur ait pu taper quoi que ce soit.
            setTimeout(() => {
                if (!dropdown.contains(document.activeElement)) searchInput.focus();
            }, 50);
        }

        // Scrollable project list
        const projectList = document.createElement('div');
        projectList.className = 'project-list-scroll';

        const noResult = document.createElement('div');
        noResult.className = 'project-search-empty';
        noResult.textContent = t('project.noResult');
        noResult.style.display = 'none';

        projects.forEach(p => {
            const item = document.createElement('div');
            item.className = 'project-dropdown-item' + (p.id === activeProject.id ? ' active' : '');
            item.dataset.projectId = p.id;

            const nameSpan = document.createElement('span');
            nameSpan.className = 'project-item-name';
            nameSpan.textContent = p.name;
            nameSpan.style.cssText = 'flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer;';
            nameSpan.addEventListener('click', async (e) => {
                e.stopPropagation();
                /* La liste se ferme D'ABORD : fermee apres le chargement, elle
                   restait ouverte pendant celui-ci, et un clic sur le
                   selecteur la refermait au lieu de l'ouvrir (run
                   44735985140, 13 tests). */
                dropdown.remove();
                await store.setActiveProject(p.id);
                this._dashboardFilterProjectId = null;
                this._costsFilterProjectId = null;
                ganttRenderer.render();
                ganttRenderer.setVisibleTaskIds(null);
                this._renderStats();
                this._renderProjectName();
                this._refreshPhaseFilter();
                this._refreshCurrentView();
            });
            item.appendChild(nameSpan);

            // Rename (pencil) button
            const renameBtn = document.createElement('button');
            renameBtn.className = 'project-item-action';
            renameBtn.title = 'Renommer';
            renameBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>';
            renameBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this._startDropdownRename(item, p, dropdown);
            });
            item.appendChild(renameBtn);

            item.style.cssText = 'display: flex; align-items: center; gap: 4px;';
            projectList.appendChild(item);
        });

        projectList.appendChild(noResult);
        dropdown.appendChild(projectList);

        // Divider
        dropdown.appendChild(document.createElement('hr'));

        // New project
        const newBtn = document.createElement('button');
        newBtn.className = 'project-dropdown-item new-project';
        newBtn.textContent = t('project.new');
        newBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            dropdown.remove();
            this._createNewProject();
        });
        dropdown.appendChild(newBtn);

        // Duplicate current project
        const dupBtn = document.createElement('button');
        dupBtn.className = 'project-dropdown-item';
        dupBtn.textContent = t('project.action.duplicate');
        dupBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            dropdown.remove();
            /* Attendre la synchronisation avant d'annoncer quoi que ce soit :
               le toast de succès précédait l'écriture — qui n'existait pas —
               et la copie disparaissait au rechargement. Même traitement que
               la suppression de projet, juste en dessous. */
            let dup;
            try {
                dup = await store.duplicateProject(activeProject.id);
            } catch (err) {
                this._showToast(t('toast.error', { message: err.message }), 'error');
                return;
            }
            if (dup) {
                await store.setActiveProject(dup.id);
                this._dashboardFilterProjectId = null;
                this._costsFilterProjectId = null;
                ganttRenderer.render();
                this._renderStats();
                this._renderProjectName();
                this._refreshCurrentView();
                this._showToast(t('toast.projectDuplicated', { name: dup.name }), 'success');
            }
        });
        dropdown.appendChild(dupBtn);

        // Delete current project (only if more than one)
        if (projects.length > 1) {
            const delBtn = document.createElement('button');
            delBtn.className = 'project-dropdown-item danger';
            delBtn.textContent = t('project.action.delete');
            delBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                dropdown.remove();
                if (confirm(t('confirm.deleteProject', { name: activeProject.name }))) {
                    try {
                        await store.deleteProject(activeProject.id);
                        this._showToast(t('toast.projectDeleted'), 'success');
                    } catch (err) {
                        this._showToast(t('toast.error', { message: err.message }), 'error');
                    }
                    ganttRenderer.render();
                    this._renderStats();
                    this._renderProjectName();
                }
            });
            dropdown.appendChild(delBtn);
        }

        document.body.appendChild(dropdown);
    }

    _startDropdownRename(item, project, dropdown) {
        // Replace content with an input
        const input = document.createElement('input');
        input.type = 'text';
        input.value = project.name;
        input.className = 'project-rename-input';

        item.textContent = '';
        item.style.cssText = 'display: flex; align-items: center; padding: 0 var(--space-1);';
        item.appendChild(input);
        input.focus();
        input.select();

        const finish = (save) => {
            if (input._done) return;
            input._done = true;
            const newName = input.value.trim();
            if (save && newName && newName !== project.name) {
                store.updateProject(project.id, { name: newName });
                this._renderProjectName();
                this._showToast(t('toast.projectRenamed'), 'success');
            }
            dropdown.remove();
        };

        input.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); finish(true); }
            if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        });
        input.addEventListener('blur', () => finish(true));
        input.addEventListener('click', (e) => e.stopPropagation());
    }

    async _createNewProject() {
        if (!store.canAddProject()) {
            this._showUpgradeModal('projects');
            return;
        }
        const name = prompt('Nom du nouveau projet:');
        if (!name || !name.trim()) return;

        const today = new Date();
        const project = await store.addProject({
            name: name.trim(),
            description: '',
            startDate: formatDateISO(today),
            endDate: formatDateISO(addDays(today, 90)),
            budget: 0,
            budgetUsed: 0,
        });

        /* ATTENDU : setActiveProject() charge le projet depuis Supabase et
           n'emet 'project:change' qu'ensuite. Non attendu, le toast « cree »
           paraissait avant ce chargement, qui ecrasait ensuite ce qu'on
           avait fait entre-temps (une baseline disparaissait de la liste,
           le panneau « Date d'etat » se refermait). Meme chose aux autres
           appels de setActiveProject() de ce fichier. */
        await store.setActiveProject(project.id);
        this._dashboardFilterProjectId = null;
        this._costsFilterProjectId = null;
        ganttRenderer.render();
        ganttRenderer.setVisibleTaskIds(null);
        this._renderStats();
        this._renderProjectName();
        this._refreshPhaseFilter();
        this._refreshCurrentView();
        this._showToast(t('toast.projectCreated', { name: project.name }), 'success');
    }

    /* ---- Multi-Selection ---- */

    _toggleTaskSelection(taskId, append = false) {
        if (!append) {
            this._selectedTaskIds.clear();
        }
        if (this._selectedTaskIds.has(taskId)) {
            this._selectedTaskIds.delete(taskId);
        } else {
            this._selectedTaskIds.add(taskId);
        }
        this._updateSelectionUI();
    }

    /** Selection exclusive : remplace la selection courante par cette seule
     *  tache.
     *
     *  Idempotent, contrairement a _toggleTaskSelection(id, false) qui
     *  DESELECTIONNE une tache deja selectionnee. C'est indispensable pour le
     *  clic simple : un double-clic emet deux 'click' avant le 'dblclick', et
     *  avec une bascule le second clic defaisait le premier — la barre
     *  clignotait puis se retrouvait deselectionnee au moment ou la fiche
     *  s'ouvrait. */
    _selectTaskExclusively(taskId) {
        this._selectedTaskIds.clear();
        this._selectedTaskIds.add(taskId);
        this._updateSelectionUI();
    }

    _selectAllTasks() {
        const tasks = this._getFilteredTasks(false);
        tasks.forEach(t => this._selectedTaskIds.add(t.id));
        this._updateSelectionUI();
    }

    _clearSelection() {
        this._selectedTaskIds.clear();
        this._updateSelectionUI();
    }

    _updateSelectionUI() {
        // Update checkboxes in table view
        $$('.table-select-cb').forEach(cb => {
            cb.checked = this._selectedTaskIds.has(cb.dataset.taskId);
        });

        // Update header checkbox
        const headerCb = $('#tableSelectAll');
        if (headerCb) {
            const tasks = this._getFilteredTasks(false);
            headerCb.checked = tasks.length > 0 && tasks.every(t => this._selectedTaskIds.has(t.id));
            headerCb.indeterminate = this._selectedTaskIds.size > 0 && !headerCb.checked;
        }

        /* Surlignage des barres du Gantt. .gantt-permit est inclus : ces
           barres sont cliquables comme les autres, donc selectionnables
           depuis que le clic simple selectionne — les omettre laisserait une
           tache selectionnee sans aucun retour visuel. */
        $$('.gantt-bar, .gantt-milestone, .gantt-permit').forEach(bar => {
            bar.classList.toggle('selected', this._selectedTaskIds.has(bar.dataset.taskId));
        });

        /* Surlignage des lignes de la vue Tableau. La classe n'etait posee
           qu'au rendu : tant que la selection n'y etait atteignable que par
           Ctrl+Clic, seule la case a cocher bougeait et personne ne l'avait
           remarque. Le clic simple selectionnant desormais, l'absence de
           retour visuel deviendrait flagrante. */
        $$('tr[data-task-id]').forEach(row => {
            row.classList.toggle('selected', this._selectedTaskIds.has(row.dataset.taskId));
        });

        // Show/hide batch action bar
        this._updateBatchBar();
    }

    _updateBatchBar() {
        let bar = $('#batchActionBar');
        const count = this._selectedTaskIds.size;

        if (count === 0) {
            if (bar) bar.remove();
            return;
        }

        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'batchActionBar';
            bar.className = 'batch-action-bar';
            document.body.appendChild(bar);
        }

        bar.innerHTML = '';

        const countLabel = document.createElement('span');
        countLabel.className = 'batch-count';
        countLabel.textContent = `${count} tâche${count > 1 ? 's' : ''} sélectionnée${count > 1 ? 's' : ''}`;
        bar.appendChild(countLabel);

        const actions = [
            { label: 'Terminé', icon: '✓', action: () => this._batchSetStatus('done') },
            { label: 'En cours', icon: '▶', action: () => this._batchSetStatus('in_progress') },
            { label: 'À faire', icon: '○', action: () => this._batchSetStatus('todo') },
            { label: 'Supprimer', icon: '✕', action: () => this._batchDelete(), danger: true },
        ];

        actions.forEach(a => {
            const btn = document.createElement('button');
            btn.className = 'batch-btn' + (a.danger ? ' danger' : '');
            btn.innerHTML = `<span>${a.icon}</span> ${a.label}`;
            btn.addEventListener('click', a.action);
            bar.appendChild(btn);
        });

        const closeBtn = document.createElement('button');
        closeBtn.className = 'batch-btn close';
        closeBtn.textContent = '✕';
        closeBtn.title = 'Annuler la sélection';
        closeBtn.addEventListener('click', () => this._clearSelection());
        bar.appendChild(closeBtn);
    }

    _batchSetStatus(status) {
        const statusLabels = { done: t('task.status.done'), in_progress: t('task.status.inProgress'), todo: t('task.status.todo') };
        this._selectedTaskIds.forEach(id => {
            const updates = { status };
            if (status === 'done') updates.progress = 100;
            store.updateTask(id, updates);
        });
        const count = this._selectedTaskIds.size;
        this._clearSelection();
        ganttRenderer.render();
        this._renderStats();
        this._refreshCurrentView();
        this._showToast(t('toast.tasksStatusChanged', { count, plural: count > 1 ? 's' : '', status: statusLabels[status] }), 'success');
    }

    _batchDelete() {
        const count = this._selectedTaskIds.size;
        if (!confirm(t('confirm.deleteTasks', { count, plural: count > 1 ? 's' : '' }))) return;
        this._selectedTaskIds.forEach(id => store.deleteTask(id));
        this._clearSelection();
        ganttRenderer.render();
        this._renderStats();
        this._refreshCurrentView();
        this._showToast(t('toast.tasksDeleted', { count, plural: count > 1 ? 's' : '' }), 'success');
    }

    /* ---- Accessibility ---- */

    _announceToSR(message) {
        const announcer = $('#srAnnouncer');
        if (!announcer) return;
        announcer.textContent = '';
        requestAnimationFrame(() => {
            announcer.textContent = message;
        });
    }

    /* ---- Trial Banner ---- */

    _renderTrialBanner() {
        const existingBanner = document.getElementById('trialBanner');
        if (existingBanner) existingBanner.remove();
        document.documentElement.style.removeProperty('--bandeau-essai');

        const info = store.getPlanInfo();
        const daysLeft = store.getTrialDaysLeft();

        // Show banner only during active trial OR when trial just expired (plan still free)
        const isTrialing = store.isTrialing();
        const trialExpired = info.planStatus === 'trialing' && daysLeft === 0;
        if (!isTrialing && !trialExpired && info.plan !== 'free') return;

        const banner = document.createElement('div');
        banner.id = 'trialBanner';
        banner.style.cssText = `
            position:fixed;top:0;left:0;right:0;z-index:9999;
            background:${trialExpired ? '#EF4444' : '#6366F1'};
            color:#fff;font-size:13px;font-weight:500;
            display:flex;align-items:center;justify-content:center;gap:12px;
            padding:7px 16px;text-align:center;
        `;

        if (trialExpired) {
            banner.innerHTML = `
                <span>${t('plan.trial.expired')}</span>
                <button class="trial-banner-cta" style="background:rgba(255,255,255,0.25);border:1px solid rgba(255,255,255,0.5);color:#fff;border-radius:6px;padding:3px 12px;font-size:12px;cursor:pointer;font-weight:600;">
                    ${t('plan.trial.cta')}
                </button>
            `;
        } else if (isTrialing) {
            const s = daysLeft > 1 ? 's' : '';
            banner.innerHTML = `
                <span>${t('plan.trial.banner', { days: daysLeft, s })}</span>
                <button class="trial-banner-cta" style="background:rgba(255,255,255,0.25);border:1px solid rgba(255,255,255,0.5);color:#fff;border-radius:6px;padding:3px 12px;font-size:12px;cursor:pointer;font-weight:600;">
                    ${t('plan.trial.cta')}
                </button>
            `;
        } else {
            // Free plan, no trial — subtle upgrade nudge
            return;
        }

        /* Ecouteur pose ici, et non onclick en ligne : la CSP de
           index.html refuse les gestionnaires en ligne. */
        banner.querySelector('.trial-banner-cta')?.addEventListener('click', () => this._showUpgradeModal('trial'));

        document.body.prepend(banner);
        /* La page descend de la hauteur du bandeau (position fixe), pour
           qu'il ne couvre ni la barre latérale ni le contenu. */
        document.documentElement.style.setProperty('--bandeau-essai', banner.offsetHeight + 'px');
    }

    /* ---- Upgrade Modal ---- */

    _showUpgradeModal(reason = 'generic') {
        const existing = document.getElementById('upgradeModalOverlay');
        if (existing) { existing.remove(); return; }

        const info = store.getPlanInfo();
        const effectivePlan = store.getEffectivePlan();
        const isTrialing = store.isTrialing();

        // Build reason message
        let reasonMsg = '';
        if (reason === 'projects') {
            const lim = 1; const s = lim > 1 ? 's' : '';
            reasonMsg = `<div class="upgrade-reason">${t('plan.limit.projects', { limit: lim, s })}</div>`;
        } else if (reason === 'tasks') {
            const lim = 50; const s = '';
            reasonMsg = `<div class="upgrade-reason">${t('plan.limit.tasks', { limit: lim, s })}</div>`;
        } else if (reason === 'collaborators') {
            const lim = effectivePlan === 'pro' ? 5 : 1; const s = lim > 1 ? 's' : '';
            reasonMsg = `<div class="upgrade-reason">${t('plan.limit.collaborators', { limit: lim, s, plan: t('plan.' + effectivePlan) })}</div>`;
        }

        const overlay = document.createElement('div');
        overlay.id = 'upgradeModalOverlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;';

        overlay.innerHTML = `
        <div style="background:var(--surface-primary,#fff);border-radius:16px;max-width:700px;width:100%;padding:32px;box-shadow:0 24px 64px rgba(0,0,0,0.2);position:relative;">
            <button id="upgradeModalClose" style="position:absolute;top:16px;right:16px;background:none;border:none;cursor:pointer;color:var(--text-secondary,#64748b);font-size:20px;" aria-label="Fermer">✕</button>

            <h2 style="font-size:1.5rem;font-weight:700;color:var(--text-primary,#1e293b);margin-bottom:6px;">${t('plan.upgrade.title')}</h2>
            <p style="color:var(--text-secondary,#64748b);margin-bottom:20px;">${t('plan.upgrade.subtitle')}</p>
            ${reasonMsg}

            <!-- Billing toggle -->
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:24px;justify-content:center;">
                <button id="upgradeBillingMonthly" class="upgrade-billing-btn active" style="padding:6px 18px;border-radius:20px;border:1px solid #6366F1;font-size:13px;cursor:pointer;background:#6366F1;color:#fff;font-weight:600;">${t('plan.upgrade.monthly')}</button>
                <button id="upgradeBillingYearly" class="upgrade-billing-btn" style="padding:6px 18px;border-radius:20px;border:1px solid #e2e8f0;font-size:13px;cursor:pointer;background:none;color:var(--text-secondary,#64748b);display:flex;align-items:center;gap:6px;">
                    ${t('plan.upgrade.yearly')} <span style="background:#10B981;color:#fff;font-size:10px;font-weight:700;padding:1px 7px;border-radius:10px;">${t('plan.upgrade.saving')}</span>
                </button>
            </div>

            <!-- Plan cards -->
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:24px;" id="upgradePlanGrid">
                ${this._upgradePlanCard('free',  effectivePlan, 'monthly')}
                ${this._upgradePlanCard('pro',   effectivePlan, 'monthly')}
                ${this._upgradePlanCard('team',  effectivePlan, 'monthly')}
            </div>

            <div style="text-align:center;">
                <button id="upgradeModalSkip" style="background:none;border:none;color:var(--text-secondary,#64748b);font-size:13px;cursor:pointer;text-decoration:underline;">${t('plan.upgrade.close')}</button>
            </div>
        </div>`;

        document.body.appendChild(overlay);

        // Billing toggle
        let billing = 'monthly';
        const btnMonthly = overlay.querySelector('#upgradeBillingMonthly');
        const btnYearly  = overlay.querySelector('#upgradeBillingYearly');
        const grid       = overlay.querySelector('#upgradePlanGrid');

        const switchBilling = (b) => {
            billing = b;
            const activeStyle  = 'background:#6366F1;color:#fff;border-color:#6366F1;font-weight:600;';
            const inactiveStyle = 'background:none;color:var(--text-secondary,#64748b);border-color:#e2e8f0;';
            btnMonthly.style.cssText = 'padding:6px 18px;border-radius:20px;font-size:13px;cursor:pointer;' + (b === 'monthly' ? activeStyle : inactiveStyle);
            btnYearly.style.cssText  = 'padding:6px 18px;border-radius:20px;font-size:13px;cursor:pointer;display:flex;align-items:center;gap:6px;' + (b === 'yearly' ? activeStyle : inactiveStyle);
            if (b === 'yearly') btnYearly.innerHTML = `${t('plan.upgrade.yearly')} <span style="background:#10B981;color:#fff;font-size:10px;font-weight:700;padding:1px 7px;border-radius:10px;">${t('plan.upgrade.saving')}</span>`;
            grid.innerHTML = `${this._upgradePlanCard('free', effectivePlan, b)}${this._upgradePlanCard('pro', effectivePlan, b)}${this._upgradePlanCard('team', effectivePlan, b)}`;
            this._bindUpgradePlanButtons(overlay, billing);
        };
        btnMonthly.addEventListener('click', () => switchBilling('monthly'));
        btnYearly.addEventListener('click',  () => switchBilling('yearly'));

        this._bindUpgradePlanButtons(overlay, billing);

        overlay.querySelector('#upgradeModalClose').addEventListener('click', () => overlay.remove());
        overlay.querySelector('#upgradeModalSkip').addEventListener('click',  () => overlay.remove());
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    }

    _upgradePlanCard(plan, currentPlan, billing) {
        const isCurrent = plan === currentPlan;
        const price = plan === 'free' ? 0 : (billing === 'monthly' ? PLAN_PRICES[plan].monthly : PLAN_PRICES[plan].yearly);
        const perLabel = plan === 'free' ? '' : billing === 'monthly' ? t('plan.upgrade.perMonth') : t('plan.upgrade.perYear');
        const billedNote = (plan !== 'free' && billing === 'yearly') ? `<div style="font-size:11px;color:#10B981;margin-top:2px;">${t('plan.upgrade.billed')}</div>` : '';

        const features = {
            free:  ['1 projet', '50 tâches', '1 utilisateur', 'Export JSON/CSV'],
            pro:   ['Projets illimités', '5 collaborateurs', 'Export PDF', 'Baselines', 'Historique'],
            team:  ['Tout Pro inclus', 'Collaborateurs illimités', 'Audit log', 'Rôles avancés'],
        };

        const btnLabel = isCurrent ? t('plan.upgrade.current')
            : plan === 'free' ? ''
            : plan === 'pro'  ? (currentPlan === 'free' && !store.isTrialing() ? t('plan.upgrade.startTrial') : t('plan.upgrade.choosePro'))
            : t('plan.upgrade.chooseTeam');

        const highlight = plan === 'pro' && !isCurrent;

        return `
        <div class="upgrade-plan-card" data-plan="${plan}" style="
            border:2px solid ${highlight ? '#6366F1' : (isCurrent ? '#10B981' : 'var(--border-default,#e2e8f0)')};
            border-radius:12px;padding:20px;text-align:center;position:relative;
            background:${isCurrent ? '#f0fdf4' : 'var(--surface-primary,#fff)'};
        ">
            ${highlight ? `<div style="position:absolute;top:-12px;left:50%;transform:translateX(-50%);background:#6366F1;color:#fff;font-size:11px;font-weight:700;padding:2px 12px;border-radius:10px;">Recommandé</div>` : ''}
            ${isCurrent ? `<div style="position:absolute;top:-12px;left:50%;transform:translateX(-50%);background:#10B981;color:#fff;font-size:11px;font-weight:700;padding:2px 12px;border-radius:10px;">${t('plan.upgrade.current')}</div>` : ''}
            <div style="font-size:1rem;font-weight:700;color:var(--text-primary,#1e293b);margin-bottom:8px;">${t('plan.' + plan)}</div>
            <div style="font-size:2rem;font-weight:800;color:#6366F1;">${plan === 'free' ? '0 €' : price + ' €'}<span style="font-size:0.85rem;font-weight:500;color:var(--text-secondary,#64748b);">${perLabel}</span></div>
            ${billedNote}
            <ul style="text-align:left;margin:16px 0;padding:0;list-style:none;font-size:13px;color:var(--text-secondary,#64748b);">
                ${features[plan].map(f => `<li style="padding:3px 0;">✓ ${f}</li>`).join('')}
            </ul>
            ${btnLabel ? `<button class="upgrade-plan-btn" data-plan="${plan}" data-billing="${billing}" style="
                width:100%;padding:9px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;
                background:${highlight ? '#6366F1' : 'var(--surface-secondary,#f1f5f9)'};
                color:${highlight ? '#fff' : 'var(--text-primary,#1e293b)'};
                border:${highlight ? 'none' : '1px solid var(--border-default,#e2e8f0)'};
                ${isCurrent ? 'opacity:0.5;cursor:default;' : ''}
            " ${isCurrent ? 'disabled' : ''}>${btnLabel}</button>` : ''}
        </div>`;
    }

    _bindUpgradePlanButtons(overlay, billing) {
        overlay.querySelectorAll('.upgrade-plan-btn:not([disabled])').forEach(btn => {
            btn.addEventListener('click', () => {
                const plan = btn.dataset.plan;
                this._startCheckout(plan, billing);
            });
        });
    }

    /** Ouvre le portail Stripe pour gérer l'abonnement (factures, annulation) */
    async _openBillingPortal() {
        try {
            const { supabase } = await import('./supabase-client.js');
            const { data: { session: s } } = await supabase.auth.getSession();
            const resp = await fetch(`${supabase.supabaseUrl}/functions/v1/create-portal-session`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${s?.access_token}`,
                },
                body: JSON.stringify({ returnUrl: window.location.href }),
            });
            const { url, error } = await resp.json();
            if (error) throw new Error(error);
            window.location.href = url;
        } catch (e) {
            console.error('[portal]', e);
            this._showToast('Erreur lors de l\'ouverture du portail de facturation.', 'error');
        }
    }

    /** Lance la session Stripe Checkout via l'Edge Function */
    async _startCheckout(plan, billing) {
        if (plan === 'free') return;
        const priceKey = `${plan}_${billing}`;
        const priceId  = STRIPE_PRICES[priceKey];

        if (priceId.includes('PLACEHOLDER')) {
            this._showToast('Stripe non encore configuré — ajoutez vos Price IDs dans store.js', 'warning');
            return;
        }

        try {
            const { data: { session: supabaseSession } } = await (await import('./supabase-client.js')).supabase.auth.getSession();
            const resp = await fetch(`${(await import('./supabase-client.js')).supabase.supabaseUrl}/functions/v1/create-checkout-session`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${supabaseSession?.access_token}`,
                },
                body: JSON.stringify({ priceId, billing }),
            });
            const { url, error } = await resp.json();
            if (error) throw new Error(error);
            window.location.href = url;
        } catch (e) {
            console.error('[checkout]', e);
            this._showToast('Erreur lors de la création de la session de paiement.', 'error');
        }
    }
}

/* ---- Bootstrap ---- */
document.addEventListener('DOMContentLoaded', async () => {
    // Guard : rediriger vers auth.html si non connecté
    const session = await auth.getSession();
    if (!session) {
        window.location.href = 'auth.html';
        return;
    }

    // Écouter les déconnexions (token expiré, signOut explicite)
    auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') {
            window.location.href = 'auth.html';
        }
    });

    // Charger les données depuis Supabase avant d'initialiser l'app
    await store.initFromSupabase();

    const app = new App();
    window.app = app; // Expose globalement (outils de diagnostic et tests E2E)

    /* Quitter la page (rechargement, fermeture de l'onglet) pendant une
       ecriture en base la perdrait : le navigateur demande confirmation
       (« Quitter la page ? »). Sans ecriture en cours, on quitte librement. */
    window.addEventListener('beforeunload', (e) => {
        if (store.ecrituresNonEnregistrees() === 0) return;
        e.preventDefault();
        e.returnValue = '';
    });

    app.init();
});
