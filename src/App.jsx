// @prod-critical
import React, { useState, useEffect, Suspense, lazy } from 'react';
import { useTheme } from './theme/useTheme';
import './App.css';
import './components/layout/Header.css';

// Services — Core
import { verticalService } from './services/core/verticalService';
import { authService } from './services/auth/authService';

// Hooks
import { useAuth } from './app/contexts/AuthContext';
import { AppNavigationProvider, useAppNavigation } from './app/contexts/AppNavigationContext';
import { TaskBoardProvider } from './app/contexts/TaskBoardContext';
import { WorkspaceFilterProvider } from './app/contexts/WorkspaceFilterContext';
import { MobileLongPressProvider } from './app/contexts/MobileLongPressContext';
import { useRBAC } from './hooks/useRBAC';
import { useOTAUpdate } from './hooks/useOTAUpdate';
import { useVisualViewport } from './hooks/useVisualViewport';
import { PushNotificationProvider } from './app/contexts/PushNotificationContext';
import { PushNotificationOverlays } from './components/ui/NotificationPermissionModal';

// Shell components
import LayoutShell from './app/shells/LayoutShell';
import ContentRouter from './app/shells/ContentRouter';

// Constants
import { VERTICALS as STATIC_VERTICALS, VERTICAL_LIST as STATIC_VERTICAL_LIST, updateStaticVerticals } from './constants/verticals';
import { DEFAULT_ROLE_PERMISSIONS } from './constants/roles';
import { APP_VERSION } from './constants/appVersion';

import Login from './components/auth/Login';
import PendingActivation from './components/auth/PendingActivation';
import ProfileNameSetup from './components/auth/ProfileNameSetup';
import OnlineSyncBanner from './components/ui/OnlineSyncBanner';
import TutorialSlideshowViewer from './features/tutorials/TutorialSlideshowViewer';
// Import TUTORIAL_FLOWS directly from flows.js so TutorialHub stays code-split
import { TUTORIAL_FLOWS } from './features/tutorials/flows';
import { buildRuleFlow } from './features/tutorials/tutorialUtils';
import { fetchRules } from './services/employees/rulesService';
import {
  fetchStartupTutorialsConfig,
  resolveEffectiveTutorialStartupMode,
} from './services/core/systemSettingsService';
import { LOGO_KEYWORD_MAPPINGS } from './features/tutorials/logoConfig';
import OTAUpdateToast from './components/ota/OTAUpdateToast';
import OTARestartModal from './components/ota/OTARestartModal';
import AttendanceExportToast from './verticals/Employees/attendance/components/AttendanceExportToast';
import { otaUpdateService } from './services/core/otaUpdateService';
import { OTAContextProvider } from './app/contexts/OTAContext';

// Lazy-load public-only QR support route so it doesn't bloat authenticated initial boot
const PublicSupportForm = lazy(() => import('./components/public/PublicSupportForm'));

// TanStack Query Imports
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 1000 * 60 * 60 * 24, // Keep cached data for 24 hours
      staleTime: 1000 * 60 * 5,    // Consider data stale after 5 minutes
      refetchOnWindowFocus: false,
    },
  },
});

const localStoragePersister = createSyncStoragePersister({
  storage: window.localStorage,
  key: 'power_project_react_query_cache',
});


// Native platform detection (guards native-only startup logic on web)
import { Capacitor } from '@capacitor/core';

// Assets — use 31KB PNG instead of 273KB auto-traced SVG on the critical boot path
import powerLogo from './assets/powerpod-logo.png';

// Bounded boot timeouts prevent the splash screen from hanging indefinitely on stalled
// Supabase token refreshes, Web Lock contention, or flaky mobile/WebView networks.
export const BOOT_SESSION_TIMEOUT_MS = 8000;
export const BOOT_PROFILE_TIMEOUT_MS = 10000;

function withTimeout(promise, ms, errorMessage) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(errorMessage);
      err.code = 'BOOT_TIMEOUT';
      reject(err);
    }, ms);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
}

