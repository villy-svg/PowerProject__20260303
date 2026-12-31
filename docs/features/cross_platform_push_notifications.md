# Cross-Platform Push Notifications (PWA, Web, iOS A2HS & Android) + Permission Prompt — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-30
**Last Updated:** 2026-12-30
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-30 | Draft | Initial PRD/TRD created covering Web Push (PWA / Add to Home Screen on Android & iOS 16.4+, Desktop Web), native Android APK alignment, user-friendly permission pop-up, mobile NotificationBell, and logout/impersonation safety fixes. |
| 2026-12-30 | Draft | Deep live + code audit added: discovered P0 production FCM outage (`FIREBASE_SERVICE_ACCOUNT_JSON` missing `project_id`), P0 unauthenticated `send-push` & public `trigger_push_notification` RPC vulnerabilities, Android missing `powerproject_default` channel + broken `FLUTTER_NOTIFICATION_CLICK` action, foreground push drop, shared-device RLS upsert conflict, and 39 inactive-user stale tokens. |
| 2026-12-30 | Approved | User approved Option 1 (Full Plan: P0/P1 Android & security fixes + Option A Standard W3C Web Push + Option P1 Soft-Prompt Modal/BottomSheet + Mobile NotificationBell + iOS Safari A2HS tip). Table standardized to `public.notification_web_push_subscriptions` per `database-table-naming-convention`. |
| 2026-12-30 | Implemented | Built full cross-platform push stack locally, hardened `send-push` & Postgres RPCs, unified Workbox + Web Push Service Worker (`src/sw.js`), added permission pop-up, mobile bell BottomSheet, profile toggle, foreground toast, and 100% passing Vitest + Vite build verification. Ready for Staging → Production deployment upon user confirmation. |

---

## 0. Context & Objectives

### 0a. Core Objective
Today, auto-generated push notifications only reach users' phone notification trays on the installed Android APK, leaving "Add to Home Screen" (PWA) users on Android and iPhone — as well as desktop browser users — without tray alerts and without an in-app notification bell on mobile screens. We need a unified, cross-platform push notification system with a friendly permission pop-up so every user (Android APK, Android PWA, iPhone iOS 16.4+ PWA, and Desktop Web) can opt in with one tap and reliably receive notifications in their device notification tray and in-app bell.

### 0b. Success Metrics
- **Metric 1 (Cross-Platform Tray Delivery):** A triggered notification (`send-push`) delivers to the device notification tray across all 4 targets: Android APK (FCM), Android Chrome Add to Home Screen (PWA), iOS 16.4+ Safari Add to Home Screen (PWA), and Desktop Web (Chrome/Edge/Safari/Firefox), even when the app is closed.
- **Metric 2 (Friendly Opt-In Prompt):** Users whose notification permission is not yet decided (`prompt` / `default`) see a non-blocking, value-explaining permission pop-up (after onboarding tutorials settle) that triggers the OS/browser permission dialog directly from a user tap (required for iOS Safari PWA and Chrome), with clear dismissal cooldown and a persistent toggle in Profile / Notification Bell.
- **Metric 3 (Mobile In-App Parity):** Mobile users (PWA and APK) can view, read, and mark-all-read their `public.notifications` feed via `NotificationBell` in the mobile header without horizontal overflow on a 375px viewport.
- **Metric 4 (Security & Identity Isolation):** Push token registration is strictly bound to `realUser` (never an `impersonatedUser`), stale/invalid subscriptions are automatically pruned, and logout removes the device's active push token/subscription before sign-out so shared devices never leak notifications.

### 0c. Out of Scope
- ❌ Creating brand-new business notification triggers (e.g., meter reading approval alerts, leave request alerts, overdue task crons) — those will be planned/added separately once cross-platform delivery is live.
- ❌ Automated Email, SMS, or WhatsApp Bot notifications.
- ❌ Re-introducing Supabase Realtime WebSocket channels for `public.notifications` (deliberately removed to avoid idle Realtime Postgres backends; foreground push events + 60s visibility refresh remain the pattern).
- ❌ Deep-linking directly into specific task/board modals on notification tap beyond opening/focusing the app (can be added as a fast follow-up using the existing `entity_id` / `entity_type` payload).

---

## 1. Current State & Dependencies

> **Conflict Check:** Scanned `docs/features/README.md` on 2026-12-30. Zero `Draft`, `In Review`, or `Approved` features conflict with these tables or components.

### 1a. Technical Dependencies

