# Magic Task Creator — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-22
**Last Updated:** 2026-12-22
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-22 | Draft | Initial PRD & TRD created for Magic Task Creator |
| 2026-12-22 | Approved | User approved Option C (client-side parser), Product Option 1 (Desktop inline bar below header) + Mobile placement inside the `+ Add` Quick Actions sub-tray above the Create button (`"Or just type here for magic..."`) |
| 2026-12-22 | Implemented | Built colocated `src/features/magic-task-creator/` module, wired Desktop inline bar and Mobile Quick Actions sub-tray, added 17 Vitest unit/component tests (full suite 257/257 passing) |
| 2026-12-22 | Amended | Removed legacy mobile Quick Actions sub-tray; wired `+ Add` directly to Add Task modal and moved mobile Magic bar into `HubTaskForm.jsx` above the Create footer |

---

## 0. Context & Objectives

### 0a. Core Objective
Operations managers and leads frequently need to assign quick, multi-hub tasks (e.g., *"tell Raju to get water cleaning done at KIA and TSR hubs"*) while on the move or triaging live issues. Currently, creating a task requires opening a modal, clicking through 5–7 separate fields (title, city, hubs, assignees, priority, function), and stepping through a second orchestration screen for multi-hub fan-out. The Magic Task Creator introduces a natural-language quick-input box that parses `@mentions`, hub codes/names, priority, and function in real time, displays an interactive structured task preview, and allows one-click creation (or handoff to the full form).

### 0b. Success Metrics
- **Metric 1 (Speed & Latency):** Parsing and live preview updates execute client-side in **< 16 ms** per keystroke with **0 network calls** during typing, and creating a single-hub or multi-hub task from the board takes **≤ 10 seconds** (1 input + 1 click / `Enter`).
- **Metric 2 (RBAC & Parity):** Users without `canUserCreate` (e.g., `Viewer` role or users without vertical access) never see the Magic Task Creator UI and cannot trigger task creation; created tasks pass through the exact same `handleSaveTask` + `orchestrationService` pipeline as `HubTaskForm`.
- **Metric 3 (Adaptive UX):** Works cleanly on **1440px / 1280px / 1024px** desktop viewports and **360px / 375px / 428px** mobile viewports with zero horizontal overflow, `≥ 44px` touch targets, and `16px` input font size on mobile.

### 0c. Out of Scope
- ❌ Server-side LLM / AI API parsing (Gemini/OpenAI Edge Function) in v1 — kept as a clean future extension point only.
- ❌ Voice-to-text / speech recognition input.
- ❌ Locked verticals (`CLIENTS`, `PARTNERS`, `VENDORS`, `DATA_MANAGER`) and locked features (`Daily Task Board`, `Leave Manager`).
- ❌ Replacing or removing the existing `HubTaskForm` / `HubTaskMobileComposer` modal flow (the full form remains fully intact and accessible, including via an "Edit in Full Form" handoff button).
- ❌ Creating or editing database schema / new Supabase tables or columns.

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies
**Conflict Check (`docs/features/README.md`):** Zero conflicts detected. All existing features in the Feature Index are `Implemented`; no `Draft`, `In Review`, `Approved`, or `Deferred` features touch these files or tables.

