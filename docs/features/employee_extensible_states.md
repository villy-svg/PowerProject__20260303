# Extensible Employee States & "On Hold" Lifecycle — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-01
**Last Updated:** 2026-12-01
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-01 | In Review | Initial PRD & TRD created incorporating user decisions: DB-driven status registry (`employee_status_definitions`), initial `"On Hold"` state (zero employees migrated into it), destination-state absolute rule application, and Maker-Checker governance across all any-to-any status transitions. |

---

## 0. Context & Objectives

### 0a. Core Objective
Today PowerProject models employee lifecycle as a hardcoded binary (`Active` vs `Inactive`), forcing operations to either leave paused/suspended/on-hold personnel in `Active` (generating daily unmarked-attendance escalations and accruing leave) or mark them `Inactive` (wiping their RBAC grants, disabling login, and reassigning their direct reportees). We need an extensible, database-driven employee status capability — starting with a new **`On Hold`** state (with zero employees placed in it initially) — where any state can transition to any other state under Maker-Checker approval and the destination state's behavioral rules apply absolutely.

### 0b. Success Metrics
- **Metric 1 (Zero-code extensibility for behavior flags):** Adding a 4th employee state in the future requires only inserting a row into `public.employee_status_definitions` (plus optional UI badge styling if using a new variant) — all core Postgres triggers/RPCs and frontend filters read capability flags dynamically rather than hardcoding `'Active'`/`'Inactive'`.
- **Metric 2 (Destination-state determinism & Maker-Checker integrity):** 100% of employee status transitions (`Active` ↔ `On Hold` ↔ `Inactive`) are enforced at the database layer via `protect_employee_sensitive_updates()` and `approve_employee_status_change()`, applying the exact capability flags of the destination state atomically and logging to `employee_history` and `security_audit_logs`.
- **Metric 3 (Zero disruption to existing data & OTA compatibility):** 0 existing employees are modified on deploy; all 54 `Active` and 48 `Inactive` production employees behave identically; existing `EMPLOYEE_DEACTIVATION` approval tasks remain readable and approvable.

### 0c. Out of Scope
- ❌ Moving any existing employee into `"On Hold"` during rollout (explicitly requested: zero employees placed in it initially).
- ❌ Admin UI for creating/editing/deleting status definitions at runtime (Phase 1 seeds `Active`, `On Hold`, `Inactive` via migration; future states can be added via migration or a dedicated Config UI later).
- ❌ Auto-closing already-open `UNMARKED_ATTENDANCE` tasks when an employee moves to `On Hold` or `Inactive` (can be added as an explicit follow-up if desired; noted in Phase 2 options).
- ❌ Changing locked verticals (`CLIENTS`, `PARTNERS`, `VENDORS`, `DATA_MANAGER`) or locked features (`Leave Manager` UI, `Daily Task Board`).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

**Conflict Detection (`docs/features/README.md`):**
- `Unmarked Attendance Manager Tasks` is currently listed as `In Review` in `docs/features/README.md` and touches `employees`, `user_profiles`, `daily_attendances`, `tasks`, and `ExecutiveSummary.jsx`.
- **Verification:** All migrations through `20261128101500_harden_attendance_checker_feature_rbac.sql`, the cron workflow (`.github/workflows/unmarked-attendance-cron.yml`), and frontend code are already implemented and live on production (`dhhbdgzutlltiojbsboi`), with a clean git working tree. No active code collision exists; we will confirm with the user whether to update its registry status to `Implemented`.

