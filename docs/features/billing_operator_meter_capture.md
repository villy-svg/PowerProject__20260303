# Billing — Field Operator Meter Capture & Searchable WhatsApp Share (Sub-Runbook 1C)

**Status:** `Implemented` *(Shipped 2026-12-23)*  
**Owner Session:** Antigravity Session (`89ba4186-bb56-4b7d-97ef-f7b9fc520007`)  
**Last Updated:** 2026-12-23  
**Parent Runbook:** [1C-operator-capture-and-whatsapp-share.md](../runbooks/meter-billing-phased-rollout/phase-1-sub-runbooks/1C-operator-capture-and-whatsapp-share.md)

---

## Phase 0 — Context & Objectives

### 0a. Core Objective
Enable field operators on the ground to capture monthly meter readings (starting 1st January 2027) directly inside PowerProject with minimal taps: one-time hub confirmation, pick meter number from that hub's active list, capture meter photo, review pre-filled partner/hub/previous-reading details, submit to Supabase, and share to WhatsApp with a laptop-searchable caption.

### 0b. Success Metrics
- **Ground capture speed:** Operator completes Hub (already remembered) → Meter → Photo → Reading → Submit → Share to WhatsApp in ≤ 4 taps (~15–20s per meter).
- **Zero unverified sheet corruption:** Readings are written **only** to Supabase (`billing_meter_readings`, `billing_meter_reading_events`, and `billing-meter-photos` bucket) — **0 Google Sheets writes** and **0 Zoho API calls**.
- **Corner-case resilience on Jan 1 midnight:** IST date default (never UTC), `client_submission_id` duplicate protection, `unable_to_read`, `unlisted_meter_flag`, `is_meter_reset`, sanity warnings, and clipboard-backed WhatsApp share caption.
- **RBAC integrity:** `Contributor`, `Editor`, and `Admin` can capture; `Viewer` sees read-only Navigator only.

### 0c. Out of Scope
- **Google Sheets auto-population (Phase 3):** Captured readings are NOT appended to `AG` Master Sheets in this phase.
- **Maker-Checker Approval UI / RPC (Sub-Runbook 1D):** Handled in the next iteration.
- **Zoho Books Draft Invoicing (Phase 4):** Remains completely locked (`ZOHO_INTEGRATION_ENABLED = false`).
- **Employee `hub_id` auto-detection or GPS geofencing:** Explicitly excluded per user requirement; operators confirm their working hub once (saved in `localStorage`) and can switch anytime.

---

## Phase 1 — Current State & Dependencies

### 1a. Technical Dependencies
- **Conflict Check:** Scanned `docs/features/README.md` — **0 conflicts** (no `Draft`, `In Review`, or `Approved` features touch `billing_*` tables or `src/verticals/Billing/*`).
- **Existing Services:** `src/services/billing/billingMeterService.js`, `src/services/billing/billingPartnerService.js`, `src/services/billing/billingMeterReadingsService.js`, `src/services/billing/billingOfflineStore.js`.
- **Existing UI:** `src/verticals/Billing/MeterReadingsBoard.jsx`, `src/verticals/Billing/MeterReadingsBoard.css`, `src/verticals/Billing/MeterReadingsNavigator.jsx`.
- **Packages:** `browser-image-compression` (already installed in `package.json`).

### 1b. Product Dependencies
Currently `MeterReadingsBoard` has `Navigator` (1E) and `Hub Meters Setup` (1B, Editor+ only). Field operators (`Contributor`) have no way to capture a meter reading + photo from mobile.

### 1c. Logical Dependencies
- Hub list excludes aggregate hubs (`ALL`, `MULTI`) via `billingMeterService.listPhysicalHubs()`.
- Only `status = 'active'` meters for the confirmed hub are shown in the operator meter picker.
- `reading_date` defaults to **IST (`Asia/Kolkata`)** (`YYYY-MM-DD`); future IST dates are blocked.
- `submitted_reading` is required for `entry_type = 'standard'` and optional for `entry_type IN ('unable_to_read', 'unlisted_meter_flag')`.
- At least 1 photo in `links[]` is enforced by DB constraint `chk_billing_readings_photo_required` for `standard`, `unable_to_read`, and `unlisted_meter_flag`.
- `client_submission_id` (UUID) guarantees idempotency across flaky 4G retries / double-taps.
- **RLS nuance:** `Contributor` has `INSERT` on `billing_meter_readings`, `billing_meter_reading_events`, and `billing-meter-photos`, while `UPDATE` on `billing_meter_readings` requires `Editor+`. Therefore `whatsapp_caption_snapshot` is stored on initial `INSERT`, WhatsApp shares append an audit event to `billing_meter_reading_events` (plus best-effort `shared_to_whatsapp_at` update for Editor+), and replacing a pending reading inserts the new row with `extra_data.replaces_reading_id` (plus best-effort `superseded` update for Editor+).

### 1d. Data & State Dependencies
- **Tables (existing — zero DB migration required):**
  - `public.hubs` (read)
  - `public.billing_tentative_partners` (read)
  - `public.billing_hub_meters` (read)
  - `public.billing_meter_readings` (read, insert, best-effort update for Editor+)
  - `public.billing_meter_reading_events` (insert)
- **Storage Bucket (existing):** `billing-meter-photos` (private, ≤ 5 MB, `image/jpeg | image/png | image/webp`).
- **Client Storage:** `localStorage` key `powerpod_billing_capture_hub_id` for one-time confirmed hub.

### 1e. Security & Access (RBAC)
- Governed by `get_billing_meter_permission_level()` (`BILLING` ∩ `canAccessMeterReadings`).
- `Viewer`: Cannot see or access Capture tab (Navigator only).
- `Contributor` / `Editor` / `Admin` / `master_admin`: Can access Capture tab, upload photos to `billing-meter-photos`, insert readings and events.