| Type | Name | Path |
|---|---|---|
| Component (`@prod-critical`) | `TaskController` | `src/components/tasks/TaskController.jsx` |
| Component | `WorkspaceModals` | `src/components/modals/WorkspaceModals.jsx` |
| Component | `TaskActionModals` | `src/components/modals/TaskActionModals.jsx` |
| Component | `HubTaskForm` | `src/verticals/ChargingHubs/HubTaskForm.jsx` |
| Component | `HubTaskMobileComposer` | `src/verticals/ChargingHubs/HubTaskMobileComposer.jsx` |
| Component | `MasterPageHeader` | `src/components/layout/MasterPageHeader.jsx` |
| Hook | `useTaskController` | `src/features/task-board/hooks/useTaskController.js` |
| Hook | `useTaskPermissions` | `src/features/task-board/hooks/useTaskPermissions.js` |
| Hook | `useTaskForm` | `src/hooks/useTaskForm.js` |
| Hook | `useAssignees` | `src/hooks/useAssignees.js` |
| Service | `orchestrationService` | `src/services/tasks/orchestrationService.js` |
| Service | `taskService` | `src/services/tasks/taskService.js` |
| Utility | `taskUtils` | `src/utils/taskUtils.js` |
| Constants | `createInitialTask` | `src/constants/taskSchema.js` |
| Registry | `HUB_VIEWS`, `resolveAddButtonLabel` | `src/registry/verticalRegistry.js` |
| Edge Function | None | N/A — client-side parser reusing existing Supabase client mutations |

**Other technical notes:**
- `TaskController.jsx` is marked `// @prod-critical`. Any integration point must be minimal, isolated, and gated behind clean props/component boundaries (Colocation Architecture under `src/features/magic-task-creator/`).
- `HubTaskForm.jsx` currently fetches `hubs` and `hub_functions` directly inside the component; for the Magic Task Creator, we will follow the Service/Hook layer rule (no raw `supabase.from()` in UI components) by creating a dedicated `useMagicTaskCatalog` hook backed by a lightweight service helper.

### 1b. Product Dependencies (Current User Flow)
**Current flow:**
1. User navigates to a Hub task board (e.g., `CHARGING_HUBS`, `hub_tasks`, `escalation_tasks`).
2. User clicks `+ Add Task` in `MasterPageHeader` (desktop) or the mobile header action.
3. `TaskModal` opens with `HubTaskForm` (desktop) or `HubTaskMobileComposer` (mobile).
4. User manually types the title, selects City, selects one or more Hubs, selects one or more Assignees, selects Priority, optionally selects Function.
5. If > 1 Hub or > 1 Assignee is selected (on non-escalation boards), clicking Submit transitions to Step 2 (Orchestration mapping) before final creation.

**Pain point / gap:**
- High interaction cost (6–10 clicks/taps) for routine, single-sentence operational tasks like `@raju get water cleaning done in KIA, TSR hubs`.
- Managers often already know the exact employee name and 3-letter hub codes (`KIA`, `TSR`, etc.), so navigating nested dropdowns feels slow and repetitive.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1 (Assignable Employees Only):** Assignees must come from `useAssignees`, which filters `employees` by `employee_status_definitions.can_be_task_assignee = true` (excludes Inactive / Exited / On Hold where non-assignable).
- **Rule 2 (Hub → City Auto-Deduction & MULTI Hub):** Selecting hubs automatically deduces `city` from the first hub. When `hub_ids.length > 1`, the umbrella parent task's `hub_id` is set to the city's `MULTI` hub (`name === 'MULTI'`, provisioned via `MULTI-<CITY_SLUG>` if missing), and `orchestrationService.calculateOrchestration(hub_ids, assigned_to, allEmployees)` generates the child hub-to-assignee fan-out mapping.
- **Rule 3 (Seniority-Ordered Assignees):** `orchestrationService.getSeniorMostAssignee(assigned_to, allEmployees)` sorts assignees so the senior-most leader (by numeric `badge_id`, then `seniority_level`) is placed at index `0`.
- **Rule 4 (Canonical Task Text Prefixing):** `taskUtils.formatTaskText(text, { assetCode, cityCode, functionName, forcePrefix })` formats the saved task title consistently with hub/city/function prefixes.
- **Rule 5 (Escalation Hierarchy Expansion):** On `activeVertical === 'escalation_tasks'`, selected assignees are automatically expanded upward along `manager_id` chains, and multi-hub/multi-assignee fan-out step 2 is skipped (single task with expanded assignees).
- **Rule 6 (Board Scope):** Magic Task Creator only applies to Hub-compatible task boards (`CHARGING_HUBS` and `HUB_VIEWS` including `escalation_tasks`), and is excluded from `daily` boards and `REMARKS_VERTICAL_ID`.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `employees` | `id`, `full_name`, `emp_code`, `email`, `badge_id`, `manager_id`, `status`, `role_id` | `role_id → employee_roles.id`, `manager_id → employees.id` |
| `employee_status_definitions` | `code`, `can_be_task_assignee` | Filters assignable employees in `useAssignees` |
| `hubs` | `id`, `name`, `city`, `hub_code`, `status` | `tasks.hub_id → hubs.id` |
| `hub_functions` | `name`, `function_code` | Matched to `tasks.function` |
| `tasks` | `id`, `text`, `description`, `priority`, `stage_id`, `vertical_id`, `hub_id`, `city`, `function`, `assigned_to`, `task_board`, `parent_task`, `created_by` | Written via existing `taskService.addTask` |
| `task_context_links` | `source_id`, `source_type`, `entity_type`, `entity_id` | Synced automatically by `taskService.addTask` |

