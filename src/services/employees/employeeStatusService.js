/**
 * Employee Status Service
 * Database-driven registry and capability helpers for extensible employee states.
 * Fallback definitions stay in lockstep with 20261201120000_extensible_employee_states.sql.
 */
import { supabase } from '../core/supabaseClient';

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

const VALID_VARIANTS = new Set(['success', 'warning', 'danger', 'neutral']);

/** Fetches status definitions from Supabase, falling back safely to defaults when offline/unavailable. */
export async function fetchEmployeeStatusDefinitions() {
  try {
    const { data, error } = await supabase
      .from('employee_status_definitions')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('code', { ascending: true });

    if (error || !Array.isArray(data) || data.length === 0) {
      if (error) console.warn('[employeeStatusService] Falling back to default status definitions:', error.message);
      return DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;
    }
    return data;
  } catch (err) {
    console.warn('[employeeStatusService] Fetch failed, using fallback definitions:', err?.message);
    return DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;
  }
}

export function buildStatusMap(definitions = DEFAULT_EMPLOYEE_STATUS_DEFINITIONS) {
  const list = Array.isArray(definitions) && definitions.length > 0
    ? definitions
    : DEFAULT_EMPLOYEE_STATUS_DEFINITIONS;
  return list.reduce((map, def) => {
    if (def?.code) map[def.code] = def;
    return map;
  }, {});
}

const DEFAULT_STATUS_MAP = buildStatusMap(DEFAULT_EMPLOYEE_STATUS_DEFINITIONS);

/** Resolves a status definition by code (returns safe default shape for unknown/custom codes). */
export function getStatusDefinition(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  const map = statusMap || DEFAULT_STATUS_MAP;
  if (statusCode && map[statusCode]) return map[statusCode];
  if (statusCode && DEFAULT_STATUS_MAP[statusCode]) return DEFAULT_STATUS_MAP[statusCode];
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

export function getStatusBadgeVariant(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  const variant = getStatusDefinition(statusCode, statusMap)?.badge_variant;
  return VALID_VARIANTS.has(variant) ? variant : 'neutral';
}

/** Canonical globalTheme.css badge classes for a status code. */
export function getStatusBadgeClass(statusCode, statusMap = DEFAULT_STATUS_MAP) {
  const variant = getStatusBadgeVariant(statusCode, statusMap);
  return `badge-base badge-${variant === 'neutral' ? 'info' : variant}`;
}

export const statusTracksAttendance = (statusCode, statusMap = DEFAULT_STATUS_MAP) =>
  Boolean(getStatusDefinition(statusCode, statusMap).tracks_attendance);

export const statusCanBeManager = (statusCode, statusMap = DEFAULT_STATUS_MAP) =>
  Boolean(getStatusDefinition(statusCode, statusMap).can_be_manager);

export const statusCanBeTaskAssignee = (statusCode, statusMap = DEFAULT_STATUS_MAP) =>
  Boolean(getStatusDefinition(statusCode, statusMap).can_be_task_assignee);

export const statusIsDefaultVisible = (statusCode, statusMap = DEFAULT_STATUS_MAP) =>
  Boolean(getStatusDefinition(statusCode, statusMap).is_default_visible);

/** Human-readable effect bullets describing destination-state rules when transitioning statuses. */
export function getStatusTransitionEffects(fromCode, toCode, statusMap = DEFAULT_STATUS_MAP) {
  const fromDef = getStatusDefinition(fromCode, statusMap);
  const toDef = getStatusDefinition(toCode, statusMap);

  const loginEffect = toDef.wipes_access_grants
    ? 'Disables app login, wipes vertical/feature permissions, and demotes account to Viewer.'
    : !toDef.allows_login
      ? 'Suspends app login (preserves existing role and permissions).'
      : !fromDef.allows_login
        ? 'Re-enables app login (Master Admin must re-grant vertical/feature permissions in User Management).'
        : 'Keeps app login and existing RBAC permissions intact.';

  return [
    loginEffect,
    toDef.tracks_attendance
      ? 'Includes employee in Attendance Board tracking and unmarked attendance monitoring.'
      : 'Excludes employee from attendance tracking and auto-deprioritizes open unmarked attendance tasks.',
    toDef.accrues_leave ? 'Resumes monthly leave accrual.' : 'Pauses monthly leave accrual.',
    toDef.reassigns_reportees
      ? 'Reassigns all direct reportees upward to this employee\'s reporting manager.'
      : 'Keeps reporting hierarchy and direct reportees intact.',
  ];
}
