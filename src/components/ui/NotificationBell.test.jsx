import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

let mockIsMobile = false;
let mockPushCtx = null;

vi.mock('../../hooks/useIsMobile', () => ({
  useIsMobile: () => ({ isMobile: mockIsMobile }),
}));

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useBackButtonClose: vi.fn(),
}));

vi.mock('../../app/contexts/PushNotificationContext', () => ({
  usePushNotificationContext: () => mockPushCtx,
}));

vi.mock('../../hooks/usePushNotifications', () => ({
  usePushNotifications: () => ({
    notifications: [],
    unreadCount: 0,
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  }),
}));

import NotificationBell from './NotificationBell';

describe('NotificationBell (Desktop dropdown & Mobile BottomSheet)', () => {
  beforeEach(() => {
    mockIsMobile = false;
    mockPushCtx = {
      notifications: [
        {
          id: 'n-1',
          title: 'New Task Assigned',
          body: 'Inspect charger #2',
          read: false,
          created_at: new Date().toISOString(),
        },
      ],
      unreadCount: 1,
      markAsRead: vi.fn().mockResolvedValue(undefined),
      markAllAsRead: vi.fn().mockResolvedValue(undefined),
      pushCapable: true,
      iosNeedsInstall: false,
      permissionStatus: 'prompt',
      isSubscribed: false,
      isSubscribing: false,
      pushError: null,
      enableNotifications: vi.fn(),
    };
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows unread badge, opens desktop dropdown, enables notifications, and marks item read', () => {
    render(<NotificationBell user={{ id: 'u-1' }} />);

    expect(screen.getByText('1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));

    expect(screen.getByText('New Task Assigned')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enable' }));
    expect(mockPushCtx.enableNotifications).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('New Task Assigned'));
    expect(mockPushCtx.markAsRead).toHaveBeenCalledWith('n-1');
  });

  it('opens mobile BottomSheet on phone viewport and shows empty state cleanly', () => {
    mockIsMobile = true;
    mockPushCtx.notifications = [];
    mockPushCtx.unreadCount = 0;
    mockPushCtx.permissionStatus = 'denied';

    render(<NotificationBell user={{ id: 'u-1' }} compact />);

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByRole('dialog', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
    expect(screen.getByText(/blocked in browser or device settings/i)).toBeInTheDocument();
  });
});
