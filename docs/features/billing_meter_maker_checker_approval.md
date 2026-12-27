# Billing — Meter Reading Maker-Checker Approval & Controls (Sub-Runbook 1D)

**Status:** `Implemented` *(Shipped 2026-12-23)*  
**Owner Session:** Antigravity Session (`54c72190-1965-499e-bcb8-cc8fafd237df`)  
**Last Updated:** 2026-12-24  
**Parent Runbook:** [1D-maker-checker-approval-and-controls.md](../runbooks/meter-billing-phased-rollout/phase-1-sub-runbooks/1D-maker-checker-approval-and-controls.md)

---

## Phase 0 — Context & Objectives

### 0a. Core Objective
Field operators can already capture meter photos and submit readings (`pending_approval`) in **Billing → Meter Readings → Capture** (Sub-Runbook 1C), but reviewers have no way to approve, correct, request revision on, or reject those submissions. We need a **Maker-Checker Approval Queue & Review Drawer** backed by an atomic PostgreSQL RPC so that every reading is visually verified against its meter photo by a second authorized person before becoming an official approved reading.

### 0b. Success Metrics
- **Verification throughput:** On Desktop, a Checker (`Editor` / `Admin`) can review and clear 25 pending readings for a hub in under 3 minutes using the split-screen drawer and **Approve & Next →** flow.
- **Zero self-approval bypass:** A non-Master-Admin `Editor` attempting to approve their own submission is blocked both in the UI and at the database RPC level (`403` / explicit Maker-Checker error).
- **100% auditability & immutability:** Every transition (`approved`, `approved_with_correction`, `revision_requested`, `rejected`, `reopened`) writes an immutable event row to `billing_meter_reading_events`, preserves the original `submitted_reading` and `tentative_partner_id`, and keeps approved rows immutable except for Master Admin re-open.
- **Chronological integrity:** Approving an older date (e.g., Dec 1 after Dec 5 is already approved) computes Dec 1's `previous_reading`/`units_consumed` accurately and refreshes the immediately following approved reading's delta without ever demoting Dec 5 as the meter's latest reading.

### 0c. Out of Scope
- **Google Sheets auto-population (Phase 3):** Approved readings remain strictly in Supabase (`0` Google Sheets writes).
- **Zoho Books Draft Invoicing (Phase 4):** Remains completely locked (`ZOHO_INTEGRATION_ENABLED = false`, `0` Zoho API calls).
- **Push notifications / WhatsApp Business API delivery:** Revision requests update in-app status (`revision_requested`) and surface on the Capture & Navigator views; external push/WhatsApp alerts are out of scope for 1D.
- **Unlisted meter auto-provisioning:** Approving an `unlisted_meter_flag` entry does not automatically create a row in `billing_hub_meters`; Admins add the meter via **Meter Setup** (`meter_setup`) first, or reject/close the flag with notes.

---

## Phase 1 — Current State & Dependencies

### 1a. Technical Dependencies
- **Conflict Check:** Scanned `docs/features/README.md` — **0 conflicts** (no `Draft`, `In Review`, or `Approved` features touch `billing_*` tables or `src/verticals/Billing/*`; Deferred Features is empty).
- **Existing UI Components:**
  - `src/verticals/Billing/MeterReadingsBoard.jsx` & `.css` — Top-level board with `Navigator` and `Capture` tabs (`canReview` already computed for `Editor+` / `Admin` / `master_admin`).
  - `src/verticals/Billing/MeterReadingsNavigator.jsx` & `.css` — All-hubs command center with KPI strip (including Pending bell button), 4 lenses (`By Hub`, `By Partner`, `By Month`, `All Readings`), and `MeterHistoryModal`.
  - `src/verticals/Billing/MeterReadingCapture.jsx` & `.css` — Field operator capture view; already blocks edits on `approved` readings and handles `pending_approval` replacement.
  - `src/verticals/Billing/MeterHistoryModal.jsx` — Already signs and previews photos from `billing-meter-photos` and displays `submitted_reading` vs `approved_reading` and `billing_meter_reading_events`.
