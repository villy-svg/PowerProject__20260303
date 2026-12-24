# Attendance Board Download — PRD & TRD

**Status:** `Implemented`

**Date Created:** 2026-12-22
**Last Updated:** 2026-12-24
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-22 | Draft | Initial PRD/TRD created for Attendance Board download feature |
| 2026-12-22 | Approved | User approved Option C (2-sheet `.xlsx`), RBAC Option A (all board roles), Desktop Placement 1 (Row 3 icon button next to Refresh), and Mobile Option 1 (Desktop-only) |
| 2026-12-22 | Implemented | Implemented two-sheet `.xlsx` exporter, desktop Row 3 icon button, RBAC catalog sync, and Vitest test suite |
| 2026-12-24 | Updated | Added GPS coordinates & Haversine hub distance to `Detailed Log`, new 3rd sheet `Large Distance (>1000m)` (8 columns, separate Log In / Log Out rows), Download Confirmation Modal, non-blocking background export manager + global floating toast, and raised shared large-distance threshold from 50m to 1000m |

---

## 0. Context & Objectives

### 0a. Core Objective
Managers, HR, and payroll teams currently have no way to export attendance records from the Attendance Board for offline reporting, payroll reconciliation, or sharing with leadership. Adding a download button lets authorized users export the Attendance Board data for their selected date range and filters directly to a spreadsheet in one click.

### 0b. Success Metrics
- **Metric 1 (Export Completeness & Accuracy):** Exported spreadsheet includes 100% of employees in the active RBAC-scoped and filtered pool (not truncated by the 50-row UI pagination) across every date in the active `startDate`–`endDate` range, with exact status/shift parity against `AttendanceGrid`.
- **Metric 2 (RBAC Enforcement):** Users can only download attendance data for employees within their authorized scope (Admin/Editor: org-wide; Contributor: downward reporting tree; Viewer: self-only — all board roles via RBAC Option A).
- **Metric 3 (Performance & Bundle Impact):** Export generation for 200 employees × 31 days completes in under 1.5 seconds client-side using lazy-loaded `exceljs` with zero impact on initial page load bundle size.

### 0c. Out of Scope
- ❌ Bulk attendance CSV/XLSX **import** or template upload (attendance edits remain gated through the Maker-Checker workflow).
- ❌ Server-side scheduled email reports or automated payroll pushes.
- ❌ Adding native Capacitor plugins (`@capacitor/filesystem`, `@capacitor/share`) that would require a new Android APK build.
- ✅ *(Updated 2026-12-24)* Raw GPS coordinates and Haversine distances from hub are now fetched **on demand** only when a user confirms an export (still excluded from normal `useAttendanceBoard` browsing state to keep page loads lean).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

| Type | Name | Path |
|---|---|---|
| Component | `EmployeeAttendanceBoard` | `src/verticals/Employees/EmployeeAttendanceBoard.jsx` |
| Component | `AttendanceBoardHeader` | `src/verticals/Employees/attendance/components/AttendanceBoardHeader.jsx` |
| Component | `AttendanceMobileBar` | `src/verticals/Employees/attendance/components/AttendanceMobileBar.jsx` |
| Component | `AttendanceGrid` | `src/verticals/Employees/attendance/AttendanceGrid.jsx` |
| Component | `CSVDownloadButton` | `src/components/ui/CSVDownloadButton.jsx` |
| Component | `Icons` | `src/components/ui/Icons.jsx` (`IconDownload` added for the icon-only Download button) |
| Stylesheet | `EmployeeAttendanceBoard.css` | `src/verticals/Employees/EmployeeAttendanceBoard.css` |
| Hook | `useAttendanceBoard` | `src/hooks/useAttendanceBoard.js` |
| Service | `attendanceService` | `src/services/employees/attendanceService.js` |
| Service | `unmarkedAttendanceTaskService` | `src/services/employees/unmarkedAttendanceTaskService.js` (`hasAttendanceBoardEditorAccess`) |
| Utility | `attendanceStatusMeta` | `src/verticals/Employees/attendance/utils/attendanceStatusMeta.js` |
| Utility | `attendanceDateUtils` | `src/verticals/Employees/attendance/utils/attendanceDateUtils.js` |
| Utility | `attendanceHubUtils` | `src/verticals/Employees/attendance/utils/attendanceHubUtils.js` |
| Route | `ContentRouter` | Mounted under `EMPLOYEES` vertical → `EmployeeAttendanceBoard` |

