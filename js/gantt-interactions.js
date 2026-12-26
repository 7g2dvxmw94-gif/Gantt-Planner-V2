/* ========================================
   GANTT INTERACTIONS - Drag, Resize, Click
   Gantly - Step 2
   ======================================== */

import { store, PERMIT_STATUSES } from './store.js';
import { supabaseStore } from './supabase-store.js';
import { formatDateISO, formatDateDisplay, addDays, syncLog, parseISO, escapeHtml,
         workingDaysBetween, addWorkingDays, contrainteDe, libelleContrainte,
         contrainteApresDeplacement, liensRompusAuLacher, datesReellesDe } from './utils.js';

const AUTO_SCROLL_EDGE = 50;       // px from wrapper edge to trigger
const AUTO_SCROLL_MAX_SPEED = 15;  // max px per animation frame

class GanttInteractions {
    constructor() {
        this._container = null;
        this._onTaskClick = null;
        this._onUpdate = null;
        this._isDragging = false;
        this._dragData = null;
        this._zoomColWidthFn = null;
        this._zoomLevelFn = null;
        this._timelineStartFn = null;
        this._positionToDateFn = null;
        this._minBarWidthFn = null;
        this._tooltip = null;
        this._dropIndicator = null;
        this._autoScrollRAF = null;
        this._autoScrollSpeed = 0;
        this._tooltipEl = null;
        this._tooltipTaskId = null;
    }

    /**
     * @param {Object} opts
     * @param {Function} opts.onTaskClick - Called when a task bar/milestone is clicked
     * @param {Function} opts.onUpdate - Called after drag/resize completes
     * @param {Function} opts.getColWidth - Returns pixel width of one day column
     * @param {Function} opts.getTimelineStart - Returns the timeline start Date
     */
    init(opts) {
        this._container = document.getElementById('ganttContainer');
        if (!this._container) return;

        this._onTaskClick = opts.onTaskClick;
        this._onTaskDblClick = opts.onTaskDblClick;
        this._onUpdate = opts.onUpdate;
        /* Appele juste avant l'ecriture d'un glisser horizontal : app.js y
           releve les conflits d'avant (voir onUpdate). */
        this._avantEcriture = opts.avantEcriture || null;
        /* (details) → Promise<boolean> : demande, avant d'ecrire un glisser
           qui romprait un lien, s'il faut continuer (app.js). */
        this._confirmerRuptureLien = opts.confirmerRuptureLien || null;
        this._onPinchZoom = opts.onPinchZoom || null;
        this._zoomColWidthFn = opts.getColWidth;
        this._zoomLevelFn = opts.getZoomLevel || null;
        this._timelineStartFn = opts.getTimelineStart;
        this._positionToDateFn = opts.positionToDate;
        this._minBarWidthFn = opts.getMinBarWidth || null;

        // Delegate click events
        this._container.addEventListener('click', (e) => this._handleClick(e));
        this._container.addEventListener('dblclick', (e) => this._handleDblClick(e));

        // Delegate mousedown for drag/resize
        this._container.addEventListener('mousedown', (e) => this._handleMouseDown(e));

        // Global mouse events for dragging
        document.addEventListener('mousemove', (e) => this._handleMouseMove(e));
        document.addEventListener('mouseup', (e) => this._handleMouseUp(e));

        // Touch support
        this._container.addEventListener('touchstart', (e) => this._handleTouchStart(e), { passive: false });
        document.addEventListener('touchmove', (e) => this._handleTouchMove(e), { passive: false });
        document.addEventListener('touchend', (e) => this._handleTouchEnd(e));

        // Hover tooltips
        this._container.addEventListener('mouseover', (e) => this._handleBarMouseOver(e));
        this._container.addEventListener('mouseout', (e) => this._handleBarMouseOut(e));
        this._container.addEventListener('mousemove', (e) => this._handleBarMouseMove(e));
    }

    /* ---- Click ---- */

    /** Identifiant de tache vise par un evenement souris, qu'il porte sur la
     *  barre du Gantt ou sur le nom dans la colonne de gauche. */
    _taskIdFromEvent(e) {
        const bar = e.target.closest('.gantt-bar, .gantt-milestone, .gantt-permit');
        if (bar && bar.dataset.taskId) return bar.dataset.taskId;

        const taskCell = e.target.closest('.task-info');
        if (taskCell) {
            const row = taskCell.closest('.gantt-row');
            if (row && row.dataset.taskId) return row.dataset.taskId;
        }
        return null;
    }

