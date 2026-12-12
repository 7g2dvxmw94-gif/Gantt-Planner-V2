/* ========================================
   TASK MODAL - Create / Edit / Delete Tasks
   Gantly - Step 2
   ======================================== */

import { store, PERMIT_TYPES, PERMIT_STATUSES, calculatePermitDeadlines,
         buildParentIndex, findParentLoop } from './store.js';
import { supabaseStore } from './supabase-store.js';
import { $, $$, createElement, formatDateISO, formatDateDisplay, addDays,
         parseISO, addWorkingDays, workingDaysBetween, isWorkingDay,
         CONTRAINTES, contrainteDe, liensNonTenus, dateEffectiveContrainte, contrainteApresDeplacement,
         formatDateJour, datesReellesDe, ecartJoursOuvres,
         TASK_COLORS, getCurrencySymbol, syncLog, normaliserRecherche,
         responsableDe, cleResponsable } from './utils.js';

/* Les onglets de la fiche, dans l'ordre, et ceux de chaque type. Une
   phase n'a ni dates propres, ni avancement saisi, ni liens, ni
   contrainte : ses dates viennent de ses enfants. */
const ONGLETS = ['general', 'avancement', 'liens', 'ressources', 'permis', 'avance', 'notes'];
const ONGLETS_PAR_TYPE = {
    task:      ['general', 'avancement', 'liens', 'ressources', 'avance', 'notes'],
    milestone: ['general', 'avancement', 'liens', 'ressources', 'avance', 'notes'],
    phase:     ['general', 'ressources', 'notes'],
    permit:    ['general', 'avancement', 'liens', 'ressources', 'permis', 'avance', 'notes'],
};

class TaskModal {
    constructor() {
        this._overlay = null;
        this._mode = 'create'; // 'create' | 'edit'
        this._editingTaskId = null;
        this._onSave = null;
        this._allResources = [];
        this._selectedAssigneeIds = new Set();
    }

    /** @param {Function} onSave - apres un enregistrement ou une suppression
     *  @param {Function} [opts.avantEcriture] - appele juste avant la
     *         PREMIERE ecriture d'un enregistrement, validations passees :
     *         app.js y releve les conflits d'avant, pour dire ensuite ceux
     *         que l'enregistrement fait apparaitre. */
    init(onSave, opts = {}) {
        this._onSave = onSave;
        this._avantEcriture = opts.avantEcriture || null;
        this._buildDOM();
        this._bindEvents();
    }

    /* ---- Build Modal DOM ---- */

