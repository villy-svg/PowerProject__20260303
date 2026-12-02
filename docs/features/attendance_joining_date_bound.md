# Attendance Joining Date Bound — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-02
**Last Updated:** 2026-12-02
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-02 | Draft | Initial PRD/TRD created covering UI, service, and database enforcement of the pre-joining-date attendance bound |
| 2026-12-02 | Implemented | Option A approved and implemented across frontend utils, Attendance Board (Desktop + Mobile), Modals, Copy Unmarked, and local Postgres trigger migration |

---

## 0. Context & Objectives

### 0a. Core Objective
Managers, HR editors, and pre-onboarded employees can currently mark or request attendance (Present, Leave, Week-Off, Absent, etc.) for dates **before** an employee's official Joining Date (`employees.hire_date`, fallback `employees.doj`). This pollutes attendance boards, distorts "Unmarked Attendance" counts/exports, and allows erroneous leave deductions or payroll records for dates before the employee joined PowerPod.

We need a strict **Joining Date lower bound** on attendance so that no user (regardless of role) can mark, suggest, bulk-update, or self-check-in attendance for any `shift_date` earlier than the employee's Joining Date.

### 0b. Success Metrics
- **Metric 1 (Zero Pre-Joining Writes):** 100% of attendance marking paths — Desktop Grid, Mobile List, Suggest Edit Modal, Multi-Day Bulk Update Modal, Self-Service Check-In, and direct Supabase writes/RPCs — reject any `shift_date < joining_date` with a clear, actionable message.
- **Metric 2 (Accurate Unmarked Counts):** Pre-joining dates are visibly distinguished as non-applicable (`PRE-JOIN` / locked) and excluded from "Unmarked" counts on Mobile Attendance and Desktop "Copy Unmarked Attendances".
- **Metric 3 (Zero Legacy Breakage):** Employees whose `hire_date` and `doj` are both `NULL` remain unconstrained (no false lockouts), and existing historical records are never deleted or corrupted.

### 0c. Out of Scope
- ❌ Retroactive deletion or cleanup of any pre-joining rows that may already exist in `daily_attendances` or `attendance_edit_requests`.
- ❌ Adding an upper bound (e.g., Termination / Last Working Date bound) — separate lifecycle concern.
- ❌ Making `hire_date` mandatory on `EmployeeForm` / CSV import (existing employee creation rules remain unchanged).
- ❌ Rebuilding the parked multi-employee paintbrush Schedule Planner.

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

| Type | Name | Path |
|---|---|---|
| Component (Page) | `EmployeeAttendanceBoard` | `src/verticals/Employees/EmployeeAttendanceBoard.jsx` |
| Component (Desktop) | `AttendanceGrid` | `src/verticals/Employees/attendance/AttendanceGrid.jsx` |
| Component (Mobile) | `AttendanceMobileList` | `src/verticals/Employees/attendance/AttendanceMobileList.jsx` |
| Component (Modal) | `AttendanceSuggestEditModal` | `src/verticals/Employees/attendance/AttendanceSuggestEditModal.jsx` |
| Component (Modal) | `SingleEmployeeBulkUpdateModal` | `src/verticals/Employees/attendance/SingleEmployeeBulkUpdateModal.jsx` |
| Component (Self-Service) | `AttendanceSelfService` | `src/verticals/Employees/attendance/AttendanceSelfService.jsx` |
| Hook | `useAttendanceBoard` | `src/hooks/useAttendanceBoard.js` |
| Hook | `useAttendanceSelfService` | `src/hooks/useAttendanceSelfService.js` |
| Service | `attendanceService` | `src/services/employees/attendanceService.js` |
| Service | `editRequestService` | `src/services/employees/editRequestService.js` |
| Utility | `attendanceDateUtils` | `src/verticals/Employees/attendance/utils/attendanceDateUtils.js` |
| Utility | `unmarkedAttendanceCopyUtils` | `src/verticals/Employees/attendance/utils/unmarkedAttendanceCopyUtils.js` |
| Stylesheets | `AttendanceGrid.css`, `AttendanceMobileList.css`, `SingleEmployeeBulkUpdateModal.css` | `src/verticals/Employees/attendance/` |
| DB Migrations | `rpc_employee_checkin`, `approve_attendance_edit_request`, `daily_attendances`, `attendance_edit_requests` | `supabase/migrations/` |

