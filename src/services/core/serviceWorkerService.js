/**
 * Service Worker Service
 *
 * - Web / PWA: registers the Workbox service worker (offline shell + fast loads).
 * - Native (Capacitor): NEVER runs a service worker. The OTA updater swaps bundles on
 *   disk, and a service worker would keep serving the previously precached index.html /
 *   JS (e.g. 2.4.9) instead of the new bundle. Any worker/caches left behind by older
 *   builds are removed in the background.
 *
 * Skill compliance:
 * - Runtime Stability: never throws, never blocks boot (fire-and-forget, feature-detected)
 * - Hybrid Mobile: platform guarded via Capacitor.isNativePlatform()
 */

import { Capacitor } from '@capacitor/core';

// Only the caches created by our Workbox config. Never touch app data (localStorage, Supabase).
const SW_CACHE_PREFIXES = ['workbox-', 'vite-hashed-assets', 'google-fonts-', 'supabase-'];

/**
 * Unregisters all service workers and deletes their Workbox caches (native only).
 * @returns {Promise<void>}
 */
export async function removeLegacyServiceWorkers() {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
  } catch (error) {
    console.warn('[SW] Failed to unregister service workers:', error);
  }

  try {
    if (typeof window !== 'undefined' && window.caches) {
      const keys = await window.caches.keys();
      const swKeys = keys.filter((key) => SW_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)));
      await Promise.all(swKeys.map((key) => window.caches.delete(key)));
    }
  } catch (error) {
    console.warn('[SW] Failed to clear service worker caches:', error);
  }
}

/**
 * Entry point called once from main.jsx. Fire-and-forget: callers must not await it.
 */
export function setupServiceWorker() {
  if (Capacitor.isNativePlatform()) {
    removeLegacyServiceWorkers();
    return;
  }

  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

  // virtual:pwa-register resolves the correct base path ('/' vs '/staging/').
  import('virtual:pwa-register')
    .then(({ registerSW }) => registerSW({ immediate: true }))
    .catch((error) => console.warn('[SW] Registration failed:', error));
}

/**
 * Resolves the active ServiceWorkerRegistration for Web Push subscription.
 * Returns null on native Capacitor, unsupported browsers, or if SW is not ready within timeout.
 *
 * @param {number} [timeoutMs=5000]
 * @returns {Promise<ServiceWorkerRegistration|null>}
 */
export async function getActiveServiceWorkerRegistration(timeoutMs = 5000) {
  if (Capacitor.isNativePlatform()) return null;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;

  let timerId = null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && existing.active) return existing;

    const timeoutPromise = new Promise((resolve) => {
      timerId = setTimeout(() => resolve(null), timeoutMs);
    });
    const registration = await Promise.race([navigator.serviceWorker.ready, timeoutPromise]);
    return registration || null;
  } catch (error) {
    console.warn('[SW] Failed to resolve active service worker registration:', error);
    return null;
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}
