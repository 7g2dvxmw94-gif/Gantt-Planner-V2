/* ========================================
   GANTT CHART RENDERER
   Gantly
   ======================================== */

import { store, PERMIT_STATUSES, calculatePermitDeadlines } from './store.js';
import { getDaysBetween, getMonthsBetween, getWeeksBetween, addDays, daysBetween, parseISO, isWorkingDay, isToday, getMonthName, getWeekNumber, formatDateShort, formatDateDisplay, createElement, TASK_COLORS,
         contrainteDe, dateEffectiveContrainte, libelleContrainte, datesReellesDe } from './utils.js';

/* ---- Constants ---- */
const ZOOM_CONFIG = {
    day:     { colWidth: 36,  labelKey: 'zoom.day' },
    week:    { colWidth: 50,  labelKey: 'zoom.week' },
    month:   { colWidth: 120, labelKey: 'zoom.month' },
    quarter: { colWidth: 80,  labelKey: 'zoom.quarter' },
};

/* Au-delà de ce nombre de lignes, le Gantt se virtualise, et l'organigramme
   WBS s'ouvre replié aux niveaux 1 et 2 (app.js) : un seul seuil de « gros
   projet ». */
export const VIRTUAL_THRESHOLD = 80;  // Enable virtualisation above this row count
const ROW_HEIGHT = 48;         // Must match --gantt-row-height
const BUFFER_ROWS = 10;        // Extra rows rendered above/below viewport

class GanttRenderer {
    constructor() {
        this._container = null;
        this._zoomLevel = 'week';
        this._timelineRange = null;
        this._dayColumns = [];
        this._effectiveColWidth = ZOOM_CONFIG.week.colWidth;
        this._criticalPath = null;
        this._flatNodes = [];
        this._virtualActive = false;
        this._tooltipEl = null;
        this._tooltipTaskId = null;
        this._visibleTaskIds = null;
    }

    init() {
        this._container = document.getElementById('ganttContainer');
        if (!this._container) return;

        // Listen for store changes
        store.on('change', () => this.render());
        // La date d'etat a change (store.setProjectDates) : retracer son trait.
        store.on('project:dates', () => this.render());

        // Bind virtual scroll
        const wrapper = this._container.closest('.gantt-wrapper');
        if (wrapper) {
            this._scrollWrapper = wrapper;
            let ticking = false;
            wrapper.addEventListener('scroll', () => {
                if (!this._virtualActive || ticking) return;
                ticking = true;
                requestAnimationFrame(() => {
                    this._updateVirtualRows();
                    ticking = false;
                });
            });
        }

        /* En zoom Mois ou Trimestre, les colonnes s'élargissent jusqu'à
           remplir le cadre (render()) : le Gantt se recalcule quand la
           LARGEUR DU CADRE change, et pas seulement la fenêtre. Replier ou
           déplier la barre latérale élargit ou rétrécit le cadre sans
           redimensionner la fenêtre (barre-repli.spec.js), et l'animation
           du repli le fait varier à chaque image : on attend qu'il se
           stabilise. Un cadre masqué (autre vue) mesure zéro : rien à
           refaire, _switchView() redessine au retour. */
        if (wrapper) {
            let attente;
            let largeurVue = wrapper.clientWidth;
            new ResizeObserver(() => {
                const largeur = wrapper.clientWidth;
                if (largeur === 0 || largeur === largeurVue) return;
                largeurVue = largeur;
                if (this._zoomLevel !== 'month' && this._zoomLevel !== 'quarter') return;
                clearTimeout(attente);
                attente = setTimeout(() => this.render(), 150);
            }).observe(wrapper);
        }

        // Initial render
        const settings = store.getSettings();
        this._zoomLevel = settings.zoomLevel || 'week';
        this.render();
        this._scrollToToday();
    }

    /** Marges et bordures horizontales du conteneur de la grille, lues sur
     *  la page (elles changent sur téléphone, css/responsive.css).
     *  bordsDansLaLargeur : ce que min-width doit ajouter pour que la grille
     *  tienne entière dans le conteneur — ses bordures en border-box, rien
     *  sinon. */
    _autourDeLaGrille() {
        const s = getComputedStyle(this._container);
        const px = (v) => parseFloat(v) || 0;
        const bords = px(s.borderLeftWidth) + px(s.borderRightWidth);
        return {
            marges: px(s.marginLeft) + px(s.marginRight),
            bords,
            bordsDansLaLargeur: s.boxSizing === 'border-box' ? bords : 0,
        };
    }

    _scrollToToday() {
        const wrapper = this._scrollWrapper;
        if (!wrapper) return;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const pos = this._dateToPosition(today);
        if (pos === null) return;
        // Center today's line in the visible area
        const taskColWidth = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--gantt-task-col-width')) || 280;
        const visibleWidth = wrapper.clientWidth - taskColWidth;
        wrapper.scrollLeft = Math.max(0, pos - visibleWidth / 3);
    }

    scrollToToday() {
        this._scrollToToday();
    }

    setZoom(level) {
        if (!ZOOM_CONFIG[level]) return;
        this._zoomLevel = level;
        store.updateSettings({ zoomLevel: level });
    }

    setCriticalPath(taskIds) {
        this._criticalPath = taskIds;
    }

