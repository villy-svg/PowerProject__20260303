import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { AuthProvider } from './app/contexts/AuthContext';
import App, { BOOT_SESSION_TIMEOUT_MS, BOOT_PROFILE_TIMEOUT_MS } from './App';

// ── Mocks for External & Heavy Child Boundaries ──────────────────────────────
const {
  mockGetSession,
  mockOnAuthStateChange,
  mockSignOut,
  mockFetchUserProfile,
  mockFetchUsers,
  mockGetVerticals,
  mockGetCachedVerticals,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockOnAuthStateChange: vi.fn(() => ({ unsubscribe: vi.fn() })),
  mockSignOut: vi.fn(() => Promise.resolve()),
  mockFetchUserProfile: vi.fn(),
  mockFetchUsers: vi.fn(() => Promise.resolve([])),
  mockGetVerticals: vi.fn(() => Promise.resolve({ map: {}, list: [] })),
  mockGetCachedVerticals: vi.fn(() => null),
}));

vi.mock('./services/auth/authService', () => ({
  authService: {
    getSession: mockGetSession,
    onAuthStateChange: mockOnAuthStateChange,
    signOut: mockSignOut,
  },
}));

vi.mock('./services/auth/profileService', () => ({
  profileService: {
    fetchUserProfile: mockFetchUserProfile,
  },
}));

vi.mock('./services/auth/userService', () => ({
  userService: {
    fetchUsers: mockFetchUsers,
  },
}));

vi.mock('./services/core/verticalService', () => ({
  verticalService: {
    getVerticals: mockGetVerticals,
    getCachedVerticals: mockGetCachedVerticals,
  },
}));

vi.mock('./theme/useTheme', () => ({
  useTheme: () => ({ darkMode: false }),
}));

vi.mock('./hooks/useVisualViewport', () => ({
  useVisualViewport: () => {},
}));

vi.mock('./hooks/useOTAUpdate', () => ({
  useOTAUpdate: () => ({
    updateAvailable: false,
    updateDetected: false,
    updateVersion: null,
    isApplying: false,
    showRestartModal: false,
    dismissUpdateToast: vi.fn(),
    dismissRestartModal: vi.fn(),
  }),
}));

vi.mock('./hooks/usePushNotifications', () => ({
  usePushNotifications: () => {},
}));

vi.mock('./hooks/useRBAC', () => ({
  useRBAC: () => ({ scope: 'global', canAccessConfig: true, canAccessDailyTaskTemplates: true }),
}));

vi.mock('./app/contexts/AppNavigationContext', () => ({
  AppNavigationProvider: ({ children }) => <>{children}</>,
  useAppNavigation: () => ({ activeVertical: null, setActiveVertical: vi.fn() }),
}));

vi.mock('./app/contexts/TaskBoardContext', () => ({
  TaskBoardProvider: ({ children }) => <>{children}</>,
  useTaskBoard: () => ({ fetchTasks: vi.fn() }),
}));

vi.mock('./app/contexts/WorkspaceFilterContext', () => ({
  WorkspaceFilterProvider: ({ children }) => <>{children}</>,
}));

vi.mock('./app/contexts/MobileLongPressContext', () => ({
  MobileLongPressProvider: ({ children }) => <>{children}</>,
}));

vi.mock('./app/shells/LayoutShell', () => ({
  default: ({ user, onImpersonate }) => (
    <div data-testid="layout-shell">
      Welcome {user?.name}
      {onImpersonate && (
        <button type="button" onClick={() => onImpersonate('inactive-user-99')}>
          Impersonate Inactive
        </button>
      )}
    </div>
  ),
}));

vi.mock('./app/shells/ContentRouter', () => ({
  default: () => <div data-testid="content-router" />,
}));

vi.mock('./components/auth/Login', () => ({
  default: () => <div data-testid="login-screen">Login Screen</div>,
}));

vi.mock('./components/ui/OnlineSyncBanner', () => ({
  default: () => null,
}));

vi.mock('./services/core/systemSettingsService', () => ({
  fetchStartupTutorialsConfig: vi.fn(() => Promise.resolve({ compulsory_show: false, skippable_show: false })),
  resolveEffectiveTutorialStartupMode: vi.fn(() => 'off'),
}));

