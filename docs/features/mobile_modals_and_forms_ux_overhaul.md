# Mobile Modals, Forms & Pickers UX Overhaul — PRD & TRD

**Status:** `Implemented`
**Date Created:** 2026-12-03
**Last Updated:** 2026-12-03
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-03 | Draft | Initial mobile modal, form, and dropdown experience audit & PRD/TRD created |
| 2026-12-03 | Draft | Enriched with 2025–2026 mobile web standards (Apple HIG, MD3, iOS stuck-`offsetTop` reset, swipe-down sheet dismiss, landscape compact mode, 2–5 option ergonomics) |
| 2026-12-03 | Approved | User approved Option A and codifying modern phone UI standards into project skills |
| 2026-12-03 | Implemented | Shipped viewport/keyboard engine, portaled mobile bottom-sheet picker in `BaseDropdown`, universal mobile modal CSS audit, Adaptive UI skill update, and Vitest test coverage |

---

## 0. Context & Objectives

### 0a. Core Objective
Filling out "Add Task" and other modal forms on a phone browser (iOS Safari, iOS Chrome, Android Chrome) is currently frustrating and error-prone: when the software keyboard opens, the active input is hidden behind the keyboard or pushed off-screen so users cannot see what they are typing, and picking from fixed option lists (such as Charging Hubs, Assignees, Cities, or Functions) forces the keyboard open and traps the dropdown list in a cramped, hard-to-scroll inline container. We need a unified, phone-first modal, keyboard-viewport, and picker architecture that makes every active modal and form seamless on mobile browsers and the Capacitor app with zero impact on desktop.

### 0b. Success Metrics
- **Metric 1 (Typing Visibility):** On iOS Safari, iOS Chrome, and Android Chrome (`360px`–`480px`), focusing any `<input>` or `<textarea>` inside any active modal keeps the active field and caret visibly positioned above the software keyboard within 300ms (never obscured by the keyboard or sticky footer).
- **Metric 2 (Zero Accidental Keyboard on Pickers):** Tapping any fixed-option picker (`HubSelector`, `CustomSelect`, `AssigneeSelector`, `TaskHierarchySelector`) on mobile dismisses any previously open keyboard and NEVER auto-opens the software keyboard until the user explicitly taps the search bar.
- **Metric 3 (Effortless Option Scrolling):** Opening any dropdown/picker on mobile presents a dedicated, spacious bottom-sheet picker (portaled to `document.body`) with `>= 44px` tap targets, isolated touch scrolling (`overscroll-behavior: contain`), optional tap-to-search, and a clear "Done" action for multi-selects (e.g., picking multiple Charging Hubs without reopening the picker).
- **Metric 4 (Universal Modal Coverage & Zero Desktop Impact):** 100% of active (non-locked) modals and drawers share consistent visual-viewport keyboard adaptation on mobile (`<= 768px`), and desktop viewports (`>= 1024px` / `1440px`) have zero visual or behavioral regressions.

### 0c. Out of Scope
- ❌ Locked verticals (`CLIENTS`, `PARTNERS`, `VENDORS`, `DATA_MANAGER`) and locked features (`LeaveManagement`, `DailyTaskBoard`, `DailyTaskTemplates`) per `locked-verticals-and-features.md`.
- ❌ Database schema changes, RLS/RBAC policy changes, or Supabase Edge Function changes (this is a purely client-side UX/layout overhaul).
- ❌ Redesigning desktop modal layouts, desktop inline dropdown behavior, or changing any theme color variables.
- ❌ Converting forms to multi-page standalone routes (modals remain overlays/sheets so board state and scroll position are preserved).

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

**Conflict Check (`docs/features/README.md`):** No `Draft`, `In Review`, or `Approved` features exist in the registry; all prior entries are `Implemented`. Zero active conflicts.