    _buildDOM() {
        // Overlay
        this._overlay = createElement('div', {
            className: 'modal-overlay',
            id: 'taskModalOverlay',
        });

        const modal = createElement('div', {
            className: 'modal task-modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'taskModalTitle',
        });

        // Header
        const header = createElement('div', { className: 'modal-header' });
        this._titleEl = createElement('h2', { className: 'modal-title', id: 'taskModalTitle' }, t('task.new.title'));
        const closeBtn = createElement('button', {
            className: 'icon-btn',
            'aria-label': t('task.btnCancel'),
            onClick: () => this.close(),
        });
        closeBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
        header.appendChild(this._titleEl);
        header.appendChild(closeBtn);
        modal.appendChild(header);

        // Body
        const body = createElement('div', { className: 'modal-body' });

        /* ONGLETS, comme « Informations sur la tache » de MS Project. En
           tete, toujours visibles : le type (a la creation seulement) et le
           nom. Puis un onglet par theme ; ceux qui sont sans objet pour le
           type sont retires (_majOnglets). Un champ d'un onglet non affiche
           est masque : une erreur d'enregistrement affiche son onglet
           (_afficherOnglet). */
        const entete = createElement('div', { className: 'fiche-entete' });
        body.appendChild(entete);
        const tablist = createElement('div', {
            className: 'fiche-onglets', role: 'tablist', 'aria-label': t('task.onglets.label'),
        });
        body.appendChild(tablist);
        this._ongletsBtns = {};
        this._panneaux = {};
        ONGLETS.forEach((cle) => {
            const btn = createElement('button', {
                type: 'button', role: 'tab', className: 'fiche-onglet',
                id: `ficheOnglet-${cle}`, 'aria-controls': `fichePanneau-${cle}`,
                'aria-selected': 'false', tabindex: '-1', dataset: { onglet: cle },
                onClick: () => this._afficherOnglet(cle),
            });
            btn.appendChild(createElement('span', {}, t(`task.onglet.${cle}`)));
            tablist.appendChild(btn);
            this._ongletsBtns[cle] = btn;
            const panneau = createElement('div', {
                className: 'fiche-panneau', role: 'tabpanel', id: `fichePanneau-${cle}`,
                'aria-labelledby': `ficheOnglet-${cle}`, dataset: { onglet: cle },
            });
            panneau.hidden = true;
            body.appendChild(panneau);
            this._panneaux[cle] = panneau;
        });
        /* Fleches gauche/droite, Debut, Fin : d'un onglet a l'autre (motif
           WAI-ARIA des onglets ; un seul est dans l'ordre de tabulation). */
        tablist.addEventListener('keydown', (e) => {
            const visibles = ONGLETS.filter(c => !this._ongletsBtns[c].hidden);
            const i = visibles.indexOf(this._ongletActif);
            let cible = null;
            if (e.key === 'ArrowRight') cible = visibles[(i + 1) % visibles.length];
            else if (e.key === 'ArrowLeft') cible = visibles[(i - 1 + visibles.length) % visibles.length];
            else if (e.key === 'Home') cible = visibles[0];
            else if (e.key === 'End') cible = visibles[visibles.length - 1];
            if (!cible) return;
            e.preventDefault();
            this._afficherOnglet(cible);
            this._ongletsBtns[cible].focus();
        });
        const P = this._panneaux;

        // === TYPE SELECTOR (top of modal) ===
        const typeGroup = createElement('div', { className: 'form-group' });
        typeGroup.appendChild(createElement('label', { className: 'form-label' }, t('task.type.label')));
        const typeSwitcher = createElement('div', { className: 'type-switcher' });
        this._typeButtons = {};
        [['task', t('task.type.task'), '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 12l2 2 4-4"/></svg>'],
         ['milestone', t('task.type.milestone'), '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>'],
         ['phase', t('task.type.phase'), '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>'],
         ['permit', t('task.type.permit'), '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15l2 2 4-4"/></svg>']
        ].forEach(([val, lbl, icon]) => {
            const btn = createElement('button', {
                className: 'type-switcher-btn' + (val === 'task' ? ' active' : ''),
                dataset: { type: val },
                onClick: (e) => {
                    e.preventDefault();
                    this._setTaskType(val);
                },
            });
            btn.innerHTML = icon + `<span>${lbl}</span>`;
            this._typeButtons[val] = btn;
            typeSwitcher.appendChild(btn);
        });
        typeGroup.appendChild(typeSwitcher);
        this._typeGroup = typeGroup;

        // Hidden checkboxes (keep for data binding)
        this._milestoneCheck = { input: createElement('input', { type: 'checkbox', id: 'taskMilestone', style: { display: 'none' } }) };
        this._phaseCheck = { input: createElement('input', { type: 'checkbox', id: 'taskPhase', style: { display: 'none' } }) };

        // Task name
        this._taskNameGroup = this._createField(t('task.name.label'), 'text', 'taskName', t('task.name.placeholder'));
        this._taskNameLabel = this._taskNameGroup.querySelector('.form-label');
        this._taskNameGroup.classList.add('fiche-entete-nom');
        entete.appendChild(this._taskNameGroup);
        entete.appendChild(typeGroup);

        // Général : phase parente + priorite (ajoutee plus bas)
        const nameParentRow = createElement('div', { className: 'form-row' });
        // Parent phase selector
        const parentGroup = createElement('div', { className: 'form-group' });
        parentGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskParent' }, t('task.phase.label')));
        this._parentSelect = createElement('select', { className: 'select', id: 'taskParent' });
        parentGroup.appendChild(this._parentSelect);
        nameParentRow.appendChild(parentGroup);
        // Description
        const descGroup = createElement('div', { className: 'form-group' });
        descGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskDesc' }, t('task.description.label')));
        this._descInput = createElement('textarea', {
            className: 'input',
            id: 'taskDesc',
            rows: '2',
            placeholder: t('task.description.placeholder'),
            style: { resize: 'vertical', minHeight: '48px' },
        });
        descGroup.appendChild(this._descInput);
        this._descInput.rows = 10;
        P.notes.appendChild(descGroup);
        P.general.appendChild(nameParentRow);

        /* Responsable (OBS) : un nom en saisie libre, pour toute tache,
           phase comprise, sans heritage. La liste propose les noms deja
           saisis dans le projet (_remplirNomsResponsables) : sans elle,
           « jean dupont » et « Jean Dupont » feraient deux boites dans
           l'organigramme OBS. */
        const responsableGroup = createElement('div', { className: 'form-group' });
        responsableGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskResponsable' }, t('task.responsable')));
        this._responsableInput = createElement('input', {
            className: 'input', type: 'text', id: 'taskResponsable',
            list: 'taskResponsableNoms', autocomplete: 'off',
            placeholder: t('task.responsable.placeholder'),
        });
        this._responsableNoms = createElement('datalist', { id: 'taskResponsableNoms' });
        responsableGroup.appendChild(this._responsableInput);
        responsableGroup.appendChild(this._responsableNoms);
        P.general.appendChild(responsableGroup);

        // Dates + Duration row (3 columns)
        this._datesRow = createElement('div', { className: 'form-row form-row-3' });
        const datesRow = this._datesRow;
        datesRow.appendChild(this._createField(t('task.startDate'), 'date', 'taskStart'));
        datesRow.appendChild(this._createField(t('task.endDate'), 'date', 'taskEnd'));
        const durationGroup = createElement('div', { className: 'form-group' });
        durationGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskDuration' }, t('task.duration')));
        this._durationInput = createElement('input', {
            className: 'input',
            type: 'number',
            id: 'taskDuration',
            min: '1',
            value: '7',
            placeholder: t('task.duration'),
        });
        durationGroup.appendChild(this._durationInput);
        datesRow.appendChild(durationGroup);
        P.general.appendChild(datesRow);
        /* Dates reelles : le jour ou la tache a vraiment commence, et celui
           ou elle s'est vraiment terminee. Elles pilotent le planning (le
           prevu les suit) ; une Fin reelle passe la tache a 100 % et
           « Termine ». Pas pour une phase : la sienne vient de ses enfants. */
        this._actualRow = createElement('div', { className: 'form-row' });
        this._actualRow.appendChild(this._createField(t('task.actualStart'), 'date', 'taskActualStart'));
        this._actualRow.appendChild(this._createField(t('task.actualFinish'), 'date', 'taskActualFinish'));
        this._actualErreur = createElement('p', {
            className: 'contrainte-erreur', id: 'taskActualError', role: 'alert',
        });
        this._taskActualFinish.setAttribute('aria-describedby', 'taskActualError');

        this._buildContrainteDOM(P.avance, body);

        // Priority + Status + Progress row (3 columns)
        this._metaRow = createElement('div', { className: 'form-row form-row-3' });
        const metaRow = this._metaRow;

        // Priority
        const priorityGroup = createElement('div', { className: 'form-group' });
        priorityGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskPriority' }, t('task.priority')));
        this._prioritySelect = createElement('select', { className: 'select', id: 'taskPriority' });
        [['low', t('task.priority.low')], ['medium', t('task.priority.medium')], ['high', t('task.priority.high')]].forEach(([val, lbl]) => {
            const opt = createElement('option', { value: val }, lbl);
            if (val === 'medium') opt.selected = true;
            this._prioritySelect.appendChild(opt);
        });
        priorityGroup.appendChild(this._prioritySelect);
        this._priorityGroup = priorityGroup;
        nameParentRow.appendChild(priorityGroup);

        // Status
        const statusGroup = createElement('div', { className: 'form-group' });
        this._statusGroup = statusGroup;
        const statusLabelEl = createElement('label', { className: 'form-label', for: 'taskStatus', style: 'display:flex;align-items:center;gap:5px;' }, t('task.status'));
        const statusInfoIcon = createElement('span', {
            title: 'Le statut est automatiquement calculé depuis la progression : 0 % → À faire · 1–99 % → En cours · 100 % → Terminé',
            style: 'cursor:help;color:#94a3b8;line-height:1;flex-shrink:0;',
        });
        statusInfoIcon.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="display:inline;vertical-align:middle;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
        statusLabelEl.appendChild(statusInfoIcon);
        statusGroup.appendChild(statusLabelEl);
        this._statusSelect = createElement('select', { className: 'select', id: 'taskStatus' });
        this._statusSelect.disabled = true;
        this._statusSelect.style.cssText = 'opacity:0.65;cursor:not-allowed;pointer-events:none;';
        [['todo', t('task.status.todo')], ['in_progress', t('task.status.inProgress')], ['done', t('task.status.done')]].forEach(([val, lbl]) => {
            this._statusSelect.appendChild(createElement('option', { value: val }, lbl));
        });
        statusGroup.appendChild(this._statusSelect);
        metaRow.appendChild(statusGroup);

        // Progress
        const progressGroup = createElement('div', { className: 'form-group' });
        this._progressGroupLabel = createElement('label', { className: 'form-label', for: 'taskProgress' }, t('task.progress'));
        progressGroup.appendChild(this._progressGroupLabel);
        const progressWrap = createElement('div', { className: 'progress-input-wrap' });
        this._progressInput = createElement('input', {
            className: 'input',
            type: 'range',
            id: 'taskProgress',
            min: '0',
            max: '100',
            value: '0',
            step: '5',
        });
        this._progressLabel = createElement('span', { className: 'progress-input-label' }, '0%');
        this._progressInput.addEventListener('input', () => {
            const pct = parseInt(this._progressInput.value, 10);
            this._progressLabel.textContent = pct + '%';
            this._syncStatusFromProgress(pct);
        });
        progressWrap.appendChild(this._progressInput);
        progressWrap.appendChild(this._progressLabel);
        this._progressWrap = progressWrap;
        progressGroup.appendChild(progressWrap);

        // Milestone status toggle (shown instead of slider for milestones)
        this._milestoneStatusToggle = createElement('div', { className: 'milestone-status-toggle' });
        this._milestoneBtnPending = createElement('button', {
            type: 'button',
            className: 'milestone-status-btn',
            dataset: { value: '0' },
        }, t('task.milestone.pending'));
        this._milestoneBtnDone = createElement('button', {
            type: 'button',
            className: 'milestone-status-btn',
            dataset: { value: '100' },
        }, t('task.milestone.done'));
        this._milestoneBtnPending.classList.add('active');
        [this._milestoneBtnPending, this._milestoneBtnDone].forEach(btn => {
            btn.addEventListener('click', () => {
                const isDone = btn === this._milestoneBtnDone;
                this._milestoneBtnPending.classList.toggle('active', !isDone);
                this._milestoneBtnDone.classList.toggle('active', isDone);
                this._progressInput.value = btn.dataset.value;
                this._progressLabel.textContent = btn.dataset.value + '%';
                // Keep status field in sync so board view badge stays consistent
                this._statusSelect.value = isDone ? 'done' : 'todo';
            });
        });
        this._milestoneStatusToggle.appendChild(this._milestoneBtnPending);
        this._milestoneStatusToggle.appendChild(this._milestoneBtnDone);
        this._milestoneStatusToggle.style.display = 'none';
        progressGroup.appendChild(this._milestoneStatusToggle);

        metaRow.appendChild(progressGroup);
        /* Avancement : % acheve et statut, dates reelles, baseline. */
        P.avancement.appendChild(metaRow);
        P.avancement.appendChild(this._actualRow);
        P.avancement.appendChild(this._actualErreur);
        this._baselineBloc = createElement('div', { className: 'fiche-baseline' });
        P.avancement.appendChild(this._baselineBloc);

        // Color + Assignees row

        // Color picker
        const colorGroup = createElement('div', { className: 'form-group' });
        colorGroup.appendChild(createElement('label', { className: 'form-label' }, t('task.color')));
        this._colorPicker = createElement('div', { className: 'color-picker' });
        TASK_COLORS.forEach((color, idx) => {
            const swatch = createElement('button', {
                className: 'color-swatch' + (idx === 0 ? ' active' : ''),
                style: { background: color.value },
                'aria-label': color.name,
                title: color.name,
                dataset: { color: color.value },
                onClick: (e) => {
                    e.preventDefault();
                    $$('.color-swatch', this._colorPicker).forEach(s => s.classList.remove('active'));
                    swatch.classList.add('active');
                },
            });
            this._colorPicker.appendChild(swatch);
        });
        colorGroup.appendChild(this._colorPicker);
        P.general.appendChild(colorGroup);

        // Assignees (multi-select with search)
        const assigneeGroup = createElement('div', { className: 'form-group' });
        assigneeGroup.appendChild(createElement('label', { className: 'form-label' }, t('task.assignee')));
        this._assigneeSearch = createElement('input', {
            type: 'text',
            className: 'input assignee-search',
            placeholder: t('task.assigneeSearch'),
        });
        this._assigneeSearch.addEventListener('input', () => this._filterAssignees());
        assigneeGroup.appendChild(this._assigneeSearch);
        this._assigneeList = createElement('div', { className: 'assignee-list' });
        assigneeGroup.appendChild(this._assigneeList);
        P.ressources.appendChild(assigneeGroup);

        // Fixed costs section (multiple named costs)
        const fixedCostsGroup = createElement('div', { className: 'form-group' });
        const fixedCostsHeader = createElement('div', { className: 'fixed-costs-header' });
        fixedCostsHeader.appendChild(createElement('label', { className: 'form-label' }, t('task.fixedCosts.label') + ' (' + getCurrencySymbol() + ')'));
        const addCostBtn = createElement('button', {
            className: 'btn btn-xs btn-outline fixed-costs-add-btn',
            type: 'button',
        }, t('task.fixedCosts.addBtn'));
        addCostBtn.addEventListener('click', () => this._addFixedCostRow());
        fixedCostsHeader.appendChild(addCostBtn);
        fixedCostsGroup.appendChild(fixedCostsHeader);
        this._fixedCostsList = createElement('div', { className: 'fixed-costs-list' });
        fixedCostsGroup.appendChild(this._fixedCostsList);
        this._fixedCostsTotalEl = createElement('div', { className: 'fixed-costs-total' });
        fixedCostsGroup.appendChild(this._fixedCostsTotalEl);
        const fixedCostHint = createElement('div', {
            style: { fontSize: '11px', color: 'var(--text-muted, #999)', marginTop: '4px' },
        }, t('task.fixedCosts.hint'));
        fixedCostsGroup.appendChild(fixedCostHint);
        P.ressources.appendChild(fixedCostsGroup);

        // Dependencies row (predecessors + successors side by side)
        this._depRow = createElement('div', { className: 'form-row' });
        const depRow = this._depRow;

        // Predecessors (with link type)
        const predGroup = createElement('div', { className: 'form-group' });
        predGroup.appendChild(createElement('label', { className: 'form-label' }, t('task.predecessors')));
        this._predList = createElement('div', { className: 'dep-list', id: 'taskPredList' });
        this._predSearch = this._createDepSearch(predGroup, this._predList, t('task.depSearch.predecessors'));
        /* Des que l'utilisateur corrige sa selection, le message d'erreur
           disparait : il ne doit pas rester affiche alors qu'il ne
           correspond plus a l'etat du formulaire. */
        this._predList.addEventListener('change', () => this._clearDependencyError());
        predGroup.appendChild(this._predList);
        depRow.appendChild(predGroup);

        // Successors (with link type)
        const succGroup = createElement('div', { className: 'form-group' });
        succGroup.appendChild(createElement('label', { className: 'form-label' }, t('task.successors')));
        this._succList = createElement('div', { className: 'dep-list', id: 'taskSuccList' });
        this._succSearch = this._createDepSearch(succGroup, this._succList, t('task.depSearch.successors'));
        succGroup.appendChild(this._succList);
        depRow.appendChild(succGroup);
        P.liens.appendChild(depRow);
        /* Le nombre de liens, sur l'onglet. */
        P.liens.addEventListener('change', () => this._majBadgeLiens());

        // === PERMIT FIELDS ===
        this._permitFields = createElement('div', { className: 'permit-fields' });

        // Permit section title
        this._permitFields.appendChild(createElement('div', { className: 'permit-section-title' }, t('permit.section.info')));

        // Row 1: Permit type + Dossier number
        const permitRow1 = createElement('div', { className: 'form-row' });
        const permitTypeGroup = createElement('div', { className: 'form-group' });
        permitTypeGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.type.label')));
        this._permitTypeSelect = createElement('select', { className: 'select', id: 'permitType' });
        Object.entries(PERMIT_TYPES).forEach(([key]) => {
            this._permitTypeSelect.appendChild(createElement('option', { value: key }, t(`permit.type.${key}`)));
        });
        this._permitTypeSelect.addEventListener('change', () => this._updatePermitDeadlines());
        permitTypeGroup.appendChild(this._permitTypeSelect);
        permitRow1.appendChild(permitTypeGroup);

        const dossierGroup = createElement('div', { className: 'form-group' });
        dossierGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.dossier.label')));
        this._permitDossier = createElement('input', { className: 'input', type: 'text', placeholder: 'PC 075 123 45 R0001' });
        dossierGroup.appendChild(this._permitDossier);
        permitRow1.appendChild(dossierGroup);
        this._permitFields.appendChild(permitRow1);

        // Row 2: Commune + Service instructeur
        const permitRow2 = createElement('div', { className: 'form-row' });
        const communeGroup = createElement('div', { className: 'form-group' });
        communeGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.commune.label')));
        this._permitCommune = createElement('input', { className: 'input', type: 'text', placeholder: t('permit.commune.placeholder') });
        communeGroup.appendChild(this._permitCommune);
        permitRow2.appendChild(communeGroup);

        const serviceGroup = createElement('div', { className: 'form-group' });
        serviceGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.service.label')));
        this._permitService = createElement('input', { className: 'input', type: 'text', placeholder: t('permit.service.placeholder') });
        serviceGroup.appendChild(this._permitService);
        permitRow2.appendChild(serviceGroup);
        this._permitFields.appendChild(permitRow2);

        // Row 3: Permit status + ABF sector
        const permitRow3 = createElement('div', { className: 'form-row' });
        const permitStatusGroup = createElement('div', { className: 'form-group' });
        permitStatusGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.status.label')));
        this._permitStatusSelect = createElement('select', { className: 'select', id: 'permitStatus' });
        Object.entries(PERMIT_STATUSES).forEach(([key]) => {
            this._permitStatusSelect.appendChild(createElement('option', { value: key }, t(`permit.status.${key}`)));
        });
        this._permitStatusSelect.addEventListener('change', () => this._updatePermitDeadlines());
        permitStatusGroup.appendChild(this._permitStatusSelect);
        permitRow3.appendChild(permitStatusGroup);

        const abfGroup = createElement('div', { className: 'form-group' });
        abfGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.abf.label')));
        this._abfCheck = createElement('input', { type: 'checkbox', id: 'permitABF' });
        const abfLabel = createElement('label', { className: 'permit-toggle' });
        abfLabel.appendChild(this._abfCheck);
        abfLabel.appendChild(document.createTextNode('ABF (Architecte des Bâtiments de France)'));
        this._abfCheck.addEventListener('change', () => this._updatePermitDeadlines());
        abfGroup.appendChild(abfLabel);
        permitRow3.appendChild(abfGroup);
        this._permitFields.appendChild(permitRow3);

        // Section: Dates réglementaires
        this._permitFields.appendChild(createElement('div', { className: 'permit-section-title' }, t('permit.section.dates')));

        // Row 4: deposit + completeness dates
        const permitRow4 = createElement('div', { className: 'form-row' });
        const depositGroup = createElement('div', { className: 'form-group' });
        depositGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.deposit.label')));
        this._permitDeposit = createElement('input', { className: 'input', type: 'date' });
        this._permitDeposit.addEventListener('change', () => this._updatePermitDeadlines());
        depositGroup.appendChild(this._permitDeposit);
        permitRow4.appendChild(depositGroup);

        const completenessGroup = createElement('div', { className: 'form-group' });
        completenessGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.completeness.label')));
        this._permitCompleteness = createElement('input', { className: 'input', type: 'date' });
        this._permitCompleteness.addEventListener('change', () => this._updatePermitDeadlines());
        completenessGroup.appendChild(this._permitCompleteness);
        permitRow4.appendChild(completenessGroup);
        this._permitFields.appendChild(permitRow4);

        // Row 5: Additional docs request + response
        const permitRow5 = createElement('div', { className: 'form-row' });
        const addDocsReqGroup = createElement('div', { className: 'form-group' });
        addDocsReqGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.addDocsReq.label')));
        this._permitAddDocsReq = createElement('input', { className: 'input', type: 'date' });
        this._permitAddDocsReq.addEventListener('change', () => this._updatePermitDeadlines());
        addDocsReqGroup.appendChild(this._permitAddDocsReq);
        permitRow5.appendChild(addDocsReqGroup);

        const addDocsRespGroup = createElement('div', { className: 'form-group' });
        addDocsRespGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.addDocsResp.label')));
        this._permitAddDocsResp = createElement('input', { className: 'input', type: 'date' });
        this._permitAddDocsResp.addEventListener('change', () => this._updatePermitDeadlines());
        addDocsRespGroup.appendChild(this._permitAddDocsResp);
        permitRow5.appendChild(addDocsRespGroup);
        this._permitFields.appendChild(permitRow5);

        // Row 6: Decision date + Display start
        const permitRow6 = createElement('div', { className: 'form-row' });
        const decisionGroup = createElement('div', { className: 'form-group' });
        decisionGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.decision.label')));
        this._permitDecision = createElement('input', { className: 'input', type: 'date' });
        this._permitDecision.addEventListener('change', () => this._updatePermitDeadlines());
        decisionGroup.appendChild(this._permitDecision);
        permitRow6.appendChild(decisionGroup);

        const displayGroup = createElement('div', { className: 'form-group' });
        displayGroup.appendChild(createElement('label', { className: 'form-label' }, t('permit.display.label')));
        this._permitDisplay = createElement('input', { className: 'input', type: 'date' });
        this._permitDisplay.addEventListener('change', () => this._updatePermitDeadlines());
        displayGroup.appendChild(this._permitDisplay);
        permitRow6.appendChild(displayGroup);
        this._permitFields.appendChild(permitRow6);

        // Computed deadlines display
        this._permitFields.appendChild(createElement('div', { className: 'permit-section-title' }, t('permit.section.deadlines')));
        this._permitDeadlinesPanel = createElement('div', { className: 'permit-deadlines' });
        this._permitFields.appendChild(this._permitDeadlinesPanel);

        P.permis.appendChild(this._permitFields);

        modal.appendChild(body);

        // Footer
        const footer = createElement('div', { className: 'modal-footer' });
        this._deleteBtn = createElement('button', {
            className: 'btn btn-danger',
            style: { marginRight: 'auto', display: 'none' },
            onClick: () => this._handleDelete(),
        }, t('task.btnDelete'));
        footer.appendChild(this._deleteBtn);
        footer.appendChild(createElement('button', {
            className: 'btn btn-secondary',
            onClick: () => this.close(),
        }, t('task.btnCancel')));
        this._saveBtn = createElement('button', {
            className: 'btn btn-primary',
            onClick: () => this._handleSave(),
        }, t('task.btnCreate'));
        footer.appendChild(this._saveBtn);
        modal.appendChild(footer);

        this._overlay.appendChild(modal);
        document.body.appendChild(this._overlay);
    }