**Conflict Detection:** Checked `docs/features/README.md` on 2026-12-02. All existing attendance features (`employee_attendance_board_optimization`, `attendance_board_mobile_and_cleanup`, `unmarked_attendance_manager_tasks`, `employee_extensible_states`, `employee_missing_docs_filters_and_attendance_exempt_ui`) have status `Implemented`. No `Draft`, `In Review`, or `Approved` conflicts exist.

### 1b. Product Dependencies (Current User Flow)
**Current flow:**
1. A Manager/Editor opens **Employee Attendance Board** (Desktop Grid or Mobile List) for a date range (e.g., last 7 days or a full month).
2. For an employee who joined mid-week (e.g., `hire_date = 2026-12-01`), cells for `2026-11-28`, `2026-11-29`, `2026-11-30` render as clickable `NULL` (unmarked) cells.
3. Clicking any pre-joining cell opens `AttendanceSuggestEditModal`, and clicking **Multi-Day Update** lets the user select those dates and submit `attendance_edit_requests` rows — which an Editor can then approve into `daily_attendances`.
4. Clicking **Copy Unmarked** on `2026-11-29` includes that employee even though they had not joined yet.
5. On **Current Attendance** self-service, a pre-onboarded employee with a future `hire_date` can click **Start Shift** and invoke `rpc_employee_checkin`, creating a pre-joining attendance record.

**Pain point / gap:**
- There is no visual or logical lower bound on the Attendance Board, modals, or core attendance write paths (`daily_attendances`, `attendance_edit_requests`, `rpc_employee_checkin`). Only the previous-day Week-Off prompt (`rpc_check_previous_day_unmarked` / `rpc_claim_previous_day_weekoff`) and the unmarked-attendance task generator currently check `COALESCE(e.hire_date, e.doj)`.

### 1c. Logical Dependencies (Current Business Rules)
- **Canonical Joining Date Resolution:** Already established in `20261121192500_employee_attendance_exempt.sql`:
  `joining_date = COALESCE(employees.hire_date, employees.doj)` (prefer actively maintained `hire_date` over legacy `doj`).
- **Missing Joining Date:** If both `hire_date` and `doj` are `NULL`, no lower bound is enforced (avoids locking out legacy profiles).
- **Timezone Consistency:** All `shift_date` values are calendar dates in IST (`Asia/Kolkata`, `YYYY-MM-DD`). Both `hire_date` and `shift_date` are Postgres `date` columns, so direct `date` / ISO `YYYY-MM-DD` comparison is exact and timezone-safe.
- **Maker-Checker Workflow:** Contributors create `attendance_edit_requests` (`pending`), and Editors/Admins approve via `approve_attendance_edit_request`, which upserts into `daily_attendances` (and deducts leave wallet if `leave`).
- **Active Employee Filter:** `fetchAllEmployeesForAttendanceSearch` filters employees by `tracks_attendance = true` from `employee_status_definitions`.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `employees` | `id`, `hire_date` (`date`), `doj` (`date`), `status` | Primary employee table |
| `daily_attendances` | `id`, `employee_id`, `shift_date` (`date`), `attendance_status` | `employee_id → employees.id` |
| `attendance_edit_requests` | `id`, `employee_id`, `shift_date` (`date`), `suggested_status`, `request_status` | `employee_id → employees.id` |

**Client-side state (React):**
- `useAttendanceBoard` holds `allEmployees` (fetched via `fetchAllEmployeesForAttendanceSearch`, which currently omits `hire_date, doj` — adding both columns costs zero extra queries).
- `AttendanceSuggestEditModal` receives `selectedCell` (can include `joiningDate`).
- `SingleEmployeeBulkUpdateModal` receives `employees` (each employee will carry `hire_date` and `doj`).
- `useAttendanceSelfService` fetches the logged-in employee's attendance status (can surface `hire_date`/`doj` or rely on `rpc_employee_checkin` error + optional employee lookup).