/**
 * AppShell handles the main authenticated UI layout.
 * It consumes context from Auth, Navigation, and TaskBoard providers.
 */
function AppShell({ verticals, verticalList }) {
  const { darkMode } = useTheme();
  const {
    activeVertical, setActiveVertical,
  } = useAppNavigation();

  const {
    session,
    user, realUser, impersonatedUser, impersonationUsers,
    profileError,
    fetchUserProfile,
    handleImpersonate,
    handleLogout,
  } = useAuth();

  const [rolePermissions, setRolePermissions] = useState(() => {
    const saved = localStorage.getItem('power_project_permissions');
    const defaults = DEFAULT_ROLE_PERMISSIONS;
    if (!saved) return defaults;
    try {
      const parsed = JSON.parse(saved);
      const merged = { ...defaults };
      Object.keys(parsed).forEach(role => {
        merged[role] = { ...defaults[role], ...parsed[role] };
      });
      return merged;
    } catch {
      return defaults;
    }
  });

  const currentUserPermissions = useRBAC(user, activeVertical, verticals);

  // OTA Update — exposes multi-stage state for toast and restart modal UI
  const otaState = useOTAUpdate();
  const {
    updateDetected,
    updateVersion,
    isApplying,
    showRestartModal,
    nativeApkVersion,
    apkTargetVersion,
    showApkUpdateModal,
    dismissUpdateToast,
    dismissRestartModal,
    dismissApkUpdateModal,
    downloadApkUpdate,
  } = otaState;

  // Push notifications are provided once via <PushNotificationProvider user={realUser}> below
  // so Master Admin impersonation never binds the admin's device to an impersonated user,
  // and foreground pushes update both NotificationBell and FloatingToast in sync.

  // Onboarding Slideshow Autoplay State (Queue-based sequential player)
  const [tutorialQueue, setTutorialQueue] = useState([]);
  const [currentTutorialIndex, setCurrentTutorialIndex] = useState(-1);

  const rawOnboardingFlow = TUTORIAL_FLOWS.find(f => f.layout === 'onboarding');
  const onboardingFlow = React.useMemo(() => {
    if (!rawOnboardingFlow) return null;
    
    // Apply metadata overrides (title, description, category) from local storage
    let flow = { ...rawOnboardingFlow };
    const metaOverrideKey = `powerpod_tutorial_meta_override_${flow.id}`;
    const metaOverrideStr = localStorage.getItem(metaOverrideKey);
    if (metaOverrideStr) {
      try {
        const parsedMeta = JSON.parse(metaOverrideStr);
        flow.title = parsedMeta.title ?? flow.title;
        flow.description = parsedMeta.description ?? flow.description;
        flow.category = parsedMeta.category ?? flow.category;
      } catch (e) {
        console.error('[AppShell] Meta override parse failed for onboarding:', e);
      }
    }

    // 1. Check for full array override (supports add/delete slides)
    const arrayOverrideKey = `powerpod_tutorial_override_array_${flow.id}`;
    const arrayOverrideStr = localStorage.getItem(arrayOverrideKey);
    if (arrayOverrideStr) {
      try {
        const parsedArray = JSON.parse(arrayOverrideStr);
        if (Array.isArray(parsedArray)) {
          return {
            ...flow,
            desktopSlides: parsedArray,
            mobileSlides: parsedArray
          };
        }
      } catch (e) {
        console.error('[AppShell] Array override parse failed for onboarding flow:', e);
      }
    }

    // 2. Check for legacy index-based override
    const legacyOverrideKey = `powerpod_tutorial_override_${flow.id}`;
    const legacyOverrideStr = localStorage.getItem(legacyOverrideKey);
    if (!legacyOverrideStr) return flow;

    try {
      const overrides = JSON.parse(legacyOverrideStr);
      const mapOverride = (slidesList) => slidesList.map((slide, idx) => {
        if (overrides[idx]) {
          return {
            ...slide,
            title: overrides[idx].title ?? slide.title,
            text: overrides[idx].text ?? slide.text ?? slide.caption,
            caption: overrides[idx].text ?? slide.caption
          };
        }
        return slide;
      });

      return {
        ...flow,
        desktopSlides: mapOverride(flow.desktopSlides || []),
        mobileSlides: mapOverride(flow.mobileSlides || [])
      };
    } catch (e) {
      console.error('[AppShell] Legacy override parse failed for onboarding flow:', e);
      return flow;
    }
  }, [rawOnboardingFlow]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const isCtrlShiftR = e.ctrlKey && e.shiftKey && (e.key === 'R' || e.key === 'r' || e.keyCode === 82);
      const isCtrlF5 = e.ctrlKey && (e.key === 'F5' || e.keyCode === 116);
      if (isCtrlShiftR || isCtrlF5) {
        console.log('[App] Hard reload detected via keypress. Clearing intro tutorial seen flags...');
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith('intro_tutorial_seen')) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, []);

  useEffect(() => {
    const checkOnboarding = async () => {
      if (user && user.isActive !== false && user.roleId !== 'master_admin') {
        const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
        // Use a stable (non-versioned) storage key so routine OTA updates do not
        // re-trigger the startup policy/rules slideshow for users who already saw it.
        const storageKey = isStandalone ? 'intro_tutorial_seen_standalone' : 'intro_tutorial_seen';
        const legacyPrefix = isStandalone ? 'intro_tutorial_seen_standalone_' : 'intro_tutorial_seen_';
        let seen = localStorage.getItem(storageKey);

        // Migrate any existing versioned flag (e.g. intro_tutorial_seen_2.4.6) so
        // current users are not re-prompted after upgrading to this release.
        if (!seen) {
          for (let i = 0; i < localStorage.length; i += 1) {
            const k = localStorage.key(i);
            const matchesMode = k
              && k.startsWith(legacyPrefix)
              && (isStandalone || !k.startsWith('intro_tutorial_seen_standalone_'));
            if (matchesMode && localStorage.getItem(k) === 'true') {
              localStorage.setItem(storageKey, 'true');
              seen = 'true';
              break;
            }
          }
        }

        if (!seen) {
          try {
            // Evaluate global Master Admin startup tutorial toggles before queueing
            const config = await fetchStartupTutorialsConfig();
            if (!config.compulsory_show && !config.skippable_show) {
              return;
            }

            // Load all active rules so per-tutorial startup overrides apply to any tutorial
            const rulesData = await fetchRules({ activeOnly: true });

            const queue = [];
            if (onboardingFlow) {
              const introMode = resolveEffectiveTutorialStartupMode(onboardingFlow.id, config);
              if (introMode !== 'off') {
                queue.push({ ...onboardingFlow, _startupMode: introMode });
              }
            }

            rulesData.forEach(rule => {
              const ruleFlow = buildRuleFlow(rule);
              const ruleMode = resolveEffectiveTutorialStartupMode(ruleFlow.id, config, rule);
              if (ruleMode !== 'off') {
                queue.push({ ...ruleFlow, _startupMode: ruleMode });
              }
            });

            if (queue.length > 0) {
              setTutorialQueue(queue);
              setCurrentTutorialIndex(0);
            }
          } catch (err) {
            console.error('Error loading onboarding rules:', err);
            if (onboardingFlow) {
              setTutorialQueue([{ ...onboardingFlow, _startupMode: 'skippable' }]);
              setCurrentTutorialIndex(0);
            }
          }
        }
      }
    };
    checkOnboarding();
  }, [user, onboardingFlow]);

  const handleCloseTutorial = (completed = false) => {
    const activeTutorial = tutorialQueue[currentTutorialIndex];
    const isMasterAdmin = user?.roleId === 'master_admin';
    const isCompulsoryTutorial = activeTutorial?._startupMode === 'compulsory';

    // Enforcement: do not allow skip unless completed, master admin, or tutorial is skippable
    if (!completed && !isMasterAdmin && isCompulsoryTutorial) {
      alert("You must complete this compulsory tutorial. Skipping is not allowed.");
      return;
    }

    if (currentTutorialIndex < tutorialQueue.length - 1) {
      setCurrentTutorialIndex(currentTutorialIndex + 1);
    } else {
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
      const storageKey = isStandalone ? 'intro_tutorial_seen_standalone' : 'intro_tutorial_seen';
      localStorage.setItem(storageKey, 'true');
      setTutorialQueue([]);
      setCurrentTutorialIndex(-1);
    }
  };

  // SECURITY VALIDATION: Enforces vertical access based on RBAC rules.
  useEffect(() => {
    if (!user || !activeVertical) return;

    const isMasterAdmin = user.roleId === 'master_admin';
    const isGlobalScope = currentUserPermissions.scope === 'global';
    
    // Special Master Admin-only views (rule_management is allowed for EMPLOYEES Vertical Admin via canAccessConfig)
    const isSpecialAdminView = ['user_management', 'role_management'].includes(activeVertical);
    if (isSpecialAdminView && !isMasterAdmin) {
      // 'rbac_guard' source: security rejection — not a real user navigation
      setActiveVertical(null, 'rbac_guard');
      return;
    }

    if (activeVertical === 'configuration' && !currentUserPermissions.canAccessConfig) {
      setActiveVertical(null, 'rbac_guard');
      return;
    }

    const verticalConfigViews = [
      'hub_management',
      'hub_function_management',
      'cleaning_qr_generator',
      'department_management',
      'employee_role_management',
      'rule_management',
      'billing_partner_management',
    ];
    if (verticalConfigViews.includes(activeVertical) && !isMasterAdmin && !currentUserPermissions.canAccessConfig) {
      setActiveVertical(null, 'rbac_guard');
      return;
    }

    if (activeVertical === 'daily_task_templates' && !currentUserPermissions.canAccessDailyTaskTemplates) {
      setActiveVertical(null, 'rbac_guard');
      return;
    }

    const verticalKeys = Object.keys(verticals);
    if (verticalKeys.includes(activeVertical)) {
      const isAssigned = user.assignedVerticals?.includes(activeVertical);
      if (!isAssigned && !isGlobalScope) {
        setActiveVertical(null, 'rbac_guard');
      }
    }
  }, [user, activeVertical, currentUserPermissions, verticals, setActiveVertical]);

  // Sync Local Preferences
  useEffect(() => { 
    localStorage.setItem('power_project_permissions', JSON.stringify(rolePermissions)); 
  }, [rolePermissions]);

  // Profile Error or Missing Profile gates
  if (!user) {
    return (
      <div className="app-container" data-theme={darkMode ? 'dark' : 'light'}>
        <div className="loading-screen-layout">
          {profileError ? (
            <>
              <h2 className="error-heading">Profile Error</h2>
              <p className="error-message-text">{profileError}</p>
              <div className="loading-screen-actions">
                {session?.user?.id && (
                  <button
                    onClick={() => fetchUserProfile(session.user.id)}
                    className="halo-button"
                  >
                    Retry
                  </button>
                )}
                <button onClick={handleLogout} className="halo-button error-logout-btn">
                  Sign Out & Try Again
                </button>
              </div>
            </>
          ) : (
            <>
              <h2>Finalizing Profile...</h2>
              <p>Just a moment while we set up your workspace.</p>
            </>
          )}
        </div>
      </div>
    );
  }

  // Security gate: Block inactive real users from entering the layout or fetching any further workspace data.
  // If a Master Admin is impersonating an inactive user, show PendingActivation with an exit-impersonation button
  // so they are never locked out of their own session.
  if (realUser?.isActive === false) {
    return <PendingActivation onLogout={handleLogout} />;
  }
  if (impersonatedUser?.isActive === false) {
    return (
      <PendingActivation
        onLogout={handleLogout}
        onStopImpersonating={() => handleImpersonate(null)}
      />
    );
  }

  // Profile gate: Block users who registered without a name until they provide one.
  // Triggered when user_profiles.name is empty (needsNameSetup: true from profileService).
  if (user.needsNameSetup) {
    return <ProfileNameSetup />;
  }

  const isPushPromptBlocked = Boolean(
    (currentTutorialIndex >= 0 && tutorialQueue[currentTutorialIndex]) ||
    showRestartModal ||
    showApkUpdateModal
  );

  // ─── LAYOUT SHELL SWITCHOVER ───────────────────────────────────────
  // All chrome (sidebar, header, nav) is now handled by LayoutShell.
  // AppShell only provides data props and renders ContentRouter.
  // OTAContextProvider & PushNotificationProvider wrap the shell so UserProfile,
  // NotificationBell, and overlays share state without prop drilling.
  return (
    <PushNotificationProvider user={realUser}>
      <OTAContextProvider value={otaState}>
        <>
          <LayoutShell
            user={user}
            permissions={currentUserPermissions}
            verticals={verticals}
            verticalList={verticalList}
            onLogout={handleLogout}
            realUser={realUser}
            impersonatedUser={impersonatedUser}
            impersonationUsers={impersonationUsers}
            onImpersonate={handleImpersonate}
          >
            <ContentRouter
              verticals={verticals}
              verticalList={verticalList}
              permissions={currentUserPermissions}
              rolePermissions={rolePermissions}
              setRolePermissions={setRolePermissions}
            />
          </LayoutShell>

          <PushNotificationOverlays blocked={isPushPromptBlocked} />

        {currentTutorialIndex >= 0 && tutorialQueue[currentTutorialIndex] && (
          <TutorialSlideshowViewer
            flow={tutorialQueue[currentTutorialIndex]}
            platform={window.innerWidth <= 768 ? 'mobile' : 'desktop'}
            onClose={handleCloseTutorial}
            user={user}
            permissions={
              tutorialQueue[currentTutorialIndex]._startupMode === 'skippable'
                ? { ...currentUserPermissions, canSkipTutorial: true }
                : currentUserPermissions
            }
            preventSkip={
              tutorialQueue[currentTutorialIndex]._startupMode === 'compulsory' &&
              user?.roleId !== 'master_admin'
            }
            onlyFirstSlide={true}
          />
        )}

        {/* OTA Stage 1: Update detected toast — shown while download runs in background */}
        {updateDetected && (
          <OTAUpdateToast
            version={updateVersion}
            isApplying={isApplying}
            onDismiss={dismissUpdateToast}
          />
        )}

        {/* Non-blocking background Attendance `.xlsx` export progress toast */}
        <AttendanceExportToast />

        {/* OTA Stage 3: Restart modal — shown after bundle download completes */}
        {showRestartModal && (
          <OTARestartModal
            currentVersion={APP_VERSION}
            newVersion={updateVersion}
            onRestartNow={() => otaUpdateService.restartNow()}
            onRestartLater={dismissRestartModal}
          />
        )}

        {/* Native APK Update modal — shown when installed APK is older than MIN_NATIVE_APK_VERSION */}
        {showApkUpdateModal && !showRestartModal && (
          <OTARestartModal
            mode="apk"
            currentVersion={nativeApkVersion}
            newVersion={apkTargetVersion || APP_VERSION}
            onDownloadApk={downloadApkUpdate}
            onDismiss={dismissApkUpdateModal}
          />
        )}
        </>
      </OTAContextProvider>
    </PushNotificationProvider>
  );
}

