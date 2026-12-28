/* ========================================
   SUPABASE STORE
   Couche d'accès aux données Supabase
   Mappeurs camelCase (store) ↔ snake_case (Supabase)
   ======================================== */

import { supabase } from './supabase-client.js';
import { auth } from './auth.js';
import { contrainteDe, datesReellesDe, calendrierNormalise, responsableDe, couleurHex,
         statutTache, prioriteTache, zoomProjet, avancementTache } from './utils.js';

/* ---- Mappers Store → Supabase (camelCase → snake_case) ---- */

function projectToRow(p, ownerId) {
    return {
        id:          p.id,
        owner_id:    ownerId,
        name:        p.name,
        description: p.description || '',
        start_date:  p.startDate  || null,
        end_date:    p.endDate    || null,
        budget:      p.budget     || 0,
        budget_used: p.budgetUsed || 0,
        color:       couleurHex(p.color, null),   // migration 043 : #rrggbb ou NULL
        zoom_level:  zoomProjet(p.zoomLevel),       // projects_zoom_level_check
        updated_at:  new Date().toISOString(),
    };
}

function taskToRow(t) {
    /* Contrainte de date (migration 029) : seulement ce que rend
       contrainteDe(), donc le type et la date ensemble, ou aucun des deux.
       Une valeur illisible n'est jamais envoyee : Postgres rejetterait la
       ligne entiere (tache perdue, dates comprises), ou lirait '12/06/2026'
       au 6 decembre (DateStyle « ISO, MDY »). Voir utils.js. */
    const contrainte = contrainteDe(t);
    const reel = datesReellesDe(t);   // migration 030
    return {
        id:                   t.id,
        project_id:           t.projectId,
        parent_id:            t.parentId     || null,
        name:                 t.name,
        description:          t.description  || '',
        start_date:           t.startDate    || null,
        end_date:             t.endDate      || null,
        progress:             avancementTache(t.progress),   // tasks_progress_check : entier de 0 a 100
        priority:             prioriteTache(t.priority),   // tasks_priority_check
        status:               statutTache(t.status),       // tasks_status_check
        color:                couleurHex(t.color),   // migration 043 : #rrggbb seulement
        sort_order:           t.order        ?? 0,
        is_milestone:         t.isMilestone  || false,
        is_phase:             t.isPhase      || false,
        is_permit:            t.isPermit     || false,
        collapsed:            t.collapsed    || false,
        dependencies:         t.dependencies || [],
        fixed_costs:          t.fixedCosts   || [],
        actual_cost:          typeof t.actualCost === 'number' ? t.actualCost : null,
        constraint_type:      contrainte ? contrainte.type : null,   // migration 029
        constraint_date:      contrainte ? contrainte.date : null,
        actual_start:         reel.debut,   // migration 030
        actual_finish:        reel.fin,
        responsable:          responsableDe(t),   // migration 038 (OBS)
        // Permit fields
        /* CORRECTIF : n° de dossier, commune et service instructeur sont
           lus sous les noms qu'emploient la fiche (task-modal.js,
           _getPermitData / _fillPermitFields), le Gantt et son infobulle :
           permitDossier, permitCommune, permitService. Ils etaient lus ici
           sous dossierNumber, commune et serviceInstructeur, que personne
           n'ecrit : la ligne partait avec ces trois colonnes a null, et le
           rechargement rendait des champs vides. Meme nom dans rowToTask
           ci-dessous ; un seul nom par champ, partout. */
        permit_type:              t.permitType              || null,
        permit_status:            t.permitStatus            || null,
        dossier_number:           t.permitDossier           || null,
        commune:                  t.permitCommune           || null,
        service_instructeur:      t.permitService           || null,
        abf_sector:               t.abfSector               || false,
        deposit_date:             t.depositDate             || null,
        completeness_date:        t.completenessDate        || null,
        decision_date:            t.decisionDate            || null,
        updated_at:               new Date().toISOString(),
    };
}

