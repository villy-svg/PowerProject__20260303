// @prod-critical
/**
 * AuthContext.jsx
 * Provides authentication state and identity management to the entire app.
 * Extracts: session, realUser, impersonatedUser, impersonationUsers, profileError,
 *           isAppInitializing, fetchUserProfile, handleImpersonate, handleLogout.
 *
 * CRITICAL IMPLEMENTATION NOTES:
 * 1. The hasBootstrapped ref prevents double profile fetch on startup.
 *    initAppData() fetches the profile on boot; the auth state listener fires
 *    immediately with the current session which would trigger a second concurrent
 *    fetch without this guard.
 * 2. fetchUserProfile is exposed so App.jsx can call it from initAppData().
 */
import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { authService } from '../../services/auth/authService';
import { profileService } from '../../services/auth/profileService';
import { userService } from '../../services/auth/userService';
import { pushNotificationService } from '../../services/core/pushNotificationService';

// Create context with null default — consumers must be inside AuthProvider
const AuthContext = createContext(null);

/**
 * AuthProvider
 * Wraps the application and provides auth state to all descendants.
 * Must be placed above any component that calls useAuth().
 */
export function AuthProvider({ children }) {
  // ── Initialization State ──────────────────────────────────────────────────
  const [isAppInitializing, setIsAppInitializing] = useState(true);

  // ── Session & Identity ────────────────────────────────────────────────────
  const [session, setSession] = useState(null);
  const [realUser, setRealUser] = useState(null);
  const [impersonatedUser, setImpersonatedUser] = useState(null);
  const [impersonationUsers, setImpersonationUsers] = useState([]);
  const [profileError, setProfileError] = useState(null);

  // ── Bootstrap Guard ───────────────────────────────────────────────────────
  // The auth state listener fires once immediately with the current session.
  // We skip that first fire because initAppData (in App.jsx) already handles it.
  const hasBootstrapped = useRef(false);

  // ── Derived ───────────────────────────────────────────────────────────────
  // The effective user is the impersonated user if active, else the real user.
  const user = impersonatedUser || realUser;

  // ── Actions ───────────────────────────────────────────────────────────────

  /**
   * hydrateCachedUserProfile — Synchronously hydrate realUser from localStorage
   * when a matching cached profile exists for userId (stale-while-revalidate boot).
   * Always followed by a background fetchUserProfile() to enforce fresh RBAC/active status.
   */
  const hydrateCachedUserProfile = useCallback((userId) => {
    if (!userId) return null;
    try {
      const raw = localStorage.getItem('power_project_user');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.id === userId && parsed.roleId) {
        setRealUser(parsed);
        setProfileError(null);
        return parsed;
      }
    } catch (err) {
      console.warn('[AuthContext] Failed to parse cached user profile:', err);
    }
    return null;
  }, []);

  /**
   * fetchUserProfile — Load profile from Supabase by userId.
   * Called by: initAppData() in App.jsx, and the auth state listener below.
   * EXPOSED in context so App.jsx can call it during app initialization.
   */
  const fetchUserProfile = useCallback(async (userId) => {
    try {
      const userData = await profileService.fetchUserProfile(userId);
      setRealUser(userData);
      setProfileError(null);
      return userData;
    } catch (error) {
      console.error('[AuthContext] Error fetching user profile:', error);
      setProfileError(error.message);
      return null;
    }
  }, []);

  /**
   * handleImpersonate — Switch the effective user identity.
   * Passing null stops impersonation and restores the real user.
   */
  const handleImpersonate = useCallback(async (targetUserId) => {
    if (!targetUserId) {
      setImpersonatedUser(null);
      return;
    }
    try {
      const targetProfile = await profileService.fetchUserProfile(targetUserId);
      setImpersonatedUser(targetProfile);
    } catch (error) {
      console.error('[AuthContext] Impersonation failed:', error);
    }
  }, []);

  /**
   * handleLogout — Remove active device push registration (while JWT is still valid),
   * sign out, and clear profile error state + user-scoped local caches.
   */
  const handleLogout = useCallback(async () => {
    // Bounded 2s best-effort cleanup so shared devices never leak notifications
    // and offline logouts never hang.
    await pushNotificationService.unregisterCurrentDevicePush(2000);
    await authService.signOut();
    // Clear user-scoped caches on logout so another user on the same device never sees stale data
    try {
      localStorage.removeItem('power_project_user');
      localStorage.removeItem('powerpod_tasks_v5');
      localStorage.removeItem('powerpod_tasks_version');
      localStorage.removeItem('powerpod_tasks_meta');
      localStorage.removeItem('power_project_cache_verticals');
      localStorage.removeItem('power_project_cache_verticals_ts');
      localStorage.removeItem('power_project_react_query_cache');
      pushNotificationService.clearAllSyncedPushCaches();
    } catch (err) {
      console.warn('[AuthContext] Failed to clear local caches on logout:', err);
    }
    setProfileError(null);
  }, []);

  // ── Auth State Listener ───────────────────────────────────────────────────
  // Listens for login / logout events AFTER the initial bootstrap.
  // The hasBootstrapped ref prevents double-fetch on startup.
  useEffect(() => {
    const subscription = authService.onAuthStateChange((_event, newSession) => {
      // Skip the first fire — initAppData in App.jsx handles the initial load
      if (!hasBootstrapped.current) {
        hasBootstrapped.current = true;
        return;
      }
      setSession(newSession);
      if (newSession) {
        fetchUserProfile(newSession.user.id);
      } else {
        setRealUser(null);
        setImpersonatedUser(null);
        setImpersonationUsers([]);
      }
    });
    return () => subscription.unsubscribe();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Foreground Permission Sync ────────────────────────────────────────────
  // Re-fetch user profile (and RBAC permissions) when the app returns to the
  // foreground so admin permission updates take effect without re-login.
  // Uses visibilitychange only (no duplicate window focus listener) and a 5-min
  // cooldown to prevent DB storms during rapid app switches on mobile.
  // Postgres RLS still enforces revoked permissions immediately on every request.
  const FOREGROUND_PROFILE_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
  const lastProfileRefreshRef = useRef(0);
  useEffect(() => {
    if (!session?.user?.id) return;
    // Seed cooldown on session mount so immediate visibility jitter right after boot is ignored
    lastProfileRefreshRef.current = Date.now();
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastProfileRefreshRef.current < FOREGROUND_PROFILE_REFRESH_COOLDOWN_MS) return;
      lastProfileRefreshRef.current = now;
      fetchUserProfile(session.user.id);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [session?.user?.id, fetchUserProfile]);

  // ── Impersonation User List ───────────────────────────────────────────────
  // Only loaded for master_admin users. Deferred briefly so it does not compete
  // with primary task & dashboard queries during initial boot.
  useEffect(() => {
    if (realUser?.roleId !== 'master_admin') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      userService.fetchUsers()
        .then(data => {
          if (!cancelled) setImpersonationUsers(data);
        })
        .catch(err => console.error('[AuthContext] Impersonation users failed to load:', err));
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [realUser?.roleId]);

  // ── localStorage Persistence ──────────────────────────────────────────────
  useEffect(() => {
    if (realUser) {
      localStorage.setItem('power_project_user', JSON.stringify(realUser));
    }
  }, [realUser]);

  // ── Context Value ─────────────────────────────────────────────────────────
  // B5 FIX: Wrap in useMemo to prevent all useAuth() consumers from re-rendering
  // on every AuthContext state change. Without this, any state update (e.g. localStorage
  // write) triggers a re-render cascade across the entire app.
  const value = useMemo(() => ({
    // State
    isAppInitializing,
    setIsAppInitializing,
    session,
    setSession,
    user,
    realUser,
    impersonatedUser,
    impersonationUsers,
    profileError,
    setProfileError,
    // Actions
    hydrateCachedUserProfile,
    fetchUserProfile,
    handleImpersonate,
    handleLogout,
  }), [
    isAppInitializing, setIsAppInitializing,
    session, setSession,
    user, realUser,
    impersonatedUser, impersonationUsers,
    profileError, setProfileError,
    hydrateCachedUserProfile, fetchUserProfile, handleImpersonate, handleLogout,
  ]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

/**
 * useAuth — Custom hook to consume AuthContext.
 * Throws if called outside AuthProvider (catches missing provider early).
 */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('[useAuth] Must be used inside <AuthProvider>. Check main.jsx wrapping.');
  }
  return ctx;
}