**Client-side state (React):**
- [x] Custom hook: `useTaskController` (`handleSaveTask`, `openEditModal` / `setEditingTask` + `setIsModalOpen`, `canUserCreate`, `saving`)
- [x] Custom hook: `useAssignees` (assignable employees list)
- [x] New colocated hook: `useMagicTaskCatalog` (lazy-loaded `hubs` + `hub_functions` + `assignees` when Magic Creator is mounted/active)
- [x] Local state in `MagicTaskCreator`: raw input string, manual chip overrides (removed/added hubs, assignees, priority, function), autocomplete popover index, submission loading/error state.

### 1e. Security & Access (RBAC)

| Operation | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| READ (Catalog: hubs, functions, assignable employees) | ✅ | ✅ | ✅ | ❌ (UI hidden) |
| CREATE (Task via Magic Creator) | ✅ | ✅ | ✅ *(if `canUserCreate`)* | ❌ |
| UPDATE | N/A (creation only) | N/A | N/A | N/A |
| DELETE | N/A (creation only) | N/A | N/A | N/A |

**Sphere of Influence applies?** Yes — task creation itself respects `canUserCreate` (`fCanCreate && hasVerticalAccess`) from `useTaskPermissions`, and database RLS policies on `tasks` and `task_context_links` enforce insert permissions server-side. Newly created tasks immediately follow existing Sphere of Influence visibility rules on the board.
**RLS policy function used:** `get_user_permission_level(vertical_id)` (unchanged — no new tables or policies).
**Vertical(s) affected:** `CHARGING_HUBS` (and `HUB_VIEWS` such as `hub_tasks`, `escalation_tasks`).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options

**Option A — Pure Client-Side Deterministic Parser + Inline Autocomplete (Low Weight)**
- **Approach:** Build a pure, unit-tested parser module (`parseMagicTaskInput.js`) that tokenizes the input string against cached `assignees`, `hubs`, and `hub_functions`. Supports:
  - `@name` (with live dropdown autocomplete and fuzzy prefix/substring matching on `full_name`, `emp_code`, `badge_id`)
  - Hub matching by exact `hub_code` (e.g., `KIA`, `TSR` — case-insensitive word-boundary match) or `#hub_code` / hub name
  - Priority tokens (`!urgent`, `!high`, `!medium`, `!low`, or trailing keywords `urgent`, `high priority`)
  - Function matching via `#function_code` or exact `function_code`
  - Automatic cleanup of matched tokens + dangling prepositions (`in`, `at`, `for`, `hub`, `hubs`, `,`) to produce a clean, capitalized task title.
  - Inline editable preview chips + one-click **"Create Task"** or **"Edit in Full Form"** handoff.
- **Pros:** Zero latency (< 16 ms live preview), \$0 API cost, zero new npm dependencies, works offline / on slow mobile networks, 100% deterministic and easy to unit test with Vitest.
- **Cons:** Does not rewrite heavily unstructured prose or infer implicit fields that aren't mentioned (e.g., *"whoever handles airport"*).
- **Complexity:** Low–Medium
- **Estimated effort:** 3–4 hours (parser + hook + desktop/mobile UI + comprehensive Vitest suite)