| Type | Name | Path |
|---|---|---|
| Entry HTML | Viewport meta tag | `index.html` |
| Hook | `useVisualViewport` (currently double-mounted in `App.jsx` & `MobileLayout.jsx`) | `src/hooks/useVisualViewport.js` |
| Shell | `MobileLayout` & keyboard CSS | `src/app/shells/MobileLayout.jsx`, `src/app/shells/MobileLayout.css` |
| Root App | `App` (mounts `useVisualViewport`) | `src/App.jsx` |
| Shared Modal | `TaskModal` (Portal) | `src/components/modals/TaskModal.jsx`, `src/components/modals/TaskModal.css` |
| Shared Styles | Modal & Form foundations | `src/styles/ManagementForms.css`, `src/styles/systems/systemModals.css`, `src/styles/globalTheme.css` |
| Shared Picker | `BaseDropdown`, `CustomSelect`, `AssigneeSelector`, `HubSelector`, `TaskHierarchySelector` | `src/components/ui/BaseDropdown.jsx`, `src/components/ui/CustomSelect.jsx`, `src/components/ui/AssigneeSelector.jsx`, `src/verticals/ChargingHubs/HubSelector.jsx`, `src/components/tasks/TaskHierarchySelector.jsx`, `src/styles/DropdownSystem.css` |
| Task Forms & Modals | `HubTaskForm`, `SubmissionModal`, `RejectionModal`, `ConflictModal`, `TaskActionModals`, `CSVConflictModal` | `src/verticals/ChargingHubs/HubTaskForm.jsx`, `src/components/modals/*.jsx` |
| Employee & Attendance Modals | `EmployeeForm`, `EmployeeFormSections`, `EmployeeRemarkForm`, `EmployeeStatusChangeModal`, `EmployeeBulkUpdateModal`, `RuleModalShell`, `RuleFormModal`, `CategoryFormModal`, `SubCategoryFormModal`, `AttendanceSuggestEditModal`, `SingleEmployeeBulkUpdateModal`, `AttendanceApprovalDrawer`, `ScheduleMyPlansDrawer`, `SchedulePlanApprovalDrawer` | `src/verticals/Employees/*.jsx`, `src/verticals/Employees/attendance/*.jsx` |
| User & Admin Modals | `UserEditorModal`, `BankChangeRequestModal`, `PermissionSyncModal`, `PresetCreationModal`, `BoardRBACModal`, `SandboxManagerModal`, `TutorialFormModal` | `src/components/users/*.jsx`, `src/components/modals/*.jsx`, `src/features/tutorials/TutorialFormModal.jsx` |
| Billing & Support | `DraftInvoiceModal`, `PublicSupportForm` | `src/verticals/Billing/DraftInvoiceModal.jsx`, `src/verticals/Billing/ZohoInvoicingBoard.css`, `src/components/public/PublicSupportForm.jsx` |

**Audit Summary — Root Causes Identified:**
1. **Viewport & Keyboard Tracking Gaps (`index.html`, `useVisualViewport.js`, `MobileLayout.css`):**
   - `index.html` omits `interactive-widget=resizes-content`, so Android Chrome 108+ defaults to `resizes-visual` and keeps `position: fixed; inset: 0` overlays full height behind the keyboard.
   - `useVisualViewport.js` is mounted twice (`App.jsx` and `MobileLayout.jsx`), risking duplicate listeners and variable teardown on shell switch.
   - `useVisualViewport.js` does not expose `--visual-viewport-top` (`vv.offsetTop`), so on iOS Safari/Chrome when the visual viewport pans vertically, `position: fixed; top: 0` modals shift off-screen or remain obscured.
   - `useVisualViewport.js` forces `window.scrollTo(0, 0)` on viewport events without scrolling the focused input inside `.modal-content-area` into view, and modal scroll areas lack `scroll-padding-bottom`. Result: users type blind behind the keyboard.
