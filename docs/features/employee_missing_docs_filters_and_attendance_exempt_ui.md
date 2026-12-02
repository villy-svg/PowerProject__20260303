# Employee Missing-Docs Filters (DEC NA, BANK NA, PAN NA) & Unmarked Attendance Exemption Toggle — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-01
**Last Updated:** 2026-12-01
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-01 | In Review | Initial PRD & TRD created for DEC NA / BANK NA / PAN NA filters in Employee Records Manager and UI toggle for `employees.attendance_exempt` (unmarked attendance task opt-out). |

---

## 0. Context & Objectives

### 0a. Core Objective
HR and operations admins need to quickly audit employees with missing onboarding compliance data (`DEC NA`, `BANK NA`, `PAN NA`) without scrolling through the entire directory, and need a UI switch to opt specific employees out of daily automated Unmarked Attendance manager tasks (`employees.attendance_exempt`, whose backend RPC and DB column are already deployed on production).

### 0b. Success Metrics
- **Metric 1 (Instant compliance filtering):** Selecting any combination of `DEC NA`, `BANK NA`, or `PAN NA` filters in Employee Records Manager narrows the grid, list, and hierarchy views in < 50ms client-side with accurate counts and zero extra DB queries.
- **Metric 2 (RBAC-enforced exemption toggle):** Master Admins and Employees Admins can toggle `attendance_exempt` for any existing employee via `setEmployeeAttendanceExempt()`, immediately persisting to `employees.attendance_exempt` via `rpc_set_employee_attendance_exempt`; Editors, Contributors, and Viewers never see an editable toggle and are blocked at the DB layer.
- **Metric 3 (Zero CSS bloat & zero inline styles):** All new UI reuses `BoardFilterPill`, `badge-base`, and `ManagementForms.css` tokens with zero hardcoded hex colors, zero inline styles, and ≥44px mobile touch targets.

### 0c. Out of Scope
- ❌ New database migrations — `employees.declaration_uploaded`, `employees.account_number`/`ifsc_code`/`account_name`, `employees.pan_number`, `employees.attendance_exempt`, and `rpc_set_employee_attendance_exempt` are already live on production.
- ❌ Bulk-toggling `attendance_exempt` across multiple employees at once.
- ❌ Modifying `rpc_generate_unmarked_attendance_tasks` (it already excludes `COALESCE(e.attendance_exempt, false) = true`).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

**Conflict Detection (`docs/features/README.md`):**
- Scanned `docs/features/README.md` — all 11 existing features are `Implemented`. Zero `Draft`, `In Review`, or `Approved` conflicts exist.

| Type | Name | Path |
|---|---|---|
| Component | `EmployeeManagement` | `src/verticals/Employees/EmployeeManagement.jsx` |
| Component | `EmployeeCard` | `src/verticals/Employees/EmployeeCard.jsx` |
| Component | `EmployeeListRow` | `src/verticals/Employees/EmployeeListRow.jsx` |
| Component | `EmployeeForm` | `src/verticals/Employees/EmployeeForm.jsx` |
| Component | `EmployeeFormSections` | `src/verticals/Employees/EmployeeFormSections.jsx` |
| Component | `BoardFilterPill` | `src/components/ui/board-menu/BoardFilterPill.jsx` |
| Service | `attendanceExemptionService` *(existing)* | `src/services/employees/attendanceExemptionService.js` |
| Stylesheet | `Employees.css`, `EmployeeForm.css` | `src/verticals/Employees/Employees.css`, `EmployeeForm.css` |
| Constants | `rbacCatalog` | `src/constants/rbacCatalog.js` |
| DB RPC | `rpc_set_employee_attendance_exempt` *(existing)* | `supabase/migrations/20261121192500_employee_attendance_exempt.sql` |

### 1b. Product Dependencies (Current User Flow)
1. Today, `EmployeeCard` and `EmployeeListRow` display a `DEC NA` badge when `!emp.declaration_uploaded`, but there is no filter to isolate `DEC NA`, `BANK NA`, or `PAN NA` employees.
2. `employees.attendance_exempt` and `attendanceExemptionService.js` exist in the backend/service layer, but no UI control is mounted to view or toggle it.