    /** Les noms de responsable deja saisis dans le projet actif, proposes
     *  par la liste du champ « Responsable » : chaque nom une fois. Deux
     *  graphies de meme cle (cleResponsable : majuscules, accents, espaces)
     *  sont un meme nom, propose sous sa graphie la plus frequente ; a
     *  egalite, celle de la tache la plus haute dans le planning
     *  (getTasks suit l'ordre du planning, et seule une graphie STRICTEMENT
     *  plus frequente remplace la premiere vue). Noms tries. */
    _remplirNomsResponsables() {
        const parCle = new Map();
        store.getTasks().forEach(tache => {
            const nom = responsableDe(tache);
            if (!nom) return;
            const cle = cleResponsable(nom);
            if (!parCle.has(cle)) parCle.set(cle, new Map());
            const graphies = parCle.get(cle);
            graphies.set(nom, (graphies.get(nom) || 0) + 1);
        });
        const noms = [...parCle.values()].map(graphies => {
            let retenue = null;
            let compte = 0;
            graphies.forEach((n, nom) => { if (n > compte) { retenue = nom; compte = n; } });
            return retenue;
        }).sort((a, b) => a.localeCompare(b, 'fr'));
        this._responsableNoms.replaceChildren(...noms.map(nom => createElement('option', { value: nom })));
    }

    _createField(label, type, id, placeholder) {
        const group = createElement('div', { className: 'form-group' });
        group.appendChild(createElement('label', { className: 'form-label', for: id }, label));
        const input = createElement('input', {
            className: 'input',
            type: type,
            id: id,
            placeholder: placeholder || '',
        });
        group.appendChild(input);
        this['_' + id] = input;
        return group;
    }

    _createCheckbox(id, label) {
        const wrapper = createElement('label', { className: 'form-checkbox', for: id });
        const input = createElement('input', { type: 'checkbox', id: id });
        wrapper.appendChild(input);
        wrapper.appendChild(createElement('span', { className: 'form-checkbox-label' }, label));
        return { wrapper, input };
    }

    _setTaskType(type) {
        // Update visual buttons
        Object.entries(this._typeButtons).forEach(([key, btn]) => {
            btn.classList.toggle('active', key === type);
        });

        // Sync hidden checkboxes
        this._milestoneCheck.input.checked = (type === 'milestone');
        this._phaseCheck.input.checked = (type === 'phase');

        // Show/hide permit fields
        if (this._permitFields) {
            this._permitFields.classList.toggle('visible', type === 'permit');
        }

        // Show/hide fields not relevant to phases
        const isPhase = type === 'phase';
        this._datesRow.style.display = isPhase ? 'none' : '';
        if (this._actualRow) this._actualRow.style.display = isPhase ? 'none' : '';
        this._metaRow.style.display = isPhase ? 'none' : '';
        this._priorityGroup.style.display = isPhase ? 'none' : '';
        this._depRow.style.display = isPhase ? 'none' : '';
        this._contrainteBloc.style.display = isPhase ? 'none' : '';

        // Update task name label based on type
        if (this._taskNameLabel) {
            this._taskNameLabel.textContent = isPhase ? t('task.phase.name.label') : t('task.name.label');
        }

        // Apply milestone-specific logic
        if (type === 'milestone') {
            this._taskEnd.disabled = true;
            this._taskEnd.value = this._taskStart.value;
            this._durationInput.value = 1;
            this._durationInput.disabled = true;
            this._progressWrap.style.display = 'none';
            this._milestoneStatusToggle.style.display = '';
            // Hide status dropdown — milestone uses Franchi/Non franchi toggle instead
            this._statusGroup.style.display = 'none';
            // Rename progress group label to "Statut"
            this._progressGroupLabel.textContent = t('task.status');
        } else {
            this._taskEnd.disabled = false;
            this._durationInput.disabled = false;
            this._updateDurationFromDates();
            this._progressWrap.style.display = '';
            this._milestoneStatusToggle.style.display = 'none';
            // Restore status dropdown and original progress label
            this._statusGroup.style.display = '';
            this._progressGroupLabel.textContent = t('task.progress');
        }

        // For permits, auto-update deadlines
        if (type === 'permit') {
            this._updatePermitDeadlines();
        }

        this._majApercuContrainte();
        this._majOnglets(type);
    }

    /** Les onglets du type : ceux qui sont sans objet sont retires. Si
     *  l'onglet affiche disparait, la fiche revient a Général. */
    _majOnglets(type) {
        const permis = ONGLETS_PAR_TYPE[type] || ONGLETS_PAR_TYPE.task;
        ONGLETS.forEach(cle => { this._ongletsBtns[cle].hidden = !permis.includes(cle); });
        if (!this._ongletActif || !permis.includes(this._ongletActif)) this._afficherOnglet('general');
    }

    /** Affiche l'onglet `cle`, masque les autres. */
    _afficherOnglet(cle) {
        this._ongletActif = cle;
        ONGLETS.forEach(c => {
            const actif = c === cle;
            this._ongletsBtns[c].setAttribute('aria-selected', actif ? 'true' : 'false');
            this._ongletsBtns[c].tabIndex = actif ? 0 : -1;
            this._ongletsBtns[c].classList.toggle('active', actif);
            this._panneaux[c].hidden = !actif;
        });
    }

    /** Nombre de liens (predecesseurs + successeurs coches) sur l'onglet. */
    _majBadgeLiens() {
        const btn = this._ongletsBtns && this._ongletsBtns.liens;
        if (!btn) return;
        const n = this._getSelectedPredecessors().length + this._getSelectedSuccessors().length;
        let badge = btn.querySelector('.fiche-onglet-badge');
        if (!n) { if (badge) badge.remove(); return; }
        if (!badge) {
            badge = createElement('span', { className: 'fiche-onglet-badge' });
            btn.appendChild(badge);
        }
        badge.textContent = String(n);
    }

    /** Baseline active, en lecture seule dans Avancement : debut et fin de
     *  la baseline, ecarts en jours ouvres. Vide sans baseline ou pour une
     *  tache absente de la baseline (creee apres). */
    _remplirBaseline(task) {
        const bloc = this._baselineBloc;
        bloc.innerHTML = '';
        const bl = task ? store.getActiveBaseline() : null;
        const blTache = bl ? bl.tasks.find(x => x.id === task.id) : null;
        bloc.hidden = !blTache;
        if (!blTache) return;
        bloc.appendChild(createElement('div', { className: 'fiche-baseline-titre' }, t('task.baseline.titre', { name: bl.name })));
        const grille = createElement('div', { className: 'fiche-baseline-grille' });
        const cal = store.getCalendar();
        const ecart = (reference, actuelle) => {
            const n = ecartJoursOuvres(reference, actuelle, cal);
            return { texte: n > 0 ? `+${n}j` : n < 0 ? `${n}j` : '±0j', classe: n > 0 ? 'bl-variance-late' : n < 0 ? 'bl-variance-early' : 'bl-variance-ok' };
        };
        const cases = [
            [t('board.blStart'), { texte: formatDateDisplay(blTache.startDate) }],
            [t('board.blEnd'), { texte: formatDateDisplay(blTache.endDate) }],
            [t('board.blStartVariance'), ecart(blTache.startDate, task.startDate)],
            [t('board.blVariance'), ecart(blTache.endDate, task.endDate)],
        ];
        cases.forEach(([libelle, v]) => {
            const c = createElement('div', { className: 'fiche-baseline-case' });
            c.appendChild(createElement('div', { className: 'fiche-baseline-libelle' }, libelle));
            c.appendChild(createElement('div', { className: 'fiche-baseline-valeur' + (v.classe ? ' ' + v.classe : '') }, v.texte));
            grille.appendChild(c);
        });
        bloc.appendChild(grille);
    }

