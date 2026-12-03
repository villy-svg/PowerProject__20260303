---
name: Adaptive UI Strategy
description: Rules for handling Larger screens (Desktop) and Smaller screens (Mobile) with distinct, optimized interfaces. Ensures high-density management for desktop and focused action for mobile.
---

# Adaptive UI Strategy

This skill defines how PowerProject handles the fundamental differences between desktop and mobile experiences. We prioritize **Adaptive rendering** (swapping components) over pure **Responsive design** (squishing components) for complex views.

## 1. The Core Philosophy
- **Desktop (High Density)**: Optimized for precision, multi-tasking, and data-heavy management. Use full tables, side-by-side grids, and hover-based interactions.
- **Mobile (Focused Action)**: Optimized for thumb-driven, single-task focus. Use vertical stacks, bottom trays (sheets), and 44px+ touch targets.

## 2. Breakpoint Standards
Always use these standardized breakpoints from `useIsMobile()` and CSS media queries:

| Device Category | Breakpoint | CSS Variable Reference |
| :--- | :--- | :--- |
| **Phone** | `≤ 480px` | `@media (max-width: 480px)` |
| **Tablet / Mobile** | `≤ 768px` | `@media (max-width: 768px)` |
| **Small Laptop** | `769px - 1280px` | Use `clamp()` for fluid spacing; avoid sidebar overflow. |
| **Desktop** | `> 1280px` | Full high-density management layout. |

## 3. Implementation Patterns (Adaptive vs Responsive)

### A. Component Swapping (Adaptive)
For complex data views (like Kanban or Management Tables), **swap the entire component tree** rather than forcing a desktop table to fit a mobile screen.

```jsx
import { useIsMobile } from '../hooks/useIsMobile';

function ClientManagement() {
  const { isMobile } = useIsMobile();

  return (
    <div className="management-container">
      {isMobile ? <ClientMobileList /> : <ClientDesktopTable />}
    </div>
  );
}
```

### B. CSS Separation
- **Desktop First**: Write base styles for desktop (default).
- **Mobile Scoping**: Wrap ALL mobile-specific overrides in `@media (max-width: 768px)`.
- **Isolation**: Mobile-specific classes (e.g., `.mobile-only-tray`) should not even exist in the DOM on desktop if possible.

## 4. Interaction Paradigms

### Desktop (Precision)
- **Hover**: Use hover for tooltips, row highlights, and appearing action buttons.
- **Multi-select**: Support `Shift+Click` or `Ctrl+Click` for bulk actions.
- **Keyboard**: Implement shortcuts (Esc to close, Enter to save).
- **Right-Click**: Context menus are acceptable for advanced users.

### Mobile (Touch)
- **Touch Targets**: Minimum `44px x 44px`. Add padding, not just size.
- **No Hover**: Essential information/actions MUST be visible without hover.
- **Gestures**: Prefer vertical scrolling. Avoid horizontal scroll unless it's a specific nav bar or carousel.
- **Bottom Trays**: Use bottom-anchored "sheets" for actions/filters instead of centered modals.

## 5. Navigation & Layout

### Desktop Layout
- **Sidebar**: Fixed or collapsible left navigation.
- **Master Header**: Persistent top bar with breadcrumbs and primary "Add" actions on the right.
- **Modals**: Centered overlays for forms.

### Mobile Layout
- **Bottom Nav**: Persistent icons for primary verticals.
- **Top-Down Menu**: The "Menu" button should trigger a top-down tray for secondary navigation.
- **Drawer/Sheet**: Forms should open as a full-screen drawer or a large bottom sheet.

## 6. Data Density & Presentation

| Element | Desktop Pattern | Mobile Pattern |
| :--- | :--- | :--- |
| **Tables** | Multi-column, sortable, fixed headers. | Convert to "Cards" or "List Items". |
| **Grids** | 3-4 columns (Auto-fit). | 1 column (Stack). |
| **Forms** | Side-by-side fields (2 columns). | Single column, large labels. |
| **Modals** | `max-width: 600px`, centered. | `width: 100%`, anchored to bottom or full-screen. |

## 7. Performance & Constraints
- **Blur Effects**: Reduce `backdrop-filter: blur()` intensity on mobile to prevent GPU lag.
- **Animations**: Use `transform: translate3d` for hardware acceleration. Keep mobile transitions shorter (200ms vs 300ms).
- **Hidden Content**: Use `display: none` for mobile elements on desktop and vice-versa to reduce accessibility tree bloat.

## 8. Shell Architecture Integration

Starting with Phase 2, adaptive rendering is enforced at the **shell level** rather than via inline `useIsMobile` guards:

- **`LayoutShell`** orchestrates which shell (Desktop vs Mobile) to render
- **`DesktopLayout`** and **`MobileLayout`** swap the chrome around shared content
- **`ContentRouter`** renders page content with zero shell-awareness