function resourceToRow(r) {
    /* CORRECTIF : rateType, dailyRate et worksWeekends etaient saisis
       dans l'interface et utilises par le calcul de couts, mais JAMAIS
       envoyes en base — les colonnes n'existaient pas. Apres
       rechargement, une ressource a 400 EUR/jour redevenait horaire a
       0 EUR : les budgets etaient silencieusement faux.
       Colonnes ajoutees par la migration 027. */
    return {
        id:             r.id,
        project_id:     r.projectId,
        name:           r.name,
        role:           r.role       || '',
        avatar:         r.avatar     || '',
        color:          couleurHex(r.color),   // migration 043 : #rrggbb seulement
        hourly_rate:    r.hourlyRate || 0,
        rate_type:      r.rateType === 'daily' ? 'daily' : 'hourly',
        daily_rate:     r.dailyRate  || 0,
        works_weekends: Boolean(r.worksWeekends),
    };
}

/* ---- Mappers Supabase → Store (snake_case → camelCase) ---- */

function rowToProject(row) {
    return {
        id:              row.id,
        name:            row.name,
        description:     row.description || '',
        startDate:       row.start_date  || '',
        endDate:         row.end_date    || '',
        budget:          parseFloat(row.budget)      || 0,
        budgetUsed:      parseFloat(row.budget_used) || 0,
        color:           row.color      || null,
        zoomLevel:       row.zoom_level || 'week',
        resourceIds:     [],
        activeBaselineId: row.active_baseline_id || null,
        statusDate:      row.status_date || null,   // migration 028
        deadline:        row.deadline    || null,   // migration 028
        calendar:        calendrierNormalise(row.calendar),   // migration 031
        createdAt:       row.created_at,
        updatedAt:       row.updated_at,
        _role:           row._role || 'owner', // rôle de l'utilisateur courant
    };
}

function rowToTask(row) {
    return {
        id:           row.id,
        projectId:    row.project_id,
        parentId:     row.parent_id   || null,
        name:         row.name,
        description:  row.description || '',
        startDate:    row.start_date  || '',
        endDate:      row.end_date    || '',
        progress:     row.progress    ?? 0,
        priority:     row.priority    || 'medium',
        status:       row.status      || 'todo',
        color:        row.color       || '#6366F1',
        order:        row.sort_order  ?? 0,
        isMilestone:  row.is_milestone || false,
        isPhase:      row.is_phase     || false,
        isPermit:     row.is_permit    || false,
        collapsed:    row.collapsed    || false,
        dependencies: row.dependencies || [],
        fixedCosts:   row.fixed_costs  || [],
        actualCost:   typeof row.actual_cost === 'number' ? row.actual_cost : null,
        constraintType: row.constraint_type || null,   // migration 029
        constraintDate: row.constraint_date || null,
        actualStart:  row.actual_start  || null,   // migration 030
        actualFinish: row.actual_finish || null,
        responsable:  row.responsable   || null,   // migration 038 (OBS)
        assignees:    [],   // rechargé séparément via task_assignees
        assignee:     null,
        // Permit fields
        permitType:          row.permit_type          || '',
        permitStatus:        row.permit_status        || '',
        permitDossier:       row.dossier_number       || '',   // voir taskToRow
        permitCommune:       row.commune              || '',
        permitService:       row.service_instructeur  || '',
        abfSector:           row.abf_sector           || false,
        depositDate:         row.deposit_date         || '',
        completenessDate:    row.completeness_date    || '',
        decisionDate:        row.decision_date        || '',
        createdAt:           row.created_at,
        updatedAt:           row.updated_at,
    };
}

function rowToResource(row) {
    return {
        id:            row.id,
        projectId:     row.project_id,
        name:          row.name,
        role:          row.role       || '',
        avatar:        row.avatar     || '',
        color:         row.color      || '#6366F1',
        hourlyRate:    parseFloat(row.hourly_rate) || 0,
        rateType:      row.rate_type === 'daily' ? 'daily' : 'hourly',
        dailyRate:     parseFloat(row.daily_rate) || 0,
        worksWeekends: Boolean(row.works_weekends),
    };
}

function rowToBaseline(row) {
    return {
        id:        row.id,
        projectId: row.project_id,
        name:      row.name,
        tasks:     row.tasks_snapshot || [],
        createdAt: row.created_at,
    };
}

/* ---- Supabase Store API ---- */