- **Existing Services & Offline Support:**
  - `src/services/billing/billingMeterReadingsService.js` — Already handles listing readings, signed photo URLs, delta recomputation, and `billing_meter_reading_events` queries.
  - `src/services/billing/billingMeterCaptureService.js` — Operator submission flow (`standard`, `unable_to_read`, `unlisted_meter_flag`).
  - `src/services/billing/billingOfflineStore.js` — Local offline/bypass fixture store for dev/test parity.
- **RBAC & Documentation Sync:**
  - `src/constants/rbacCatalog.js` — Already lists `canAccessMeterReadings` capabilities; verify exact wording matches 1D controls.
  - `src/hooks/useRBAC.js` — Exposes `canUpdateMeterReadings`, `canDeleteMeterReadings`, `canCreateMeterReadings`, `canReadMeterReadings`.

### 1b. Product Dependencies
Current user journey:
1. Field operator (`Contributor+`) opens **Billing → Meter Readings → Capture**, selects hub & meter, takes photo, enters reading, and clicks **Save Reading**.
2. Row is inserted into `billing_meter_readings` with `status = 'pending_approval'`.
3. Reviewer (`Editor+` / `Admin`) opens **Billing → Meter Readings → Navigator**, sees the pending count badge in the KPI strip, and can filter the ledger to `Pending`.
4. **Pain point / breakdown:** There is no review queue, no side-by-side photo verification drawer, and no Approve / Request Revision / Reject buttons. Pending readings remain stuck in `pending_approval` indefinitely.

### 1c. Logical Dependencies
- **Permission Helper:** Postgres `public.get_billing_meter_permission_level()` returns `'admin' | 'editor' | 'contributor' | 'viewer' | 'none'` by intersecting `BILLING` `vertical_access` with `canAccessMeterReadings` `feature_access` (or mapping active `master_*` roles directly).
- **1 Approved Reading per Meter per Date:** Enforced by unique partial index `uq_billing_meter_readings_approved_meter_date` on `(meter_id, reading_date) WHERE status = 'approved' AND meter_id IS NOT NULL`.
- **Latest Reading Ordering:** Always determined by `ORDER BY reading_date DESC, submitted_at DESC` (never `approved_at DESC`), so out-of-order approvals never demote a newer date.
- **Unit Delta Formula:** `units_consumed = round3((effective_reading - previous_reading) * multiplier)` (when `is_meter_reset = false` and `previous_reading IS NOT NULL`).
- **Immutability:** Once `status = 'approved'`, normal `Editor` edits/approvals are blocked; only `master_admin` can re-open an approved reading with a mandatory reason.
- **Revision Resubmission:** When a reading is marked `revision_requested`, the field operator sees it flagged on the Capture meter list with the reviewer's note and can submit a replacement reading (which supersedes the old row).

### 1d. Data & State Dependencies
All required tables and columns **already exist** from `supabase/migrations/20261205121000_billing_meter_readings_foundation.sql`:
- `public.billing_meter_readings`:
  - Core: `id`, `hub_id`, `meter_id`, `tentative_partner_id`, `reading_date`, `entry_type`, `submitted_reading`, `previous_reading`, `units_consumed`, `is_meter_reset`, `anomaly_flags`, `links`, `notes`, `extra_data`, `status`, `superseded_by`, `submitted_by`, `submitted_at`, `shared_to_whatsapp_at`.
  - Maker-Checker columns (already provisioned): `approved_reading`, `approved_tentative_partner_id`, `approved_by`, `approved_at`, `correction_reason`, `rejection_reason`.
- `public.billing_meter_reading_events` (immutable append-only log):
  - `id`, `reading_id`, `action`, `from_status`, `to_status`, `actor_id`, `reason`, `extra_data`, `created_at`.