| Type | Name | Path |
|---|---|---|
| Service | `employeeService` | `src/services/employees/employeeService.js` |
| Service | `employeeRequestService` | `src/services/employees/employeeRequestService.js` |
| Service | `attendanceService` | `src/services/employees/attendanceService.js` |
| Service | `employeeStatusService` *(new)* | `src/services/employees/employeeStatusService.js` |
| Hook | `useEmployees` | `src/hooks/useEmployees.js` |
| Hook | `useAssignees` | `src/hooks/useAssignees.js` |
| Hook | `useAttendanceBoard` | `src/hooks/useAttendanceBoard.js` |
| Component | `EmployeeManagement` | `src/verticals/Employees/EmployeeManagement.jsx` |
| Component | `EmployeeCard` | `src/verticals/Employees/EmployeeCard.jsx` |
| Component | `EmployeeListRow` | `src/verticals/Employees/EmployeeListRow.jsx` |
| Component | `EmployeeFormSections` | `src/verticals/Employees/EmployeeFormSections.jsx` |
| Component | `EmployeeTree` / `EmployeeTreeCard` | `src/verticals/Employees/EmployeeTree.jsx`, `EmployeeTreeCard.jsx` |
| Component | `SubmissionHistory` | `src/components/tasks/SubmissionHistory.jsx` |
| Component | `TaskCard` / `ListViewRow` / `TaskTreeView` | `src/components/tasks/TaskCard.jsx`, `ListViewRow.jsx`, `TaskTreeView.jsx` |
| Component | `ExecutiveSummary` | `src/components/dashboard/ExecutiveSummary.jsx` |
| Constants | `rbacCatalog` | `src/constants/rbacCatalog.js` |
| Formatter | `fieldFormatters` | `src/utils/fieldFormatters.js` |
| SQL Triggers | `handle_employee_sync`, `protect_employee_sensitive_updates`, `auto_close_resolved_employee_requests` | `supabase/migrations/20260624150000_*`, `20261118190000_*`, `20261121192500_*` |
| SQL RPCs | `create_employee_approval_request`, `approve_employee_deactivation`, `reject_employee_request`, `rpc_generate_unmarked_attendance_tasks`, `rpc_claim_yesterday_weekoff`, `rpc_get_unmarked_previous_shift_day`, `rpc_reject_attendance_task`, `fn_find_first_editor_in_hierarchy`, `fn_get_fallback_master_admin_employee`, `run_monthly_leave_accrual`, `check_employee_inactivity`, `check_task_junction` | Live in `public` schema on `dhhbdgzutlltiojbsboi` |

### 1b. Product Dependencies (Current User Flow)
**Current flow:**
1. User opens **Employees → Employee Records Manager**.
2. Active employees are grouped by Hub/Role; Inactive employees are hidden behind a `Show Inactive` toggle.
3. Each card/row has a single binary chevron button (`Move to Inactive` / `Move to Active`).
4. Clicking it for an `Active` employee triggers `createDeactivationRequest()` for non-master users (or immediate `toggleStatus()` for Master Admin). Clicking it for an `Inactive` employee immediately reactivates without approval.
5. Approval tasks land on **Charging Hubs → Escalations** (`REVIEW` stage) and **Home → Track Requests**, where an authorized reviewer clicks **Review Request** → **Approve** / **Reject**.

**Pain point / gap:**
- There is no way to place an employee into an intermediate state (`On Hold`) that pauses attendance tracking and leave accrual while preserving their login and reporting hierarchy.
- Reactivation (`Inactive → Active`) bypasses Maker-Checker approval.
- Adding any new state today requires hunting through 14 Postgres functions and ~15 frontend files with hardcoded `'Active'`/`'Inactive'` string comparisons.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1:** `employees.status` is a plain `text` column defaulting to `'Active'` with no `CHECK` constraint or FK.
- **Rule 2:** `handle_employee_sync()` triggers on `UPDATE OF status`:
  - `NEW.status = 'Inactive'` → deletes `vertical_access` & `feature_access`, sets `user_profiles.is_active = false`, demotes `role_id = 'vertical_viewer'`.
  - `NEW.status = 'Active'` → sets `user_profiles.is_active = true` (permissions must be re-granted by Master Admin).