    /* Clic simple = SELECTION, double-clic = ouverture de la fiche.
     *
     * Le clic simple ouvrait auparavant directement la modal d'edition, ce
     * qui contredisait TEST_PLAN.md (§ B5, « double-cliquer sur tache ») et
     * rendait la selection inatteignable depuis le Gantt : la plomberie
     * existait pourtant deja cote app (_toggleTaskSelection, le style
     * .gantt-bar.selected, la touche Suppr qui agit sur la selection), mais
     * rien ne la declenchait ici. */
    _handleClick(e) {
        const taskId = this._taskIdFromEvent(e);
        if (!taskId) return;

        // Don't fire click if we just finished dragging
        if (this._justDragged) {
            this._justDragged = false;
            return;
        }
        if (this._onTaskClick) {
            this._onTaskClick(taskId, { append: e.ctrlKey || e.metaKey });
        }
    }

    _handleDblClick(e) {
        const taskId = this._taskIdFromEvent(e);
        if (!taskId) return;
        if (this._onTaskDblClick) this._onTaskDblClick(taskId);
    }

    /* ---- Drag & Resize (Mouse) ---- */

    _handleMouseDown(e) {
        const handle = e.target.closest('.gantt-bar-handle');
        const bar = e.target.closest('.gantt-bar:not(.phase-bar)');
        const milestone = e.target.closest('.gantt-milestone');
        const permit = e.target.closest('.gantt-permit');

        if (!handle && !bar && !milestone && !permit) return;
        if (bar && bar.classList.contains('phase-bar')) return;

        const targetBar = permit || milestone || (handle ? handle.closest('.gantt-bar') : bar);
        if (!targetBar || !targetBar.dataset.taskId) return;

        // Bloc drag/resize pour les lecteurs — les clics simples restent autorisés
        if (!store.canEdit() && (handle || e.buttons !== 0)) {
            // Only block actual drag attempts (handle = resize, or any non-left click)
            if (handle) return;
        }

        e.preventDefault();

        const task = store.getTask(targetBar.dataset.taskId);
        if (!task) return;

        const isMilestone = !!milestone;
        const isPermit = !!permit;
        const isLeftHandle = !isMilestone && !isPermit && handle && handle.classList.contains('gantt-bar-handle-left');
        const isRightHandle = !isMilestone && !isPermit && handle && handle.classList.contains('gantt-bar-handle-right');

        // Get the source row for vertical drag
        const sourceRow = targetBar.closest('.gantt-row');
        const wrapper = this._container.closest('.gantt-wrapper');

        // Lecture seule : pas de drag/resize
        if (!store.canEdit()) return;

        /* DATES REELLES : le debut d'une tache COMMENCEE est un fait, et la
           fin d'une tache FINIE aussi. Le moteur les ancre
           (_computeConstrainedDates) ; le glisser ne doit pas faire mine de
           les deplacer. Une tache commencee ne se deplace plus et son bord
           gauche ne se tire plus — tire, il raccourcissait la tache, le
           moteur la remettant a son Debut reel avec la duree tiree ; seule
           sa fin se tire, tant qu'elle n'est pas finie. FIGEE : la barre ne
           suit pas la souris horizontalement, et le lacher n'ecrit rien,
           sans instantane. Le deplacement VERTICAL (reordonner) reste. */
        const modeGlisser = isLeftHandle ? 'resize-left' : (isRightHandle ? 'resize-right' : 'move');
        const reel = datesReellesDe(task);
        const fige = !!reel.debut && (modeGlisser !== 'resize-right' || !!reel.fin);

        this._isDragging = true;
        this._justDragged = false;
        this._dragData = {
            fige,
            taskId: task.id,
            bar: targetBar,
            isMilestone: isMilestone,
            mode: isLeftHandle ? 'resize-left' : (isRightHandle ? 'resize-right' : 'move'),
            startX: e.clientX,
            startY: e.clientY,
            origLeft: parseFloat(targetBar.style.left),
            origWidth: isMilestone ? 0 : parseFloat(targetBar.style.width),
            origStartDate: task.startDate,
            origEndDate: task.endDate,
            origParentId: task.parentId,
            sourceRow: sourceRow,
            wrapper: wrapper,
            origScrollLeft: wrapper ? wrapper.scrollLeft : 0,
            lastDx: 0,
            lastMouseX: e.clientX,
            lastMouseY: e.clientY,
            moved: false,
            verticalMove: false,
            dropTarget: null,
        };

        targetBar.style.opacity = '0.8';
        targetBar.style.zIndex = '10';
        document.body.style.cursor = this._dragData.mode === 'move' ? 'grabbing' : 'ew-resize';
        document.body.style.userSelect = 'none';
    }

    _handleMouseMove(e) {
        if (!this._isDragging || !this._dragData) return;

        const dx = e.clientX - this._dragData.startX;
        const dy = e.clientY - this._dragData.startY;
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3 && !this._dragData.moved) return;

        this._dragData.moved = true;
        this._justDragged = true;
        this._dragData.lastDx = dx;
        this._dragData.lastMouseX = e.clientX;
        this._dragData.lastMouseY = e.clientY;

        this._applyDrag(dx);