### 1c. Logical Dependencies (Business Rules)
- **`DEC NA`:** `!emp.declaration_uploaded`
- **`BANK NA`:** `!emp.account_number?.trim() || !emp.ifsc_code?.trim() || !emp.account_name?.trim()`
- **`PAN NA`:** `!emp.pan_number?.trim()`
- **`attendance_exempt`:**
  - When `true`, `rpc_generate_unmarked_attendance_tasks` skips the employee and `rpc_get_unmarked_previous_shift_day` / `rpc_claim_yesterday_weekoff` skip self-service week-off prompts.
  - Guarded in DB by `protect_employee_sensitive_updates()` Guard 3 and `rpc_set_employee_attendance_exempt` — **only active Master Admin or Employees Admin** may mutate `attendance_exempt`.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `public.employees` | `id`, `declaration_uploaded`, `account_number`, `ifsc_code`, `account_name`, `pan_number`, `attendance_exempt`, `status` | Already fetched via `select('*, user_profiles(id)')` in `employeeService.getEmployees()` |

**Client-side state (React):**
- Local filter state in `EmployeeManagement.jsx` (`missingDocFilters`: `{ decNa, bankNa, panNa }`) — keeps Employee-directory-specific pills decoupled from global task filters.
- Toggle state & saving indicator inside `EmployeeForm.jsx` / `EmployeeFormSections.jsx` (syncs back via `fetchEmployees(false)` on toggle).

### 1e. Security & Access (RBAC)

| Operation | Master Admin | Master Editor | Employees Admin | Employees Editor | Employees Contributor | Employees Viewer |
|---|---|---|---|---|---|---|
| Use `DEC NA` / `BANK NA` / `PAN NA` filters | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ (self-only row) |
| View `ATT EXEMPT` indicator | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ / N/A |
| Toggle `attendance_exempt` (`rpc_set_employee_attendance_exempt`) | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |

- **Sphere of Influence applies?** No (Employee directory & admin exemptions are role-gated).
- **RLS / RPC guard:** `rpc_set_employee_attendance_exempt` (`SECURITY DEFINER`) + `protect_employee_sensitive_updates()` Guard 3.
- **RBAC Tooltip Sync (`rbac-documentation-sync`):** Update `src/constants/rbacCatalog.js` under `Employees List` (`admin`) and `MASTER_ROLE_ACCESS` (`admin`) to explicitly mention toggling Unmarked Attendance Exemptions (`attendance_exempt`).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options — Missing-Docs Filters (`DEC NA`, `BANK NA`, `PAN NA`)

**Option A — Pure Client-Side `BoardFilterPill` Toggles in `EmployeeManagement.jsx` (Recommended)**
- **Approach:** Add 3 `BoardFilterPill` buttons (`DEC NA`, `BANK NA`, `PAN NA`) in `MasterPageHeader`'s `expandedLeft` bar right beside `INACTIVE`, backed by pure helper predicates (`isDecMissing`, `isBankMissing`, `isPanMissing`) in a small utility or `employeeUtils.js`.
- **Pros:** Zero DB calls, instant filtering across Grid/List/Tree views, reuses standardized `BoardFilterPill`, works identically on Desktop & Mobile.
- **Cons:** Filters against already-loaded employee records (currently ~102 rows, negligible memory).
- **Complexity:** Low

**Option B — Store in `WorkspaceFilterContext` Sidebar Filter**
- **Approach:** Add boolean keys to `WorkspaceFilterContext` and render in global filter drawer.
- **Pros:** Shares global `Reset Filters` button.
- **Cons:** Pollutes global task filter context with Employee-directory-only flags; less discoverable than header pills next to `INACTIVE`.
- **Complexity:** Low-Medium

**Recommended:** **Option A** — `BoardFilterPill` toggles in `EmployeeManagement.jsx` `expandedLeft`.

### 2b. Product Options — `attendance_exempt` Toggle Placement

**Option A — Inside `EmployeeForm` (Step 2: Company Details) + `ATT EXEMPT` Badge on Cards/Rows (Recommended)**
- **Desktop & Mobile:** When editing an existing employee, Master Admins and Employees Admins see a clean toggle switch **"Exclude from Unmarked Attendance Tasks"** inside Step 2 (`Company Details`) of `EmployeeForm`, calling `setEmployeeAttendanceExempt(emp.id, nextVal)` immediately with loading/error handling. Cards and list rows display a subtle neutral badge (`ATT EXEMPT`) when `emp.attendance_exempt === true`.
- **Pros:** Safe against accidental taps on dense lists/cards; clearly grouped with employee settings; immediate visibility on cards/rows.

**Option B — Direct Inline Switch on Every Card / List Row**
- **Pros:** One-click toggle without opening Edit modal.
- **Cons:** High accidental-tap risk on mobile and clutters card action bars.