**Other technical notes:**
- `exceljs` (`^4.4.0`) is already installed in `package.json` and lazy-loaded via `await import('exceljs')` inside `CSVDownloadButton.jsx`.
- No `Draft`, `In Review`, or `Approved` features in `docs/features/README.md` conflict with this feature.
- `CSVDownloadButton.jsx` currently supports single-sheet `csv` and `xlsx` exports with flat `headers[]` and row objects, using browser `Blob` + `<a download>`. It does not natively support multi-sheet workbooks or per-cell status color styling without either extending it or building a dedicated export utility (`attendanceExportUtils.js`).

### 1b. Product Dependencies (Current User Flow)

**Current flow:**
1. User navigates to **Employees → Attendance Board**.
2. On Desktop, `AttendanceBoardHeader` renders Row 3 with `DatePicker` + `Apply` and `By Hub` pill on the left, and `+ Multi`, `Approvals`, `Refresh` (icon-only), and `RBACManageButton` on the right. Row 4 (expanded `MENU`) holds the Hub filter dropdown, Quick Date Presets (`This Week`, `14 Days`, `This Month`, `Last Month`), Pagination (`Page X`), and `AttendanceLegend`.
3. `EmployeeAttendanceBoard` loads all RBAC-scoped employees (`allEmployees`) and all attendance + approved schedule records for `startDate`–`endDate` via `useAttendanceBoard`.
4. `AttendanceGrid` renders 50 employees per page (`desktopFilteredEmployees`) across `dateRange`.
5. For Editor+ users, column headers for dates ≥2 days old offer a "Copy Unmarked" clipboard button (`handleCopyUnmarked`).

**Pain point / gap:**
- There is no way to export the grid or attendance log to Excel/CSV. Users needing monthly attendance sheets for payroll or ops review must manually transcribe or screenshot paginated tables.

### 1c. Logical Dependencies (Current Business Rules)

- **Rule 1 (Cell Precedence in `getCellData`):** Live `daily_attendances` record takes priority (if `first_login_time`, non-`absent` status, `marked_source`, `marked_by`, or `approved_by` is present), falling back to approved schedule (`is_scheduled_only: true`), and finally `null` ("Not Marked").
- **Rule 2 (Employment Window Bounds):** Dates before an employee's joining date (`isBeforeJoiningDate`) or after their exit date (`isAfterExitDate`) are out-of-window and rendered as `—` (unless a legacy pending edit/record exists).
- **Rule 3 (Tracked Statuses Only):** `fetchAllEmployeesForAttendanceSearch` only loads employees whose status has `tracks_attendance = true` in `employee_status_definitions`.
- **Rule 4 (Non-Native / Multi-Hub Shifts):** An employee may check in at a hub other than their primary hub (`worked_hub_ids` resolved via `resolveNonNativeShiftHub` + `hubMap`).
- **Rule 5 (IST Date Boundaries):** All dates use `YYYY-MM-DD` strings in IST (`toISTDateString`) without UTC shifts.
- **Rule 6 (Pagination vs Full Pool):** `desktopOrderedPool` holds all filtered & sorted employees (respecting `selectedHubId` and `groupByHub`), while `desktopFilteredEmployees` slices 50 rows for UI rendering.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `employees` | `id`, `full_name`, `emp_code`, `status`, `hire_date`, `doj`, `exit_date`, `rejoin_date`, `hub_id`, `department_id` | `hub_id → hubs.id`, `department_id → departments.id` |
| `daily_attendances` | `id`, `employee_id`, `shift_date`, `attendance_status`, `shift_type`, `first_login_time`, `logout_time`, `marked_source`, `marked_by`, `approved_by`, `updated_at`, `session_logs_data` (parsed into `worked_hub_ids`) | `employee_id → employees.id` |
| `attendance_edit_requests` | `id`, `request_status` (aggregated into `has_pending_edit`) | `attendance_id → daily_attendances.id` |
| `hubs` | `id`, `name`, `hub_code`, `city` | Referenced by `employees.hub_id` and `worked_hub_ids` |
| `departments` | `id`, `name`, `dept_code` | Referenced by `employees.department_id` |