        // Update tooltip for resize modes
        if (this._dragData.mode === 'resize-left' || this._dragData.mode === 'resize-right') {
            this._updateResizeTooltip(e);
        }

        // Vertical drag for move mode
        if (this._dragData.mode === 'move') {
            this._updateVerticalDrag(e);
        }

        // Auto-scroll when near edges
        this._updateAutoScroll(e);
    }

    _handleMouseUp(e) {
        if (!this._isDragging) return;
        this._finishDrag();
    }

    /* ---- Touch Support ---- */

    _handleTouchStart(e) {
        // Pinch-to-zoom: 2 fingers
        if (e.touches.length === 2) {
            e.preventDefault();
            this._pinchStartDist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            this._pinching = true;
            return;
        }
        const touch = e.touches[0];
        const fakeEvent = { clientX: touch.clientX, clientY: touch.clientY, target: e.target, preventDefault: () => e.preventDefault() };
        this._handleMouseDown(fakeEvent);
    }

    _handleTouchMove(e) {
        // Pinch-to-zoom handling
        if (this._pinching && e.touches.length === 2) {
            e.preventDefault();
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            const ratio = dist / this._pinchStartDist;
            if (ratio > 1.3 && !this._pinchFired) {
                this._pinchFired = true;
                if (this._onPinchZoom) this._onPinchZoom('in');
            } else if (ratio < 0.7 && !this._pinchFired) {
                this._pinchFired = true;
                if (this._onPinchZoom) this._onPinchZoom('out');
            }
            return;
        }
        if (!this._isDragging) return;
        e.preventDefault();
        const touch = e.touches[0];
        this._handleMouseMove({ clientX: touch.clientX, clientY: touch.clientY });
    }

    _handleTouchEnd() {
        if (this._pinching) {
            this._pinching = false;
            this._pinchFired = false;
            this._pinchStartDist = 0;
            return;
        }
        if (!this._isDragging) return;
        this._finishDrag();
    }

    /* ---- Drag Logic ---- */

    _applyDrag(dx) {
        const d = this._dragData;
        if (d.fige) return;   // tache commencee : voir _handleMouseDown
        const colWidth = this._zoomColWidthFn();
        // Account for wrapper scroll delta so the bar tracks the cursor
        const scrollDelta = d.wrapper ? d.wrapper.scrollLeft - d.origScrollLeft : 0;
        const totalDx = dx + scrollDelta;

        // Minimum bar width: 1 day in pixels
        // In day/week views colWidth already represents 1 day.
        // In month/quarter views colWidth is a full month, so use ~1/28.
        const minWidth = this._minBarWidthFn ? this._minBarWidthFn() : colWidth;

        // Snap to day gridlines in day/week views for precise positioning
        const zoomLevel = this._zoomLevelFn ? this._zoomLevelFn() : null;
        const snap = (zoomLevel === 'day' || zoomLevel === 'week');

        if (d.mode === 'move') {
            let newLeft = d.origLeft + totalDx;
            if (snap) newLeft = Math.round(newLeft / colWidth) * colWidth;
            d.bar.style.left = newLeft + 'px';
        } else if (d.mode === 'resize-left') {
            let newLeft = d.origLeft + totalDx;
            if (snap) newLeft = Math.round(newLeft / colWidth) * colWidth;
            const newWidth = d.origLeft + d.origWidth - newLeft;
            if (newWidth >= minWidth) {
                d.bar.style.left = newLeft + 'px';
                d.bar.style.width = newWidth + 'px';
            }
        } else if (d.mode === 'resize-right') {
            let rawRight = d.origLeft + d.origWidth + totalDx;
            if (snap) rawRight = Math.round(rawRight / colWidth) * colWidth;
            const newWidth = rawRight - d.origLeft;
            if (newWidth >= minWidth) {
                d.bar.style.width = newWidth + 'px';
            }
        }
    }

    /* ---- Auto-Scroll ---- */

    _updateAutoScroll(e) {
        const d = this._dragData;
        if (!d || !d.wrapper) return;

        const rect = d.wrapper.getBoundingClientRect();
        const mouseX = e.clientX;
        let speed = 0;

        if (mouseX < rect.left + AUTO_SCROLL_EDGE) {
            // Near left edge — scroll left
            const distance = rect.left + AUTO_SCROLL_EDGE - mouseX;
            speed = -Math.ceil((distance / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX_SPEED);
        } else if (mouseX > rect.right - AUTO_SCROLL_EDGE) {
            // Near right edge — scroll right
            const distance = mouseX - (rect.right - AUTO_SCROLL_EDGE);
            speed = Math.ceil((distance / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX_SPEED);
        }

        if (speed !== 0) {
            this._autoScrollSpeed = speed;
            if (!this._autoScrollRAF) {
                this._autoScrollLoop();
            }
        } else {
            this._stopAutoScroll();
        }
    }

    _autoScrollLoop() {
        const d = this._dragData;
        if (!d || !d.wrapper || !this._autoScrollSpeed) {
            this._stopAutoScroll();
            return;
        }

        d.wrapper.scrollLeft += this._autoScrollSpeed;

        // Re-apply drag to update bar position with new scroll offset
        this._applyDrag(d.lastDx);

        // Update tooltip content (date changed due to scroll)
        if (d.mode === 'resize-left' || d.mode === 'resize-right') {
            this._updateResizeTooltip({
                clientX: d.lastMouseX,
                clientY: d.lastMouseY,
            });
        }

        this._autoScrollRAF = requestAnimationFrame(() => this._autoScrollLoop());
    }

    _stopAutoScroll() {
        if (this._autoScrollRAF) {
            cancelAnimationFrame(this._autoScrollRAF);
            this._autoScrollRAF = null;
        }
        this._autoScrollSpeed = 0;
    }

    /* ---- Hover Tooltips ---- */

    _handleBarMouseOver(e) {
        if (this._isDragging) return;
        const bar = e.target.closest('.gantt-bar, .gantt-milestone, .gantt-permit');
        if (!bar) return;
        const taskId = bar.dataset.taskId;
        if (!taskId || taskId === this._tooltipTaskId) return;
        this._tooltipTaskId = taskId;
        const task = store.getTask(taskId);
        if (task) this._showHoverTooltip(task, e);
    }

    _handleBarMouseOut(e) {
        const bar = e.target.closest('.gantt-bar, .gantt-milestone, .gantt-permit');
        if (!bar) return;
        if (!bar.contains(e.relatedTarget)) {
            this._tooltipTaskId = null;
            this._hideHoverTooltip();
        }
    }

    _handleBarMouseMove(e) {
        if (this._tooltipEl) this._positionHoverTooltip(e.clientX, e.clientY);
    }

    _showHoverTooltip(task, e) {
        this._hideHoverTooltip();
        const el = document.createElement('div');
        el.className = 'gantt-hover-tooltip';
        el.innerHTML = this._buildTooltipHTML(task);
        document.body.appendChild(el);
        this._tooltipEl = el;
        this._positionHoverTooltip(e.clientX, e.clientY);
        requestAnimationFrame(() => el.classList.add('visible'));
    }

    _hideHoverTooltip() {
        if (this._tooltipEl) {
            this._tooltipEl.remove();
            this._tooltipEl = null;
        }
        this._tooltipTaskId = null;
    }

    _positionHoverTooltip(x, y) {
        if (!this._tooltipEl) return;
        const margin = 14;
        const el = this._tooltipEl;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const rect = el.getBoundingClientRect();
        let left = x + margin;
        let top = y - rect.height / 2;
        if (left + rect.width > vw - 8) left = x - rect.width - margin;
        if (top < 8) top = 8;
        if (top + rect.height > vh - 8) top = vh - rect.height - 8;
        el.style.left = left + 'px';
        el.style.top = top + 'px';
    }

    _buildTooltipHTML(task) {
        const resources = store.getResources();
        const assigneeNames = (task.assignees || [])
            .map(id => resources.find(r => r.id === id))
            .filter(Boolean)
            .map(r => r.name);

        const fmt = (iso) => iso ? formatDateDisplay(iso) : '\u2014';

        const dot = `<span class="gtt-dot" style="background:${escapeHtml(task.color || '#6366F1')}"></span>`;
        let html = `<div class="gtt-header">${dot}<span class="gtt-title">${escapeHtml(task.name)}</span></div>`;
        html += `<div class="gtt-body">`;

        if (task.isMilestone) {
            html += `<div class="gtt-row"><span class="gtt-icon">\ud83d\udcc5</span><span>${fmt(task.startDate)}</span></div>`;
            const franchi = task.progress >= 100;
            const statusColor = franchi ? '#10B981' : '#F59E0B';
            const statusIcon  = franchi ? '✓' : '○';
            const statusLabel = franchi ? t('gantt.milestone.reached') : t('gantt.milestone.pending');
            html += `<div class="gtt-row"><span class="gtt-icon" style="color:${statusColor};font-weight:700;">${statusIcon}</span><span style="color:${statusColor};font-weight:600;">${statusLabel}</span></div>`;
        } else if (task.isPermit) {
            html += `<div class="gtt-row"><span class="gtt-icon">\ud83d\udcc5</span><span>${fmt(task.depositDate || task.startDate)} \u2192 ${fmt(task.decisionDate || task.endDate)}</span></div>`;
            /* Un statut hors liste vient tel quel de la base (texte libre) :
               t() renvoyait alors la cle brute, statut compris, sans
               l'echapper. Comme sur la carte des permis : libelle traduit
               pour un statut connu, texte echappe sinon. */
            if (task.permitStatus) html += `<div class="gtt-row"><span class="gtt-icon">\ud83c\udff7</span><span>${PERMIT_STATUSES[task.permitStatus] ? t(`permit.status.${task.permitStatus}`) : escapeHtml(task.permitStatus)}</span></div>`;
            if (task.permitDossier) html += `<div class="gtt-row"><span class="gtt-icon">\ud83d\udccb</span><span>N\u00b0 ${escapeHtml(task.permitDossier)}</span></div>`;
        } else {
            html += `<div class="gtt-row"><span class="gtt-icon">\ud83d\udcc5</span><span>${fmt(task.startDate)} \u2192 ${fmt(task.endDate)}</span></div>`;
            const dur = (task.startDate && task.endDate)
                ? Math.round((parseISO(task.endDate) - parseISO(task.startDate)) / 86400000) + 1
                : null;
            if (dur !== null) html += `<div class="gtt-row"><span class="gtt-icon">\u23f1</span><span>${t(dur > 1 ? 'task.meta.days' : 'task.meta.day', { n: dur })}</span></div>`;
            if (typeof task.progress === 'number') {
                const pct = task.progress;
                const bar = `<span class="gtt-progress-bar"><span class="gtt-progress-fill" style="width:${pct}%"></span></span>`;
                html += `<div class="gtt-row"><span class="gtt-icon">\ud83d\udcca</span>${bar}<span class="gtt-progress-label">${pct}%</span></div>`;
            }
        }

        // Dates réelles (règle unique) : « Réel : début → fin », « — » tant que non finie
        if (!task.isPhase) {
            const reel = datesReellesDe(task);
            if (reel.debut) {
                html += `<div class="gtt-row gtt-reel"><span class="gtt-icon">\u25b6</span><span>${escapeHtml(t('gantt.reel', { debut: fmt(reel.debut), fin: fmt(reel.fin) }))}</span></div>`;
            }
        }

        // Date constraint: the same line as the marker's name (libelleContrainte)
        const contrainte = contrainteDe(task);
        if (contrainte) {
            html += `<div class="gtt-row gtt-contrainte"><span class="gtt-icon">\u23f8</span><span>${escapeHtml(libelleContrainte(contrainte))}</span></div>`;
        }

        if (assigneeNames.length > 0) {
            html += `<div class="gtt-row"><span class="gtt-icon">\ud83d\udc64</span><span>${escapeHtml(assigneeNames.join(', '))}</span></div>`;
        }

        // Baseline section — shown whenever a baseline is active (independent of showBaseline toggle)
        const baseline = store.getActiveBaseline();
        if (baseline) {
            const blTask = baseline.tasks.find(t => t.id === task.id);
            if (blTask) {
                const variance = task.isMilestone
                    ? Math.round((parseISO(task.startDate) - parseISO(blTask.startDate)) / 86400000)
                    : Math.round((parseISO(task.endDate) - parseISO(blTask.endDate)) / 86400000);
                const varColor = variance > 0 ? '#FCA5A5' : variance < 0 ? '#6EE7B7' : '#94A3B8';
                const varBg = variance > 0 ? 'rgba(239,68,68,.15)' : variance < 0 ? 'rgba(16,185,129,.15)' : 'rgba(148,163,184,.1)';
                const varLabel = variance > 0 ? t('baseline.late', { variance }) : variance < 0 ? t('baseline.early', { variance: Math.abs(variance) }) : t('baseline.onTime');
                html += `<div class="gtt-sep"></div>`;
                html += `<div class="gtt-bl-title">${escapeHtml(baseline.name)}</div>`;
                if (task.isMilestone) {
                    html += `<div class="gtt-row"><span class="gtt-icon">◈</span><span style="color:#94A3B8">${fmt(blTask.startDate)}</span></div>`;
                } else {
                    html += `<div class="gtt-row"><span class="gtt-icon">◈</span><span style="color:#94A3B8">${fmt(blTask.startDate)} → ${fmt(blTask.endDate)}</span></div>`;
                }
                html += `<div class="gtt-row"><span class="gtt-bl-variance" style="background:${varBg};color:${varColor}">${varLabel}</span></div>`;
            }
        }

        html += `</div>`;
        return html;
    }

    /* ---- Resize Tooltip ---- */

    _updateResizeTooltip(e) {
        const d = this._dragData;
        const newLeft = parseFloat(d.bar.style.left);
        const newWidth = parseFloat(d.bar.style.width);

        let dateStr;
        if (d.mode === 'resize-left') {
            dateStr = _formatDateFR(this._positionToDateFn(newLeft));
        } else {
            const rightEdge = newLeft + newWidth;
            // Bar right edge = _dateToPosition(endDate + 1), so subtract 1 day
            dateStr = _formatDateFR(addDays(this._positionToDateFn(rightEdge), -1));
        }

        if (!this._tooltip) {
            this._tooltip = document.createElement('div');
            this._tooltip.className = 'gantt-drag-tooltip';
            document.body.appendChild(this._tooltip);
        }

        this._tooltip.textContent = dateStr;
        this._tooltip.style.left = (e.clientX + 12) + 'px';
        this._tooltip.style.top = (e.clientY - 32) + 'px';
    }

    _removeTooltip() {
        if (this._tooltip) {
            this._tooltip.remove();
            this._tooltip = null;
        }
    }

    /* ---- Vertical Drag & Drop ---- */

    _updateVerticalDrag(e) {
        const d = this._dragData;
        const dy = Math.abs(e.clientY - d.startY);

        // Only activate vertical mode after sufficient vertical movement
        if (dy < 15) {
            this._removeDropIndicator();
            d.verticalMove = false;
            d.dropTarget = null;
            return;
        }

        d.verticalMove = true;

        // Find which row the mouse is over
        const rows = this._container.querySelectorAll('.gantt-row');
        let targetRow = null;
        let insertPosition = null; // 'before', 'inside', 'after'

        for (const row of rows) {
            if (row.style.display === 'none') continue;
            const rowId = row.dataset.taskId;
            if (rowId === d.taskId) continue; // skip self

            const rect = row.getBoundingClientRect();
            if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
                const rowTask = store.getTask(rowId);
                if (!rowTask) continue;

                // Determine drop zone: top third = before, middle = inside (if phase), bottom third = after
                const third = rect.height / 3;
                if (rowTask.isPhase) {
                    if (e.clientY < rect.top + third) {
                        insertPosition = 'before';
                    } else if (e.clientY > rect.bottom - third) {
                        insertPosition = 'after';
                    } else {
                        insertPosition = 'inside';
                    }
                } else {
                    if (e.clientY < rect.top + rect.height / 2) {
                        insertPosition = 'before';
                    } else {
                        insertPosition = 'after';
                    }
                }
                targetRow = row;
                break;
            }
        }

        if (targetRow) {
            d.dropTarget = { rowId: targetRow.dataset.taskId, position: insertPosition };
            this._showDropIndicator(targetRow, insertPosition);
        } else {
            d.dropTarget = null;
            this._removeDropIndicator();
        }
    }

    _showDropIndicator(targetRow, position) {
        if (!this._dropIndicator) {
            this._dropIndicator = document.createElement('div');
            this._dropIndicator.className = 'gantt-drop-indicator';
            document.body.appendChild(this._dropIndicator);
        }

        const rect = targetRow.getBoundingClientRect();
        const indicator = this._dropIndicator;

        if (position === 'inside') {
            // Highlight the whole row
            indicator.style.left = rect.left + 'px';
            indicator.style.top = rect.top + 'px';
            indicator.style.width = rect.width + 'px';
            indicator.style.height = rect.height + 'px';
            indicator.className = 'gantt-drop-indicator inside';
        } else {
            // Show a line above or below
            const y = position === 'before' ? rect.top : rect.bottom;
            indicator.style.left = rect.left + 'px';
            indicator.style.top = (y - 1) + 'px';
            indicator.style.width = rect.width + 'px';
            indicator.style.height = '2px';
            indicator.className = 'gantt-drop-indicator line';
        }
    }

    _removeDropIndicator() {
        if (this._dropIndicator) {
            this._dropIndicator.remove();
            this._dropIndicator = null;
        }
    }

    _applyVerticalDrop() {
        const d = this._dragData;
        if (!d.dropTarget) return;

        const { rowId, position } = d.dropTarget;
        const targetTask = store.getTask(rowId);
        if (!targetTask) return;

        const task = store.getTask(d.taskId);
        if (!task) return;

        // Prevent dropping a phase into itself or its descendants
        if (task.isPhase && this._isDescendant(task.id, rowId)) return;

        let newParentId;
        let newOrder;

        if (position === 'inside' && targetTask.isPhase) {
            // Drop inside a phase
            newParentId = targetTask.id;
            const siblings = store.getChildTasks(targetTask.id);
            newOrder = siblings.length > 0 ? Math.max(...siblings.map(s => s.order)) + 1 : 0;
        } else {
            // Drop before or after a task - adopt its parent
            newParentId = targetTask.parentId;
            const siblings = newParentId
                ? store.getChildTasks(newParentId)
                : store.getTasks().filter(t => !t.parentId);

            const targetOrder = targetTask.order;
            if (position === 'before') {
                newOrder = targetOrder;
                // Shift siblings at or after this order
                siblings.forEach(s => {
                    if (s.id !== d.taskId && s.order >= newOrder) {
                        store.updateTask(s.id, { order: s.order + 1 });
                    }
                });
            } else {
                newOrder = targetOrder + 1;
                siblings.forEach(s => {
                    if (s.id !== d.taskId && s.order > targetOrder) {
                        store.updateTask(s.id, { order: s.order + 1 });
                    }
                });
            }
        }

        // Apply the move
        store.updateTask(d.taskId, {
            parentId: newParentId,
            order: newOrder,
        });
    }

    _isDescendant(ancestorId, taskId) {
        let current = store.getTask(taskId);
        while (current) {
            if (current.id === ancestorId) return true;
            if (!current.parentId) return false;
            current = store.getTask(current.parentId);
        }
        return false;
    }

    /* ---- Finish Drag ---- */

    _finishDrag() {
        const d = this._dragData;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        // Clean up tooltip, drop indicator, auto-scroll
        this._removeTooltip();
        this._removeDropIndicator();
        this._stopAutoScroll();

        if (d && d.bar) {
            d.bar.style.opacity = '';
            d.bar.style.zIndex = '';
        }

        if (d && d.moved) {
            // Handle vertical drop first
            if (d.mode === 'move' && d.verticalMove && d.dropTarget) {
                this._applyVerticalDrop();
                if (this._onUpdate) this._onUpdate();
                this._isDragging = false;
                this._dragData = null;
                return;
            }

            /* Tache figee (commencee, ou finie pour sa fin) : rien a ecrire,
               aucun instantane. */
            if (d.fige) {
                this._isDragging = false;
                this._dragData = null;
                return;
            }

            // Calculate date changes (horizontal)
            const newLeft = parseFloat(d.bar.style.left);

            const updates = {};
            /* Les bords AFFICHES au lacher, pour une tache contrainte
               (contrainteApresDeplacement, plus bas). */
            let debutAffiche, finAffichee;

            if (d.isMilestone) {
                // Milestone: position is left + 8 (centered), startDate = endDate
                debutAffiche = finAffichee = this._positionToDateFn(newLeft + 8);
                const newDate = formatDateISO(debutAffiche);
                updates.startDate = newDate;
                updates.endDate = newDate;
            } else {
                const newWidth = parseFloat(d.bar.style.width);
                const newStart = this._positionToDateFn(newLeft);
                // Bar right edge = _dateToPosition(endDate + 1), so subtract 1 day
                // Add 1px to width to account for sub-pixel rendering or rounding
                const newEnd = addDays(this._positionToDateFn(newLeft + newWidth + 1), -1);
                debutAffiche = newStart;
                finAffichee = newEnd;

                if (d.mode === 'move') {
                    /* Duree OUVREE conservee, comme partout ailleurs.
                     *
                     * On gardait ici l'ecart CALENDAIRE entre debut et fin.
                     * Or la fiche affiche la duree en jours ouvres, la saisie
                     * la preserve (_snapToWorkingDays) et le moteur de liens
                     * la relit sur les dates qu'on vient d'ecrire
                     * (_computeConstrainedDates, store.js). Des qu'un
                     * week-end ou un ferie entrait dans la barre ou en
                     * sortait, la tache perdait ou gagnait des jours : lundi
                     * 8 -> mercredi 10 juin 2026, trois jours ouvres, lachee
                     * le vendredi 12 finissait le dimanche 14, un seul ;
                     * liee, le moteur la ramenait au lundi 8 -> lundi 8
                     * (glisser-duree-ouvree.spec.js).
                     *
                     * Meme compte que le moteur : au moins un jour, la fin
                     * etant comptee depuis le premier jour ouvre a partir du
                     * debut. Le debut, lui, reste la ou la souris l'a lache :
                     * un glisser n'est pas recale (voir updateTask). Vaut
                     * pour toute tache, liee ou non : la duree ne depend pas
                     * des liens. */
                    const cal = store.getCalendar();
                    const duree = Math.max(1, workingDaysBetween(d.origStartDate, d.origEndDate, cal) || 1);
                    updates.startDate = formatDateISO(newStart);
                    updates.endDate = formatDateISO(addWorkingDays(newStart, duree - 1, cal));
                } else if (d.mode === 'resize-left') {
                    updates.startDate = formatDateISO(newStart);
                } else if (d.mode === 'resize-right') {
                    updates.endDate = formatDateISO(newEnd);
                }
            }

            /* Une « Doit commencer le » ou une « Doit finir le » emmene sa
               date (decision 3) : le bout vise prend le bord affiche, ramene
               sur un jour ouvre, et la contrainte le suit. Dates ET
               contrainte partent dans le MEME updateTask : un instantane,
               un Ctrl+Z. Sans contrainte, ou bout vise immobile : null, et
               les dates ci-dessus partent telles quelles. */
            {
                const avant = store.getTask(d.taskId);
                const cal = store.getCalendar();
                const suivie = avant && contrainteApresDeplacement({
                    avant, mode: d.mode, debutAffiche, finAffichee,
                    duree: workingDaysBetween(d.origStartDate, d.origEndDate, cal), cal,
                    placer: (t, getTask) => store.computeConstrainedDatesIn(t, getTask),
                    getTask: (id) => store.getTask(id),
                });
                if (suivie) Object.assign(updates, suivie);
            }

            /* L'ecriture du glisser, telle quelle. Elle peut attendre la
               reponse de la fenetre ci-dessous : rien n'est ecrit avant. */
            const ecrire = () => {
            // Check critical path BEFORE update so we capture pre-change state
            const taskBeforeDrag = store.getTask(d.taskId);
            const criticalIds = (taskBeforeDrag && !taskBeforeDrag.isPhase)
                ? store.getCriticalPath() : [];
            const isOnCriticalPath = criticalIds.includes(d.taskId);

            updates.skipSnap = true;
            if (this._avantEcriture) this._avantEcriture();
            store.updateTask(d.taskId, updates);

            /* Reappliquer les contraintes de la tache DEPLACEE, comme le fait
               deja task-modal.js apres un enregistrement.
               updateTask() propage aux SUCCESSEURS ; personne ne rappelait a
               la tache elle-meme ou ses predecesseurs l'obligent a se tenir.
               La souris pouvait donc creer un ecart que
               applyPredecessorConstraints declare impossible — et que
               propagateDependencies effacerait sans prevenir au premier
               mouvement du predecesseur. L'application enregistrait une
               modification qu'elle ne savait pas conserver.

               Appel INCONDITIONNEL, et non reserve au mode 'move' : un
               resize-left deplace lui aussi le debut, donc viole le meme
               invariant. Sur un resize-right, la fonction sort d'elle-meme
               pour une tache que rien ne contraint par sa FIN — les dates
               calculees egalent les dates courantes, puisque le span est
               relu depuis la tache. Pas pour une tache contrainte par sa
               fin, qui garde la duree tiree :
               une « Doit finir le » (MFO) etiree revient finir a sa date,
               donc son debut recule d'autant ; une « Fin au plus tard le »
               (FNLT) etiree au-dela de sa date fait de meme ; une « Fin au
               plus tot le » (FNET) raccourcie en deca de sa date est
               repoussee jusqu'a elle. Elle sort aussi, en tete, pour toute
               tache sans dependance NI contrainte : le cas courant ne coute
               rien. Une tache contrainte, liee ou non, est replacee sur sa
               contrainte. Pour une « Doit commencer le » ou une « Doit
               finir le » glissee par son bout vise, la contrainte a deja
               suivi la souris (contrainteApresDeplacement, plus haut) : la
               tache est donc placee la ou on l'a lachee. */
            store.applyPredecessorConstraints(d.taskId);

            // Log critical path alert for user-initiated drag changes
            if (isOnCriticalPath && taskBeforeDrag) {
                const typeLabel = taskBeforeDrag.isMilestone ? 'jalon' : 'tâche';
                supabaseStore.logHistory(
                    taskBeforeDrag.projectId,
                    `a déplacé un ${typeLabel} (⚠️ chemin critique)`,
                    taskBeforeDrag.isMilestone ? 'milestone' : 'task',
                    taskBeforeDrag.name
                ).catch(e => syncLog.record('historique : déplacement tâche', e));
            }

            if (this._onUpdate) this._onUpdate();
            };

            /* Fenetre « Rompre un lien ? » (decision 8). Le placement FINAL
               est calcule sans rien ecrire ; s'il rompt un lien entrant qui
               tenait, la question est posee et RIEN n'est ecrit avant la
               reponse : « Annuler » redessine seulement (la barre revient),
               sans instantane ni ecriture ; « Continuer quand meme » ecrit
               exactement comme sans fenetre. L'etat du glisser est remis a
               zero tout de suite : la fenetre peut attendre. */
            const avant = store.getTask(d.taskId);
            const rompus = (this._confirmerRuptureLien && avant)
                ? liensRompusAuLacher({
                    avant, updates,
                    placer: (t, getTask) => store.computeConstrainedDatesIn(t, getTask),
                    getTask: (id) => store.getTask(id),
                    cal: store.getCalendar(),
                })
                : [];
            this._isDragging = false;
            this._dragData = null;
            if (!rompus.length) { ecrire(); return; }

            const focusAvant = document.activeElement;
            this._confirmerRuptureLien({ tache: avant, liens: rompus }).then((continuer) => {
                if (continuer) ecrire();
                else if (this._onUpdate) this._onUpdate();
                if (focusAvant && typeof focusAvant.focus === 'function' && document.contains(focusAvant)) focusAvant.focus();
            });
            return;
        }

        this._isDragging = false;
        this._dragData = null;
    }
}

/* ---- Helper ---- */

function _formatDateFR(date) {
    const d = parseISO(date);
    return d.toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

export const ganttInteractions = new GanttInteractions();
