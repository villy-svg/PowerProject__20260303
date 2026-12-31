/**
 * usePushNotifications Hook
 *
 * Unified cross-platform push notification lifecycle for:
 *   1. Native Android/iOS APK (@capacitor/push-notifications + FCM):
 *      - Creates Android notification channel `powerproject_default` on startup.
 *      - Checks permission on mount; auto-registers if already 'granted'.
 *      - Never cold-prompts on mount — waits for user tap via enableNotifications().
 *      - Captures foreground pushes -> updates bell feed + surfaces foreground toast.
 *   2. Web / PWA (Android Chrome A2HS, iOS 16.4+ Safari A2HS, Desktop Web):
 *      - Detects Web Push support and iOS non-standalone Safari state.
 *      - Auto-syncs PushManager subscription when permission is already 'granted'.
 *      - Invokes Notification.requestPermission() strictly from user gesture via enableNotifications().
 *      - Listens to Service Worker `POWERPROJECT_PUSH_RECEIVED` messages -> updates bell + toast.
 *   3. In-app Notification Feed:
 *      - Loads on mount + refreshes on visibilitychange (60s cooldown, zero Realtime WebSockets).
 *   4. Soft-Prompt Cooldown & Logout Cleanup:
 *      - Tracks 7-day dismissal cooldown for "Not Now" and 30-day cooldown for iOS A2HS tip.
 *      - Removes the active device token/subscription on logout before signOut().
 *
 * Skill compliance:
 *   - Hybrid Mobile: Platform-guarded via Capacitor.isNativePlatform().
 *   - Runtime Stability: Every async block wrapped in try/catch.
 *   - Dev Best Practices: Zero raw DB calls (delegates to pushNotificationService).
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { pushNotificationService } from '../services/core/pushNotificationService';

const NOTIFICATION_REFRESH_COOLDOWN_MS = 60000;
const PROMPT_DISMISS_STORAGE_KEY = 'power_project_push_prompt_dismissed_at';
const IOS_TIP_DISMISS_STORAGE_KEY = 'power_project_ios_push_tip_dismissed_at';
const PROMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;   // 7 days
const IOS_TIP_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const DEFAULT_ANDROID_CHANNEL = {
  id: 'powerproject_default',
  name: 'PowerProject Alerts',
  description: 'Task assignments, status updates, and attendance summaries',
  importance: 4,
  sound: 'default',
  vibration: true,
  visibility: 1,
};

function isCooldownActive(storageKey, cooldownMs) {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(storageKey);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || ts <= 0) return false;
    return (Date.now() - ts) < cooldownMs;
  } catch {
    return false;
  }
}

function recordCooldown(storageKey) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(storageKey, String(Date.now()));
  } catch {
    // Non-fatal
  }
}

function normalizeNativePermission(receive) {
  if (receive === 'granted') return 'granted';
  if (receive === 'denied') return 'denied';
  return 'prompt';
}

export function usePushNotifications({
  user,
  onNotificationTap,
  enableNativeRegistration = true,
  enableInAppFeed = true,
} = {}) {
  const isNative = Capacitor.isNativePlatform();
  const webPushSupported = !isNative && pushNotificationService.isWebPushSupported();
  const iosNeedsInstall = !isNative && pushNotificationService.isIOSNonStandalone();
  const hasVapidKey = Boolean(pushNotificationService.getVapidPublicKey());
  const pushCapable = isNative || (webPushSupported && hasVapidKey);

  // ── State ─────────────────────────────────────────────────────────────────
  const [permissionStatus, setPermissionStatus] = useState(() => {
    if (isNative) return 'checking';
    if (iosNeedsInstall) return 'ios_install_required';
    if (!webPushSupported || !hasVapidKey) return 'unsupported';
    return pushNotificationService.getWebNotificationPermission();
  });
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [pushError, setPushError] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [foregroundToast, setForegroundToast] = useState(null);
  const [promptDismissed, setPromptDismissed] = useState(() =>
    iosNeedsInstall
      ? isCooldownActive(IOS_TIP_DISMISS_STORAGE_KEY, IOS_TIP_COOLDOWN_MS)
      : isCooldownActive(PROMPT_DISMISS_STORAGE_KEY, PROMPT_COOLDOWN_MS)
  );

  const currentTokenRef = useRef(null);
  const latestUserIdRef = useRef(user?.id ?? null);
  latestUserIdRef.current = user?.id ?? null;
  const lastFeedRefreshRef = useRef(0);

  // ── In-App Notification Feed ──────────────────────────────────────────────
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

  const ingestIncomingNotification = useCallback((incoming) => {
    if (!incoming) return;
    const item = {
      id: incoming.id ?? `local-${Date.now()}`,
      title: incoming.title ?? 'PowerProject',
      body: incoming.body ?? '',
      type: incoming.type ?? 'general',
      entity_id: incoming.entity_id ?? null,
      entity_type: incoming.entity_type ?? null,
      read: false,
      created_at: incoming.created_at ?? new Date().toISOString(),
    };
    setForegroundToast(item);
    if (enableInAppFeed) {
      setNotifications((prev) => [item, ...prev]);
      setUnreadCount((prev) => prev + 1);
    }
  }, [enableInAppFeed]);

  const dismissForegroundToast = useCallback(() => {
    setForegroundToast(null);
  }, []);

  const markAsRead = useCallback(async (notificationId) => {
    const success = await pushNotificationService.markAsRead(notificationId);
    if (success) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }
  }, []);

  const markAllAsRead = useCallback(async () => {
    const success = await pushNotificationService.markAllAsRead();
    if (success) {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
    }
  }, []);

  // ── Native Android Channel Creation Helper ────────────────────────────────
  const ensureAndroidNotificationChannel = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    if (typeof PushNotifications.createChannel !== 'function') return;
    try {
      await PushNotifications.createChannel(DEFAULT_ANDROID_CHANNEL);
    } catch (err) {
      console.warn('[usePushNotifications] createChannel failed (non-fatal):', err);
    }
  }, []);

  // ── Native Push Lifecycle (Android / iOS Capacitor) ───────────────────────
  useEffect(() => {
    if (!enableNativeRegistration) return;
    if (!Capacitor.isNativePlatform()) return;

    let isActive = true;
    const cleanupFunctions = [];

    const addNativeListener = (eventName, handler) => {
      PushNotifications.addListener(eventName, handler).then((handle) => {
        if (!isActive) {
          try { handle.remove(); } catch { /* ignore */ }
          return;
        }
        cleanupFunctions.push(() => handle.remove());
      });
    };

    addNativeListener('registration', async (token) => {
      currentTokenRef.current = token.value;
      const activeUserId = latestUserIdRef.current;
      if (!activeUserId) return;
      try {
        const saved = await pushNotificationService.saveFCMToken(token.value, 'android', activeUserId);
        if (isActive && saved) setIsSubscribed(true);
      } catch (err) {
        console.error('[usePushNotifications] Failed to save FCM token:', err);
      }
    });

    addNativeListener('registrationError', (err) => {
      console.error('[usePushNotifications] Push registration error:', err);
    });

    addNativeListener('pushNotificationReceived', (notification) => {
      ingestIncomingNotification({
        id: notification.id,
        title: notification.title,
        body: notification.body,
        type: notification.data?.type,
        entity_id: notification.data?.entity_id,
        entity_type: notification.data?.entity_type,
      });
    });

    addNativeListener('pushNotificationActionPerformed', (action) => {
      const { entity_id, entity_type, type } = action.notification?.data ?? {};
      if (typeof onNotificationTap === 'function') {
        onNotificationTap({ entity_id, entity_type, type });
      }
    });

    // Check permission on boot: auto-register ONLY if already granted; otherwise wait for user tap in pop-up.
    const bootstrapNativePush = async () => {
      try {
        await ensureAndroidNotificationChannel();
        const permResult = await PushNotifications.checkPermissions();
        if (!isActive) return;

        const normalized = normalizeNativePermission(permResult?.receive);
        setPermissionStatus(normalized);

        if (normalized === 'granted') {
          await PushNotifications.register();
        }
      } catch (err) {
        console.error('[usePushNotifications] Native push bootstrap failed:', err);
        if (isActive) setPermissionStatus('prompt');
      }
    };

    bootstrapNativePush();

    return () => {
      isActive = false;
      cleanupFunctions.forEach((fn) => {
        try { fn(); } catch { /* ignore */ }
      });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableNativeRegistration]);

  // ── Sync Cached Native FCM Token When User Logs In / Switches Accounts ───
  useEffect(() => {
    if (!enableNativeRegistration) return;
    if (!Capacitor.isNativePlatform()) return;
    if (!user?.id || !currentTokenRef.current) return;

    pushNotificationService.saveFCMToken(currentTokenRef.current, 'android', user.id)
      .then((saved) => {
        if (saved) setIsSubscribed(true);
      })
      .catch((err) => {
        console.error('[usePushNotifications] Failed to sync FCM token for user:', err);
      });
  }, [enableNativeRegistration, user?.id]);

  // ── Web / PWA Push Lifecycle (Android A2HS, iOS 16.4+ A2HS, Desktop Web) ──
  useEffect(() => {
    if (!enableNativeRegistration) return;
    if (Capacitor.isNativePlatform()) return;

    if (iosNeedsInstall) {
      setPermissionStatus('ios_install_required');
      return;
    }

    if (!webPushSupported || !hasVapidKey) {
      setPermissionStatus('unsupported');
      return;
    }

    const currentPerm = pushNotificationService.getWebNotificationPermission();
    setPermissionStatus(currentPerm);

    // If user already granted browser notifications earlier, silently ensure subscription is synced
    let cancelled = false;
    if (currentPerm === 'granted' && user?.id) {
      pushNotificationService.subscribeCurrentBrowser(user.id)
        .then((res) => {
          if (!cancelled && res.ok) setIsSubscribed(true);
        })
        .catch(() => {});
    }

    const handleSWMessage = (event) => {
      if (event?.data?.type === 'POWERPROJECT_PUSH_RECEIVED' && event.data.notification) {
        ingestIncomingNotification(event.data.notification);
      }
    };

    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.addEventListener) {
      navigator.serviceWorker.addEventListener('message', handleSWMessage);
    }

    return () => {
      cancelled = true;
      if (typeof navigator !== 'undefined' && navigator.serviceWorker?.removeEventListener) {
        navigator.serviceWorker.removeEventListener('message', handleSWMessage);
      }
    };
  }, [enableNativeRegistration, iosNeedsInstall, webPushSupported, hasVapidKey, user?.id, ingestIncomingNotification]);

  // ── In-App Notification Feed (Mount + Visibility Refresh with 60s Cooldown) ─
  useEffect(() => {
    if (!enableInAppFeed) return;
    if (!user?.id) return;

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

  // ── User-Gesture Opt-In (Works Across Android APK, PWA, iOS A2HS & Desktop) ─
  const enableNotifications = useCallback(async () => {
    setPushError(null);
    setIsSubscribing(true);
    try {
      if (Capacitor.isNativePlatform()) {
        await ensureAndroidNotificationChannel();
        const permResult = await PushNotifications.requestPermissions();
        const normalized = normalizeNativePermission(permResult?.receive);
        setPermissionStatus(normalized);
        if (normalized !== 'granted') {
          setPushError('Notification permission was not granted.');
          return false;
        }
        await PushNotifications.register();
        setIsSubscribed(true);
        setPromptDismissed(true);
        return true;
      }

      if (!pushNotificationService.isWebPushSupported()) {
        setPushError('Push notifications are not supported in this browser.');
        return false;
      }

      // MUST run directly inside the user click/tap handler for iOS Safari A2HS & Chrome
      const perm = await window.Notification.requestPermission();
      const normalized = perm === 'granted' ? 'granted' : perm === 'denied' ? 'denied' : 'prompt';
      setPermissionStatus(normalized);

      if (normalized !== 'granted') {
        if (normalized === 'denied') {
          setPushError('Notifications are blocked in your browser settings.');
        }
        return false;
      }

      const result = await pushNotificationService.subscribeCurrentBrowser(latestUserIdRef.current);
      if (!result.ok) {
        setPushError(result.error || 'Could not enable push notifications.');
        return false;
      }

      setIsSubscribed(true);
      setPromptDismissed(true);
      return true;
    } catch (err) {
      console.error('[usePushNotifications] enableNotifications failed:', err);
      setPushError('Failed to enable notifications. Please try again.');
      return false;
    } finally {
      setIsSubscribing(false);
    }
  }, [ensureAndroidNotificationChannel]);

  const disableNotifications = useCallback(async () => {
    setPushError(null);
    setIsSubscribing(true);
    try {
      if (Capacitor.isNativePlatform()) {
        const token = currentTokenRef.current;
        if (token) {
          await pushNotificationService.deleteFCMToken(token);
        }
        setIsSubscribed(false);
        return true;
      }

      await pushNotificationService.unsubscribeCurrentBrowser();
      setIsSubscribed(false);
      return true;
    } catch (err) {
      console.error('[usePushNotifications] disableNotifications failed:', err);
      return false;
    } finally {
      setIsSubscribing(false);
    }
  }, []);

  const dismissPrompt = useCallback(() => {
    if (iosNeedsInstall) {
      recordCooldown(IOS_TIP_DISMISS_STORAGE_KEY);
    } else {
      recordCooldown(PROMPT_DISMISS_STORAGE_KEY);
    }
    setPromptDismissed(true);
  }, [iosNeedsInstall]);

  // ── Logout Cleanup: Remove Active Device Token/Subscription Before Sign-Out ─
  const onLogout = useCallback(async () => {
    try {
      if (Capacitor.isNativePlatform()) {
        const token = currentTokenRef.current;
        if (token) {
          await pushNotificationService.deleteFCMToken(token);
          currentTokenRef.current = null;
        }
      } else if (pushNotificationService.isWebPushSupported()) {
        await pushNotificationService.unsubscribeCurrentBrowser();
      }
      setIsSubscribed(false);
    } catch (err) {
      console.error('[usePushNotifications] Failed to clean up push registration on logout:', err);
    }
  }, []);

  const shouldOfferPrompt = Boolean(
    user?.id &&
    !promptDismissed &&
    (
      (pushCapable && permissionStatus === 'prompt') ||
      iosNeedsInstall
    )
  );

  return {
    // Capability & status
    isNative,
    pushCapable,
    iosNeedsInstall,
    permissionStatus,        // 'checking' | 'prompt' | 'granted' | 'denied' | 'ios_install_required' | 'unsupported'
    isSubscribed,
    isSubscribing,
    pushError,
    shouldOfferPrompt,
    // Feed & foreground toast
    notifications,
    unreadCount,
    isLoading,
    foregroundToast,
    // Actions
    enableNotifications,
    disableNotifications,
    dismissPrompt,
    dismissForegroundToast,
    markAsRead,
    markAllAsRead,
    refreshNotifications: loadNotifications,
    onLogout,
  };
}