    render() {
        if (!this._container) return;

        const tasks = store.getTasks();
        const tree = store.getTaskTree();
        /* Codes WBS de l'arbre COMPLET, calculés avant tout filtre : une
           recherche ou un repli masque des lignes mais ne renumérote pas. */
        this._codesWbs = store.getSettings().customization?.showWbs === false ? null : store.getWbs().codes;
        this._timelineRange = store.getTimelineRange(this._zoomLevel);
        // Cache baseline state for this render pass
        this._activeBaseline = store.getActiveBaseline();
        // Constraint conflicts of this pass: the marker of each task in conflict turns red
        this._conflitsParTache = new Map();
        store.getConflitsContraintes().forEach(c => {
            if (!this._conflitsParTache.has(c.tache.id)) this._conflitsParTache.set(c.tache.id, []);
            this._conflitsParTache.get(c.tache.id).push(c);
        });

        // Calculate day columns for positioning
        this._dayColumns = getDaysBetween(this._timelineRange.start, this._timelineRange.end);

        /* Ce qui entoure la grille dans le cadre : les marges du conteneur
           (.gantt-container, margin: var(--space-5)) et ses bordures. La
           grille ne dispose que de la largeur du cadre MOINS tout cela ; et
           min-width, en border-box, compte les bordures. Sans cela, en zoom
           Mois, le conteneur recevait toute la largeur du cadre, plus ses
           marges : le cadre défilait de 48 px (gantt-mois-debord.spec.js). */
        const autour = this._autourDeLaGrille();

        // Calculate total timeline width for horizontal scrolling
        if (this._zoomLevel === 'month' || this._zoomLevel === 'quarter') {
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);
            const minColWidth = ZOOM_CONFIG[this._zoomLevel].colWidth;
            // Fill available viewport width: expand columns to avoid empty space
            const taskColWidth = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--gantt-task-col-width')) || 280;
            const wrapper = this._container.closest('.gantt-wrapper');
            const availableWidth = wrapper ? wrapper.clientWidth - autour.marges - autour.bords - taskColWidth : 0;
            const dynamicColWidth = months.length > 0 ? Math.floor(availableWidth / months.length) : minColWidth;
            this._effectiveColWidth = Math.max(minColWidth, dynamicColWidth);
            this._timelineWidth = months.length * this._effectiveColWidth;
        } else {
            this._effectiveColWidth = ZOOM_CONFIG[this._zoomLevel].colWidth;
            this._timelineWidth = this._dayColumns.length * this._effectiveColWidth;
        }

        this._container.innerHTML = '';

        // Build header
        this._container.appendChild(this._renderHeader());

        // Flatten tree for virtualisation
        this._flatNodes = [];
        this._flattenTree(tree, 0);

        // Build body
        const body = createElement('div', { className: 'gantt-body', role: 'treegrid', 'aria-label': 'Diagramme de Gantt' });

        if (tree.length === 0) {
            body.appendChild(this._renderEmpty());
            this._virtualActive = false;
            // Don't stretch the container to the full timeline width when empty —
            // the empty state would be hidden behind the scroll offset.
            this._container.style.minWidth = '';
            this._container.appendChild(body);
            if (this._scrollWrapper) this._scrollWrapper.scrollLeft = 0;
            return;
        } else if (this._flatNodes.length > VIRTUAL_THRESHOLD) {
            // Virtual scrolling mode
            this._virtualActive = true;
            const totalHeight = this._flatNodes.length * ROW_HEIGHT;
            body.style.height = totalHeight + 'px';
            body.style.position = 'relative';
            this._virtualBody = body;
            this._renderedRange = { start: -1, end: -1 };
            // Set min-width before first virtual update
            const taskColWidth = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--gantt-task-col-width')) || 280;
            this._container.style.minWidth = (this._timelineWidth + taskColWidth + autour.bordsDansLaLargeur) + 'px';
            this._container.appendChild(body);
            this._updateVirtualRows();
            // Render dependency arrows
            this._lastBody = body;
            this._lastTasks = tasks;
            this._renderDependencies(body, tasks);
            this._renderLignesAvancement(body);
            return;
        } else {
            this._virtualActive = false;
            this._flatNodes.forEach(({ node, depth }) => {
                body.appendChild(this._renderRow(node, depth));
            });
        }

        // Set min-width on container so the timeline never collapses when rows are filtered
        const taskColWidth = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--gantt-task-col-width')) || 280;
        this._container.style.minWidth = (this._timelineWidth + taskColWidth + autour.bordsDansLaLargeur) + 'px';

        this._container.appendChild(body);

