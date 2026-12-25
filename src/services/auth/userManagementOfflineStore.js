/**
 * Dev-Only User Management Offline Store
 *
 * Follows the exact PowerProject offline bypass pattern (billingOfflineStore.js / offlineSnapshotService.js):
 * - Stores read-only snapshots of User Management tables (user_profiles, employees,
 *   employee_roles, vertical_access, feature_access) in localStorage under dedicated keys.
 * - When running in VITE_OFFLINE_BYPASS=true mode, User Management services read/write
 *   locally against these keys so UI review works end-to-end without hitting Supabase.
 * - If no live snapshot has been pulled yet, falls back to a compact sample seed.
 */

export const USER_MGMT_OFFLINE_KEYS = {
  profiles: 'powerpod_um_user_profiles_offline',
  employees: 'powerpod_um_employees_offline',
  roles: 'powerpod_um_employee_roles_offline',
  verticalAccess: 'powerpod_um_vertical_access_offline',
  featureAccess: 'powerpod_um_feature_access_offline',
};

const makeOfflineId = (prefix = 'offline-um') => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

const buildSeedData = () => {
  const nowIso = new Date().toISOString();

  const roles = [
    { id: 'offline-role-sm', name: 'Site Manager', role_code: 'SM', seniority_level: 7, description: 'Leads site operations', updated_at: nowIso },
    { id: 'offline-role-op', name: 'Operator', role_code: 'OP', seniority_level: 2, description: 'Hub floor operations', updated_at: nowIso },
  ];

  const employees = [
    { id: 'offline-emp-1', full_name: 'Dev Admin', emp_code: 'EMP-001', email: 'dev@powerpod.in', status: 'Active', role_id: 'offline-role-sm', manager_id: null },
    { id: 'offline-emp-2', full_name: 'Aarav Sharma', emp_code: 'EMP-002', email: 'aarav@powerpod.in', status: 'Active', role_id: 'offline-role-sm', manager_id: 'offline-emp-1' },
    { id: 'offline-emp-3', full_name: 'Priya Nair', emp_code: 'EMP-003', email: 'priya@powerpod.in', status: 'Active', role_id: 'offline-role-op', manager_id: 'offline-emp-2' },
    { id: 'offline-emp-4', full_name: 'Rohan Verma', emp_code: 'EMP-004', email: 'rohan@powerpod.in', status: 'Inactive', role_id: 'offline-role-op', manager_id: 'offline-emp-2' },
  ];

  const profiles = [
    { id: 'dev-bypass-user-id', name: 'Dev Admin (Offline)', email: 'dev@powerpod.in', role_id: 'master_admin', is_active: true, employee_id: 'offline-emp-1', updated_at: nowIso },
    { id: 'offline-user-2', name: 'Aarav Sharma', email: 'aarav@powerpod.in', role_id: 'vertical_editor', is_active: true, employee_id: 'offline-emp-2', updated_at: nowIso },
    { id: 'offline-user-3', name: 'Priya Nair', email: 'priya@powerpod.in', role_id: 'vertical_viewer', is_active: false, employee_id: 'offline-emp-3', updated_at: nowIso },
    { id: 'offline-user-4', name: 'Rohan Verma', email: 'rohan@powerpod.in', role_id: 'vertical_viewer', is_active: false, employee_id: 'offline-emp-4', updated_at: nowIso },
    { id: 'offline-preset-1', name: 'Preset: Site Manager', email: 'preset_site_manager@preset.local', role_id: 'vertical_editor', is_active: true, employee_id: null, updated_at: nowIso },
  ];

  const verticalAccess = [
    { id: 'offline-va-1', user_id: 'offline-user-2', vertical_id: 'CHARGING_HUBS', access_level: 'editor' },
    { id: 'offline-va-2', user_id: 'offline-user-2', vertical_id: 'EMPLOYEES', access_level: 'viewer' },
    { id: 'offline-va-3', user_id: 'offline-preset-1', vertical_id: 'CHARGING_HUBS', access_level: 'editor' },
  ];

  const featureAccess = [
    { id: 'offline-fa-1', user_id: 'offline-user-2', vertical_id: 'CHARGING_HUBS', feature_id: 'canAccessHubTasks', access_level: 'editor' },
    { id: 'offline-fa-2', user_id: 'offline-preset-1', vertical_id: 'CHARGING_HUBS', feature_id: 'canAccessHubTasks', access_level: 'editor' },
  ];

  return { profiles, employees, roles, verticalAccess, featureAccess };
};

const readList = (key, seedKey) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  const seed = buildSeedData()[seedKey] || [];
  try {
    localStorage.setItem(key, JSON.stringify(seed));
  } catch {
    // Ignore storage write errors
  }
  return seed;
};

const writeList = (key, rows) => {
  try {
    localStorage.setItem(key, JSON.stringify(rows || []));
  } catch {
    // Ignore storage write errors
  }
  return rows || [];
};

export const clearUserManagementOfflineCaches = () => {
  Object.values(USER_MGMT_OFFLINE_KEYS).forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage unavailability
    }
  });
};