*No new database tables, columns, views, or RPCs are required — all data is already loaded in `useAttendanceBoard`.*

**Client-side state (React):**
- [x] `useState` / `useMemo` in: `EmployeeAttendanceBoard.jsx` (`selectedHubId`, `groupByHub`, `searchedEmployee`, `desktopOrderedPool`, `copySourceEmployees`)
- [ ] React Context: `useLayoutShell` (read-only for `shellType`)
- [x] Custom hook: `useAttendanceBoard.js` (`allEmployees`, `hubMap`, `dateRange`, `startDate`, `endDate`, `getCellData`, `isLoading`)

### 1e. Security & Access (RBAC)

| Operation | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| READ (View Board) | ✅ Org-wide | ✅ Org-wide | ✅ Downward reporting tree | ✅ Self only |
| CREATE (Suggest Edit / Multi-Day) | ✅ | ✅ | ✅ | ❌ |
| UPDATE (Approve / Reject) | ✅ | ✅ | ❌ | ❌ |
| DELETE | ❌ (N/A on board) | ❌ | ❌ | ❌ |
| **DOWNLOAD (Approved)** | ✅ Org-wide | ✅ Org-wide | ✅ Downward reporting tree | ✅ Self only |

**Sphere of Influence applies?** Yes (RBAC-based tree scoping in `useAttendanceBoard.js` — seniority threshold was previously removed).
- Global non-viewer roles (`master_*` except `master_viewer`) and `EMPLOYEES` Admin/Editor see all attendance-tracked employees.
- `EMPLOYEES` Contributor sees self + downward reporting tree (`user.reporteeEmployeeIds`).
- `EMPLOYEES` Viewer / `master_viewer` sees self only (`user.employeeId`).

**RLS policy function used:** `get_user_permission_level('EMPLOYEES')` (already enforced on `daily_attendances` and `employees` reads; no new queries are introduced).
**Vertical(s) affected:** `EMPLOYEES` (`canAccessEmployeeAttendanceBoard`).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options (Export Format & Architecture)

**Option A — Single-Sheet Matrix Grid `.xlsx` (Mirroring the Board)**
- **Approach:** Create a pure utility `src/verticals/Employees/attendance/utils/attendanceExportUtils.js` that builds an `.xlsx` workbook via lazy-loaded `exceljs` (or wraps `CSVDownloadButton` with dynamic columns). Rows = employees (`Emp Code`, `Employee Name`, `Hub`, `Department`), columns = each date in `dateRange` (formatted e.g. `16 Dec (Wed)`) containing concise status codes (`P (Day)`, `P (Night)`, `WO`, `L`, `ABS`, `X`, `XX`, `NULL`, `—` for out-of-window), followed by summary total columns (`Present`, `Week-Off`, `Leave`, `Absent`, `Unmarked`).
- **Pros:** Matches the exact mental model of the Attendance Board; immediately ready for HR/payroll monthly review; fast and clean; supports frozen header/employee columns and subtle color fills.
- **Cons:** Does not include per-day Check-In / Check-Out timestamps or worked-hub breakdown inside each cell without making cells cluttered.
- **Complexity:** Low–Medium
- **Estimated effort:** 2–3 hours

**Option B — Flat Log `.xlsx` / `.csv` (One Row per Employee × Date)**
- **Approach:** Use existing `CSVDownloadButton` directly with fixed columns: `Emp Code`, `Employee Name`, `Primary Hub`, `Department`, `Date`, `Status`, `Shift Type`, `Worked Hub(s)`, `Check-In (IST)`, `Check-Out (IST)`, `Pending Edit`.
- **Pros:** Reuses `CSVDownloadButton` with minimal new code; ideal for Excel Pivot Tables, BI tools, and automated payroll ingestion; captures Check-In/Check-Out timestamps and non-native hubs cleanly.
- **Cons:** Harder for managers to visually scan at a glance compared to a calendar grid (200 employees × 31 days = 6,200 rows).
- **Complexity:** Low
- **Estimated effort:** 1–2 hours

