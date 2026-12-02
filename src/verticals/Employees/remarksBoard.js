/**
 * remarksBoard.js
 * Column + grouping config for the Remarks Manager kanban.
 * Columns are driven by the remark grade (task.priority) instead of workflow stage,
 * and cards are grouped by employee (active first, inactive below).
 *
 * Architectural Boundary (see .agent/rules/verticals-and-boards-architecture.md):
 *   Remarks Manager is STRICTLY for personal remarks/mistakes assigned to the
 *   employee who made the mistake (e.g., force_end_remark / "Logout Not Done").
 *   Manager-actioned attendance escalations (UNMARKED_ATTENDANCE,
 *   CONSECUTIVE_WEEKOFF_ESCALATION, overtime_alert, forced_checkout) MUST NEVER
 *   be placed here — they belong on Charging Hubs -> Escalations Task Board.
 */
import { REMARK_GRADE_MAP } from './remarksMapping';
import {
  getStatusBadgeClass,
  getStatusDefinition,
} from '../../services/employees/employeeStatusService';

export const REMARKS_VERTICAL_ID = 'employee_tasks';

export const UNASSIGNED_STATUS_KEY = 'Unassigned';

// Left → right order. `id` is the stored priority value.
export const REMARK_COLUMNS = [
  { id: 'Urgent', label: REMARK_GRADE_MAP.Urgent, color: 'var(--priority-urgent)', badgeClass: 'priority-urgent' },
  { id: 'High', label: REMARK_GRADE_MAP.High, color: 'var(--priority-high)', badgeClass: 'priority-high' },
  { id: 'Medium', label: REMARK_GRADE_MAP.Medium, color: 'var(--priority-medium)', badgeClass: 'priority-medium' },
  { id: 'Low', label: REMARK_GRADE_MAP.Low, color: 'var(--priority-low)', badgeClass: 'priority-low' },
];

/**
 * Counts how many remarks fall into each REMARK_COLUMNS grade.
 * Returns only columns with count > 0 when `nonZeroOnly` is true.
 */
export const getRemarkGradeCounts = (tasks = [], nonZeroOnly = true) => {
  const counts = { Urgent: 0, High: 0, Medium: 0, Low: 0 };
  (tasks || []).forEach((t) => {
    const grade = normalizeRemarkGrade(t?.priority);
    counts[grade] = (counts[grade] || 0) + 1;
  });
  const list = REMARK_COLUMNS.map((col) => ({
    ...col,
    count: counts[col.id] || 0,
  }));
  return nonZeroOnly ? list.filter((item) => item.count > 0) : list;
};

/** Normalises any stored priority (case/numeric) into a REMARK_COLUMNS id. */
export const normalizeRemarkGrade = (priority) => {
  const p = String(priority ?? '').toLowerCase();
  if (p === 'urgent' || p === '4') return 'Urgent';
  if (p === 'high' || p === '3') return 'High';
  if (p === 'medium' || p === '2') return 'Medium';
  return 'Low';
};

/** Primary employee of a remark = first assignee. */
export const getRemarkEmployeeId = (task) => {
  const a = task?.assigned_to;
  return (Array.isArray(a) ? a[0] : a) || null;
};

export const getRemarkEmployeeName = (task, statusMap = {}) => {
  const id = getRemarkEmployeeId(task);
  if (!id) return 'Unassigned';
  return statusMap[id]?.name || (task.assigneeName || '').split(',')[0].trim() || 'Unknown Employee';
};

/**
 * Computes the logical sort rank for an employee status section on Remarks Manager.
 * Order:
 *   Tier 0: Active (always on top)
 *   Tier 1: Default-visible statuses that allow login (e.g. On Hold, Notice Period)
 *   Tier 2: Default-visible statuses without login (e.g. Pre-Joining)
 *   Tier 3: Non-default-visible / exited statuses (e.g. Inactive)
 *   Tier 4: Unassigned remarks (always last)
 * Ties within a tier break by `sort_order` ascending, then label A→Z.
 */
export const getRemarkStatusSortRank = (statusKey, statusDef = null) => {
  if (!statusKey || statusKey === UNASSIGNED_STATUS_KEY) {
    return { tier: 4, sortOrder: 9999, label: UNASSIGNED_STATUS_KEY };
  }
  const def = statusDef || getStatusDefinition(statusKey);
  const label = def?.label || statusKey;
  if (String(statusKey).toLowerCase() === 'active') {
    return { tier: 0, sortOrder: 0, label };
  }
  const sortOrder = typeof def?.sort_order === 'number' ? def.sort_order : 500;
  if (def?.is_default_visible && def?.allows_login) {
    return { tier: 1, sortOrder, label };
  }
  if (def?.is_default_visible) {
    return { tier: 2, sortOrder, label };
  }
  return { tier: 3, sortOrder, label };
};

const compareStatusRanks = (rankA, rankB) => {
  if (rankA.tier !== rankB.tier) return rankA.tier - rankB.tier;
  if (rankA.sortOrder !== rankB.sortOrder) return rankA.sortOrder - rankB.sortOrder;
  return rankA.label.localeCompare(rankB.label);
};

/**
 * Resolves the canonical status code and definition for an employee map entry.
 * Unknown employees (not yet loaded in statusMap) default to 'Active' so rows
 * do not flash as Inactive before employee statuses resolve.
 */
