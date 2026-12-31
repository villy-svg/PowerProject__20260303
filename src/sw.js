/**
 * PowerProject Unified PWA & Web Push Service Worker (src/sw.js)
 *
 * Compiled by vite-plugin-pwa (`strategies: 'injectManifest'`).
 * - Never registered inside Capacitor native builds (guarded in serviceWorkerService.js).
 * - Preserves 100% of mandatory Workbox security rules:
 *     * NetworkOnly for ALL Supabase API (*.supabase.co) and cold storage (/storage/v1/object/)
 *     * CacheFirst only for immutable hashed /assets/ chunks and Google Fonts
 * - Handles W3C Web Push (`push`) and tray click (`notificationclick`) across
 *   Android Chrome A2HS, iOS 16.4+ Safari A2HS, and Desktop browsers.
 */

import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, precacheAndRoute, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';

self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// ── CRITICAL SECURITY RULES (NetworkOnly — NEVER cache user/RLS data) ────────
registerRoute(
  /^https:\/\/.*\.supabase\.co\/.*/i,
  new NetworkOnly({ cacheName: 'supabase-api-bypass' })
);

// Cold storage blobs — mandatory NetworkOnly per hot-cold-archival §7
registerRoute(
  /\/storage\/v1\/object\//i,
  new NetworkOnly({ cacheName: 'supabase-storage-bypass' })
);

// ── Static Assets & Fonts (CacheFirst — zero user data) ──────────────────────
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname.includes('/assets/'),
  new CacheFirst({
    cacheName: 'vite-hashed-assets',
    plugins: [
      new ExpirationPlugin({ maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-stylesheets',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-webfonts',
    plugins: [
      new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

// SPA navigation fallback (matches precached index.html scoped to '/' or '/staging/')
const baseUrl = import.meta.env.BASE_URL || '/';
registerRoute(
  new NavigationRoute(createHandlerBoundToURL(`${baseUrl}index.html`), {
    denylist: [/^\/api/],
  })
);

// ── Web Push: Display OS Tray Notification & Notify Open Windows ─────────────
self.addEventListener('push', (event) => {
  let payload = {
    title: 'PowerProject',
    body: '',
    type: 'general',
    entity_id: null,
    entity_type: null,
    data: {},
    created_at: new Date().toISOString(),
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const scopeUrl = self.registration.scope || self.location.origin + '/';
  const iconUrl = new URL('logos/powerpod-logo-512.png', scopeUrl).href;
  const tag = payload.entity_id
    ? `${payload.type || 'notif'}-${payload.entity_id}`
    : `${payload.type || 'notif'}-${Date.now()}`;

  const notificationOptions = {
    body: payload.body || '',
    icon: iconUrl,
    badge: iconUrl,
    tag,
    data: {
      url: scopeUrl,
      type: payload.type || 'general',
      entity_id: payload.entity_id || null,
      entity_type: payload.entity_type || null,
      ...(payload.data || {}),
    },
  };

  event.waitUntil(
    (async () => {
      // Always display a system notification (required by userVisibleOnly & iOS Safari)
      await self.registration.showNotification(payload.title || 'PowerProject', notificationOptions);

      // Notify open PowerProject tabs/PWA windows so the in-app bell & toast update immediately
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        if (client.url && client.url.startsWith(scopeUrl)) {
          client.postMessage({
            type: 'POWERPROJECT_PUSH_RECEIVED',
            notification: {
              id: `webpush-${Date.now()}`,
              title: payload.title || 'PowerProject',
              body: payload.body || '',
              type: payload.type || 'general',
              entity_id: payload.entity_id || null,
              entity_type: payload.entity_type || null,
              read: false,
              created_at: payload.created_at || new Date().toISOString(),
            },
          });
        }
      }
    })()
  );
});

// ── Web Push: Focus Existing App Window or Open App on Notification Tap ──────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scopeUrl = self.registration.scope || self.location.origin + '/';
  const targetUrl = event.notification?.data?.url || scopeUrl;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.url && client.url.startsWith(scopeUrl) && 'focus' in client) {
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })()
  );
});