    /* ---- Events ---- */

    /* Derive status value from a progress percentage (0-100). */
    _syncStatusFromProgress(pct) {
        const n = parseInt(pct, 10);
        /* Une tache qui a un Debut reel a commence : « En cours », meme a
           0 %. */
        if (n <= 0) this._statusSelect.value = (this._taskActualStart && this._taskActualStart.value) ? 'in_progress' : 'todo';
        else if (n >= 100) this._statusSelect.value = 'done';
        else this._statusSelect.value = 'in_progress';
    }

    /** Fin reelle saisie : la tache est finie (100 %, « Termine ») ; sans
     *  Debut reel, celui-ci prend le debut prevu (regle MS Project). Debut
     *  reel saisi : « En cours » si elle n'avait pas commence. */
    _majDepuisDatesReelles(champ) {
        if (champ === 'fin' && this._taskActualFinish.value) {
            if (!this._taskActualStart.value) this._taskActualStart.value = this._taskStart.value;
            this._progressInput.value = 100;
            this._progressLabel.textContent = '100%';
            this._milestoneBtnPending.classList.remove('active');
            this._milestoneBtnDone.classList.add('active');
        }
        this._taskActualFinish.classList.remove('input-error');
        this._taskActualFinish.removeAttribute('aria-invalid');
        this._actualErreur.textContent = '';
        this._syncStatusFromProgress(this._progressInput.value);
    }

    _bindEvents() {
        this._taskActualStart.addEventListener('change', () => this._majDepuisDatesReelles('debut'));
        this._taskActualFinish.addEventListener('change', () => this._majDepuisDatesReelles('fin'));
        // Close on overlay click
        this._overlay.addEventListener('click', (e) => {
            if (e.target === this._overlay) this.close();
        });

        // Close on Escape + focus trap
        document.addEventListener('keydown', (e) => {
            if (!this._overlay.classList.contains('active')) return;
            if (e.key === 'Escape') {
                this.close();
                return;
            }
            // Focus trap
            if (e.key === 'Tab') {
                const modal = this._overlay.querySelector('.modal');
                /* Seuls les controles AFFICHES : ceux des onglets masques
                   ne recoivent pas le focus, et fausseraient premier et
                   dernier. */
                const focusable = [...modal.querySelectorAll('button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')]
                    .filter(el => el.getClientRects().length > 0);
                if (!focusable.length) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey) {
                    if (document.activeElement === first) { e.preventDefault(); last.focus(); }
                } else {
                    if (document.activeElement === last) { e.preventDefault(); first.focus(); }
                }
            }
        });

        // Type switcher events are handled by _setTaskType() via onClick

        // Start date change: update end date from duration
        this._taskStart.addEventListener('change', () => {
            if (this._milestoneCheck.input.checked) {
                this._taskEnd.value = this._taskStart.value;
                this._durationInput.value = 1;
            } else {
                this._updateEndFromDuration();
            }
        });

        /* Le dernier champ qui a fixe la fin : la fin tapee emmene une
           contrainte de fin, la duree tapee non (_contrainteAvecDatesTapees). */
        // End date change: update duration
        this._taskEnd.addEventListener('change', () => {
            this._dernierChampFin = 'fin';
            this._updateDurationFromDates();
        });

