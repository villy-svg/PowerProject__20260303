# Employee Full Lifecycle (Pre-Joining, Date of Exit & Rejoiner Tracking) — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-02
**Last Updated:** 2026-12-02
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-02 | In Review | Initial PRD & TRD created for the full employee lifecycle follow-up noted in `attendance_joining_date_bound.md`: `Pre-Joining` state, mandatory `Date of Exit` on deactivation with attendance upper-bound enforcement, and `Rejoiner Detection & Rejoining Date` with multi-stint tracking. |
| 2026-12-02 | Approved | User approved plan with decisions: **Option B** (flat `exit_date`, `rejoin_date`, `rehire_count` columns on `employees`), **Explicit manual HR/Admin activation** for `Pre-Joining → Active`, **`allows_login = false`** for `Pre-Joining`, and **Allow backdated exit date with warning** (keep historical rows, block new marks after `exit_date`). |

---

## 0. Context & Objectives

### 0a. Core Objective
Today PowerProject enforces a lower attendance date bound (`hire_date`) and supports `Active` / `On Hold` / `Inactive` states, but has three lifecycle gaps: (1) deactivating an employee never captures a **Date of Exit**, leaving payroll/HR without an exit date and allowing post-exit attendance edits; (2) hiring someone with a future joining date immediately places them in `Active`, generating premature attendance/leave activity; and (3) returning ex-employees are often re-entered as duplicate rows because there is no **Rejoiner Detection** or **Rejoining Date** workflow. We need a unified, end-to-end employee lifecycle covering `Pre-Joining`, `Date of Exit`, and `Rejoiner Detection & Rejoining Date`.

### 0b. Success Metrics
- **Metric 1 (100% Exit Date Capture):** Every transition to `Inactive` (via direct Master Admin apply or Maker-Checker approval request) requires a valid `exit_date` (`>= effective join/rejoin date`), persisted to `employees`, `employee_history`, and stint history.
- **Metric 2 (Full-Stack Employment Window Enforcement):** Zero attendance records or edit requests can be created before an employee's joining date, after their exit date, or during an inactive gap between stints — enforced identically in Postgres triggers and the Attendance Board UI (Desktop & Mobile).
- **Metric 3 (Zero-Duplicate Rejoiner Flow):** Entering a phone number, email, or PAN matching an existing `Inactive` employee in `EmployeeForm` surfaces an inline **Rejoiner Detected** prompt within 500ms, letting authorized users initiate reactivation with a `rejoin_date` instead of creating a duplicate record.
- **Metric 4 (Zero-Code State Extensibility):** `Pre-Joining` is added purely through `public.employee_status_definitions`, requiring zero hardcoded status checks in existing attendance/leave/hierarchy RPCs.

### 0c. Out of Scope
- ❌ Automated offboarding checklists, asset recovery tracking, or F&F (Full & Final) payroll settlement calculations.
- ❌ Deleting or hard-merging historical duplicate employee records already in production (can be run as a separate data-hygiene script if requested).
- ❌ Changing locked verticals (`CLIENTS`, `PARTNERS`, `VENDORS`, `DATA_MANAGER`) or locked features (`Leave Manager` UI, `Daily Task Board`).
- ❌ Backfilling `exit_date` for the existing historical `Inactive` employees (existing `Inactive` rows remain `exit_date = NULL` and unconstrained until edited by HR/Admin).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

**Conflict Detection (`docs/features/README.md`):**
- Checked all 14 entries in `docs/features/README.md`. All 14 are `Implemented` — **zero `Draft`, `In Review`, or `Approved` conflicts**.
- Directly builds on two recently implemented features:
  - [Extensible Employee States & "On Hold" Lifecycle](./employee_extensible_states.md) (`20261201120000_extensible_employee_states.sql`)
  - [Attendance Joining Date Bound](./attendance_joining_date_bound.md) (`20261202180000_attendance_joining_date_guard.sql`)