/* ---- Ecritures en vol, par entite et par id ----
   Le garde-fou des projets (store.js, _projectWrites), pour les taches et
   les ressources : une ecriture qui DEPEND d'une ligne attend que les
   ecritures encore en vol de cette ligne soient reglees.
   - deleteTask() / deleteResource() : upsert* est un UPSERT ; une
     creation arrivee APRES la suppression recreerait la ligne, et la
     tache supprimee reviendrait au rechargement
     (tache-supprimee-pendant-creation.spec.js).
   - linkResourceToProject() et syncTaskAssignees() : project_resources
     et task_assignees referencent resources(id) (et tasks(id)) ; un lien
     arrive AVANT sa ressource est refuse par la cle etrangere. La fenetre
     de ressource n'attend pas sa creation, et un import qui l'emprunte
     aussitot perdait son rattachement
     (ressource-empruntee-en-vol.spec.js).
   Place ici, au plus bas, pour couvrir tous les appelants, y compris ceux
   qui n'attendent pas leur ecriture. Les promesses suivies avalent les
   erreurs : un echec reseau ne doit ni bloquer l'ecriture qui attend ni
   devenir un rejet non gere. */
const _ecrituresTache = new Map();
const _ecrituresRessource = new Map();

function enregistrerEcriture(carte, id, ecriture) {
    const reglee = Promise.allSettled([carte.get(id), ecriture]).then(() => {});
    carte.set(id, reglee);
    reglee.then(() => { if (carte.get(id) === reglee) carte.delete(id); });
}

/** Rend la main une fois reglees les ecritures en vol des ids donnes. */
function attendreEcrituresEnVol(carte, ids) {
    return Promise.all(ids.map(id => carte.get(id)).filter(Boolean));
}

