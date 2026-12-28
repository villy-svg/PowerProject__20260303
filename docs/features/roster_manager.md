# Roster Manager (Pre-Filled Hub Roster & 3-Day Employee View) — PRD, TRD & Phase Tracker

**Status:** `Implemented`
**Date Created:** 2026-12-28
**Last Updated:** 2026-12-28
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-28 | Draft | Initial PRD/TRD and Phase Tracker created — audited existing `employee_schedule_plans` tables & RPCs for reuse. |
| 2026-12-28 | In Review | Locked decisions D1–D5 with user: reuse `employee_schedule_plans`, auto-mark `WO` + `L`, keep 15-day max, Master Admin UI-only gate (existing backend `editor`/`admin` RLS stays untouched), 6-hour client cache for employee 3-day roster strip, verified no other old `roster` table exists. |
| 2026-12-28 | Approved | User approved implementation with one template enhancement: download `.xlsx` includes hub-wise sections for ALL hubs (with per-hub staffing summaries + overall totals). Phase 1 migration written (`20261228103000_roster_manager_schedule_enhancements.sql`). |
| 2026-12-28 | Implemented | Completed Phases 1–5 (migration, all-hubs ExcelJS builder/parser, RosterManagerModal, UpcomingRosterCard with 6-hour cache, non-binding schedule guard in `useAttendanceBoard.js`, RBAC catalog sync, Vitest tests, and build verification). |

---

## Phase Tracker (Living Plan Checklist)

> Update statuses here as we finalize decisions and move through implementation.

| Phase | Scope | Status | Notes / Decisions Needed |
|---|---|---|---|
| **Phase 0** | Plan & Finalize Decisions (this document) | `Done` | All decisions D1–D5 locked + all-hubs sectioned template confirmed |
| **Phase 1** | Backend Delta Migration (reuse existing tables & RPCs) | `Done` | Created `supabase/migrations/20261228103000_roster_manager_schedule_enhancements.sql` (local, awaiting user push approval) |
| **Phase 2** | Excel Template Generator & Parser (`exceljs`) | `Done` | Implemented `rosterWorkbookUtils.js` + unit tests (all-hubs sections, per-hub `COUNTIF` footers, grand totals, `D`/`N`/`WO`/`L` dropdowns, round-trip parser) |
| **Phase 3** | Master Admin "Roster Manager" Modal (Attendance Board) | `Done` | Implemented `rosterService.js`, `RosterManagerModal.jsx`/`.css`, and Master Admin-only button in `AttendanceBoardHeader.jsx` |
| **Phase 4** | Employee 3-Day Upcoming Roster Strip (`AttendanceSelfService`) | `Done` | Implemented `UpcomingRosterCard.jsx`/`.css` below Start Shift with 6-hour `localStorage` cache (keyed by user + IST date) |
| **Phase 5** | Verification, Tests & RBAC Tooltip Sync | `Done` | Updated `rbacCatalog.js`, ran Vitest suite & production `npm run build` |
| **Phase 6 (Future / Separate)** | Roster vs. Actual Trends & Analytics | `Deferred` | Adherence %, shift swaps, worked-on-WO, unplanned absences, hub coverage % |

---

## Locked Decisions

| # | Decision | Final Choice | Rationale | Status |
|---|---|---|---|---|
| D1 | **Reuse `employee_schedule_plans` + `employee_schedule_plan_entries`?** | **Yes — reuse existing tables** | Verified across all `supabase/migrations/*.sql`: no other `roster` table exists. Only `shift_type` column needs adding. | `Locked` |
| D2 | **Auto-mark `L` (Leave) pre-emptively in `daily_attendances`?** | **Auto-mark BOTH `WO` and `L`** | Both `WO` and `L` pre-populate today/future `daily_attendances` via `ON CONFLICT DO NOTHING` (never overriding real punch-ins). | `Locked` |
| D3 | **Maximum roster upload window?** | **Keep max 15 days** | Existing DB constraint `CHECK ((date_to - date_from) <= 14)` stays untouched. | `Locked` |
| D4 | **Employee 3-day roster display & caching?** | **Show by default + 6-hour client cache** | Visible by default below Start Shift on `AttendanceSelfService`; cached 6 hours in `localStorage` (keyed by user + IST date, matching `ACTIVE_HUBS_CACHE_KEY` pattern). | `Locked` |
| D5 | **Who can upload rosters?** | **Master Admin only — frontend gate only** | Existing backend RLS/RPCs already allow `editor`/`admin` on `employees` (Master Admin passes). No new backend role check needed so opening to Editors later is a 1-line UI change. | `Locked` |

---

## 0. Context & Objectives

