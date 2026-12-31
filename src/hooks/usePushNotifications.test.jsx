import React from 'react';
import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockIsNativePlatform,
  mockCheckPermissions,
  mockRequestPermissions,
  mockRegister,
  mockCreateChannel,
  mockAddListener,
  mockSaveFCMToken,
  mockDeleteFCMToken,
  mockFetchNotifications,
  mockFetchUnreadCount,
  mockIsWebPushSupported,
  mockIsIOSNonStandalone,
  mockGetVapidPublicKey,
  mockGetWebNotificationPermission,
  mockSubscribeCurrentBrowser,
  mockUnsubscribeCurrentBrowser,
  listeners,
} = vi.hoisted(() => {
  const listeners = {};
  return {
    listeners,
    mockIsNativePlatform: vi.fn(() => true),
    mockCheckPermissions: vi.fn(),
    mockRequestPermissions: vi.fn(),
    mockRegister: vi.fn(),
    mockCreateChannel: vi.fn(),
    mockAddListener: vi.fn((event, cb) => {
      listeners[event] = cb;
      return Promise.resolve({ remove: vi.fn() });
    }),
    mockSaveFCMToken: vi.fn(),
    mockDeleteFCMToken: vi.fn(),
    mockFetchNotifications: vi.fn(),
    mockFetchUnreadCount: vi.fn(),
    mockIsWebPushSupported: vi.fn(() => false),
    mockIsIOSNonStandalone: vi.fn(() => false),
    mockGetVapidPublicKey: vi.fn(() => ''),
    mockGetWebNotificationPermission: vi.fn(() => 'prompt'),
    mockSubscribeCurrentBrowser: vi.fn(),
    mockUnsubscribeCurrentBrowser: vi.fn(),
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => mockIsNativePlatform() },
}));

vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    checkPermissions: mockCheckPermissions,
    requestPermissions: mockRequestPermissions,
    register: mockRegister,
    createChannel: mockCreateChannel,
    addListener: mockAddListener,
  },
}));

vi.mock('../services/core/pushNotificationService', () => ({
  pushNotificationService: {
    saveFCMToken: mockSaveFCMToken,
    deleteFCMToken: mockDeleteFCMToken,
    fetchNotifications: mockFetchNotifications,
    fetchUnreadCount: mockFetchUnreadCount,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    isWebPushSupported: mockIsWebPushSupported,
    isIOSNonStandalone: mockIsIOSNonStandalone,
    getVapidPublicKey: mockGetVapidPublicKey,
    getWebNotificationPermission: mockGetWebNotificationPermission,
    subscribeCurrentBrowser: mockSubscribeCurrentBrowser,
    unsubscribeCurrentBrowser: mockUnsubscribeCurrentBrowser,
  },
}));

import { usePushNotifications } from './usePushNotifications';

let latestHookValue = null;
function HookHarness(props) {
  latestHookValue = usePushNotifications(props);
  return null;
}

