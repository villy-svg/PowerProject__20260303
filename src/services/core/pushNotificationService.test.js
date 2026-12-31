import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockGetUser,
  mockUpsert,
  mockDeleteEq,
  mockFrom,
  mockRpc,
  mockIsNativePlatform,
  mockGetActiveSW,
} = vi.hoisted(() => {
  const mockGetUser = vi.fn();
  const mockUpsert = vi.fn();
  const mockDeleteEq = vi.fn();
  const mockRpc = vi.fn();
  const mockIsNativePlatform = vi.fn(() => false);
  const mockGetActiveSW = vi.fn();
  const mockFrom = vi.fn(() => ({
    upsert: mockUpsert,
    delete: () => ({ eq: mockDeleteEq }),
  }));
  return {
    mockGetUser,
    mockUpsert,
    mockDeleteEq,
    mockFrom,
    mockRpc,
    mockIsNativePlatform,
    mockGetActiveSW,
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mockIsNativePlatform() },
}));

vi.mock('./serviceWorkerService', () => ({
  getActiveServiceWorkerRegistration: mockGetActiveSW,
}));

vi.mock('./supabaseClient', () => ({
  supabase: {
    auth: { getUser: mockGetUser },
    from: mockFrom,
    rpc: mockRpc,
  },
}));

import { pushNotificationService } from './pushNotificationService';

const FCM_CACHE_KEY = 'power_project_fcm_synced_v1';
const WEBPUSH_CACHE_KEY = 'power_project_webpush_synced_v1';

describe('pushNotificationService FCM & Web Push operations', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
    localStorage.clear();
    vi.clearAllMocks();
    mockIsNativePlatform.mockReturnValue(false);
    mockRpc.mockResolvedValue({ error: null });
    mockUpsert.mockResolvedValue({ error: null });
    mockDeleteEq.mockResolvedValue({ error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('registers FCM token via shared-device RPC and skips redundant calls within 7 days', async () => {
    const first = await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(first).toBe(true);
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(mockRpc).toHaveBeenCalledWith('rpc_register_fcm_token', {
      p_token: 'tok-abc',
      p_platform: 'android',
    });

    const second = await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(second).toBe(true);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('falls back to direct fcm_tokens upsert if rpc_register_fcm_token is not deployed yet', async () => {
    mockRpc.mockResolvedValueOnce({ error: { code: 'PGRST202', message: 'Could not find the function' } });

    const saved = await pushNotificationService.saveFCMToken('tok-fallback', 'android', 'user-1');
    expect(saved).toBe(true);
    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-1', token: 'tok-fallback', platform: 'android' }),
      { onConflict: 'token' }
    );
  });

  it('re-registers when a different user logs in on the same device or after 7-day TTL expires', async () => {
    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(mockRpc).toHaveBeenCalledTimes(1);

    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-2');
    expect(mockRpc).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 + 1000);
    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-2');
    expect(mockRpc).toHaveBeenCalledTimes(3);
  });

  it('clears FCM dedup cache on deleteFCMToken so re-login always re-syncs', async () => {
    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(localStorage.getItem(FCM_CACHE_KEY)).not.toBeNull();

    await pushNotificationService.deleteFCMToken('tok-abc');
    expect(localStorage.getItem(FCM_CACHE_KEY)).toBeNull();

    await pushNotificationService.saveFCMToken('tok-abc', 'android', 'user-1');
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  it('falls back to supabase.auth.getUser() when knownUserId is omitted and returns false if unauthenticated', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });
    const res = await pushNotificationService.saveFCMToken('tok-abc', 'android');
    expect(res).toBe(false);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('saves Web Push subscription via RPC and deduplicates within 7 days', async () => {
    const fakeSub = {
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/web-sub-1',
        keys: { p256dh: 'BTestKey', auth: 'AuthSecret' },
      }),
    };

    const first = await pushNotificationService.saveWebPushSubscription(fakeSub, 'user-1');
    expect(first).toBe(true);
    expect(localStorage.getItem(WEBPUSH_CACHE_KEY)).not.toBeNull();
    expect(mockRpc).toHaveBeenCalledWith(
      'rpc_register_web_push_subscription',
      expect.objectContaining({
        p_endpoint: 'https://fcm.googleapis.com/fcm/send/web-sub-1',
        p_p256dh: 'BTestKey',
        p_auth: 'AuthSecret',
      })
    );

    const second = await pushNotificationService.saveWebPushSubscription(fakeSub, 'user-1');
    expect(second).toBe(true);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('executes registered pre-signout push cleanup and enforces timeout without hanging offline', async () => {
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const unregister = pushNotificationService.registerPushLogoutHandler(cleanup);

    await pushNotificationService.unregisterCurrentDevicePush(2000);
    expect(cleanup).toHaveBeenCalledTimes(1);
    unregister();

    // Hanging cleanup should resolve cleanly once timeout fires
    const hanging = vi.fn(() => new Promise(() => {}));
    const unregisterHanging = pushNotificationService.registerPushLogoutHandler(hanging);
    const pending = pushNotificationService.unregisterCurrentDevicePush(500);
    vi.advanceTimersByTime(600);
    await expect(pending).resolves.toBeUndefined();
    unregisterHanging();
  });
});