| Type | Name | Path |
|---|---|---|
| Service | `employeeStatusService` | `src/services/employees/employeeStatusService.js` |
| Service | `employeeService` | `src/services/employees/employeeService.js` |
| Service | `employeeRequestService` | `src/services/employees/employeeRequestService.js` |
| Service | `attendanceService` | `src/services/employees/attendanceService.js` |
| Utility | `employeeUtils` | `src/utils/employeeUtils.js` |
| Utility | `attendanceDateUtils` | `src/verticals/Employees/attendance/utils/attendanceDateUtils.js` |
| Utility | `unmarkedAttendanceCopyUtils` | `src/verticals/Employees/attendance/utils/unmarkedAttendanceCopyUtils.js` |
| Hook | `useEmployees` | `src/hooks/useEmployees.js` |
| Component | `EmployeeManagement` | `src/verticals/Employees/EmployeeManagement.jsx` |
| Component | `EmployeeStatusChangeModal` | `src/verticals/Employees/EmployeeStatusChangeModal.jsx` |
| Component | `EmployeeForm` / `EmployeeFormSections` | `src/verticals/Employees/EmployeeForm.jsx`, `EmployeeFormSections.jsx` |
| Component | `EmployeeCard` / `EmployeeListRow` | `src/verticals/Employees/EmployeeCard.jsx`, `EmployeeListRow.jsx` |
| Component | `EmployeeCSVDownload` | `src/verticals/Employees/EmployeeCSVDownload.jsx` |
| Component | `SubmissionHistory` | `src/components/tasks/SubmissionHistory.jsx` |
| Component | `EmployeeAttendanceBoard` / `AttendanceGrid` / `AttendanceMobileList` / `SingleEmployeeBulkUpdateModal` / `AttendanceSuggestEditModal` | `src/verticals/Employees/EmployeeAttendanceBoard.jsx`, `src/verticals/Employees/attendance/*` |
| Constants | `rbacCatalog` | `src/constants/rbacCatalog.js` |
| SQL Triggers/RPCs | `create_employee_status_change_request`, `approve_employee_status_change`, `func_guard_attendance_joining_date`, `rpc_generate_unmarked_attendance_tasks`, `handle_employee_sync` | `supabase/migrations/20261201120000_*`, `20261202180000_*` |

### 1b. Product Dependencies (Current User Flow)
**Current flow:**
1. **Deactivation:** User opens **Employees → Employee Records Manager**, clicks **Change Status** on a card/row, selects `Inactive` in `EmployeeStatusChangeModal`, enters an optional reason, and clicks **Apply Inactive** (Master Admin) or **Submit for Approval** (Employees Editor/Admin). No `Date of Exit` is asked or recorded.
2. **New Hire:** User clicks **Add Employee** (`EmployeeForm`), sets a future `Date of Joining`, and saves. The employee is immediately created with `status = 'Active'`.
3. **Rejoiner:** User clicks **Add Employee** for a returning ex-employee. No match check runs; saving either fails on the `email UNIQUE` constraint or silently creates a duplicate employee row with a new `emp_code`.

