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

import { NotificationPermissionModal, PushNotificationOverlays } from './NotificationPermissionModal';

describe('NotificationPermissionModal & PushNotificationOverlays', () => {
  beforeEach(() => {
    mockIsMobile = false;
    mockPushCtx = null;
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders desktop soft-prompt modal and invokes onEnable / onDismiss on click', () => {
    const onEnable = vi.fn();
    const onDismiss = vi.fn();

    render(
      <NotificationPermissionModal
        isOpen={true}
        onEnable={onEnable}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByRole('dialog', { name: 'Enable notifications' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enable notifications' }));
    expect(onEnable).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders iPhone Add-to-Home-Screen 2-step guide on iOS non-standalone Safari', () => {
    mockIsMobile = true;
    const onDismiss = vi.fn();

    render(
      <NotificationPermissionModal
        isOpen={true}
        iosNeedsInstall={true}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByRole('dialog', { name: 'Get iPhone notifications' })).toBeInTheDocument();
    expect(screen.getByText(/Add to Home Screen/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('hides permission prompt while blocked (tutorials/OTA modal active) and renders foreground toast', () => {
    mockPushCtx = {
      shouldOfferPrompt: true,
      iosNeedsInstall: false,
      isSubscribing: false,
      pushError: null,
      enableNotifications: vi.fn(),
      dismissPrompt: vi.fn(),
      foregroundToast: { title: 'Task Status Updated', body: 'Moved to In Progress' },
      dismissForegroundToast: vi.fn(),
    };

    const { rerender } = render(<PushNotificationOverlays blocked={true} delayMs={0} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Task Status Updated')).toBeInTheDocument();

    rerender(<PushNotificationOverlays blocked={false} delayMs={0} />);
    expect(screen.getByRole('dialog', { name: 'Enable notifications' })).toBeInTheDocument();
  });
});