| Type | Name | Path |
|---|---|---|
| Entry / Boot | `AppShell` (`usePushNotifications` call) | `src/App.jsx` (`@prod-critical`) |
| Auth Context | `AuthProvider` (`handleLogout`, `realUser`, `impersonatedUser`) | `src/app/contexts/AuthContext.jsx` (`@prod-critical`) |
| Desktop Shell | `DesktopLayout` (mounts `NotificationBell`) | `src/app/shells/DesktopLayout.jsx` (`@prod-critical`) |
| Mobile Shell | `MobileLayout` | `src/app/shells/MobileLayout.jsx` (`@prod-critical`) |
| Mobile Home Header | `HomeMobileTray` (top bar with Tutorials, brand title, `UserProfile`) | `src/components/dashboard/HomeMobileTray.jsx` |
| Profile Menu | `UserProfile`, `MobileProfileSheet` | `src/components/users/UserProfile.jsx`, `src/components/users/MobileProfileSheet.jsx` |
| Notification UI | `NotificationBell`, `NotificationBell.css` | `src/components/ui/NotificationBell.jsx`, `src/components/ui/NotificationBell.css` |
| Push Hook | `usePushNotifications` | `src/hooks/usePushNotifications.js` |
| Push Service | `pushNotificationService` | `src/services/core/pushNotificationService.js` |
| Service Worker Setup | `serviceWorkerService` | `src/services/core/serviceWorkerService.js` |
| PWA Build Config | `VitePWA` (`generateSW` strategy) | `vite.config.js` |
| Edge Function | `send-push` | `supabase/functions/send-push/index.ts` |
| DB Tables & RLS | `fcm_tokens`, `notifications` | `supabase/migrations/20260527120000_push_notifications.sql` |
| DB Triggers | `trigger_push_notification`, `notify_on_task_change`, `rpc_generate_unmarked_attendance_tasks` | `supabase/migrations/20260527123000_push_triggers.sql`, `20261121192600_task_guards_and_attendance_rpc_hardening.sql`, `20261201120000_extensible_employee_states.sql` |
| CI/CD Workflows | `gh-pages.yml`, `staging-frontend.yml`, `android-build.yml` | `.github/workflows/` |

**Other technical notes (verified via deep code + live Staging/Production read-only audit on 2026-12-30):**
- `vite-plugin-pwa` currently uses `generateSW` with `injectRegister: false` and manual registration in `src/services/core/serviceWorkerService.js` (explicitly skipped on Capacitor native builds to prevent stale OTA bundles).
- Staging web deploys to `powerproject.powerpod.in/staging/` (`VITE_BASE_URL=/staging/`) and production web deploys to `powerproject.powerpod.in/` (`VITE_BASE_URL=/`).
- Firebase project `powerproject-72982` (`project_number: 830325531575`) is configured in `android/app/google-services.json` for both `in.powerproject.app` and `in.powerproject.app.staging`.
- **P0 — Live Production & Staging Outage (0% Android Tray Delivery Today):**
  1. Previously, every `send-push` call failed with `project_id missing from FIREBASE_SERVICE_ACCOUNT_JSON` (now resolved in Production on 2026-12-30).
  2. Live test on 2026-12-30 revealed a **second P0 bug in `supabase/functions/send-push/index.ts` line 93**: `grant_type=urn:ietf:params:oauth2:grant-type:jwt-bearer` has a typo (`oauth2` instead of RFC 7523 `oauth` — must be `urn:ietf:params:oauth:grant-type:jwt-bearer` via `URLSearchParams`). Google OAuth2 rejects it with `unsupported_grant_type`, meaning FCM delivery has never succeeded end-to-end.
- **P0 — Critical Security Vulnerability (Unauthenticated Public `send-push` + Public DB RPC):**
  1. `send-push` is deployed with `verify_jwt: false` in both Staging and Production, and `send-push/index.ts` performs **zero** auth/header check (despite its comment claiming caller validation). Anyone on the internet can invoke `POST /functions/v1/send-push` for any `user_id`.
  2. `public.trigger_push_notification(jsonb)` (`SECURITY DEFINER`) currently has `EXECUTE` granted to both `anon` and `authenticated` (`has_function_privilege = true`), allowing any client to call it via Supabase RPC and proxy through Vault's `service_role_key`.
