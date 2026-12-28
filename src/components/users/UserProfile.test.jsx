import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Mock external boundaries so tests stay fast and deterministic
let mockIsMobile = true;
const mockCheckForUpdate = vi.fn();
const mockDownloadApkUpdate = vi.fn();
const mockFetchTasks = vi.fn();
const mockBankQueryLimit = vi.fn();
let mockOtaContext = {};

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock('../../hooks/useIsMobile', () => ({
  useIsMobile: () => ({ isMobile: mockIsMobile }),
}));

vi.mock('../../app/contexts/OTAContext', () => ({
  useOTAContext: () => ({
    updateAvailable: false,
    updateVersion: null,
    downloadComplete: false,
    isChecking: false,
    isApplying: false,
    manualCheckStatus: null,
    nativeApkVersion: null,
    apkUpdateRequired: false,
    apkTargetVersion: null,
    isOpeningApkDownload: false,
    checkForUpdate: mockCheckForUpdate,
    downloadApkUpdate: mockDownloadApkUpdate,
    ...mockOtaContext,
  }),
}));

vi.mock('../../app/contexts/AppNavigationContext', () => ({
  useBackButtonClose: vi.fn(),
}));

vi.mock('../../app/contexts/TaskBoardContext', () => ({
  useTaskBoard: () => ({ fetchTasks: mockFetchTasks }),
}));

vi.mock('../../services/core/supabaseClient', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        not: () => ({
          ilike: () => ({
            ilike: () => ({
              limit: mockBankQueryLimit,
            }),
          }),
        }),
      }),
    }),
  },
}));

vi.mock('./UserIdCardModal', () => ({
  default: ({ onClose }) => (
    <div data-testid="mock-id-card-modal">
      <button onClick={onClose}>Close ID</button>
    </div>
  ),
}));

vi.mock('./BankChangeRequestModal', () => ({
  default: ({ onClose }) => (
    <div data-testid="mock-bank-modal">
      <button onClick={onClose}>Close Bank</button>
    </div>
  ),
}));

import UserProfile from './UserProfile';

const baseUser = {
  id: 'u-1',
  name: 'Asha Rao',
  email: 'asha@powerpod.in',
  role: 'vertical_editor',
  roleId: 'vertical_editor',
  employeeId: 'emp-1',
  department: 'Operations',
  employeeRole: 'hub_manager',
  bankDetails: {
    accountName: 'Asha Rao',
    accountNumber: '1234567890',
    ifscCode: 'HDFC0001234',
    panNumber: 'ABCDE1234F',
  },
};

const masterAdmin = { ...baseUser, id: 'u-admin', name: 'Vikram Admin', roleId: 'master_admin' };

const impersonationUsers = [
  { id: 'u-2', name: 'Kiran Nair', role_id: 'vertical_viewer', is_active: true },
  { id: 'u-3', name: 'Meera Das', role_id: 'vertical_editor' },
  { id: 'u-4', name: 'Rohan Inactive', role_id: 'vertical_viewer', is_active: false },
];