- **Rule 3:** `protect_employee_sensitive_updates()` blocks non-master direct updates setting `status = 'Inactive'` unless `app.employee_deactivation = 'on'` is set inside `approve_employee_deactivation()`.
- **Rule 4:** `rpc_generate_unmarked_attendance_tasks`, `rpc_claim_yesterday_weekoff`, `rpc_get_unmarked_previous_shift_day`, `run_monthly_leave_accrual`, and `fetchAllEmployeesForAttendanceSearch` all filter `e.status = 'Active'`.
- **Rule 5:** `fn_find_first_editor_in_hierarchy`, `fn_get_fallback_master_admin_employee`, `check_task_junction`, `useAssignees`, and `EmployeeFormSections` manager dropdown filter `e.status = 'Active'`.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `public.employee_status_definitions` *(NEW)* | `code` (PK text), `label`, `description`, `allows_login`, `wipes_access_grants`, `tracks_attendance`, `accrues_leave`, `reassigns_reportees`, `can_be_manager`, `can_be_task_assignee`, `badge_variant`, `sort_order`, `is_default_visible`, `is_system`, `created_at` | Referenced by `employees.status` via `fk_employees_employee_status_definitions_status` |
| `public.employees` | `id`, `status`, `manager_id`, `full_name`, `emp_code`, `email`, `hub_id` | `status → employee_status_definitions.code` |
| `public.user_profiles` | `id`, `employee_id`, `is_active`, `role_id` | Updated by `handle_employee_sync()` based on destination status flags |
| `public.vertical_access` / `public.feature_access` | `user_id` | Wiped only when destination status has `wipes_access_grants = true` (`Inactive`) |
| `public.tasks` | `id`, `text`, `description`, `stage_id`, `task_board`, `metadata`, `assigned_to` | Holds `EMPLOYEE_STATUS_CHANGE` (and legacy `EMPLOYEE_DEACTIVATION`) approval tasks |
| `public.employee_history` | `employee_id`, `status`, `change_type`, `changed_by` | Audit trail for every approved status transition |
| `public.security_audit_logs` | `actor_id`, `target_id`, `action`, `old_payload`, `new_payload` | Security audit log for approvals and rejections |

**Client-side state (React):**
- `useEmployees.js` fetches `employee_status_definitions` alongside employees/hubs/roles/depts and exposes `statuses` + `statusMap`.

### 1e. Security & Access (RBAC)

| Operation | Master Admin | Master Editor | Employees Admin | Employees Editor | Employees Contributor | Employees Viewer |
|---|---|---|---|---|---|---|
| READ `employee_status_definitions` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| WRITE `employee_status_definitions` | ✅ (via migration / admin RLS) | ❌ | ❌ | ❌ | ❌ | ❌ |
| Request Status Change (`create_employee_status_change_request`) | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Approve / Reject Status Change (`approve_employee_status_change` / `reject_employee_request`) | ✅ (no self-approval unless configured) | ✅ (no self-approval, cannot target master-linked user) | ✅ (no self-approval, cannot target master-linked user) | ✅ (no self-approval, cannot target master-linked user) | ❌ | ❌ |
| Direct `UPDATE employees.status` | Blocked unless via approval RPC *(see Option 2c)* | ❌ Blocked by trigger | ❌ Blocked by trigger | ❌ Blocked by trigger | ❌ | ❌ |

- **Sphere of Influence applies?** No for Employee Approval Reviewers (Master Admin/Editor + Employees Editor/Admin review org-wide; self-approval and self-targeting blocked for non-masters).
- **RLS policy function used:** `is_master_admin()`, `is_active_user()`, `get_user_permission_level('EMPLOYEES')`.
- **Vertical(s) affected:** `EMPLOYEES` (records, attendance, hierarchy, leave) and `CHARGING_HUBS` (Escalations task board where approval tasks live).
- **RBAC Tooltip Sync (`rbac-documentation-sync`):** `src/constants/rbacCatalog.js` MUST be updated in the same change to document any-to-any Maker-Checker status transitions.

---

## 2. Proposed Options & Strategy

### 2a. Technical Options — Status Registry & Capability Resolution