**Option B — LLM-Powered Parser via Supabase Edge Function (Medium–High Weight)**
- **Approach:** Debounce user input (~500 ms) and POST the text + compact catalog to a new Supabase Edge Function calling Gemini Flash with structured JSON schema output.
- **Pros:** Understands messy free-form English, typos, indirect references, and can auto-write polished titles/descriptions.
- **Cons:** 500–1500 ms latency on every edit, ongoing API billing + key management, fails offline on Capacitor mobile, non-deterministic parsing can surprise users.
- **Complexity:** High
- **Estimated effort:** 1.5–2 days

**Option C — Hybrid (Client-Side First, Pluggable AI Hook Later)**
- **Approach:** Build Option A now with a clean `ParsedTaskDraft` contract so an optional "AI Parse" button can be plugged into the same preview UI later without rewriting any UI or submission logic.
- **Pros:** Immediate low-weight value today, zero throwaway code if AI parsing is ever wanted later.
- **Cons:** Slightly more care needed in defining the clean `ParsedTaskDraft` interface upfront (negligible cost).
- **Complexity:** Low–Medium
- **Estimated effort:** 3–4 hours

**Recommended:** **Option C (Option A architecture with a clean `ParsedTaskDraft` contract)** — delivers instant, zero-cost, offline-safe magic task creation today while remaining 100% extensible.

---

### 2b. Product Options (UI/UX)

**Entry Point Options (for User Decision):**

- **Product Option 1 — Inline Collapsible Magic Bar above the Task Board *(Recommended)***
  - **Desktop View (≥1024px):** A sleek, single-line glassmorphic command bar (`MagicTaskCreator`) positioned cleanly below `MasterPageHeader` on Hub boards (toggleable or always-ready single-line input with placeholder: `Try: @raju get water cleaning done in KIA, TSR hubs !high`). When empty, it takes minimal vertical height (~48px). As soon as you type, a compact **Live Preview Card** smoothly expands underneath showing:
    - Cleaned **Task Title**
    - Neutral metadata badges (`.assignee-badge-base`, `.hub-badge`, `.tile-function-badge`) and semantic priority badge (`.card-priority`) — each removable/editable on click
    - **Ambiguity resolver chips** if `@raju` matches multiple employees (e.g., `Raju K` vs `Raju M`)
    - **Multi-Hub Fan-Out indicator** when 2+ hubs are detected (showing exact count of child hub tasks via `orchestrationService`)
    - Two `.halo-button` actions: **Create Task** (`Ctrl+Enter` / click) and **Open Full Form** (prefills `HubTaskForm` via `initialData`).
  - **Mobile View (<1024px):** A compact **Magic Quick-Create** trigger button/bar at the top of the board that expands into a focused full-width card composer with `16px` input font size, `≥ 44px` tap targets, and stacked preview chips + full-width `.halo-button` Create CTA.

- **Product Option 2 — Dedicated Tab / Mode Inside the `+ Add Task` Modal**
  - **Desktop & Mobile:** Clicking `+ Add Task` opens `TaskModal` with a segmented toggle at the top: `Magic Quick Create` | `Full Form`.
  - **Trade-off:** Zero extra height on the main board, but requires 1 extra click to open the modal before typing.

**Entry point & routing:**
- Mounted inside `TaskController.jsx` only when `canUserCreate` is true AND the active vertical is a Hub task board (`CHARGING_HUBS` or `HUB_VIEWS`, excluding `daily` and `remarks`).
- No new routes or sub-sidebar items needed.

---

### 2c. Logical Options (Multi-Hub & Ambiguity Handling)