### 1e. Security & Access (RBAC)
- **Applies to ALL roles (including `master_admin`, `admin`, `editor`, `contributor`, `viewer`):** The Joining Date bound is a data-integrity rule, not a role-based exemption — nobody can mark attendance before an employee's joining date. (If an employee's joining date is wrong, an authorized HR/Admin updates `hire_date` in Employee Management first.)
- **Sphere of Influence & RLS:** Unchanged. Existing `get_user_permission_level('EMPLOYEES')` policies and downward reporting tree scoping remain intact.
- **RBAC Docs Sync:** Does NOT change any role capability matrix, so `rbacCatalog.js` / `RoleTooltip` remain accurate.

---

## 2. Proposed Options & Strategy

### 2a. Technical Options

#### Option A (Recommended): Full-Stack Enforcement (Frontend UI + Shared Helper + DB Trigger & RPC Guard)
- **Approach:**
  1. **Shared Utility (`attendanceDateUtils.js`):** Add `getEmployeeJoiningDate(emp)` (`emp?.hire_date || emp?.doj || null`) and `isBeforeJoiningDate(shiftDate, joiningDate)` (`Boolean(shiftDate && joiningDate && shiftDate < joiningDate)`).
  2. **Service (`attendanceService.js`):** Include `hire_date, doj` in `fetchAllEmployeesForAttendanceSearch()`.
  3. **Frontend UI Guards:**
     - `AttendanceGrid.jsx` + `EmployeeAttendanceBoard.jsx`: Render pre-joining cells as non-interactive (`attendance-cell--pre-join`, muted `—` / `PRE-JOIN` tooltip with joining date); block `handleCellClick`.
     - `AttendanceMobileList.jsx`: Render pre-joining rows/days as non-interactive locked items and exclude them from `Unmarked` (`null`) counts.
     - `AttendanceSuggestEditModal.jsx`: Defense-in-depth guard disabling submit if `isBeforeJoiningDate(date, joiningDate)`.
     - `SingleEmployeeBulkUpdateModal.jsx`: Disable pre-joining date buttons for the selected employee, auto-clear invalid selected dates on employee switch, exclude pre-joining dates from "Select All", and guard `handleSubmit`.
     - `unmarkedAttendanceCopyUtils.js`: Exclude pre-joining employees in `getUnmarkedEmployeesForDate()` so "Copy Unmarked" never flags employees before their joining date.
  4. **Database Migration (`supabase/migrations/` — Staging first):**
     - Add a `BEFORE INSERT OR UPDATE` trigger function (`func_guard_attendance_joining_date`) on BOTH `public.daily_attendances` and `public.attendance_edit_requests` that checks `COALESCE(e.hire_date, e.doj)`:
       - On `INSERT` (or `UPDATE` where `NEW.shift_date` or `NEW.attendance_status`/`NEW.suggested_status` changes): if `v_join_date IS NOT NULL AND NEW.shift_date < v_join_date`, `RAISE EXCEPTION 'Cannot mark attendance before employee joining date (%).', v_join_date;`.
     - Because `rpc_employee_checkin`, `approve_attendance_edit_request`, and `rpc_submit_unmarked_attendance_action` all insert into `daily_attendances` or `attendance_edit_requests`, a single trigger on both tables protects **every** RPC, direct API call, and stale Capacitor OTA bundle automatically!
- **Pros:** Unbypassable (covers stale mobile OTA bundles, direct Supabase calls, all RPCs, and all UI screens); clean single source of truth on both frontend and DB; preserves existing legacy rows.
- **Cons:** Requires a Supabase migration (tested on staging before prod).
- **Complexity:** Medium
- **Timeline estimate:** ~2–3 hours (implementation + unit tests + staging migration verification).

#### Option B: Frontend-Only Enforcement (No DB Migration)
- **Approach:** Implement steps 1–3 of Option A only (UI + `attendanceService.js` + `unmarkedAttendanceCopyUtils.js`), without adding Postgres triggers.
- **Pros:** Zero DB migration; instant rollback via git revert / OTA push.
- **Cons:** Can be bypassed by stale Capacitor mobile app versions (24–48h OTA lag), direct API calls, or `rpc_employee_checkin` for pre-onboarded employees; must be logged as tech debt in `docs/tech_debt_log.md`.
- **Complexity:** Low
- **Timeline estimate:** ~1–1.5 hours.