**Pain points / gaps:**
- Deactivating an employee leaves no audit record of their Last Working Day (`exit_date`), and Attendance Board still allows editors to mark/suggest attendance on dates after deactivation.
- Future-dated hires pollute `Active` rosters, unmarked attendance lists, and monthly leave accrual before they start.
- Ex-employees returning to the company lose continuity with their original `emp_code`, documents, and history, or hit cryptic unique-email errors.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1:** `employees.status` references `employee_status_definitions(code)` via FK. All 14 live Postgres functions read capability flags (`allows_login`, `wipes_access_grants`, `tracks_attendance`, `accrues_leave`, `reassigns_reportees`, `can_be_manager`, `can_be_task_assignee`).
- **Rule 2:** Non-master users cannot directly `UPDATE employees.status` (`protect_employee_sensitive_updates()` trigger); they must go through `create_employee_status_change_request()` → `approve_employee_status_change()`. Master Admins can apply directly or request approval.
- **Rule 3:** `trg_daily_attendances_joining_date_guard` and `trg_attendance_edit_requests_joining_date_guard` block `shift_date < COALESCE(hire_date, doj)` on INSERT or status/date UPDATE.
- **Rule 4:** `employees.email` has a `UNIQUE` constraint; `phone` and `pan_number` do not.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `public.employee_status_definitions` | `code`, `label`, `description`, `allows_login`, `wipes_access_grants`, `tracks_attendance`, `accrues_leave`, `reassigns_reportees`, `can_be_manager`, `can_be_task_assignee`, `badge_variant`, `sort_order`, `is_default_visible`, `is_system` | Seed new `'Pre-Joining'` row |
| `public.employees` | Existing + NEW: `exit_date date`, `rejoin_date date`, `rehire_count integer NOT NULL DEFAULT 0` | `status → employee_status_definitions.code` |
| `public.employee_history` | Existing + NEW: `exit_date date`, `rejoin_date date` | Audit snapshot of every employee change |
| `public.employee_employment_stints` *(NEW — Option A)* | `id uuid PK`, `employee_id uuid FK`, `stint_number integer`, `join_date date`, `exit_date date`, `exit_reason text`, `created_by uuid`, `created_at timestamptz` | `employee_id → employees.id ON DELETE CASCADE`; unique `(employee_id, stint_number)` |
| `public.daily_attendances` / `public.attendance_edit_requests` | `employee_id`, `shift_date`, `attendance_status` / `suggested_status` | Validated by employment-window trigger |
| `public.tasks` | `description` (JSON payload) | `EMPLOYEE_STATUS_CHANGE` payload carries optional `exitDate` (when `targetStatus = 'Inactive'`) and `rejoinDate` (when reactivating from `'Inactive'`) |

**Client-side state (React):**
- `useEmployees.js` loads `employees` (including new `exit_date`, `rejoin_date`, `rehire_count`) and `statuses` (including `Pre-Joining`).
- `EmployeeAttendanceBoard.jsx` loads employee date bounds (`hire_date`, `doj`, `exit_date`, `rejoin_date`, and stints if Option A).

### 1e. Security & Access (RBAC)

| Operation | Master Admin | Master Editor | Employees Admin | Employees Editor | Employees Contributor | Employees Viewer |
|---|---|---|---|---|---|---|
| READ `exit_date`, `rejoin_date`, `employee_employment_stints` | ✅ | ✅ | ✅ | ✅ | ✅ (within vertical) | ✅ (within vertical) |
| Capture `exit_date` / `rejoin_date` via Status Change Request | ✅ (direct or Maker-Checker) | ✅ (Maker-Checker) | ✅ (Maker-Checker) | ✅ (Maker-Checker) | ❌ | ❌ |
| Approve Status Change with `exit_date` / `rejoin_date` | ✅ | ✅ (no self-approval) | ✅ (no self-approval) | ✅ (no self-approval) | ❌ | ❌ |
| Direct edit `exit_date` on `EmployeeForm` | ✅ | ❌ (read-only / via status flow) | ❌ (read-only / via status flow) | ❌ (read-only / via status flow) | ❌ | ❌ |
| Run Rejoiner Lookup (`rpc_find_matching_employees`) | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |

- **Sphere of Influence applies?** No for Employee Records Manager editors/admins (org-wide HR roster); Attendance Board keeps its existing Sphere of Influence scoping.
- **RLS policy function used:** `is_master_admin()`, `is_active_user()`, `get_user_permission_level('EMPLOYEES')`.
- **Vertical(s) affected:** `EMPLOYEES` (Records Manager, Attendance Board) and `CHARGING_HUBS` (Escalations approval tasks).
- **RBAC Tooltip Sync (`rbac-documentation-sync`):** `src/constants/rbacCatalog.js` MUST be updated in the same change to reflect `Pre-Joining`, mandatory `Date of Exit`, and Rejoiner reactivation permissions.

---

## 2. Proposed Options & Strategy

