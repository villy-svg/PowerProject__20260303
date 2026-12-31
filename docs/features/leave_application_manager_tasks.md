# Leave Application Manager Tasks (Maker-Checker) — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-30
**Last Updated:** 2026-12-30
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-30 | Approved | User approved clean `LEAVE_APPLICATION` architecture, future-case handling, and audited UI snapshots aligned with `systemButtons.css`, `systemSheets.css`, and `ui-design-system`. |
| 2026-12-30 | Implemented | Added migration `20261230133500_leave_application_manager_tasks.sql`, updated `unmarkedAttendanceTaskService.js`, `QuickMarkAttendance`, `UnmarkedAttendanceActionPanel`, synced `rbacCatalog.js`, and added Vitest unit/component coverage. |

---

## 0. Context & Objectives

### 0a. Core Objective
When an employee applies for leave (via Leave Management or Attendance Board self-leave/edit requests), only a `pending` row is currently inserted into `attendance_edit_requests`, so reporting managers have no actionable task on their Escalations Task Board. We will automatically generate a `LEAVE_APPLICATION` Maker-Checker attendance closure task routed to the employee's reporting manager on **Charging Hubs → Escalations Task Board** (`CHARGING_HUBS / ["Escalations"]`), reusing the exact **Mark Attendance** (`QuickMarkAttendance` + `UnmarkedAttendanceActionPanel`) UX used for Unmarked Attendance and Consecutive Week-Off Escalations.

### 0b. Success Metrics
- **Metric 1 (Automatic Manager Task Creation):** 100% of pending `leave` submissions in `attendance_edit_requests` (from Leave Management or Attendance Board, including Viewer self-leave) automatically create or update an actionable `LEAVE_APPLICATION` task in `BACKLOG` assigned to the employee's active reporting manager (or fallback Master Admin with orphan warning).
- **Metric 2 (Unified 1-Tap Mark Attendance UX):** Managers see the exact same **Mark Attendance** button on `TaskCard`, `ListViewRow`, and `TaskTreeView` with **Leave** pre-selected and the employee's leave reason + leave type displayed cleanly on the 12px `systemSheets` rail, completing submission in 2 taps without opening a keyboard.
- **Metric 3 (Zero Drift & Zero Double-Deduction):** Approving via either the Escalations Task Board (`rpc_approve_attendance_task`) or the Attendance Board Approval Drawer (`approve_attendance_edit_request`) writes `daily_attendances`, deducts `employee_leave_ledgers` (`-1` `LEAVE_TAKEN`) exactly once, and closes both the task and all linked pending `attendance_edit_requests` rows.

### 0c. Out of Scope
- ❌ Grouping multi-day leaves into a single multi-date task (1 task per leave date keeps 1:1 parity with `daily_attendances(employee_id, shift_date)` and `QuickMarkAttendance`).
- ❌ Half-day leave fractional deductions (metadata stores `leave_type` & `leave_reason` so future half-day support plugs in without schema redesign).
- ❌ Employee self-cancellation UI button (handled cleanly at DB trigger level whenever a pending leave request is rejected/cancelled).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

| Type | Name | Path |
|---|---|---|
| Service | `unmarkedAttendanceTaskService` | `src/services/employees/unmarkedAttendanceTaskService.js` |
| Component | `QuickMarkAttendance` | `src/components/tasks/QuickMarkAttendance.jsx` & `.css` |
| Component | `UnmarkedAttendanceActionPanel` | `src/components/tasks/UnmarkedAttendanceActionPanel.jsx` & `.css` |
| Component | `AttendanceStatusPicker` | `src/components/tasks/AttendanceStatusPicker.jsx` |
| Service | `editRequestService` | `src/services/employees/editRequestService.js` |
| Service | `leaveService` | `src/features/LeaveManagement/services/leaveService.js` |
| Catalog | `rbacCatalog` | `src/constants/rbacCatalog.js` |
| Migration | `leave_application_manager_tasks` | `supabase/migrations/20261230133500_leave_application_manager_tasks.sql` |

**Conflict Detection:** Scanned `docs/features/README.md` — all existing attendance, leave, and roster features are `Implemented`; no `Draft`, `In Review`, or `Approved` conflicts exist.

### 1b. Logical & Security Rules
- **Board Placement:** `vertical_id = 'CHARGING_HUBS'`, `task_board = '["Escalations"]'`, `function = 'EMP'`, `priority = 'High'`, `stage_id = 'BACKLOG'`.
- **Idempotency:** Dedicated partial unique index `idx_tasks_leave_application_open_unique` on `(metadata->>'employee_id', metadata->>'shift_date') WHERE (metadata->>'type' = 'LEAVE_APPLICATION' AND stage_id NOT IN ('COMPLETED', 'DEPRIORITIZED'))` so re-applying after a past rejection works cleanly while guaranteeing at most 1 open leave task per employee/date.
- **Open-Task Cap Isolation:** `rpc_generate_unmarked_attendance_tasks` skips dates that already have a `LEAVE_APPLICATION` task, while excluding `LEAVE_APPLICATION` from `p_max_open_per_employee = 3`.
- **Recursion Guard:** `rpc_submit_attendance_task_choice` sets `app.suppress_leave_task_trigger = 'on'` before inserting into `attendance_edit_requests`.
- **Batch Push Suppression:** `submit_attendance_edit_requests_batch` suppresses per-row pushes for multi-day leave (>1 day) and sends 1 consolidated manager summary push.
- **RBAC:** Subject employee has read-only awareness in *Home → Track Requests* (blocked from marking/approving own leave). Maker requires effective Attendance Board `Contributor+` (or upward manager `Editor+`). Checker requires effective Attendance Board `Editor+` and `checker != maker` (except `master_admin`).

---

## 2. Verification & Rollback Plan

### 2a. Automated Testing Plan
- Unit tests for `unmarkedAttendanceTaskService.js` covering `ATTENDANCE_TASK_TYPES.LEAVE_APPLICATION`, `isAttendanceClosureTask`, `getSubjectAttendanceWarningText`, `canMarkAttendanceTask`, `canReviewAttendanceTask`, and `isAttendanceClosureVisibleToUser`.
- Component tests for `QuickMarkAttendance.jsx` covering `LEAVE_APPLICATION` pre-selected `leave`, neutral leave-reason + leave-type display, and unchanged behavior for `UNMARKED_ATTENDANCE`.
- Component tests for `UnmarkedAttendanceActionPanel.jsx` covering `LEAVE_APPLICATION` title, Maker `BACKLOG` leave-reason display, Checker `REVIEW` amber `Leave` badge + single-occurrence leave reason, and subject employee read-only banner.

### 2b. Rollback & Reversibility
- **Reversible without data loss:** Yes. Dropping the two new triggers on `attendance_edit_requests` and reverting the frontend commit immediately restores prior behavior while preserving all created tasks and `daily_attendances` records.
- **Deployment order:** Local migration + frontend tests → user approval → staging branch → verify on staging → user approval → main/production.