describe('UserProfile & MobileProfileSheet', () => {
  beforeEach(() => {
    mockIsMobile = true;
    mockOtaContext = {};
    vi.clearAllMocks();
    mockBankQueryLimit.mockResolvedValue({ data: [], error: null });
  });

  afterEach(() => {
    cleanup();
  });

  it('opens the portaled mobile bottom sheet on phone and renders profile, bank details, and actions', async () => {
    const user = userEvent.setup();
    const onConfigClick = vi.fn();
    const onLogout = vi.fn();

    render(
      <UserProfile
        user={baseUser}
        realUser={baseUser}
        onConfigClick={onConfigClick}
        onLogout={onLogout}
        onImpersonate={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Asha Rao/i }));

    const dialog = screen.getByRole('dialog', { name: /Account menu/i });
    expect(dialog).toBeInTheDocument();
    expect(document.querySelector('.user-dropdown-menu')).not.toBeInTheDocument();

    expect(screen.getByText('asha@powerpod.in')).toBeInTheDocument();
    expect(screen.getByText('VERTICAL EDITOR')).toBeInTheDocument();
    expect(screen.getByText('Operations • HUB MANAGER')).toBeInTheDocument();
    expect(screen.getByText('1234567890')).toBeInTheDocument();
    expect(screen.getByText('HDFC0001234')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /View ID/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Update App/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Simulate User/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Configuration/i }));
    expect(onConfigClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('dismisses the mobile sheet on backdrop tap, close button, Escape key, and swipe-down', async () => {
    const user = userEvent.setup();
    render(
      <UserProfile
        user={baseUser}
        realUser={baseUser}
        onConfigClick={vi.fn()}
        onLogout={vi.fn()}
        onImpersonate={vi.fn()}
      />
    );

    const toggle = screen.getByRole('button', { name: /Asha Rao/i });

    // Close via close button
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: /Close profile menu/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Close via backdrop click
    await user.click(toggle);
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Close via Escape key
    await user.click(toggle);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Close via swipe-down on handle zone
    await user.click(toggle);
    const handleZone = document.querySelector('.mps-handle-zone');
    fireEvent.touchStart(handleZone, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(handleZone, { touches: [{ clientY: 200 }] });
    fireEvent.touchEnd(handleZone);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('supports Master Admin user simulation search and selection in the mobile sheet', async () => {
    const user = userEvent.setup();
    const onImpersonate = vi.fn();

    render(
      <UserProfile
        user={masterAdmin}
        realUser={masterAdmin}
        impersonationUsers={impersonationUsers}
        onConfigClick={vi.fn()}
        onLogout={vi.fn()}
        onImpersonate={onImpersonate}
      />
    );

    await user.click(screen.getByRole('button', { name: /Vikram Admin/i }));
    await user.click(screen.getByRole('button', { name: /Simulate User/i }));

    // Inactive user is excluded from the initial list
    expect(screen.getByText('Kiran Nair')).toBeInTheDocument();
    expect(screen.getByText('Meera Das')).toBeInTheDocument();
    expect(screen.queryByText('Rohan Inactive')).not.toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/Search users/i);
    await user.type(searchInput, 'Rohan');
    expect(screen.queryByText('Rohan Inactive')).not.toBeInTheDocument();
    expect(screen.getByText('No users found')).toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, 'Kiran');
    expect(screen.getByText('Kiran Nair')).toBeInTheDocument();
    expect(screen.queryByText('Meera Das')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Kiran Nair/i }));
    expect(onImpersonate).toHaveBeenCalledWith('u-2');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('excludes inactive users from the desktop user simulation dropdown and shows empty state when none are active', async () => {
    mockIsMobile = false;
    const user = userEvent.setup();
    const onImpersonate = vi.fn();

    const { rerender } = render(
      <UserProfile
        user={masterAdmin}
        realUser={masterAdmin}
        impersonationUsers={impersonationUsers}
        onConfigClick={vi.fn()}
        onLogout={vi.fn()}
        onImpersonate={onImpersonate}
      />
    );

    await user.click(screen.getByRole('button', { name: /Vikram Admin/i }));
    await user.click(screen.getByRole('button', { name: /Simulate User/i }));

    expect(screen.getByText('Kiran Nair')).toBeInTheDocument();
    expect(screen.getByText('Meera Das')).toBeInTheDocument();
    expect(screen.queryByText('Rohan Inactive')).not.toBeInTheDocument();

    // When all users are inactive, empty state is shown
    rerender(
      <UserProfile
        user={masterAdmin}
        realUser={masterAdmin}
        impersonationUsers={[
          { id: 'u-4', name: 'Rohan Inactive', role_id: 'vertical_viewer', is_active: false },
        ]}
        onConfigClick={vi.fn()}
        onLogout={vi.fn()}
        onImpersonate={onImpersonate}
      />
    );

    expect(screen.queryByText('Rohan Inactive')).not.toBeInTheDocument();
    expect(screen.getByText('No users found')).toBeInTheDocument();
  });

  it('handles empty bank details, pending bank status, View ID, and Log Out on mobile', async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    mockBankQueryLimit.mockResolvedValue({ data: [{ id: 'task-1' }], error: null });

    const { rerender } = render(
      <UserProfile
        user={{ ...baseUser, bankDetails: null }}
        realUser={baseUser}
        onConfigClick={vi.fn()}
        onLogout={onLogout}
        onImpersonate={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Asha Rao/i }));
    expect(screen.getByText(/No linked bank account/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Update$/i })).toBeDisabled();
    });

    // Open ID card modal
    await user.click(screen.getByRole('button', { name: /View ID/i }));
    expect(screen.getByTestId('mock-id-card-modal')).toBeInTheDocument();

    // Reopen and Log Out
    rerender(
      <UserProfile
        user={baseUser}
        realUser={baseUser}
        onConfigClick={vi.fn()}
        onLogout={onLogout}
        onImpersonate={vi.fn()}
      />
    );
    await user.click(screen.getByRole('button', { name: /Asha Rao/i }));
    await user.click(screen.getByRole('button', { name: /Log Out/i }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('keeps the desktop dropdown intact when isMobile is false', async () => {
    mockIsMobile = false;
    const user = userEvent.setup();

    render(
      <UserProfile
        user={baseUser}
        realUser={baseUser}
        onConfigClick={vi.fn()}
        onLogout={vi.fn()}
        onImpersonate={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Asha Rao/i }));
    expect(document.querySelector('.user-dropdown-menu')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  const withBrowserRefreshMocks = async ({ getRegistrations, cacheKeys, cacheDelete }, run) => {
    const reloadSpy = vi.fn();
    const originalSW = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    const originalCaches = Object.getOwnPropertyDescriptor(window, 'caches');
    const originalLocation = window.location;

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistrations },
    });
    Object.defineProperty(window, 'caches', {
      configurable: true,
      value: { keys: cacheKeys, delete: cacheDelete },
    });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    });

    try {
      await run({ reloadSpy });
    } finally {
      if (originalSW) {
        Object.defineProperty(navigator, 'serviceWorker', originalSW);
      } else {
        delete navigator.serviceWorker;
      }
      if (originalCaches) {
        Object.defineProperty(window, 'caches', originalCaches);
      } else {
        delete window.caches;
      }
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  };

  it('unregisters service workers, clears caches, and reloads on Hard Refresh', async () => {
    const user = userEvent.setup();
    const unregisterA = vi.fn().mockResolvedValue(true);
    const unregisterB = vi.fn().mockResolvedValue(true);
    const getRegistrations = vi.fn().mockResolvedValue([
      { unregister: unregisterA },
      { unregister: unregisterB },
    ]);
    const cacheKeys = vi.fn().mockResolvedValue(['workbox-precache', 'vite-hashed-assets']);
    const cacheDelete = vi.fn().mockResolvedValue(true);

    localStorage.setItem('power_project_user', JSON.stringify(baseUser));
    localStorage.setItem('power_project_react_query_cache', '{"cached":true}');
    localStorage.setItem('power_project_cache_upcoming_roster_v1_user-1', '[]');
    localStorage.setItem('sb-test-auth-token', '{"access_token":"keep"}');

    await withBrowserRefreshMocks({ getRegistrations, cacheKeys, cacheDelete }, async ({ reloadSpy }) => {
      render(
        <UserProfile
          user={baseUser}
          realUser={baseUser}
          onConfigClick={vi.fn()}
          onLogout={vi.fn()}
          onImpersonate={vi.fn()}
        />
      );

      await user.click(screen.getByRole('button', { name: /Asha Rao/i }));
      await user.click(screen.getByRole('button', { name: /Hard Refresh/i }));

      await waitFor(() => {
        expect(reloadSpy).toHaveBeenCalledTimes(1);
      });
      expect(getRegistrations).toHaveBeenCalledTimes(1);
      expect(unregisterA).toHaveBeenCalledTimes(1);
      expect(unregisterB).toHaveBeenCalledTimes(1);
      expect(cacheKeys).toHaveBeenCalledTimes(1);
      expect(cacheDelete).toHaveBeenCalledWith('workbox-precache');
      expect(cacheDelete).toHaveBeenCalledWith('vite-hashed-assets');
      expect(localStorage.getItem('power_project_user')).toBeNull();
      expect(localStorage.getItem('power_project_react_query_cache')).toBeNull();
      expect(localStorage.getItem('power_project_cache_upcoming_roster_v1_user-1')).toBeNull();
      // Supabase auth session must stay intact so Hard Refresh never logs the user out
      expect(localStorage.getItem('sb-test-auth-token')).toBe('{"access_token":"keep"}');
    });
  });

  it('still clears caches and reloads on Hard Refresh if serviceWorker unregister fails', async () => {
    const user = userEvent.setup();
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const getRegistrations = vi.fn().mockRejectedValue(new Error('SW failure'));
    const cacheKeys = vi.fn().mockResolvedValue(['workbox-precache']);
    const cacheDelete = vi.fn().mockResolvedValue(true);

    try {
      await withBrowserRefreshMocks({ getRegistrations, cacheKeys, cacheDelete }, async ({ reloadSpy }) => {
        render(
          <UserProfile
            user={baseUser}
            realUser={baseUser}
            onConfigClick={vi.fn()}
            onLogout={vi.fn()}
            onImpersonate={vi.fn()}
          />
        );

        await user.click(screen.getByRole('button', { name: /Asha Rao/i }));
        await user.click(screen.getByRole('button', { name: /Hard Refresh/i }));

        await waitFor(() => {
          expect(reloadSpy).toHaveBeenCalledTimes(1);
        });
        expect(cacheDelete).toHaveBeenCalledWith('workbox-precache');
        expect(consoleErrorSpy).toHaveBeenCalled();
      });
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('shows Install APK Update and dual version footer when installed APK is older than MIN_NATIVE_APK_VERSION', async () => {
    mockOtaContext = {
      nativeApkVersion: '2.4.16',
      apkUpdateRequired: true,
      apkTargetVersion: '2.4.19',
    };
    const user = userEvent.setup();

    render(
      <UserProfile
        user={baseUser}
        realUser={baseUser}
        onConfigClick={vi.fn()}
        onLogout={vi.fn()}
        onImpersonate={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /Asha Rao/i }));

    expect(screen.getByText(/APK v2\.4\.16/)).toBeInTheDocument();
    const apkBtn = screen.getByRole('button', { name: /Install APK Update \(v2\.4\.19\)/i });
    await user.click(apkBtn);

    expect(mockDownloadApkUpdate).toHaveBeenCalledTimes(1);
    expect(mockCheckForUpdate).not.toHaveBeenCalled();
  });
});