**Option A — Database-Driven Status Registry Table (`public.employee_status_definitions`) + Capability-Flag Lookups (Selected by User)**
- **Approach:**
  1. Create `public.employee_status_definitions` with boolean capability columns:
     - `allows_login` (`Active`: true, `On Hold`: true, `Inactive`: false)
     - `wipes_access_grants` (`Active`: false, `On Hold`: false, `Inactive`: true)
     - `tracks_attendance` (`Active`: true, `On Hold`: false, `Inactive`: false)
     - `accrues_leave` (`Active`: true, `On Hold`: false, `Inactive`: false)
     - `reassigns_reportees` (`Active`: false, `On Hold`: false, `Inactive`: true)
     - `can_be_manager` (`Active`: true, `On Hold`: true, `Inactive`: false)
     - `can_be_task_assignee` (`Active`: true, `On Hold`: true, `Inactive`: false)
     - `badge_variant` (`success` | `warning` | `danger` | `neutral`), `sort_order`, `is_default_visible`
  2. Add FK `fk_employees_employee_status_definitions_status` on `employees(status) REFERENCES employee_status_definitions(code) ON UPDATE CASCADE`.
  3. Update all 14 live Postgres functions/triggers to read capability flags via `JOIN employee_status_definitions` (or helper `fn_employee_has_capability(status, capability)`):
     - `handle_employee_sync()` reads destination row's `allows_login` and `wipes_access_grants` — applying destination-state rules **absolutely** on every transition (`Inactive → On Hold` sets `is_active = true`; `On Hold → Inactive` wipes access + sets `is_active = false` + demotes `vertical_viewer`; `Active → On Hold` keeps `is_active = true`).
     - `approve_employee_status_change(p_task_id)` reads destination row's `reassigns_reportees` — repairs hierarchy if and only if destination has `reassigns_reportees = true` (`Inactive`), keeping hierarchy intact for `On Hold` and `Active`.
     - Attendance & Leave RPCs (`rpc_generate_unmarked_attendance_tasks`, `rpc_claim_yesterday_weekoff`, `rpc_get_unmarked_previous_shift_day`, `run_monthly_leave_accrual`, `check_employee_inactivity`) filter on `tracks_attendance = true` / `accrues_leave = true`.
     - Hierarchy & Assignee RPCs (`fn_find_first_editor_in_hierarchy`, `fn_get_fallback_master_admin_employee`, `check_task_junction`, `rpc_reject_attendance_task`) filter on `can_be_manager = true` / `can_be_task_assignee = true`.
  4. Frontend fetches `employee_status_definitions` (with safe fallback map for offline/OTA safety) and renders status badges, filters, and status-change menus dynamically.
- **Pros:** Adding a 4th state (e.g. `Sabbatical`, `On Notice`, `Suspended`) requires zero RPC rewrites; single source of truth shared by DB and UI; impossible to drift between SQL and React.
- **Cons:** Touches 14 Postgres functions in one migration; requires careful regression testing on Staging.
- **Complexity:** Medium-High
- **Estimated effort:** ~1–1.5 days including comprehensive Vitest suite and Staging verification.

**Option B — Code Constants + DB `CHECK` Constraint**
- **Approach:** Hardcode `'Active' | 'On Hold' | 'Inactive'` in a JS constant file and a SQL `CHECK` constraint, updating each SQL function manually.
- **Pros:** Smaller initial migration.
- **Cons:** Does NOT provide true extensibility — every future state requires editing 14 SQL functions + 15 frontend files again.
- **Complexity:** Medium
- **Estimated effort:** ~1 day, higher long-term cost.

**Recommended (and selected by user):** **Option A** — Database-driven registry table (`public.employee_status_definitions`).

---

### 2b. Product Options (UI/UX)

