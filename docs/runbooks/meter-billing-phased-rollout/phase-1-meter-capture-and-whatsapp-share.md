# Phase 1 Runbook — Meter Photo Capture & WhatsApp Share

**Parent Roadmap:** [README.md](./README.md)  
**Status:** `Planned (Active Next — Do NOT Implement Yet)`  
**Scope:** Capture meter photos, readings, and Tentative Partner names inside **Billing → Meter Readings** (20–30 meters/hub), 1-tap laptop-searchable WhatsApp Share, Maker-Checker controls, and Master Admin all-hubs navigation.  
**Explicitly Out of Scope in Phase 1:** Google Sheets writing (Phase 3), Zoho Books API calls (Phase 4 — stays plugged out), OCR/AI auto-reading (future enhancement).

> **Detailed Implementation Sub-Runbooks (Updated Decisions):** This phase has been expanded into 5 implementation sub-runbooks reflecting the locked-in decisions (**`BILLING` vertical** with `billing_*` tables, **20–30 meters/hub**, **Tentative Partner picker**, **laptop-searchable WhatsApp tags**, **Maker-Checker**, and **Master Admin Navigator**):
> - [1A — Safe `BILLING` Vertical Unlock & Schema Foundation](./phase-1-sub-runbooks/1A-billing-vertical-unlock-and-schema-foundation.md)
> - [1B — Admin Master Data: Hub Meters (20–30/Hub) & Tentative Partners](./phase-1-sub-runbooks/1B-master-data-meters-and-tentative-partners.md)
> - [1C — Field Operator Capture & Search-Proof WhatsApp Share](./phase-1-sub-runbooks/1C-operator-capture-and-whatsapp-share.md)
> - [1D — Maker-Checker Approval & Controls](./phase-1-sub-runbooks/1D-maker-checker-approval-and-controls.md)
> - [1E — Master Admin All-Hubs Navigator & Value Explorer](./phase-1-sub-runbooks/1E-master-admin-navigator-and-analytics-view.md)
>
> *(Where any earlier draft option below differs — such as `CHARGING_HUBS` vs `BILLING` or `hub_*` vs `billing_*` table names — the 1A–1E sub-runbooks are authoritative.)*

---

## 1. Objective & Success Criteria

### Objective
Replace ad-hoc camera photos dropped into WhatsApp chats with a structured **in-app Meter Reading Capture** flow in PowerProject. Every photo is stored securely against the right Hub, Meter, Date, and Submitter — while still letting the field user share the photo + clean summary text to their WhatsApp group in 1 tap so existing team visibility is never disrupted.

### Success Metrics (Gate to Phase 2)
- **Adoption:** Pilot hub field staff submit 100% of meter readings via PowerProject for 1 full billing cycle.
- **Data Integrity:** 0 unattributed photos; every reading has a legible compressed photo, numeric value, timestamp, and submitter ID.
- **WhatsApp Continuity:** Field staff can share the captured photo + formatted caption to WhatsApp in ≤ 2 taps with zero friction.
- **Zero BAU Risk:** Existing Hubs, Attendance, Tasks, and Billing (still plugged out) remain completely unaffected.

---

## 2. Pre-Implementation Decisions (Lock Before Coding)

| # | Decision | Options | Recommendation |
|---|---|---|---|
| 1 | **Vertical Placement** | A) Sub-board under `CHARGING_HUBS` (e.g., *Meter Readings*) <br> B) Under `BILLING` vertical | **Option A (`CHARGING_HUBS`)** — field staff already have `CHARGING_HUBS` access and should not need `BILLING` access just to click meter photos. |
| 2 | **Meter Master List** | A) Free-text meter name <br> B) Managed `hub_meters_master` registry per Hub | **Option B (`hub_meters_master`)** — prevents typos like `"Meter 1"` vs `"M-1"` and makes previous-reading lookup deterministic. |
| 3 | **WhatsApp Share Mechanism** | A) Web Share API (`navigator.share` with `File`) <br> B) Native Capacitor `@capacitor/share` + `@capacitor/filesystem` | **Start with A + B fallback plan:** Test Web Share API in Android WebView first (OTA-deployable, no APK rebuild). If Android WebView blocks file sharing via `navigator.share`, add `@capacitor/share` + `@capacitor/filesystem` (requires 1 native APK release). |
| 4 | **Camera Capture Method** | A) `<input type="file" accept="image/*" capture="environment">` <br> B) `@capacitor/camera` | **Option A first** (works via OTA on both Web & Android WebView; zero native plugin rebuild). Upgrade to `@capacitor/camera` only if gallery-pick blocking or EXIF orientation issues appear on target Android devices. |
| 5 | **Photo Storage Retention** | Supabase private bucket (`hub-meter-photos`) | Private bucket with signed URLs (1-hour expiry). Compress photos client-side via existing `browser-image-compression` (target ≤ 400 KB, max width 1600px) so meter digits remain crisp while keeping storage cheap and uploads fast on 4G. |