2. **Dropdown & Picker Friction (`BaseDropdown.jsx`, `DropdownSystem.css`):**
   - `BaseDropdown.jsx` (line 123) auto-focuses the search `<input>` on mobile whenever `options.length > 5` — immediately popping the software keyboard when picking a Charging Hub, Function, Assignee, or Parent Task.
   - Opening a picker does not blur `document.activeElement`, so if the user was previously typing in a text field, the keyboard stays open over the picker.
   - `.custom-dropdown-menu` renders `position: absolute` inside the scrolling modal body (`max-height: min(200px, calc(var(--visual-viewport-height) - 140px))`), causing clipping behind sticky footers/keyboards and touch-scroll fighting between the menu and modal body.
   - On mobile multi-select (`HubSelector`, `AssigneeSelector`), `BaseDropdown.jsx` (line 234) closes after a single selection, forcing repeated reopens to pick multiple items.
3. **Inconsistent Modal Coverage & Mobile Ergonomics Across the App:**
   - Newer/custom modals (`DraftInvoiceModal` `.billing-modal-overlay`, `EmployeeStatusChangeModal` `.emp-status-modal-overlay`, `ScheduleMyPlansDrawer` / `AttendanceApprovalDrawer` `.drawer-overlay`, `UserEditorModal` `.edit-modal-overlay`, `SingleEmployeeBulkUpdateModal`, `RuleModalShell`) either aren't covered by `body[data-keyboard="open"]` rules or use `90vh` instead of `--visual-viewport-height`.
   - Several inputs (`emp-status-date-input`, `DraftInvoiceModal` inputs, `RejectionModal` textarea) have `< 16px` font-size on mobile, triggering iOS Safari auto-zoom.
   - `TaskModal.css` close button on `<= 480px` is `36px × 36px` (below the `44px` minimum touch target), and `.master-modal-footer` stacks buttons vertically on phones, consuming excessive vertical space while the keyboard is open.
   - Modal backdrops and scroll containers lack `overscroll-behavior: contain`, allowing touch scroll chaining to the underlying board.

### 1b. Product Dependencies (Current User Flow)
**Current flow (Add Task on Phone Browser):**
1. User taps `+ Add` in the mobile bottom tray → `TaskModal` opens as a bottom sheet with `HubTaskForm`.
2. User taps `Task Summary` → phone keyboard opens; modal resizes/shifts without scrolling the focused input reliably into the visible upper region, and tapping lower fields (`Detailed Description`) hides the typing area behind the keyboard.
3. User taps `CHARGING HUB(S)` → `HubSelector` (`BaseDropdown`) replaces the trigger with an auto-focused search input (because hubs > 5), keeping/opening the software keyboard.
4. An inline `position: absolute` dropdown opens inside `.modal-content-area` with tiny height between the trigger and the keyboard; scrolling the hub list fights the form scroll or gets clipped.
5. Selecting one hub immediately closes the dropdown, forcing the user to repeat steps 3–4 for every additional hub.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1 (Draft Auto-Save):** `HubTaskForm` auto-saves unsaved new tasks as `[DRAFT]` on unmount if `isDirty && formData.text`. Changing how `TaskModal` or `BaseDropdown` renders on mobile must NOT unmount/remount `HubTaskForm` while typing or picking options.
- **Rule 2 (Android Hardware Back Button):** `TaskModal` registers with `useBackButtonClose(isOpen, onClose)`. If a mobile picker bottom sheet is open inside a modal, pressing Android Back should close the picker sheet first, not the entire modal underneath.
- **Rule 3 (Hub → City Deduction & Multi-Hub Orchestration):** Selecting a hub without a city auto-deduces `city`; selecting >1 hub or >1 assignee transitions `HubTaskForm` to Step 2 (Orchestration). `BaseDropdown`'s `onChange` contract (`value` / `onChange`) must remain 100% identical.
- **Rule 4 (RBAC Field Editability):** `disabled` states on inputs and pickers (`taskUtils.canUserEditField(...)`, `permissions?.canUpdate`) must continue to prevent opening pickers or editing fields.