**Option A — Auto-Orchestrate Multi-Hub Tasks Directly on Submit *(Recommended)***
- **How it works:** When 2+ hubs are detected (e.g., `KIA`, `TSR`), the preview live-computes `orchestrationService.calculateOrchestration(hub_ids, assigned_to, allEmployees)` and shows the exact hub→assignee mapping right in the preview card (e.g., `KIA → Raju`, `TSR → Raju`). Submitting provisions the city's `MULTI` hub if needed and passes the exact same payload (`hub_id: multiHub.id`, `orchestration_mapping`, sorted `assigned_to`, formatted `text`) to `handleSaveTask`.
- **Security:** Identical to `HubTaskForm` — enforced by `useTaskPermissions` on client and Supabase RLS on server.
- **Risk:** If two hubs from *different cities* are typed (e.g., a Bangalore hub + a Hyderabad hub), `MULTI-<CITY>` belongs to the first hub's city. Mitigation: surface a clear inline warning badge in the preview when mixed cities are detected, and allow clicking "Open Full Form" if custom orchestration is desired.

**Option B — Force "Open Full Form" Whenever 2+ Hubs Are Detected**
- **How it works:** Single-hub tasks create in 1 click; multi-hub tasks open `HubTaskForm` prefilled at Step 2.
- **Security:** Identical.
- **Risk:** Defeats the user's primary example (`@raju get water cleaning done in KIA, TSR hubs`) by forcing an extra modal step.

**Recommended:** **Option A** — directly fulfills the user's multi-hub example in one click while displaying the exact fan-out preview before creation so nothing is surprising.

---

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Recommended (Option C / Product 1 / Logic A) | Alternative (LLM Edge Function / Modal-Only) |
|---|---|---|
| Security | ✅ Reuses `canUserCreate` + `handleSaveTask` + DB RLS | ✅ Same, plus Edge Function auth + API key surface |
| Speed to ship | ✅ Fast (~3–4 hours, frontend-only) | ⚠️ Slower (1.5–2 days + Edge Function deploy) |
| Scalability | ✅ Zero server/API cost at any task volume | ⚠️ Per-keystroke / per-task LLM cost & rate limits |
| Reversibility | ✅ 100% reversible (purely additive UI, zero DB changes) | ⚠️ Requires removing Edge Function + secrets |
| Maintenance burden | ✅ Low — colocated in `src/features/magic-task-creator/` | ⚠️ Higher — prompt tuning + model deprecations |

**Summary of recommendation:** Build the **Low-Weight Client-Side Magic Task Creator** as a self-contained feature module (`src/features/magic-task-creator/`) mounted cleanly in `TaskController.jsx` for Hub boards, with live `@mention` autocomplete, hub code/name detection, priority/function parsing, multi-hub fan-out preview, and one-click creation or handoff to `HubTaskForm`.

---

### 2e. Rollout & Backward Compatibility

