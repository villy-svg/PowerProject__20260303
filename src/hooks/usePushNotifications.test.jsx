import React from 'react';
import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockIsNativePlatform,
  mockCheckPermissions,
  mockRequestPermissions,
  mockRegister,
  mockAddListener,
  mockSaveFCMToken,
  mockFetchNotifications,
  mockFetchUnreadCount,
  mockSubscribeToNotifications,
  listeners,
} = vi.hoisted(() => {
  const listeners = {};
  return {
    listeners,
    mockIsNativePlatform: vi.fn(() => true),
    mockCheckPermissions: vi.fn(),
    mockRequestPermissions: vi.fn(),
    mockRegister: vi.fn(),
    mockAddListener: vi.fn((event, cb) => {
      listeners[event] = cb;
      return Promise.resolve({ remove: vi.fn() });
    }),
    mockSaveFCMToken: vi.fn(),
    mockFetchNotifications: vi.fn(),
    mockFetchUnreadCount: vi.fn(),
    mockSubscribeToNotifications: vi.fn(),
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
    addListener: mockAddListener,
  },
}));

vi.mock('../services/core/pushNotificationService', () => ({
  pushNotificationService: {
    saveFCMToken: mockSaveFCMToken,
    deleteFCMToken: vi.fn(),
    fetchNotifications: mockFetchNotifications,
    fetchUnreadCount: mockFetchUnreadCount,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    subscribeToNotifications: mockSubscribeToNotifications,
  },
}));

import { usePushNotifications } from './usePushNotifications';

function HookHarness(props) {
  usePushNotifications(props);
  return null;
}

describe('usePushNotifications listener separation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(listeners).forEach((k) => delete listeners[k]);
    mockIsNativePlatform.mockReturnValue(true);
    mockCheckPermissions.mockResolvedValue({ receive: 'granted' });
    mockRegister.mockResolvedValue(undefined);
    mockSaveFCMToken.mockResolvedValue(true);
    mockFetchNotifications.mockResolvedValue([]);
    mockFetchUnreadCount.mockResolvedValue(0);
    mockSubscribeToNotifications.mockReturnValue({ unsubscribe: vi.fn() });
  });

  it('skips native PushNotifications registration when enableNativeRegistration is false (NotificationBell mode)', async () => {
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
    expect(mockSubscribeToNotifications).toHaveBeenCalledTimes(1);
  });

  it('skips notification fetches & realtime channel when enableInAppFeed is false (App root mode)', async () => {
    await act(async () => {
      render(
        <HookHarness
          user={{ id: 'user-1' }}
          enableNativeRegistration={true}
          enableInAppFeed={false}
        />
      );
    });

    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockFetchNotifications).not.toHaveBeenCalled();
    expect(mockSubscribeToNotifications).not.toHaveBeenCalled();
  });

  it('syncs cached FCM token once user logs in after a logged-out cold start', async () => {
    const { rerender } = render(
      <HookHarness
        user={null}
        enableNativeRegistration={true}
        enableInAppFeed={false}
      />
    );

    // Registration fires while logged out -> stores token, does not call saveFCMToken yet
    await act(async () => {
      await listeners.registration({ value: 'tok-cold-start' });
    });
    expect(mockSaveFCMToken).not.toHaveBeenCalled();

    // User authenticates -> sync effect saves the already-received token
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
  });
});