### 1d. Data & State Dependencies
| Table / View | Relevant Columns | Relationships |
|---|---|---|
| N/A — Frontend-only UX overhaul | No DB tables, views, or buckets modified | All existing hooks/services remain untouched |

**Client-side state (React):**
- [x] `useVisualViewport` hook (`src/hooks/useVisualViewport.js`) — single global mount in `App.jsx` (remove duplicate mount from `MobileLayout.jsx`)
- [x] `BaseDropdown` local open/search state (`src/components/ui/BaseDropdown.jsx`) — portals mobile picker sheet to `document.body`
- [x] Existing form states (`useTaskForm`, `EmployeeForm`, `DraftInvoiceModal`, etc.) — unchanged

### 1e. Security & Access (RBAC)
| Operation | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| READ | ✅ | ✅ | ✅ | ✅ |
| CREATE | ✅ | ✅ | ✅ (where permitted) | ❌ |
| UPDATE | ✅ | ✅ | ✅ (where permitted) | ❌ |
| DELETE | ✅ | ❌ | ❌ | ❌ |

**Sphere of Influence applies?** Unchanged — all existing RBAC and Sphere of Influence guards remain enforced identically in parent components and Supabase RLS.
**RLS policy function used:** Unchanged (`get_user_permission_level(vertical_id)`).
**Vertical(s) affected:** All active verticals (Charging Hubs, Escalations, Employees, Attendance, Billing, User Management, Tutorials, Public Support).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options

**Option A — Unified Mobile Viewport Engine + Bottom-Sheet Picker Portal + Universal Modal Sheet Standard (Recommended)**
- **Approach:**
  1. **Viewport & Keyboard Engine (`index.html` + `useVisualViewport.js`):**
     - Add `interactive-widget=resizes-content` to `index.html` viewport meta tag (fixes Android Chrome `position: fixed` sizing natively).
     - Consolidate `useVisualViewport` to a single mount in `App.jsx`. Track `--visual-viewport-height`, `--visual-viewport-top` (`vv.offsetTop`), and `--keyboard-height` on both `visualViewport` `resize` and `scroll`.
     - **iOS Safari Stuck-`offsetTop` Reset:** On `focusout` (when no other editable control receives focus after a short tick), reset `--visual-viewport-top` to `0px` and `window.scrollTo(0, 0)` to prevent iOS Safari's lingering top-gap bug after keyboard dismissal.
     - Add a lightweight global focus-visibility helper inside `useVisualViewport` (strictly mobile `<= 768px`): when an `<input>` or `<textarea>` inside a modal/form is focused or when the visual viewport resizes due to keyboard open, scroll the focused control cleanly into the visible scroll container (`scrollIntoView({ block: 'center', behavior: 'smooth' })`) and apply `scroll-padding-bottom` on modal scroll containers so the caret is never behind the keyboard or sticky footer. Pin modal overlays to `top: var(--visual-viewport-top, 0px); height: var(--visual-viewport-height, 100dvh); bottom: auto;` instead of plain `bottom: 0`.
  2. **Mobile Bottom-Sheet Picker in `BaseDropdown.jsx` (Zero Consumer Changes):**
     - On mobile (`isMobile`), when a `BaseDropdown` opens:
       - Blur `document.activeElement` first so any lingering keyboard from a previous text input immediately dismisses.
       - Render the options list as a **portaled bottom-sheet drawer** (`ReactDOM.createPortal` to `document.body`) with a **48px-target drag handle** supporting **swipe-down-to-dismiss** (Apple HIG & MD3 standard), a header (field label/placeholder + 44px Close button), a **tap-to-search bar that NEVER auto-focuses** (hidden automatically when `options.length <= 6`, optional tap-to-focus when `> 6`), large `48px` touch-friendly rows, `overscroll-behavior: contain`, and a thumb-zone sticky footer (`Done` button for multi-select so users can tap multiple hubs/assignees smoothly without the sheet closing after 1 tap; single-select still closes immediately on tap).
       - Register the open mobile picker sheet with `useBackButtonClose` so Android Back closes the picker before the modal.
       - On desktop (`!isMobile`), keep the exact existing inline dropdown behavior unchanged.
  3. **Universal Mobile Modal Audit & CSS Standard:**
     - Create a unified mobile keyboard/viewport CSS layer covering **every** active modal/drawer overlay class (`.task-modal-overlay`, `.modal-overlay`, `.master-modal-overlay`, `.edit-modal-overlay`, `.billing-modal-overlay`, `.emp-status-modal-overlay`, `.drawer-overlay`, `.sandbox-modal-overlay`, `.board-rbac-overlay`) so on phones (`<= 480px`) and short landscape viewports (`max-height: 500px`):
       - When keyboard is **closed**: clean bottom sheet (`max-height: calc(var(--visual-viewport-height, 100dvh) - env(safe-area-inset-top, 0px) - 12px)`).
       - When keyboard is **open**: overlay pins strictly to the visual viewport (`top: var(--visual-viewport-top, 0px)`, `height: var(--visual-viewport-height, 100dvh)`, `bottom: auto`), modal fills the available visual viewport cleanly with a compact header and compact single-row sticky footer, maximizing the scrollable form area so users always see what they're typing.
     - Enforce `font-size: max(1rem, 1em)` (`16px` floor) on all mobile inputs/textareas/selects (`<= 768px`), `min-height: 44px` on modal close buttons and touch controls, `overscroll-behavior: contain` on modal scroll areas/backdrops, and `enterkeyhint` (`next` / `done`) + `inputmode` on key form fields.
     - **Optional Enhancement (2–5 Fixed Options):** For compact 2–4 option single-selects inside `HubTaskForm` (e.g., `Priority: Low / Medium / High / Urgent`), consider zero-tap-overhead inline segmented chips on mobile per Apple HIG / MD3 / Modern Web Guidance (`forms` selection matrix) — or keep uniform bottom sheets for consistency.