### 0a. Core Objective
Hub managers currently plan weekly/monthly shifts (`Day`, `Night`, `Week-Off`, `Leave`) outside PowerProject, leaving employees unable to see their upcoming shifts in-app and forcing admins to manually mark recurring week-offs. We want a Master Admin **Roster Manager** (Excel template download + upload) that stores the planned roster, pre-emptively marks Week-Offs without overriding actual punch-ins, and displays each employee's next 3 days below the Start Shift button.

### 0b. Success Metrics
- **Zero friction for Hub Managers:** Template pre-fills `Emp Code`, `Employee Name`, `Primary Hub`, and date columns; managers only pick `D`, `N`, `WO`, or `L` via native Excel/Sheets dropdowns.
- **Non-binding by design:** Actual punch-ins (`rpc_employee_checkin`) and manual attendance edits always take precedence over the roster; planned `D`/`N` shifts are never pre-marked as `present`.
- **Plan vs. Actual preserved:** Every uploaded roster stays queryable alongside `daily_attendances` to power Phase 6 trend analysis without schema rework.
- **Zero check-in regression:** The 3-day roster strip on `AttendanceSelfService` is fail-safe and never blocks or slows down Start Shift.

### 0c. Out of Scope (v1)
- ❌ Roster vs. Actual trend dashboards / compliance reports (Phase 6 — separate feature).
- ❌ Maker-checker approval UI for hub managers to upload directly in-app (Master Admin uploads directly as `approved`).
- ❌ Multi-hub floater overrides per cell (v1 uses `D`, `N`, `WO`, `L` against the employee's primary hub).
- ❌ Push notifications for upcoming shifts.

---

## 1. Current State & Dependencies

### 1a. Existing Backend Assets (Already in Supabase — Reusable!)
From `supabase/migrations/20260626000000_attendance_enum_and_weekoff_planner.sql` and `20260806140000_merged_system_fixes.sql` (currently unused in `src/`):

| Existing DB Object | What It Already Does | Gap / Fix Needed for Roster Manager |
|---|---|---|
| `public.employee_schedule_plans` | Header table per upload (`submitted_by`, `reviewed_by`, `plan_status`, `date_from`, `date_to`, `review_note`, `updated_at`) | Relax `chk_schedule_plan_window` from `<= 14` to `<= 35` if monthly uploads are wanted (D3). |
| `public.employee_schedule_plan_entries` | Line items (`plan_id`, `employee_id`, `shift_date`, `attendance_status`, `hub_id`, `UNIQUE(plan_id, employee_id, shift_date)`) | **Add `shift_type public.shift_type_enum` (nullable)** so `D` (`present` + `day`) and `N` (`present` + `night`) are stored cleanly. |
| `public.vw_latest_approved_schedules` | Returns latest approved schedule per `(employee_id, shift_date)` | Expose `e.shift_type` in the view definition. |
| `public.rpc_upsert_schedule_attendances(p_entries)` | Safely inserts into `daily_attendances` with `ON CONFLICT DO NOTHING` | Verify/remove `hub_id` column reference if absent on `daily_attendances`; restrict to today/future dates; allow Master Admin. |
| `public.rpc_clear_ghost_attendances(p_entries)` | Deletes auto-created rows where `first_login_time IS NULL` | Guard to only delete future/today `week-off` (or `leave`) rows so manually marked `absent`/`no-show` rows are never wiped. |
| `public.rpc_approve_schedule_plan(...)` | Atomic approve + upsert + clear | Pre-existing bug: updates `SET status = 'approved'` instead of `plan_status = 'approved'`. Fix or replace with a single `rpc_publish_roster_plan(...)` for Master Admin direct upload. |
| *(New)* `public.rpc_get_my_upcoming_roster(p_days)` | Not yet present | Needed (`SECURITY DEFINER`) so *any* active employee can read their own next 3 days on `AttendanceSelfService` without needing `employees` board RLS access. |

### 1b. Existing Frontend Assets
| Type | Name | Path |
|---|---|---|
| Header | `AttendanceBoardHeader` | `src/verticals/Employees/attendance/components/AttendanceBoardHeader.jsx` |
| Self-Service (`@prod-critical`) | `AttendanceSelfService` | `src/verticals/Employees/attendance/AttendanceSelfService.jsx` |
| Self-Service Hook (`@prod-critical`) | `useAttendanceSelfService` | `src/hooks/useAttendanceSelfService.js` |
| Excel Utility (`exceljs` already installed) | `attendanceExportUtils` | `src/verticals/Employees/attendance/utils/attendanceExportUtils.js` |
| Status Metadata | `attendanceStatusMeta` | `src/verticals/Employees/attendance/utils/attendanceStatusMeta.js` |

### 1c. Conflict Check (`docs/features/README.md`)
- Checked `docs/features/README.md` on 2026-12-28: **No active `Draft`, `In Review`, or `Approved` conflicts.** All attendance-related features are `Implemented`.

---

## 2. Proposed Architecture & Data Flow

### 2a. Excel Template Format (`.xlsx`)
- **Sheet 1 (`Roster`)**:
  - Locked banner (Rows 1–2) + hidden ISO date row (Row 3: `YYYY-MM-DD`).
  - Frozen Columns A–C: `Emp Code` (match key), `Employee Name`, `Primary Hub`.
  - Date columns (`29 Dec (Tue)`, …) with Excel Data Validation dropdown (`D`, `N`, `WO`, `L`), conditional colour-coding, and live `COUNTIF` staffing summary rows at the bottom.
- **Sheet 2 (`Legend`)**: Read-only code reference (`D`, `N`, `WO`, `L`, blank).

### 2b. Mapping Excel Codes → Existing Tables

| Excel Code | `employee_schedule_plan_entries` (The Plan) | `daily_attendances` (The Actual — Today/Future Only) |
| :---: | :--- | :--- |
| `D` | `attendance_status = 'present'`, `shift_type = 'day'` | **No write** (clears prior auto-`WO` if changed) |
| `N` | `attendance_status = 'present'`, `shift_type = 'night'` | **No write** (clears prior auto-`WO` if changed) |
| `WO` | `attendance_status = 'week-off'`, `shift_type = NULL` | **Pre-mark `week-off`** via `ON CONFLICT DO NOTHING` |
| `L` | `attendance_status = 'leave'`, `shift_type = NULL` | **Pre-mark `leave`** via `ON CONFLICT DO NOTHING` |
| *(blank)* | Omitted (not inserted) | Untouched |

### 2c. Non-Binding Precedence Rule
1. **Past dates:** Uploader records the plan (optional) or skips past dates; **never** modifies past `daily_attendances`.
2. **Existing actual attendance:** `ON CONFLICT (employee_id, shift_date) DO NOTHING` guarantees manual edits and real punch-ins are never overwritten.
3. **Employee punches in on a planned `WO`:** `rpc_employee_checkin` already updates `daily_attendances` to `present` + actual `shift_type`, while `employee_schedule_plan_entries` preserves the original `WO` plan for Phase 6 analytics.

### 2d. Security & RBAC
| Operation | Master Admin | Editor | Contributor | Viewer / Employee |
|---|---|---|---|---|
| Download Roster Template | ✅ | ❌ *(v1)* | ❌ | ❌ |
| Upload / Publish Roster | ✅ | ❌ *(v1)* | ❌ | ❌ |
| View Own Next 3 Days (`AttendanceSelfService`) | ✅ | ✅ | ✅ | ✅ |

---

## 3. Implementation Plan (Once Approved)

1. **Phase 1 — Supabase Delta Migration**: `ALTER TABLE employee_schedule_plan_entries ADD COLUMN IF NOT EXISTS shift_type public.shift_type_enum;`, update `vw_latest_approved_schedules`, fix/harden `rpc_upsert_schedule_attendances` & `rpc_clear_ghost_attendances`, add `rpc_publish_roster_plan` (atomic Master Admin upload) and `rpc_get_my_upcoming_roster`, end with `NOTIFY pgrst, 'reload schema';`.
2. **Phase 2 — Template Builder & Parser**: `src/verticals/Employees/attendance/utils/rosterWorkbookUtils.js` + colocated unit tests.
3. **Phase 3 — Master Admin UI**: `RosterManagerModal.jsx` + `.css` + `rosterService.js` + button in `AttendanceBoardHeader.jsx` + tests.
4. **Phase 4 — Employee 3-Day Strip**: `UpcomingRosterCard.jsx` + `.css` mounted below Start Shift in `AttendanceSelfService.jsx` + fail-safe fetch in `useAttendanceSelfService.js` + tests.
5. **Phase 5 — Verification**: `npx vitest run`, post-edit audit, staging DB verification.

---

## Amendment: 2026-12-28 — 7-Day Phone Roster, Streamlined Roster Modal & Faded Future Planned Shifts
**Type:** Major
**Requested Change:**
1. Expand the employee phone upcoming roster card (`UpcomingRosterCard`) from next **3 days** to next **7 days** with a clear, compact mobile-friendly UI.
2. Remove the **Roster View** tab (`RosterMatrixView.jsx`) and its Mobile entry point; keep only **Download Template** and **Upload Roster** in `RosterManagerModal`.
3. Restore **faded planned Day (`☀`) / Night (`☾`) shift UI** on the Attendance Board (Desktop Grid + Mobile List) when a roster exists for future/today dates without an actual attendance record yet, while keeping **Week-Off (`WO`)** and **Leave (`L`)** in normal solid UI.

**Reason:** Managers already view the team roster directly on the Attendance Board, making the separate Roster View tab redundant; employees need a full 7-day forward view on their phones; and faded planned Day/Night cells give managers immediate visibility into scheduled shifts without confusing them with confirmed check-ins.

**Phases Affected:** Phase 0 (Scope & Metrics), Phase 1b/1c (Board Cell Precedence & Downstream Guards), Phase 2 (UI Options, RBAC Entry Points & Trade-offs), Phase 3 (Risks, Vitest Suite & Rollback).

**Conflict Detection:** Re-checked `docs/features/README.md` on 2026-12-28 — zero active `Draft`, `In Review`, or `Approved` conflicts.

**Updated Plan Summary:**
- **Zero DB migrations needed:** `rpc_get_my_upcoming_roster(p_days)` already accepts `1..15`, and `vw_latest_approved_schedules` already exposes `shift_type` (fetched by `useAttendanceBoard`).
- **Phone 7-Day Card:** Fetch `days: 7` with bumped `v2_` client cache key in `rosterService.js` so existing 3-day caches invalidate cleanly; layout options (1A: 7-col week strip vs 1B: 7-row slim list) presented for user selection.
- **Streamlined Roster Modal:** Delete `RosterMatrixView.jsx` + `.roster-matrix*` CSS; remove `TAB_VIEW` and mobile Roster icon in `AttendanceMobileBar.jsx`; desktop RBAC options (3A: Editor+ Download / Master Admin Upload vs 3B: Master Admin only) presented for user selection.
- **Faded Planned Shifts:** `resolveBoardCellData` returns `is_planned_shift: true` for approved `present` (`day`/`night`) schedules on `date >= todayIST` (Option 2A) or `date > todayIST` (Option 2B) when no live record exists; `WO`/`L` remain normal UI; past dates stay `NULL`. Downstream guards protect `AttendanceGrid` memo comparator, `AttendanceMobileList` counts, `attendanceExportUtils` Present sums, `attendanceHubUtils` non-native hub badges, `unmarkedAttendanceCopyUtils`, `attendanceBoardUtils`, and `AttendanceSuggestEditModal`.
- **RBAC Sync:** Update `src/constants/rbacCatalog.js` (`Attendance Board` & `Current Attendance`) in lockstep.

**Approved:** Approved & Implemented (2026-12-28) — Locked choices: **1A** (compact 7-col phone strip), **2A** (today + future faded planned Day/Night; normal solid WO/L; past stays `NULL`), and **Desktop Download Template for Contributors / Editors / Vertical Admins / Master roles** (team-scoped for Vertical Contributors) with **Upload Roster frontend-locked to Master Admin** while backend RPCs remain `'editor'`/`'admin'` ready.

---

## Amendment: 2026-12-28 — Cross-Hub Shifts (2 Thin Cols/Date) & 10-Hour Shift Timings
**Type:** Major
**Requested Change:**
1. Support per-day cross-hub shift assignments (e.g. an HDI employee covering a shift at KB) across all employees including JM2/JM3 using **2 thin columns per date (`Hub` | `Shift`)** in the `.xlsx` Roster Template, with `Hub` pre-populated as each employee's home hub.
2. Replace generic `D`/`N` dropdown choices with 10-hour shift timing slots: `D 8-18`, `D 9-19`, `D 10-20`, `D 11-21`, `D 12-22`, `N 19-5M`, `N 20-6M`, `N 21-7M`, `N 22-8M`, `N 23-9M` (plus `WO` and `L`), where all `D *` map to `shift_type = 'day'` and all `N *` map to `shift_type = 'night'`.
3. Add a live `COUNTIFS` **Effective Hub Coverage (Day / Night)** footer at the bottom of the Excel template.
4. Keep Desktop Attendance Board cells symbol-only (`☀` / `☾`, no timing clutter in cell) with the compact non-native hub badge (`KB`) and full timing + hub in hover tooltip.
5. Show shift timing + non-native hub badge on the employee 7-day phone card (`UpcomingRosterCard`), without auto-preselecting check-in hub on `Current Attendance`.

**Backend Migration:**
- `20261228103000_roster_manager_schedule_enhancements.sql` is already deployed on Staging & Production.
- Added iterative migration `supabase/migrations/20261228210000_roster_shift_meta_and_cross_hub.sql` (local, awaiting Staging → Production push approval): adds single extensible `shift_meta jsonb NOT NULL DEFAULT '{}'::jsonb` on `employee_schedule_plan_entries`, exposes `shift_meta` in `vw_latest_approved_schedules` & `rpc_publish_roster_plan`, and returns `shift_meta`, `hub_code`, and `home_hub_id` from `rpc_get_my_upcoming_roster`. `daily_attendances` stays untouched.

**Approved:** Approved by user (2026-12-28) — `D 8-18` format, Effective Hub Coverage footer enabled, symbol-only Board cells with cross-hub badge, no check-in auto-preselect.
