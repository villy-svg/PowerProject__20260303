/**
 * Push Notification Service
 *
 * Abstracts all Supabase & browser Web Push operations:
 *   - Native Android/iOS FCM token registration (shared-device safe via RPC) & removal
 *   - Browser / PWA W3C Web Push (VAPID + PushManager) subscription, persistence & removal
 *   - Pre-signout device cleanup registry (prevents cross-user leaks on shared phones)
 *   - Fetching in-app notifications & marking notifications read
 *
 * Skill compliance:
 *   - Dev Best Practices: Zero raw DB/fetch calls in components. All DB access here.
 *   - Hybrid Mobile: Platform-guarded via Capacitor.isNativePlatform().
 *   - Runtime Stability: Every async function wrapped in try/catch; bounded logout timeout.
 *   - RBAC Security: RLS on fcm_tokens, notification_web_push_subscriptions, and notifications
 *     enforces own-data-only; claim RPCs strictly scope ownership to auth.uid().
 */

import { Capacitor } from '@capacitor/core';
import { supabase } from './supabaseClient';
import { getActiveServiceWorkerRegistration } from './serviceWorkerService';

// ── Client-Side Sync Dedup Caches (prevent redundant WAL + Disk IO on every boot) ──
const FCM_SYNC_CACHE_KEY = 'power_project_fcm_synced_v1';
const WEBPUSH_SYNC_CACHE_KEY = 'power_project_webpush_synced_v1';
const SYNC_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (plain arithmetic for Android 8 WebView)

let activeLogoutCleanupHandler = null;

function readSyncCache(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.userId || !parsed.value || !parsed.syncedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSyncCache(key, userId, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify({ userId, value, syncedAt: Date.now() }));
  } catch {
    // Non-fatal: storage quota or private browsing
  }
}

function clearSyncCache(key) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Non-fatal
  }
}

function clearSyncedFCMTokenCache() {
  clearSyncCache(FCM_SYNC_CACHE_KEY);
}

function clearSyncedWebPushCache() {
  clearSyncCache(WEBPUSH_SYNC_CACHE_KEY);
}

function clearAllSyncedPushCaches() {
  clearSyncedFCMTokenCache();
  clearSyncedWebPushCache();
}

function isRpcUnavailableError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return code === '42883' || code === 'PGRST202' || msg.includes('could not find the function');
}

// ── Platform & Browser Capability Helpers ────────────────────────────────────
// Public VAPID key (safe for client bundle — browsers require it for PushManager.subscribe).
// Can be overridden via VITE_VAPID_PUBLIC_KEY when rotating keys.
const DEFAULT_VAPID_PUBLIC_KEY =
  'BNHyawHSdGdwcOvbgdPWaYZ1zJCdQrP0OBvZeCXItWe7DxXBzBU4ZIh6_k6XL88DPrOgMmBNOxAoTgemPBG5cc8';

function getVapidPublicKey() {
  try {
    return String(import.meta.env?.VITE_VAPID_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY).trim();
  } catch {
    return DEFAULT_VAPID_PUBLIC_KEY;
  }
}

function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isClassicIOS = /iPhone|iPad|iPod/i.test(ua);
  const isIPadOS = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
  return isClassicIOS || isIPadOS;
}

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return Boolean(matchStandalone || window.navigator?.standalone === true);
}

function isIOSNonStandalone() {
  return !Capacitor.isNativePlatform() && isIOSDevice() && !isStandaloneMode();
}

function isWebPushSupported() {
  if (Capacitor.isNativePlatform()) return false;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

function getWebNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  const perm = window.Notification.permission;
  if (perm === 'granted') return 'granted';
  if (perm === 'denied') return 'denied';
  return 'prompt';
}