- **P1 — Android Native Tray Bugs:**
  1. `send-push/index.ts` sends `android.notification.channel_id: "powerproject_default"`, which is **never created** via `PushNotifications.createChannel(...)` anywhere in the app (causes silent fallback/drops on Android 8+ / OEMs).
  2. `send-push/index.ts` sends `android.notification.click_action: "FLUTTER_NOTIFICATION_CLICK"`, which has no matching `<intent-filter>` in `android/app/src/main/AndroidManifest.xml` (this is Capacitor, not Flutter) — tapping a tray notification fails to launch the app.
  3. `android/app/src/main/AndroidManifest.xml` does not explicitly declare `<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />` (with `targetSdkVersion = 36`, Android 13+ requires it; should be declared explicitly rather than relying on transitive AAR merging).
  4. Foreground push drop: `App.jsx` mounts `usePushNotifications` with `enableInAppFeed: false`, so `pushNotificationReceived` returns early at line 163 while `NotificationBell` (`enableNativeRegistration: false`) never registers a foreground listener — foreground pushes show neither a toast nor a bell update.
- **P1 — Identity, Shared-Device & Data Hygiene Gaps:**
  1. `App.jsx` passes `user` (`impersonatedUser || realUser`) to `usePushNotifications` instead of `realUser` (causes RLS error when Master Admin impersonates).
  2. `AuthContext.handleLogout` clears only localStorage and never deletes the device's token before `authService.signOut()`.
  3. Shared hub phones: `fcm_tokens.token` is `UNIQUE`, and RLS checks `auth.uid() = user_id`. If User A does not clean up their token before User B logs in on the same phone, User B's `upsert` fails RLS silently.
  4. 39 of 152 production `fcm_tokens` belong to deactivated users (`is_active = false`), and `notify_on_task_change()` notifies users on self-actions and prints raw `stage_id` enums (`IN_PROGRESS`).
  5. `NotificationBell` is mounted only in `DesktopLayout.jsx` (missing on mobile). `.mobile-top-header-bar` is `28px` tall, so mobile `NotificationBell` must sit cleanly inside `.mobile-header-profile-container` (flex row) and open a `BottomSheet`.

### 1b. Product Dependencies (Current User Flow)

**Current flow:**
1. **Android APK user:** Opens app → OS immediately prompts for notification permission on boot → FCM token is saved to `public.fcm_tokens` (`platform = 'android'`) → DB triggers fire `send-push`, which writes the in-app row to `public.notifications` **and then crashes with HTTP 500** (`project_id missing from FIREBASE_SERVICE_ACCOUNT_JSON`), so **no tray notification actually arrives today** (and even once the secret is fixed, missing `powerproject_default` channel + wrong `FLUTTER_NOTIFICATION_CLICK` action break Android 8+ delivery/tap).
2. **Add to Home Screen (Android / iPhone PWA) user:** Opens app → `Capacitor.isNativePlatform()` is `false`, so push registration is completely skipped → no permission pop-up, no tray notifications, and no `NotificationBell` icon in the mobile header.
3. **Desktop Web user:** Opens app → no browser push registration or permission pop-up → sees `NotificationBell` in top-right header, which refreshes on mount and tab visibility change (60s cooldown).

**Pain point / gap:**
- Field staff and managers using the **Add to Home Screen** version on Android or iOS never receive real-time tray alerts when tasks are assigned or unmarked attendance summaries are generated, and cannot even check their notification history on mobile.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1 (Active Notification Triggers):** Server notifications are currently fired for:
  1. Task created with assignee or reassigned (`type: 'task_assigned'`, `public.tasks` trigger).
  2. Assigned task `stage_id` changed (`type: 'task_status_changed'`, `public.tasks` trigger; suppressed during batch generation and silent attendance auto-close via `app.suppress_task_push = 'on'`).
  3. Daily unmarked attendance summary to managers (`type: 'task_assigned'`, 1 consolidated push per manager from `rpc_generate_unmarked_attendance_tasks`).
- **Rule 2 (In-App Always Written First):** `send-push` always inserts into `public.notifications` before attempting push delivery so notification history is preserved even if push fails or the user has no devices registered.
- **Rule 3 (Service Worker Security — Mandatory):** Per `hybrid-mobile-deployment` §8 and `hot-cold-archival` §7, the Service Worker MUST NEVER run inside Capacitor native builds and MUST NEVER cache Supabase API (`*.supabase.co`) or `/storage/v1/object/` responses (`NetworkOnly`).
- **Rule 4 (iOS Safari PWA Permission Constraint):** On iOS 16.4+, Web Push (`Notification` + `PushManager`) is ONLY available when the site is opened in **standalone mode** (added to the Home Screen) AND `Notification.requestPermission()` MUST be invoked synchronously/directly from a user tap gesture.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `public.fcm_tokens` | `id`, `user_id`, `token` (UNIQUE), `platform` (`'android' \| 'ios' \| 'web'`), `created_at`, `updated_at` | `user_id → auth.users.id` (CASCADE) |
| `public.notifications` | `id`, `user_id`, `title`, `body`, `type`, `entity_id`, `entity_type`, `read`, `created_at` | `user_id → auth.users.id` (CASCADE) |
| `public.notification_web_push_subscriptions` *(Option A)* | `id`, `user_id`, `endpoint` (UNIQUE), `p256dh`, `auth`, `user_agent`, `created_at`, `updated_at` | `user_id → auth.users.id` (CASCADE) |