---

## 3. Data Model & Storage Plan (Staging First)

> Follows `.agent/skills/database-table-naming-convention/SKILL.md` (`[vertical]_[feature]_[details]`).

### 3a. Table 1: `hub_meters_master`
Stores the physical meters installed at each hub.
- `id` (`UUID`, PK)
- `hub_id` (`UUID` or `TEXT`, FK → hubs table, NOT NULL)
- `meter_code` (`TEXT`, NOT NULL — e.g., `MTR-BLR01-MAIN`)
- `meter_label` (`TEXT`, NOT NULL — e.g., `Main BESCOM LT Meter`)
- `meter_type` (`TEXT` — e.g., `electricity_kwh`, `dg_hours`, `sub_meter`)
- `unit` (`TEXT`, default `'kWh'`)
- `multiplier` (`NUMERIC(10,4)`, default `1` — for CT/PT ratio meters if applicable)
- `is_active` (`BOOLEAN`, default `true`)
- `created_by`, `created_at`, `updated_at`
- **Unique Constraint:** `(hub_id, meter_code)`

### 3b. Table 2: `hub_meter_readings`
Stores each submitted meter capture (designed forward-compatible for Phases 2, 3, and 4 so we avoid disruptive migrations later).
- `id` (`UUID`, PK)
- `hub_id` (FK → hubs, NOT NULL)
- `meter_id` (`UUID`, FK → `hub_meters_master.id`, NOT NULL)
- `reading_date` (`DATE`, NOT NULL)
- `submitted_reading` (`NUMERIC(14,3)`, NOT NULL)
- `previous_reading` (`NUMERIC(14,3)`, nullable — snapshot of last approved reading at submission time)
- `units_consumed` (`NUMERIC(14,3)`, nullable — computed `(submitted_reading - previous_reading) * multiplier`)
- `is_meter_reset` (`BOOLEAN`, default `false` — explicit flag if meter rolled over or was replaced)
- `anomaly_flags` (`JSONB`, default `'[]'` — e.g., `["LOWER_THAN_PREVIOUS"]`, `["HIGH_SPIKE"]`)
- `photo_storage_path` (`TEXT`, NOT NULL — path in `hub-meter-photos` bucket)
- `notes` (`TEXT`, nullable)
- `status` (`TEXT`, NOT NULL, default `'pending_approval'` — `CHECK (status IN ('pending_approval', 'approved', 'rejected', 'revision_requested'))`)
- `submitted_by` (`UUID`, FK → `auth.users.id`, NOT NULL)
- `submitted_at` (`TIMESTAMPTZ`, default `now()`)
- `shared_to_whatsapp_at` (`TIMESTAMPTZ`, nullable — timestamp when user tapped Share to WhatsApp)
- `capture_lat` / `capture_lng` (`NUMERIC`, nullable — optional GPS tag if already permitted)
- *(Reserved nullable columns for Phase 2 — populated only in Phase 2)*: `approved_reading`, `approved_by`, `approved_at`, `rejection_reason`, `correction_reason`
- *(Reserved nullable columns for Phase 3 — populated only in Phase 3)*: `sheet_sync_status`, `sheet_spreadsheet_id`, `sheet_tab_name`, `sheet_row_number`, `sheet_synced_at`, `sheet_sync_error`

### 3c. Supabase Storage Bucket: `hub-meter-photos`
- **Visibility:** Private (`public = false`)
- **Path Convention:** `{hub_id}/{meter_id}/{YYYY-MM}/{reading_id}.jpg`
- **Upload Guard:** Max 5 MB server-side limit; MIME types restricted to `image/jpeg`, `image/png`, `image/webp`.
- **Access:** Authenticated users with `canAccessMeterReadings` can upload to their permitted hubs and request short-lived signed URLs to view.

---

## 4. User Flow & Adaptive UI Specification

### 4a. Mobile Flow (`MobileLayout` — Primary Experience for Field Staff)
1. **Entry Point:** Hubs → **Meter Readings** → Prominent **"+ Capture Meter Reading"** primary CTA.
2. **Step 1 — Select Hub & Meter:**
   - Pre-selects user's assigned hub if they belong to only one hub.
   - Selecting a meter immediately displays a compact **Last Reading Banner**: *"Last approved: 14,250.5 kWh on 01 Nov"*.
3. **Step 2 — Click Meter Photo:**
   - Large tap target: **"Take Meter Photo"**.
   - Opens rear camera (`capture="environment"`), compresses image client-side with `browser-image-compression`, shows crisp thumbnail preview with **"Retake"** option.