- `public.billing_hub_meters`, `public.billing_tentative_partners`, `public.hubs`, `public.user_profiles` (read for display metadata & actor names).
- Storage bucket: `billing-meter-photos` (private; accessed via short-lived signed URLs).

### 1e. Security & Access (RBAC)
- **Viewer (`viewer`):** Read-only on Navigator. Cannot see Review Queue tab or invoke approval RPCs.
- **Contributor (`contributor`):** Can capture readings and view status/revision notes on Navigator & Capture. Cannot approve, request revision, or reject (`403` in RPC).
- **Editor (`editor`):** Can review & approve/correct/request-revision/reject **other users'** `pending_approval` submissions. **Blocked from self-approval** (`submitted_by = auth.uid()`). Cannot re-open already-approved readings or create `admin_backfill` repair entries.
- **Admin (`admin` on BILLING) / `master_admin`:**
  - `Admin` on BILLING: Same review powers as Editor across all hubs; self-approval still blocked unless `master_admin`.
  - `master_admin`: Full Maker-Checker authority including explicit audited self-approval override, **Re-open Approved Reading** (with mandatory reason), and **Manual Repair / Backfill** entry (`admin_backfill` / `baseline`, optional photo, mandatory reason, optional direct-approve).
- **Sphere of Influence:** Not applied here — Billing Checker scope follows `get_billing_meter_permission_level()` (centralized Ops/Billing review across hubs, filtered by Hub/Partner in the UI).

---

## Phase 2 — Proposed Options & Strategy

### 2a. Technical Options

**Option A (Recommended): Dedicated Server-Side `SECURITY DEFINER` RPCs + Modular Review Queue Tab & Split-Screen Drawer**
- **Approach:**
  1. New Supabase migration adding 3 hardened `SECURITY DEFINER` RPCs (`SET search_path = public, pg_catalog`):
     - `public.review_billing_meter_reading(p_reading_id, p_decision, p_approved_reading, p_approved_tentative_partner_id, p_reason, p_is_meter_reset, p_allow_self_override)` — handles `approved`, `revision_requested`, and `rejected` atomically with `SELECT ... FOR UPDATE`, RBAC check, Maker-Checker check, duplicate-date guard, out-of-order `previous_reading`/`units_consumed` recalculation (for both the target row and the immediately following approved row), and immutable event logging.
     - `public.reopen_billing_meter_reading(p_reading_id, p_reason)` — `master_admin` only; transitions `approved` → `pending_approval`, clears approval fields, recalculates the next approved reading's delta, and logs `reopened`.
     - `public.admin_submit_billing_meter_reading(...)` — `master_admin` only; single-entry manual repair/baseline submission with optional photo, mandatory reason, and optional direct-approve.
  2. Tighten RLS `UPDATE` policy on `billing_meter_readings` or keep `Editor+` updates safe while routing all state transitions through the RPCs (prevents client-side spoofing of `approved_by` or bypassing self-approval).
  3. New service `src/services/billing/billingMeterApprovalService.js` (with full offline-bypass mirror for dev/testing) and modular UI components:
     - `src/verticals/Billing/MeterApprovalQueue.jsx` + `.css` — Review queue list (Hub/Partner/Status/Anomalies filters) + entry point into the drawer.
     - `src/verticals/Billing/MeterReviewDrawer.jsx` + `.css` — Desktop split-screen drawer (Photo Canvas with Zoom/Rotate on left + Verification & Sticky Action Bar on right) and Mobile vertical review sheet.
  4. Mount **Review Queue** (with live pending count badge) as a tab inside `MeterReadingsBoard.jsx` for `canReview` (`Editor+` / `Admin` / `master_admin`), plus quick **"Review"** buttons on pending rows in `MeterReadingsNavigator.jsx` and `MeterHistoryModal.jsx` that open the same `MeterReviewDrawer`.