**Desktop View (`DesktopLayout` — ≥1024px):**
- **Employee Records Manager (`EmployeeManagement.jsx`):**
  - Replace binary `Show Inactive` toggle with clean status filter pills / view options (default showing `Active` + `On Hold` or configurable `All / Active / On Hold / Inactive`, with `Active` grouped as today, `On Hold` in its own amber-badged section when non-empty, and `Inactive` collapsible as today).
  - Replace the binary `Move to Inactive / Move to Active` chevron button on `EmployeeCard` and `EmployeeListRow` with a **"Change Status"** action menu/modal that lets authorized users pick any destination status other than the employee's current status, shows a clear summary of what the destination state will do (e.g. *"Pauses attendance tracking & leave accrual; keeps login & reporting team intact"*), and submits a Maker-Checker approval request.
- **Approval Review (`SubmissionHistory.jsx`, `TaskCard.jsx`, `ListViewRow.jsx`, `TaskTreeView.jsx`):**
  - Generalize the Deactivation Review card to **Employee Status Change Request** showing: `Current Status → Target Status` (color-coded badges), requester name, exact destination-state effects, and **Approve** / **Reject** buttons (legacy `EMPLOYEE_DEACTIVATION` tasks continue rendering seamlessly).

**Mobile View (`MobileLayout` — <1024px):**
- Card-based `EmployeeCard` shows the status badge (`Active` green, `On Hold` amber, `Inactive` red/muted) and a touch-friendly (≥44px) **"Change Status"** action opening a clean modal/sheet with radio options for the available destination states and an optional reason note.
- Approval cards on **Home → Track Requests** show human-readable summary prose (never raw JSON): *"[Requester] requested to change [Employee] status from [From] to [To]. Open History to approve or reject."*

**Entry point:**
- Existing **Employees → Employee Records Manager** (no new routes or sidebar items required).

---

### 2c. Logical Options (Maker-Checker & Edge-Case Decisions Needed Before Coding)

**Decision 1 — Master Admin on Status Changes:**
- **Sub-option 1A (Strict Maker-Checker for ALL users, including Master Admin):** Even `master_admin` submits a status-change request and a *second* authorized approver (another `master_admin`, `master_editor`, or `EMPLOYEES` `editor`/`admin`) approves it. *(Matches "all movements need maker checker" literally; note prod currently has 2 `master_admin` accounts + 3 `vertical_editor` accounts, so it will never deadlock.)*
- **Sub-option 1B (Master Admin bypass, same as Deactivation today):** Non-master roles (`master_editor`, `EMPLOYEES` `editor`/`admin`) MUST go through Maker-Checker for all transitions, while `master_admin` can either apply directly or approve any request.

**Decision 2 — Existing Open `UNMARKED_ATTENDANCE` Tasks When Moving to `On Hold` or `Inactive`:**
- **Sub-option 2A (Leave open — current behavior):** Historical unmarked-attendance tasks for dates *before* the status change remain open in `BACKLOG` for managers to resolve; only *new* tasks stop generating.
- **Sub-option 2B (Auto-deprioritize open `UNMARKED_ATTENDANCE` tasks on transition to non-attendance-tracked state):** Automatically close/deprioritize open unmarked attendance tasks when an employee moves to `On Hold` or `Inactive`.

**Decision 3 — `On Hold` Visibility on Employee Records Manager & Org Tree:**
- **Sub-option 3A (Recommended):** Show `On Hold` employees by default in a clearly badged section (and visible in Org Tree with an amber `On Hold` badge so reporting hierarchy remains unbroken), while keeping `Inactive` hidden behind the `Show Inactive` toggle.
- **Sub-option 3B:** Hide both `On Hold` and `Inactive` behind status filter pills (only `Active` visible by default).

---

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Option A (DB Registry `employee_status_definitions`) | Option B (Hardcoded Enum / Constants) |
|---|---|---|
| Security | ✅ Enforced at DB trigger + FK + `SECURITY DEFINER` RPC | ⚠️ Enforced via CHECK, harder to evolve |
| Speed to ship | ⚠️ Requires 1 comprehensive migration + 14 RPC updates | ✅ Slightly faster initially |
| Scalability / Extensibility | ✅ Adding a 4th state is 1 DB row insert | ❌ Requires editing 14 RPCs + 15 UI files every time |
| Reversibility | ✅ Reversible if no employees are in `On Hold` | ✅ Reversible |
| Maintenance burden | ✅ Single source of truth for behavior flags | ❌ High drift risk between SQL & JS |