const resolveEmployeeStatusMeta = (info, isUnassigned) => {
  if (isUnassigned) {
    return {
      status: UNASSIGNED_STATUS_KEY,
      statusLabel: UNASSIGNED_STATUS_KEY,
      statusDef: null,
      isActive: false,
      isDefaultVisible: false,
    };
  }
  if (!info) {
    const activeDef = getStatusDefinition('Active');
    return {
      status: 'Active',
      statusLabel: activeDef.label,
      statusDef: activeDef,
      isActive: true,
      isDefaultVisible: Boolean(activeDef.is_default_visible),
    };
  }
  const status = info.status || (info.isActive === false ? 'Inactive' : 'Active');
  const statusDef = info.statusDef || getStatusDefinition(status);
  return {
    status: statusDef.code || status,
    statusLabel: statusDef.label || status,
    statusDef,
    isActive: String(status).toLowerCase() === 'active',
    isDefaultVisible: Boolean(statusDef.is_default_visible),
  };
};

/**
 * Builds ordered employee groups: Active first, then On Hold, Pre-Joining,
 * other statuses in logical order, Inactive, and Unassigned last.
 * Within each status, employees are ordered by highest remark grade counts
 * (Special Conditions → Level 2 → Level 1 → Level 0), then A→Z.
 * @param {Array} tasks - Filtered remarks/tasks
 * @param {Object} statusMap - Map of { [employeeId]: { name, status, isActive, statusDef } }
 * @param {Object} options - { activeNamedOnly: boolean }
 * @returns {Array<{key:string,label:string,status:string,statusLabel:string,statusDef:Object|null,isActive:boolean,isDefaultVisible:boolean,isUnassigned:boolean,tasks:Array,gradeCounts:Array}>}
 */
export const groupRemarksByEmployee = (tasks = [], statusMap = {}, options = {}) => {
  const { activeNamedOnly = false } = options;
  const groups = new Map();
  (tasks || []).forEach((t) => {
    const key = getRemarkEmployeeId(t) || 'unassigned';
    if (!groups.has(key)) {
      const info = statusMap[key];
      const isUnassigned = key === 'unassigned';
      const meta = resolveEmployeeStatusMeta(info, isUnassigned);
      groups.set(key, {
        key,
        label: getRemarkEmployeeName(t, statusMap),
        ...meta,
        isUnassigned,
        tasks: [],
      });
    }
    groups.get(key).tasks.push(t);
  });

  const sorted = [...groups.values()]
    .map((g) => {
      const fullGradeCounts = getRemarkGradeCounts(g.tasks, false);
      const countsById = fullGradeCounts.reduce((acc, item) => {
        acc[item.id] = item.count;
        return acc;
      }, {});
      return {
        ...g,
        gradeCounts: fullGradeCounts.filter((item) => item.count > 0),
        countsById,
      };
    })
    .filter((g) => g.tasks.length > 0)
    .sort((a, b) => {
      const rankDiff = compareStatusRanks(
        getRemarkStatusSortRank(a.status, a.statusDef),
        getRemarkStatusSortRank(b.status, b.statusDef)
      );
      if (rankDiff !== 0) return rankDiff;

      // Order by highest remark severity count first:
      // Urgent (Special Conditions) → High (Level 2) → Medium (Level 1) → Low (Level 0)
      for (const col of REMARK_COLUMNS) {
        const diff = (b.countsById[col.id] || 0) - (a.countsById[col.id] || 0);
        if (diff !== 0) return diff;
      }

      return a.label.localeCompare(b.label);
    });

  if (activeNamedOnly) {
    return sorted.filter((g) => g.isActive && !g.isUnassigned);
  }
  return sorted;
};

/**
 * Groups remarks into ordered employee-status sections (Active on top, then
 * On Hold, Pre-Joining, other statuses, Inactive, Unassigned).
 * Only non-empty status sections are returned.
 * @param {Array} tasks - Filtered remarks/tasks
 * @param {Object} statusMap - Map of { [employeeId]: { name, status, isActive, statusDef } }
 * @returns {Array<{statusKey:string,label:string,badgeClass:string,isActive:boolean,isDefaultVisible:boolean,isUnassigned:boolean,employees:Array,totalRemarks:number}>}
 */
export const groupRemarksByEmployeeStatus = (tasks = [], statusMap = {}) => {
  const employeeGroups = groupRemarksByEmployee(tasks, statusMap);
  const sections = new Map();

  employeeGroups.forEach((empGroup) => {
    const statusKey = empGroup.status;
    if (!sections.has(statusKey)) {
      const badgeClass = empGroup.isUnassigned
        ? 'badge-base'
        : getStatusBadgeClass(
            statusKey,
            empGroup.statusDef ? { [statusKey]: empGroup.statusDef } : undefined
          );
      sections.set(statusKey, {
        statusKey,
        label: empGroup.statusLabel,
        statusDef: empGroup.statusDef,
        badgeClass,
        isActive: empGroup.isActive,
        isDefaultVisible: empGroup.isDefaultVisible,
        isUnassigned: empGroup.isUnassigned,
        employees: [],
        totalRemarks: 0,
      });
    }
    const section = sections.get(statusKey);
    section.employees.push(empGroup);
    section.totalRemarks += empGroup.tasks.length;
  });

  return [...sections.values()].sort((a, b) =>
    compareStatusRanks(
      getRemarkStatusSortRank(a.statusKey, a.statusDef),
      getRemarkStatusSortRank(b.statusKey, b.statusDef)
    )
  );
};