4. **Step 3 — Enter Reading & Instant Validation:**
   - Numeric keypad input (`inputMode="decimal"`) for **Current Reading**.
   - Live readout below input: **Calculated Units = `Current − Previous`** (e.g., `+420.5 kWh`).
   - **Soft Anomaly Warnings (non-blocking if explained, blocking if invalid):**
     - `Current < Previous` (without *"Meter Replaced / Rolled Over"* toggle) → warning banner requiring confirmation + mandatory note.
     - `Current == Previous` → gentle warning (*"Zero consumption — please confirm"*).
     - `Units > 2x` historical average → amber warning (*"Unusually high reading — double-check digits"*).
5. **Step 4 — Save & Share to WhatsApp:**
   - User taps **"Save Reading"**.
   - App uploads photo to `hub-meter-photos`, inserts `hub_meter_readings` row (`status = 'pending_approval'`), and shows a **Confirmation Sheet** with:
     - **Primary Button:** **"Share to WhatsApp"** (hands the compressed photo file + pre-formatted caption directly to the OS Share Sheet / WhatsApp).
     - **Secondary Fallback:** **"Copy Summary Text"** (in case WhatsApp sharing is dismissed or user is on Desktop).
     - **Status Badge:** `Saved • Pending Approval`.

### 4b. WhatsApp Caption Format (Standardized)
```
📊 Meter Reading Submitted
Hub: <Hub Name>
Meter: <Meter Label> (<Meter Code>)
Date: <DD MMM YYYY>
Reading: <14,671.0 kWh>
Prev: <14,250.5 kWh> | Units: <420.5 kWh>
By: <Employee Name>
Status: Pending Approval in PowerProject
```

### 4c. Desktop Flow (`DesktopLayout` — Operations View)
- Uses `<MasterPageHeader>` with title **"Meter Readings"**, Hub/Date filters, and **"+ Capture Meter Reading"** button snapped right.
- Clean table showing recent submissions: Date, Hub, Meter, Submitted Reading, Units, Photo thumbnail (click to zoom), WhatsApp Shared (`✓` / `—`), Status badge (`Pending Approval`), Submitted By.
- Includes a **"Manage Meters"** drawer/modal for Admins to add/deactivate meters in `hub_meters_master`.

---

## 5. Security, RBAC & Edge Cases

### RBAC (`canAccessMeterReadings`)
| Role Level (Effective) | View Readings | Capture & Submit Reading | Manage Meter Master List | Delete Reading |
|---|---|---|---|---|
| **Admin** | ✅ | ✅ | ✅ | ✅ (Pending only) |
| **Editor** | ✅ | ✅ | ✅ | ❌ |
| **Contributor** | ✅ | ✅ | ❌ | ❌ |
| **Viewer** | ✅ | ❌ | ❌ | ❌ |

### Key Edge Cases to Handle
1. **Slow 3G/4G Upload:** Compress photo *before* upload (target 250–400 KB); show explicit upload progress and disable double-tap submission via client-side idempotency (`reading_id` generated upfront).
2. **Photo Uploaded, DB Insert Fails:** Retry DB insert once; if still failing, clean up orphan storage object (or flag for cleanup) and preserve form state so the user doesn't have to retake the photo.
3. **Duplicate Submission Same Day/Meter:** Warn if a `pending_approval` or `approved` reading already exists for the same `(meter_id, reading_date)` and ask whether to cancel or submit as an additional reading with a note.
4. **User Closes App Before Tapping "Share to WhatsApp":** The reading is already safely saved; the reading card in the list shows a **"Share to WhatsApp"** action button so they can share it anytime later.
5. **WhatsApp Not Installed / Desktop Browser:** Gracefully fall back to **"Copy Caption"** + **"Download Photo"** with a clear toast message.

---

## 6. Verification & Rollout Checklist (When Executed)

- [ ] **Staging Migration:** Apply `hub_meters_master`, `hub_meter_readings`, RLS policies, and `hub-meter-photos` bucket on Staging Supabase first.
- [ ] **Unit & Component Tests:** Colocated Vitest tests covering units calculation, anomaly flags (lower reading, zero consumption, meter reset), duplicate warning, and RBAC Viewer vs Contributor guards.
- [ ] **Real Android Device Test:** Test on physical Android phone (Capacitor APK or mobile Chrome):
  - Rear camera opens cleanly and photo digits are sharp after compression.
  - **"Share to WhatsApp"** delivers **both the photo and the formatted caption** to a test WhatsApp group.
- [ ] **Viewport Checks:** Zero horizontal scroll on `375px` mobile; dense clean table on `1440px` desktop.
- [ ] **Pilot Rollout:** Enable for 1–2 pilot hubs first; confirm 100% of meter photos are captured cleanly before starting Phase 2.

---

## 7. Rollback Plan

- **Zero impact on existing workflows:** Field team can immediately revert to direct WhatsApp photos if needed.
- **Software Rollback:** Hide `canAccessMeterReadings` feature flag / revert commit + push Capacitor OTA. Database tables are purely additive and can remain untouched with zero data loss.