For complete details, see:
- [Shell Architecture System](file:///c:/Users/villy/OneDrive/Documents/PowerPod%20New/Coding%20Practice/PowerProject/.agent/skills/shell-architecture-system/SKILL.md) — rules for the shell system
- [Phased Refactoring Roadmap](file:///c:/Users/villy/OneDrive/Documents/PowerPod%20New/Coding%20Practice/PowerProject/.agent/skills/phased-refactoring-roadmap/SKILL.md) — tracks Phase 1/2/3 progress
- `runbooks_phase2/` — verbatim implementation runbooks

## 9. Mobile Modals, Virtual Keyboards & Pickers (2025–2026 Standards)

All modals, drawers, forms, and option pickers rendered on phone browsers (iOS Safari, iOS Chrome, Android Chrome) and Capacitor WebViews MUST follow these rules:

### A. Visual Viewport & Virtual Keyboard Avoidance
- **Viewport Meta Tag (`index.html`)**: Always include `interactive-widget=resizes-content` alongside `viewport-fit=cover` so Android Chrome natively shrinks `position: fixed` and `dvh` containers above the software keyboard.
- **Single Global Viewport Sync (`useVisualViewport`)**: Mount `useVisualViewport()` ONCE at the root (`App.jsx`), never duplicated in child shells. It exposes `--visual-viewport-height`, `--visual-viewport-top` (`vv.offsetTop`), `--keyboard-height`, and `body[data-keyboard="open"]` strictly for viewports `<= 768px`.
- **Never Rely on `position: fixed; bottom: 0` Alone When Keyboard Opens**: On `body[data-keyboard="open"]`, pin every modal/drawer overlay to `top: var(--visual-viewport-top, 0px); height: var(--visual-viewport-height, 100dvh); bottom: auto;` so iOS Safari vertical panning never strands modals off-screen or underneath the keyboard.
- **iOS Safari Stuck-`offsetTop` Reset**: On `focusout` (when no other editable control takes focus), reset `--visual-viewport-top` to `0px` and `window.scrollTo(0, 0)` so iOS never leaves a lingering top gap after keyboard dismissal.
- **Focused Input Always Visible**: Every modal scroll area MUST declare `scroll-padding-bottom` (at least `84px` / sticky footer height + buffer) and `useVisualViewport` scrolls focused inputs/textareas into the visible center (`scrollIntoView({ block: 'center', behavior: 'smooth' })`) when the keyboard opens.
- **Keyboard-Open & Landscape Compaction**: When `body[data-keyboard="open"]` or `@media (max-height: 500px) and (max-width: 900px)`, keep modal headers slim and footers single-row (never stacked vertically) to maximize typing space.
- **Scroll Containment**: Use `overscroll-behavior: contain` on modal scroll containers and `overflow: hidden; overscroll-behavior: contain` on modal backdrops instead of `body { position: fixed }` scroll-lock hacks.

### B. Mobile Pickers & Dropdowns (`BaseDropdown`)
- **Bottom-Sheet Picker on Mobile (`isMobile`)**: Never render inline `position: absolute` dropdown menus inside scrolling modals on phones. Portal the picker as a dedicated **Bottom Sheet** to `document.body` with a `48px`-target drag handle (supporting swipe-down-to-dismiss), backdrop tap dismiss, and `useBackButtonClose` integration.
- **Aggressive Keyboard Dismissal**: Opening any mobile picker MUST blur `document.activeElement` first and MUST NEVER auto-focus the search input. For lists with `<= 6` options, omit the search bar completely; for `> 6` options, show an optional tap-to-search bar that only opens the keyboard when tapped.
- **Multi-Select Stay-Open Pattern**: On mobile `mode="multi"`, keep the bottom sheet open across taps and provide a thumb-zone sticky **"Done"** button. Single-select (`mode="single"`) closes immediately on tap.
- **Small Fixed Option Sets (2–5 Mutually Exclusive Choices)**: Prefer visible inline segmented tap chips (zero-click scanning) or a compact no-search bottom sheet over searchable dropdowns.

### C. Mobile Form Ergonomics
- **16px Input Floor**: All mobile `<input>`, `<textarea>`, and `<select>` controls (`<= 768px`) MUST compute to at least `16px` (`font-size: max(1rem, 1em)`) to prevent iOS WebKit auto-zoom.
- **44px–48px Touch Targets**: All modal close buttons, picker option rows, checkboxes, and drag handles MUST meet `>= 44px` (`48px` preferred for picker rows and drag handles).
- **Smart Keyboard Hints**: Set `enterkeyhint` (`next`, `done`, `search`) and `inputmode` (`numeric`, `tel`, `email`) on form inputs to minimize keyboard layout switching.

## 10. Verification Checklist
- [ ] Does the UI work at `360px` (Small Phone)?
- [ ] Does the UI work at `1024px` (Small Laptop)?
- [ ] Are all touch targets at least `44px` (`48px` for picker rows/drag handles)?
- [ ] Are all mobile inputs `>= 16px` font-size (no iOS auto-zoom)?
- [ ] Does focusing an input inside a modal keep the typed text visible above the virtual keyboard?
- [ ] Does opening a mobile picker dismiss any open keyboard and avoid auto-focusing search?
- [ ] Did you swap components for complex views (Adaptive) rather than just resizing (Responsive)?
- [ ] Is there **ZERO** impact on desktop layout when adding mobile styles?
- [ ] Are shell-specific styles in the correct CSS file (DesktopLayout.css vs MobileLayout.css)?
- [ ] Does ContentRouter have zero awareness of the active shell?