- **Pros:** Atomic concurrency protection (`FOR UPDATE`), un-bypassable Maker-Checker & out-of-order delta math in Postgres, fast keyboard/mouse clearing on Desktop, clean mobile sheet, zero schema table alterations (only new RPC functions).
- **Cons:** Requires 1 timestamped Postgres migration (tested on Staging first).
- **Complexity:** Medium
- **Timeline estimate:** ~1–2 days (migration + service + UI + Vitest suite).

**Option B: Client-Side Service Updates Without Postgres RPC**
- **Approach:** Perform `UPDATE billing_meter_readings`, neighbor-row delta updates, and `INSERT billing_meter_reading_events` sequentially from JavaScript using existing `Editor+` RLS.
- **Pros:** Zero DB migration.
- **Cons:** Vulnerable to race conditions (two Editors approving simultaneously), partial failures (reading updated without event log or neighbor delta refresh), and client-side self-approval check can be bypassed via direct Supabase API calls. Violates Sub-Runbook 1D §4.
- **Complexity:** Low
- **Timeline estimate:** ~1 day.

### 2b. Product Options (Adaptive UI: Desktop vs Mobile)

- **Entry Points (Both Layouts):**
  1. New **Review Queue** tab in `MeterReadingsBoard` (visible only when `canReview` is true) showing a live pending badge, e.g. `Review (18)`.
  2. Direct **Review** action on any `pending_approval` row inside `MeterReadingsNavigator` (All Readings ledger) and `MeterHistoryModal`, opening the same `MeterReviewDrawer`.
  3. On `MeterReadingCapture`, any meter whose latest entry for the date is `revision_requested` displays a clear warning pill with the Checker's note and a **Retake & Resubmit** CTA.

- **Desktop View (`DesktopLayout`, ≥1024px):**
  - **Queue view:** High-density table of pending readings with Hub, Partner, Status (`Pending Approval` / `Revision Requested`), and `Anomalies Only` filters, showing Meter, Hub, Partner, Reading, Calculated Units, Anomaly pills, Submitter, and Age.
  - **Split-Screen Review Drawer:** Clicking any row opens a wide side-by-side modal/drawer:
    - **Left pane (Photo Canvas):** High-resolution primary photo from `links[]` (+ thumbnail strip if secondary photos exist), **Zoom (+ / − / Reset)**, **Rotate 90°**, unit badge (`Expected Unit: kWh`), and metadata (Hub, Meter Code/Label, Date, Submitter, WhatsApp Shared ✓).
    - **Right pane (Verification Panel):** Previous Approved Reading + Date, editable **Approved Reading** input (pre-filled with `submitted_reading`), live recalculated **+Units**, editable **Tentative Partner** dropdown, `Meter Reset` toggle, anomaly badges, and conditional required **Correction Reason** input (auto-appears when value or partner differs from submitted).
    - **Sticky Action Bar:** **Approve & Next →** (primary `.halo-button`), **Request Revision** (opens inline note box), **Reject** (opens inline reason box). If `submitted_by === currentUser.id`: disabled for non-Master-Admin with clear *"Maker-Checker: Another reviewer must approve your submission"* banner; Master Admin sees an explicit audited *"Master Admin Self-Approval Override"* checkbox.

- **Mobile View (`MobileLayout`, <1024px):**
  - **Queue view:** Stacked touch-friendly cards showing Hub, Meter, Partner, Reading, Units, and anomaly badge.
  - **Review Sheet:** Tapping a card opens a full-height vertical sheet: zoomable/rotatable photo on top, compact editable verification fields in the middle, and a sticky bottom action bar (**Approve & Next**, **Revision**, **Reject**).