export const supabaseStore = {

    /* ---- PROJECTS ---- */

    async getProjects() {
        const user = await auth.getUser();
        if (!user) return [];

        // Récupérer tous les projets où l'utilisateur est membre
        const { data, error } = await supabase
            .from('project_members')
            .select(`
                role,
                projects (*)
            `)
            .eq('user_id', user.id);

        if (error) {
            console.error('[supabaseStore] getProjects:', error);
            return [];
        }
        return (data || []).map(row => ({
            ...rowToProject(row.projects),
            _role: row.role,
        }));
    },

    async upsertProject(project, ownerId) {
        const row = projectToRow(project, ownerId);
        const { error } = await supabase.rpc('upsert_project', {
            p_id:          row.id,
            p_owner_id:    row.owner_id,
            p_name:        row.name,
            p_description: row.description || '',
            p_start_date:  row.start_date  || null,
            p_end_date:    row.end_date    || null,
            p_budget:      row.budget      || 0,
            p_budget_used: row.budget_used || 0,
            p_color:       row.color       || null,
            p_zoom_level:  row.zoom_level  || 'week',
            /* Le calendrier part AVEC le projet, dans la meme transaction
               (migration 036). Il partait avant dans un second appel
               (PATCH) : creation non atomique, et un aller-retour de plus
               avant que l'utilisateur voie son projet. NULL : la RPC laisse
               le calendrier tel quel (a la creation, le defaut de colonne). */
            p_calendar:    project.calendar ? calendrierNormalise(project.calendar) : null,
        });
        if (error) {
            console.error('[supabaseStore] upsertProject:', error);
            throw error;
        }
    },

    async addProjectMember(projectId, userId, role = 'owner') {
        const { error } = await supabase
            .from('project_members')
            .upsert({ project_id: projectId, user_id: userId, role, joined_at: new Date().toISOString() });
        if (error) {
            console.error('[supabaseStore] addProjectMember:', error);
            throw error;
        }
    },

    async deleteProject(projectId) {
        const { error } = await supabase.rpc('delete_project', {
            p_project_id: projectId,
        });
        if (error) {
            console.error('[supabaseStore] deleteProject:', error);
            throw error;
        }
    },

    /* ---- TASKS ---- */

    async getTasks(projectId) {
        const { data, error } = await supabase
            .from('tasks')
            .select('*')
            .eq('project_id', projectId)
            .order('sort_order', { ascending: true });

        if (error) {
            console.error('[supabaseStore] getTasks:', error);
            return [];
        }
        const tasks = (data || []).map(rowToTask);

        // Charger les assignees pour toutes les tâches en une requête
        const taskIds = tasks.map(t => t.id);
        if (taskIds.length) {
            const { data: assignees } = await supabase
                .from('task_assignees')
                .select('task_id, resource_id')
                .in('task_id', taskIds);

            (assignees || []).forEach(a => {
                const task = tasks.find(t => t.id === a.task_id);
                if (task) {
                    task.assignees.push(a.resource_id);
                    task.assignee = task.assignees[0] || null;
                }
            });
        }
        return tasks;
    },

    async upsertTask(task) {
        /* La ligne est figee a l'appel. La requete devient une promesse
           unique : une requete Supabase part a chaque attente, et
           l'attendre deux fois l'enverrait deux fois. */
        const ligne = taskToRow(task);
        /* tasks.parent_id reference tasks(id) : une sous-tache arrivee avant
           sa phase serait refusee. Attendre d'abord les ecritures de la
           phase encore en vol (voir plus haut ; sous-tache-avant-phase.spec.js).
           Elles sont lues A L'APPEL, avant que celle-ci ne s'enregistre :
           chaque ecriture n'attend que des ecritures plus anciennes, si bien
           qu'une boucle de parents ne peut pas les faire s'attendre l'une
           l'autre. */
        const phaseEnVol = task.parentId ? attendreEcrituresEnVol(_ecrituresTache, [task.parentId]) : null;
        const ecriture = (async () => {
            if (phaseEnVol) await phaseEnVol;
            return supabase.from('tasks').upsert(ligne);
        })();
        enregistrerEcriture(_ecrituresTache, task.id, ecriture);
        const { error } = await ecriture;
        if (error) {
            console.error('[supabaseStore] upsertTask:', error);
            throw error;
        }
    },

    async deleteTask(taskId) {
        // Attendre les ecritures de cette tache encore en vol (voir plus haut).
        await attendreEcrituresEnVol(_ecrituresTache, [taskId]);
        const { error } = await supabase
            .from('tasks')
            .delete()
            .eq('id', taskId);
        if (error) {
            console.error('[supabaseStore] deleteTask:', error);
            throw error;
        }
    },

    async syncTaskAssignees(taskId, assigneeIds) {
        /* task_assignees reference la tache et chaque ressource : attendre
           leurs ecritures encore en vol (voir plus haut). */
        await attendreEcrituresEnVol(_ecrituresTache, [taskId]);
        await attendreEcrituresEnVol(_ecrituresRessource, assigneeIds);
        // Supprimer les anciens, insérer les nouveaux
        const { error: errSuppr } = await supabase.from('task_assignees').delete().eq('task_id', taskId);
        if (errSuppr) {
            console.error('[supabaseStore] syncTaskAssignees (suppression):', errSuppr);
            throw errSuppr;
        }
        if (assigneeIds.length) {
            const rows = assigneeIds.map(rid => ({ task_id: taskId, resource_id: rid }));
            const { error } = await supabase.from('task_assignees').insert(rows);
            if (error) {
                console.error('[supabaseStore] syncTaskAssignees:', error);
                throw error;
            }
        }
    },

    /* ---- RESOURCES ---- */

    async getAllResources(userId) {
        // userId optionnel : évite un appel auth.getUser() concurrent
        const uid = userId || (await auth.getUser())?.id;
        if (!uid) return [];
        const { data: members } = await supabase
            .from('project_members')
            .select('project_id')
            .eq('user_id', uid);
        if (!members?.length) return [];
        const projectIds = members.map(m => m.project_id);
        const { data, error } = await supabase
            .from('resources')
            .select('*');
        /* Plus de filtre .in('project_id', ...) : la RLS (migration 027)
           renvoie desormais les ressources des projets dont on est membre
           ET celles PARTAGEES avec eux via project_resources. Filtrer sur
           project_id excluait justement les ressources empruntees. */
        if (error) {
            console.error('[supabaseStore] getAllResources:', error);
            return [];
        }
        return (data || []).map(rowToResource);
    },

    /* ---- Liaison projet <-> ressource (migration 027) ---- */

    /** Rattachements visibles : [{ projectId, resourceId }].
     *  Sans argument, renvoie TOUS les liens (init globale). Avec un
     *  projectId, ne renvoie que les liens de ce projet (chargement d'un
     *  projet a la demande, sans tirer toute la table). */
    async getProjectResourceLinks(projectId = null) {
        let query = supabase.from('project_resources').select('project_id, resource_id');
        if (projectId) query = query.eq('project_id', projectId);
        const { data, error } = await query;
        if (error) {
            console.error('[supabaseStore] getProjectResourceLinks:', error);
            return [];
        }
        return (data || []).map(row => ({
            projectId:  row.project_id,
            resourceId: row.resource_id,
        }));
    },

    /** Rattache une ressource a un projet. Idempotent. */
    async linkResourceToProject(projectId, resourceId) {
        /* project_resources reference la ressource : attendre ses
           ecritures encore en vol (voir plus haut). */
        await attendreEcrituresEnVol(_ecrituresRessource, [resourceId]);
        const { error } = await supabase
            .from('project_resources')
            .upsert({ project_id: projectId, resource_id: resourceId },
                    { onConflict: 'project_id,resource_id' });
        if (error) {
            console.error('[supabaseStore] linkResourceToProject:', error);
            throw error;
        }
    },

    /** Detache une ressource d'un projet. */
    async unlinkResourceFromProject(projectId, resourceId) {
        const { error } = await supabase
            .from('project_resources')
            .delete()
            .eq('project_id', projectId)
            .eq('resource_id', resourceId);
        if (error) {
            console.error('[supabaseStore] unlinkResourceFromProject:', error);
            throw error;
        }
    },

    async getResources(projectId) {
        const { data, error } = await supabase
            .from('resources')
            .select('*')
            .eq('project_id', projectId);
        if (error) {
            console.error('[supabaseStore] getResources:', error);
            return [];
        }
        return (data || []).map(rowToResource);
    },

    async upsertResource(resource) {
        /* Ligne figee a l'appel, requete en promesse unique : meme raison
           qu'upsertTask(). */
        const ligne = resourceToRow(resource);
        const ecriture = (async () => supabase.from('resources').upsert(ligne))();
        enregistrerEcriture(_ecrituresRessource, resource.id, ecriture);
        const { error } = await ecriture;
        if (error) {
            console.error('[supabaseStore] upsertResource:', error);
            throw error;
        }
    },

    async deleteResource(resourceId) {
        // Attendre les ecritures de cette ressource encore en vol (voir plus haut).
        await attendreEcrituresEnVol(_ecrituresRessource, [resourceId]);
        const { error } = await supabase
            .from('resources')
            .delete()
            .eq('id', resourceId);
        if (error) {
            console.error('[supabaseStore] deleteResource:', error);
            throw error;
        }
    },

    /* ---- BASELINES ---- */

    async getBaselines(projectId) {
        const { data, error } = await supabase
            .from('baselines')
            .select('*')
            .eq('project_id', projectId);
        if (error) {
            console.error('[supabaseStore] getBaselines:', error);
            return [];
        }
        return (data || []).map(rowToBaseline);
    },

    /** Écrit projects.active_baseline_id.
     *
     *  Écriture DIRECTE plutôt que via la RPC upsert_project : celle-ci
     *  prend dix paramètres nommés et n'expose pas cette colonne. L'étendre
     *  imposerait une migration de la fonction, là où la politique
     *  « projects: update if editor » (002_rls_policies.sql:95) autorise
     *  déjà la mise à jour ciblée — et les écritures directes de table sont
     *  la norme ailleurs dans ce fichier.
     *
     *  baselineId peut être null : désactiver une baseline est un geste
     *  légitime, et la colonne est nullable. */
    async setActiveBaseline(projectId, baselineId) {
        const { error } = await supabase
            .from('projects')
            .update({ active_baseline_id: baselineId })
            .eq('id', projectId);
        if (error) {
            console.error('[supabaseStore] setActiveBaseline:', error);
            throw error;
        }
    },

    /** Écrit projects.status_date et projects.deadline (migration 028).
     *
     *  Même chemin que setActiveBaseline(), et pour la même raison : la RPC
     *  upsert_project ne nomme pas ces colonnes. Elle ne les écrase donc
     *  jamais non plus — un renommage du projet ne les efface pas.
     *
     *  Chaque valeur peut être null : vider le champ est un geste
     *  légitime, qui ramène la date d'état au jour même. */
    async setProjectDates(projectId, { statusDate, deadline }) {
        const { error } = await supabase
            .from('projects')
            .update({ status_date: statusDate || null, deadline: deadline || null })
            .eq('id', projectId);
        if (error) {
            console.error('[supabaseStore] setProjectDates:', error);
            throw error;
        }
    },

    /** Ecrit projects.calendar (migration 031), par UPDATE direct comme
     *  setProjectDates : la modification du calendrier SEUL (Parametres),
     *  y compris son retrait (null), que upsert_project ne sait pas faire —
     *  depuis 036, elle ecrit p_calendar avec le projet, mais un NULL y
     *  laisse le calendrier tel quel. */
    async setProjectCalendar(projectId, calendar) {
        const { error } = await supabase
            .from('projects')
            .update({ calendar: calendrierNormalise(calendar) })
            .eq('id', projectId);
        if (error) {
            console.error('[supabaseStore] setProjectCalendar:', error);
            throw error;
        }
    },

    async upsertBaseline(baseline) {
        const user = await auth.getUser();
        const row = {
            id:             baseline.id,
            project_id:     baseline.projectId,
            created_by:     user?.id,
            name:           baseline.name,
            tasks_snapshot: baseline.tasks || [],
        };
        // Use insert vs update separately to avoid upsert RLS issues
        // (PostgREST upsert requires both INSERT + UPDATE policies)
        const { data: existing } = await supabase
            .from('baselines').select('id').eq('id', baseline.id).maybeSingle();
        if (existing) {
            const { error } = await supabase
                .from('baselines')
                .update({ name: row.name, tasks_snapshot: row.tasks_snapshot })
                .eq('id', baseline.id);
            if (error) {
                console.error('[supabaseStore] upsertBaseline update:', error);
                throw error;
            }
        } else {
            const { error } = await supabase.from('baselines').insert(row);
            if (error) {
                console.error('[supabaseStore] upsertBaseline insert:', error);
                throw error;
            }
        }
    },

    /** LÈVE en cas d'échec, contrairement à l'écriture silencieuse d'avant.
     *
     *  Son appelant doit savoir si la ligne est réellement partie : la
     *  contrainte projects_active_baseline_fk étant `on delete set null`,
     *  c'est cette suppression qui met active_baseline_id à NULL, et le
     *  repli n'a de sens que si elle a eu lieu. Le `.catch` que store.js
     *  posait déjà ici ne pouvait jamais se déclencher.
     *
     *  Unique appelant : store.deleteBaseline(). */
    async deleteBaseline(baselineId) {
        const { error } = await supabase
            .from('baselines')
            .delete()
            .eq('id', baselineId);
        if (error) {
            console.error('[supabaseStore] deleteBaseline:', error);
            throw error;
        }
    },

    /* ---- USER SETTINGS ---- */

    async getUserSettings() {
        const { data, error } = await supabase
            .from('user_settings')
            .select('customization')
            .maybeSingle();
        if (error) console.error('[supabaseStore] getUserSettings:', error);
        return data?.customization || {};
    },

    async upsertUserSettings(customization) {
        const { error } = await supabase.rpc('upsert_user_settings', {
            p_customization: customization,
        });
        if (error) {
            console.error('[supabaseStore] upsertUserSettings:', error);
            throw error;
        }
    },

    /* ---- NOTIFICATIONS ---- */

    async getNotifications() {
        const { data, error } = await supabase
            .from('notifications')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50);
        if (error) {
            console.error('[supabaseStore] getNotifications:', error);
            return [];
        }
        return (data || []).map(row => ({
            id:          row.id,
            projectId:   row.project_id,
            actorName:   row.actor_name,
            type:        row.type,
            message:     row.message,
            taskName:    row.task_name,
            readAt:      row.read_at,
            createdAt:   row.created_at,
        }));
    },

    async markNotificationRead(notifId) {
        const { error } = await supabase
            .from('notifications')
            .update({ read_at: new Date().toISOString() })
            .eq('id', notifId);
        if (error) throw error;
    },

    async deleteNotification(notifId) {
        const { error } = await supabase.from('notifications').delete().eq('id', notifId);
        if (error) throw error;
    },

    async notifyTaskDeleted(projectId, taskName) {
        const { error } = await supabase.rpc('notify_task_deleted', {
            p_project_id: projectId,
            p_task_name:  taskName,
        });
        if (error) {
            console.error('[supabaseStore] notifyTaskDeleted:', error);
            throw error;
        }
    },

    async notifyProjectShared(projectId, email, role) {
        const { error } = await supabase.rpc('notify_project_shared', {
            p_project_id: projectId,
            p_email:      email,
            p_role:       role,
        });
        if (error) {
            console.error('[supabaseStore] notifyProjectShared:', error);
            throw error;
        }
    },

    /* ---- PROJECT HISTORY ---- */

    async getProjectHistory(projectId) {
        const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const { data, error } = await supabase
            .from('project_history')
            .select('*')
            .eq('project_id', projectId)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(200);
        if (error) {
            console.error('[supabaseStore] getProjectHistory error:', error);
            return { error };   // return error object so panel can show it
        }
        return (data || []).map(row => ({
            id:         row.id,
            actorName:  row.actor_name,
            action:     row.action,
            entityType: row.entity_type,
            entityName: row.entity_name,
            createdAt:  row.created_at,
        }));
    },

    async logHistory(projectId, action, entityType = null, entityName = null) {
        if (!projectId) return;
        const user = await auth.getUser();
        if (!user) return;

        // Cache actor name for the session to avoid a profile lookup on every call
        if (!this._actorName) {
            const { data: profile } = await supabase
                .from('profiles')
                .select('full_name, email')
                .eq('id', user.id)
                .maybeSingle();
            this._actorName = (profile?.full_name || profile?.email || user.email || 'Quelqu\'un').trim() || 'Quelqu\'un';
        }

        // SECURITY DEFINER RPC bypasses RLS. Depuis la migration 032, la base
        // ne croit plus p_actor_id ni p_actor_name : l'auteur inscrit est
        // l'utilisateur connecte (auth.uid()) et le nom celui de son profil.
        // Les deux arguments restent envoyes pour la signature de la RPC.
        const { error } = await supabase.rpc('log_project_history', {
            p_project_id:  projectId,
            p_actor_id:    user.id,
            p_actor_name:  this._actorName,
            p_action:      action,
            p_entity_type: entityType || null,
            p_entity_name: entityName || null,
        });
        if (error) {
            console.error('[supabaseStore] logHistory:', error);
            throw error;
        }
    },

    async notifyProjectRemoved(projectId, userId, role) {
        const { error } = await supabase.rpc('notify_project_removed', {
            p_project_id: projectId,
            p_user_id:    userId,
            p_role:       role,
        });
        if (error) {
            console.error('[supabaseStore] notifyProjectRemoved error:', error);
            throw error;
        }
    },

    async subscribeToNotifications(callback) {
        // Use a user-specific channel name + explicit filter so the Realtime
        // event is only delivered to the correct recipient (respects RLS).
        const user = await auth.getUser();
        if (!user) return null;
        return supabase
            .channel(`notifications-${user.id}`)
            .on('postgres_changes', {
                event:  'INSERT',
                schema: 'public',
                table:  'notifications',
                filter: `recipient_id=eq.${user.id}`,
            }, (payload) => callback(payload.new))
            .subscribe();
    },
};

