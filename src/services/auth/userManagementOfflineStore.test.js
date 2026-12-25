import { describe, it, expect, beforeEach } from 'vitest';
import {
  USER_MGMT_OFFLINE_KEYS,
  clearUserManagementOfflineCaches,
  saveUserManagementOfflineSnapshot,
  hydrateOfflineUsers,
  getOfflineVerticalAccess,
  getOfflineFeatureAccess,
  syncOfflineUserPermissions,
  deactivateOfflineUser,
  reactivateOfflineUser,
  createOfflinePresetUser,
} from './userManagementOfflineStore';

describe('userManagementOfflineStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('seeds and hydrates users with linkedEmployee and employee_roles when no snapshot exists', () => {
    const users = hydrateOfflineUsers();
    expect(users.length).toBeGreaterThan(0);

    const aarav = users.find((u) => u.id === 'offline-user-2');
    expect(aarav).toBeDefined();
    expect(aarav.linkedEmployee).toMatchObject({
      id: 'offline-emp-2',
      emp_code: 'EMP-002',
      employee_roles: { role_code: 'SM', seniority_level: 7 },
    });

    const preset = users.find((u) => u.email.endsWith('@preset.local'));
    expect(preset).toBeDefined();
    expect(preset.linkedEmployee).toBeNull();
  });

  it('saves and clears snapshot tables in localStorage', () => {
    saveUserManagementOfflineSnapshot({
      profiles: [{ id: 'u1', name: 'Alice', email: 'alice@co.in', role_id: 'master_admin', is_active: true, employee_id: 'e1' }],
      employees: [{ id: 'e1', full_name: 'Alice', emp_code: 'E1', email: 'alice@co.in', status: 'Active', role_id: 'r1', manager_id: null }],
      roles: [{ id: 'r1', name: 'Lead', role_code: 'LD', seniority_level: 8 }],
      verticalAccess: [{ id: 'v1', user_id: 'u1', vertical_id: 'EMPLOYEES', access_level: 'admin' }],
      featureAccess: [{ id: 'f1', user_id: 'u1', vertical_id: 'EMPLOYEES', feature_id: 'canAccessEmployees', access_level: 'admin' }],
    });

    const hydrated = hydrateOfflineUsers();
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0].linkedEmployee.employee_roles).toEqual({ role_code: 'LD', seniority_level: 8 });

    clearUserManagementOfflineCaches();
    Object.values(USER_MGMT_OFFLINE_KEYS).forEach((key) => {
      expect(localStorage.getItem(key)).toBeNull();
    });
  });

  it('syncs permissions, deactivates, reactivates, and creates preset users locally', () => {
    syncOfflineUserPermissions({
      userId: 'offline-user-2',
      roleId: 'vertical_admin',
      verticalGrants: [
        { vertical_id: 'EMPLOYEES', access_level: 'admin' },
        { vertical_id: 'CHARGING_HUBS', access_level: 'none' },
      ],
      featureGrants: [
        { vertical_id: 'EMPLOYEES', feature_id: 'canAccessEmployees', access_level: 'admin' },
      ],
    });

    const userVerticals = getOfflineVerticalAccess().filter((v) => v.user_id === 'offline-user-2');
    expect(userVerticals).toHaveLength(1);
    expect(userVerticals[0]).toMatchObject({ vertical_id: 'EMPLOYEES', access_level: 'admin' });

    const userFeatures = getOfflineFeatureAccess().filter((f) => f.user_id === 'offline-user-2');
    expect(userFeatures).toHaveLength(1);

    deactivateOfflineUser('offline-user-2');
    const afterDeactivate = hydrateOfflineUsers().find((u) => u.id === 'offline-user-2');
    expect(afterDeactivate.is_active).toBe(false);
    expect(afterDeactivate.role_id).toBe('vertical_viewer');
    expect(getOfflineVerticalAccess().filter((v) => v.user_id === 'offline-user-2')).toHaveLength(0);

    reactivateOfflineUser('offline-user-2');
    const afterReactivate = hydrateOfflineUsers().find((u) => u.id === 'offline-user-2');
    expect(afterReactivate.is_active).toBe(true);

    const created = createOfflinePresetUser('Preset: Hub Lead');
    expect(created.email).toMatch(/@preset\.local$/);
    expect(hydrateOfflineUsers().some((u) => u.id === created.id)).toBe(true);
  });
});
