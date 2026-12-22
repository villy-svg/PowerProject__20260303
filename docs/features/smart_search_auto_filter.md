# Smart Search & Contextual Auto-Filter — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-22
**Last Updated:** 2026-12-22
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-22 | Draft | Initial PRD & TRD created for universal contextual SearchBar auto-filtering and smart filter tokens |
| 2026-12-22 | Approved | User approved Option A (pure smart-search engine + local page state), Product Option 1 (auto-filter live without redundant dropdown on auto-filter pages), and Logic Option A (surface matching Kanban subtasks during active search) |
| 2026-12-22 | Implemented | Built `src/features/smart-search/smartSearchFilter.js`, upgraded `SearchBar` + `MasterPageHeader`/`DesktopHeader`/`MobileHeader`, wired live contextual auto-filtering across Task Boards and all 9 unlocked management pages, added unit & component tests (280/280 passing) |

---

## 0. Context & Objectives

### 0a. Core Objective
Currently, typing in `SearchBar` only opens a 12-item lookup popover and never filters the actual board, list, table, or grid underneath. Users on the Hub Task Board, Employee Records Manager, Attendance Board, Hubs Management, User Management, and other screens expect typing in the search bar to immediately narrow down the live view on screen—including multi-term and structured queries like `@raju KIA !high` on task boards or `KIA active` on Employee Records.

### 0b. Success Metrics
- **Metric 1 (Live Auto-Filter Speed):** Typing in any active page's `SearchBar` filters the visible board/list/table in **< 16 ms** (after a 180–200 ms debounce) with **0 network calls** and works identically on Desktop (`DesktopHeader`) and Mobile (`MobileHeader`).
- **Metric 2 (Contextual Multi-Token Matching):**
  - On **Task Boards** (`Hubs`, `Escalations`, `Remarks`), typing `@raju KIA !high` or `water KIA` filters visible Kanban/List/Tree tasks by assignee, hub, priority, function, stage, and text.
  - On **Employee Records Manager**, **Attendance Board**, **Hubs**, **Hub Functions**, **Users**, **Departments**, **Roles**, **Rules**, and **Tutorials**, typing filters the live records on screen using that page's domain fields (e.g., name, `emp_code`, `hub_code`, role, department, status).
- **Metric 3 (RBAC & Sphere Integrity):** Auto-filtering strictly runs *after* existing RBAC and Sphere of Influence filters (`hierarchyService.filterTasksByHierarchy`), so it can only narrow—never expand—what a user is authorized to see.

### 0c. Out of Scope
- ❌ Locked verticals (`CLIENTS`, `PARTNERS`, `VENDORS`, `DATA_MANAGER`) and locked features (`Leave Manager`, `Daily Task Board`, `Daily Task Templates`).
- ❌ Server-side full-text Postgres search or database schema changes.
- ❌ Replacing the Dashboard global jump-to-vertical dropdown behavior (Dashboard stays a global lookup across boards since there is no single table underneath).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies
**Conflict Check (`docs/features/README.md`):** Zero conflicts detected. All existing features in the Feature Index are `Implemented`; no `Draft`, `In Review`, or `Approved` features touch these files.

| Type | Name | Path |
|---|---|---|
| Component | `SearchBar` | `src/components/ui/SearchBar.jsx` |
| Component | `MasterPageHeader` | `src/components/layout/MasterPageHeader.jsx` |
| Component | `DesktopHeader` | `src/app/shells/DesktopHeader.jsx` |
| Component | `MobileHeader` | `src/app/shells/MobileHeader.jsx` |
| Component (`@prod-critical`) | `TaskController` | `src/components/tasks/TaskController.jsx` |
| Hook | `useTaskController` | `src/features/task-board/hooks/useTaskController.js` |
| Hook | `useTaskFilters` | `src/features/task-board/hooks/useTaskFilters.js` |
| Page | `EmployeeManagement` | `src/verticals/Employees/EmployeeManagement.jsx` |
| Page | `EmployeeAttendanceBoard` | `src/verticals/Employees/EmployeeAttendanceBoard.jsx` |
| Page | `HubManagement` | `src/verticals/ChargingHubs/HubManagement.jsx` |
| Page | `HubFunctionManagement` | `src/verticals/ChargingHubs/HubFunctionManagement.jsx` |
| Page | `UserManagement` | `src/components/users/UserManagement.jsx` |
| Page | `DepartmentManagement` | `src/verticals/Employees/DepartmentManagement.jsx` |
| Page | `EmployeeRoleManagement` | `src/verticals/Employees/EmployeeRoleManagement.jsx` |
| Page | `RuleManagement` | `src/verticals/Employees/RuleManagement.jsx` |
| Page | `TutorialHub` | `src/features/tutorials/TutorialHub.jsx` |
| Context | `AppNavigationContext` | `src/app/contexts/AppNavigationContext.jsx` |