**Feature flag required?** No — it is purely additive and never removes or alters the existing `+ Add Task` button or `HubTaskForm` flow.
**Database migration required?** No — reads existing `hubs`, `hub_functions`, `employees` tables and writes via existing `taskService.addTask`.
**Mobile app (Capacitor) impact:**
- Does this break older cached app versions? **No** (no backend or schema changes).
- OTA push required after deployment? **Yes**, standard OTA bundle push will deliver the new UI to mobile users.
**Impact on existing users:**
- Existing `+ Add Task` flow is 100% untouched. Users with create permission on Hub boards gain the new Magic Quick-Create bar as an optional faster path.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| False-positive hub code matches inside normal English words (e.g., a hub code like `IN`, `AT`, `IT`, or `HUB`) | Random words get stripped from the title and attached as unintended hubs | Require hub codes to match whole word boundaries, prioritize explicit uppercase or post-preposition (`in/at/for`) matches for 2-letter codes, and provide 1-click `×` dismissal on every hub chip (which restores the word or excludes that hub for the current draft). |
| `MULTI` hub not yet provisioned for a city on first multi-hub magic create | Parent umbrella task could be saved with `hub_id: null` | Before calling `handleSaveTask` for a multi-hub draft, await `ensureMultiHubForCity(city)` cleanly inside the service helper rather than relying on an unawaited `useEffect`. |
| Extra `hubs` / `hub_functions` fetch on every board load | Unnecessary queries for users who don't use Magic Creator | Fetch catalog lazily (on first focus/interaction or via cached hook) and only when `canUserCreate` is true on a Hub board. |
| Regression in `@prod-critical` `TaskController.jsx` | Could affect Kanban/List/Tree views or `+ Add Task` modal | Keep `TaskController.jsx` diff minimal (< 25 lines): render `<MagicTaskCreator />` and pass `handleSaveTask` + an `openAddWithDraft(draft)` helper that reuses `setEditingTask` + `setIsModalOpen(true)`. |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Ambiguous `@mention` (e.g., two employees named "Raju") | Task assigned to the wrong person | Never silently guess when multiple strong matches exist; show an inline disambiguation picker right in the preview card and block instant submit until resolved (or let user pick from the `@` dropdown while typing). |
| Visual clutter on small laptops (1024px–1280px) or mobile | Pushes task cards down or crowds the header | Keep idle state ultra-compact (single sleek line on desktop, compact pill/bar on mobile) and only expand the preview card when text is non-empty. |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Input contains only `@raju KIA` with no task action text | Empty task title would be submitted | Disable "Create Task" when cleaned title is empty and show a subtle hint: *"Add a short task description"*. |
| Hubs from two different cities in one prompt (e.g., `KIA, HYD1`) | `MULTI` hub is city-scoped | Deduce city from the first hub, show a subtle multi-city notice chip in the preview, and still allow either direct creation or "Edit in Full Form". |
| Escalation board (`escalation_tasks`) | Must expand assignees up the `manager_id` hierarchy and skip multi-hub fan-out | Reuse the exact escalation hierarchy expansion logic from `HubTaskForm` in a shared helper so both forms stay 100% consistent. |
| Rapid double-click on Create / pressing Enter twice | Duplicate tasks created | Guard submission with `isSubmitting || saving` disabled state and clear input only after `handleSaveTask` resolves without throwing. |
| Dismissed/overridden chip re-appearing on next keystroke | Frustrating UX if user clicks `×` on a hub chip and keeps typing | Track `ignoredHubIds` / `manualOverrides` in local draft state until the input is cleared or submitted. |

### 3d. Testing Plan

**Automated (Vitest + React Testing Library):**
- `parseMagicTaskInput.test.js`: unit tests for `@mention` exact/fuzzy/ambiguous matching, multi-hub code parsing (`KIA, TSR`), filler-word stripping (`in ... hubs`), priority (`!urgent`, `!high`, `!low`), `#function` matching, empty/title-only inputs, false-positive guard for short words, and manual overrides.
- `MagicTaskCreator.test.jsx`: component tests covering live preview rendering, `@` autocomplete keyboard navigation, ambiguity resolution chip click, single-hub submit payload, multi-hub fan-out submit payload (with `orchestrationService`), "Edit in Full Form" handoff, error handling when submit fails, and RBAC hiding when `canUserCreate` is false.

