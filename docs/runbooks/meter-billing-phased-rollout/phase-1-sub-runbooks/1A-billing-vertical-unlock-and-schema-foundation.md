# Sub-Runbook 1A — Safe `BILLING` Vertical Unlock & Database/Storage Foundation

**Parent:** [Phase 1 Runbook](../phase-1-meter-capture-and-whatsapp-share.md) | [Master Roadmap](../README.md)  
**Status:** `Planned — Do NOT Implement Yet`  
**Build Order:** **1st** (Foundation — zero UI disruption, zero Zoho API calls)

---

## 1. Objective
Unlock the **`BILLING`** vertical strictly for the new **Meter Readings** feature while keeping **Zoho Books Draft Invoicing completely locked and plugged out**, and create the forward-compatible database tables and private photo storage bucket in Supabase (Staging first).

---

## 2. Keeping Zoho Books 100% Plugged Out While Unlocking `BILLING`

Today, the entire `BILLING` vertical is locked in `src/constants/verticals.js` (`LOCKED_VERTICAL_OVERRIDES`). When we execute Sub-Runbook 1A, we will **unlock the vertical shell** while **keeping Zoho locked at the feature + service + Edge Function layers**:

| Layer | Meter Readings (`canAccessMeterReadings`) | Zoho Invoicing (`canAccessZohoInvoicing`) |
|---|---|---|
| `LOCKED_VERTICAL_OVERRIDES` (`verticals.js`) | Remove `'BILLING'` so Billing sidebar is reachable for authorized users | N/A |
| `VERTICAL_FEATURES.BILLING` (`verticalFeatures.js`) | `locked: false` (Active) | **`locked: true`** (Hidden from nav, UserEditorModal, and routing) |
| `BillingSubSidebar.jsx` | Shows **Meter Readings** | Zoho Invoicing link stays hidden |
| `src/services/core/zohoBooksService.js` | N/A | **`ZOHO_INTEGRATION_ENABLED = false`** (Unchanged) |
| `supabase/functions/zoho-books-service/index.ts` | N/A | **`ZOHO_INTEGRATION_ENABLED = false`** (Unchanged — 0 Zoho API credits) |

> **Guarantee:** Even after `BILLING` is unlocked for Meter Readings, **0 Zoho Books API calls** can be made from frontend or backend.

---

## 3. Database Schema (Naming Convention: `billing_*`)

> Follows `.agent/skills/database-table-naming-convention/SKILL.md` (`[vertical]_[feature]_[details]`) because this module lives in the **`BILLING`** vertical.

### 3a. `billing_tentative_partners`
Admin-maintained list of partner names operators pick during capture; designed to link cleanly into the `PARTNERS` vertical when it unlocks in the future.
- `id` (`UUID`, PK, default `gen_random_uuid()`)
- `partner_code` (`TEXT`, NOT NULL, UNIQUE — short uppercase code e.g. `BLUSMART`, `ZYP`, `YULU`)
- `partner_name` (`TEXT`, NOT NULL — display name e.g. `BluSmart Mobility`)
- `whatsapp_tag` (`TEXT`, NOT NULL — clean alphanumeric hashtag without spaces/punctuation e.g. `#BluSmart` for WhatsApp Desktop search)
- `mapped_partner_id` (`UUID`, nullable — **reserved FK slot** for future mapping to the `PARTNERS` vertical without migrating historical readings)
- `extra_data` (`JSONB`, NOT NULL, default `'{}'::jsonb` — extensible metadata for future attributes like billing model, Zoho customer hints, etc.)
- `is_active` (`BOOLEAN`, NOT NULL, default `true`)
- `created_by` (`UUID`, FK → `auth.users.id`)
- `created_at`, `updated_at` (`TIMESTAMPTZ`)

