/**
 * taskUtils
 * Utility functions for task display and RBAC logic.
 * 
 * IMPORTANT: assigned_to is now a uuid[] array.
 * Use isAssignee(task, user) helper for all membership checks.
 */

import { hierarchyUtils } from './hierarchyUtils';

/**
 * Internal helper: checks if a user is in the task's assigned_to array.
 * Handles both employeeId and auth user.id comparisons.
 */
const isAssignee = (task, user) => {
  if (!task?.assigned_to?.length) return false;
  return (
    (user?.employeeId && task.assigned_to.includes(user.employeeId)) ||
    (user?.id && task.assigned_to.includes(user.id))
  );
};

export const taskUtils = {
  /**
   * PUBLIC: Checks if a user is in the task's assigned_to array.
   * Handles both employeeId and auth user.id comparisons.
   * This is the public counterpart to the private `const isAssignee` above.
   * Use this when calling from outside this file (hooks, components).
   *
   * @param {Object} task - The task entity. Must have an `assigned_to` array.
   * @param {Object} user - The current logged-in user. Has `.id` and optionally `.employeeId`.
   * @returns {boolean} True if the user is assigned to the task.
   */
  isAssignee(task, user) {
    if (!task?.assigned_to?.length) return false;
    return (
      (user?.employeeId && task.assigned_to.includes(user.employeeId)) ||
      (user?.id && task.assigned_to.includes(user.id))
    );
  },

  /**
   * Evaluates if user meets the seniority threshold for management.
   * Seniority level GREATER THAN 6 constitutes managerial authority.
   * Seniority level 6 or below is considered field staff.
   *
   * @param {Object} user - The current logged-in user. Must have `.seniority`.
   * @returns {boolean} True if the user is a manager (seniority > 6).
   */
  isManager(user) {
    return user?.seniority > 6;
  },

  /**
   * Validates task creation ownership.
   * Checks both camelCase (createdBy) and snake_case (created_by) field names.
   *
   * @param {Object} task - The task entity.
   * @param {Object} user - The current logged-in user. Must have `.id`.
   * @returns {boolean} True if the user created the task.
   */
  isCreator(task, user) {
    if (!task || !user) return false;
    return (task.createdBy || task.created_by) === user.id;
  },

  /**
   * Returns "You" if the task is assigned to the current user,
   * otherwise returns the assignee's first name.
   * For multi-assignee tasks, returns the first assignee name.
   */
  getAssigneeLabel(task, currentUser) {
    if (!task?.assigned_to?.length) return 'None';

    const isMe = isAssignee(task, currentUser);
    const count = task.assigned_to.length;

    // Rule 1: If I am an assignee, just show "YOU"
    if (isMe) {
      return 'YOU';
    }

    // Rule 2: If others are assigned, show senior-most based on Badge ID
    if (task.assigneeMeta && task.assigneeMeta.length > 0) {
      // Sort meta by badge_id (assuming lower string/number is more senior)
      // If badge_id is missing, use seniority_level
      const sorted = [...task.assigneeMeta].sort((a, b) => {
        const badgeA = String(a.badge_id || '999999');
        const badgeB = String(b.badge_id || '999999');
        if (badgeA !== badgeB) return badgeA.localeCompare(badgeB);
        
        const levelA = a.seniority_level ?? 999;
        const levelB = b.seniority_level ?? 999;
        return levelA - levelB;
      });

      const senior = sorted[0];
      const name = senior.full_name.split(' ')[0].substring(0, 3).toUpperCase();
      return name;
    }

    // Fallback if metadata isn't joined
    if (task.assigneeName) {
      const first = task.assigneeName.split(',')[0].trim().split(' ')[0].substring(0, 3).toUpperCase();
      return first;
    }

    return task.assigned_to?.length > 0 ? 'TEAM' : 'NONE';
  },

  /**
   * Returns a detailed tooltip string for the assignee.
   */
  getAssigneeTooltip(task) {
    if (!task?.assigned_to?.length) return 'No assignee';
    return `Assignees: ${task.assigneeName || 'Unknown'}`;
  },

  /**
   * Formats a raw employee ID/name into the "YOU" format for lists/dropdowns.
   * assigneeId can now be an array — takes the first element for comparison.
   */
  formatAssigneeForList(assigneeIdOrArray, assigneeName, currentUser) {
    if (!assigneeName) return 'Unassigned';

    // Support both array and single-value inputs
    const firstId = Array.isArray(assigneeIdOrArray) ? assigneeIdOrArray[0] : assigneeIdOrArray;

    const isMe = (currentUser?.employeeId && firstId === currentUser.employeeId) ||
      (currentUser?.id && firstId === currentUser.id);

    if (isMe) {
      return `You (${assigneeName})`;
    }
    return assigneeName;
  },

  /**
   * Universal Task Prefixing Principle
   */
  formatTaskText(text, options = {}) {
    let finalTaskText = (text || '').trim();
    const funcLower = (options.functionName || '').toLowerCase();

    if (funcLower === 'hiring') {
      const prefix = "Hire : ";
      if (!finalTaskText.startsWith(prefix)) {
        finalTaskText = `${prefix}${finalTaskText}`;
      }
    }
    else if (options.assetCode && (funcLower === 'facility' || options.forcePrefix)) {
      const code = options.assetCode;
      // Do NOT add "ALL" as the prefix to tasks — keep other prefixes except "ALL"
      if (code && code.toUpperCase() !== 'ALL') {
        const prefix = `${code} : `;

        if (!finalTaskText.includes(" : ")) {
          finalTaskText = `${prefix}${finalTaskText}`;
        } else if (!finalTaskText.startsWith(prefix)) {
          const parts = finalTaskText.split(" : ");
          if (parts.length > 1) {
            // If it already has a prefix, replace it with the new one
            // We look for the last part as the actual task text
            finalTaskText = `${prefix}${parts[parts.length - 1]}`;
          } else {
            finalTaskText = `${prefix}${finalTaskText}`;
          }
        }
      }
    }

    return finalTaskText;
  },

  /**
   * Returns true if a task belongs to Employees -> Remarks Manager.
   */
  isRemarkTask(task) {
    if (!task) return false;
    const vid = String(task.verticalId || task.vertical_id || '').toUpperCase();
    if (vid === 'EMPLOYEES' || vid === 'EMPLOYEE_TASKS') return true;
    const boards = Array.isArray(task.task_board) ? task.task_board : [];
    return boards.includes('Employees');
  },

  /**
   * Returns true if the current user has Admin authority on Remarks Manager
   * (either Master Admin or Remarks/Employees Admin).
   */
  isRemarksAdmin(permissions = {}, user = {}) {
    if (user?.roleId === 'master_admin' || permissions?.roleId === 'master_admin') {
      return true;
    }
    if (permissions?.canDeleteEmployeeTasks !== undefined) {
      return Boolean(permissions.canDeleteEmployeeTasks);
    }
    return permissions?.level === 'admin';
  },

  /**
   * Returns true when a Remarks Manager item is assigned to the current user
   * and the user is NOT a Remarks/Master Admin.
   * Only an Admin may modify (edit, re-grade, move, delete) a remark assigned to themselves.
   */
  isAssignedRemarkLocked(task, permissions = {}, user = {}) {
    if (!task || !taskUtils.isRemarkTask(task)) return false;
    if (!isAssignee(task, user)) return false;
    return !taskUtils.isRemarksAdmin(permissions, user);
  },

  /**
   * RBAC: Can the user move this task to a specific stage?
   */
  canUserMoveTask(task, targetStageId, permissions, user) {
    if (!task || task.isContextOnly) return false;
    if (taskUtils.isAssignedRemarkLocked(task, permissions, user)) return false;
    if (permissions.canUpdate) return true;

    const isCreator = (task.createdBy || task.created_by) === user.id;
    const assignee = isAssignee(task, user);

    if (permissions.level === 'contributor') {
      if (targetStageId === 'DEPRIORITIZED') return false;
      if (isCreator) return true;
      if (['REVIEW', 'COMPLETED'].includes(task.stageId)) return false;
      return ['BACKLOG', 'IN_PROGRESS'].includes(targetStageId);
    }

    if (permissions.level === 'viewer' && assignee) {
      return false;
    }

    return false;
  },

  /**
   * RBAC: Can the user edit a specific field in the modal?
   */
  canUserEditField(task, fieldName, permissions, user) {
    if (!task) return true;
    if (task.isContextOnly) return false;
    if (taskUtils.isAssignedRemarkLocked(task, permissions, user)) return false;

    const isCreator = (task.createdBy || task.created_by) === user.id;

    if (permissions.canUpdate || (permissions.level === 'contributor' && isCreator)) {
      return true;
    }

    const assignee = isAssignee(task, user);

    if (['contributor', 'viewer'].includes(permissions.level) && assignee) {
      return fieldName === 'description';
    }

    return false;
  },

  /**
   * Shares a task via WhatsApp or native share API.
   *
   * @param {Object} task - The task entity.
   * @param {string} stageName - The resolved stage label.
   * @param {Object} currentUser - The current logged-in user.
   */
  shareWhatsAppReminder(task, stageName) {
    const taskName = task.text || 'Unknown Task';
    
    // Resolve assignee name
    const assigneeName = taskUtils.getAssigneeLabel(task, null);
    const actualName = ['Unassigned', 'None', 'Assigned', 'TEAM', 'NONE'].includes(assigneeName) ? 'Team Member' : assigneeName;

    const getStageEmoji = (id) => {
      switch(id) {
        case 'BACKLOG': return '📋';
        case 'IN_PROGRESS': return '🚧';
        case 'REVIEW': return '👀';
        case 'COMPLETED': return '✅';
        case 'DEPRIORITIZED': return '💤';
        default: return '⚪';
      }
    };

    const getPriorityEmoji = (p) => {
      switch(p?.toUpperCase()) {
        case 'CRITICAL': return '🚨';
        case 'HIGH': return '🔴';
        case 'MEDIUM':
        case 'NORMAL': return '🟡';
        case 'LOW': return '🟢';
        default: return '⚪';
      }
    };

    const stageEmoji = getStageEmoji(task.stageId);
    const priorityEmoji = getPriorityEmoji(task.priority);
    const priorityText = task.priority || 'Standard';
    
    const shareText = `Hi ${actualName},\n\n*Task*: ${taskName}.\n*Current Status:* ${stageEmoji} ${stageName} | ${priorityEmoji} ${priorityText}`;
    
    const encoded = encodeURIComponent(shareText);

    if (navigator.share) {
      navigator.share({ text: shareText }).catch(err => {
        if (err.name !== 'AbortError') {
          console.warn('[shareWhatsAppReminder] navigator.share error:', err);
        }
      });
      return;
    }

    window.open(`https://wa.me/?text=${encoded}`, '_blank', 'noopener,noreferrer');
  },

  /**
   * Resolves the Hub label for a task, walking up the parent chain if needed.
   * Subtasks inherit their root parent's hub assignment so they are never
   * orphaned into "Unassigned" when grouped by Hub.
   *
   * @param {Object} task     - The task to resolve a hub for.
   * @param {Array}  allTasks - The FULL (unfiltered) task list for parent lookups.
   * @returns {string} Hub code, 'MULTI', or 'Unassigned'.
   */
  getTaskHub(task, allTasks) {
    // Walk up to root parent to find the authoritative hub assignment (cycle-safe & depth-capped)
    let current = task;
    if (task?.isSubTask) {
      hierarchyUtils.walkAncestors(task, allTasks, (parent) => {
        current = parent;
        if (!parent.isSubTask) return false;
      });
    }
    // Resolve hub from root
    if (current.hubCodes && current.hubCodes.length > 1) return 'MULTI';
    if (current.hubCodes && current.hubCodes.length === 1) return current.hubCodes[0];
    if (current.hub_id) return 'Hub'; // Legacy fallback
    return 'Unassigned';
  },

  /**
   * Returns true if a task is an automated attendance escalation alert
   * (Forced Checkout or Overtime Alert), matching either structured metadata
   * or legacy title prefixes for rows created before metadata backfill.
   */
  isAttendanceAlertTask(task) {
    if (!task) return false;
    const type = task.metadata?.type;
    if (type === 'forced_checkout' || type === 'overtime_alert') return true;
    const title = task.text || '';
    return title.startsWith('Forced Checkout:') || title.startsWith('Overtime Alert:');
  },

  /**
   * Returns true when an automated attendance alert (Forced Checkout / Overtime)
   * should be surfaced in Home -> Track Requests for an upward manager or Master Admin.
   */
  isAttendanceAlertVisibleToManager(task, user) {
    if (!user || !taskUtils.isAttendanceAlertTask(task)) return false;
    if (user.roleId === 'master_admin') return true;

    const reporteeEmpIds = user.reporteeEmployeeIds || [];
    const reporteeUserIds = user.reporteeUserIds || [];
    const assignees = Array.isArray(task.assigned_to)
      ? task.assigned_to
      : (task.assigned_to ? [task.assigned_to] : []);
    const creatorId = task.createdBy || task.created_by;

    return (
      assignees.some(id => reporteeEmpIds.includes(id) || reporteeUserIds.includes(id)) ||
      (creatorId && (reporteeUserIds.includes(creatorId) || reporteeEmpIds.includes(creatorId)))
    );
  },
};
