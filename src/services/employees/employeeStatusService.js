/**
 * Employee Status Service
 * Database-driven registry and capability helpers for extensible employee states
 * (Active, On Hold, Inactive, and any future rows in public.employee_status_definitions).
 * Canonical location: src/services/employees/employeeStatusService.js
 */
import { supabase } from '../core/supabaseClient';

/**
 * Fallback definitions used when offline or before the migration is applied
 * to an environment. Kept in lockstep with 20261201120000_extensible_employee_states.sql.
 */
export const DEFAULT_EMPLOYEE_STATUS_DEFINITIONS = [
  {
    code: 'Pre-Joining',
    label: 'Pre-Joining',
    description:
      'Upcoming hire whose joining date is in the future. App login, attendance tracking, leave accrual, and task/manager assignment remain disabled until moved to Active.',
    allows_login: false,
    wipes_access_grants: false,
    tracks_attendance: false,
    accrues_leave: false,
    reassigns_reportees: false,
    can_be_manager: false,
    can_be_task_assignee: false,
    badge_variant: 'neutral',
    sort_order: 5,
    is_default_visible: true,
    is_system: true,
  },
  {
    code: 'Active',
    label: 'Active',
    description:
      'Full active employee. App login enabled, attendance tracked, monthly leave accrued, and eligible as reporting manager or task assignee.',
    allows_login: true,
    wipes_access_grants: false,
    tracks_attendance: true,
    accrues_leave: true,
    reassigns_reportees: false,
    can_be_manager: true,
    can_be_task_assignee: true,
    badge_variant: 'success',
    sort_order: 10,
    is_default_visible: true,
    is_system: true,
  },
  {
    code: 'On Hold',
    label: 'On Hold',
    description:
      'Temporarily paused employee. App login and reporting hierarchy stay intact, but attendance tracking and monthly leave accrual are paused.',
    allows_login: true,
    wipes_access_grants: false,
    tracks_attendance: false,
    accrues_leave: false,
    reassigns_reportees: false,
    can_be_manager: true,
    can_be_task_assignee: true,
    badge_variant: 'warning',
    sort_order: 20,
    is_default_visible: true,
    is_system: true,
  },
  {
    code: 'Inactive',
    label: 'Inactive',
    description:
      'Deactivated employee. App login disabled, RBAC grants wiped, attendance and leave stopped, and direct reportees reassigned upward.',
    allows_login: false,
    wipes_access_grants: true,
    tracks_attendance: false,
    accrues_leave: false,
    reassigns_reportees: true,
    can_be_manager: false,
    can_be_task_assignee: false,
    badge_variant: 'danger',
    sort_order: 30,
    is_default_visible: false,
    is_system: true,
  },
];

/**
 * Fetch employee status definitions from Supabase, falling back safely to
 * DEFAULT_EMPLOYEE_STATUS_DEFINITIONS if offline or the table is unavailable.
 * @returns {Promise<Object[]>}
 */
export async function fetchEmployeeStatusDefinitions() {
  try {
    const { data, error } = await supabase
      .from('employee_status_definitions')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('code', { ascending: true });

    if (error || !Array.isArray(data) || data.length === 0) {
      if (error) {
        console.warn('[employeeStatusService] Falling back to default status definitions:', error.message);
      }
      return DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;
    }

    return data;
  } catch (err) {
    console.warn('[employeeStatusService] Fetch failed, using fallback definitions:', err?.message);
    return DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;
  }
}

/**
 * Build a lookup map keyed by status code.
 * @param {Object[]} [definitions]
 * @returns {Record<string, Object>}
 */
export function buildStatusMap(definitions = DEFAULT_EMPLOYEE_STATUS_DEFINITIONS) {
  const list = Array.isArray(definitions) && definitions.length > 0
    ? definitions
    : DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;

  const map = {};
  for (const def of list) {
    if (def?.code) {
      map[def.code] = def;
    }
  }
  return map;
}

const DEFAULT_STATUS_MAP = buildStatusMap(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS);