### 2c. Logical Options (Business Rule Enforcement)
- **Recommended:** Enforce **Maker-Checker (`submitted_by != auth.uid()`)**, **status state-machine (`pending_approval` only)**, **mandatory `correction_reason` / `rejection_reason`**, and **out-of-order delta recalculation** inside PostgreSQL `SECURITY DEFINER` RPCs, and mirror validation in the UI for instant feedback.
- **Why:** Cannot be bypassed by stale Capacitor OTA bundles or direct API calls, and guarantees atomic `reading + neighbor-row + audit-event` consistency.

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Option A: Postgres RPC + Review Drawer (Recommended) | Option B: Client-Side Updates |
|---|---|---|
| Security & Maker-Checker | ✅ Enforced at DB level (`SECURITY DEFINER`) | ❌ Bypassable via API |
| Concurrency Safety | ✅ `SELECT ... FOR UPDATE` prevents double-approval | ❌ Race conditions possible |
| Out-of-Order Delta Accuracy | ✅ Atomic target + next-row recalculation | ⚠️ Partial failure risk |
| Speed to Ship | ⚠️ Requires Staging migration first | ✅ Frontend only |
| Reversibility | ✅ Additive RPCs only (easy to drop/revert) | ✅ Easy to revert |

### 2e. Rollout & Backward Compatibility
1. **Feature Flag:** No separate flag needed — strictly gated behind existing `canReview` (`Editor+` / `Admin` / `master_admin` on `BILLING` / `canAccessMeterReadings`).
2. **Database Migration:** 1 additive migration (`supabase/migrations/<timestamp>_billing_meter_approval_rpcs.sql`) that creates the 3 RPC functions, updates grants, logs to `database_evolution_log`, and runs `NOTIFY pgrst, 'reload schema'`. Zero table alterations, zero data backfill required. Must be applied to **Staging Supabase** first.
3. **Mobile App (Capacitor OTA):** 100% JS/CSS + Postgres RPC — no native plugin changes, fully OTA-pushable. Older app bundles continue working identically (Capture & Navigator are untouched by additive RPCs).
4. **Existing Users:** `Viewer` and `Contributor` see no new tabs (except `Contributor` sees helpful revision feedback badges on `revision_requested` meters in Capture). `Editor+` / `Admin` gain the new **Review Queue** tab and inline Review actions.

---

## Phase 3 — Risks, Mitigation & Verification

### 3a. Technical Risks
- **Risk:** Concurrent approval by two Checkers on the same reading.  
  **Impact:** Duplicate events or conflicting `approved_reading`.  
  **Mitigation:** RPC locks the row with `SELECT ... FOR UPDATE`; if `status <> 'pending_approval'`, raises a clear `ALREADY_PROCESSED` error showing who already acted on it, and the UI gracefully refreshes and advances to the next pending item.
- **Risk:** Approving a reading for a `(meter_id, reading_date)` that already has an approved reading (e.g., from a bulk import or earlier entry).  
  **Impact:** Raw Postgres unique index error (`23505`).  
  **Mitigation:** RPC checks for an existing approved row on `(meter_id, reading_date)` beforehand and returns a clear user-facing error instructing the Checker to reject as duplicate or have Master Admin re-open the existing approved entry.
- **Risk:** Large photo downloads stalling the Review Drawer on slow networks.  
  **Impact:** Sluggish review experience.  
  **Mitigation:** Photos are already compressed to ≤350 KB on upload (1C); cache signed URLs per session in the drawer and prefetch the next queue item's signed URL in the background.

### 3b. Product Risks
- **Risk:** Checkers accidentally approve a typo without noticing the photo value.  
  **Impact:** Inaccurate billing ledger.  
  **Mitigation:** Display the photo prominently beside the numeric input with Zoom/Rotate controls and highlight anomaly badges (`< Prev`, `== Prev`, `> 2x avg`, `Meter Reset`) directly above the Approve button.
- **Risk:** `unable_to_read` or `unlisted_meter_flag` entries have `submitted_reading = NULL`.  
  **Impact:** Approve button tries to compute `units_consumed` on `NULL` or crashes.  
  **Mitigation:** Handle special `entry_type` values explicitly — `unable_to_read` and `unlisted_meter_flag` cannot be approved as billed numeric consumption without an Admin/Checker value (or are acknowledged/resolved via Reject/Revision with notes).