### 2b. Product Options
- **Desktop (`AttendanceGrid`):** Pre-joining cells show a subtle, muted `—` (non-clickable, `cursor: not-allowed`, tooltip: `"Joined on <DD MMM YYYY> — attendance cannot be marked before joining date"`). The **Copy Unmarked** header count and clipboard list automatically omit employees who had not yet joined on that date.
- **Mobile (`AttendanceMobileList`):**
  - *By Day:* Employees who joined after `selectedDay` appear with a muted `"Pre-Join"` pill (non-tappable) and are not counted in the `Unmarked` filter chip.
  - *By Employee:* Dates prior to `joiningDate` appear with a muted `"Pre-Join"` row (non-tappable) and are excluded from the employee's `Unmarked` summary pill.
- **Multi-Day Update Modal (`SingleEmployeeBulkUpdateModal`):** Date pills before the chosen employee's joining date are visibly disabled (`disabled`, muted opacity, tooltip explaining why) and skipped by **Select All**.
- **Self-Service Check-In (`AttendanceSelfService`):** If a pre-onboarded employee attempts to check in before their joining date, the DB trigger rejects `rpc_employee_checkin` with `"Cannot mark attendance before employee joining date (YYYY-MM-DD)."` which surfaces cleanly in the existing error banner.

### 2c. Logical Options
- **Handling `NULL` joining date:**
  - *Recommended:* If both `hire_date` and `doj` are `NULL`, do NOT block attendance (safe fallback for legacy/incomplete employee records).
  - *Alternative:* Fall back to `(employees.created_at AT TIME ZONE 'Asia/Kolkata')::date`. **Not recommended** for hard-blocking because HR often creates an employee record *after* they already started working, which would falsely block backfilling their first few days!
- **Handling `UPDATE` on pre-existing pre-joining rows (DB trigger):**
  - Only enforce on `INSERT`, or on `UPDATE` when `NEW.shift_date IS DISTINCT FROM OLD.shift_date` (or `NEW.attendance_status IS DISTINCT FROM OLD.attendance_status`). That way unrelated maintenance updates (e.g., force-checkout or metadata updates on a legacy row) never crash unexpectedly.

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Option A: Full-Stack (Recommended) | Option B: Frontend-Only |
|---|---|---|
| Data Integrity / Security | ✅ Enforced at DB level — unbypassable | ⚠️ Bypassable by stale OTA / API |
| Stale Capacitor App Protection | ✅ Server rejects pre-joining writes immediately | ❌ Old mobile bundles still allow writes |
| Speed to Ship | ⚠️ Requires staging → prod DB migration | ✅ No migration needed |
| Reversibility | ✅ Easy (`DROP TRIGGER` + revert commit, zero data loss) | ✅ Revert commit |

### 2e. Rollout & Backward Compatibility
1. **Feature Flag:** Not required — this is a core data-integrity guard with immediate positive impact and clean error messaging.
2. **Database Migration (Option A):** Additive trigger + function only (`CREATE OR REPLACE FUNCTION` + `CREATE TRIGGER`). Fully reversible with zero data loss (`DROP TRIGGER`). Must be applied to **staging** first per `database-migration-policy`.
3. **Mobile App (Capacitor):** Older mobile bundles that don't yet disable pre-joining cells will receive the clear Postgres exception `"Cannot mark attendance before employee joining date (YYYY-MM-DD)."` inside the existing modal/form error banner — graceful degradation, zero crashes.
4. **Existing Users / Data:** Existing historical attendance records (even if any pre-joining rows exist) remain readable on the board; only *new* pre-joining marks/edits are blocked.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks
- **Risk:** An existing pre-joining row in `daily_attendances` fails to display on the grid if pre-joining cells unconditionally hide `record`.
  - **Impact:** Historical data becomes invisible.
  - **Mitigation:** Only show the muted `—` (pre-join) placeholder when `isPreJoin && isCellUnmarked(record)`. If a legacy record already exists, still display its status (locked/non-editable) with a tooltip noting it is before the joining date.
- **Risk:** `SingleEmployeeBulkUpdateModal` keeps previously selected dates when the user switches the employee dropdown to someone with a later joining date.
  - **Impact:** User accidentally submits invalid dates for the new employee.
  - **Mitigation:** Filter out any `date < newEmployeeJoinDate` from `selectedDates` whenever `selectedEmployeeId` changes.

