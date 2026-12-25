import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFrom, mockGetUser, mockRpc } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockGetUser: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: mockFrom,
    rpc: mockRpc,
    auth: {
      getUser: mockGetUser,
    },
  },
}));

import { profileService } from './profileService';

function createQueryChain(result) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    ilike: vi.fn(() => chain),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    single: vi.fn(() => Promise.resolve(result)),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe('profileService.fetchUserProfile — anti-self-deactivation safeguards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: simulate pre-migration environment so legacy fallback tests exercise the full recovery path
    mockRpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function does not exist' } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('retries user_profiles after getUser() on transient null read and NEVER calls upsert or insert', async () => {
    const existingMasterAdmin = {
      id: 'admin-1',
      email: 'master@powerpod.in',
      name: 'Master Admin',
      role_id: 'master_admin',
      is_active: true,
      employee_id: null,
    };

    let userProfileReadCount = 0;
    const mockInsert = vi.fn();
    const mockUpsert = vi.fn();

    mockFrom.mockImplementation((table) => {
      if (table === 'user_profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(() => {
                userProfileReadCount += 1;
                if (userProfileReadCount === 1) {
                  // Simulate stale-JWT transient RLS empty read
                  return Promise.resolve({ data: null, error: null });
                }
                return Promise.resolve({ data: existingMasterAdmin, error: null });
              }),
            })),
          })),
          insert: mockInsert,
          upsert: mockUpsert,
        };
      }
      if (table === 'vertical_access' || table === 'feature_access') {
        return createQueryChain({ data: [], error: null });
      }
      if (table === 'role_permissions') {
        return createQueryChain({ data: { permissions: { scope: 'global' } }, error: null });
      }
      if (table === 'employees') {
        return createQueryChain({ data: null, error: null });
      }
      return createQueryChain({ data: null, error: null });
    });

    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: 'admin-1', email: 'master@powerpod.in' } },
      error: null,
    });

    const result = await profileService.fetchUserProfile('admin-1');

    expect(result.roleId).toBe('master_admin');
    expect(result.isActive).toBe(true);
    expect(userProfileReadCount).toBe(2);
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('throws and refuses to create a profile when getUser() cannot verify the session', async () => {
    const mockInsert = vi.fn();
    const mockUpsert = vi.fn();

    mockFrom.mockImplementation((table) => {
      if (table === 'user_profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
            })),
          })),
          insert: mockInsert,
          upsert: mockUpsert,
        };
      }
      return createQueryChain({ data: [], error: null });
    });

    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'JWT expired' },
    });

    await expect(profileService.fetchUserProfile('admin-1')).rejects.toThrow(
      /session could not be verified/i
    );
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it('uses insert (not upsert) for genuinely missing profiles and recovers existing row on 23505 conflict', async () => {
    const existingRow = {
      id: 'user-2',
      email: 'existing@powerpod.in',
      name: 'Existing User',
      role_id: 'master_admin',
      is_active: true,
      employee_id: null,
    };

    let readCount = 0;
    const mockUpsert = vi.fn();
    const mockInsert = vi.fn(() => ({
      select: vi.fn(() => ({
        single: vi.fn(() => Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key' } })),
      })),
    }));

    mockFrom.mockImplementation((table) => {
      if (table === 'user_profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(() => {
                readCount += 1;
                if (readCount <= 2) return Promise.resolve({ data: null, error: null });
                return Promise.resolve({ data: existingRow, error: null });
              }),
            })),
          })),
          insert: mockInsert,
          upsert: mockUpsert,
        };
      }
      if (table === 'vertical_access' || table === 'feature_access') {
        return createQueryChain({ data: [], error: null });
      }
      if (table === 'role_permissions') {
        return createQueryChain({ data: { permissions: {} }, error: null });
      }
      return createQueryChain({ data: null, error: null });
    });

    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: 'user-2', email: 'existing@powerpod.in' } },
      error: null,
    });

    const result = await profileService.fetchUserProfile('user-2');

    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(result.roleId).toBe('master_admin');
    expect(result.isActive).toBe(true);
  });

  it('uses rpc_get_user_bootstrap fast path (1 query, zero .from calls) when deployed', async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        profile: {
          id: 'emp-user-1',
          name: 'Asha',
          email: 'asha@powerpod.in',
          role_id: 'vertical_editor',
          is_active: true,
          employee_id: 'emp-1',
        },
        vertical_access: [{ vertical_id: 'charging_hubs', access_level: 'editor' }],
        feature_access: [{ vertical_id: 'charging_hubs', feature_id: 'hub_tasks', access_level: 'admin' }],
        role_permissions: { canRead: true, scope: 'assigned' },
        employee: {
          id: 'emp-1',
          role_id: 'role-sm',
          manager_id: 'mgr-1',
          account_number: '1234',
          ifsc_code: 'HDFC0001',
          account_name: 'Asha',
          pan_number: 'ABCDE1234F',
          employee_roles: { role_code: 'SM', seniority_level: 5 },
        },
        reportee_employee_ids: ['emp-1', 'emp-2'],
        reportee_user_ids: ['emp-user-1', 'emp-user-2'],
      },
      error: null,
    });

    const result = await profileService.fetchUserProfile('emp-user-1');

    expect(mockRpc).toHaveBeenCalledWith('rpc_get_user_bootstrap', { p_target_user_id: 'emp-user-1' });
    expect(mockFrom).not.toHaveBeenCalled();
    expect(result.id).toBe('emp-user-1');
    expect(result.employeeId).toBe('emp-1');
    expect(result.seniority).toBe(5);
    expect(result.employeeRole).toBe('SM');
    expect(result.reporteeEmployeeIds).toEqual(['emp-1', 'emp-2']);
    expect(result.reporteeUserIds).toEqual(['emp-user-1', 'emp-user-2']);
    expect(result.assignedVerticals).toEqual(['CHARGING_HUBS']);
    expect(result.verticalPermissions.CHARGING_HUBS).toEqual({
      level: 'editor',
      features: { hub_tasks: 'admin' },
    });
  });
});
