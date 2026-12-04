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
- `is_active` (`BOOLEAN`, NOT NULL, default `true`)
- `created_by` (`UUID`, FK → `auth.users.id`)
- `created_at`, `updated_at` (`TIMESTAMPTZ`)

### 3b. `billing_hub_meters`
Registry supporting **20–30+ meters per hub** in steady state.
- `id` (`UUID`, PK, default `gen_random_uuid()`)
- `hub_id` (`TEXT` / `UUID`, NOT NULL — references PowerProject hub)
- `meter_code` (`TEXT`, NOT NULL — short code e.g. `MTR01`, `CHG14`)
- `meter_label` (`TEXT`, NOT NULL — human label e.g. `Bay 14 Fast Charger Submeter`)
- `meter_group` (`TEXT`, nullable — optional grouping e.g. `Main LT`, `Zone A`, `Zone B`, `DG` for navigating 30 meters easily)
- `default_tentative_partner_id` (`UUID`, nullable, FK → `billing_tentative_partners.id` — pre-fills partner for operators when a meter is dedicated to one partner)
- `unit` (`TEXT`, NOT NULL, default `'kWh'`)
- `multiplier` (`NUMERIC(10,4)`, NOT NULL, default `1`)
- `display_order` (`INTEGER`, default `0` — matches physical walking order at the hub!)
- `is_active` (`BOOLEAN`, NOT NULL, default `true`)
- `created_by`, `created_at`, `updated_at`
- **Unique Constraint:** `(hub_id, meter_code)`
- **Index:** `idx_billing_hub_meters_hub_active` on `(hub_id, is_active, display_order)`

### 3c. `billing_meter_readings`
Core ledger of every captured meter photo & reading (forward-compatible for Maker-Checker in 1D, Google Sheets in Phase 3, and Zoho Drafts in Phase 4).
- `id` (`UUID`, PK)
- `hub_id` (`TEXT` / `UUID`, NOT NULL)
- `meter_id` (`UUID`, FK → `billing_hub_meters.id`, NOT NULL)
- `tentative_partner_id` (`UUID`, FK → `billing_tentative_partners.id`, NOT NULL)
- `reading_date` (`DATE`, NOT NULL)
- `submitted_reading` (`NUMERIC(14,3)`, NOT NULL)
- `previous_reading` (`NUMERIC(14,3)`, nullable — snapshot of last approved reading)
- `units_consumed` (`NUMERIC(14,3)`, nullable — `(effective_reading - previous_reading) * multiplier`)
- `is_meter_reset` (`BOOLEAN`, NOT NULL, default `false`)
- `anomaly_flags` (`JSONB`, NOT NULL, default `'[]'`)
- `photo_storage_path` (`TEXT`, NOT NULL)
- `notes` (`TEXT`, nullable)
- `status` (`TEXT`, NOT NULL, default `'pending_approval'` — `CHECK (status IN ('pending_approval', 'approved', 'rejected', 'revision_requested'))`)
- `submitted_by` (`UUID`, FK → `auth.users.id`, NOT NULL)
- `submitted_at` (`TIMESTAMPTZ`, NOT NULL, default `now()`)
- `shared_to_whatsapp_at` (`TIMESTAMPTZ`, nullable)
- `whatsapp_caption_snapshot` (`TEXT`, nullable — exact text generated for audit/re-share)
- **Maker-Checker columns (activated in 1D):** `approved_reading`, `approved_tentative_partner_id`, `approved_by`, `approved_at`, `correction_reason`, `rejection_reason`
- **Phase 3 reserved columns (nullable):** `sheet_sync_status`, `sheet_spreadsheet_id`, `sheet_tab_name`, `sheet_row_number`, `sheet_synced_at`, `sheet_sync_error`
- **Indexes:**
  - `idx_billing_meter_readings_hub_date` on `(hub_id, reading_date DESC)`
  - `idx_billing_meter_readings_meter_date` on `(meter_id, reading_date DESC)`
  - `idx_billing_meter_readings_status` on `(status, submitted_at DESC)`
  - `idx_billing_meter_readings_partner` on `(tentative_partner_id, reading_date DESC)`

### 3d. `billing_meter_reading_events`
Immutable append-only audit log for every submit, approve, edit, revision request, rejection, and Master Admin reopen (used in 1D & 1E).

### 3e. Private Storage Bucket: `billing-meter-photos`
- `public = false` (private; served via 1-hour signed URLs).
- Path format: `{hub_id}/{meter_id}/{YYYY-MM}/{reading_id}.jpg`.
- Max file size: `5 MB`; MIME types: `image/jpeg`, `image/png`, `image/webp`.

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