- **Pros:** Fixes every form and dropdown across the entire app from 3 central layers (`useVisualViewport`, `BaseDropdown`, shared modal CSS) with zero API breakage for any consumer; matches native iOS/Android sheet ergonomics; zero desktop impact.
- **Cons:** Touches shared UI primitives (`BaseDropdown`, `useVisualViewport`, `TaskModal.css`, `ManagementForms.css`, `MobileLayout.css`), requiring careful testing on both mobile and desktop viewports.
- **Complexity:** Medium
- **Estimated effort:** ~3–4 hours (including comprehensive Vitest + RTL tests and post-edit audit).

**Option B — Patch Inline Dropdowns & CSS Only (No Bottom-Sheet Picker Portal)**
- **Approach:**
  - Disable auto-focus in `BaseDropdown` on mobile, add `interactive-widget=resizes-content`, and tweak `max-height` / `scrollIntoView` on inline dropdowns and modals.
- **Pros:** Smaller diff, fewer moving parts.
- **Cons:** Inline `position: absolute` dropdowns inside scrolling modals STILL get clipped by `overflow: hidden` ancestors or sticky footers, still fight touch-scroll with the modal body, and still feel cramped on `360px`–`390px` phone screens — especially for long lists like Charging Hubs, Employees, or Parent Tasks.
- **Complexity:** Low
- **Estimated effort:** ~1.5 hours.

**Option C — Full-Screen Modal Forms on Phone + Native `<select>` Replacement**
- **Approach:**
  - Make all modals `100%` full-screen on phones (`<= 480px`) and replace `CustomSelect` with native `<select>` on mobile.
- **Pros:** Native `<select>` uses OS wheel/dialog pickers.
- **Cons:** Native `<select>` does NOT support multi-select well on iOS/Android (Charging Hubs, Assignees), does NOT support fuzzy search for 100+ employees/parent tasks, and breaks custom item rendering (checkboxes, badges, "Load other employees").
- **Complexity:** Medium–High
- **Estimated effort:** ~4–5 hours.