### 3c. Logical Risks
- **Out-of-order approval chain:** Approving Dec 1 after Dec 5 is already approved must recalculate Dec 1's `previous_reading`/`units_consumed` from the latest approved row `< Dec 1`, AND update Dec 5's `previous_reading`/`units_consumed` (unless Dec 5 has `is_meter_reset = true`). Same recalculation applies when Master Admin re-opens an approved reading.
- **Master Admin re-open with `correction_reason`:** Re-opening an approved row must preserve the full event history in `billing_meter_reading_events` and reset `status = 'pending_approval'` while clearing `approved_by`/`approved_at`.
- **Self-approval edge case:** If a Master Admin is testing or covering an emergency solo shift, they must explicitly tick the **Master Admin Self-Approval Override** checkbox (logged as `extra_data.self_approval_override = true` in `billing_meter_reading_events`), preventing accidental self-approval.

### 3d. Testing Plan (Colocated Vitest + RTL & Manual Verification)
```
[ ] TEST 1 — Viewer & Contributor cannot access Review Queue or approve
    Persona: Viewer, Contributor on BILLING / canAccessMeterReadings
    Action: Open Billing → Meter Readings
    Expected: "Review" tab is NOT rendered. Direct RPC call returns 403 / permission denied.

[ ] TEST 2 — Editor self-approval is blocked
    Persona: Editor who submitted reading R1
    Action: Open R1 in MeterReviewDrawer
    Expected: Approve button is disabled with Maker-Checker notice; RPC also rejects self-approval.

[ ] TEST 3 — Editor approves another user's reading (clean & with inline correction)
    Persona: Editor reviewing Contributor's pending reading
    Action: (a) Approve as-is -> clicks "Approve & Next ->"; (b) Change reading or partner -> verify Correction Reason becomes required -> Approve
    Expected: Status becomes 'approved', submitted_* preserved, approved_* + correction_reason saved, event logged, drawer advances to next pending reading.

[ ] TEST 4 — Request Revision & Reject flows
    Persona: Editor reviewing pending reading
    Action: Click "Request Revision" (or "Reject") with mandatory reason
    Expected: Empty reason is blocked; with reason, status updates, event logged, and Contributor sees revision note on Capture tab.

[ ] TEST 5 — Out-of-order approval & Master Admin Re-open
    Persona: Master Admin / Editor
    Action: Approve Dec 5 first, then approve Dec 1; then Master Admin re-opens Dec 1
    Expected: Dec 5 stays latest reading; Dec 5's previous_reading & units_consumed update automatically when Dec 1 is approved and again when Dec 1 is re-opened.

[ ] TEST 6 — Concurrent approval & Error / Empty states
    Persona: Two Editors
    Action: Both open same pending reading; Editor #1 approves, Editor #2 clicks Approve
    Expected: Editor #2 sees clean "Already approved" message (no crash). Empty queue renders clear "All caught up!" empty state.

[ ] TEST 7 — Desktop (1440px) vs Mobile (375px) viewports
    Action: Open Review Queue and Review Drawer on Desktop and Mobile
    Expected: Desktop renders dense table + split-screen photo/form drawer; Mobile renders stacked cards + vertical review sheet with sticky action bar.
```

### 3e. Rollback & Reversibility
- **Reversible without data loss?** **Yes.**
- **Steps to rollback:**
  1. Revert the frontend commit (removes `Review Queue` tab and `MeterReviewDrawer`) and push an OTA update via Capacitor.
  2. Optionally drop the 3 new RPC functions (`review_billing_meter_reading`, `reopen_billing_meter_reading`, `admin_submit_billing_meter_reading`) via a follow-up migration. No table columns or existing rows are dropped or altered.

---

## Implementation Notes (2026-12-23)
- **Migration Created (Local — awaiting explicit Staging push approval):**
  - `supabase/migrations/20261223180000_billing_meter_approval_rpcs.sql` (`review_billing_meter_reading`, `reopen_billing_meter_reading`, `admin_submit_billing_meter_reading`).