**Recommended:** **Option A** — Toggle in `EmployeeForm` Step 2 + `ATT EXEMPT` badge on cards/rows.

### 2c. Logical Options — Multi-Pill Filter Semantics (`DEC NA` + `BANK NA` + `PAN NA`)

- **Option 1 (AND — Intersection, Recommended):** Selecting `DEC NA` + `PAN NA` shows employees missing **both** Declaration AND PAN (matches standard faceted filter behavior).
- **Option 2 (OR — Union):** Selecting `DEC NA` + `PAN NA` shows employees missing **either** Declaration OR PAN.

### 2d. Trade-offs

| Dimension | Recommended Approach | Alternative |
|---|---|---|
| Security | ✅ Server-enforced RPC (`rpc_set_employee_attendance_exempt`) | N/A |
| Speed to ship | ✅ Zero DB migration needed (~2–3 hours) | Same |
| UX Safety | ✅ Toggle inside Edit form prevents accidental taps | ⚠️ Inline card toggle risks misclicks |
| Reversibility | ✅ 100% frontend-only, trivially reversible | Same |

### 2e. Rollout & Backward Compatibility
- **Feature flag required?** No.
- **Database migration required?** No (all columns & RPCs already deployed on Staging & Production).
- **Mobile app (Capacitor) impact:** Pure JS/CSS change — OTA-safe, zero breaking API changes.
- **Impact on existing users:** Existing employees and default filter state (`all off`) remain completely unchanged on load.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| `EmployeeForm` normal `Save` tries to send `attendance_exempt` in `updateEmployee()` | Non-admin Editors could hit `protect_employee_sensitive_updates` Guard 3 | Never include `attendance_exempt` in `employeeService.updateEmployee()`; mutate it ONLY via `setEmployeeAttendanceExempt()` (`rpc_set_employee_attendance_exempt`). |
| Whitespace-only strings in `pan_number` or `account_number` | False negatives on `PAN NA` / `BANK NA` | Always `.trim()` string fields in filter predicates. |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Admin forgets why an employee stopped getting unmarked attendance tasks | Operational confusion | Show a clear `ATT EXEMPT` badge on `EmployeeCard` and `EmployeeListRow`, plus helper text beneath the toggle in `EmployeeForm`. |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Adding a brand-new employee (no `id` yet) | Cannot call `rpc_set_employee_attendance_exempt` before row exists | Show toggle only when editing an existing employee (`Boolean(initialData.id)`), with a note if needed. |
| Toggle RPC fails (network or RBAC error) | UI shows wrong toggle state | Optimistic/controlled state reverts cleanly on error and surfaces the error message. |

### 3d. Testing Plan

```
[ ] TEST 1 — Missing-Docs Filter Predicates (DEC NA, BANK NA, PAN NA)
    Persona: Employees Editor / Admin / Master Admin
    Action: Toggle DEC NA, BANK NA, PAN NA individually and in combination
    Expected: Only matching employees appear across Grid/List/Tree; whitespace-only values count as missing.

[ ] TEST 2 — Attendance Exemption RBAC Guard
    Persona: Employees Editor vs Employees Admin vs Master Admin
    Action: Open EmployeeForm Step 2 on an existing employee
    Expected: Master Admin & Employees Admin see interactive toggle; Editor/Contributor/Viewer do NOT see editable toggle.

[ ] TEST 3 — Toggle Persistence & Error Rollback
    Persona: Master Admin
    Action: Toggle attendance_exempt ON → verify RPC called with (id, true); simulate RPC error → verify toggle reverts.

[ ] TEST 4 — CSS & Inline Style Audit + Build
    Action: Audit all touched CSS & JSX files, run Vitest suite and `npm run build`
    Expected: Zero inline styles, zero duplicate CSS rules, 100% test pass, clean Vite build.
```

### 3e. Rollback & Reversibility
- **Is this change reversible without data loss?** ✅ **Yes** (frontend-only; revert commit and push Capacitor OTA).

---

## Implementation Notes

**Status at implementation:** Implemented locally (frontend-only; zero DB migration required).

**Deviations from plan:**
- None. Reused existing `BoardFilterPill`, `badge-base`/`badge-info`, and `attendanceExemptionService.js`.

**Final migration name(s):**
- None (backend `employees.attendance_exempt` and `rpc_set_employee_attendance_exempt` already deployed on prod via `20261121192500_employee_attendance_exempt.sql`).