        // Duration change: update end date
        this._durationInput.addEventListener('input', () => {
            this._dernierChampFin = 'duree';
            this._updateEndFromDuration();
        });
    }

    /* ---- Open / Close ---- */

    openCreate(parentId = null) {
        this._mode = 'create';
        this._editingTaskId = null;
        this._titleEl.textContent = t('task.new.title');
        this._saveBtn.textContent = t('task.btnCreate');
        this._deleteBtn.style.display = 'none';
        this._typeGroup.style.display = '';

        // Defaults
        const today = new Date();
        this._taskName.value = '';
        this._descInput.value = '';
        this._responsableInput.value = '';
        this._remplirNomsResponsables();
        this._taskStart.value = formatDateISO(today);
        this._taskEnd.value = formatDateISO(addDays(today, 7));
        this._taskEnd.disabled = false;
        this._prioritySelect.value = 'medium';
        this._progressInput.value = 0;
        this._progressLabel.textContent = '0%';
        this._taskActualStart.value = '';
        this._taskActualFinish.value = '';
        this._taskActualFinish.classList.remove('input-error');
        this._taskActualFinish.removeAttribute('aria-invalid');
        this._actualErreur.textContent = '';
        this._syncStatusFromProgress(0);
        // Type
        this._setTaskType('task');

        // Duration
        this._durationInput.value = 7;
        this._durationInput.disabled = false;

        // Reset color
        $$('.color-swatch', this._colorPicker).forEach((s, i) => s.classList.toggle('active', i === 0));

        // Reset fixed costs
        this._populateFixedCosts([]);

        // Reset permit fields
        this._resetPermitFields();

        // Populate assignees (multi)
        this._populateAssignees([]);

        // Populate predecessors/successors
        this._populatePredecessors(null, []);
        this._populateSuccessors(null);

        // Populate parent phases
        this._populateParents(parentId);
        this._parentId = parentId;

        // Contrainte : « Des que possible »
        this._remplirContrainte(null);
        this._majApercuContrainte();

        this._remplirBaseline(null);
        this._majBadgeLiens();
        this._afficherOnglet('general');
        this._show();
        this._taskName.focus();
    }

    openEdit(taskId) {
        const task = store.getTask(taskId);
        if (!task) return;

        this._mode = 'edit';
        this._editingTaskId = taskId;
        this._dernierChampFin = null;
        this._titleEl.textContent = t('task.edit.title');
        this._saveBtn.textContent = t('task.btnSave');
        this._deleteBtn.style.display = '';
        /* En modification, pas de choix du type : il se lit dans le titre. */
        this._typeGroup.style.display = 'none';

        // Fill fields
        this._taskName.value = task.name;
        this._descInput.value = task.description || '';
        /* Le nom range, comme il sera ecrit : un import pas encore
           recharge peut garder en memoire des espaces en trop. */
        this._responsableInput.value = responsableDe(task) || '';
        this._remplirNomsResponsables();
        this._taskStart.value = task.startDate;
        this._taskEnd.value = task.endDate;
        this._taskEnd.disabled = task.isMilestone;
        this._prioritySelect.value = task.priority;
        this._progressInput.value = task.progress;
        this._progressLabel.textContent = task.progress + '%';
        this._taskActualStart.value = task.actualStart || '';
        this._taskActualFinish.value = task.actualFinish || '';
        this._taskActualFinish.classList.remove('input-error');
        this._taskActualFinish.removeAttribute('aria-invalid');
        this._actualErreur.textContent = '';
        this._syncStatusFromProgress(task.progress);
        const isDone = task.progress >= 100;
        this._milestoneBtnPending.classList.toggle('active', !isDone);
        this._milestoneBtnDone.classList.toggle('active', isDone);
        // Type
        const taskType = task.isPermit ? 'permit' : (task.isMilestone ? 'milestone' : (task.isPhase ? 'phase' : 'task'));
        this._setTaskType(taskType);
        this._titleEl.appendChild(createElement('span', { className: 'fiche-type-badge' }, t(`task.type.${taskType}`)));

        // Fill permit-specific fields
        if (task.isPermit) {
            this._fillPermitFields(task);
        } else {
            this._resetPermitFields();
        }

        /* Duree relue en jours OUVRES, comme les deux autres chemins du
           meme champ : _updateEndFromDuration() l'ecrit avec
           addWorkingDays(), _updateDurationFromDates() la recalcule avec
           workingDaysBetween(). Seule cette relecture comptait en jours
           CALENDAIRES, et faisait donc mentir le champ des qu'une tache
           enjambait un week-end ou un ferie : une tache creee a 5 jours
           ouvres (11 -> 18 mai 2026, l'Ascension etant sautee) se rouvrait
           a 8. Comme toute modification du formulaire reinjecte cette
           valeur dans la date de fin, l'echeance glissait ensuite au
           21 mai sans que l'utilisateur ait touche aux dates. */
        this._durationInput.value = Math.max(
            1,
            workingDaysBetween(task.startDate, task.endDate, store.getCalendar())
        );
        this._durationInput.disabled = task.isMilestone;

        // Color
        $$('.color-swatch', this._colorPicker).forEach(s => {
            s.classList.toggle('active', s.dataset.color === task.color);
        });

        // Fixed costs (support legacy fixedCost field)
        const fixedCosts = Array.isArray(task.fixedCosts) ? task.fixedCosts
            : (task.fixedCost ? [{ name: t('task.fixedCosts.defaultName'), amount: task.fixedCost }] : []);
        this._populateFixedCosts(fixedCosts);

        // Assignees (multi)
        this._populateAssignees(task.assignees || (task.assignee ? [task.assignee] : []));

        // Predecessors / Successors
        this._populatePredecessors(task.id, task.dependencies || []);
        this._populateSuccessors(task.id);

        // Parent phase
        this._populateParents(task.parentId);
        this._parentId = task.parentId;

        // Contrainte de date, et l'apercu de ce qu'elle donne
        this._remplirContrainte(task);
        this._majApercuContrainte();

        this._remplirBaseline(task);
        this._majBadgeLiens();
        this._afficherOnglet('general');

        // Mode lecture seule pour les viewers
        const readOnly = !store.canEdit();
        this._setReadOnly(readOnly);

        this._show();
        this._taskName.focus();
    }

    _setReadOnly(readOnly) {
        const modal = this._overlay.querySelector('.task-modal');
        if (!modal) return;

        // Masquer/afficher les boutons footer
        this._saveBtn.style.display   = readOnly ? 'none' : '';
        this._deleteBtn.style.display = readOnly ? 'none' : '';

        const body = modal.querySelector('.modal-body');
        if (body) {
            // Griser visuellement le body sans bloquer le scroll
            body.style.opacity = readOnly ? '0.6' : '';
            // Bloquer uniquement les éléments interactifs (pas le body entier)
            body.querySelectorAll(
                'input, select, textarea, button:not(.fiche-onglet), [role="button"], .color-swatch, .milestone-btn, .task-type-btn, .assignee-item'
            ).forEach(el => {
                el.style.pointerEvents = readOnly ? 'none' : '';
            });
        }

        // Badge dans le header
        const existing = modal.querySelector('.modal-readonly-badge');
        if (readOnly && !existing) {
            const badge = document.createElement('span');
            badge.className = 'modal-readonly-badge';
            badge.style.cssText = 'display:inline-flex;align-items:center;gap:0.3rem;padding:0.2rem 0.6rem;background:#F3F4F6;color:#6B7280;border-radius:4px;font-size:0.75rem;font-weight:600;margin-left:0.5rem;vertical-align:middle;';
            badge.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg> Lecture seule';
            this._titleEl.appendChild(badge);
        } else if (!readOnly && existing) {
            existing.remove();
        }
    }

    close() {
        this._overlay.classList.remove('active');
        /* Annoncé pour qu'une vue puisse rendre le focus à l'élément qui a
           ouvert la fiche (organigramme WBS) : sans cela, il retombait sur
           le <body>. */
        document.dispatchEvent(new CustomEvent('taskmodal:fermee'));
    }

    _show() {
        this._overlay.classList.add('active');
    }

    /* ---- Populate ---- */

    _populateAssignees(selectedIds) {
        this._assigneeSearch.value = '';
        this._selectedAssigneeIds = new Set(selectedIds || []);

        // Use project team members as the primary list
        const project = store.getActiveProject();
        const projectResources = project ? store.getProjectResources(project.id) : store.getResources();
        const projectIds = new Set(projectResources.map(r => r.id));

        // Also include any resources already assigned to this task but not in the pool
        // (backwards compatibility — they keep working even if removed from the team)
        const allResources = store.getResources();
        const extraResources = allResources.filter(r =>
            this._selectedAssigneeIds.has(r.id) && !projectIds.has(r.id)
        );

        this._allResources = projectResources;
        this._extraResources = extraResources; // assigned but not in team
        this._renderAssigneeList('');
    }

    _renderAssigneeList(query) {
        this._assigneeList.innerHTML = '';
        const q = query.toLowerCase().trim();

        const filter = (list) => q
            ? list.filter(r => r.name.toLowerCase().includes(q) || (r.role || '').toLowerCase().includes(q))
            : list;

        const teamResources  = filter(this._allResources  || []);
        const extraResources = filter(this._extraResources || []);

        /* Indice « équipe projet vide ». Il est affiché, mais NE court-circuite
           plus le rendu : une tâche peut avoir des assignés hors équipe, et
           ils sont rendus plus bas par la boucle sur extraResources.

           L'ancien `return` inconditionnel sortait avant cette boucle, si
           bien qu'une équipe vide masquait les assignés de la tâche — sans
           les perdre (ils restent dans _selectedAssigneeIds, une sauvegarde
           les réécrit intacts), mais sans laisser aucun moyen de les
           décocher. On n'y arrive pas que par un état corrompu : retirer du
           projet sa dernière ressource (app.js:1301) ne purge pas les
           assignés, contrairement à la suppression d'une ressource
           (store.js:2335).

           On ne sort donc que s'il n'y a réellement rien d'autre à montrer. */
        if ((this._allResources || []).length === 0 && !q) {
            const hint = createElement('p', { className: 'assignee-empty assignee-empty--pool' },
                t('task.assignee.emptyPool'));
            this._assigneeList.appendChild(hint);
            if (extraResources.length === 0) return;
        }

        if (teamResources.length === 0 && extraResources.length === 0) {
            this._assigneeList.appendChild(
                createElement('p', { className: 'assignee-empty' }, t('task.assignee.noResults'))
            );
            return;
        }

        const renderRow = (r, outOfTeam = false) => {
            const label = createElement('label', { className: 'assignee-item' + (outOfTeam ? ' assignee-item--out' : '') });
            const cb = createElement('input', { type: 'checkbox', value: r.id });
            if (this._selectedAssigneeIds.has(r.id)) cb.checked = true;
            cb.addEventListener('change', () => {
                if (cb.checked) this._selectedAssigneeIds.add(r.id);
                else this._selectedAssigneeIds.delete(r.id);
            });
            label.appendChild(cb);
            const avatar = createElement('span', {
                className: 'assignee-avatar-sm',
                style: { background: `linear-gradient(135deg, ${r.color}, ${r.color}dd)` },
            }, r.avatar);
            label.appendChild(avatar);
            label.appendChild(document.createTextNode(`${r.name}${r.role ? ' (' + r.role + ')' : ''}`));
            if (outOfTeam) {
                label.appendChild(createElement('span', { className: 'assignee-not-in-team' },
                    t('task.assignee.notInTeam')));
            }
            this._assigneeList.appendChild(label);
        };

        teamResources.forEach(r => renderRow(r, false));
        extraResources.forEach(r => renderRow(r, true));
    }

    _filterAssignees() {
        this._renderAssigneeList(this._assigneeSearch.value);
    }

    _getSelectedAssignees() {
        return this._selectedAssigneeIds ? Array.from(this._selectedAssigneeIds) : [];
    }

    /* ---- Recherche dans les listes de liens ----
     *
     * Les listes « Précédée par » et « Succédée par » proposent TOUTES les
     * autres taches du projet : sur un planning de mille lignes, trouver la
     * bonne case par defilement n'est pas praticable. Un champ de recherche
     * au-dessus de chacune les filtre.
     *
     * LE FILTRE NE FAIT QUE MASQUER. Chaque ligne reste dans la liste, sa
     * case garde son etat, et _getSelectedPredecessors() comme
     * _getSelectedSuccessors() parcourent TOUTES les lignes, masquees
     * comprises (querySelectorAll ne regarde pas l'affichage). Rechercher
     * ne change donc rien a ce qui est enregistre.
     *
     * UNE LIGNE COCHEE N'EST JAMAIS MASQUEE : un lien existant ne doit pas
     * sortir de la vue parce qu'il ne correspond pas a ce qu'on cherche.
     * Les liens existants sont en outre places en tete de liste a la
     * construction, ou ils se voient sans defiler.
     *
     * La comparaison ignore casse et accents (normaliserRecherche), et
     * chaque mot tape doit figurer dans le nom, dans n'importe quel ordre :
     * « dalle r+1 coulage » trouve « Coulage dalle R+1 ». */

    _createDepSearch(group, list, label) {
        const input = createElement('input', {
            type: 'search',
            className: 'input dep-search',
            placeholder: t('task.depSearch.placeholder'),
            'aria-label': label,
            'aria-controls': list.id,
            autocomplete: 'off',
            spellcheck: 'false',
        });
        const status = createElement('div', { className: 'dep-search-status', role: 'status' });
        const search = { input, status, rows: [] };
        input.addEventListener('input', () => this._filterDepList(search));
        /* Echap VIDE la recherche et NE FERME PAS la fiche. La fiche se
           ferme sur Echap (_bindEvents, ecouteur sur document) sans rien
           enregistrer ni demander : un planificateur qui efface sa
           recherche par le geste habituel d'un champ de recherche perdrait
           toute sa saisie. stopPropagation() suffit : l'ecouteur de la
           fiche est sur document, en phase de bouillonnement, et ceux
           d'app.js, poses plus tot sur window en capture, s'effacent des
           qu'une fenetre aria-modal est ouverte. preventDefault() retire
           l'effacement natif du champ type=search, remplace par le notre,
           qui refiltre. */
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            if (input.value) {
                input.value = '';
                this._filterDepList(search);
            }
        });
        group.appendChild(input);
        group.appendChild(status);
        return search;
    }

    /** Vide la recherche avant une reconstruction de la liste. Le champ est
     *  masque quand la liste n'a aucune ligne a filtrer. */
    _resetDepSearch(search, hasRows) {
        search.input.value = '';
        search.status.textContent = '';
        search.rows = [];
        search.input.style.display = hasRows ? '' : 'none';
    }

    /** Ligne de liste a filtrer : sa case, et son nom deja normalise. */
    _registerDepRow(search, row, cb, name) {
        search.rows.push({ row, cb, key: normaliserRecherche(name) });
    }

    _filterDepList(search) {
        const words = normaliserRecherche(search.input.value).split(/\s+/).filter(Boolean);
        let matches = 0;
        search.rows.forEach(({ row, cb, key }) => {
            const match = words.every(w => key.includes(w));
            if (match) matches++;
            /* 'flex' et non '' : la ligne porte son affichage en style
               en ligne, l'effacer la ferait retomber en bloc. */
            row.style.display = (match || cb.checked) ? 'flex' : 'none';
        });
        if (words.length === 0) {
            search.status.textContent = '';
        } else if (matches === 0) {
            search.status.textContent = t('task.depSearch.none', { q: search.input.value.trim() });
        } else {
            search.status.textContent = t('task.depSearch.count', { n: matches, total: search.rows.length });
        }
    }

    _populatePredecessors(taskId, currentDeps) {
        /* Toute reconstruction efface un message precedent : il ne doit
           pas survivre a une reouverture du modal. */
        this._clearDependencyError();
        this._predList.innerHTML = '';
        const deps = currentDeps || [];
        const tasks = store.getTasks().filter(t => !t.isPhase && t.id !== taskId);
        this._resetDepSearch(this._predSearch, tasks.length > 0);
        if (tasks.length === 0) {
            this._predList.appendChild(createElement('div', {
                style: { fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)', padding: 'var(--space-2)' },
            }, t('task.noTasks')));
            return;
        }
        const LINK_TYPES = [['FS', 'Fin→Début'], ['SS', 'Début→Début'], ['FF', 'Fin→Fin'], ['SF', 'Début→Fin']];
        /* Liens existants en tete (voir « Recherche dans les listes de
           liens » ci-dessus), chaque groupe dans l'ordre du planning. */
        const linked = (t) => deps.some(d => d.taskId === t.id);
        [...tasks.filter(linked), ...tasks.filter(t => !linked(t))].forEach(t => {
            const existing = deps.find(d => d.taskId === t.id);
            const row = createElement('div', {
                style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-1) var(--space-2)' },
            });
            const cb = createElement('input', { type: 'checkbox', value: t.id });
            if (existing) cb.checked = true;
            row.appendChild(cb);
            const colorDot = createElement('span', {
                style: { width: '8px', height: '8px', borderRadius: '50%', background: t.color, display: 'inline-block', flexShrink: '0' },
            });
            row.appendChild(colorDot);
            row.appendChild(createElement('span', { style: { flex: '1', fontSize: 'var(--font-size-sm)', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.name));
            const sel = createElement('select', {
                className: 'select',
                style: { width: '120px', padding: '2px 24px 2px 6px', fontSize: 'var(--font-size-xs)', flexShrink: '0' },
                dataset: { taskId: t.id },
            });
            LINK_TYPES.forEach(([val, lbl]) => {
                const opt = createElement('option', { value: val }, lbl);
                if (existing && existing.type === val) opt.selected = true;
                sel.appendChild(opt);
            });
            /* Champ de decalage (lag) en jours.
             *
             * Sans lui, l'utilisateur n'a AUCUN moyen d'exprimer un delai
             * volontaire : le moteur recolle desormais strictement le
             * successeur a son predecesseur. C'est le besoin central du
             * planning de permis de construire (delai d'instruction) et de
             * chantier (sechage, livraison). Negatif = chevauchement. */
            const lagWrap = createElement('span', {
                style: { display: 'flex', alignItems: 'center', gap: '2px', flexShrink: '0' },
                title: 'Décalage en jours. Négatif = chevauchement.',
            });
            const lagInput = createElement('input', {
                type: 'number',
                className: 'input',
                value: String(Number(existing && existing.lag) || 0),
                step: '1',
                style: { width: '52px', padding: '2px 4px', fontSize: 'var(--font-size-xs)', textAlign: 'right' },
            });
            lagWrap.appendChild(lagInput);
            lagWrap.appendChild(createElement('span', {
                style: { fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)' },
            }, 'j'));

            const majVisibilite = () => {
                sel.style.display     = cb.checked ? '' : 'none';
                lagWrap.style.display = cb.checked ? 'flex' : 'none';
            };
            majVisibilite();
            cb.addEventListener('change', majVisibilite);

            row.appendChild(sel);
            row.appendChild(lagWrap);
            this._predList.appendChild(row);
            this._registerDepRow(this._predSearch, row, cb, t.name);
        });
    }

    /** Affiche une erreur de dependance sous la liste des predecesseurs.
     *
     * Le message NE disparait PAS tout seul. Une premiere version le
     * retirait apres 6 secondes, comme le surlignage du champ « nom » :
     * mauvaise idee. Une dependance circulaire demande de comprendre puis
     * corriger un enchainement ; si l'utilisateur regarde ailleurs il
     * manque l'information, et un minuteur en attente peut retirer le
     * surlignage d'une tentative suivante. */
    _showDependencyError(message) {
        this._clearDependencyError();

        const alerte = createElement('div', {
            className: 'dep-error',
            style: 'color:#dc2626;font-size:.8rem;margin-top:.4rem;line-height:1.4;'
                 + 'padding:.5rem .6rem;background:rgba(220,38,38,.08);'
                 + 'border-radius:6px;border:1px solid rgba(220,38,38,.25)',
        }, message);

        this._predList.parentNode.appendChild(alerte);
        this._predList.classList.add('input-error');
        alerte.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        console.warn('[task-modal] ' + message);
    }

    _clearDependencyError() {
        const parent = this._predList && this._predList.parentNode;
        if (!parent) return;
        parent.querySelectorAll('.dep-error').forEach(el => el.remove());
        this._predList.classList.remove('input-error');
    }

    /** Modifications de dependances des SUCCESSEURS, sans les appliquer.
     *  Sert a valider le lot complet avant ecriture, et a l'ecrire
     *  ensuite : un seul calcul, donc aucune divergence possible. */
    _computeSuccessorChanges() {
        const selectedSuccessors = this._getSelectedSuccessors();
        const allTasks = store.getTasks()
            .filter(t => !t.isPhase && t.id !== this._editingTaskId);
        const changes = [];

        allTasks.forEach(t => {
            const succEntry   = selectedSuccessors.find(x => x.taskId === t.id);
            const currentLink = (t.dependencies || []).find(d => d.taskId === this._editingTaskId);

            if (!succEntry && !currentLink) return;
            if (succEntry && currentLink && succEntry.type === currentLink.type) return;

            const deps = (t.dependencies || []).filter(d => d.taskId !== this._editingTaskId);
            if (succEntry) {
                /* Conserver le decalage deja saisi sur ce lien : il se
                   modifie depuis la ligne « predecesseurs » de la tache
                   successeur, pas ici. Le perdre a chaque enregistrement
                   serait une regression silencieuse. */
                deps.push({
                    taskId: this._editingTaskId,
                    type:   succEntry.type,
                    lag:    Number(currentLink && currentLink.lag) || 0,
                });
            }
            changes.push({ taskId: t.id, dependencies: deps });
        });

        return changes;
    }

    _getSelectedPredecessors() {
        const result = [];
        this._predList.querySelectorAll('div').forEach(row => {
            const cb  = row.querySelector('input[type="checkbox"]');
            const sel = row.querySelector('select');
            if (cb && cb.checked && sel) {
                const li  = row.querySelector('input[type="number"]');
                const lag = li ? parseInt(li.value, 10) : 0;
                result.push({
                    taskId: cb.value,
                    type:   sel.value,
                    lag:    Number.isFinite(lag) ? lag : 0,
                });
            }
        });
        return result;
    }

    _populateSuccessors(taskId) {
        this._succList.innerHTML = '';
        if (!taskId) {
            this._resetDepSearch(this._succSearch, false);
            this._succList.appendChild(createElement('div', {
                style: { fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)', padding: 'var(--space-2)' },
            }, t('task.saveFirstForSuccessors')));
            return;
        }
        const successors = store.getSuccessors(taskId);
        const allTasks = store.getTasks().filter(t => !t.isPhase && t.id !== taskId);
        this._resetDepSearch(this._succSearch, allTasks.length > 0);
        const LINK_TYPES = [['FS', 'Fin→Début'], ['SS', 'Début→Début'], ['FF', 'Fin→Fin'], ['SF', 'Début→Fin']];

        /* Successeurs existants en tete, comme pour les predecesseurs. */
        const linked = (t) => (t.dependencies || []).some(d => d.taskId === taskId);
        [...allTasks.filter(linked), ...allTasks.filter(t => !linked(t))].forEach(t => {
            const link = (t.dependencies || []).find(d => d.taskId === taskId);
            const row = createElement('div', {
                style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-1) var(--space-2)' },
            });
            const cb = createElement('input', { type: 'checkbox', value: t.id });
            if (link) cb.checked = true;
            row.appendChild(cb);
            const colorDot = createElement('span', {
                style: { width: '8px', height: '8px', borderRadius: '50%', background: t.color, display: 'inline-block', flexShrink: '0' },
            });
            row.appendChild(colorDot);
            row.appendChild(createElement('span', { style: { flex: '1', fontSize: 'var(--font-size-sm)', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.name));
            const sel = createElement('select', {
                className: 'select',
                style: { width: '120px', padding: '2px 24px 2px 6px', fontSize: 'var(--font-size-xs)', flexShrink: '0' },
                dataset: { taskId: t.id },
            });
            LINK_TYPES.forEach(([val, lbl]) => {
                const opt = createElement('option', { value: val }, lbl);
                if (link && link.type === val) opt.selected = true;
                sel.appendChild(opt);
            });
            sel.style.display = link ? '' : 'none';
            cb.addEventListener('change', () => { sel.style.display = cb.checked ? '' : 'none'; });
            row.appendChild(sel);
            this._succList.appendChild(row);
            this._registerDepRow(this._succSearch, row, cb, t.name);
        });
    }

    _getSelectedSuccessors() {
        const result = [];
        this._succList.querySelectorAll('div').forEach(row => {
            const cb = row.querySelector('input[type="checkbox"]');
            const sel = row.querySelector('select');
            if (cb && cb.checked && sel) {
                result.push({ taskId: cb.value, type: sel.value });
            }
        });
        return result;
    }

    /* ---- Contrainte de date ----
     *
     * Une ligne sous les dates : « Contrainte » (Des que possible, puis les
     * six types de CONTRAINTES, dans leur ordre, sous les libelles de
     * MS Project) et « Date de contrainte », desactivee pour « Des que
     * possible ». En dessous, un APERCU de ce que fera l'enregistrement :
     * la date retenue quand la date saisie n'est pas ouvree, le placement,
     * et chaque lien entrant que la contrainte ne laisserait pas tenir.
     *
     * L'APERCU N'A PAS SON PROPRE CALCUL. Le placement vient de
     * store.placementPrevu(), c'est-a-dire du recalage d'updateTask() puis
     * de _computeConstrainedDates(), le calcul meme qu'applique ensuite
     * applyPredecessorConstraints() ; la date retenue, de
     * dateEffectiveContrainte() ; les liens qu'il ne tient pas, de liensNonTenus().
     * Une seconde implementation de la regle finirait par diverger de la
     * premiere, et l'apercu mentirait.
     *
     * Masquee pour une PHASE, dont les dates sont celles de ses enfants
     * (contrainteDe() ne lui en reconnait aucune) ; presente pour une
     * tache, un jalon et un permis. */

    _buildContrainteDOM(conteneur, body) {
        this._contrainteBloc = createElement('div', { className: 'form-group contrainte-bloc' });
        const ligne = createElement('div', { className: 'form-row' });

        const typeGroup = createElement('div', { className: 'form-group' });
        typeGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskConstraint' }, t('task.constraint.label')));
        this._contrainteType = createElement('select', { className: 'select', id: 'taskConstraint' });
        this._contrainteType.appendChild(createElement('option', { value: '' }, t('task.constraint.asap')));
        CONTRAINTES.forEach(code => {
            this._contrainteType.appendChild(createElement('option', { value: code }, t(`task.constraint.${code}`)));
        });
        typeGroup.appendChild(this._contrainteType);
        ligne.appendChild(typeGroup);

        const dateGroup = createElement('div', { className: 'form-group' });
        dateGroup.appendChild(createElement('label', { className: 'form-label', for: 'taskConstraintDate' }, t('task.constraint.date')));
        this._contrainteDate = createElement('input', {
            className: 'input',
            type: 'date',
            id: 'taskConstraintDate',
            'aria-describedby': 'taskConstraintError taskConstraintInfo',
        });
        dateGroup.appendChild(this._contrainteDate);
        ligne.appendChild(dateGroup);
        this._contrainteBloc.appendChild(ligne);

        /* Le message d'erreur est une alerte (role="alert") : il est lu des
           qu'il apparait, la ou le seul liseré rouge ne dirait rien a un
           lecteur d'ecran. L'apercu, lui, est poli : il change a chaque
           frappe. Les deux sont relies a la date par aria-describedby. */
        this._contrainteErreur = createElement('div', {
            className: 'contrainte-erreur', id: 'taskConstraintError', role: 'alert',
        });
        this._contrainteInfo = createElement('div', {
            className: 'contrainte-apercu', id: 'taskConstraintInfo', 'aria-live': 'polite',
        });
        this._contrainteBloc.appendChild(this._contrainteErreur);
        this._contrainteBloc.appendChild(this._contrainteInfo);
        conteneur.appendChild(this._contrainteBloc);

        this._contrainteType.addEventListener('change', () => {
            const type = this._contrainteType.value;
            if (!type) {
                this._contrainteDate.value = '';
            } else if (!this._contrainteDate.value) {
                /* Comme MS Project : un type choisi sans date prend la date
                   actuelle de son bout — le debut pour SNET, SNLT et MSO, la
                   fin pour FNET, FNLT et MFO. */
                const fin = (type === 'FNET' || type === 'FNLT' || type === 'MFO')
                    && !this._milestoneCheck.input.checked;
                this._contrainteDate.value = (fin ? this._taskEnd.value : this._taskStart.value) || '';
            }
            this._effacerErreurContrainte();
        });
        this._contrainteDate.addEventListener('input', () => this._effacerErreurContrainte());

        /* L'apercu suit TOUT le formulaire : dates, duree, type de tache,
           liens et decalages changent le placement. Un seul ecouteur, sur
           le corps, en bouillonnement : il passe apres ceux des champs, qui
           recalculent la fin ou la duree, et lit donc les valeurs a jour. */
        for (const evt of ['input', 'change', 'click']) {
            body.addEventListener(evt, () => this._majApercuContrainte());
        }
    }

    /** Ce que dit la ligne de contrainte, lu comme contrainteDe() le lira
     *  a l'enregistrement : { type, date } avec type null pour « Des que
     *  possible », et `lisible` faux pour un type choisi sans date valide. */
    _contrainteSaisie() {
        const type = this._contrainteType.value || null;
        if (!type) return { type: null, date: null, lisible: true };
        const date = this._contrainteDate.value || '';
        const lue  = contrainteDe({ constraintType: type, constraintDate: date });
        return { type, date: lue ? lue.date : null, lisible: !!lue };
    }

    _remplirContrainte(task) {
        /* Relue par contrainteDe(), comme partout : une valeur illisible
           (gardee en memoire par un import non recharge) s'affiche « Des
           que possible », ce que le moteur en fait deja. */
        const c = contrainteDe(task);
        this._contrainteType.value = c ? c.type : '';
        this._contrainteDate.value = c ? c.date : '';
        this._effacerErreurContrainte();
    }

    _effacerErreurContrainte() {
        this._contrainteDate.classList.remove('input-error');
        this._contrainteDate.removeAttribute('aria-invalid');
        this._contrainteErreur.textContent = '';
    }

    _afficherErreurContrainte(type) {
        this._contrainteDate.classList.add('input-error');
        this._contrainteDate.setAttribute('aria-invalid', 'true');
        this._contrainteErreur.textContent = t('task.constraint.dateRequise', { type: t(`task.constraint.${type}`) });
        this._contrainteDate.focus();
    }

    /** Les dates tapees emmenent la contrainte de leur bout (plan v4,
     *  § 3.8), par la regle meme du glisser (contrainteApresDeplacement) :
     *  un debut tape deplace la tache, et chaque bout contraint prend la
     *  valeur de son champ ; une fin tapee en dernier n'emmene qu'une
     *  contrainte de fin ; une duree tapee seule n'emmene rien. Si le type
     *  ou la date de contrainte ont ete modifies dans la fiche, la saisie
     *  fait foi. Rend la saisie, sa date eventuellement remplacee. Sert a
     *  l'apercu ET a l'enregistrement : les deux disent la meme chose. */
    _contrainteAvecDatesTapees(saisie) {
        if (this._mode !== 'edit' || !saisie.type || !saisie.lisible) return saisie;
        const base = store.getTask(this._editingTaskId);
        const origine = contrainteDe(base);
        if (!origine || origine.type !== saisie.type || origine.date !== saisie.date) return saisie;

        const jalon = this._milestoneCheck.input.checked;
        const debut = this._taskStart.value;
        const fin = jalon ? debut : this._taskEnd.value;
        if (!debut || !fin) return saisie;
        const mode = debut !== base.startDate ? 'move'
            : (fin !== base.endDate && this._dernierChampFin === 'fin') ? 'resize-right' : null;
        if (!mode) return saisie;

        const cal = store.getCalendar();
        const suivie = contrainteApresDeplacement({
            avant: { ...base, isMilestone: jalon }, mode,
            debutAffiche: parseISO(debut), finAffichee: parseISO(fin),
            duree: workingDaysBetween(debut, fin, cal), cal,
            placer: (t, getTask) => store.computeConstrainedDatesIn(t, getTask),
            getTask: (id) => store.getTask(id),
        });
        return (suivie && suivie.constraintDate) ? { ...saisie, date: suivie.constraintDate } : saisie;
    }

    /** La tache telle que la fiche l'enregistrerait, pour l'apercu. */
    _tacheDuFormulaire(saisie) {
        const jalon = this._milestoneCheck.input.checked;
        const debut = this._taskStart.value;
        const base  = (this._mode === 'edit' && this._editingTaskId) ? store.getTask(this._editingTaskId) : null;
        return {
            ...(base || {}),
            startDate: debut,
            endDate: jalon ? debut : this._taskEnd.value,
            isMilestone: jalon,
            isPhase: false,
            dependencies: this._getSelectedPredecessors(),
            constraintType: saisie.type,
            constraintDate: saisie.date,
        };
    }

    _majApercuContrainte() {
        if (!this._contrainteInfo) return;
        const saisie = this._contrainteAvecDatesTapees(this._contrainteSaisie());
        this._contrainteDate.disabled = !saisie.type;
        this._contrainteInfo.textContent = '';
        /* Rien a annoncer pour « Des que possible », ni pour une phase, ni
           tant que la date manque : la validation le dira a
           l'enregistrement. */
        if (this._phaseCheck.input.checked || !saisie.type || !saisie.lisible) return;

        const cal    = store.getCalendar();
        const tache  = this._tacheDuFormulaire(saisie);
        const place  = store.placementPrevu(tache);
        const lignes = [];

        if (!isWorkingDay(saisie.date, cal)) {
            const retenue = formatDateISO(dateEffectiveContrainte(saisie.type, saisie.date, cal));
            lignes.push(['', t(`task.constraint.nonOuvre.${saisie.type}`, {
                saisie: formatDateJour(saisie.date), retenue: formatDateJour(retenue),
            })]);
        }
        if (place) {
            lignes.push(['', place.startDate === place.endDate
                ? t('task.constraint.placementUnJour', { date: formatDateJour(place.startDate) })
                : t('task.constraint.placement', {
                    debut: formatDateJour(place.startDate), fin: formatDateJour(place.endDate),
                })]);

            /* Chaque lien entrant que le placement ne tient pas : la
               contrainte l'emporte (decision de l'utilisateur, comme
               MS Project), et le lien sera rompu. La regle est celle du
               detecteur de conflits (liensNonTenus, utils.js). */
            for (const { pred, exige, tient, ecart } of liensNonTenus(tache, place, (id) => store.getTask(id), cal)) {
                lignes.push(['contrainte-apercu-rompu', t('task.constraint.lienRompu', {
                    pred: pred.name,
                    exige: formatDateJour(exige),
                    tient: formatDateJour(tient),
                    ecart: t(ecart === 1 ? 'task.constraint.unJourOuvre' : 'task.constraint.joursOuvres', { n: ecart }),
                })]);
            }
        }
        /* textContent par construction (createElement) : le nom du
           predecesseur vient peut-etre d'un autre compte. */
        lignes.forEach(([classe, texte]) => {
            this._contrainteInfo.appendChild(createElement('p', { className: classe }, texte));
        });
    }

    /* ---- Duration <-> Dates sync ---- */

    _updateEndFromDuration() {
        const start = this._taskStart.value;
        const dur   = parseInt(this._durationInput.value, 10);
        if (!start || !(dur > 0)) return;

        /* La duree se compte en jours OUVRES.
         *
         * L'ancienne version faisait addDays(start, dur - 1), soit des
         * jours CALENDAIRES : saisir 5 depuis un mercredi donnait une
         * fin le dimanche. Le moteur, lui, planifie en jours ouvres —
         * les deux se contredisaient.
         *
         * Second correctif : new Date('2026-05-04') est interprete en
         * UTC alors que formatDateISO lit les composantes LOCALES. Pour
         * un utilisateur a l'ouest de Greenwich, la date reculait d'un
         * jour. parseISO() construit en local. */
        const cal = store.getCalendar();
        this._taskEnd.value = formatDateISO(addWorkingDays(parseISO(start), dur - 1, cal));
    }

    _updateDurationFromDates() {
        const start = this._taskStart.value;
        const end   = this._taskEnd.value;
        if (!start || !end) return;

        /* Duree affichee en jours OUVRES, coherente avec le moteur et avec
           le calcul de couts — les deux passent par workingDaysBetween().
           L'invariant etait FAUX jusqu'ici : le calcul de couts appelait
           countWorkingDays(), qui ignorait les feries et les jours ouvres
           configures, si bien que la duree affichee ici et le nombre de
           jours factures divergeaient des qu'un ferie tombait dans la
           periode. */
        const cal = store.getCalendar();
        this._durationInput.value = Math.max(1, workingDaysBetween(start, end, cal));
    }

    /* ---- Permit Deadlines ---- */

    _updatePermitDeadlines() {
        if (!this._permitDeadlinesPanel) return;
        this._permitDeadlinesPanel.innerHTML = '';

        const permitData = {
            permitType: this._permitTypeSelect.value,
            abfSector: this._abfCheck.checked,
            depositDate: this._permitDeposit.value || null,
            completenessDate: this._permitCompleteness.value || null,
            additionalDocsRequestDate: this._permitAddDocsReq.value || null,
            additionalDocsResponseDate: this._permitAddDocsResp.value || null,
            decisionDate: this._permitDecision.value || null,
            displayStartDate: this._permitDisplay.value || null,
            permitStatus: this._permitStatusSelect.value,
        };

        const deadlines = calculatePermitDeadlines(permitData);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const items = [];
        const typeInfo = PERMIT_TYPES[permitData.permitType];
        if (typeInfo) {
            const months = deadlines.instructionMonths || typeInfo.instructionMonths;
            const instrLabel = permitData.abfSector
                ? t('permit.deadline.instructionMonthsABF', { months })
                : t('permit.deadline.instructionMonths', { months });
            items.push({ label: t('permit.deadline.instruction'), value: instrLabel });
        }

        if (deadlines.completenessDeadline) {
            items.push({ label: t('permit.deadline.completenessLimit'), value: formatDateDisplay(deadlines.completenessDeadline) });
        }

        if (deadlines.suspended) {
            items.push({ label: t('permit.deadline.provisional'), value: t('permit.deadline.suspended'), cls: 'warning' });
        } else if (deadlines.decisionDeadline) {
            /* parseISO : deadlines.decisionDeadline est une date calendaire pure,
               pas un horodatage. Sous un fuseau negatif, new Date() aurait
               sous-estime le nombre de jours restants d'une unite — pour un
               delai reglementaire de permis de construire, ce n'est pas un
               detail cosmetique. */
            const dl = parseISO(deadlines.decisionDeadline);
            const daysLeft = Math.ceil((dl - today) / (1000 * 60 * 60 * 24));
            let cls = '';
            if (daysLeft <= 7 && daysLeft >= 0) cls = 'urgent';
            else if (daysLeft <= 15 && daysLeft >= 0) cls = 'warning';
            const suffix = daysLeft >= 0
                ? ' ' + t('permit.deadline.daysLeft', { days: daysLeft })
                : ' ' + t('permit.deadline.daysExceeded', { days: Math.abs(daysLeft) });
            items.push({ label: t('permit.deadline.provisional'), value: formatDateDisplay(deadlines.decisionDeadline) + suffix, cls });
        }

        if (deadlines.tacitApprovalDate && !deadlines.suspended) {
            items.push({ label: t('permit.deadline.tacitApproval'), value: formatDateDisplay(deadlines.tacitApprovalDate) });
        }

        if (deadlines.appealEndDate) {
            const appeal = parseISO(deadlines.appealEndDate);  // meme raison que ci-dessus
            const daysLeft = Math.ceil((appeal - today) / (1000 * 60 * 60 * 24));
            let cls = daysLeft < 0 ? '' : (daysLeft <= 7 ? 'urgent' : '');
            const label = daysLeft < 0 ? t('permit.deadline.appealPurged') : t('permit.deadline.appealEnd', { days: daysLeft });
            items.push({ label, value: formatDateDisplay(deadlines.appealEndDate), cls });
        }

        if (deadlines.expiryDate) {
            items.push({ label: t('permit.deadline.expiry'), value: formatDateDisplay(deadlines.expiryDate) });
        }

        if (items.length === 0) {
            this._permitDeadlinesPanel.appendChild(
                createElement('div', { style: { gridColumn: '1 / -1', fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)' } },
                    t('permit.deadlines.noDate'))
            );
            return;
        }

        items.forEach(item => {
            const el = createElement('div', { className: 'permit-deadline-item' });
            el.appendChild(createElement('div', { className: 'permit-deadline-label' }, item.label));
            el.appendChild(createElement('div', { className: 'permit-deadline-value' + (item.cls ? ` ${item.cls}` : '') }, item.value));
            this._permitDeadlinesPanel.appendChild(el);
        });
    }

    _fillPermitFields(task) {
        if (!task.isPermit) return;
        this._permitTypeSelect.value = task.permitType || 'PC';
        this._permitDossier.value = task.permitDossier || '';
        this._permitCommune.value = task.permitCommune || '';
        this._permitService.value = task.permitService || '';
        this._permitStatusSelect.value = task.permitStatus || 'draft';
        this._abfCheck.checked = !!task.abfSector;
        this._permitDeposit.value = task.depositDate || '';
        this._permitCompleteness.value = task.completenessDate || '';
        this._permitAddDocsReq.value = task.additionalDocsRequestDate || '';
        this._permitAddDocsResp.value = task.additionalDocsResponseDate || '';
        this._permitDecision.value = task.decisionDate || '';
        this._permitDisplay.value = task.displayStartDate || '';
        this._updatePermitDeadlines();
    }

    _resetPermitFields() {
        this._permitTypeSelect.value = 'PC';
        this._permitDossier.value = '';
        this._permitCommune.value = '';
        this._permitService.value = '';
        this._permitStatusSelect.value = 'draft';
        this._abfCheck.checked = false;
        this._permitDeposit.value = '';
        this._permitCompleteness.value = '';
        this._permitAddDocsReq.value = '';
        this._permitAddDocsResp.value = '';
        this._permitDecision.value = '';
        this._permitDisplay.value = '';
        if (this._permitDeadlinesPanel) this._permitDeadlinesPanel.innerHTML = '';
    }

    _getPermitData() {
        return {
            isPermit: true,
            permitType: this._permitTypeSelect.value,
            permitDossier: this._permitDossier.value.trim(),
            permitCommune: this._permitCommune.value.trim(),
            permitService: this._permitService.value.trim(),
            permitStatus: this._permitStatusSelect.value,
            abfSector: this._abfCheck.checked,
            depositDate: this._permitDeposit.value || null,
            completenessDate: this._permitCompleteness.value || null,
            additionalDocsRequestDate: this._permitAddDocsReq.value || null,
            additionalDocsResponseDate: this._permitAddDocsResp.value || null,
            decisionDate: this._permitDecision.value || null,
            displayStartDate: this._permitDisplay.value || null,
        };
    }

    /* ---- Populate Parents ---- */

    _populateParents(selectedParentId) {
        this._parentSelect.innerHTML = '';
        this._parentSelect.appendChild(createElement('option', { value: '' }, t('task.parent.none')));
        const taches = store.getTasks();
        /* Ni la tache elle-meme, ni AUCUNE de ses descendantes : une phase
           rattachee sous sa propre sous-phase fermerait une boucle, et la
           boucle entiere disparaitrait du Gantt. La regle est celle que le
           store applique a l'ecriture (findParentLoop), pour que la liste
           et le refus ne puissent pas diverger. L'index porte TOUTES les
           taches, pas les seules phases : une phase changee en tache garde
           ses enfants, et la descendance passe par elle. Il est construit
           une seule fois. */
        const parents = buildParentIndex(taches);
        taches.filter(tache => tache.isPhase).forEach(phase => {
            if (this._editingTaskId && findParentLoop(parents, this._editingTaskId, phase.id)) return;
            const opt = createElement('option', { value: phase.id }, phase.name);
            if (phase.id === selectedParentId) opt.selected = true;
            this._parentSelect.appendChild(opt);
        });
    }

    /* ---- Save ---- */

    _handleSave() {
        const name = this._taskName.value.trim();
        if (!name) {
            this._taskName.classList.add('input-error');
            this._taskName.focus();
            setTimeout(() => this._taskName.classList.remove('input-error'), 1500);
            return;
        }

        /* Contrainte choisie sans date lisible : refusee AVANT toute
           ecriture, sur le modele du nom vide. La fiche reste ouverte, la
           date est marquee en erreur et le message, une alerte, dit quoi
           faire. Sans ce refus, contrainteDe() lirait « Des que possible »
           et la saisie disparaitrait sans un mot. Une date non ouvree est
           ACCEPTEE : l'apercu dit la date retenue. Une phase n'a pas de
           contrainte. */
        const estPhase = this._phaseCheck.input.checked;
        const contrainte = estPhase ? { type: null, date: null, lisible: true }
            : this._contrainteAvecDatesTapees(this._contrainteSaisie());
        if (!contrainte.lisible) {
            this._afficherOnglet('avance');
            this._afficherErreurContrainte(contrainte.type);
            return;   // le modal reste ouvert, rien n'est ecrit
        }

        /* Une Fin reelle qui precede le Debut reel est refusee AVANT toute
           ecriture : la normalisation l'ecarterait sans un mot. */
        const debutReelTape = estPhase ? '' : this._taskActualStart.value;
        const finReelleTapee = estPhase ? '' : this._taskActualFinish.value;
        if (debutReelTape && finReelleTapee && finReelleTapee < debutReelTape) {
            this._taskActualFinish.classList.add('input-error');
            this._taskActualFinish.setAttribute('aria-invalid', 'true');
            this._actualErreur.textContent = t('task.actualFinish.beforeStart');
            this._afficherOnglet('avancement');
            this._taskActualFinish.focus();
            return;   // le modal reste ouvert, rien n'est ecrit
        }
        this._taskActualFinish.removeAttribute('aria-invalid');
        this._actualErreur.textContent = '';

        /* Refus des dependances circulaires, AVANT toute ecriture.
         *
         * On valide le LOT COMPLET : predecesseurs de la tache editee ET
         * liens inverses ecrits sur chaque successeur. Valider seulement
         * les predecesseurs laissait passer les cycles crees via la liste
         * des successeurs — le store les refusait ensuite, mais le modal
         * se fermait quand meme : echec silencieux.
         *
         * En mode creation, aucun cycle possible : une tache neuve n'a
         * pas encore de successeur. */
        if (this._mode !== 'create' && this._editingTaskId) {
            const lot = [
                { taskId: this._editingTaskId, dependencies: this._getSelectedPredecessors() },
                ...this._computeSuccessorChanges(),
            ];
            const check = store.validateDependencyChanges(lot);
            if (!check.valid) {
                this._afficherOnglet('liens');
                this._showDependencyError(check.message);
                return;   // le modal reste ouvert, rien n'est ecrit
            }
        }

        const activeColor = $('.color-swatch.active', this._colorPicker);
        const selectedAssignees = this._getSelectedAssignees();
        const isPermit = this._typeButtons.permit && this._typeButtons.permit.classList.contains('active');
        const data = {
            name,
            description: this._descInput.value.trim(),
            startDate: this._taskStart.value,
            endDate: this._milestoneCheck.input.checked ? this._taskStart.value : this._taskEnd.value,
            priority: this._prioritySelect.value,
            status: this._statusSelect.value,
            progress: parseInt(this._progressInput.value, 10),
            color: activeColor ? activeColor.dataset.color : '#6366F1',
            assignee: selectedAssignees[0] || null,
            assignees: selectedAssignees,
            fixedCosts: this._getFixedCosts(),
            dependencies: this._getSelectedPredecessors(),
            isMilestone: this._milestoneCheck.input.checked,
            isPhase: this._phaseCheck.input.checked,
            isPermit: isPermit,
            /* La contrainte part dans le MEME updateTask (ou addTask) que
               le reste : un seul instantane, que Ctrl+Z annule d'un coup.
               applyPredecessorConstraints(), appele ensuite, la lit pour
               placer la tache, sans instantane. */
            constraintType: contrainte.type,
            constraintDate: contrainte.date,
            /* Range comme en base (O0) ; un champ vide retire le
               responsable (null). */
            responsable: responsableDe({ responsable: this._responsableInput.value }),
        };

        /* Dates reelles, normalisees par la regle unique (datesReellesDe).
           LE PREVU SUIT LE REEL : le debut prevu devient le Debut reel, a
           duree ouvree conservee, et la fin prevue la Fin reelle. Les
           dates prevues d'avant restent dans la reference (baseline). */
        if (!data.isPhase) {
            const reel = datesReellesDe({ startDate: data.startDate, actualStart: debutReelTape, actualFinish: finReelleTapee });
            data.actualStart = reel.debut;
            data.actualFinish = reel.fin;
            if (reel.debut && reel.debut !== data.startDate) {
                const cal = store.getCalendar();
                const duree = Math.max(1, workingDaysBetween(data.startDate, data.endDate, cal) || 1);
                data.startDate = reel.debut;
                data.endDate = data.isMilestone ? reel.debut : formatDateISO(addWorkingDays(parseISO(reel.debut), duree - 1, cal));
            }
            if (reel.fin && !data.isMilestone) data.endDate = reel.fin;
            if (reel.fin) { data.progress = 100; data.status = 'done'; }
        }

        // Add permit-specific data
        if (isPermit) {
            Object.assign(data, this._getPermitData());
            // Set color based on permit status
            const statusInfo = PERMIT_STATUSES[data.permitStatus];
            if (statusInfo) data.color = statusInfo.color;
        } else {
            data.isPermit = false;
        }

        // Parent from the dropdown
        const selectedParent = this._parentSelect.value || null;

        if (this._avantEcriture) this._avantEcriture();

        if (this._mode === 'create') {
            data.parentId = selectedParent;
            const newTask = store.addTask(data);
            // Apply predecessor constraints to position the new task
            store.applyPredecessorConstraints(newTask.id);
        } else {
            data.parentId = selectedParent;
            const existingTask = store.getTask(this._editingTaskId);

            // Check critical path BEFORE update to detect date changes on critical tasks
            const datesChanged = existingTask && !existingTask.isPhase && (
                (data.startDate !== undefined && data.startDate !== existingTask.startDate) ||
                (data.endDate   !== undefined && data.endDate   !== existingTask.endDate)
            );
            const criticalIds = datesChanged ? store.getCriticalPath() : [];
            const isOnCriticalPath = criticalIds.includes(this._editingTaskId);

            store.updateTask(this._editingTaskId, data);

            // Log history for explicit user edits
            if (existingTask) {
                const pid = store.getSettings().activeProjectId;
                let action = existingTask.isPhase ? 'a modifié la phase' : 'a modifié la tâche';
                if (isOnCriticalPath) {
                    const typeLabel = existingTask.isMilestone ? 'jalon' : 'tâche';
                    action = `a modifié un ${typeLabel} (⚠️ chemin critique)`;
                }
                supabaseStore.logHistory(pid, action, existingTask.isPhase ? 'phase' : 'task', data.name || existingTask.name)
                    .catch(e => syncLog.record('historique : modification tâche', e));
            }

            // Apply predecessor constraints (adjusts dates based on predecessors)
            store.applyPredecessorConstraints(this._editingTaskId);

            /* Liens inverses : on reutilise exactement le meme calcul que
               la validation ci-dessus, pour qu'ils ne divergent pas. */
            this._computeSuccessorChanges().forEach(({ taskId, dependencies }) => {
                store.updateTask(taskId, { dependencies });
                store.applyPredecessorConstraints(taskId);
            });
        }

        this.close();
        if (this._onSave) this._onSave();
    }

    /* ---- Fixed Costs ---- */

    _populateFixedCosts(costs) {
        this._fixedCostsList.innerHTML = '';
        if (costs.length === 0) {
            // Add one empty row by default for convenience
            this._addFixedCostRow('', 0, true);
        } else {
            costs.forEach(fc => this._addFixedCostRow(fc.name || '', fc.amount || 0));
        }
        this._updateFixedCostsTotal();
    }

    _addFixedCostRow(name = '', amount = 0, isEmpty = false) {
        const row = createElement('div', { className: 'fixed-cost-row' });

        const nameInput = createElement('input', {
            className: 'input fixed-cost-name',
            type: 'text',
            placeholder: t('task.fixedCosts.namePlaceholder'),
            value: name,
        });

        const amountInput = createElement('input', {
            className: 'input fixed-cost-amount',
            type: 'number',
            min: '0',
            step: '1',
            placeholder: '0',
            value: isEmpty ? '' : (amount || ''),
        });
        amountInput.addEventListener('input', () => this._updateFixedCostsTotal());

        const removeBtn = createElement('button', {
            className: 'btn btn-xs btn-icon fixed-cost-remove',
            type: 'button',
            title: t('task.fixedCosts.removeTitle'),
        }, '×');
        removeBtn.addEventListener('click', () => {
            row.remove();
            if (this._fixedCostsList.children.length === 0) {
                this._addFixedCostRow('', 0, true);
            }
            this._updateFixedCostsTotal();
        });

        row.appendChild(nameInput);
        row.appendChild(amountInput);
        row.appendChild(removeBtn);
        this._fixedCostsList.appendChild(row);
        return row;
    }

    _updateFixedCostsTotal() {
        const costs = this._getFixedCosts();
        const total = costs.reduce((s, fc) => s + fc.amount, 0);
        const symbol = getCurrencySymbol();
        if (total > 0) {
            this._fixedCostsTotalEl.textContent = t('task.fixedCosts.total', { total: total.toLocaleString('fr-FR'), symbol });
            this._fixedCostsTotalEl.style.display = '';
        } else {
            this._fixedCostsTotalEl.style.display = 'none';
        }
    }

    _getFixedCosts() {
        const rows = this._fixedCostsList.querySelectorAll('.fixed-cost-row');
        const costs = [];
        rows.forEach(row => {
            const name = row.querySelector('.fixed-cost-name').value.trim();
            const amount = parseFloat(row.querySelector('.fixed-cost-amount').value) || 0;
            if (amount > 0) {
                costs.push({ name: name || t('task.fixedCosts.defaultName'), amount });
            }
        });
        return costs;
    }

    /* ---- Delete ---- */

    _handleDelete() {
        if (!this._editingTaskId) return;
        const task = store.getTask(this._editingTaskId);
        if (!task) return;

        const hasChildren = store.getChildTasks ? store.getChildTasks(this._editingTaskId).length > 0 : false;
        const msg = hasChildren
            ? t('confirm.deleteTaskWithChildren', { name: task.name })
            : t('confirm.deleteTask', { name: task.name });

        if (confirm(msg)) {
            store.deleteTask(this._editingTaskId);
            this.close();
            if (this._onSave) this._onSave();
        }
    }
}

export const taskModal = new TaskModal();