---

### 2e. Rollout & Backward Compatibility

- **Feature flag required?** No — zero employees are placed in `On Hold` on rollout, and existing `Active`/`Inactive` data is untouched.
- **Database migration required?** Yes:
  - Migration name: `supabase/migrations/20261201120000_extensible_employee_states.sql` (new timestamped migration, ends with `NOTIFY pgrst, 'reload schema';`, pushed to **Staging first** only after explicit user approval).
  - Reversible? Yes (while no employees are in `On Hold`).
  - Data backfill required? No — all existing `Active` and `Inactive` values already match the seeded `employee_status_definitions` primary keys.
- **Mobile app (Capacitor) impact:**
  - Does this break older cached app versions? **No** — `create_employee_approval_request` and `approve_employee_deactivation` keep full backward-compatible signatures for legacy `EMPLOYEE_DEACTIVATION` calls until OTA updates roll out.
  - OTA push recommended after Staging → Production migration verification.
- **Impact on existing users:**
  - Reactivating an `Inactive` employee now goes through Maker-Checker approval (previously immediate). Master Admin behavior depends on Decision 1 above.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Missing one of the 14 Postgres functions still checking `status = 'Active'` | `On Hold` employee accidentally generates unmarked attendance or gets excluded as a manager | Audited all live `public` functions via `pg_proc` on prod; update all 14 in one atomic migration with verification queries. |
| Frontend checks `status !== 'Inactive'` vs `status === 'Active'` inconsistently | `On Hold` employees appear on Attendance Board or disappear from Org Tree | Centralize capability helpers in `employeeStatusService.js` (`tracksAttendance(emp)`, `canBeManager(emp)`, `getStatusMeta(status)`) and update every consumer. |
| Legacy `EMPLOYEE_DEACTIVATION` open tasks break after refactor | Pending deactivation requests cannot be approved | Keep `EMPLOYEE_DEACTIVATION` fully supported in `parseEmployeeApprovalPayload`, `SubmissionHistory.jsx`, and `approve_employee_status_change` / `approve_employee_deactivation`. |
| `handle_employee_sync()` trigger fails `check_role_update_authorization()` when demoting to `Inactive` | `On Hold → Inactive` approval fails | Set transaction-local `app.employee_deactivation = 'on'` inside `approve_employee_status_change()` whenever destination has `wipes_access_grants = true`. |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Users click "Change Status" expecting immediate effect and don't notice approval is needed | Confusion when employee badge doesn't change immediately | Status-change modal clearly states *"Requires Maker-Checker approval — employee remains [Current] until approved"* and shows a pending badge/toast. |
| Reactivating from `Inactive` to `Active` or `On Hold` restores login (`is_active = true`) but user has 0 `vertical_access` (wiped during deactivation) | User logs in and sees empty workspace | Approval modal explicitly warns: *"User login will be re-enabled, but vertical/feature permissions must be re-granted in User Management."* |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Duplicate pending status-change request for the same employee | Two conflicting transitions (`Active → On Hold` and `Active → Inactive`) open simultaneously | Deduplicate per `employee_id` across ALL open `EMPLOYEE_STATUS_CHANGE` and `EMPLOYEE_DEACTIVATION` tasks; reject second request until first is resolved. |
| Employee's status changes between request creation and approval (stale snapshot) | Approving a stale `Active → On Hold` task when employee is already `Inactive` | Store `fromStatus` in task payload and verify `v_emp.status = v_from_status` inside `approve_employee_status_change()` (fail safely if drifted). |
| `On Hold` employee is a reporting manager for active employees | Unmarked attendance tasks route to them; they can log in and mark attendance for their team | `On Hold` has `allows_login = true` and `can_be_manager = true`, so hierarchy & task routing stay intact while the `On Hold` employee themselves does not generate unmarked attendance tasks (`tracks_attendance = false`). |
| `On Hold` employee tries self check-in or self week-off | Could write a `daily_attendances` row despite `tracks_attendance = false` | `rpc_claim_yesterday_weekoff`, `rpc_get_unmarked_previous_shift_day`, and `rpc_employee_checkin` check `tracks_attendance = true` and block cleanly with a clear error message. |