export const saveUserManagementOfflineSnapshot = ({
  profiles,
  employees,
  roles,
  verticalAccess,
  featureAccess,
} = {}) => {
  if (Array.isArray(profiles)) writeList(USER_MGMT_OFFLINE_KEYS.profiles, profiles);
  if (Array.isArray(employees)) writeList(USER_MGMT_OFFLINE_KEYS.employees, employees);
  if (Array.isArray(roles)) writeList(USER_MGMT_OFFLINE_KEYS.roles, roles);
  if (Array.isArray(verticalAccess)) writeList(USER_MGMT_OFFLINE_KEYS.verticalAccess, verticalAccess);
  if (Array.isArray(featureAccess)) writeList(USER_MGMT_OFFLINE_KEYS.featureAccess, featureAccess);
};

export const getOfflineUserProfiles = () => readList(USER_MGMT_OFFLINE_KEYS.profiles, 'profiles');
export const setOfflineUserProfiles = (rows) => writeList(USER_MGMT_OFFLINE_KEYS.profiles, rows);
export const getOfflineEmployees = () => readList(USER_MGMT_OFFLINE_KEYS.employees, 'employees');
export const setOfflineEmployees = (rows) => writeList(USER_MGMT_OFFLINE_KEYS.employees, rows);
export const getOfflineEmployeeRoles = () => readList(USER_MGMT_OFFLINE_KEYS.roles, 'roles');
export const setOfflineEmployeeRoles = (rows) => writeList(USER_MGMT_OFFLINE_KEYS.roles, rows);
export const getOfflineVerticalAccess = () => readList(USER_MGMT_OFFLINE_KEYS.verticalAccess, 'verticalAccess');
export const setOfflineVerticalAccess = (rows) => writeList(USER_MGMT_OFFLINE_KEYS.verticalAccess, rows);
export const getOfflineFeatureAccess = () => readList(USER_MGMT_OFFLINE_KEYS.featureAccess, 'featureAccess');
export const setOfflineFeatureAccess = (rows) => writeList(USER_MGMT_OFFLINE_KEYS.featureAccess, rows);

/**
 * Returns employees hydrated with employee_roles ({ role_code, seniority_level })
 * matching the select shape used by UserManagement.
 */
export const hydrateOfflineEmployees = (
  employees = getOfflineEmployees(),
  roles = getOfflineEmployeeRoles()
) => {
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  return employees.map((emp) => {
    const role = emp.employee_roles || roleMap.get(emp.role_id) || null;
    return {
      ...emp,
      employee_roles: role
        ? { role_code: role.role_code || null, seniority_level: role.seniority_level ?? 1 }
        : null,
    };
  });
};

/**
 * Returns user_profiles hydrated with linkedEmployee in the exact shape
 * returned by userService.fetchUsers().
 */
export const hydrateOfflineUsers = () => {
  const profiles = getOfflineUserProfiles();
  const hydratedEmployees = hydrateOfflineEmployees();
  const empById = new Map(hydratedEmployees.map((e) => [e.id, e]));

  return profiles
    .map((u) => {
      const emp = u.employee_id ? empById.get(u.employee_id) || null : null;
      return {
        ...u,
        linkedEmployee: emp
          ? {
              id: emp.id,
              full_name: emp.full_name,
              emp_code: emp.emp_code,
              email: emp.email,
              status: emp.status,
              role_id: emp.role_id,
              employee_roles: emp.employee_roles,
            }
          : null,
      };
    })
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
};

export const syncOfflineUserPermissions = ({
  userId,
  roleId,
  verticalGrants = [],
  featureGrants = [],
  isActive = true,
}) => {
  const nowIso = new Date().toISOString();
  const profiles = getOfflineUserProfiles().map((u) =>
    u.id === userId ? { ...u, role_id: roleId, is_active: isActive, updated_at: nowIso } : u
  );
  setOfflineUserProfiles(profiles);

  const nextVerticals = [
    ...getOfflineVerticalAccess().filter((v) => v.user_id !== userId),
    ...verticalGrants
      .filter((v) => v.access_level !== 'none')
      .map((v) => ({
        id: makeOfflineId('va'),
        user_id: userId,
        vertical_id: v.vertical_id,
        access_level: v.access_level,
      })),
  ];
  setOfflineVerticalAccess(nextVerticals);

  const nextFeatures = [
    ...getOfflineFeatureAccess().filter((f) => f.user_id !== userId),
    ...featureGrants.map((f) => ({
      id: makeOfflineId('fa'),
      user_id: userId,
      vertical_id: f.vertical_id,
      feature_id: f.feature_id,
      access_level: f.access_level,
    })),
  ];
  setOfflineFeatureAccess(nextFeatures);

  return { success: true };
};

export const deactivateOfflineUser = (userId) =>
  syncOfflineUserPermissions({
    userId,
    roleId: 'vertical_viewer',
    verticalGrants: [],
    featureGrants: [],
    isActive: false,
  });

export const reactivateOfflineUser = (userId) => {
  const nowIso = new Date().toISOString();
  const profiles = getOfflineUserProfiles().map((u) =>
    u.id === userId ? { ...u, is_active: true, updated_at: nowIso } : u
  );
  setOfflineUserProfiles(profiles);
  return { success: true };
};

export const createOfflinePresetUser = (name) => {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Preset name is required.');
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'preset';
  const id = makeOfflineId('preset');
  const record = {
    id,
    name: cleanName,
    email: `${slug}_${Date.now()}@preset.local`,
    role_id: 'vertical_viewer',
    is_active: true,
    employee_id: null,
    updated_at: new Date().toISOString(),
  };
  setOfflineUserProfiles([...getOfflineUserProfiles(), record]);
  return record;
};