**Recommended:** **Option A** — It solves both root problems completely (typing visibility under virtual keyboard + effortless fixed-option picking via a portaled mobile bottom-sheet picker) across all active modals and forms from shared primitives, while keeping desktop 100% untouched.

### 2b. Product Options (UI/UX)

**Desktop View (DesktopLayout — `>= 1024px`):**
- **Zero changes.** Centered squircle modals, 2-column `.form-row-grid`, inline searchable `BaseDropdown` menus with auto-focus on open.

**Mobile View (MobileLayout / Phone Browser — `<= 768px` & `<= 480px`):**
- **Typing in Forms:**
  - When a user taps any text input or textarea, the modal smoothly pins to the exact visual viewport above the keyboard (`top: var(--visual-viewport-top)`, `height: var(--visual-viewport-height)`), the sticky footer compacts into a single slim row, and the focused field smoothly scrolls into the upper-middle visible area so the label + input + typed text are always clearly visible.
- **Picking Fixed Options (Charging Hubs, City, Priority, Function, Assignees, Parent Task, etc.):**
  - Tapping any dropdown trigger dismisses any open keyboard and slides up a clean, dedicated **Mobile Picker Bottom Sheet** (up to `72%` of visual viewport height) with:
    - Sheet drag handle + field title + `×` close button (`44px` tap target).
    - **No auto-opened keyboard.** For lists with `<= 6` options (e.g., Priority, Board, small City list), no search bar is shown at all (pure instant tap). For lists with `> 6` options (e.g., Charging Hubs, Employees, Functions, Parent Tasks), a clean optional search bar sits at the top — the keyboard ONLY opens if the user explicitly taps into the search box.
    - Large `48px` tap rows with clear selected-state halo checkmarks and smooth isolated vertical scrolling.
    - For **single-select**: tapping an option selects it and closes the sheet immediately.
    - For **multi-select** (e.g., Charging Hubs, Assignees): tapping options toggles them immediately without closing the sheet, with a sticky **"Done (N selected)"** halo button at the bottom so users can pick 1 or 5 hubs in one smooth gesture.

**Entry point to this feature:**
- Applies automatically to every active modal, drawer, and form across all non-locked verticals.

### 2c. Logical Options (Business Rule Implementation)

**Option A — Multi-Select Mobile Sheet Stays Open Until "Done" (Recommended)**
- How it works: On mobile multi-select (`mode="multi"`), tapping options toggles selection live; user taps `Done` (or backdrop / Back button) to close the sheet.
- Risk: Very low — users who pick 1 hub tap the hub + `Done` (2 taps), while users picking 2+ hubs save multiple reopen cycles and never lose scroll position.

**Option B — Keep Mobile Multi-Select Auto-Close on First Pick**
- How it works: Sheet closes after picking 1 option unless reopened.
- Risk: Frustrating for multi-hub tasks; inconsistent with standard mobile bottom-sheet pickers.

**Recommended:** **Option A** — Standard mobile multi-select UX; pairs naturally with the bottom-sheet picker.

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Recommended Approach (Option A) | Alternative Approach (Option B — Inline CSS Only) |
|---|---|---|
| Typing Visibility | ✅ Pin to visual viewport + auto-scroll focused input | ⚠️ Partial; iOS `offsetTop` still drifts |
| Picker Scrolling | ✅ Dedicated portaled bottom sheet with isolated scroll | ❌ Still clipped/cramped inside modal body |
| Keyboard Control | ✅ Blurs active input + never auto-opens keyboard | ✅ Never auto-opens keyboard |
| Speed to Ship | ⚠️ ~3–4 hours + thorough tests | ✅ ~1.5 hours |
| Reversibility | ✅ Pure frontend; 1-commit revert | ✅ Pure frontend; 1-commit revert |
| Desktop Risk | ✅ Zero (strictly gated by `isMobile` & `@media (max-width: 768px)`) | ✅ Zero |