### 3b. `billing_hub_meters`
Physical meter asset registry supporting **20–30+ meters per hub** in steady state, plus safe relocation across hubs/partners and permanent retirement when spoilt.
- `id` (`UUID`, PK, default `gen_random_uuid()`)
- `hub_id` (`TEXT` / `UUID`, nullable — references PowerProject hub; `NULL` only when `status = 'spare'` or unassigned)
- `meter_code` (`TEXT`, NOT NULL — short code e.g. `MTR01`, `CHG14`)
- `serial_number` (`TEXT`, nullable — physical meter serial number; globally unique when provided)
- `meter_label` (`TEXT`, NOT NULL — human label e.g. `Bay 14 Fast Charger Submeter`)
- `meter_group` (`TEXT`, nullable — optional grouping e.g. `Main LT`, `Zone A`, `Zone B`, `DG` for navigating 30 meters easily)
- `default_tentative_partner_id` (`UUID`, nullable, FK → `billing_tentative_partners.id` — pre-fills partner for operators when a meter is dedicated to one partner)
- `unit` (`TEXT`, NOT NULL, default `'kWh'`)
- `multiplier` (`NUMERIC(10,4)`, NOT NULL, default `1`)
- `display_order` (`INTEGER`, default `0` — matches physical walking order at the hub!)
- `status` (`TEXT`, NOT NULL, default `'active'` — `CHECK (status IN ('active', 'spare', 'spoilt_retired'))`; `spoilt_retired` is a **terminal state** — a spoilt meter can NEVER be reactivated or moved to another hub)
- `retired_at` (`TIMESTAMPTZ`, nullable)
- `retired_reason` (`TEXT`, nullable)
- `extra_data` (`JSONB`, NOT NULL, default `'{}'::jsonb` — extensible metadata for future attributes like tariff/billing model, charger ID, etc.)
- `created_by`, `created_at`, `updated_at`
- **Partial Unique Constraints:**
  - `uq_billing_hub_meters_active_code` on `(hub_id, meter_code) WHERE status = 'active' AND hub_id IS NOT NULL` — allows installing a brand-new replacement meter with the same bay code (e.g. `MTR04`) after the old one is marked `spoilt_retired`.
  - `uq_billing_hub_meters_serial` on `(serial_number) WHERE serial_number IS NOT NULL` — prevents accidental duplicate entry of the same physical meter.
- **Index:** `idx_billing_hub_meters_hub_status` on `(hub_id, status, display_order)`

### 3b-ii. `billing_meter_assignment_history`
Immutable audit log tracking every relocation of a physical meter between Hubs or Partners (`meter_id`, `from_hub_id`, `to_hub_id`, `from_tentative_partner_id`, `to_tentative_partner_id`, `handoff_reading`, `reason`, `extra_data JSONB NOT NULL DEFAULT '{}'::jsonb`, `moved_by`, `moved_at`). Preserves full physical kWh continuity while keeping old hub/partner histories untouched.

### 3c. `billing_meter_readings`
Core ledger of every captured meter photo & reading (forward-compatible for Maker-Checker in 1D, **media-only** Hot-Cold photo archival, Google Sheets in Phase 3, and Zoho Drafts in Phase 4). **All table rows stay live in Postgres permanently and are NEVER archived out of the table.**
- `id` (`UUID`, PK)
- `hub_id` (`TEXT` / `UUID`, NOT NULL)
- `meter_id` (`UUID`, FK → `billing_hub_meters.id`, nullable — **required** for all normal entries; nullable ONLY when `entry_type = 'unlisted_meter_flag'` via DB `CHECK` constraint so field operators can flag a newly installed meter on site for Admin triage)
- `tentative_partner_id` (`UUID`, FK → `billing_tentative_partners.id`, nullable — required for standard entries; nullable ONLY when `entry_type = 'unlisted_meter_flag'` if the partner is also new/unlisted)
- `reading_date` (`DATE`, NOT NULL — defaults to `Asia/Kolkata` IST date, never UTC)
- `entry_type` (`TEXT`, NOT NULL, default `'standard'` — `CHECK (entry_type IN ('standard', 'baseline', 'admin_backfill', 'unable_to_read', 'unlisted_meter_flag'))`)
- `submitted_reading` (`NUMERIC(14,3)`, nullable — required for all types except `unable_to_read` and `unlisted_meter_flag`, enforced by DB `CHECK` constraint)
- `previous_reading` (`NUMERIC(14,3)`, nullable — snapshot of latest approved reading strictly before `reading_date`)
- `units_consumed` (`NUMERIC(14,3)`, nullable — `(effective_reading - previous_reading) * multiplier`)
- `is_meter_reset` (`BOOLEAN`, NOT NULL, default `false`)
- `anomaly_flags` (`JSONB`, NOT NULL, default `'[]'`)
- `links` (`JSONB`, NOT NULL, default `'[]'::jsonb` — **matches `entity-archive` / `submissionService` contract**: array of `{ file_name, url, provider: 'supabase' | cold_provider, tier: 'hot' | 'cold', mime_type, role: 'primary' | 'secondary' }`. Supports 1 primary photo + optional 2nd reference photo natively; non-empty required for normal field submissions via DB `CHECK`, optional ONLY when `entry_type IN ('baseline', 'admin_backfill')`)
- `notes` (`TEXT`, nullable — operator remarks or mandatory Master Admin repair reason)
- `extra_data` (`JSONB`, NOT NULL, default `'{}'::jsonb` — extensible payload for future fields: meter reset opening/closing values, `capture_source`, unlisted meter/partner hints, billing model overrides, etc.)
- `status` (`TEXT`, NOT NULL, default `'pending_approval'` — `CHECK (status IN ('pending_approval', 'approved', 'rejected', 'revision_requested', 'superseded'))`)
- `superseded_by` (`UUID`, nullable, FK → `billing_meter_readings.id` — links a replaced pending submission to its newer replacement without losing audit history)
- `client_submission_id` (`UUID`, nullable, UNIQUE — idempotency key generated on the client to prevent duplicate rows on double-tap or flaky mobile network retries)
- `submitted_by` (`UUID`, FK → `auth.users.id`, NOT NULL)
- `submitted_at` (`TIMESTAMPTZ`, NOT NULL, default `now()`)
- `shared_to_whatsapp_at` (`TIMESTAMPTZ`, nullable)
- `whatsapp_caption_snapshot` (`TEXT`, nullable — exact text generated for audit/re-share)
- **Maker-Checker columns (activated in 1D):** `approved_reading`, `approved_tentative_partner_id`, `approved_by`, `approved_at`, `correction_reason`, `rejection_reason`
- **Phase 3 reserved columns (nullable):** `sheet_sync_status`, `sheet_spreadsheet_id`, `sheet_tab_name`, `sheet_row_number`, `sheet_synced_at`, `sheet_sync_error`
- **Constraints & Indexes:**
  - **Partial Unique Index (1 Approved Reading per Meter per Date):** `uq_billing_meter_readings_approved_meter_date` on `(meter_id, reading_date) WHERE status = 'approved'` — guarantees no two approved readings can ever exist for the same meter on the same date.
  - `idx_billing_meter_readings_hub_date` on `(hub_id, reading_date DESC)`
  - `idx_billing_meter_readings_meter_date` on `(meter_id, reading_date DESC)`
  - `idx_billing_meter_readings_status` on `(status, submitted_at DESC)`
  - `idx_billing_meter_readings_partner` on `(tentative_partner_id, reading_date DESC)`