### 1b. Product Dependencies (Current User Flow)
**Current flow:**
1. User opens any vertical board or management page (e.g., Hub Task Board, Employee Records Manager, Hubs Management).
2. User types into the header `SearchBar`.
3. A popover dropdown appears with at most 12 substring matches; the actual board/list below remains unfiltered. On several management pages (`HubManagement`, `HubFunctionManagement`, `UserManagement`, `DepartmentManagement`, `EmployeeRoleManagement`, `RuleManagement`), `searchRecords` is not even passed, so `SearchBar` falls back to searching *tasks* instead of the page's own records.

**Pain point / gap:**
- Users expect typing in a page's search bar to filter the page itself (e.g., filter employees on Employee Records, filter hubs on Hubs Management, filter tasks by hub/assignee/priority on Hub Task Board).
- On management pages that didn't pass `searchRecords`, typing in the header search bar shows unrelated task results instead of the page's records.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1 (Sphere & Vertical Isolation):** On task boards, `useTaskFilters` enforces vertical ID matching, `task_board` segment matching, Kanban hierarchy/drill-down, and `hierarchyService.filterTasksByHierarchy`. Search auto-filtering MUST apply as an additional narrowing predicate on top of those filtered tasks.
- **Rule 2 (Board Reset on Navigation):** Switching verticals/boards (`activeVertical` change) must reset the active search query so a filter typed on Employees does not leave Hubs empty.
- **Rule 3 (Multi-Term AND Semantics):** Typing `raju KIA` must require *both* `raju` and `KIA` to match (across any relevant field of the task or record), rather than looking for the literal contiguous substring `"raju kia"`.
- **Rule 4 (Smart Token Semantics):**
  - `@name` → matches assignee (on tasks) or employee/user name/code (on employee/user/attendance pages)
  - `!urgent` / `!high` / `!medium` / `!low` → matches task `priority` (or remark grade on Remarks Manager)
  - `#tag` → matches hub code, function, department code, role code, or category
  - `key:value` (optional power-user syntax like `hub:KIA`, `city:Bangalore`, `status:active`, `stage:review`) → matches that specific attribute.

### 1d. Data & State Dependencies
No Supabase schema changes or new queries. All filtering operates on already-fetched client-side state (`tasks`, `employees`, `hubs`, `functions`, `users`, `departments`, `roles`, `rules`, `tutorials`).

**Client-side state (React):**
- [x] `SearchBar.jsx`: emits `onQueryChange(query)` (debounced ~180 ms, immediate on clear `×`) and displays compact parsed token pills when smart tokens (`@`, `!`, `#`, `key:val`) are active.
- [x] `MasterPageHeader.jsx` → `DesktopHeader.jsx` & `MobileHeader.jsx`: forwards `searchQuery` / `onSearchQueryChange` / `autoFilterMode` cleanly.
- [x] Each consuming page holds a simple `const [searchQuery, setSearchQuery] = useState('')` (or in `useTaskController` for all task boards) and applies `filterBySmartSearch(items, searchQuery, context)` in its existing `useMemo` filter pipeline.

### 1e. Security & Access (RBAC)

| Operation | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| READ / Auto-Filter visible items | ✅ | ✅ | ✅ | ✅ |
| CREATE / UPDATE / DELETE | Unchanged | Unchanged | Unchanged | Unchanged |

**Sphere of Influence applies?** Yes — strictly preserved because smart search only filters the already-authorized dataset.
**RLS policy function used:** Unchanged (`get_user_permission_level(vertical_id)`).
**Vertical(s) affected:** All unlocked verticals (`CHARGING_HUBS`, `EMPLOYEES`, `BILLING` where applicable, `SYSTEM CONFIGURATION` / `UserManagement`, `Tutorials`).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options