### 2a. Technical Options — Lifecycle Data Model (Stints vs Flat Columns)

**Option A — Hybrid: Flat Summary Columns on `employees` + `public.employee_employment_stints` History Table (Recommended)**
- **Approach:**
  1. Add `exit_date date`, `rejoin_date date`, `rehire_count integer NOT NULL DEFAULT 0` to `public.employees` (and `exit_date`, `rejoin_date` to `public.employee_history`) for fast O(1) reads on cards, lists, CSVs, and forms.
  2. Create `public.employee_employment_stints` (`employee_id, stint_number, join_date, exit_date, exit_reason`) and backfill Stint #1 for all existing employees from `COALESCE(hire_date, doj)`.
  3. On transition to `Inactive`: set `employees.exit_date = p_exit_date` and close the open stint (`exit_date = p_exit_date`).
  4. On transition from `Inactive` → `Active` or `Pre-Joining` (Rehire): set `employees.rejoin_date = p_rejoin_date`, `employees.exit_date = NULL` (active stint is open), increment `rehire_count`, and insert a new stint row (`stint_number = prev + 1, join_date = p_rejoin_date, exit_date = NULL`).
  5. Upgrade `func_guard_attendance_joining_date()` → `func_guard_attendance_employment_dates()` to validate `shift_date` against `employee_employment_stints` (falling back to `[COALESCE(hire_date, doj), exit_date]` if no stints exist).
- **Pros:** Preserves every prior tenure cleanly; never loses historical exit dates on a 2nd rehire; accurately blocks attendance during the gap between stints while keeping Stint 1 attendance valid.
- **Cons:** Adds 1 small child table and a 1-time backfill query in the migration.
- **Complexity:** Medium
- **Estimated effort:** ~1 day (migration + services + UI + Vitest suite).

