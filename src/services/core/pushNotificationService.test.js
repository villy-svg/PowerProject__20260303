import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockGetUser,
  mockUpsert,
  mockDeleteEq,
  mockFrom,
} = vi.hoisted(() => {
  const mockGetUser = vi.fn();
  const mockUpsert = vi.fn();
  const mockDeleteEq = vi.fn();
  const mockFrom = vi.fn(() => ({
    upsert: mockUpsert,
    delete: () => ({ eq: mockDeleteEq }),
  }));
  return { mockGetUser, mockUpsert, mockDeleteEq, mockFrom };
});

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: { getUser: mockGetUser },
    from: mockFrom,
  },
}));

import { pushNotificationService } from './pushNotificationService';

const CACHE_KEY = 'power_project_fcm_synced_v1';

describe('pushNotificationService FCM token deduplication', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
    localStorage.clear();
    vi.clearAllMocks();
    mockUpsert.mockResolvedValue({ error: null });
    mockDeleteEq.mockResolvedValue({ error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('upserts on first registration and skips redundant upserts for the same user + token within 7 days', async () => {
    const first = await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(first).toBe(true);
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockUpsert).toHaveBeenCalledTimes(1);

    // Second call with identical user + token should hit localStorage cache (0 DB writes)
    const second = await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(second).toBe(true);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
  });

  it('re-upserts when a different user logs in on the same device with the same FCM token', async () => {
    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(mockUpsert).toHaveBeenCalledTimes(1);

    const switched = await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-2');
    expect(switched).toBe(true);
    expect(mockUpsert).toHaveBeenCalledTimes(2);
    expect(mockUpsert).toHaveBeenLastCalledWith(
      expect.objectContaining({ user_id: 'user-2', token: 'tok-abc' }),
      { onConflict: 'token' }
    );
  });

  it('re-upserts when the FCM token rotates or after the 7-day TTL expires', async () => {
    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(mockUpsert).toHaveBeenCalledTimes(1);

    // Token rotation
    await pushNotificationService.saveFCMToken('tok-xyz', 'android', 'user-1');
    expect(mockUpsert).toHaveBeenCalledTimes(2);

    // Advance 7 days + 1 second -> TTL expired -> re-syncs
    vi.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 + 1000);
    await pushNotificationService.saveFCMToken('tok-xyz', 'android', 'user-1');
    expect(mockUpsert).toHaveBeenCalledTimes(3);
  });

  it('clears the dedup cache on deleteFCMToken so re-login always re-syncs', async () => {
    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(localStorage.getItem(CACHE_KEY)).not.toBeNull();

    await pushNotificationService.deleteFCMToken('tok-abc');
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();

    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(mockUpsert).toHaveBeenCalledTimes(2);
  });

  it('falls back to supabase.auth.getUser() when knownUserId is omitted and returns false if unauthenticated', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    const res = await pushNotificationService.saveFCMToken('tok-abc', 'android');
    expect(res).toBe(false);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockUpsert).not.toHaveBeenCalled();
  });
});