**Option A — Shared Pure Smart-Search Engine (`src/features/smart-search/`) + `onQueryChange` Prop on `SearchBar` *(Recommended)***
- **Approach:**
  1. Create `src/features/smart-search/smartSearchFilter.js` with `parseSmartSearchQuery(query)`, `matchesTaskSmartSearch(task, parsed)`, and `matchesRecordSmartSearch(record, parsed)`.
  2. Enhance `SearchBar.jsx` with `onQueryChange` (debounced live filter callback), active filter token indicators, and a `disableDropdown` / `autoFilterOnly` option (or hybrid: keep dropdown for quick-jump while ALSO filtering the board underneath!).
  3. Wire `MasterPageHeader` → `DesktopHeader` & `MobileHeader` to pass `onSearchQueryChange` automatically.
  4. Wire every unlocked page:
     - `TaskController` / `useTaskFilters` (covers Hubs Task Board, Escalations, Remarks Manager)
     - `EmployeeManagement` (filters `employees` live)
     - `EmployeeAttendanceBoard` (filters attendance rows/cards live)
     - `HubManagement` & `HubFunctionManagement` (filters hubs & functions live + passes `searchRecords`)
     - `UserManagement`, `DepartmentManagement`, `EmployeeRoleManagement`, `RuleManagement`, `TutorialHub` (filters each page's records live + passes `searchRecords`).
- **Pros:** Zero global state bloat, zero re-render storms (each page owns its local `searchQuery`), works identically on Desktop & Mobile, 100% pure/testable engine.
- **Cons:** Touches ~10 page components to wire `searchQuery` into their `useMemo` lists (each edit is small, ~6–10 lines).
- **Complexity:** Medium
- **Estimated effort:** 3–4 hours

**Option B — Global Search Query in `AppNavigationContext`**
- **Approach:** Store `globalSearchQuery` in `AppNavigationContext` so pages read it without passing `onSearchQueryChange` through `MasterPageHeader`.
- **Pros:** Fewer props through `MasterPageHeader`.
- **Cons:** Violates `development-best-practices` §11 (*"Context API Performance: React Context triggers a re-render on ALL consumers when the value changes. Never put active typing into a broad context"*).
- **Complexity:** Low–Medium (with performance risk)
- **Estimated effort:** 2–3 hours

**Recommended:** **Option A** — avoids Context re-render storms on every keystroke while keeping every page cleanly decoupled and unit-testable.

---

### 2b. Product Options (Dropdown Behavior When Auto-Filtering)

**Product Option 1 — Auto-Filter Board Live + Hide Redundant Dropdown on Auto-Filter Pages *(Recommended)***
- **Desktop & Mobile:** When a page wires `onSearchQueryChange` (Task Boards, Employee Records, Hubs, Attendance, Users, etc.), typing in the search bar **directly filters the cards/rows/table on screen** with an inline match count / active token pill (`@raju`, `KIA`, `!high`) and a `×` clear button—no floating dropdown covering up the newly filtered cards!
- On the **Dashboard** (where there is no single list below), `SearchBar` keeps its global quick-jump dropdown as before.

**Product Option 2 — Auto-Filter Board Live AND Keep the Floating Dropdown Open**
- **Desktop & Mobile:** Typing filters the board underneath AND still opens the 12-item popover dropdown on top of the board.
- **Trade-off:** On smaller laptops and phones, the floating dropdown covers the very cards that were just auto-filtered.

---

### 2c. Logical Options (Kanban Hierarchy Behavior When Searching Tasks)

**Option A — Flatten / Surface Matching Subtasks During Active Search *(Recommended)***
- **How it works:** Normally in Kanban view (`drillDownId === null`), child subtasks are hidden under their parent task. When the user types a search query (e.g., `KIA`), if a child hub task matches `KIA` (even if its `MULTI` parent doesn't mention `KIA`), surface matching tasks cleanly so users never think a task is missing! When the search query is cleared, normal Kanban hierarchy view immediately restores.
- **Security:** Still strictly post-Sphere-of-Influence (`hierarchyFilteredTasks`), so unauthorized tasks are never shown.

**Option B — Strictly Filter Only Current Hierarchy Level**
- **How it works:** Only filters root tasks in Kanban when not drilled down.
- **Risk:** Typing `KIA` on a board with `MULTI` parent tasks would hide all `KIA` child tasks unless the user drilled into the parent first!

**Recommended:** **Option A** — makes searching by hub code (`KIA`, `TSR`) or assignee (`@raju`) actually find child hub tasks on the Kanban board.

---

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Recommended (Option A + Product 1 + Logic A) | Alternative (Context + Keep Dropdown) |
|---|---|---|
| Performance | ✅ Local state, zero app-wide re-renders | ⚠️ Context re-renders entire shell on every keystroke |
| Mobile UX | ✅ Filtered cards immediately visible (no dropdown covering them) | ⚠️ Popover blocks screen on 375px phones |
| Multi-Hub Discoverability | ✅ Surfaces matching child hub tasks (e.g. `KIA`) | ❌ Misses child tasks under `MULTI` parents |
| Reversibility | ✅ 100% frontend-only, zero DB changes | ✅ Same |

---

### 2e. Rollout & Backward Compatibility
- **Feature flag required?** No (purely additive enhancement to existing search bars).
- **Database migration required?** No.
- **Mobile app (Capacitor) impact:** Backward-compatible; delivered via standard OTA push.
- **Impact on existing users:** Search bars become dramatically more useful—live-filtering every unlocked board and management view while preserving Dashboard global search.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Stale search query persisting when switching boards/verticals | User navigates from Employees to Hubs and sees "0 results" | Reset `searchQuery` on `activeVertical` change inside `SearchBar` and consuming controllers. |
| Regression in existing `MobileHeader.test.jsx` / `SearchBar.test.jsx` | Existing tests expect dropdown actions (`Go to Card`, `Edit Record`) when `onSearchQueryChange` is NOT passed | Keep `SearchBar` 100% backward-compatible: dropdown mode remains active whenever `onQueryChange` is omitted (or `showDropdownWithAutoFilter` is enabled). |
| Case/null crashes on records with missing optional fields (`hub_code: null`, `assigned_to: undefined`) | Runtime crash while typing | Coerce every field safely via `String(val ?? '').toLowerCase()` inside `smartSearchFilter.js`. |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| User forgets a search filter is active and thinks records are missing | Confusion about missing tasks/employees | Show a clear active-filter indicator (highlighted border + `×` clear button + compact result count / token badges) and an empty-state message *"No matches for '...'"*. |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Task has `assigned_to` UUIDs but display names are in `assigneeNames` / `assigneeDetails` | `@raju` wouldn't match if only UUIDs are checked | Match `@name` against `assigneeNames`, `assigneeDetails[].full_name`, `assigned_to_names`, AND `employees` lookup map when available. |
| Multi-hub task has hubs in `hubData` array or `hub_code` string | `KIA` might miss if only `task.hub_code` is checked | Check `task.hub_code`, `task.hubName`, `task.hubData[].hub_code`, `task.hubData[].name`, `task.city`, and `task.text`. |
| Search query has only whitespace `"   "` | Treated as active filter | Trim before parsing; empty/whitespace query returns unfiltered list immediately. |

### 3d. Testing Plan

```
[ ] TEST 1 — Hub Task Board smart auto-filter
    Persona: Admin / Editor on Hubs Task Board
    Action: Type "@raju KIA !high" in the search bar
    Expected: Board live-filters to tasks matching Raju + KIA + High priority (including child KIA tasks under MULTI parents). Clearing × restores full board.

[ ] TEST 2 — Employee Records Manager auto-filter
    Persona: Admin on Employee Records Manager
    Action: Type "KIA active" or "@raju" in the search bar
    Expected: Employee cards/table live-filter to matching employees; works on both desktop and mobile.

[ ] TEST 3 — Hubs, Functions, Attendance, Users, Departments, Roles, Rules, Tutorials
    Persona: Admin
    Action: Type a name/code in SearchBar on each page
    Expected: Each page live-filters its own contextual records (never falls back to unrelated tasks).

[ ] TEST 4 — RBAC / Sphere of Influence boundary
    Persona: Contributor / Viewer with seniority <= 6
    Action: Search for another team's task title or assignee
    Expected: Zero unauthorized tasks appear.

[ ] TEST 5 — Board switch reset & Dashboard preservation
    Action: Type query on Employees, switch to Hubs, then switch to Dashboard
    Expected: Query resets on navigation; Dashboard keeps global dropdown lookup.
```

### 3e. Rollback & Reversibility
**Is this change reversible without data loss?** ✅ **Yes** (frontend-only, zero DB migrations). Revert commit and deploy / OTA push.

---

## Implementation Notes

**Status at implementation:** `Implemented` (2026-12-22)

**Deviations from plan:**
- None. Followed Option A + Product Option 1 + Logic Option A across all unlocked boards and management pages.

**Final migration name(s):** None

**Unexpected discoveries:**
- Upgrading `SearchBar`'s dropdown fallback to also use `matchesTaskSmartSearch` / `matchesRecordSmartSearch` gave Dashboard global search smart-token support (`@name`, `KIA`, `!high`) for free while keeping 100% backward compatibility with existing dropdown tests.