**Option B — Flat Columns Only (`exit_date`, `rejoin_date` on `employees`)**
- **Approach:** Only add `exit_date` and `rejoin_date` columns on `employees`; rely on `employee_history` for prior exit dates.
- **Pros:** Smaller migration; no new table.
- **Cons:** When an employee rejoins, clearing `exit_date` erases the gap boundary (so attendance could be marked during the months they weren't employed), and a 2nd exit overwrites the 1st exit date.
- **Complexity:** Low–Medium
- **Estimated effort:** ~0.75 day.

**Recommended:** **Option A** — Gives instant summary fields on `employees` while preserving full multi-stint accuracy for rejoiners and attendance bounds.

---

### 2b. Product Options (UI/UX)

**Desktop View (`DesktopLayout` — ≥1024px):**
- **Status Change Modal (`EmployeeStatusChangeModal.jsx`):**
  - When destination status is **`Inactive`**: shows a required **`Date of Exit (Last Working Day)`** date picker (defaulting to today IST, `min = effectiveStartDate`). Submit buttons stay disabled until a valid exit date is chosen.
  - When current status is **`Inactive`** and destination is **`Active`** or **`Pre-Joining`**: shows a required **`Rejoining Date`** date picker (defaulting to today IST, `min = previous exit_date` if present), with an info banner noting *"Reactivating an Inactive employee will record a new employment stint."*
- **Add Employee Form (`EmployeeForm.jsx`):**
  - On Step 1 (Basic Details: Phone / Email) and Step 3 (Banking: PAN), runs a debounced lookup (`rpc_find_matching_employees`) when creating a new employee.
  - If an `Inactive` match is found, renders an amber **Rejoiner Detected** card showing the matched employee's name, `emp_code`, original DOJ, and exit date, with a **"Reactivate as Rejoiner"** button that closes the add form and opens `EmployeeStatusChangeModal` directly for that existing employee (pre-selecting `Active` or `Pre-Joining`).
  - If a future `Date of Joining` (`> today IST`) is entered for a new hire, shows an inline badge: *"Joining date is in the future — employee will be created as **Pre-Joining**."*
- **Employee Records Manager (`EmployeeManagement.jsx`, `EmployeeCard.jsx`, `EmployeeListRow.jsx`):**
  - `Pre-Joining` appears as a clearly badged section (blue/info tone) visible by default alongside `Active` and `On Hold`, with status filter support.
  - `Inactive` cards/rows display `Exit: DD MMM YYYY` when `exit_date` is set; rejoined employees display a subtle `Rejoined` / `Rejoin: DD MMM YYYY` indicator in details/form.
- **Approval Review (`SubmissionHistory.jsx`):**
  - Status-change approval cards display **Date of Exit** (for deactivation requests) or **Rejoining Date** (for reactivation requests) prominently before the Approve / Reject buttons.
- **Attendance Board (`AttendanceGrid.jsx`, `SingleEmployeeBulkUpdateModal.jsx`):**
  - Dates strictly after `exit_date` (or inside an inactive gap) render with the same locked visual treatment as pre-joining cells, with tooltip *"After exit date (DD MMM YYYY)"* and excluded from Unmarked Copy & Bulk Select All.

**Mobile View (`MobileLayout` — <1024px):**
- `EmployeeStatusChangeModal` renders touch-friendly (≥44px) native `<input type="date">` fields for `Date of Exit` / `Rejoining Date`.
- `AttendanceMobileList` locks post-exit dates and excludes them from the `Unmarked` badge count.
- Track Requests approval summaries include the exit/rejoining date in plain prose (never raw JSON).

**Entry points:**
- Existing **Employees → Employee Records Manager** (Add Employee, Edit Employee, Change Status), **Employees → Attendance Board**, and **Charging Hubs → Escalations / Home → Track Requests**. No new routes or sidebar items required.

---

### 2c. Logical Options (Key Business-Rule Decisions Needed Before Coding)

**Decision 1 — `Pre-Joining` → `Active` Activation on Joining Date:**
- **Sub-option 1A (Recommended — Explicit Confirmation / Manual Status Change):** `Pre-Joining` employees stay in `Pre-Joining` until HR/Admin explicitly moves them to `Active` on/after joining (via `Change Status` — Master Admin direct or Maker-Checker). Prevents "no-show" candidates from silently becoming `Active` and generating unmarked attendance escalations.
- **Sub-option 1B (Auto-Promote via Daily Cron):** Automatically flip `Pre-Joining → Active` when `CURRENT_DATE >= hire_date` inside the daily cron job. Faster for HR, but requires deactivating no-shows manually.

**Decision 2 — `Pre-Joining` Login Access:**
- **Sub-option 2A (Recommended — `allows_login = false`):** Pre-joining hires cannot log into PowerProject until they move to `Active` (login is disabled, attendance off, leave off, cannot be manager/assignee).
- **Sub-option 2B (`allows_login = true`):** Pre-joining hires can log in early (e.g., to view onboarding rules/profile) while attendance & leave remain paused.

**Decision 3 — Backdated `Date of Exit` When Attendance Already Exists After That Date:**
- **Sub-option 3A (Recommended — Allow with Warning, Block *New* Post-Exit Marks):** Allow setting a backdated `exit_date` even if legacy attendance rows exist after it (show a warning count in the modal if any exist, or leave historical rows untouched for payroll audit), while blocking any *new* attendance inserts/edits after `exit_date`.
- **Sub-option 3B (Hard Block):** Reject setting `exit_date` earlier than the employee's latest recorded `daily_attendances.shift_date`.

---

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Option A (Summary Columns + `employee_employment_stints`) | Option B (Flat Columns Only) |
|---|---|---|
| Historical accuracy for rejoiners | ✅ Every stint `[join, exit]` preserved | ❌ Prior exit date overwritten on 2nd exit |
| Attendance gap protection | ✅ Blocks marking during between-stint gaps | ❌ Cannot block between-stint gaps |
| Read performance | ✅ O(1) from `employees.exit_date` / `rejoin_date` | ✅ O(1) |
| Migration footprint | ⚠️ 1 new table + backfill + RPC updates | ✅ Columns only |
| Reversibility | ✅ Fully reversible without affecting existing data | ✅ Fully reversible |

---

### 2e. Rollout & Backward Compatibility

- **Feature flag required?** No — existing `Active`, `On Hold`, and `Inactive` rows are untouched (`exit_date = NULL` remains unconstrained for legacy inactive records).
- **Database migration required?** Yes:
  - Migration file: `supabase/migrations/20261202200000_employee_full_lifecycle.sql` (new timestamped migration, ends with `NOTIFY pgrst, 'reload schema';`, pushed to **Staging first** only after explicit user approval).
  - Reversible? **Yes** (dropping the new table/columns and restoring the prior RPC definitions).
  - Data backfill required? Lightweight automatic backfill inside the migration: inserts Stint #1 into `employee_employment_stints` for all existing employees using `COALESCE(hire_date, doj)`.
- **Mobile app (Capacitor) impact:**
  - Backward compatible with older cached APKs! `create_employee_status_change_request` adds optional default parameters `p_exit_date date DEFAULT NULL, p_rejoin_date date DEFAULT NULL` so older clients calling the 3-arg signature don't crash during OTA rollout (if an older client omits `p_exit_date` when targeting `Inactive`, the RPC defaults safely or enforces based on rollout; once OTA rolls out, all clients send `p_exit_date`).
- **Impact on existing users:**
  - Moving any employee to `Inactive` now prompts for **Date of Exit** (defaulting to today IST).
  - Creating an employee with a future DOJ defaults them to `Pre-Joining`.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Overload ambiguity in Postgres if `create_employee_status_change_request` changes signature | PostgREST RPC call fails with `Could not choose best candidate function` | Drop the old 3-arg signature cleanly inside the same migration and create the single 5-arg function with `DEFAULT NULL` on `p_exit_date` and `p_rejoin_date`. |
| Existing `approve_employee_status_change` tasks created before this migration lack `exitDate` in JSON payload | Legacy pending deactivation tasks fail on approval | Treat missing `exitDate` in legacy payloads as `COALESCE((v_payload->>'exitDate')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date)` so pending tasks approve cleanly. |
| Direct Master Admin `employeeService.updateStatus()` bypasses RPC and forgets to write stint / `exit_date` | Stint table drifts from `employees` | Route direct Master Admin status updates through a dedicated `SECURITY DEFINER` RPC `apply_employee_status_change_direct(p_employee_id, p_target_status, p_reason, p_exit_date, p_rejoin_date)` so both direct and Maker-Checker paths share identical atomic DB logic! |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| HR wants to correct a mistyped `exit_date` after deactivation | Stuck with wrong exit date | Allow Master Admin to edit `exit_date` directly in `EmployeeForm` (Company Details) with automatic sync to the latest stint row and `employee_history`. |
| False-positive rejoiner match on shared phone number | Blocks legitimate new hire | Rejoiner banner is an **advisory prompt** with a "Continue as New Employee" option (only DB `email UNIQUE` hard-blocks exact duplicate emails). |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| `exit_date < hire_date` (or `< rejoin_date`) | Invalid inverted employment window blocks all attendance | Validated in both UI (`min` attribute + submit guard) and SQL RPC (`RAISE EXCEPTION 'Date of exit cannot be earlier than joining/rejoining date'`). |
| Employee exits on `2026-12-02` and attendance is marked for `2026-12-02` | Last Working Day gets blocked | Strict inequality: `shift_date > exit_date` is blocked; `shift_date = exit_date` is **allowed**. |
| `Pre-Joining` employee has `hire_date` moved to today/past in `EmployeeForm` | Remains stuck in `Pre-Joining` | Show a helpful banner on `EmployeeCard` / `EmployeeForm` when `status === 'Pre-Joining' && hire_date <= todayIST` prompting HR to activate them. |
| Employee reactivated from `Inactive` → `On Hold` (not `Active`) | Ambiguous whether a new stint started | Require `rejoin_date` on **any** transition out of `Inactive` (`Inactive → Active`, `Inactive → Pre-Joining`, or `Inactive → On Hold`). |

### 3d. Testing Plan

```
[ ] TEST 1 — Mandatory Date of Exit on Deactivation (Master Admin & Editor)
    Persona: Master Admin & Employees Editor
    Action: Open Change Status modal for an Active employee → select Inactive
    Expected: Date of Exit input appears (required, defaults to today IST). Clearing it disables submit. Submitting persists exit_date on employees, employee_history, and employee_employment_stints (or stores exitDate in approval task payload for Editor).

[ ] TEST 2 — Attendance Upper-Bound Enforcement (UI & DB Trigger)
    Persona: Attendance Editor (Desktop 1440px & Mobile 375px)
    Action: View an Inactive employee with exit_date = '2026-12-01' on Attendance Board
    Expected: 2026-12-01 is clickable (Last Working Day allowed). 2026-12-02 is locked/disabled, excluded from Unmarked Copy and Bulk Select All. Direct DB insert for 2026-12-02 raises check_violation.

[ ] TEST 3 — Pre-Joining State on Future Hire Date
    Persona: Employees Admin
    Action: Add new employee with Date of Joining = tomorrow (IST)
    Expected: Employee is created with status = 'Pre-Joining' (info badge), visible in Pre-Joining section, excluded from Attendance Board & Unmarked Attendance tasks, login disabled.

[ ] TEST 4 — Rejoiner Detection & Rejoining Date Flow
    Persona: Employees Editor
    Action: Open Add Employee, enter phone or PAN of an existing Inactive employee
    Expected: Rejoiner Detected banner appears with existing emp_code & exit date. Clicking "Reactivate as Rejoiner" opens Status Change Modal prompting for Rejoining Date; upon approval/apply, rejoin_date is saved, exit_date cleared, rehire_count incremented, and Stint #2 created.

[ ] TEST 5 — RBAC & Viewer Guards
    Persona: Employees Viewer / Contributor
    Action: Open Employee Records Manager
    Expected: Change Status button and Add Employee button are not rendered; RPCs reject unauthorized callers.
```

### 3e. Rollback & Reversibility
- **Frontend:** Revert the git commit and push an OTA update via Capacitor.
- **Database:** Run a down-migration dropping `employee_employment_stints`, dropping `exit_date`/`rejoin_date`/`rehire_count`, deleting `'Pre-Joining'` from `employee_status_definitions` (after moving any `Pre-Joining` rows to `On Hold`), and restoring the prior RPC functions.
- **Reversible without data loss?** **Partial** (rolling back drops the newly captured `exit_date`/`rejoin_date`/stints; all pre-existing employee and attendance data remains 100% intact).

---

## Implementation Notes
- **Approved Decisions Implemented:**
  - **Option B (Flat columns):** Added `exit_date`, `rejoin_date`, `rehire_count` on `employees` and `exit_date`, `rejoin_date` on `employee_history` (no separate stints table; prior exit date is preserved in `employee_history` snapshots).
  - **Explicit `Pre-Joining → Active` activation:** No auto-promotion cron; HR/Admin moves `Pre-Joining` employees to `Active` explicitly via Change Status.
  - **`Pre-Joining` login disabled:** `allows_login = false` in `employee_status_definitions`.
  - **Backdated `exit_date` warning:** Allowed with live post-exit attendance count warning via `rpc_count_post_exit_attendance`; existing historical attendance rows remain untouched, while new marks/edit requests after `exit_date` are blocked at DB and UI levels.
- **Migration Created (Local — awaiting explicit push approval for Staging → Production):** `supabase/migrations/20261202200000_employee_full_lifecycle.sql` (ends with `NOTIFY pgrst, 'reload schema';`).
- **RBAC Tooltip Sync:** Updated `src/constants/rbacCatalog.js` (`MASTER_ROLE_ACCESS.admin` and `RAW_CONTEXT['Employees List'].editor`).
- **Verification:** `npx vitest run` (all 20 test files, 100% pass) and `npm run build` (zero errors).