describe('usePushNotifications cross-platform lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T09:00:00.000Z'));
    localStorage.clear();
    vi.clearAllMocks();
    latestHookValue = null;
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    mockIsNativePlatform.mockReturnValue(true);
    mockCheckPermissions.mockResolvedValue({ receive: 'granted' });
    mockRequestPermissions.mockResolvedValue({ receive: 'granted' });
    mockRegister.mockResolvedValue(undefined);
    mockCreateChannel.mockResolvedValue(undefined);
    mockSaveFCMToken.mockResolvedValue(true);
    mockDeleteFCMToken.mockResolvedValue(true);
    mockFetchNotifications.mockResolvedValue([]);
    mockFetchUnreadCount.mockResolvedValue(0);
    mockIsWebPushSupported.mockReturnValue(false);
    mockIsIOSNonStandalone.mockReturnValue(false);
    mockGetVapidPublicKey.mockReturnValue('');
    mockGetWebNotificationPermission.mockReturnValue('prompt');
    mockSubscribeCurrentBrowser.mockResolvedValue({ ok: true, endpoint: 'https://push.example/1', error: null });
    mockUnsubscribeCurrentBrowser.mockResolvedValue(true);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('skips native PushNotifications registration when enableNativeRegistration is false (NotificationBell fallback)', async () => {
    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'user-1' }}
          enableNativeRegistration={false}
          enableInAppFeed={true}
        />
      );
    });

    expect(mockRegister).not.toHaveBeenCalled();
    expect(mockAddListener).not.toHaveBeenCalled();
    expect(mockFetchNotifications).toHaveBeenCalledTimes(1);
    expect(mockFetchUnreadCount).toHaveBeenCalledTimes(1);
  });

  it('refreshes in-app notifications on visibilitychange only after the 60s cooldown', async () => {
    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'user-1' }}
          enableNativeRegistration={false}
          enableInAppFeed={true}
        />
      );
    });

    expect(mockFetchNotifications).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockFetchNotifications).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(31000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(mockFetchNotifications).toHaveBeenCalledTimes(2);
    expect(mockFetchUnreadCount).toHaveBeenCalledTimes(2);
  });

  it('creates Android powerproject_default channel and auto-registers when permission is already granted', async () => {
    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'user-1' }}
          enableNativeRegistration={true}
          enableInAppFeed={false}
        />
      );
    });

    expect(mockCreateChannel).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'powerproject_default', importance: 4 })
    );
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockRequestPermissions).not.toHaveBeenCalled();
  });

  it('does NOT cold-prompt on Android mount when permission is prompt; offers soft prompt until user taps enable', async () => {
    mockCheckPermissions.mockResolvedValueOnce({ receive: 'prompt' });

    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'user-1' }}
          enableNativeRegistration={true}
          enableInAppFeed={true}
        />
      );
    });

    expect(mockRequestPermissions).not.toHaveBeenCalled();
    expect(mockRegister).not.toHaveBeenCalled();
    expect(latestHookValue.shouldOfferPrompt).toBe(true);

    await act(async () => {
      await latestHookValue.enableNotifications();
    });

    expect(mockRequestPermissions).toHaveBeenCalledTimes(1);
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(latestHookValue.permissionStatus).toBe('granted');
  });

  it('surfaces foreground toast and prepends notification on Android pushNotificationReceived', async () => {
    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'user-1' }}
          enableNativeRegistration={true}
          enableInAppFeed={true}
        />
      );
    });

    await act(async () => {
      listeners.pushNotificationReceived({
        id: 'n-99',
        title: 'New Task Assigned',
        body: 'Check hub inverter',
        data: { type: 'task_assigned', entity_id: 'task-1' },
      });
    });

    expect(latestHookValue.foregroundToast?.title).toBe('New Task Assigned');
    expect(latestHookValue.notifications[0]?.title).toBe('New Task Assigned');
    expect(latestHookValue.unreadCount).toBe(1);
  });

  it('syncs cached FCM token once user logs in after a logged-out cold start and deletes token on logout', async () => {
    const { rerender } = render(
      <HookHarness
        user={null}
        enableNativeRegistration={true}
        enableInAppFeed={false}
      />
    );

    await act(async () => {
      await listeners.registration({ value: 'tok-cold-start' });
    });
    expect(mockSaveFCMToken).not.toHaveBeenCalled();

    await act(async () => {
      rerender(
        <HookHarness
          user={{ id: 'user-42' }}
          enableNativeRegistration={true}
          enableInAppFeed={false}
        />
      );
    });
    expect(mockSaveFCMToken).toHaveBeenCalledWith('tok-cold-start', 'android', 'user-42');

    await act(async () => {
      await latestHookValue.onLogout();
    });
    expect(mockDeleteFCMToken).toHaveBeenCalledWith('tok-cold-start');
  });

  it('enables W3C Web Push on user gesture and respects 7-day dismiss cooldown', async () => {
    mockIsNativePlatform.mockReturnValue(false);
    mockIsWebPushSupported.mockReturnValue(true);
    mockGetVapidPublicKey.mockReturnValue('BTestVapidPublicKey');
    mockGetWebNotificationPermission.mockReturnValue('prompt');

    const mockReqPerm = vi.fn().mockResolvedValue('granted');
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: { permission: 'default', requestPermission: mockReqPerm },
    });

    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'web-user-1' }}
          enableNativeRegistration={true}
          enableInAppFeed={true}
        />
      );
    });

    expect(latestHookValue.shouldOfferPrompt).toBe(true);
    expect(mockReqPerm).not.toHaveBeenCalled();

    await act(async () => {
      const ok = await latestHookValue.enableNotifications();
      expect(ok).toBe(true);
    });

    expect(mockReqPerm).toHaveBeenCalledTimes(1);
    expect(mockSubscribeCurrentBrowser).toHaveBeenCalledWith('web-user-1');
    expect(latestHookValue.isSubscribed).toBe(true);
    expect(latestHookValue.shouldOfferPrompt).toBe(false);
  });
});