### 2e. Rollout & Backward Compatibility
- **Feature flag required?** No — pure UX enhancement with zero schema/API changes.
- **Database migration required?** No.
- **Mobile app (Capacitor) impact:**
  - Does this break older cached app versions? No.
  - OTA push required after deployment? Yes, standard web/OTA bundle update delivers all improvements immediately to both phone browsers and Capacitor WebViews.
- **Impact on existing users:** Positive only — mobile users get keyboard-safe modals and bottom-sheet pickers; desktop users see zero change.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks
| Risk | Impact | Mitigation |
|---|---|---|
| `interactive-widget=resizes-content` behaves differently across Android Chrome vs iOS Safari | Layout jump or double-shrinking on Android if CSS subtracts keyboard height twice | Use `--visual-viewport-height` directly (which reflects actual visible height on BOTH engines) and never subtract `--keyboard-height` from `100dvh` |
| Portaled mobile picker sheet in `BaseDropdown` intercepts clicks or triggers parent modal's outside-click `onClose` | Tapping an option or backdrop in the picker accidentally closes the parent `TaskModal` | Stop event propagation (`e.stopPropagation()`) on the portaled sheet overlay and container; test explicitly in Vitest |
| `scrollIntoView` firing on focus causes jank during iOS keyboard animation (~250ms) | Input scrolls too early before keyboard finishes animating | Debounce/delay `scrollIntoView({ block: 'center', behavior: 'smooth' })` briefly (e.g., `120ms` after `focusin` + on `visualViewport` keyboard-open transition) and only scroll if the element is actually clipped/obscured |
| `BaseDropdown` consumer passes `fullWidthDropdown` or custom `style` | Inline desktop styles leak into mobile sheet | Only apply `fullWidthDropdown` rect calculation when `!isMobile` |

### 3b. Product Risks
| Risk | Impact | Mitigation |
|---|---|---|
| Users with 1-hub tasks expect 1 tap to select & close | Extra tap on "Done" in multi-select | Make the "Done" button prominent, full-width, thumb-reachable at the bottom of the sheet; single-selects (`City`, `Priority`, `Function`, `Parent Task`) still close in 1 tap |
| Long search lists on mobile without visible search affordance | Users with 50+ employees want to filter quickly | Show a clear search bar at the top of the sheet whenever `searchable && options.length > 6`, just without `autoFocus` |

### 3c. Logical Risks (Edge Cases)
| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| User switches from `Task Summary` input directly to `Charging Hub(s)` picker | Keyboard stays open while sheet slides up | Blur `document.activeElement` before opening the mobile picker sheet |
| User taps search bar inside the mobile picker sheet | Keyboard opens while sheet is open | Picker sheet itself uses `max-height: calc(var(--visual-viewport-height, 100dvh) - 24px)` and pins to `--visual-viewport-top`, so search bar + filtered results stay visible above keyboard |
| Android hardware Back button pressed while mobile picker sheet is open | Parent modal closes instead of picker | Register picker sheet with `useBackButtonClose(isMobile && isOpen, () => setIsOpen(false))` |
| Disabled dropdown (`disabled={true}`) tapped on mobile | Sheet opens for read-only field | Guard `if (disabled) return;` before blurring or opening |
| Empty options list (`options = []`) | Blank sheet | Render clean `emptyState` or `"No options available"` inside the sheet |

### 3d. Testing Plan