/**
 * Resolve the definition for a given status code (safe for unknown/custom codes).
 * @param {string} statusCode
 * @param {Record<string, Object>} [statusMap]
 * @returns {Object}
 */
export function getStatusDefinition(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  const map = statusMap || DEFAULT_STATUS_MAP;
  if (statusCode && map[statusCode]) {
    return map[statusCode];
  }
  if (statusCode && DEFAULT_STATUS_MAP[statusCode]) {
    return DEFAULT_STATUS_MAP[statusCode];
  }
  return {
    code: statusCode || 'Active',
    label: statusCode || 'Active',
    description: '',
    allows_login: true,
    wipes_access_grants: false,
    tracks_attendance: false,
    accrues_leave: false,
    reassigns_reportees: false,
    can_be_manager: false,
    can_be_task_assignee: false,
    badge_variant: 'neutral',
    sort_order: 999,
    is_default_visible: true,
    is_system: false,
  };
}

/**
 * Map a status's semantic badge_variant to its CSS modifier class.
 * Uses the Global Unified 4-Color Status Palette (ui-design-system §7).
 * @param {string} statusCode
 * @param {Record<string, Object>} [statusMap]
 * @returns {string}
 */
export function getStatusBadgeVariant(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  const variant = getStatusDefinition(statusCode, statusMap)?.badge_variant;
  if (variant === 'success' || variant === 'warning' || variant === 'danger' || variant === 'neutral') {
    return variant;
  }
  return 'neutral';
}

/**
 * Returns the canonical globalTheme.css badge classes for a status code
 * (reuses .badge-base + .badge-success/warning/danger/info — zero duplicate CSS).
 */
export function getStatusBadgeClass(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  const variant = getStatusBadgeVariant(statusCode, statusMap);
  return `badge-base badge-${variant === 'neutral' ? 'info' : variant}`;
}

export function statusTracksAttendance(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  return Boolean(getStatusDefinition(statusCode, statusMap).tracks_attendance);
}

export function statusCanBeManager(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  return Boolean(getStatusDefinition(statusCode, statusMap).can_be_manager);
}

export function statusCanBeTaskAssignee(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  return Boolean(getStatusDefinition(statusCode, statusMap).can_be_task_assignee);
}

export function statusIsDefaultVisible(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  return Boolean(getStatusDefinition(statusCode, statusMap).is_default_visible);
}

/**
 * Return human-readable effect bullets describing what moving an employee from
 * `fromCode` to `toCode` will apply under destination-state absolute rules.
 * @param {string} fromCode
 * @param {string} toCode
 * @param {Record<string, Object>} [statusMap]
 * @returns {string[]}
 */
export function getStatusTransitionEffects(fromCode, toCode, statusMap = DEFAULT_STATUS_MAP) {
  const fromDef = getStatusDefinition(fromCode, statusMap);
  const toDef = getStatusDefinition(toCode, statusMap);
  const effects = [];

  if (toDef.wipes_access_grants) {
    effects.push('Disables app login, wipes vertical/feature permissions, and demotes account to Viewer.');
  } else if (!toDef.allows_login) {
    effects.push('Suspends app login (preserves existing role and permissions).');
  } else if (!fromDef.allows_login) {
    effects.push('Re-enables app login (Master Admin must re-grant vertical/feature permissions in User Management).');
  } else {
    effects.push('Keeps app login and existing RBAC permissions intact.');
  }

  if (toDef.tracks_attendance) {
    effects.push('Includes employee in Attendance Board tracking and unmarked attendance monitoring.');
  } else {
    effects.push('Excludes employee from attendance tracking and auto-deprioritizes open unmarked attendance tasks.');
  }

  if (toDef.accrues_leave) {
    effects.push('Resumes monthly leave accrual.');
  } else {
    effects.push('Pauses monthly leave accrual.');
  }

  if (toDef.reassigns_reportees) {
    effects.push('Reassigns all direct reportees upward to this employee\'s reporting manager.');
  } else {
    effects.push('Keeps reporting hierarchy and direct reportees intact.');
  }

  return effects;
}
