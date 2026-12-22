import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFrom, mockGetUser } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockGetUser: vi.fn(),
}));

vi.mock('../core/supabaseClient', () => ({
  supabase: {
    from: mockFrom,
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
});