function urlBase64ToUint8Array(base64String) {
  const normalized = String(base64String || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const rawData = atob(normalized + padding);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArraysEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function subscriptionMatchesVapidKey(subscription, expectedKeyBytes) {
  const rawKey = subscription?.options?.applicationServerKey;
  if (!rawKey) return true; // Older browsers that omit options.applicationServerKey
  const existingBytes = rawKey instanceof ArrayBuffer
    ? new Uint8Array(rawKey)
    : ArrayBuffer.isView(rawKey)
      ? new Uint8Array(rawKey.buffer, rawKey.byteOffset, rawKey.byteLength)
      : null;
  if (!existingBytes) return true;
  return uint8ArraysEqual(existingBytes, expectedKeyBytes);
}

// ── Native FCM Token Operations ──────────────────────────────────────────────

async function resolveAuthenticatedUserId(knownUserId) {
  if (knownUserId) return knownUserId;
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/**
 * Saves/reclaims an FCM token for the currently authenticated user.
 * Prefers `rpc_register_fcm_token` so shared hub phones safely reassign the
 * token to auth.uid() without hitting an RLS UNIQUE conflict; falls back to
 * direct table upsert if the RPC is not yet deployed.
 */
async function saveFCMToken(token, platform = 'android', knownUserId = null) {
  try {
    if (!token) return false;

    const userId = await resolveAuthenticatedUserId(knownUserId);
    if (!userId) {
      console.warn('[pushNotificationService] saveFCMToken called without authenticated user.');
      return false;
    }

    const cached = readSyncCache(FCM_SYNC_CACHE_KEY);
    if (
      cached &&
      cached.userId === userId &&
      cached.value === token &&
      (Date.now() - cached.syncedAt) < SYNC_TTL_MS
    ) {
      return true;
    }

    let saveError = null;
    if (typeof supabase.rpc === 'function') {
      const { error: rpcError } = await supabase.rpc('rpc_register_fcm_token', {
        p_token: token,
        p_platform: platform,
      });
      if (!rpcError) {
        writeSyncCache(FCM_SYNC_CACHE_KEY, userId, token);
        return true;
      }
      if (!isRpcUnavailableError(rpcError)) {
        saveError = rpcError;
      }
    }

    if (!saveError) {
      const { error } = await supabase
        .from('fcm_tokens')
        .upsert(
          { user_id: userId, token, platform, updated_at: new Date().toISOString() },
          { onConflict: 'token' }
        );
      saveError = error;
    }

    if (saveError) {
      console.error('[pushNotificationService] Failed to save FCM token:', saveError);
      return false;
    }

    writeSyncCache(FCM_SYNC_CACHE_KEY, userId, token);
    return true;
  } catch (err) {
    console.error('[pushNotificationService] saveFCMToken exception:', err);
    return false;
  }
}

async function deleteFCMToken(token) {
  clearSyncedFCMTokenCache();
  try {
    if (!token) return false;
    const { error } = await supabase
      .from('fcm_tokens')
      .delete()
      .eq('token', token);

    if (error) {
      console.error('[pushNotificationService] Failed to delete FCM token:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[pushNotificationService] deleteFCMToken exception:', err);
    return false;
  }
}

// ── W3C Web Push Operations (Android A2HS, iOS 16.4+ A2HS, Desktop Web) ──────

async function saveWebPushSubscription(subscription, knownUserId = null) {
  try {
    const json = typeof subscription?.toJSON === 'function' ? subscription.toJSON() : subscription;
    const endpoint = json?.endpoint;
    const p256dh = json?.keys?.p256dh;
    const auth = json?.keys?.auth;
    if (!endpoint || !p256dh || !auth) return false;

    const userId = await resolveAuthenticatedUserId(knownUserId);
    if (!userId) return false;

    const cached = readSyncCache(WEBPUSH_SYNC_CACHE_KEY);
    if (
      cached &&
      cached.userId === userId &&
      cached.value === endpoint &&
      (Date.now() - cached.syncedAt) < SYNC_TTL_MS
    ) {
      return true;
    }

    const userAgent = typeof navigator !== 'undefined' ? (navigator.userAgent || '').slice(0, 255) : '';
    let saveError = null;

    if (typeof supabase.rpc === 'function') {
      const { error: rpcError } = await supabase.rpc('rpc_register_web_push_subscription', {
        p_endpoint: endpoint,
        p_p256dh: p256dh,
        p_auth: auth,
        p_user_agent: userAgent,
      });
      if (!rpcError) {
        writeSyncCache(WEBPUSH_SYNC_CACHE_KEY, userId, endpoint);
        return true;
      }
      if (!isRpcUnavailableError(rpcError)) {
        saveError = rpcError;
      }
    }

    if (!saveError) {
      const { error } = await supabase
        .from('notification_web_push_subscriptions')
        .upsert(
          {
            user_id: userId,
            endpoint,
            p256dh,
            auth,
            user_agent: userAgent,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'endpoint' }
        );
      saveError = error;
    }

    if (saveError) {
      console.error('[pushNotificationService] Failed to save Web Push subscription:', saveError);
      return false;
    }

    writeSyncCache(WEBPUSH_SYNC_CACHE_KEY, userId, endpoint);
    return true;
  } catch (err) {
    console.error('[pushNotificationService] saveWebPushSubscription exception:', err);
    return false;
  }
}

async function deleteWebPushSubscription(endpoint) {
  clearSyncedWebPushCache();
  try {
    if (!endpoint) return false;
    const { error } = await supabase
      .from('notification_web_push_subscriptions')
      .delete()
      .eq('endpoint', endpoint);
    if (error) {
      console.error('[pushNotificationService] Failed to delete Web Push subscription:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[pushNotificationService] deleteWebPushSubscription exception:', err);
    return false;
  }
}

/**
 * Subscribes the current browser/PWA via PushManager and persists the subscription.
 * Must only be called when Notification.permission === 'granted'.
 */
async function subscribeCurrentBrowser(knownUserId = null, vapidOverride = null) {
  try {
    if (!isWebPushSupported()) {
      return { ok: false, endpoint: null, error: 'Web Push is not supported on this browser.' };
    }

    const vapidKey = (vapidOverride ?? getVapidPublicKey()).trim();
    if (!vapidKey) {
      return { ok: false, endpoint: null, error: 'Web Push key is not configured.' };
    }

    const registration = await getActiveServiceWorkerRegistration(6000);
    if (!registration?.pushManager) {
      return { ok: false, endpoint: null, error: 'Service worker is not ready yet. Please try again.' };
    }

    const expectedKeyBytes = urlBase64ToUint8Array(vapidKey);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !subscriptionMatchesVapidKey(subscription, expectedKeyBytes)) {
      // VAPID public key was rotated: prune stale subscription & re-subscribe cleanly
      await deleteWebPushSubscription(subscription.endpoint);
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKeyBytes,
      });
    }

    const saved = await saveWebPushSubscription(subscription, knownUserId);
    if (!saved) {
      return { ok: false, endpoint: subscription?.endpoint ?? null, error: 'Could not save notification subscription.' };
    }

    return { ok: true, endpoint: subscription?.endpoint ?? null, error: null };
  } catch (err) {
    console.error('[pushNotificationService] subscribeCurrentBrowser exception:', err);
    return { ok: false, endpoint: null, error: err?.message || 'Failed to subscribe to push notifications.' };
  }
}

async function unsubscribeCurrentBrowser() {
  clearSyncedWebPushCache();
  try {
    if (!isWebPushSupported()) return false;
    const registration = await getActiveServiceWorkerRegistration(3000);
    const subscription = await registration?.pushManager?.getSubscription();
    if (!subscription) return true;

    await deleteWebPushSubscription(subscription.endpoint);
    await subscription.unsubscribe().catch(() => {});
    return true;
  } catch (err) {
    console.error('[pushNotificationService] unsubscribeCurrentBrowser exception:', err);
    return false;
  }
}

// ── Pre-SignOut Cleanup Registry ─────────────────────────────────────────────

function registerPushLogoutHandler(handler) {
  activeLogoutCleanupHandler = typeof handler === 'function' ? handler : null;
  return () => {
    if (activeLogoutCleanupHandler === handler) {
      activeLogoutCleanupHandler = null;
    }
  };
}

/**
 * Best-effort device push cleanup called right before supabase.auth.signOut().
 * Bounded by a short timeout so offline logouts never hang.
 */
async function unregisterCurrentDevicePush(timeoutMs = 2000) {
  let timerId = null;
  try {
    const work = activeLogoutCleanupHandler
      ? Promise.resolve(activeLogoutCleanupHandler())
      : (isWebPushSupported() ? unsubscribeCurrentBrowser() : Promise.resolve());

    await Promise.race([
      work,
      new Promise((resolve) => {
        timerId = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } catch (err) {
    console.warn('[pushNotificationService] Pre-logout push cleanup failed (non-fatal):', err);
  } finally {
    if (timerId !== null) clearTimeout(timerId);
    clearAllSyncedPushCaches();
  }
}

// ── In-App Notification Operations ───────────────────────────────────────────

async function fetchNotifications(limit = 30) {
  try {
    const { data, error } = await supabase
      .from('notifications')
      .select('id, title, body, type, entity_id, entity_type, read, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('[pushNotificationService] Failed to fetch notifications:', error);
      return [];
    }

    return data ?? [];
  } catch (err) {
    console.error('[pushNotificationService] fetchNotifications exception:', err);
    return [];
  }
}

async function fetchUnreadCount() {
  try {
    const { count, error } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('read', false);

    if (error) {
      console.error('[pushNotificationService] Failed to fetch unread count:', error);
      return 0;
    }

    return count ?? 0;
  } catch (err) {
    console.error('[pushNotificationService] fetchUnreadCount exception:', err);
    return 0;
  }
}

async function markAsRead(notificationId) {
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('id', notificationId);

    if (error) {
      console.error('[pushNotificationService] Failed to mark notification as read:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[pushNotificationService] markAsRead exception:', err);
    return false;
  }
}

async function markAllAsRead() {
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('read', false);

    if (error) {
      console.error('[pushNotificationService] Failed to mark all as read:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[pushNotificationService] markAllAsRead exception:', err);
    return false;
  }
}

export const pushNotificationService = {
  // Capability & environment helpers
  getVapidPublicKey,
  isIOSDevice,
  isStandaloneMode,
  isIOSNonStandalone,
  isWebPushSupported,
  getWebNotificationPermission,
  urlBase64ToUint8Array,
  // Native FCM token management
  saveFCMToken,
  deleteFCMToken,
  clearSyncedFCMTokenCache,
  // W3C Web Push management
  saveWebPushSubscription,
  deleteWebPushSubscription,
  subscribeCurrentBrowser,
  unsubscribeCurrentBrowser,
  clearSyncedWebPushCache,
  clearAllSyncedPushCaches,
  // Logout lifecycle hook
  registerPushLogoutHandler,
  unregisterCurrentDevicePush,
  // In-app notification data
  fetchNotifications,
  fetchUnreadCount,
  markAsRead,
  markAllAsRead,
};