**Client-side state (React):**
- [x] Custom hook: `usePushNotifications` (`src/hooks/usePushNotifications.js`)
- [x] LocalStorage keys: `power_project_fcm_synced_v1` (7-day token upsert dedup), plus proposed `power_project_push_prompt_dismissed_at` (cooldown for "Not Now")
- [x] Proposed React Context or shared hook state: `PushNotificationContext` (or shared state lifted in `App.jsx`) so `NotificationPromptModal`, `UserProfile` / `MobileProfileSheet`, `NotificationBell`, and `AuthContext.handleLogout` share live permission status and registration actions without duplicate listeners.

### 1e. Security & Access (RBAC)

| Operation | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| READ own `notifications` / tokens | ✅ | ✅ | ✅ | ✅ |
| CREATE own push token / subscription | ✅ | ✅ | ✅ | ✅ |
| INSERT `notifications` (client) | ❌ | ❌ | ❌ | ❌ |
| UPDATE own `notifications` (`read`) / token | ✅ | ✅ | ✅ | ✅ |
| DELETE own `notifications` / token | ✅ | ✅ | ✅ | ✅ |

**Sphere of Influence applies?** No — push subscriptions and notifications are strictly own-data-only (`auth.uid() = user_id`), enforced by Postgres RLS on `public.fcm_tokens`, `public.notifications`, and (if Option A is chosen) `public.web_push_subscriptions`.
**RLS policy function used:** Direct `auth.uid() = user_id` (own-data-only). Inserts to `public.notifications` remain `service_role`-only via `send-push`.
**Vertical(s) affected:** Cross-cutting (Global Shell / Auth / Core Services).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options (Web Push Delivery Mechanism)

**Option A — Standard W3C Web Push (VAPID + `PushManager` + Custom Workbox SW)**
- **Approach:**
  1. Switch `vite-plugin-pwa` from `generateSW` to `injectManifest` with a compact `src/sw.js` that preserves all existing Workbox precaching + `NetworkOnly` Supabase/Storage rules AND adds `push` + `notificationclick` event listeners.
  2. Browser/PWA clients subscribe natively via `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VITE_VAPID_PUBLIC_KEY })` — **zero Firebase Web SDK** required in the frontend bundle.
  3. Store browser subscriptions (`endpoint`, `p256dh`, `auth`) in a new `public.web_push_subscriptions` table (with own-data RLS, matching `fcm_tokens`).
  4. Extend `supabase/functions/send-push/index.ts` to:
     - Enforce strict `service_role` / shared-secret caller authentication (fixing P0 open endpoint vulnerability),
     - Fix Android FCM payload (remove `FLUTTER_NOTIFICATION_CLICK`, ensure `powerproject_default` channel is created on Android startup, fix `FIREBASE_SERVICE_ACCOUNT_JSON` secret),
     - Fan out in parallel to `fcm_tokens` (Android APK via FCM HTTP v1) AND `web_push_subscriptions` (Android A2HS, iOS 16.4+ A2HS, Desktop Web via Deno-native Web Crypto RFC 8291/8292 Web Push, e.g., `@negrel/webpush` or compact Web Crypto helper — avoiding Node polyfill issues in Deno 2 — auto-pruning `404`/`410` expired endpoints).
- **Pros:**
  - **0 KB added** to the frontend JS bundle (uses native browser `PushManager` API).
  - **Zero Firebase Console Web App setup** — only requires generating a single VAPID keypair (2 secrets in Supabase, 1 public key env var in GitHub Actions/Vite).
  - Works natively and identically across **Apple Safari / iOS 16.4+ A2HS** (`web.push.apple.com`), **Android Chrome A2HS**, **Firefox**, **Edge**, and **Desktop Safari** without Firebase SDK compatibility quirks.
  - Cleanly unified inside the single `vite-plugin-pwa` Service Worker (no competing SW scopes on `/` or `/staging/`).