**Automated Vitest + React Testing Library tests (`npx vitest run`):**
```
[ ] TEST 1 — useVisualViewport sets --visual-viewport-height, --visual-viewport-top, --keyboard-height, and body[data-keyboard="open"] on mobile (<= 768px) and cleans up on desktop (> 768px)
[ ] TEST 2 — useVisualViewport scrolls focused input inside a modal scroll container into view when keyboard opens (without breaking desktop)
[ ] TEST 3 — BaseDropdown on mobile renders portaled bottom-sheet picker, blurs active element on open, and NEVER auto-focuses the search input (even when options.length > 5)
[ ] TEST 4 — BaseDropdown on mobile hides search bar when options.length <= 6 and shows tap-to-search bar when options.length > 6
[ ] TEST 5 — BaseDropdown on mobile multi-select keeps sheet open across multiple selections and closes on "Done" or backdrop click without closing parent modal
[ ] TEST 6 — BaseDropdown on mobile single-select closes immediately on option tap
[ ] TEST 7 — BaseDropdown on desktop preserves inline dropdown behavior and auto-focuses search input as before
[ ] TEST 8 — Disabled BaseDropdown does not open sheet on mobile
[ ] TEST 9 — Empty state renders cleanly inside mobile picker sheet
```

**Manual Viewport Verification Checklist:**
```
[ ] 360px / 390px / 428px phone browser (portrait + keyboard open): Add Task, Edit Task, Employee Form, Employee Status Change, Attendance Suggest Edit, Single Employee Bulk Update, Draft Invoice Modal, User Editor Modal, Rejection Modal, Submission Modal
[ ] 1440px desktop viewport: Confirm ZERO visual or behavioral differences across modals and dropdowns
```

### 3e. Rollback & Reversibility
**Is this change reversible without data loss?** ✅ Yes — 100% frontend UI/CSS/hook changes with zero database or backend impact.

**Rollback procedure:**
1. Revert the commit(s) touching `index.html`, `useVisualViewport.js`, `BaseDropdown.jsx`, and the modal/form CSS files.
2. Redeploy web / trigger Capacitor OTA push.

---

## Implementation Notes

**Status at implementation:** `Implemented` (2026-12-03)

**Deviations from plan:**
- Kept `Priority` in `HubTaskForm` on `CustomSelect` (which now opens a zero-search, 1-tap mobile bottom sheet because it has 4 `<= 6` options) rather than introducing duplicate Priority chip UI, maintaining strict modularity.
- Also fixed a pre-existing invalid nested `<button>` inside `BaseDropdown`'s trigger clear action (`<span role="button">`).

**Final migration name(s):** N/A

**Unexpected discoveries:**
- `useVisualViewport()` was previously mounted twice (`App.jsx` and `MobileLayout.jsx`); consolidated to a single root mount in `App.jsx`.
- Post-edit bug-hunt caught two subtle issues before shipping: (1) `useVisualViewport` needed to clamp `--visual-viewport-top` to `0px` whenever `isKeyboardOpen` is false so `applyViewportVars()` on blur couldn't re-apply a lingering iOS `vv.offsetTop`, and (2) `DropdownSystem.css` needed its own `@keyframes bdFadeIn` so `BaseDropdown` mobile sheets never depend on `TaskModal.css` being loaded.

**Follow-up items / future iterations:**
- Real-device verification on iPhone Safari/Chrome and Android Chrome (Gboard/Samsung Keyboard) across portrait & landscape orientations.

---

## Amendment: 2026-12-03 — Phone "Quick Composer" for HubTaskForm (Option 1)
**Type:** Minor (presentation-only adaptive component swap on `isMobile`)
**Requested Change:** Replace the stacked 8-box Add Task layout on phones with a clean Quick Composer and remove the redundant `City` field on phone (auto-deduced from the picked hub).
**Implemented:** Created [HubTaskMobileComposer.jsx](../../src/verticals/ChargingHubs/HubTaskMobileComposer.jsx) + [HubTaskMobileComposer.css](../../src/verticals/ChargingHubs/HubTaskMobileComposer.css), added `groupByCity` to [HubSelector.jsx](../../src/verticals/ChargingHubs/HubSelector.jsx), synced `city` from hub selection on mobile in [HubTaskForm.jsx](../../src/verticals/ChargingHubs/HubTaskForm.jsx), and added [HubTaskMobileComposer.test.jsx](../../src/verticals/ChargingHubs/HubTaskMobileComposer.test.jsx).
**Approved:** Yes (user selected Option 1)