**Pre-deployment manual checklist:**
```
[ ] TEST 1 — Happy path multi-hub creation
    Persona: Admin / Editor on Charging Hubs board
    Action: Type "@raju get water cleaning done in KIA, TSR hubs" and click Create Task
    Expected: Live preview shows title "Get water cleaning done", Assignee Raju, Hubs KIA & TSR,
              auto-deduced City, and 2-hub fan-out indicator. Submitting creates the parent MULTI
              task + 2 child hub tasks cleanly on the board.

[ ] TEST 2 — Ambiguous @mention handling
    Persona: Admin / Editor
    Action: Type "@a check charger in KIA" where multiple employees match
    Expected: Autocomplete dropdown appears while typing; if unresolved, preview shows
              inline disambiguation chips and requires selection before submitting.

[ ] TEST 3 — RBAC guard (Viewer role)
    Persona: Viewer (or user without create permission on Charging Hubs)
    Action: Navigate to Charging Hubs board
    Expected: Magic Task Creator is NOT rendered at all.

[ ] TEST 4 — Open in Full Form handoff
    Persona: Editor
    Action: Type "@raju inspect inverter in KIA !high" and click "Full Form"
    Expected: HubTaskForm modal opens pre-populated with title, assignee, KIA hub, city, and High priority.

[ ] TEST 5 — Error state
    Persona: Editor
    Action: Trigger create when network/Supabase save rejects
    Expected: Error message is surfaced, input text is preserved (not lost), and button re-enables.

[ ] TEST 6 — Mobile viewport (375px) & Small laptop (1024px / 1280px)
    Action: Test typing, autocomplete, preview chips, and submit at 375px, 1024px, 1280px, and 1440px
    Expected: Zero horizontal scroll, 16px input font on mobile, >=44px touch targets, clean layout.
```

### 3e. Rollback & Reversibility

**Is this change reversible without data loss?** ✅ **Yes**

**Rollback procedure:**
1. Revert the commit(s) removing `<MagicTaskCreator />` from `TaskController.jsx` and deleting `src/features/magic-task-creator/`.
2. Trigger a standard web deploy / Capacitor OTA push. No database migrations or Edge Functions are involved.

---

## Implementation Notes

**Status at implementation:** `Implemented` (2026-12-22)

**Deviations from plan:**
- Added a dedicated `handleQuickCreateTask` helper in `src/features/task-board/hooks/useTaskController.js` instead of reusing `handleSaveTask` directly, so stale `editingTask` state can never hijack a quick-create into an update and errors rethrow cleanly to preserve the user's draft text.
- On mobile, initially mounted the `mobile-tray` variant inside the `+ Add` Quick Actions floating sub-tray *(superseded by the 2026-12-22 Amendment below, which moved it into `HubTaskForm.jsx` above the Create footer)*.

**Final migration name(s):** None

**Unexpected discoveries:**
- Longest-first hub code matching initially reordered hubs when a longer hub code appeared after a shorter one (e.g., `KIA, HYD1` returned `HYD1` first). Caught by unit tests and fixed by tracking each hub's original character index in the input before sorting.

**Follow-up items / future iterations:**
- Optional "AI Parse" button using a Supabase Edge Function (Gemini Flash) plugged into the same `ParsedTaskDraft` preview contract.

---

## Amendment: 2026-12-22 — Direct Mobile +Add Modal & In-Modal Magic Bar Placement
**Type:** Minor
**Requested Change:** Remove the legacy mobile Quick Actions / Data Operations floating sub-tray (`mobile-add-sub-tray`) so tapping `+ Add` in the mobile bottom bar directly opens the Add Task modal; place the mobile Magic Task Creator bar inside `HubTaskForm.jsx` directly above the `Create Task` / `Create Batch` footer with `"Or just type here for magic..."`.
**Reason:** User confirmed the Quick Actions + Data Operations sub-tray was legacy UI and wanted a direct 1-tap `+ Add` → Add Task modal flow with the Magic bar positioned right above the Create button.
**Phases Affected:** Phase 2b (Mobile UI placement), Phase 3d (MobileHeader test)
**Updated Plan:**
- Removed `isMobileAddTrayOpen` state and Quick Actions sub-tray from `MobileHeader.jsx` and `AppNavigationContext.jsx`, plus dead `.expanded-actions-list` / `.mobile-sub-tray-expanded-actions` CSS in `MasterPageHeader.css` and `BoardMenu.css`.
- Wired `+ Add` in `MobileHeader.jsx` to invoke `onAddClick()` directly.
- Mounted `<MagicTaskCreator variant="mobile-tray" />` inside `HubTaskForm.jsx` directly above `.form-footer.sticky` when creating a new task on mobile, with `"Fill Form"` to populate composer fields or direct submit via `onSubmit`.
**Approved:** Yes (explicitly requested by user)