### 3b. Product Risks
- **Risk:** An employee's `hire_date` in Employee Management is accidentally set to a wrong (too-late) date, blocking legitimate attendance marking.
  - **Impact:** Manager cannot mark attendance until `hire_date` is corrected.
  - **Mitigation:** Tooltip and error message explicitly display the exact joining date on file (e.g., `"Joined on 1 Dec 2026 — attendance cannot be marked before joining date"`) so managers immediately know to ask HR/Admin to correct the employee's Date of Joining.

### 3c. Logical Risks
- **Boundary condition (`shift_date === joining_date`):** Marking attendance **on** the joining date itself MUST be allowed (`shiftDate < joiningDate` is blocked; `shiftDate >= joiningDate` is allowed).
- **Night-shift 05:00 AM IST rollover:** `rpc_employee_checkin` computes `v_shift_date` (subtracting 1 day if `night` and `< 05:00 IST`) *before* inserting into `daily_attendances`, so the trigger naturally validates the logical `shift_date` against `v_join_date`.
- **Both `hire_date` and `doj` are `NULL`:** Treated as unconstrained (`null`), never throws or blocks.

### 3d. Testing Plan
- `[ ]` **TEST 1 — Pure date utility (`attendanceDateUtils.test.js`):** Verify `getEmployeeJoiningDate` prefers `hire_date` over `doj`, returns `null` when both missing; `isBeforeJoiningDate` blocks `shiftDate < joiningDate`, allows `shiftDate === joiningDate` and `shiftDate > joiningDate`, and allows all dates when `joiningDate` is `null`.
- `[ ]` **TEST 2 — Desktop Grid (`AttendanceGrid.test.jsx`):** Employee with `hire_date: '2026-12-01'` shows locked pre-join cells for `2026-11-29` and `2026-11-30` (non-clickable, no `onCellClick`), and clickable cells on `2026-12-01` and `2026-12-02`.
- `[ ]` **TEST 3 — Copy Unmarked (`unmarkedAttendanceCopyUtils.test.js`):** Employee with `hire_date: '2026-12-01'` is excluded from `getUnmarkedEmployeesForDate` for `2026-11-29` and `2026-11-30`, and included for `2026-12-01` if unmarked.
- `[ ]` **TEST 4 — Mobile List & Bulk Update Modal:** Pre-joining dates render locked in `AttendanceMobileList` (excluded from `Unmarked` count) and disabled in `SingleEmployeeBulkUpdateModal` (skipped by Select All).
- `[ ]` **TEST 5 — DB Trigger (Staging verification, if Option A):** Inserting into `daily_attendances` or `attendance_edit_requests` with `shift_date < hire_date` raises `"Cannot mark attendance before employee joining date (...)"`; inserting with `shift_date >= hire_date` succeeds.

### 3e. Rollback & Reversibility
- **Frontend:** Revert the git commit and push an OTA update via Capacitor.
- **Database (Option A):** Execute a rollback migration dropping the two triggers and `func_guard_attendance_joining_date()`.
- **Reversible without data loss?** **Yes — 100% reversible with zero data loss.**

---

## Implementation Notes
- **Approved Strategy:** Option A (Full-Stack Enforcement).
- **Migration Created (Local — awaiting explicit push approval for Staging → Production):** `supabase/migrations/20261202180000_attendance_joining_date_guard.sql` (`func_guard_attendance_joining_date` trigger on `daily_attendances` and `attendance_edit_requests`, ending with `NOTIFY pgrst, 'reload schema';`).
- **Frontend Files Updated:** `attendanceDateUtils.js`, `attendanceService.js`, `unmarkedAttendanceCopyUtils.js`, `EmployeeAttendanceBoard.jsx`, `AttendanceGrid.jsx`, `AttendanceGrid.css`, `AttendanceMobileList.jsx`, `AttendanceMobileList.css`, `AttendanceSuggestEditModal.jsx`, `SingleEmployeeBulkUpdateModal.jsx`, `SingleEmployeeBulkUpdateModal.css`.
- **Tests Updated:** `attendanceDateUtils.test.js`, `unmarkedAttendanceCopyUtils.test.js`, `AttendanceGrid.test.jsx`.
- **Follow-Up Planned:** User requested evaluating a `Pre-Joining` employee state + `Date of Exit` + `Rejoiner Detection & Rejoining Date` as a dedicated next feature.