- **Cons:**
  - Requires 1 small, reversible DB migration (`public.web_push_subscriptions` table + RLS).
  - Requires adding Web Push signing/encryption (`npm:web-push` or Deno RFC 8291 helper) inside `send-push/index.ts` and redeploying the Edge Function.
- **Complexity:** Medium
- **Estimated effort:** ~3–4 hours

**Option B — Firebase Cloud Messaging (FCM) Web SDK (`firebase/messaging`)**
- **Approach:**
  1. Register a Web App inside Firebase Console project `powerproject-72982` and generate a Web Push certificate (VAPID key).
  2. Add 7 `VITE_FIREBASE_*` environment variables to `.env`, `.env.staging`, `gh-pages.yml`, and `staging-frontend.yml`.
  3. Lazy-import `firebase/app` + `firebase/messaging` on web/PWA, pass our unified `vite-plugin-pwa` `injectManifest` Service Worker registration to `getToken(messaging, { vapidKey, serviceWorkerRegistration })`, and save the token into the existing `public.fcm_tokens` table with `platform = 'web'`.
  4. Add a `webpush` payload block inside `supabase/functions/send-push/index.ts` so existing FCM HTTP v1 sends to both Android and Web tokens in one loop.
- **Pros:**
  - **No new DB table or migration** — reuses `public.fcm_tokens` (`platform = 'web'` is already allowed by the CHECK constraint).
  - Minimal Edge Function change — reuses existing FCM HTTP v1 OAuth2 flow without adding a Web Push encryption library to Deno.
- **Cons:**
  - Adds the `firebase` npm package (~40–60 KB gzipped, even if lazy-loaded) and requires manual Firebase Console setup + 7 new GitHub/Vite env variables.
  - Historically more finicky on iOS Safari A2HS and Firefox compared to direct standard `PushManager` (requires strict matching of SW registration + Firebase config inside the SW).
- **Complexity:** Medium
- **Estimated effort:** ~3–4 hours (plus manual Firebase Console setup)

**Recommended:** **Option A (Standard W3C Web Push with VAPID)** — it adds zero frontend dependency bloat, works most reliably on iOS 16.4+ Add to Home Screen and Android Chrome PWA, needs only a single VAPID keypair instead of 7 Firebase Web config variables, and keeps our Android APK FCM pipeline 100% untouched.

---

### 2b. Product Options (Permission Pop-Up & Notification UI)

**Permission Pop-Up Strategy (Two Options):**

- **Option P1 — Smart Soft-Prompt Modal + Profile/Bell Toggle (Recommended):**
  - **When it appears:** Shown once after login (delayed ~2.5s and only when no onboarding tutorial slideshow or OTA restart modal is active) if:
    - Notification permission is `'default'` / `'prompt'`, AND
    - User has not tapped "Not Now" within the last 7 days (stored in `localStorage`).
  - **What it shows:** Compact modal (Desktop) / thumb-zone `BottomSheet` (Mobile) with neutral header, bell icon, 2-line explanation (*"Get instant alerts in your notification tray when tasks are assigned, updated, or attendance needs review"*), primary **"Enable Notifications"** button (triggers the real OS/browser permission dialog directly on tap), and secondary **"Not Now"** button.
  - **iPhone Safari Browser (Not Yet Added to Home Screen):** If detected as iOS Safari in regular browser mode (not `standalone`), show a crisp 2-step tip card (*"Tap Share → Add to Home Screen to receive iPhone notifications"*) with a dismiss button (30-day cooldown) — or optionally skip until installed.
  - **Re-enabling anytime:** Add a **"Notifications"** status row inside `UserProfile` / `MobileProfileSheet` and a subtle banner inside `NotificationBell` when permission is not yet granted or blocked (with instructions if browser-blocked).

- **Option P2 — Top Non-Blocking Banner Only (No Modal Pop-Up):**
  - Renders a slim dismissible bar at the top of the dashboard with an **"Enable"** button instead of a modal/bottom sheet.
  - Lower interruption, but significantly lower opt-in rate on mobile phones where users scroll past banners quickly.

**Desktop View (DesktopLayout — ≥1024px):**
- Existing `NotificationBell` in the top-right header (`DesktopLayout.jsx`), enhanced with an inline "Enable browser notifications" pill in the dropdown header if permission isn't granted yet.
- Centered soft-prompt modal (using existing global modal tokens) on first eligible visit.
- Notification status toggle inside `UserProfile` dropdown.