/* ---- Ecritures en cours ----
   Chaque appel a la base (lecture ou ecriture) qui rend une promesse est
   compte jusqu'a ce qu'elle se regle. store.ecrituresEnCours() et
   store.attendreEcritures() s'appuient dessus : plusieurs ecritures
   partent en arriere-plan (updateTask, propagateDependencies), et un
   rechargement avant leur fin les perdait (dates-reelles-moteur, runs
   44290728444, 44300290973, 44561118641). */
const _enCours = new Set();
/* Parmi elles, les ECRITURES (tout sauf les get*) : ce sont elles qu'on
   perdrait en quittant la page. Une lecture en cours (notifications…)
   n'avertit pas l'utilisateur. */
const _ecritures = new Set();

function suivre(p, ecriture) {
    if (!p || typeof p.then !== 'function') return p;
    _enCours.add(p);
    if (ecriture) _ecritures.add(p);
    const retirer = () => { _enCours.delete(p); _ecritures.delete(p); };
    p.then(retirer, retirer);
    return p;
}

/** Compte une ecriture jusqu'a son reglement ; la rend telle quelle. */
export function suivreEcriture(p) {
    return suivre(p, true);
}

export function nombreEcrituresEnCours() {
    return _enCours.size;
}

/** Ecritures en base non terminees (lectures exclues). */
export function nombreEcrituresNonEnregistrees() {
    return _ecritures.size;
}

/** Attend que toutes les promesses comptees se reglent, y compris celles
 *  lancees pendant l'attente. */
export async function attendreToutesEcritures() {
    // Borne : un appel periodique (notifications) ne doit pas faire tourner
    // l'attente sans fin.
    for (let tour = 0; _enCours.size && tour < 50; tour++) {
        await Promise.allSettled([..._enCours]);
    }
}

for (const [cle, fn] of Object.entries(supabaseStore)) {
    if (typeof fn !== 'function') continue;
    supabaseStore[cle] = function (...args) {
        return suivre(fn.apply(this, args), !cle.startsWith('get'));
    };
}