function App() {
  const { darkMode } = useTheme();
  useVisualViewport();
  const {
    isAppInitializing, setIsAppInitializing,
    session, setSession,
    user,
    hydrateCachedUserProfile,
    fetchUserProfile,
    setProfileError,
  } = useAuth();
  const [bootError, setBootError] = useState(null);
  const [bootAttempt, setBootAttempt] = useState(0);

  const handleRetryBoot = () => {
    setBootError(null);
    setProfileError(null);
    setIsAppInitializing(true);
    setBootAttempt((prev) => prev + 1);
  };
  
  // Seed verticals from localStorage cache (or static defaults) so boot never blocks on verticals fetch
  const [verticalState, setVerticalState] = useState(() => {
    const cached = verticalService.getCachedVerticals();
    if (cached?.list?.length > 0 && cached?.map) {
      return { map: cached.map, list: cached.list };
    }
    return { map: STATIC_VERTICALS, list: STATIC_VERTICAL_LIST };
  });
  const { map: verticals, list: verticalList } = verticalState;

  // Keep static vertical registry synchronized whenever verticalList changes
  useEffect(() => {
    if (verticalList && verticalList.length > 0) {
      updateStaticVerticals(verticalList);
    }
  }, [verticalList]);

  // Unified Initial Data Load (auth blocks boot with a bounded timeout;
  // cache cleanup, verticals, and stale-while-revalidate profile refresh run in background)
  useEffect(() => {
    let cancelled = false;

    const initAppData = async () => {
      const bootStart = performance.now();
      let getSessionMs = null;
      let fetchProfileMs = null;
      let usedCachedProfile = false;

      try {
        // --- Cache Auto-Clean Logic (non-blocking) ---
        // Only clear non-Workbox legacy caches on an actual version upgrade.
        // Never await CacheStorage on the critical boot path so a stalled WebView
        // CacheStorage API can never trap the app on the splash screen.
        const cachedVersion = localStorage.getItem('last_app_version');
        if (cachedVersion !== APP_VERSION) {
          localStorage.setItem('last_app_version', APP_VERSION);
          if (cachedVersion !== null && window.caches) {
            console.log(`[Cache] Version upgrade: ${cachedVersion} -> ${APP_VERSION}. Clearing legacy caches in background...`);
            window.caches.keys()
              .then((keys) => {
                const legacyKeys = keys.filter((key) => !key.startsWith('workbox-precache'));
                return Promise.all(legacyKeys.map((key) => window.caches.delete(key)));
              })
              .catch((e) => {
                console.warn('[Cache] Failed to clear legacy caches:', e);
              });
          }
        }
        // ---------------------------------------------

        // Refresh verticals in the background only when the 6-hour localStorage cache is stale.
        // Prevents every OTA reload / cold boot from hitting the `verticals` table unnecessarily.
        if (!verticalService.isCacheFresh?.()) {
          const verticalsStart = performance.now();
          verticalService.getVerticals()
            .then((vResult) => {
              const verticalsMs = Math.round(performance.now() - verticalsStart);
              console.info(`[Perf:Boot] getVerticals (background): ${verticalsMs}ms`);
              if (!cancelled && vResult?.list && vResult.list.length > 0) {
                setVerticalState({ map: vResult.map, list: vResult.list });
                updateStaticVerticals(vResult.list);
              }
            })
            .catch((err) => {
              console.warn('Falling back to cached/static verticals.', err);
            });
        }

        const sessionStart = performance.now();
        const sessionData = await withTimeout(
          authService.getSession(),
          BOOT_SESSION_TIMEOUT_MS,
          'Connection to cloud database timed out. Please check your internet connection and try again.'
        );
        getSessionMs = Math.round(performance.now() - sessionStart);

        if (cancelled) return;
        setBootError(null);
        setSession(sessionData);

        if (sessionData) {
          const profileStart = performance.now();
          // Option C (Stale-While-Revalidate): hydrate cached user profile immediately
          // for returning users so boot exits the splash screen without waiting on 2-4
          // sequential Supabase round-trips, while refreshing RBAC/active status in background.
          const cachedProfile = hydrateCachedUserProfile(sessionData.user.id);
          if (cachedProfile) {
            usedCachedProfile = true;
            withTimeout(
              fetchUserProfile(sessionData.user.id),
              BOOT_PROFILE_TIMEOUT_MS,
              'Background profile refresh timed out.'
            )
              .then(() => {
                const bgMs = Math.round(performance.now() - profileStart);
                console.info(`[Perf:Boot] fetchUserProfile (background SWR): ${bgMs}ms`);
              })
              .catch((err) => {
                console.warn('[App] Background profile refresh failed:', err);
              });
          } else {
            try {
              await withTimeout(
                fetchUserProfile(sessionData.user.id),
                BOOT_PROFILE_TIMEOUT_MS,
                'Timed out while loading your profile. Please check your connection and try again.'
              );
              fetchProfileMs = Math.round(performance.now() - profileStart);
            } catch (profileErr) {
              console.error('App Profile Initialization Error:', profileErr);
              if (!cancelled) {
                setProfileError(profileErr.message || 'Failed to load profile.');
              }
            }
          }
        }
      } catch (err) {
        console.error('App Initialization Error:', err);
        if (!cancelled && err?.code === 'BOOT_TIMEOUT') {
          setBootError(err.message);
        }
      } finally {
        if (!cancelled) {
          const totalBlockingInitMs = Math.round(performance.now() - bootStart);
          console.info('[Perf:Boot] Startup timings:', {
            getSessionMs,
            fetchProfileMs,
            usedCachedProfile,
            totalBlockingInitMs,
          });
          setIsAppInitializing(false);
        }
      }
    };
    initAppData();

    return () => {
      cancelled = true;
    };
  }, [bootAttempt, fetchUserProfile, hydrateCachedUserProfile, setIsAppInitializing, setProfileError, setSession]);

  useEffect(() => {
    // Platform guard (hybrid-mobile-deployment §4): only pre-request native geolocation
    // on Capacitor mobile apps so web boot doesn't import @capacitor/geolocation or prompt.
    if (!Capacitor.isNativePlatform()) return;

    const requestLocationOnStartup = async () => {
      try {
        const { Geolocation } = await import('@capacitor/geolocation');
        let status = await Geolocation.checkPermissions();
        if (status.location !== 'granted') {
          await Geolocation.requestPermissions();
        }
      } catch (err) {
        console.warn('[App] Geolocation request on startup failed or unsupported:', err);
      }
    };
    requestLocationOnStartup();
  }, []);

  // ─── PUBLIC ROUTE BYPASS ─────────────────────────────────────────────────
  // Must be FIRST — before loading screen and before session check.
  // Anonymous QR code users must never see the login page.
  if (window.location.hash.startsWith('#/support')) {
    return (
      <Suspense fallback={<div className="loading-screen-layout"><p>Loading support form...</p></div>}>
        <PublicSupportForm />
      </Suspense>
    );
  }

  if (isAppInitializing) {
    return (
      <div className="app-container" data-theme={darkMode ? 'dark' : 'light'}>
        <div className="loading-screen-layout">
          <img src={powerLogo} className="loading-logo" alt="logo" />
          <h2>Connecting to Cloud Database...</h2>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="app-container" data-theme={darkMode ? 'dark' : 'light'}>
        <div className="loading-screen-layout">
          <img src={powerLogo} className="loading-logo" alt="logo" />
          <h2 className="error-heading">Connection Timed Out</h2>
          <p className="error-message-text">{bootError}</p>
          <div className="loading-screen-actions">
            <button onClick={handleRetryBoot} className="halo-button">
              Retry Connection
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="app-container" data-theme={darkMode ? 'dark' : 'light'}>
        <Login />
      </div>
    );
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{ persister: localStoragePersister }}
    >
      <AppNavigationProvider verticals={verticals}>
        <TaskBoardProvider user={user} verticals={verticals}>
          <WorkspaceFilterProvider>
            <MobileLongPressProvider>
              <OnlineSyncBanner />
              <AppShell verticals={verticals} verticalList={verticalList} />
            </MobileLongPressProvider>
          </WorkspaceFilterProvider>
        </TaskBoardProvider>
      </AppNavigationProvider>
    </PersistQueryClientProvider>
  );
}

export default App;