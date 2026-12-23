# Billing — Meter Readings & Meter Setup Split with Dedicated RBAC

**Status:** `Implemented` *(Shipped 2026-12-23)*  
**Owner Session:** Antigravity Session (`c52b7022-b8fd-4189-9fe5-59988bab9c0b`)  
**Last Updated:** 2026-12-23  

---

## Phase 0 — Context & Objectives

### 0a. Core Objective
De-clutter the Billing Meter Readings workspace for both desktop reviewers and mobile field teams by separating **Meter Readings** (Capture + Navigator) and **Meter Setup** (Hub Meters directory & lifecycle) into two independent boards, each governed by its own feature-level RBAC (`canAccessMeterReadings` and `canAccessMeterSetup`) enforced at both the React UI and Postgres RLS layers.

### 0b. Success Metrics
- **Zero cross-concern clutter:** `MeterReadingsBoard` no longer mounts the `Hub Meters Setup` tab or the irrelevant `"Search tasks in this board..."` task-board search bar. Viewers see zero mode tabs; Contributors land directly on mobile-first `Capture`.
- **Independent 2-board RBAC (UI + Postgres RLS):** A user can be granted `Meter Readings` (e.g., `Contributor` for field capture) with `Meter Setup = none`, or `Meter Setup` (e.g., `Editor` for registry management) with `Meter Readings = none`, and Postgres RLS enforces exact table-level read/write boundaries.
- **Zero tooltip drift:** `src/constants/rbacCatalog.js` accurately documents both `Meter Readings` and `Meter Setup` across `none / viewer / contributor / editor / admin` with zero generic fallbacks.

### 0c. Out of Scope
- **Separate RBAC for Capture:** Capture remains governed by `canAccessMeterReadings` (`Contributor+` can capture; `Viewer` is read-only Navigator).
- **Non-home hub Editor-only capture restriction:** Deferred to a future iteration.
- **Zoho Draft Invoicing:** Remains locked (`0 Zoho API calls`).

---

## Phase 1 — Current State & Dependencies

### 1a. Technical Dependencies
- **Conflict Check:** Scanned `docs/features/README.md` — **0 conflicts** (no `Draft`, `In Review`, or `Approved` features touch `billing_*` tables or `src/verticals/Billing/*`).
- **Routing & RBAC:** `src/constants/verticalFeatures.js`, `src/hooks/useRBAC.js`, `src/registry/verticalRegistry.js`, `src/app/shells/ContentRouter.jsx`, `src/constants/rbacCatalog.js`.
- **UI Components:** `src/verticals/Billing/BillingSubSidebar.jsx`, `src/verticals/Billing/BillingAccountsOverview.jsx`, `src/verticals/Billing/MeterReadingsBoard.jsx`, `src/verticals/Billing/MeterSetupBoard.jsx` (new), `src/verticals/Billing/HubMetersSetup.jsx`.
- **Database:** `supabase/migrations/20261205121000_billing_meter_readings_foundation.sql` (existing), `supabase/migrations/20261223143000_billing_meter_setup_rbac_split.sql` (new).

### 1b. Security & Access (RBAC Matrix)

| Feature Flag | Board | `viewer` | `contributor` | `editor` | `admin` |
|---|---|---|---|---|---|
| `canAccessMeterReadings` | **Meter Readings** (`meter_readings`) | Navigator read-only (no Capture tab) | Capture readings + photos + WhatsApp share + Navigator read-only | Everything Contributor + verify/approve/correct/reject others' readings | Full authority incl. backfill, bulk import, delete |
| `canAccessMeterSetup` | **Meter Setup** (`meter_setup`) | Read-only meter directory & assignment history | View + Add Meter + Bulk Import + Duplicate | Everything Contributor + Edit meter, inline partner assignment, reorder, move, spare, retire | Full CRUD incl. delete & partner management |

---

## Phase 2 — Strategy & Backward Compatibility

### 2a. Database RLS Design (`20261223143000_billing_meter_setup_rbac_split.sql`)
- Introduce `public.get_billing_feature_permission_level(p_feature_id text)` (`SECURITY DEFINER`, `SET search_path = public, pg_catalog`) intersecting `BILLING` vertical access with optional `feature_access` for `p_feature_id`.
- Keep `public.get_billing_meter_permission_level()` delegating to `get_billing_feature_permission_level('canAccessMeterReadings')`.
- Add `public.get_billing_meter_setup_permission_level()` delegating to `get_billing_feature_permission_level('canAccessMeterSetup')`.
- `billing_hub_meters`: `SELECT` for Readings ≥ viewer OR Setup ≥ viewer; `INSERT` for Setup ≥ contributor; `UPDATE` for Setup ≥ editor; `DELETE` for Setup = admin.
- `billing_meter_assignment_history`: `SELECT` for Readings ≥ viewer OR Setup ≥ viewer; `INSERT` for Setup ≥ editor.
- `billing_tentative_partners`: `SELECT` for Readings ≥ viewer OR Setup ≥ viewer; `INSERT/UPDATE/DELETE` for Readings = admin OR Setup = admin.
- `billing_meter_readings`, `billing_meter_reading_events`, `storage.objects` (`billing-meter-photos`): unchanged (`get_billing_meter_permission_level()`).
- **Backward Compatibility:** Users with `BILLING` vertical access and no explicit `feature_access` row for `canAccessMeterSetup` automatically inherit their `BILLING` vertical level (identical to prior behavior until explicitly restricted).

### 2b. Header & Mobile Clutter Cleanup
- Pass `hideSearchBar={true}` to `MasterPageHeader` on `MeterReadingsBoard`, `MeterSetupBoard`, and `BillingAccountsOverview` to eliminate the unused task-board search input.
- Remove `Hub Meters Setup` tab and setup action handlers from `MeterReadingsBoard`.

---

## Phase 3 — Verification & Rollback

### 3a. Verification Plan
- Colocated Vitest + RTL tests covering:
  - `MeterReadingsBoard`: Viewer (0 tabs, Navigator only), Contributor (Capture default + Navigator, no Setup tab), Editor/Admin (Navigator + Capture, no Setup tab), `hideSearchBar={true}`.
  - `MeterSetupBoard` & `HubMetersSetup`: `none` blocked, `viewer` read-only (no Add/Import/Duplicate/Edit), `contributor` can Add/Import/Duplicate (no Edit/Manage), `editor`/`admin` full management, `RBACManageButton` with `canAccessMeterSetup`, `hideSearchBar={true}`.
  - `BillingSubSidebar`, `verticalRegistry`, `useRBAC`, and `rbacCatalog` normalization (`Meter Setup`, `meter_setup`).
- `npm run build` zero-error check.

### 3b. Rollback
- Frontend: Revert commit and trigger OTA push (100% reversible, zero data loss).
- Database: Policy-only & helper-function-only migration — zero table/column changes, 100% reversible without data loss.