### 3d. `billing_meter_reading_events`
Immutable append-only audit log for every submit, approve, edit, revision request, rejection, and Master Admin reopen/repair (used in 1D & 1E). Includes `extra_data` (`JSONB`, NOT NULL, default `'{}'::jsonb`) for extensible event payload/diff snapshots.

### 3e. Media-Only Hot-Cold Photo Storage (`billing-meter-photos` → Cold Storage)
- **Hot Bucket:** `billing-meter-photos` (`public = false`, private; served via 1-hour signed URLs while `tier = 'hot'`).
- **Path format (stored in `links[].url`):** `{hub_id}/{meter_id}/{YYYY-MM}/{reading_id}_{idx}.jpg`.
- **Limits:** Max file size `5 MB`; MIME types `image/jpeg`, `image/png`, `image/webp`.
- **Strict Media-Only Cold Archival Policy:**
  - **Table rows NEVER archive:** Every row in `billing_meter_readings`, `billing_hub_meters`, `billing_tentative_partners`, `billing_meter_assignment_history`, and `billing_meter_reading_events` stays live in Postgres permanently (no JSON-blob row archival, no `entities` table migration).
  - **Photos ONLY offload to cold storage:** Only the binary image files in `links[]` (where `provider = 'supabase'` and `tier = 'hot'`) on **terminal** readings (`approved`, `rejected`, `superseded`) older than `archive_after_days` (e.g., 90 days) are offloaded via the shared cold storage adapter (`_shared/storage/adapter.ts`), updating `billing_meter_readings.links` in place (`tier = 'cold'`, `url = coldPointer`) and purging the hot copy from Supabase Storage.
  - `pending_approval` and `revision_requested` photos are **never** purged before Checker verification.
  - Service Worker already enforces `NetworkOnly` on `/storage/v1/object` per `.agent/skills/hot-cold-archival/SKILL.md`.

---

## 4. RBAC & Security Plan

New feature flag under `VERTICAL_FEATURES.BILLING`:
- **`canAccessMeterReadings`** (standard CRUD derivatives via `useRBAC`: `canReadMeterReadings`, `canCreateMeterReadings`, `canUpdateMeterReadings`, `canDeleteMeterReadings`).
- **Role Mapping:**
  - **Viewer:** Read-only access to meter readings.
  - **Contributor (Maker / Operator):** Capture photos, submit readings, share to WhatsApp, view own/hub submissions, resubmit when `revision_requested`.
  - **Editor (Checker / Approver):** Everything Contributor has + approve/correct/reject **other users'** submissions + manage hub meters.
  - **Admin / Master Admin:** Full access across all hubs, manage Tentative Partners, override/re-open approved readings (logged), view all-hubs Master Navigator.
- **Mandatory Sync:** Update `src/constants/rbacCatalog.js`, `UserEditorModal.jsx`, and `BoardRBACModal.jsx` so Master Admins see exact capability tooltips.

---

## 5. Verification Checklist (When Executed)
- [ ] Staging migration applies cleanly with zero errors and passes RLS checks for Viewer, Contributor, Editor, and Master Admin.
- [ ] Confirm `canAccessZohoInvoicing` remains completely hidden and `zoho-books-service` still returns `503` (`ZOHO_INTEGRATION_ENABLED = false`).
- [ ] Confirm non-Billing users see zero UI changes.