**Mobile View (MobileLayout — <1024px — APK & Add to Home Screen PWA):**
- Mount `NotificationBell` in `HomeMobileTray.jsx` right next to `UserProfile` in `.mobile-top-header-bar` (consistent 44px touch target). On mobile viewports, tapping the bell opens a `BottomSheet` (`src/components/ui/BottomSheet.jsx`) instead of a floating desktop popover so it fits the thumb zone cleanly.
- Soft-prompt permission pop-up renders as a `BottomSheet` on mobile.
- Notification status row inside `MobileProfileSheet.jsx` (App & System group).

**Entry points:**
- Automatic soft-prompt pop-up after login (when permission is undecided and not on cooldown).
- Persistent re-trigger inside `UserProfile` / `MobileProfileSheet` and `NotificationBell` header.

---

### 2c. Logical Options (Identity & Logout Token Lifecycle)

**Option L1 — Strictly Bind Push Registration to `realUser` + Synchronous Pre-SignOut Token Cleanup (Recommended)**
- **How it works:**
  1. Pass `realUser` (never `impersonatedUser`) to `usePushNotifications` / `PushNotificationContext` so Master Admin impersonation never hijacks a device's push token.
  2. Before `authService.signOut()` runs in `AuthContext.handleLogout`, call `unregisterCurrentDevicePush()` (best-effort with a 2s timeout so offline logout is never blocked) to delete the device's `fcm_tokens` / `web_push_subscriptions` row while the user's JWT is still valid for RLS.
  3. On `pushSubscription` / `fcm_token` save, use `UPSERT` on unique `endpoint` / `token` (with server-side ownership update or delete+insert when switching accounts on a shared phone — note: if User A logs out offline and User B logs in on the same device, an RPC or `SECURITY DEFINER` claim function ensures User B can cleanly take over that device's `endpoint`/`token` without hitting an RLS `UNIQUE` violation!).
- **Security:** Prevents cross-user notification leaks on shared hub phones and during admin impersonation.
- **Risk:** Low (2s timeout prevents logout hang when offline).

**Option L2 — Client-Only Cache Clear on Logout (Current Behavior)**
- **How it works:** Only clears `localStorage` on logout; relies on token overwrite when the next user logs in.
- **Security:** Weak — if User A logs out and nobody logs in, User A's private notifications still appear on that device's lock screen; also fails with RLS unique conflict when User B tries to upsert User A's existing token row!

**Recommended:** **Option L1** — essential for shared hub phones and multi-user devices.

---

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Recommended (Option A: W3C Web Push + Soft Prompt + L1) | Alternative (Option B: FCM Web SDK + Banner + L2) |
|---|---|---|
| Cross-Browser / iOS A2HS Reliability | ✅ Native W3C PushManager + APNs Web Push | ⚠️ Extra Firebase SDK layer on Safari/Firefox |
| Frontend Bundle Size | ✅ 0 KB added | ⚠️ +40–60 KB `firebase` dependency |
| External Setup Effort | ✅ 1 VAPID keypair (generated locally in seconds) | ⚠️ Firebase Console Web App + 7 env vars |
| Database Changes | ⚠️ 1 small table (`web_push_subscriptions`) + device-claim RPC | ✅ Reuses `fcm_tokens` (still needs shared-device claim fix) |
| Security (Shared Devices / Impersonation) | ✅ `realUser`-only + logout cleanup + device takeover RPC | ⚠️ Leak risk on shared devices |
| Reversibility | ✅ Fully reversible without data loss | ✅ Fully reversible |

---

### 2e. Rollout & Backward Compatibility

**Feature flag required?** No — gracefully degrades if `VITE_VAPID_PUBLIC_KEY` is absent (Web Push UI stays hidden if key is unset, while Android APK FCM and In-App Bell continue working normally).

**Database migration required?** Yes (if Option A is approved; also recommended for shared-device token claim RPC even under Option B).
- Migration name: `YYYYMMDDHHMMSS_web_push_subscriptions.sql`
- Is migration reversible? **Yes** (drops new table/RPC; touches zero existing user data).
- Data backfill required? **No**.
- Must be tested on **staging** Supabase first before production.

**Mobile app (Capacitor) impact:**
- Does this break older cached app versions? **No** — `send-push` remains 100% backward-compatible with existing `fcm_tokens` rows and older Android APKs.
- Service Worker remains strictly disabled inside `Capacitor.isNativePlatform()`.
- OTA push recommended after deployment so Android APK users also receive the friendly permission pop-up, mobile `NotificationBell`, and logout/impersonation fixes (zero native plugin changes required — works via pure JS OTA!).

**Impact on existing users:**
- Existing Android APK users who already granted notification permission will **not** see the permission pop-up (permission is already `'granted'`).
- Existing Web / Add to Home Screen users will see the new soft-prompt pop-up once after login and can tap "Enable Notifications" or "Not Now".

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Switching `vite-plugin-pwa` from `generateSW` to `injectManifest` breaks Workbox `NetworkOnly` rules for Supabase / Cold Storage | Critical security breach (stale RLS data cached) | Explicitly preserve all `registerRoute` rules (`NetworkOnly` for `*.supabase.co` and `/storage/v1/object/`, `CacheFirst` for `/assets/` and Google Fonts) in `src/sw.js` and add automated tests + build verification. |
| Staging (`/staging/`) and Production (`/`) share domain `powerproject.powerpod.in` — Service Worker scope collision | Staging SW intercepts Prod notifications or vice versa | Scope SW strictly to `import.meta.env.BASE_URL` (already handled by `vite-plugin-pwa` `base`), and include `target_url` in push payload so clicking opens the matching environment. |
| Shared hub phone: User B logs in after User A didn't cleanly log out; `UPSERT` on `token`/`endpoint` fails RLS because row belongs to User A | User B never receives push notifications on that phone | Create a small `SECURITY DEFINER` RPC (`rpc_register_push_token` / `rpc_register_web_push_subscription`) that safely reassigns an existing `token`/`endpoint` to `auth.uid()` (only for the authenticated caller). |
| `Notification.requestPermission()` called outside a user gesture on iOS Safari A2HS | Permission call silently fails or throws on iOS | Strictly invoke `requestPermission()` inside the `"Enable Notifications"` button `onClick` handler; never auto-call on `useEffect` mount for web. |
| Missing `VAPID_*` secrets on staging or production Supabase | `send-push` throws 500 and breaks Android FCM too | Fault-isolate Web Push delivery in its own `try/catch` inside `send-push/index.ts` so Android FCM and in-app `notifications` insert ALWAYS succeed even if Web Push secrets are missing or an endpoint fails. |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Permission pop-up collides with Onboarding Tutorial slideshow or OTA Restart Modal on login | Cluttered UX; users reflexively dismiss everything | Gate the soft-prompt modal so it only opens when `currentTutorialIndex === -1` and `!showRestartModal` and `!showApkUpdateModal`. |
| Users accidentally tap "Block" in the browser/OS dialog | Browser permanently suppresses future prompts | Show a clear "Notifications blocked in browser settings" status with 1-line instructions inside `UserProfile` / `MobileProfileSheet` and `NotificationBell`. |
| iPhone user opens site in regular Safari tab (not Add to Home Screen) and wonders why tray notifications don't work | Confusion about iPhone support | Detect iOS non-standalone Safari and show a concise "Add to Home Screen first" instruction card (dismissible) instead of a broken Enable button. |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Master Admin impersonates another user | Admin's device gets registered under the impersonated user's ID | Always pass `realUser` (never `impersonatedUser`) to push registration. Keep `NotificationBell` viewing `user` or `realUser` cleanly (note: RLS on `notifications` only returns `auth.uid()`, i.e., `realUser`). |
| User taps "Not Now" on pop-up | Pop-up nags them on every page reload | Store dismissal timestamp in `localStorage`; suppress auto-prompt for 7 days while keeping manual opt-in available in Profile and Bell. |
| User logs out while offline | Logout hangs waiting for Supabase DELETE | Wrap pre-signout token deletion in a 2-second timeout + `try/catch` so logout always completes cleanly. |
| Browser invalidates subscription (e.g., cleared site data or rotated Apple APNs token) | Push deliveries fail repeatedly with `410 Gone` or `404` | `send-push` detects `404`/`410` responses and prunes stale `web_push_subscriptions` rows automatically; frontend silently re-syncs subscription if permission is already `'granted'`. |

### 3d. Testing Plan

**Pre-deployment checklist (Automated Vitest + React Testing Library + Manual Verification):**

```
[ ] TEST 1 — Web Push permission pop-up (happy path)
    Persona: Any authenticated user on Web/PWA with Notification.permission === 'default'
    Action: Open app (no tutorials open) → Soft-prompt pop-up appears → Click "Enable Notifications"
    Expected: Calls Notification.requestPermission(), subscribes via PushManager, saves subscription via service, closes pop-up.

[ ] TEST 2 — Soft-prompt cooldown & suppression
    Persona: Authenticated user
    Action: Click "Not Now" → Reload app
    Expected: Pop-up does not reappear within 7 days; "Enable Notifications" remains accessible in Profile and NotificationBell.

[ ] TEST 3 — Tutorial / Modal collision guard
    Persona: New user with active onboarding tutorial slideshow
    Action: Load app while tutorial is open
    Expected: Notification permission pop-up does NOT appear over the tutorial.

[ ] TEST 4 — iOS Safari non-standalone guidance
    Persona: iPhone user opening PowerProject in regular Safari tab (not standalone)
    Action: Open app
    Expected: Does not call unsupported PushManager; shows optional "Add to Home Screen" tip instead of crashing.

[ ] TEST 5 — Admin impersonation isolation & logout cleanup
    Persona: Master Admin impersonating a Viewer
    Action: Start impersonation → Trigger logout
    Expected: Push token stays bound to realUser (never impersonatedUser); logout removes device token before auth.signOut() with offline-safe timeout.

[ ] TEST 6 — Mobile & Desktop NotificationBell + Error/Empty states
    Action: Render NotificationBell at 375px (mobile BottomSheet) and 1440px (desktop dropdown) with empty list, unread items, and failed API fetch
    Expected: Mobile renders in HomeMobileTray & opens BottomSheet with no horizontal scroll; empty state shows cleanly; API error fails safely without crash.

[ ] TEST 7 — Service Worker safety & native guard
    Action: Run serviceWorkerService tests under Capacitor.isNativePlatform() = true and false; verify src/sw.js NetworkOnly rules
    Expected: Native Capacitor unregisters SW and never registers Web Push SW; Web SW keeps NetworkOnly for *.supabase.co and /storage/v1/object/.

[ ] TEST 8 — End-to-End Staging Smoke Test (Manual on real devices)
    Devices: Android APK, Android Chrome A2HS, iPhone Safari A2HS (iOS 16.4+), Desktop Chrome
    Action: Enable notifications via pop-up → Assign a test task on staging
    Expected: Notification appears in the device tray (even with app closed) AND in NotificationBell on all 4 devices.
```

### 3e. Rollback & Reversibility

**Is this change reversible without data loss?** ✅ Yes

**Rollback procedure:**
1. **Frontend:** Revert the PR/commit and redeploy GitHub Pages (`gh-pages.yml` / `staging-frontend.yml`) + push an OTA bundle if Android was updated.
2. **Edge Function:** Redeploy the previous version of `supabase/functions/send-push/index.ts`. Existing Android FCM delivery and `public.notifications` inserts remain untouched.
3. **Database Migration (if Option A):** Drop `public.web_push_subscriptions` and the helper RPC via a down migration (`supabase migration repair`). Existing `fcm_tokens` and `notifications` tables are completely unaffected.

---

## Implementation Notes

**Status at implementation:** Implemented locally (all 107 Vitest suites / 593 tests passing; `npm run build` + `injectManifest` `dist/sw.js` verified). Pending explicit user approval for Staging → Production DB migration push, `send-push` Edge Function deploy, and VAPID secret setup.

**Deviations from plan:**
- Standardized new table name to `public.notification_web_push_subscriptions` per `database-table-naming-convention` skill.
- Implemented W3C Web Push (RFC 8291 `aes128gcm` + RFC 8292 VAPID `ES256`) using zero-dependency native Web Crypto (`supabase/functions/send-push/webPush.ts`) instead of `npm:web-push` to avoid Deno 2 Node-polyfill pitfalls; verified with cryptographic encrypt/decrypt round-trip Vitest tests.

**Final migration name(s):**
- `supabase/migrations/20261230163000_notification_web_push_and_security_hardening.sql`

**Unexpected discoveries:**
- Live test on Production revealed a pre-existing 1-character typo in `send-push/index.ts` (`oauth2` instead of `oauth` in RFC 7523 `grant_type`), explaining why FCM had never delivered end-to-end.
- `App.test.jsx` mocked `usePushNotifications` returning `undefined`; `PushNotificationContext` now guards defensively against null/undefined hook returns.

**Follow-up items / future iterations:**
- Deep-link navigation from `NotificationBell` item click and SW `notificationclick` using stored `entity_id` / `entity_type`.
- Additional automated business triggers (meter reading approval/revision alerts, leave requests, attendance edit approvals).