vi.mock('./services/employees/rulesService', () => ({
  fetchRules: vi.fn(() => Promise.resolve([])),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

const MOCK_SESSION = { user: { id: 'user-123', email: 'test@powerpod.in' } };
const MOCK_USER = {
  id: 'user-123',
  name: 'Alex Engineer',
  email: 'test@powerpod.in',
  roleId: 'master_admin',
  isActive: true,
  assignedVerticals: ['CHARGING_HUBS'],
  verticalPermissions: {},
  baseCapabilities: {},
};

function renderApp() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

async function flushMicrotasks(iterations = 6) {
  for (let i = 0; i < iterations; i += 1) {
    await Promise.resolve();
  }
}

describe('App boot & cloud database connection resilience', () => {
  const originalCaches = window.caches;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.location.hash = '';
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'caches', {
      value: originalCaches,
      configurable: true,
      writable: true,
    });
  });

  it('exits "Connecting to Cloud Database..." and renders Login when unauthenticated', async () => {
    mockGetSession.mockResolvedValueOnce(null);

    renderApp();
    expect(screen.getByText('Connecting to Cloud Database...')).toBeInTheDocument();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-screen')).toBeInTheDocument();
  });

  it('completes cold authenticated boot and renders the layout shell', async () => {
    mockGetSession.mockResolvedValueOnce(MOCK_SESSION);
    mockFetchUserProfile.mockResolvedValueOnce(MOCK_USER);

    renderApp();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Engineer');
  });

  it('hydrates cached profile immediately (Option C SWR) without blocking on slow profile fetch, then refreshes in background', async () => {
    localStorage.setItem('power_project_user', JSON.stringify(MOCK_USER));

    let resolveFreshProfile;
    const slowProfilePromise = new Promise((resolve) => {
      resolveFreshProfile = resolve;
    });

    mockGetSession.mockResolvedValueOnce(MOCK_SESSION);
    mockFetchUserProfile.mockReturnValueOnce(slowProfilePromise);

    renderApp();

    await act(async () => {
      await flushMicrotasks();
    });

    // Splash screen exits immediately using cached profile while network profile is still pending
    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Engineer');
    expect(mockFetchUserProfile).toHaveBeenCalledWith('user-123');

    // Background refresh updates user state cleanly when it resolves
    await act(async () => {
      resolveFreshProfile({ ...MOCK_USER, name: 'Alex Updated' });
      await flushMicrotasks();
    });

    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Updated');
  });

  it('ignores cached profile belonging to a different userId', async () => {
    localStorage.setItem(
      'power_project_user',
      JSON.stringify({ ...MOCK_USER, id: 'other-user-999', name: 'Wrong User' })
    );

    mockGetSession.mockResolvedValueOnce(MOCK_SESSION);
    mockFetchUserProfile.mockResolvedValueOnce(MOCK_USER);

    renderApp();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Engineer');
    expect(screen.queryByText(/Wrong User/)).not.toBeInTheDocument();
  });

  it('does not hang on "Connecting to Cloud Database..." when CacheStorage.keys() stalls on version upgrade', async () => {
    localStorage.setItem('last_app_version', '0.0.1-old');
    Object.defineProperty(window, 'caches', {
      value: {
        keys: vi.fn(() => new Promise(() => {})), // Never resolves
        delete: vi.fn(),
      },
      configurable: true,
      writable: true,
    });

    mockGetSession.mockResolvedValueOnce(null);

    renderApp();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-screen')).toBeInTheDocument();
  });

  it('exits "Connecting to Cloud Database..." on hung getSession() after timeout and recovers on Retry Connection', async () => {
    vi.useFakeTimers();

    // First attempt hangs forever
    mockGetSession.mockReturnValueOnce(new Promise(() => {}));

    renderApp();
    expect(screen.getByText('Connecting to Cloud Database...')).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOT_SESSION_TIMEOUT_MS + 50);
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByText('Connection Timed Out')).toBeInTheDocument();

    // Retry succeeds
    mockGetSession.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: 'Retry Connection' }));

    expect(screen.getByText('Connecting to Cloud Database...')).toBeInTheDocument();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-screen')).toBeInTheDocument();
  });

  it('exits "Connecting to Cloud Database..." on hung cold fetchUserProfile() after timeout and recovers on Retry', async () => {
    vi.useFakeTimers();

    mockGetSession.mockResolvedValueOnce(MOCK_SESSION);
    mockFetchUserProfile.mockReturnValueOnce(new Promise(() => {})); // Never resolves

    renderApp();

    await act(async () => {
      await flushMicrotasks();
      await vi.advanceTimersByTimeAsync(BOOT_PROFILE_TIMEOUT_MS + 50);
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByText('Profile Error')).toBeInTheDocument();
    expect(screen.getByText(/Timed out while loading your profile/i)).toBeInTheDocument();

    // Clicking Retry recovers cleanly
    mockFetchUserProfile.mockResolvedValueOnce(MOCK_USER);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Engineer');
  });

  it('exits "Connecting to Cloud Database..." cleanly when getSession() rejects with a network error', async () => {
    mockGetSession.mockRejectedValueOnce(new Error('Failed to fetch'));

    renderApp();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.queryByText('Connecting to Cloud Database...')).not.toBeInTheDocument();
    expect(screen.getByTestId('login-screen')).toBeInTheDocument();
  });

  it('allows Master Admin to exit impersonation when impersonating an inactive user', async () => {
    mockGetSession.mockResolvedValueOnce(MOCK_SESSION);
    mockFetchUserProfile.mockResolvedValueOnce(MOCK_USER);

    renderApp();

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Engineer');

    // Impersonate an inactive user
    mockFetchUserProfile.mockResolvedValueOnce({
      ...MOCK_USER,
      id: 'inactive-user-99',
      name: 'Inactive User',
      roleId: 'vertical_viewer',
      isActive: false,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Impersonate Inactive' }));

    await act(async () => {
      await flushMicrotasks();
    });

    expect(screen.getByText('Account Pending Activation')).toBeInTheDocument();
    const exitBtn = screen.getByRole('button', { name: 'Exit Impersonation' });
    expect(exitBtn).toBeInTheDocument();

    fireEvent.click(exitBtn);

    expect(screen.getByTestId('layout-shell')).toHaveTextContent('Welcome Alex Engineer');
  });
});