### 3d. Testing Plan

```
[ ] TEST 1 — Registry & Backward Compatibility
    Persona: Master Admin
    Action: Open Employee Records Manager after migration (no employees in On Hold)
    Expected: All 54 Active and 48 Inactive employees display identically; 0 console errors.

[ ] TEST 2 — Active → On Hold (Maker-Checker)
    Persona: Employees Editor (Maker) + second Employees Editor / Master Admin (Checker)
    Action: Request status change Active → On Hold, then approve from Escalations / Track Requests
    Expected: Employee status becomes On Hold; user_profiles.is_active stays true; vertical_access intact; direct reportees NOT reassigned; employee excluded from Attendance Board, rpc_generate_unmarked_attendance_tasks, and run_monthly_leave_accrual.

[ ] TEST 3 — On Hold → Inactive (Destination Rules Absolute)
    Persona: Employees Editor (Maker) + Checker
    Action: Request On Hold → Inactive, then approve
    Expected: Employee becomes Inactive; user_profiles.is_active = false; role_id = 'vertical_viewer'; vertical_access & feature_access wiped; direct reportees reassigned to grandparent manager.

[ ] TEST 4 — Inactive → On Hold (Destination Rules Absolute)
    Persona: Employees Editor (Maker) + Checker
    Action: Request Inactive → On Hold, then approve
    Expected: Employee becomes On Hold; user_profiles.is_active = true (login restored); still excluded from attendance & leave accrual.

[ ] TEST 5 — Direct DB Update Blocked & Self-Approval Blocked
    Persona: Employees Editor / Contributor / Viewer
    Action: Attempt direct supabase.from('employees').update({ status: 'On Hold' }) or approve own request
    Expected: Rejected by protect_employee_sensitive_updates() / approve_employee_status_change().

[ ] TEST 6 — Empty State, Error State, Mobile (375px) & Desktop (1440px)
    Action: Render EmployeeManagement with 0 On Hold employees, simulate RPC failure, test both viewports
    Expected: Clean empty/error UI, no horizontal scroll on 375px, ≥44px touch targets.
```

### 3e. Rollback & Reversibility

- **Is this change reversible without data loss?** ✅ **Yes** (as long as no employees are currently in `On Hold`; if any are, move them back to `Active`/`Inactive` first).
- **Rollback procedure:**
  1. Revert frontend commit and push Capacitor OTA update.
  2. Apply a forward rollback migration dropping `fk_employees_employee_status_definitions_status` and `employee_status_definitions` and restoring the prior function bodies (never delete applied migration history).

---

## Implementation Notes

**Status at implementation:** Implemented locally (migration pending explicit user approval before pushing to Staging → Production). Approved decisions: **1B** (Master Admin retains direct status apply + optional Maker-Checker; all non-master roles strictly require Maker-Checker for all transitions), **2B** (auto-deprioritize open `UNMARKED_ATTENDANCE` / `CONSECUTIVE_WEEKOFF_ESCALATION` tasks when moving to a `tracks_attendance = false` state), **3** (marked `Unmarked Attendance Manager Tasks` as `Implemented`).

**Deviations from plan:**
- None.

**Final migration name(s):**
- `supabase/migrations/20261201120000_extensible_employee_states.sql`

**Unexpected discoveries:**
- Live `pg_proc` audit on production identified 16 total functions touching `employees.status` / check-in; all were updated to read capability flags from `public.employee_status_definitions`.

**Follow-up items / future iterations:**
- Admin Configuration UI to manage `employee_status_definitions` rows directly from the app.