**Option C — Two-Sheet `.xlsx` Workbook (Matrix Summary + Detailed Log)**
- **Approach:** Build a dedicated `attendanceExportUtils.js` using lazy-loaded `exceljs` that generates a single `.xlsx` file with two tabs:
  - **Sheet 1 (`Attendance Matrix`):** Employee rows × Date columns + summary count columns (`Present`, `WO`, `Leave`, `Absent`, `Unmarked`), matching the visual board.
  - **Sheet 2 (`Detailed Log`):** Flat per-day log with `Check-In`, `Check-Out`, `Shift Type`, `Worked Hub(s)`, and `Pending Edit`.
- **Pros:** Best of both worlds in one click — visual calendar grid for HR/managers AND normalized tabular data with timestamps for payroll/pivots. Zero extra UI complexity (still one button).
- **Cons:** Slightly larger `.xlsx` file size for very wide date ranges (still < 1MB and < 1.5s for 200 employees × 31 days); does not reuse `CSVDownloadButton` directly (shares the same lazy `exceljs` + `Blob` download pattern).
- **Complexity:** Medium
- **Estimated effort:** 3–4 hours

**Recommended:** **Option C (Two-Sheet `.xlsx` Workbook)** — gives both visual grid readability and full check-in/check-out auditability in a single click without adding format-picker UI clutter. *(Option A is a strong simpler alternative if timestamps aren't needed.)*

---

### 2b. Product Options (UI/UX)

**Desktop View (`DesktopLayout` — ≥1024px):**
- **Placement Option 1 (Recommended — Row 3 Header Icon Button):** Place a compact 36px icon-only Download button (with `IconDownload` and tooltip `"Download attendance (.xlsx)"`) in `AttendanceBoardHeader` `rightActions`, immediately beside the icon-only `Refresh` button. Matches the compact 11"/13" laptop header budget (avoiding row wrapping) while keeping 1-click discoverability. Disabled while `isBoardLoading` or when `exportEmployees.length === 0` or `dateRange.length === 0`.
- **Placement Option 2 (Row 3 Text Button `Export`):** Place a labeled `Export` button with `master-action-btn` class in `rightActions` (matching `master-header-system` §4). More explicit label, slightly wider on 11"/13" laptops.
- **Placement Option 3 (Row 4 Expanded Menu):** Place the button inside the `MENU` drawer next to Hub Filter & Presets. Keeps Row 3 minimal, but hides the action behind an extra click.

**Mobile View (`MobileLayout` — `<1024px`):**
- **Option 1 (Recommended — Desktop-only for v1):** Do not render the download button in `AttendanceMobileBar`. Capacitor Android WebView does not natively handle `<a download>` Blob URLs without `@capacitor/filesystem` + `@capacitor/share` (not installed, requires APK rebuild). Aligns with `adaptive-ui-strategy` (heavy reporting/exports belong on Desktop; Mobile is focused quick action).
- **Option 2 (Mobile Web only, hidden on Capacitor Native):** Render a compact download icon in `AttendanceMobileBar` only when `!Capacitor.isNativePlatform()`. Works in mobile browsers while avoiding broken taps inside the Android APK.

**Entry point to this feature:**
- Existing **Employees → Attendance Board** view (no new route or sidebar item).
- Hidden when `viewMode === 'pending-requests'` (just like `+ Multi`, `Approvals`, and `Refresh`).

---

### 2c. Logical Options (Data Scope & Role Gating)

**Scope of Exported Rows:**
- **Option A (Recommended — Respect Active Filters, Ignore Pagination):** Export `copySourceEmployees` (which equals `[searchedEmployee]` if an employee is searched, otherwise `desktopOrderedPool` — i.e., all employees matching the active Hub filter and `By Hub` sort order, across all pages) for the currently applied `startDate`–`endDate`. Filename reflects range and optional hub filter, e.g. `attendance_2026-12-01_to_2026-12-31.xlsx` (or `attendance_BLR01_2026-12-01_to_2026-12-31.xlsx`).
- **Option B (Always All Loaded Employees):** Ignore Hub filter and search, always export `allEmployees`. Risk: surprises managers who filtered to a specific hub expecting a hub-only report.

**RBAC Visibility of the Download Button:**
- **Option A — All Board Roles (Scoped by existing RBAC):** Any user with `canAccessEmployeeAttendanceBoard` can download the data they are already allowed to view (Admin/Editor = org-wide, Contributor = their team, Viewer = self only).
- **Option B — Contributor+ Only (Hide from Viewers):** Show when `canSuggestEdit || canApprove` (Contributors, Editors, Admins).
- **Option C — Editor & Admin Only:** Show only when `canApprove` (or `hasAttendanceBoardEditorAccess(user)`, matching the Copy Unmarked button).

**Recommended:** **Scope Option A** (respect active filters, ignore pagination) and **RBAC Option A** (all board roles scoped by existing RBAC).

---

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Recommended (Option C: 2-Sheet `.xlsx` + Desktop Row 3 Icon + Filtered Pool) | Alternative (Option B: Flat CSV/XLSX via `CSVDownloadButton`) |
|---|---|---|
| Security | ✅ 100% bounded by existing RLS & RBAC employee scoping; zero new queries | ✅ Same |
| Speed to ship | ⚠️ Slightly more formatting/test code (3–4 hrs) | ✅ Fastest (1–2 hrs) |
| Usability (HR & Payroll) | ✅ Visual grid + timestamped log in one file | ⚠️ Raw flat rows only; hard to read visually |
| Scalability | ✅ Client-side `exceljs` handles 500 emp × 31 days smoothly | ✅ Same |
| Reversibility | ✅ Pure frontend addition; instant revert | ✅ Same |
| Maintenance burden | ✅ Single isolated utility + unit tests; reuses `attendanceStatusMeta` & `attendanceDateUtils` | ✅ Very low |

**Summary of recommendation:** Build a modular `attendanceExportUtils.js` utility + thin `AttendanceDownloadButton` (or header action) that exports the currently filtered employee pool and date range to a formatted `.xlsx` file on Desktop, with zero backend/DB changes and zero impact on the Capacitor Android app.

---

### 2e. Rollout & Backward Compatibility

**Feature flag required?** No — purely additive read-only export action on an existing board.

**Database migration required?** No — zero schema or RLS changes.

**Mobile app (Capacitor) impact:**
- Does this break older cached app versions? **No**
- OTA push required after deployment? **No** (if Desktop-only; harmless if included in next normal OTA)

**Impact on existing users:**
- Does any existing record, flow, or behavior change for currently active users? **No** — purely adds a download control without altering board queries, cell interactions, or approval flows.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Large date ranges (e.g., 365 days × 200 employees) creating huge Excel workbooks or UI freeze | Browser tab stutters or slows down during `writeBuffer()` | Guard with loading/disabled state (`isExporting`), lazy-load `exceljs`, and keep cell formatting lightweight (avoid per-cell style object duplication where unnecessary). |
| Formula injection (`=`, `+`, `-`, `@` prefix in employee names or hub names) | Security risk when opened in Excel | Sanitize string cells in `attendanceExportUtils.js` (or ensure ExcelJS writes explicit string values safely; neutralize leading `=`, `+`, `-`, `@` if needed). |
| Capacitor Android WebView `<a download>` failure | Silent no-op if exposed in native APK | Keep download button Desktop-only (or guard with `!Capacitor.isNativePlatform()`). |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| User thinks export only includes the 50 rows on Page 1 | Confusion or repeated page-by-page downloads | Show clear tooltip (e.g., `"Download all 142 filtered employees (.xlsx)"`) so users know pagination is bypassed. |
| Header crowding on 11"/13" laptop viewports | Row 3 wraps awkwardly | Use a compact 36px icon-only button matching the existing `Refresh` button (`attendance-board__refresh-btn`), or verify wrap behavior at 1280px/1024px. |
| User clicks Download while board data is still loading | Incomplete or empty spreadsheet | Disable the download button whenever `isBoardLoading || isExporting || exportEmployees.length === 0 || dateRange.length === 0`. |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Pre-joining or post-exit dates | Exporting `"Not Marked"` for days before joining or after exit inflates unmarked counts | Use `isBeforeJoiningDate` / `isAfterExitDate` (matching `AttendanceGrid`) and output `—` (excluded from `Unmarked` summary count). |
| Scheduled-only cells (`is_scheduled_only: true`) | Unclear if status was scheduled vs actually logged | Export status label cleanly (and optionally mark source as `Scheduled` in Detailed Log sheet). |
| Non-native / multi-hub shift | Primary hub differs from worked hub(s) | Include `Primary Hub` on Employee row and `Worked Hub(s)` (resolved via `hubMap`) in Detailed Log (and optional `(HUB_CODE)` suffix or note if desired). |
| Employee search active (`searchedEmployee`) | Exporting all employees when user specifically searched for 1 employee | Export `copySourceEmployees` (exports that 1 employee when search filter is active, or all filtered employees when cleared). |
| Empty board (0 employees or empty date range) | Crashes or downloads empty broken workbook | Disable download button when no employees or dates are present; guard utility to return safely. |
| Pending edit on a cell | Manager may not realize a cell has an unapproved edit | Flag `Pending Edit = Yes` in Detailed Log (and/or `*` indicator in Matrix if desired). |

### 3d. Testing Plan

**Pre-deployment checklist (Automated Vitest + React Testing Library + Manual Viewport):**

```
[ ] TEST 1 — Export utility produces accurate Matrix & Detailed Log rows
    Persona: Unit test (attendanceExportUtils.test.js)
    Action: Pass mock employees (including pre-join, post-exit, present day/night, week-off, leave, absent, no-show, unmarked, pending edit, non-native hub) and a 5-day dateRange
    Expected: Matrix rows match AttendanceGrid statuses, out-of-window cells output '—' and are excluded from Unmarked totals, summary counts sum correctly, Detailed Log includes formatted IST check-in/out times and worked hubs.

[ ] TEST 2 — Active Hub filter & Search filter respected; Pagination ignored
    Persona: Unit/Component test
    Action: Load 60 employees (2 pages), filter by Hub A (55 employees) and trigger download
    Expected: All 55 Hub A employees are passed to export (not just 50 on Page 1); when single employee search is active, only that 1 employee is exported.

[ ] TEST 3 — RBAC visibility guard
    Persona: Viewer / Contributor / Editor / Admin (per chosen RBAC option)
    Action: Render EmployeeAttendanceBoard / AttendanceBoardHeader with each role's permissions
    Expected: Download button is rendered only for authorized roles and absent for restricted roles.

[ ] TEST 4 — Empty & Loading states
    Persona: Editor/Admin
    Action: Render with isBoardLoading=true or 0 employees
    Expected: Download button is disabled and clicking it does not trigger Excel generation.

[ ] TEST 5 — Error state
    Persona: Editor/Admin
    Action: Mock ExcelJS writeBuffer() to reject
    Expected: Error is caught gracefully, loading spinner resets, and user receives a clear error feedback without crashing the board.

[ ] TEST 6 — Desktop vs Mobile viewport
    Action: Inspect at 1280px/1440px (Desktop) and 375px (Mobile)
    Expected: Desktop Row 3 header stays clean without jagged wrapping; Mobile bar stays uncluttered and does not expose broken native downloads.
```

### 3e. Rollback & Reversibility

**Is this change reversible without data loss?** ✅ Yes

**Rollback procedure:**
1. Revert the frontend commit(s).
2. Redeploy web build (no DB migration or Edge Function changes involved).

---

## Implementation Notes

**Status at implementation:** Implemented (2026-12-22)

**Deviations from plan:**
- None — implemented exact approved strategy: Option C (two-sheet `.xlsx` with `Attendance Matrix` + `Detailed Log`), RBAC Option A (all board roles scoped by existing RBAC), Desktop Placement 1 (compact 36px icon-only button in Row 3 `rightActions` next to Refresh), and Mobile Option 1 (Desktop-only).

**Final migration name(s):**
- N/A (no database migration)

**Unexpected discoveries:**
- Added `IconDownload` to `src/components/ui/Icons.jsx` (previously only `IconUpload` existed) and synced `src/constants/rbacCatalog.js` Attendance Board role tooltips.

**Follow-up items / future iterations:**
- Optional future mobile export if `@capacitor/filesystem` + `@capacitor/share` are added in a future native APK release.