- **Files Created:**
  - `src/services/billing/billingMeterApprovalService.js` + `billingMeterApprovalService.test.js`
  - `src/verticals/Billing/MeterReviewDrawer.jsx` + `MeterReviewDrawer.css` + `MeterReviewDrawer.test.jsx`
- **Files Modified:**
  - `src/verticals/Billing/MeterReadingsBoard.jsx` (passes `canReview` into `MeterReadingsNavigator` — no redundant Review tab; reuses Navigator's existing Pending Approvals filter & ledger)
  - `src/verticals/Billing/MeterReadingsNavigator.jsx` & `MeterHistoryModal.jsx` (inline Review / Master Admin Re-open entry points opening `MeterReviewDrawer` on Desktop & Mobile)
  - `src/verticals/Billing/MeterReadingCapture.jsx` & `.css` (Revision Needed badge, Checker note display, and clean resubmission)
  - `src/constants/rbacCatalog.js` (synced exact `Meter Readings` Admin/Editor/Master Admin capabilities with RPC rules)
- **Deviation from Initial Draft:** Removed the separate `Review` tab and `MeterApprovalQueue` component per user review — Navigator's existing Pending Approvals button & ledger already provide Hub/Partner/Status/Anomalies filtering, avoiding duplicate UI.
- **Google Sheets / Zoho:** 0 Google Sheets writes and 0 Zoho API calls.

---

## Update: 2026-12-24 — Accept Anomaly Workflow

### Scope & Rationale
Checkers reviewing valid readings that trigger expected anomaly flags (e.g., `zero_consumption` on an idle bay or `lower_than_previous` after a verified meter swap) need a way to formally accept those anomaly flags with a mandatory audit reason so they stop inflating anomaly counters or getting re-raised during approval/recalculation.

### Schema & RPC Changes (`supabase/migrations/20261223200000_billing_meter_accept_anomalies.sql`)
- **`public.billing_meter_readings` columns:**
  - `accepted_anomaly_flags jsonb NOT NULL DEFAULT '[]'::jsonb`
  - `anomalies_accepted_by uuid` with named FK `fk_billing_meter_readings_users_anomalies_accepted_by` (`REFERENCES auth.users(id) ON DELETE SET NULL`)
  - `anomalies_accepted_at timestamp with time zone`
  - `anomalies_accept_reason text`
- **New RPC `public.accept_billing_meter_anomalies(p_reading_id, p_reason, p_allow_self_override)`:**
  - Hardened `SECURITY DEFINER` (`SET search_path = public, pg_catalog`), `REVOKE ALL FROM PUBLIC, anon`, `GRANT EXECUTE TO authenticated`.
  - Requires `public.get_billing_meter_permission_level() IN ('editor', 'admin')` and a non-empty `p_reason`.
  - Locks the row (`FOR UPDATE`), permits only `pending_approval` or `approved` readings with at least one active anomaly flag, enforces Maker-Checker (`submitted_by <> auth.uid()` unless `master_admin` with `p_allow_self_override = true`), merges `anomaly_flags` into `accepted_anomaly_flags`, clears `anomaly_flags`, and appends an immutable `anomalies_accepted` row to `public.billing_meter_reading_events`.
- **Updated RPC `public.review_billing_meter_reading(...)`:**
  - Delta-flag recomputation on approval now filters out any flag already present in `accepted_anomaly_flags` so accepted anomalies are never re-raised.
- **RBAC Tooltip Sync:** Updated `MASTER_ROLE_ACCESS`, `RAW_CONTEXT['Billing']`, and `RAW_CONTEXT['Meter Readings']` in `src/constants/rbacCatalog.js`.
- **Reversibility:** Additive columns and RPC only; reversible without data loss by reverting the frontend/RPC and optionally dropping the 4 nullable/defaulted columns.

---

## Amendment: 2026-12-27 — Structural Anomaly Split, Inline Unlisted-Meter Linking & Capture Duplicate Guard
**Type:** Major
**Requested Change:** Structurally separate reviewable data anomalies from blocking exceptions (`unlisted_meter_flag`, `unable_to_read`), allow Checkers (`Editor` / `Admin` / `master_admin`) to link an unlinked `unlisted_meter_flag` reading directly to an active meter in the same hub during review and approve it atomically, and prevent duplicate unlisted submissions in Capture when the meter already exists in the hub.
**Reason:** Real-world production incident (`YPR` · Battery Smart · `#26179520`) revealed two structural flaws: (1) `unlisted_meter_flag` was treated as an acceptable anomaly, allowing reviewers to click **Accept anomaly** and hide the warning while **Approve** stayed silently disabled because `meter_id` was still `NULL`; and (2) operators could accidentally flag an already-registered active meter as unlisted with no duplicate check.
**Phases Affected:** Phase 1c, Phase 2a, Phase 2b, Phase 3d, Phase 3e.
**Approved:** Yes (explicit user approval on 2026-12-27 after visual UI walkthrough).

### Updated Plan
1. **Database (`supabase/migrations/20261227160000_billing_meter_unlisted_link_and_anomaly_split.sql`):**
   - `public.accept_billing_meter_anomalies(...)`: Restrict to data anomalies only; reject `unlisted_meter_flag` and `unable_to_read` with `BLOCKING_EXCEPTION_NOT_ACCEPTABLE` (`ERRCODE = '22023'`), and preserve any blocking flags in `anomaly_flags` if mixed with data anomalies.
   - `public.review_billing_meter_reading(..., p_meter_id uuid DEFAULT NULL)`: Backward-compatible optional 8th parameter (old 7-param overload dropped first so PostgREST named-parameter calls from older Capacitor OTA bundles keep working). When `v_row.meter_id IS NULL` and `p_meter_id` is supplied, validates that the target meter exists, is `active`, and belongs to `v_row.hub_id`, links `meter_id`, transitions `entry_type` to `'standard'` (when `submitted_reading IS NOT NULL`), clears resolved `unlisted_meter_flag` / `unable_to_read` from both `anomaly_flags` and `accepted_anomaly_flags`, computes prior/next approved deltas against the linked meter, and records `linked_meter_id` in `billing_meter_reading_events.extra_data`.
   - **Deployment Guardrail:** Local migration only — awaits explicit user permission before Staging → Production push.
2. **Service & Review Drawer (`billingMeterApprovalService.js`, `useMeterReviewActions.js`, `MeterReviewDrawer.jsx`):**
   - Export `BLOCKING_EXCEPTION_FLAGS`, `splitAnomalyFlags`, and `findHubMeterByNumber`.
   - Hide **Accept anomaly** for blocking exceptions; show a dedicated **Unlinked Meter** resolution block with 1-click auto-matched hub meter suggestion + `BaseDropdown` of active meters in that hub (plus a clear banner for `unable_to_read` entries).
   - Linking a meter immediately unlocks the verified reading input, fetches prior approved reading for the linked meter, and unlocks **Link & Approve**.
3. **Capture Duplicate Guard (`MeterReadingCapture.jsx`, `CaptureReviewForm.jsx`):**
   - In **Flag Unlisted Meter**, live-match the typed meter number against the hub's active meters. If already listed, show a clear inline match banner with a 1-tap **Switch to `<meter>`** button that preserves the captured photo/inputs and blocks submitting a duplicate orphan `unlisted_meter_flag`.
4. **RBAC Catalog Sync (`src/constants/rbacCatalog.js`):**
   - Document inline unlisted-meter linking and data-anomaly-only acceptance across `Billing` and `Meter Readings` (`editor`, `admin`) and `MASTER_ROLE_ACCESS`.
5. **Reversibility:** Yes, without data loss. Frontend changes revert cleanly via git/OTA; RPC changes are backward-compatible and revertible by restoring the 7-param RPCs.