---

## Phase 2 — Proposed Options & Strategy

### 2a. Technical Options
- **Option A (Recommended & Selected):** Dedicated modular service `src/services/billing/billingMeterCaptureService.js` + focused mobile-first component `src/verticals/Billing/MeterReadingCapture.jsx` mounted as a `Capture` tab inside `MeterReadingsBoard.jsx`. Reuses existing Supabase tables, storage bucket, offline store, and `browser-image-compression`. **Zero DB migrations, zero native APK changes.**
- **Option B (Rejected):** Adding a separate top-level vertical or Capacitor native share plugin. Higher risk before Jan 1st and requires full Android APK rebuild/distribution.

### 2b. Product Flow (Mobile-First, Desktop-Compatible)
1. **One-Time Hub Confirmation:** First visit prompts operator to pick and confirm their hub (saved in `localStorage`). Subsequent opens jump straight to that hub's meter list with a compact `Change Hub` chip.
2. **Meter Picker (Step 1):** Shows `Captured / Total` progress, `Remaining` / `Captured` / `All` chips, instant search by meter number / asset key / label / partner, and a bottom **"Meter not listed?"** escape hatch.
3. **Photo Capture (Step 2):** Tapping a meter opens the capture view focused on **Take Meter Photo** (rear camera `capture="environment"` + gallery fallback) with instant client-side compression (≤ 350 KB) and preview/retake.
4. **Pre-Filled Review & Submit (Step 3):** Shows pre-filled Hub, Meter #, Partner (editable dropdown), Unit badge, CT multiplier, and **Prev Reading**. Operator enters **Current Reading** (numeric keypad) with live `+Units` calculation, sanity warnings (`< Prev`, `== Prev`, `> 2x`), `Meter Replaced/Reset` toggle, `Unable to read / Faulty` toggle, editable IST date chip, and optional Notes. Single primary `.halo-button` CTA: **Save Reading**.
5. **WhatsApp Share (Step 4):** Immediately after save, presents a confirmation card with the **Share to WhatsApp** primary action (uses `navigator.share({ files, text })` when supported + always copies the searchable caption to clipboard as a safety net), **Copy Caption**, and **Next Meter** CTA. Captured meters also retain a 1-tap **Re-Share** button.

### 2c. Trade-offs & Rollout
- **Backward Compatibility:** Purely additive UI + service layer; existing `Navigator` and `Hub Meters Setup` tabs remain untouched and default for `Editor+` / `Admin` on desktop (and `Capture` is available as a tab, plus default for `Contributor` operators who cannot manage setup).
- **Reversibility:** 100% reversible frontend-only commit (OTA-pushable, zero schema changes).

---

## Phase 3 — Risks, Mitigation & Verification

### 3a. Key Risks & Mitigations
- **Android WebView drops caption on `navigator.share({ files, text })`:** Always copy searchable caption to clipboard before invoking Share and show a 1-line paste hint; provide standalone **Copy Caption** button.
- **Midnight IST date split (Dec 31 11:55 PM vs Jan 1 12:05 AM):** Compute date strictly in `Asia/Kolkata` timezone; block future dates; show editable date chip.
- **Flaky 4G / double-tap duplicates:** Generate UUID `client_submission_id` per capture session; handle unique-violation (`23505`) cleanly as already saved.
- **Contributor RLS on UPDATE:** Persist `whatsapp_caption_snapshot` on `INSERT` and log `whatsapp_shared` to `billing_meter_reading_events` (INSERT-allowed for Contributors).

### 3b. Testing Plan (Colocated Vitest + RTL)
- `billingMeterCaptureService.test.js`: IST date formatting, searchable WhatsApp caption format (no commas in reading, includes meter number, reading, partner code, hub code, month tag), sanity warning detection (`lower_than_previous`, `zero_consumption`, `high_spike`), offline/online submission, idempotency, and `unable_to_read` / `unlisted_meter_flag` validation.
- `MeterReadingCapture.test.jsx`: One-time hub confirmation + `localStorage` persistence, hub-filtered meter list (`Remaining` / `Captured`), meter → photo → pre-filled review → submit → WhatsApp share flow, `Unable to read`, `Meter Reset`, and `Meter not listed?` corner cases.
- `MeterReadingsBoard.test.jsx`: RBAC tab visibility (`Viewer` cannot see Capture; `Contributor` sees Capture + Navigator; `Editor+` sees Capture + Navigator + Hub Meters Setup; existing tests remain 100% green).

---

## Implementation Notes (2026-12-23)
- **Files Created:**
  - `src/services/billing/billingMeterCaptureService.js` + `billingMeterCaptureService.test.js`
  - `src/verticals/Billing/MeterReadingCapture.jsx` + `MeterReadingCapture.css` + `MeterReadingCapture.test.jsx`
- **Files Modified:**
  - `src/verticals/Billing/MeterReadingsBoard.jsx` + `MeterReadingsBoard.test.jsx`
- **Migrations Required:** None — reused existing `billing_*` tables and `billing-meter-photos` bucket from `20261205121000_billing_meter_readings_foundation.sql`.
- **RLS Compatibility Note:** Because `Contributor` role has `INSERT` (not `UPDATE`) on `billing_meter_readings`, `whatsapp_caption_snapshot` is saved on initial `INSERT`, WhatsApp share events are logged to `billing_meter_reading_events`, and `superseded` / `shared_to_whatsapp_at` updates run best-effort without blocking Contributors.
- **Google Sheets / Zoho:** 0 Google Sheets writes and 0 Zoho API calls (strictly database + storage bucket only).
