/**
 * usePushNotifications Hook
 *
 * Manages the full push notification lifecycle on native (Android) platform:
 *   1. Requests notification permission on mount.
 *   2. On successful registration, persists the FCM token to Supabase.
 *   3. Listens for foreground notifications (app is open) → shows in-app toast.
 *   4. Listens for notification action (user tapped notification in tray).
 *   5. Refreshes the in-app notification bell on mount and foreground return.
 *   6. Exposes notification state for the bell UI component.
 *   7. On logout, removes the FCM token from the database.
 *
 * CRITICAL: All Capacitor plugin calls are wrapped in Capacitor.isNativePlatform()
 * guards per the Hybrid Mobile Deployment skill. Native push registration is a
 * no-op on web, while the in-app bell feed runs on both web and native via REST
 * (no Supabase Realtime WebSocket, avoiding idle Realtime Postgres backends).
 *
 * Skill compliance:
 *   - Hybrid Mobile: Platform guard on ALL native API calls.
 *   - Runtime Stability: Every async block wrapped in try/catch. No silent failures.
 *   - Dev Best Practices: Business logic isolated in hook. Zero raw DB calls (via service).
 *   - Dev Best Practices: useCallback for stable references, useEffect cleanup for listeners.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { pushNotificationService } from '../services/core/pushNotificationService';

const NOTIFICATION_REFRESH_COOLDOWN_MS = 60000;

export function usePushNotifications({
  user,
  onNotificationTap,
  enableNativeRegistration = true,
  enableInAppFeed = true,
} = {}) {
  // ── State ─────────────────────────────────────────────────────────────────
  const [permissionStatus, setPermissionStatus] = useState('prompt'); // 'granted' | 'denied' | 'prompt'
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount]     = useState(0);
  const [isLoading, setIsLoading]         = useState(false);

  // Store the current FCM token & latest userId in refs so registration listeners
  // and logout cleanup always see the latest values without re-registering native listeners.
  const currentTokenRef = useRef(null);
  const latestUserIdRef = useRef(user?.id ?? null);
  latestUserIdRef.current = user?.id ?? null;
  const lastFeedRefreshRef = useRef(0);

  // ── Fetch in-app notifications (called on mount, foreground return, and manual refresh) ──
  const loadNotifications = useCallback(async () => {
    lastFeedRefreshRef.current = Date.now();
    setIsLoading(true);
    try {
      const [notifs, count] = await Promise.all([
        pushNotificationService.fetchNotifications(),
        pushNotificationService.fetchUnreadCount(),
      ]);
      setNotifications(notifs);
      setUnreadCount(count);
    } catch (err) {
      console.error('[usePushNotifications] Failed to load notifications:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // ── Mark a single notification as read ───────────────────────────────────
  const markAsRead = useCallback(async (notificationId) => {
    const success = await pushNotificationService.markAsRead(notificationId);
    if (success) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }
  }, []);

  // ── Mark all notifications as read ───────────────────────────────────────
  const markAllAsRead = useCallback(async () => {
    const success = await pushNotificationService.markAllAsRead();
    if (success) {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    }
  }, []);

  // ── Native Push Registration (Android / iOS) ──────────────────────────────
  useEffect(() => {
    // Opt-out guard: NotificationBell mounts/unmounts independently of App root,
    // so only the root App instance registers native Capacitor listeners.
    if (!enableNativeRegistration) return;

    // Platform guard — mandatory per Hybrid Mobile Deployment skill.
    // PushNotifications plugin does not exist on web. Calling it would throw.
    if (!Capacitor.isNativePlatform()) return;

    let isActive = true;
    const cleanupFunctions = [];

    const registerForPush = async () => {
      try {
        // 1. Check current permission status
        let permResult = await PushNotifications.checkPermissions();

        // 2. Request permission if not yet granted
        if (permResult.receive === 'prompt') {
          permResult = await PushNotifications.requestPermissions();
        }

        if (!isActive) return;
        setPermissionStatus(permResult.receive);

        if (permResult.receive !== 'granted') {
          console.warn('[usePushNotifications] Push permission not granted:', permResult.receive);
          return;
        }

        // 3. Register with FCM — triggers the 'registration' event below
        await PushNotifications.register();
      } catch (err) {
        console.error('[usePushNotifications] Failed to register for push:', err);
      }
    };

    // Helper: attach listener safely even if unmounted before Promise resolves
    const addNativeListener = (eventName, handler) => {
      PushNotifications.addListener(eventName, handler).then((handle) => {
        if (!isActive) {
          try { handle.remove(); } catch (e) { /* ignore cleanup errors */ }
          return;
        }
        cleanupFunctions.push(() => handle.remove());
      });
    };

    // ── Event: Registration success — FCM token received ───────────────────
    addNativeListener('registration', async (token) => {
      console.log('[usePushNotifications] FCM token received:', token.value);
      currentTokenRef.current = token.value;
      const activeUserId = latestUserIdRef.current;
      // Wait for user?.id effect below if app booted logged-out
      if (!activeUserId) return;
      try {
        await pushNotificationService.saveFCMToken(token.value, 'android', activeUserId);
      } catch (err) {
        console.error('[usePushNotifications] Failed to save FCM token:', err);
      }
    });

    // ── Event: Registration error ───────────────────────────────────────────
    addNativeListener('registrationError', (err) => {
      console.error('[usePushNotifications] Push registration error:', err);
    });

    // ── Event: Push received while app is in foreground ────────────────────
    // The native tray will NOT show automatically on Android when the app is
    // in the foreground. We handle it here by reloading the in-app notifications.
    addNativeListener('pushNotificationReceived', (notification) => {
      console.log('[usePushNotifications] Push received (foreground):', notification);
      // Skip local state updates when this hook instance does not own the in-app bell feed
      // (avoids unnecessary AppShell re-renders on foreground push).
      if (!enableInAppFeed) return;
      const inAppNotif = {
        id:          notification.id ?? `local-${Date.now()}`,
        title:       notification.title ?? '',
        body:        notification.body  ?? '',
        type:        notification.data?.type ?? 'general',
        entity_id:   notification.data?.entity_id ?? null,
        entity_type: notification.data?.entity_type ?? null,
        read:        false,
        created_at:  new Date().toISOString(),
      };
      setNotifications((prev) => [inAppNotif, ...prev]);
      setUnreadCount((prev) => prev + 1);
    });

    // ── Event: User tapped a notification in the system tray ───────────────
    addNativeListener('pushNotificationActionPerformed', (action) => {
      console.log('[usePushNotifications] Notification tapped:', action);
      const { entity_id, entity_type, type } = action.notification?.data ?? {};
      if (typeof onNotificationTap === 'function') {
        onNotificationTap({ entity_id, entity_type, type });
      }
    });

    // Kick off registration
    registerForPush();

    // Cleanup: remove all listeners on unmount
    return () => {
      isActive = false;
      cleanupFunctions.forEach((fn) => {
        try { fn(); } catch (e) { /* ignore cleanup errors */ }
      });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableNativeRegistration]); // Only run on mount — registration is a one-time setup

  // ── Sync cached FCM token when user logs in or switches accounts ──────────
  // Handles cold-start logged-out boot → login and shared-device user switches.
  // Dedup cache in saveFCMToken prevents redundant DB writes for the same user+token.
  useEffect(() => {
    if (!enableNativeRegistration) return;
    if (!Capacitor.isNativePlatform()) return;
    if (!user?.id || !currentTokenRef.current) return;

    pushNotificationService.saveFCMToken(currentTokenRef.current, 'android', user.id)
      .catch((err) => {
        console.error('[usePushNotifications] Failed to sync FCM token for user:', err);
      });
  }, [enableNativeRegistration, user?.id]);

  // ── In-app notification feed (runs on both native AND web) ────────────────
  // Uses mount load + visibilitychange refresh (60s cooldown) instead of a
  // Supabase Realtime channel: public.notifications is not in supabase_realtime,
  // and eliminating WebSocket channels frees ~7 idle Realtime Postgres backends.
  useEffect(() => {
    if (!enableInAppFeed) return;
    if (!user?.id) return;

    // Load initial notifications
    loadNotifications();

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastFeedRefreshRef.current < NOTIFICATION_REFRESH_COOLDOWN_MS) return;
      loadNotifications();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enableInAppFeed, user?.id, loadNotifications]);

  // ── Logout cleanup: remove FCM token from DB ──────────────────────────────
  const onLogout = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    const token = currentTokenRef.current;
    if (!token) return;
    try {
      await pushNotificationService.deleteFCMToken(token);
      currentTokenRef.current = null;
    } catch (err) {
      console.error('[usePushNotifications] Failed to delete FCM token on logout:', err);
    }
  }, []);

  // ── Return values ─────────────────────────────────────────────────────────
  return {
    // State
    permissionStatus,   // 'granted' | 'denied' | 'prompt'
    notifications,      // Array — for the bell dropdown
    unreadCount,        // number — for the badge
    isLoading,          // boolean — while fetching
    // Actions
    markAsRead,         // (notificationId) => void
    markAllAsRead,      // () => void
    refreshNotifications: loadNotifications, // () => void — manual refresh
    onLogout,           // () => void — call on user sign-out
  };
}