        // Render dependency arrows
        this._lastBody = body;
        this._lastTasks = tasks;
        this._renderDependencies(body, tasks);
        this._renderLignesAvancement(body);
    }

    _flattenTree(nodes, depth) {
        nodes.forEach(node => {
            this._flatNodes.push({ node, depth });
            if (node.children && node.children.length > 0 && !node.collapsed) {
                this._flattenTree(node.children, depth + 1);
            }
        });
    }

    _updateVirtualRows() {
        const body = this._virtualBody;
        if (!body || !this._scrollWrapper) return;

        const scrollTop = this._scrollWrapper.scrollTop;
        const viewHeight = this._scrollWrapper.clientHeight;
        const total = this._flatNodes.length;

        let startIdx = Math.floor(scrollTop / ROW_HEIGHT) - BUFFER_ROWS;
        let endIdx = Math.ceil((scrollTop + viewHeight) / ROW_HEIGHT) + BUFFER_ROWS;
        startIdx = Math.max(0, startIdx);
        endIdx = Math.min(total, endIdx);

        // Skip re-render if range hasn't changed
        if (startIdx === this._renderedRange.start && endIdx === this._renderedRange.end) return;
        this._renderedRange = { start: startIdx, end: endIdx };

        // Remove old rows (keep non-row children like SVG dep layer)
        body.querySelectorAll('.gantt-row').forEach(r => r.remove());

        // Render visible rows
        for (let i = startIdx; i < endIdx; i++) {
            const { node, depth } = this._flatNodes[i];
            const row = this._renderRow(node, depth);
            row.style.position = 'absolute';
            row.style.top = (i * ROW_HEIGHT) + 'px';
            row.style.left = '0';
            row.style.right = '0';
            row.style.height = ROW_HEIGHT + 'px';
            body.appendChild(row);
        }

        // Re-apply visibility filter if active
        if (this._visibleTaskIds) {
            body.querySelectorAll('.gantt-row').forEach(row => {
                const taskId = row.dataset.taskId;
                if (taskId && !this._visibleTaskIds.has(taskId)) {
                    row.style.display = 'none';
                }
            });
        }

        this.refreshDependencies();
    }

    /** Re-render dependency arrows (called after filter changes) */
    refreshDependencies() {
        if (!this._lastBody || !this._lastTasks) return;
        this._renderDependencies(this._lastBody, this._lastTasks);
        this._renderLignesAvancement(this._lastBody);
    }

    setVisibleTaskIds(ids) {
        this._visibleTaskIds = ids || null;
    }

    /* ---- Header ---- */

    _renderHeader() {
        const header = createElement('div', { className: 'gantt-header', role: 'row' });

        // Task column header
        const taskHeader = createElement('div', {
            className: 'gantt-header-task',
            role: 'columnheader',
        }, t('gantt.taskColumnHeader'));
        header.appendChild(taskHeader);

        // Timeline header
        const timelineHeader = createElement('div', { className: 'gantt-timeline-header' });

        if (this._zoomLevel === 'day' || this._zoomLevel === 'week') {
            // Show months on top, weeks/days below
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);

            months.forEach((monthDate) => {
                const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0);
                const visibleStart = new Date(Math.max(monthDate.getTime(), this._timelineRange.start.getTime()));
                const visibleEnd = new Date(Math.min(monthEnd.getTime(), this._timelineRange.end.getTime()));
                const daysInVisibleMonth = daysBetween(visibleStart, visibleEnd) + 1;

                const colWidth = this._effectiveColWidth;
                const monthWidth = daysInVisibleMonth * colWidth;

                const monthEl = createElement('div', {
                    className: 'timeline-month',
                    style: { width: monthWidth + 'px', minWidth: monthWidth + 'px' },
                });

                // Month name
                const monthName = createElement('div', { className: 'timeline-month-name' },
                    `${getMonthName(monthDate).charAt(0).toUpperCase() + getMonthName(monthDate).slice(1)} ${monthDate.getFullYear()}`
                );
                monthEl.appendChild(monthName);

                // Sub-row: weeks or days
                const subRow = createElement('div', { className: 'timeline-weeks' });

                if (this._zoomLevel === 'week') {
                    // Show week numbers, clipped to month boundaries
                    const weeks = getWeeksBetween(visibleStart, visibleEnd);
                    weeks.forEach(weekDate => {
                        const weekEnd = addDays(weekDate, 6); // Sunday
                        // Clip week to visible month range
                        const clippedStart = new Date(Math.max(weekDate.getTime(), visibleStart.getTime()));
                        const clippedEnd = new Date(Math.min(weekEnd.getTime(), visibleEnd.getTime()));
                        const visibleDays = daysBetween(clippedStart, clippedEnd) + 1;
                        if (visibleDays <= 0) return;
                        const weekNum = getWeekNumber(weekDate);
                        const weekEl = createElement('div', {
                            className: 'timeline-week',
                            style: { width: (colWidth * visibleDays) + 'px', minWidth: (colWidth * visibleDays) + 'px' },
                        }, `S${weekNum}`);
                        subRow.appendChild(weekEl);
                    });
                } else {
                    // Show day numbers
                    const days = getDaysBetween(visibleStart, visibleEnd);
                    /* Grise les jours NON OUVRES, pas seulement les
                       samedis-dimanches : depuis que le calendrier est
                       reglable, un chantier peut travailler le samedi — la
                       colonne resterait grisee alors que le moteur y
                       planifie. Les feries, eux, n'etaient jamais marques
                       bien que le moteur ait toujours refuse d'y placer une
                       tache. La classe garde son nom « weekend » : c'est le
                       style d'une colonne inactive, le CSS est inchange. */
                    const calendrier = store.getCalendar();
                    days.forEach(dayDate => {
                        let cls = 'timeline-day';
                        if (!isWorkingDay(dayDate, calendrier)) cls += ' weekend';
                        if (isToday(dayDate)) cls += ' today';
                        const dayEl = createElement('div', {
                            className: cls,
                            style: { width: colWidth + 'px', minWidth: colWidth + 'px' },
                        }, dayDate.getDate().toString());
                        subRow.appendChild(dayEl);
                    });
                }

                monthEl.appendChild(subRow);
                timelineHeader.appendChild(monthEl);
            });
        } else if (this._zoomLevel === 'quarter') {
            // Quarter view: group months into quarters with T1-T4 labels
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);
            const colWidth = this._effectiveColWidth;

            // Group months by quarter
            const quarters = [];
            months.forEach(monthDate => {
                const q = Math.floor(monthDate.getMonth() / 3);
                const year = monthDate.getFullYear();
                const key = `${year}-Q${q}`;
                let existing = quarters.find(qr => qr.key === key);
                if (!existing) {
                    existing = { key, quarter: q + 1, year, monthCount: 0 };
                    quarters.push(existing);
                }
                existing.monthCount++;
            });

            quarters.forEach(q => {
                const width = q.monthCount * colWidth;
                const quarterEl = createElement('div', {
                    className: 'timeline-month',
                    style: { width: width + 'px', minWidth: width + 'px' },
                });
                const label = `T${q.quarter} ${q.year}`;
                quarterEl.appendChild(createElement('div', { className: 'timeline-month-name' }, label));
                timelineHeader.appendChild(quarterEl);
            });
        } else {
            // Month view
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);
            const colWidth = this._effectiveColWidth;

            months.forEach(monthDate => {
                const monthEl = createElement('div', {
                    className: 'timeline-month',
                    style: { width: colWidth + 'px', minWidth: colWidth + 'px' },
                });
                const label = `${getMonthName(monthDate).charAt(0).toUpperCase() + getMonthName(monthDate).slice(1)} ${monthDate.getFullYear()}`;
                monthEl.appendChild(createElement('div', { className: 'timeline-month-name' }, label));
                timelineHeader.appendChild(monthEl);
            });
        }

        header.appendChild(timelineHeader);
        return header;
    }

    /* ---- Body / Tree ---- */

    _renderTree(nodes, container, depth) {
        nodes.forEach((node, index) => {
            const row = this._renderRow(node, depth);
            container.appendChild(row);

            // Render children if not collapsed
            if (node.children && node.children.length > 0 && !node.collapsed) {
                this._renderTree(node.children, container, depth + 1);
            }
        });
    }

    _renderRow(task, depth) {
        const isPhase = task.isPhase;
        const isMilestone = task.isMilestone;
        const isPermit = task.isPermit;
        const hasChildren = task.children && task.children.length > 0;
        const resources = store.getResources();
        const assignees = (task.assignees || []).map(id => resources.find(r => r.id === id)).filter(Boolean);

        let rowClass = 'gantt-row';
        if (isPhase) rowClass += ' phase';
        if (isPermit) rowClass += ' permit';

        const row = createElement('div', {
            className: rowClass,
            role: 'row',
            'aria-level': depth + 1,
            dataset: { taskId: task.id },
        });

        // ---- Task cell (left) ----
        const taskCell = createElement('div', {
            className: `gantt-task-cell${depth > 0 ? ` indent-${Math.min(depth, 3)}` : ''}`,
            role: 'gridcell',
        });

        // Expand/Collapse button
        if (hasChildren || isPhase) {
            const expandBtn = createElement('button', {
                className: `task-expand${task.collapsed ? '' : ' expanded'}`,
                'aria-label': task.collapsed ? t('gantt.expand') : t('gantt.collapse'),
                'aria-expanded': !task.collapsed,
                onClick: (e) => {
                    e.stopPropagation();
                    store.toggleTaskCollapse(task.id);
                },
            }, '\u25B6');
            taskCell.appendChild(expandBtn);
        } else {
            taskCell.appendChild(createElement('div', { className: 'task-expand-placeholder' }));
        }

        // Color indicator
        taskCell.appendChild(createElement('div', {
            className: 'task-color',
            style: { background: task.color },
        }));

        // Code WBS, hors de .task-name (dont le `title` reste le seul nom)
        const codeWbs = this._codesWbs && this._codesWbs.get(task.id);
        if (codeWbs) taskCell.appendChild(createElement('span', { className: 'task-wbs' }, codeWbs));

        // Task info
        const taskInfo = createElement('div', { className: 'task-info' });
        let displayName = task.name;
        if (isMilestone) displayName = `\u25C6 ${task.name}`;
        else if (isPermit) displayName = `\uD83D\uDCC4 ${task.name}`;

        taskInfo.appendChild(createElement('div', { className: 'task-name', title: task.name }, displayName));

        // Meta line
        const metaParts = [];
        if (assignees.length === 1) {
            metaParts.push(`@${assignees[0].name.split(' ')[0]}`);
        } else if (assignees.length > 1) {
            metaParts.push(t(assignees.length > 1 ? 'task.meta.persons' : 'task.meta.person', { n: assignees.length }));
        }
        if (isPermit) {
            const statusInfo = PERMIT_STATUSES[task.permitStatus];
            if (statusInfo) metaParts.push(t(`permit.status.${task.permitStatus}`));
            if (task.permitDossier) metaParts.push(task.permitDossier);
        } else if (isMilestone) {
            metaParts.push(t('task.meta.milestone', { date: formatDateShort(task.startDate) }));
        } else if (isPhase) {
            const childCount = task.children ? task.children.length : 0;
            metaParts.push(t(childCount > 1 ? 'task.meta.tasks' : 'task.meta.task', { n: childCount }));
        } else {
            const duration = daysBetween(task.startDate, task.endDate) + 1;
            metaParts.push(t(duration > 1 ? 'task.meta.days' : 'task.meta.day', { n: duration }));
        }

        if (metaParts.length > 0) {
            taskInfo.appendChild(createElement('div', { className: 'task-meta' }, metaParts.join(' \u00b7 ')));
        }

        taskCell.appendChild(taskInfo);
        row.appendChild(taskCell);

        // ---- Timeline cell (right) ----
        const timelineCell = createElement('div', {
            className: 'gantt-timeline-cell',
            role: 'gridcell',
        });

        // Grid background
        this._renderGridBackground(timelineCell);

        // Today line
        this._renderTodayLine(timelineCell);

        // Date d'etat du projet
        this._renderDateEtat(timelineCell);

        // Bar or milestone or permit
        if (isPermit) {
            this._renderPermitBar(timelineCell, task);
        } else if (isMilestone) {
            this._renderMilestone(timelineCell, task);
        } else if (isPhase) {
            this._renderPhaseBar(timelineCell, task);
        } else {
            this._renderTaskBar(timelineCell, task);
        }

        // Date constraint marker (none for a phase: contrainteDe returns null)
        this._renderContrainte(timelineCell, task);

        row.appendChild(timelineCell);
        return row;
    }

    /* ---- Grid Background ---- */

    _renderGridBackground(container) {
        const colWidth = this._effectiveColWidth;
        const grid = createElement('div', { className: 'gantt-timeline-grid' });

        if (this._zoomLevel === 'month' || this._zoomLevel === 'quarter') {
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);
            months.forEach(() => {
                grid.appendChild(createElement('div', {
                    className: 'gantt-timeline-grid-col',
                    style: { width: colWidth + 'px', minWidth: colWidth + 'px' },
                }));
            });
        } else {
            const calendrier = store.getCalendar();
            this._dayColumns.forEach(day => {
                let cls = 'gantt-timeline-grid-col';
                if (!isWorkingDay(day, calendrier)) cls += ' weekend';
                if (this._zoomLevel === 'week' && day.getDay() === 1) cls += ' week-start';
                grid.appendChild(createElement('div', {
                    className: cls,
                    style: { width: colWidth + 'px', minWidth: colWidth + 'px' },
                }));
            });
        }

        container.appendChild(grid);
    }

    /* ---- Today Line ---- */

    _renderTodayLine(container) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const pos = this._dateToPosition(today);
        if (pos === null) return;

        const line = createElement('div', {
            className: 'today-line',
            style: { left: pos + 'px' },
            'aria-hidden': 'true',
        });
        container.appendChild(line);
    }

    /* ---- Date d'etat ----
       Trait vertical pointille a la FIN du jour d'etat, comme MS Project :
       le point est fait « au soir du » jour d'etat, travail de ce jour
       compris. Rien sans date d'etat : vide, c'est la date du jour, que
       trace deja la ligne « aujourd'hui ». */

    _renderDateEtat(container) {
        const iso = store.getActiveProject()?.statusDate;
        if (!iso) return;
        const jour = parseISO(iso);
        if (isNaN(jour)) return;
        const pos = this._dateToPosition(addDays(jour, 1));
        if (pos === null) return;
        container.appendChild(createElement('div', {
            className: 'date-etat-ligne',
            style: { left: pos + 'px' },
            'aria-hidden': 'true',
        }));
    }

    /* ---- Task Bar ---- */

    _renderTaskBar(container, task) {
        const left = this._dateToPosition(parseISO(task.startDate));
        const right = this._dateToPosition(addDays(parseISO(task.endDate), 1));
        if (left === null || right === null) return;

        const width = Math.max(right - left, 20);
        const colorObj = TASK_COLORS.find(c => c.value === task.color);
        const gradient = colorObj ? colorObj.gradient : `linear-gradient(135deg, ${task.color}, ${task.color})`;

        const isCritical = this._criticalPath && this._criticalPath.includes(task.id);
        /* Dates réelles (règle unique datesReellesDe) : la barre d'une tâche
           commencée le montre à la vue (classes) et au lecteur d'écran (nom
           accessible). */
        const reel = datesReellesDe(task);
        let nomBarre = t('task.meta.barAria', { name: task.name, progress: task.progress, start: formatDateShort(task.startDate), end: formatDateShort(task.endDate) });
        if (reel.debut) nomBarre += ' — ' + t('gantt.bar.commencee', { date: formatDateDisplay(reel.debut) });
        if (reel.fin) nomBarre += ', ' + t('gantt.bar.finie', { date: formatDateDisplay(reel.fin) });
        const bar = createElement('div', {
            className: 'gantt-bar' + (isCritical ? ' critical-path' : '')
                + (reel.debut ? ' commencee' : '') + (reel.fin ? ' finie' : ''),
            style: { left: left + 'px', width: width + 'px', background: gradient },
            role: 'button',
            tabindex: '0',
            'aria-label': nomBarre,
            dataset: { taskId: task.id },
        });

        // Progress fill
        if (task.progress > 0) {
            bar.appendChild(createElement('div', {
                className: 'gantt-bar-progress',
                style: { width: task.progress + '%' },
            }));
        }

        // Label
        bar.appendChild(createElement('span', { className: 'gantt-bar-label' }, task.name));

        // Resize handles
        bar.appendChild(createElement('div', { className: 'gantt-bar-handle gantt-bar-handle-left' }));
        bar.appendChild(createElement('div', { className: 'gantt-bar-handle gantt-bar-handle-right' }));

        container.appendChild(bar);

        // Baseline ghost bar
        if (this._activeBaseline) {
            const blTask = this._activeBaseline.tasks.find(t => t.id === task.id);
            if (blTask) this._renderBaselineBar(container, task, blTask);
        }
    }

    /* ---- Date constraint marker ----
       Un trait vertical à la date que le moteur tient (dateEffectiveContrainte :
       une « Doit finir le » samedi se tient le vendredi), nommé par la date
       SAISIE. Bord GAUCHE du jour pour une contrainte de début (SNET, SNLT,
       MSO), bord DROIT (jour + 1) pour une contrainte de fin (FNET, FNLT,
       MFO) : la convention de la barre, qui finit au bord droit de son
       dernier jour. Le repère ne capte pas la souris (CSS) : posé au bord
       d'une barre, il masquerait sa poignée. L'infobulle de la barre porte
       la même ligne pour qui survole. */

    _renderContrainte(container, task) {
        const c = contrainteDe(task);
        if (!c) return;
        const tenue = dateEffectiveContrainte(c.type, c.date, store.getCalendar());
        const fin = c.type === 'FNET' || c.type === 'FNLT' || c.type === 'MFO';
        const pos = this._dateToPosition(fin ? addDays(tenue, 1) : tenue);
        if (pos === null) return;
        const sens = (c.type === 'MSO' || c.type === 'MFO') ? 'doit'
            : (c.type === 'SNET' || c.type === 'FNET') ? 'plus-tot' : 'plus-tard';
        /* En conflit : la contrainte rompt au moins un lien (detecteur de
           render()). Le nom accessible le dit, en plus du rouge. */
        const conflits = (this._conflitsParTache && this._conflitsParTache.get(task.id)) || [];
        const liens = conflits.filter(x => x.sorte === 'lien').length;
        const etats = [];
        if (conflits.some(x => x.sorte === 'non-tenue')) etats.push(t('conflits.repere.nonTenue'));
        if (liens) etats.push(t(liens > 1 ? 'conflits.repere.plusieurs' : 'conflits.repere.un', { n: liens }));
        const nom = etats.length ? libelleContrainte(c) + ' — ' + etats.join(', ') : libelleContrainte(c);
        container.appendChild(createElement('div', {
            className: `gantt-contrainte ${sens}` + (conflits.length ? ' en-conflit' : ''),
            style: { left: pos + 'px' },
            role: 'img',
            'aria-label': nom,
            dataset: { contrainte: c.type },
        }));
    }

    /* ---- Phase Bar ---- */

    _renderPhaseBar(container, task) {
        const left = this._dateToPosition(parseISO(task.startDate));
        const right = this._dateToPosition(addDays(parseISO(task.endDate), 1));
        if (left === null || right === null) return;

        const width = Math.max(right - left, 20);

        const bar = createElement('div', {
            className: 'gantt-bar phase-bar',
            style: { left: left + 'px', width: width + 'px', background: task.color },
            role: 'button',
            tabindex: '0',
            'aria-label': `Phase ${task.name}: ${task.progress}% complété`,
            dataset: { taskId: task.id },
        });

        container.appendChild(bar);

        // Baseline ghost bar
        if (this._activeBaseline) {
            const blTask = this._activeBaseline.tasks.find(t => t.id === task.id);
            if (blTask) this._renderBaselineBar(container, task, blTask);
        }
    }

    /* ---- Milestone ---- */

    _renderMilestone(container, task) {
        const pos = this._dateToPosition(parseISO(task.startDate));
        if (pos === null) return;

        const milestone = createElement('div', {
            className: 'gantt-milestone',
            style: { left: (pos - 8) + 'px', background: task.color },
            role: 'button',
            tabindex: '0',
            'aria-label': t('task.meta.milestone', { date: formatDateShort(task.startDate) }) + ` - ${task.name}`,
            dataset: { taskId: task.id },
        });

        container.appendChild(milestone);

        // Baseline ghost milestone
        if (this._activeBaseline) {
            const blTask = this._activeBaseline.tasks.find(t => t.id === task.id);
            if (blTask) this._renderBaselineMilestone(container, task, blTask);
        }
    }

    /* ---- Permit Bar ---- */

    _renderPermitBar(container, task) {
        const left = this._dateToPosition(parseISO(task.startDate));
        const right = this._dateToPosition(addDays(parseISO(task.endDate), 1));
        if (left === null || right === null) return;

        const width = Math.max(right - left, 40);
        const statusInfo = PERMIT_STATUSES[task.permitStatus] || PERMIT_STATUSES.draft;
        const color = statusInfo.color;

        const bar = createElement('div', {
            className: 'gantt-permit',
            style: { left: left + 'px', width: width + 'px', background: `linear-gradient(135deg, ${color}, ${color}dd)` },
            role: 'button',
            tabindex: '0',
            'aria-label': t('task.meta.permitAria', { name: task.name, status: t(`permit.status.${task.permitStatus}`) }),
            title: `${task.name}\n${t(`permit.status.${task.permitStatus}`)}${task.permitDossier ? '\nN°' + task.permitDossier : ''}`,
            dataset: { taskId: task.id },
        });

        // Sub-sections: instruction | decision | display | appeal
        const deadlines = calculatePermitDeadlines(task);
        if (task.depositDate && deadlines.decisionDeadline) {
            const sections = createElement('div', { className: 'gantt-permit-sections' });
            const totalDays = daysBetween(task.startDate, task.endDate) || 1;

            // Instruction phase: deposit -> decision
            const instrDays = daysBetween(task.startDate, deadlines.decisionDeadline);
            if (instrDays > 0) {
                sections.appendChild(createElement('div', {
                    className: 'gantt-permit-section instruction',
                    style: { width: Math.min(100, (instrDays / totalDays) * 100) + '%' },
                    title: t('gantt.permit.instruction'),
                }));
            }

            // Appeal phase if applicable
            if (deadlines.appealEndDate && task.decisionDate) {
                const appealStart = task.displayStartDate || task.decisionDate;
                const appealDays = daysBetween(appealStart, deadlines.appealEndDate);
                const appealOffset = daysBetween(task.startDate, appealStart);
                if (appealDays > 0) {
                    sections.appendChild(createElement('div', {
                        className: 'gantt-permit-section appeal',
                        style: { width: Math.min(100 - (appealOffset / totalDays) * 100, (appealDays / totalDays) * 100) + '%' },
                        title: t('gantt.permit.appeal'),
                    }));
                }
            }

            bar.appendChild(sections);
        }

        // Icon
        bar.appendChild(createElement('div', { className: 'gantt-permit-icon' }, '\uD83D\uDCC4'));

        // Label
        bar.appendChild(createElement('span', { className: 'gantt-permit-label' }, task.name));

        // Progress fill (based on permit status order)
        const progress = (statusInfo.order / 9) * 100;
        if (progress > 0) {
            bar.appendChild(createElement('div', {
                className: 'gantt-permit-progress',
                style: { width: Math.min(progress, 100) + '%' },
            }));
        }

        container.appendChild(bar);
    }

    /* ---- Baseline Rendering ---- */

    _renderBaselineBar(container, task, blTask) {
        const left = this._dateToPosition(parseISO(blTask.startDate));
        const right = this._dateToPosition(addDays(parseISO(blTask.endDate), 1));
        if (left === null || right === null) return;

        const width = Math.max(right - left, 10);
        const bar = createElement('div', {
            className: 'gantt-baseline-bar',
            style: { left: left + 'px', width: width + 'px' },
            'aria-hidden': 'true',
        });
        container.appendChild(bar);

        // Variance tag
        const variance = daysBetween(blTask.endDate, task.endDate);
        if (variance !== 0) {
            const tag = createElement('div', {
                className: 'gantt-variance-tag ' + (variance > 0 ? 'gantt-variance-late' : 'gantt-variance-early'),
                style: { left: (left + width + 4) + 'px' },
                'aria-hidden': 'true',
            }, (variance > 0 ? '+' : '') + variance + 'j');
            container.appendChild(tag);
        }
    }

    _renderBaselineMilestone(container, task, blTask) {
        const pos = this._dateToPosition(parseISO(blTask.startDate));
        if (pos === null) return;

        const diamond = createElement('div', {
            className: 'gantt-baseline-milestone',
            style: { left: (pos - 7) + 'px' },
            'aria-hidden': 'true',
        });
        container.appendChild(diamond);

        const variance = daysBetween(blTask.startDate, task.startDate);
        if (variance !== 0) {
            const tag = createElement('div', {
                className: 'gantt-variance-tag ' + (variance > 0 ? 'gantt-variance-late' : 'gantt-variance-early'),
                style: { left: (pos + 14) + 'px' },
                'aria-hidden': 'true',
            }, (variance > 0 ? '+' : '') + variance + 'j');
            container.appendChild(tag);
        }
    }

    /* ---- Date <-> Position ---- */

    /* Les appelants passent des dates LOCALES (parseISO), jamais le
       resultat de `new Date('AAAA-MM-JJ')` — qui vaut minuit UTC, donc la
       VEILLE a l'ouest de Greenwich une fois ramene par le setHours()
       ci-dessous. Les barres reculaient alors d'une colonne tandis que la
       ligne du jour, partie d'un instant deja local, restait en place :
       le decalage n'etait pas uniforme, il se voyait.

       C'est la regle que l'en-tete d'utils.js pose pour tout le projet —
       construire et lire les dates en LOCAL, exclusivement. */
    _dateToPosition(date) {
        const d = new Date(date);
        d.setHours(0, 0, 0, 0);
        const rangeStart = new Date(this._timelineRange.start);
        rangeStart.setHours(0, 0, 0, 0);

        const diffDays = daysBetween(rangeStart, d);

        const effectiveColWidth = this._effectiveColWidth;

        if (this._zoomLevel === 'day' || this._zoomLevel === 'week') {
            return diffDays * effectiveColWidth;
        } else {
            // Month or Quarter: position within month columns
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);
            let offset = 0;
            for (const m of months) {
                const monthEnd = new Date(m.getFullYear(), m.getMonth() + 1, 0);
                const daysInMonth = monthEnd.getDate();
                if (d >= m && d <= monthEnd) {
                    const dayInMonth = d.getDate() - 1;
                    return offset + (dayInMonth / daysInMonth) * effectiveColWidth;
                }
                offset += effectiveColWidth;
            }
            return offset;
        }
    }

    /**
     * Convert a pixel position (from timeline left edge) back to a Date.
     * Inverse of _dateToPosition().
     */
    positionToDate(px) {
        const effectiveColWidth = this._effectiveColWidth;
        const rangeStart = new Date(this._timelineRange.start);
        rangeStart.setHours(0, 0, 0, 0);

        if (this._zoomLevel === 'day' || this._zoomLevel === 'week') {
            const dayOffset = Math.round(px / effectiveColWidth);
            return addDays(rangeStart, dayOffset);
        } else {
            const months = getMonthsBetween(this._timelineRange.start, this._timelineRange.end);
            let offset = 0;
            for (const m of months) {
                const monthEnd = new Date(m.getFullYear(), m.getMonth() + 1, 0);
                const daysInMonth = monthEnd.getDate();
                if (px < offset + effectiveColWidth) {
                    const fraction = (px - offset) / effectiveColWidth;
                    const dayInMonth = Math.round(fraction * daysInMonth);
                    return new Date(m.getFullYear(), m.getMonth(), 1 + Math.min(dayInMonth, daysInMonth - 1));
                }
                offset += effectiveColWidth;
            }
            // Past the end – clamp to last day
            const last = months[months.length - 1];
            return new Date(last.getFullYear(), last.getMonth() + 1, 0);
        }
    }

    /* ---- Dependency Arrows ---- */

    _renderDependencies(body, tasks) {
        // Check if links are hidden via settings
        const settings = store.getSettings();
        if (settings.customization?.showLinks === false) return;

        const rows = body.querySelectorAll('.gantt-row');
        if (!rows.length) return;

        // Build map: taskId -> { row DOM, bar element } — skip hidden (filtered) rows
        const taskMap = {};
        rows.forEach((row) => {
            if (row.style.display === 'none') return;
            const taskId = row.dataset.taskId;
            if (taskId) {
                const bar = row.querySelector('.gantt-bar, .gantt-milestone, .gantt-permit');
                taskMap[taskId] = { row, bar };
            }
        });

        /* Liens rompus par une contrainte, relus ICI et non au debut de
           render() : refreshDependencies() redessine les liens seuls, apres
           un glisser, sur un planning qui a pu changer. */
        const rompus = new Set(store.getConflitsContraintes()
            .filter(c => c.sorte === 'lien')
            .map(c => `${c.pred.id}|${c.tache.id}|${c.type}`));

        // Collect dependencies with link type
        const deps = [];
        tasks.forEach(task => {
            if (task.dependencies && task.dependencies.length) {
                task.dependencies.forEach(dep => {
                    const depId = typeof dep === 'string' ? dep : dep.taskId;
                    const type = typeof dep === 'string' ? 'FS' : (dep.type || 'FS');
                    if (taskMap[depId] && taskMap[task.id]) {
                        deps.push({ from: depId, to: task.id, type });
                    }
                });
            }
        });

        // Use actual DOM positions for Y coordinates (row.offsetTop)
        // Wait for layout to be ready
        requestAnimationFrame(() => {
            const stale = body.querySelector('.gantt-dependencies-layer');
            if (stale) stale.remove();
            if (!deps.length) return;
            const bodyRect = body.getBoundingClientRect();
            const totalHeight = body.scrollHeight;

            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.classList.add('gantt-dependencies-layer');
            svg.setAttribute('width', this._timelineWidth);
            svg.setAttribute('height', totalHeight);
            svg.style.width = this._timelineWidth + 'px';
            svg.style.height = totalHeight + 'px';

            deps.forEach(dep => {
                const fromInfo = taskMap[dep.from];
                const toInfo = taskMap[dep.to];
                if (!fromInfo.bar || !toInfo.bar) return;

                const fromBar = fromInfo.bar;
                const toBar = toInfo.bar;

                // Get actual Y positions via row offsetTop + half row height
                const fromRowTop = fromInfo.row.offsetTop;
                const fromRowH = fromInfo.row.offsetHeight;
                const toRowTop = toInfo.row.offsetTop;
                const toRowH = toInfo.row.offsetHeight;
                const fromY = fromRowTop + fromRowH / 2;
                const toY = toRowTop + toRowH / 2;

                // Bar X positions
                const fromLeft = parseFloat(fromBar.style.left) || 0;
                const fromWidth = parseFloat(fromBar.style.width) || 16;
                const toLeft = parseFloat(toBar.style.left) || 0;
                const toWidth = parseFloat(toBar.style.width) || 16;

                // Determine start/end points based on link type
                let startX, endX, arrowDir;
                if (dep.type === 'FS') {
                    // Fin → Début: from right edge of predecessor to left edge of successor
                    startX = fromLeft + fromWidth;
                    endX = toLeft;
                    arrowDir = 'right'; // arrow points right
                } else if (dep.type === 'SS') {
                    // Début → Début: from left edge to left edge
                    startX = fromLeft;
                    endX = toLeft;
                    arrowDir = 'right';
                } else if (dep.type === 'FF') {
                    // Fin → Fin: from right edge to right edge
                    startX = fromLeft + fromWidth;
                    endX = toLeft + toWidth;
                    arrowDir = 'left';
                } else if (dep.type === 'SF') {
                    // Début → Fin: from left edge of predecessor to right edge of successor
                    startX = fromLeft;
                    endX = toLeft + toWidth;
                    arrowDir = 'left';
                }

                // Draw elbow path
                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                path.classList.add('dep-line');
                path.dataset.pred = dep.from;
                path.dataset.succ = dep.to;
                const rompu = rompus.has(`${dep.from}|${dep.to}|${dep.type}`);
                if (rompu) {
                    path.classList.add('dep-conflit');
                    const titre = document.createElementNS('http://www.w3.org/2000/svg', 'title');
                    titre.textContent = t('conflits.lien.titre');
                    path.appendChild(titre);
                }

                const gap = 12;
                const arrowSize = 6;
                const arrowEnd = arrowDir === 'right' ? endX - arrowSize : endX + arrowSize;

                if (dep.type === 'FS' || dep.type === 'SS') {
                    const midX = startX + (dep.type === 'FS' ? gap : -gap);
                    if (arrowEnd > startX + gap) {
                        path.setAttribute('d', `M${startX} ${fromY} H${midX} V${toY} H${arrowEnd}`);
                    } else {
                        const detourY = fromY < toY ? Math.max(fromY + fromRowH * 0.8, toY - toRowH * 0.8) : Math.min(fromY - fromRowH * 0.8, toY + toRowH * 0.8);
                        path.setAttribute('d', `M${startX} ${fromY} H${midX} V${detourY} H${arrowEnd - gap} V${toY} H${arrowEnd}`);
                    }
                } else {
                    // FF, SF
                    const midX = startX + (dep.type === 'SF' ? -gap : gap);
                    if (arrowEnd < startX - gap) {
                        path.setAttribute('d', `M${startX} ${fromY} H${midX} V${toY} H${arrowEnd}`);
                    } else {
                        const detourY = fromY < toY ? Math.max(fromY + fromRowH * 0.8, toY - toRowH * 0.8) : Math.min(fromY - fromRowH * 0.8, toY + toRowH * 0.8);
                        path.setAttribute('d', `M${startX} ${fromY} H${midX} V${detourY} H${arrowEnd + gap} V${toY} H${arrowEnd}`);
                    }
                }

                svg.appendChild(path);

                // Arrowhead
                const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
                arrow.classList.add('dep-arrow');
                if (rompu) arrow.classList.add('dep-conflit');
                if (arrowDir === 'right') {
                    arrow.setAttribute('points', `${endX - arrowSize} ${toY - 4}, ${endX} ${toY}, ${endX - arrowSize} ${toY + 4}`);
                } else {
                    arrow.setAttribute('points', `${endX + arrowSize} ${toY - 4}, ${endX} ${toY}, ${endX + arrowSize} ${toY + 4}`);
                }
                svg.appendChild(arrow);
            });

            svg.style.position = 'absolute';
            svg.style.top = '0';
            svg.style.left = 'var(--gantt-task-col-width)';
            svg.style.pointerEvents = 'none';
            svg.style.zIndex = '4';
            body.style.position = 'relative';
            body.appendChild(svg);
        });
    }

    /* ---- Lignes d'avancement (D3) ----
       Comme MS Project : un zigzag part du trait de la date d'etat (a
       defaut, aujourd'hui), fin du jour, et va pointer, ligne par ligne,
       le % acheve sur la barre PREVUE. A gauche du trait : en retard ; a
       droite : en avance. Reste sur le trait : une tache achevee, ou non
       commencee et prevue apres la date d'etat. Un jalon non atteint dont
       la date est passee pointe sa date. Une phase n'a pas de point.
       Option du compte (customization.lignesAvancement), desactivee par
       defaut. */

    _pointAvancement(task, xEtat, jourEtat) {
        if (task.isPhase) return null;
        const debut = parseISO(task.startDate);
        if (isNaN(debut)) return null;
        const progres = Number(task.progress) || 0;
        if (progres >= 100) return xEtat;
        if (task.isMilestone) {
            if (debut > jourEtat) return xEtat;
            const x = this._dateToPosition(debut);
            return x === null ? xEtat : x;
        }
        if (progres <= 0 && debut > jourEtat) return xEtat;
        const gauche = this._dateToPosition(debut);
        const droite = this._dateToPosition(addDays(parseISO(task.endDate), 1));
        if (gauche === null || droite === null) return xEtat;
        return gauche + (droite - gauche) * progres / 100;
    }

    _renderLignesAvancement(body) {
        if (!body) return;
        const actif = store.getSettings().customization?.lignesAvancement === true;
        const iso = store.getActiveProject()?.statusDate;
        let jourEtat = iso ? parseISO(iso) : new Date();
        if (isNaN(jourEtat)) jourEtat = new Date();
        jourEtat = new Date(jourEtat.getFullYear(), jourEtat.getMonth(), jourEtat.getDate());
        const parId = new Map(store.getTasks().map(tk => [tk.id, tk]));

        requestAnimationFrame(() => {
            const ancienne = body.querySelector('.gantt-lignes-avancement');
            if (ancienne) ancienne.remove();
            if (!actif) return;
            const xEtat = this._dateToPosition(addDays(jourEtat, 1));
            if (xEtat === null) return;
            const rows = [...body.querySelectorAll('.gantt-row')].filter(r => r.style.display !== 'none' && r.dataset.taskId);
            if (!rows.length) return;

            const NS = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(NS, 'svg');
            svg.classList.add('gantt-lignes-avancement');
            svg.setAttribute('aria-hidden', 'true');
            const hauteur = body.scrollHeight;
            svg.setAttribute('width', this._timelineWidth);
            svg.setAttribute('height', hauteur);
            Object.assign(svg.style, {
                position: 'absolute', top: '0', left: 'var(--gantt-task-col-width)',
                width: this._timelineWidth + 'px', height: hauteur + 'px',
                pointerEvents: 'none', zIndex: '5',
            });

            const sommets = [];
            const points = [];
            rows.sort((a, b) => a.offsetTop - b.offsetTop).forEach(row => {
                const task = parId.get(row.dataset.taskId);
                if (!task) return;
                const haut = row.offsetTop;
                const bas = haut + row.offsetHeight;
                const x = this._pointAvancement(task, xEtat, jourEtat);
                sommets.push([xEtat, haut]);
                if (x !== null) {
                    sommets.push([x, (haut + bas) / 2]);
                    points.push({ id: task.id, x, y: (haut + bas) / 2 });
                }
                sommets.push([xEtat, bas]);
            });
            if (!sommets.length) return;
            const ligne = document.createElementNS(NS, 'polyline');
            ligne.setAttribute('points', sommets.map(([x, y]) => `${x},${y}`).join(' '));
            ligne.classList.add('ligne-avancement');
            svg.appendChild(ligne);
            points.forEach(p => {
                const c = document.createElementNS(NS, 'circle');
                c.setAttribute('cx', p.x);
                c.setAttribute('cy', p.y);
                c.setAttribute('r', 3.5);
                c.classList.add('ligne-avancement-point');
                if (p.x < xEtat - 1) c.classList.add('en-retard');
                c.dataset.taskId = p.id;
                svg.appendChild(c);
            });
            body.style.position = 'relative';
            body.appendChild(svg);
        });
    }

    /* ---- Empty State ---- */

    _renderEmpty() {
        const empty = createElement('div', { className: 'gantt-empty' });
        empty.appendChild(createElement('div', { className: 'gantt-empty-icon' }, '\uD83D\uDCCA'));
        empty.appendChild(createElement('div', { className: 'gantt-empty-title' }, t('gantt.empty.title')));
        empty.appendChild(createElement('div', { className: 'gantt-empty-text' }, t('gantt.empty.text')));
        empty.appendChild(createElement('button', {
            className: 'btn btn-primary',
            onClick: () => {
                document.dispatchEvent(new CustomEvent('gantt:addTask'));
            },
        }, [
            createElement('span', {}, t('gantt.empty.addBtn')),
        ]));
        return empty;
    }

    /* ---- Public Getters ---- */

    get zoomLevel() {
        return this._zoomLevel;
    }

    get zoomConfig() {
        return ZOOM_CONFIG;
    }

    get effectiveColWidth() {
        return this._effectiveColWidth || ZOOM_CONFIG[this._zoomLevel].colWidth;
    }

    get minBarWidth() {
        const col = this.effectiveColWidth;
        if (this._zoomLevel === 'month' || this._zoomLevel === 'quarter') {
            // 1 day within a month column (assume ~30 days)
            return Math.max(4, Math.round(col / 30));
        }
        return col; // day/week: 1 column = 1 day
    }
}

export const ganttRenderer = new GanttRenderer();


