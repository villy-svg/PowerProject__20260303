---
name: PowerProject UI Design System
description: Core UI conventions and design rules for the PowerProject application. Must be followed for ALL UI changes — buttons, badges, modals, colors, and typography. Never introduce hardcoded hex colors or new styling patterns without referencing these rules first.
---

# PowerProject UI Design System

## 1. Theme Variables (Source of Truth)
All colors and spacing MUST use CSS variables. **Never use hardcoded hex colors for theme elements.**

### Core Variables (`App.css`)
```css
/* Light Mode */
--bg-color: #fcfcfd;
--text-color: #18181b;
--brand-green: #0d9488;      /* Teal 600 */
--border-color: #e4e4e7;

/* Dark Mode */
--bg-color: #09090b;
--text-color: #f4f4f5;
--brand-green: #2dd4bf;      /* Teal 400 */
--border-color: #3f3f46;

/* Halo Glow System */
--halo-glow: rgba(13, 148, 136, 0.2);    /* Light */
--halo-bg:   rgba(13, 148, 136, 0.05);
--halo-glow: rgba(45, 212, 191, 0.15);   /* Dark */
--halo-bg:   rgba(45, 212, 191, 0.05);
```

**Rule**: Ask the user for explicit permission before changing any color-related CSS variable or introducing a new palette.

---

## 2. Halo Buttons (`.halo-button`)
The **primary interactive element** throughout the app.

### Characteristics
- **Background**: `var(--halo-bg)` — a very subtle semi-transparent tint of brand green.
- **Border**: `1px solid color-mix(in srgb, var(--brand-green), transparent 60%)` — a soft, semi-transparent brand green stroke.
- **Text color**: `var(--brand-green)` — inheriting the teal palette.
- **Box shadow**: `0 0 3px var(--halo-glow)` — an ultra-subtle ambient glow.
- **Backdrop filter**: `blur(4px)` — glassmorphism effect.
- **Uppercase text**, `font-weight: 800`, `letter-spacing: 0.5px`.

### Hover State
- Background intensifies to `color-mix(in srgb, var(--brand-green), transparent 85%)`.
- Border becomes solid: `border-color: var(--brand-green)`, `border-width: 2px`.
- Glow amplifies: `box-shadow: 0 0 20px var(--halo-glow)`.
- Subtle lift: `transform: translateY(-1px)`.

### Usage
```jsx
<button className="halo-button">Submit for Review</button>
<button className="halo-button">+ New</button>
```

**Rule (1-Primary-CTA)**: Max **1** `.halo-button` per modal footer or action group — reserved strictly for the primary action (e.g., `+ New`, `Submit for Review`). Secondary actions (`Cancel`, `Upload Only`, `Export`, `Import`) MUST use quiet ghost/neutral outline buttons with no glow. Do NOT use solid-fill buttons for primary actions.

---

## 3. Standardized Badge System (Neutral Premium)
All metadata chips (Hub, Dept, Role, Function, Assignee) and Priority indicators MUST use this unified system to ensure pixel-perfect alignment.

### A. Technical Specification
- **Typography**: `'JetBrains Mono', monospace`, `font-weight: 800`, `font-size: 0.65rem` (`0.6rem` on mobile).
- **Geometry**: `4px` border-radius (Strict: No pills), `1px 8px` padding, `min-height: 20px` (`18px` on mobile).
- **Layout**: `display: inline-flex`, `align-items: center`, `line-height: 1`, `text-transform: uppercase`, `letter-spacing: 0.5px`.
- **Transitions**: `all 0.2s ease`.

### B. The "Neutral Metadata" Rule
All infrastructure/system metadata MUST be neutralized to avoid visual noise.
- **Background**: `rgba(255, 255, 255, 0.05)`.
- **Border**: `1px solid var(--border-color)`.
- **Text Color**: `var(--text-color)` at `opacity: 0.7`.
- **Usage**: Hub codes, Function codes, Assignee status, Department/Role names.

### C. The "Semantic Priority" Rule
Only task status/priority indicators are allowed to use vibrant colors — always via the §7 CSS tokens (never hardcoded hex):
- **Urgent**: `var(--status-danger)` (Rose)
- **High**: `var(--status-warning)` (Amber)
- **Medium**: `var(--status-neutral)` (Blue)
- **Low**: `var(--status-success)` (Emerald)
- **Rule**: These MUST still share the technical typography and geometry of the Neutral badges to maintain alignment.

### D. Implementation (CSS Classes)
```css
/* All these MUST inherit from the base definition in globalTheme.css */
.hub-badge, .dept-badge, .role-badge, .tile-function-badge, .assignee-badge-base, .card-priority {
   /* Base styles managed centrally */
}
```

---

## 4. Selected State (Buttons in Selector Groups)
For toggle/selector button groups (e.g., capability level selectors in modals):

```css
/* Selected (Active) — Halo pattern */
.v-lvl-btn.active {
  border: 2px solid var(--brand-green);
  background: rgba(16, 185, 129, 0.15);
  color: var(--brand-green); opacity: 1;
}
```

**Rule**: Selected states use a **2px border + subtle tint** (halo style), NOT solid fills.

---

## 5. Modals
- **Overlay**: `position: fixed; inset: 0; background: rgba(0,0,0,0.6); backdrop-filter: blur(4px);`
- **Body**: rounded corners (`border-radius: 24px` — Squircle), border `1px solid var(--border-color)`, background `var(--bg-color)`.
- **Footer actions**: `.halo-button` for confirmations.

---

## 6. Typography (UI Typography & Design Rules)

### A. Core Fonts
- **Technical Metadata**: `'JetBrains Mono', monospace` (Badges, Codes, IDs).
- **Core Interface**: `'Inter', system-ui, sans-serif` (Body, Labels, Titles).
- **Micro-labels**: `0.65rem`, `font-weight: 800`, `text-transform: uppercase`, `letter-spacing: 0.5px`.

### B. Typography Scale (Strict Enforcement)
Do not use arbitrary font sizes. Use predefined classes/variables:
- **Page Headers**: `text-2xl font-bold` (Title Case)
- **Section Headers**: `text-lg font-semibold` (Title Case)
- **Standard Text/Inputs**: `text-sm font-normal` (Sentence case)
- **Tags/Badges**: `text-xs font-medium tracking-wide uppercase`

### C. Casing Standards
- NEVER use ALL CAPS for headings, paragraphs, or standard labels.
- ONLY use ALL CAPS for system tags (e.g., 'ACTIVE', 'ADMIN'), small action buttons, or table column headers.
- Use **Title Case** for navigation items (e.g., 'User Management', 'Leave Manager').
- Use **Sentence case** for descriptions, tooltips, and placeholder text.

### D. Hierarchy
Ensure distinct visual hierarchy:
- A page title must always be visually heavier than a section title.
- Diminish secondary information (like timestamps or IDs) using lighter text colors (e.g., `text-gray-400` / `var(--text-color)` with lower opacity), not just smaller text.

---

## 7. Global Unified 4-Color Status Palette
To prevent cognitive overload and ensure high visibility without eye strain, all priority and attendance indicators MUST use this single unified 4-color semantic palette.

### The Semantic Status Tokens
- **Danger (`var(--status-danger)`)**: Rose Red (`#f43f5e`). Soft, legible red.
- **Warning (`var(--status-warning)`)**: Amber (`#f59e0b`). Muted orange.
- **Neutral (`var(--status-neutral)`)**: Azure Blue (`#3b82f6`). Calm, highly visible blue.
- **Success (`var(--status-success)`)**: Emerald Green (`#10b981`). Vibrant but soft green.

### Domain Mappings
This palette strictly maps to the following domains:

| Semantic Token | Priority Level | Attendance Status |
|----------------|----------------|-------------------|
| **Danger**     | Urgent         | Absent            |
| **Warning**    | High           | Leave             |
| **Neutral**    | Medium         | Week-Off          |
| **Success**    | Low            | Present           |

**Rule**: These are the ONLY allowed semantic colors. They MUST be referenced via variables, never hardcoded. 
**Rule**: Do NOT use `#ef4444` directly; it has been deprecated for being too aggressive visually.
---

## 9. Standard Form Styling (Single-Border Minimalism)
Forms MUST stay flat and scannable with **at most 1 border layer per control** (never a bordered box inside another bordered box).

### A. Form Groups (`.form-group`)
- Use `.form-group` for spacing and label-to-control grouping (`display: flex; flex-direction: column; gap: 6px;`) — **no outer border or card chrome** (especially on mobile `<= 768px`).
- Rely on whitespace (`16px` vertical gap) and tonal layering (§15.A) instead of wrapping every field in a box.

### B. Interactive Controls (`.form-input-container`, `input`, `textarea`, `select`)
- Put the single subtle border (`1px solid var(--border-color)`) on the interactive control itself.
- **Background**: `var(--halo-bg)`, **Radius**: `var(--radius-button)`, **Min-Height**: `44px`.
- **Focus**: Highlight border to `var(--brand-mint)` / `var(--brand-green)` with **no stacked glow** (§15.B).
- **Mobile (`<= 768px`)**: Always `font-size: max(1rem, 1em)` (`>= 16px`) to prevent iOS Safari auto-zoom.

### C. Layout & Density
- **Grids**: Use `.form-row-grid` (`16px` gap) on desktop; single column on mobile (`<= 768px`).
- **Labels**: Compact technical labels (`0.72rem`, `font-weight: 700`, `opacity: 0.75`).

**Rule**: Inherit base tokens from `ManagementForms.css`. Never nest bordered cards around bordered inputs.

---

## 10. Master Dropdown System (`.master-dropdown`)
To maintain the premium dark aesthetic, ALL dropdown (`<select>`) elements MUST use the standardized master style for consistency, especially to avoid the default white background on options.

### Stylistic Requirements
- **Background**: `var(--halo-bg)` with a solid `#0b1314` fallback for the `<option>` list in dark mode.
- **Text Color**: `var(--brand-green)` for the selected value, `var(--text-color)` for list options.
- **Border**: `1px solid var(--border-color)`, focuses to `var(--brand-green)`.
- **Custom Arrow**: Always use the SVG chevron arrow instead of the browser default.

### Implementation
```css
/* Import the master system in your component CSS */
@import '../../styles/DropdownSystem.css';
```
Apply the `.master-dropdown` class directly to `<select>` elements in JSX.

**Rule**: All dropdowns in management forms (Clients, Employees, Hubs) MUST use `.master-dropdown`. Never leave dropdown options to default browser styling (white background).

## 11. Small Laptop Responsiveness (11" & 13")
To ensure the application remains functional on high-density 11" and 13" laptops (e.g., MacBook Air, Surface Go), ALL layouts MUST follow these scaling rules.

### Breakpoints
- **Large Laptop**: `1440px`
- **Small Laptop/Tablet Landscape**: `1200px` (Target for 11"/13" screens)
- **Tablet / Mobile**: `<1024px`

### Core Constraints
1.  **Dynamic Spacing**: Use `clamp()` for paddings and margins to prevent "overflow death" on small screens.
    -   Example: `padding: clamp(1rem, 3vw, 2.5rem);`
2.  **Horizontal Scrolling**: Tables and long lists MUST be wrapped in `.responsive-table-wrapper` with `overflow-x: auto`. Do NOT force-squish columns.
3.  **Flex Wrapping**: Container flex-bases should be fluid. Sidebar and Main Area ratios MUST shift to 1:0 (hidden sidebar) or reduced width below `1200px`.
4.  **Font Scaling**: Root font size should decrease from `16px` to `15px` or `14px` on narrow viewports to preserve layout integrity.

**Rule**: New designs MUST be tested at `1280x800` (13" sim) and `1024x768` (11" sim) to ensure no UI elements overlap or become inaccessible.

---

## 12. Apple-Inspired Premium Design Standards
To maintain a world-class, "Apple-level" feel, all UI changes MUST adhere to these premium design principles.

### A. The "Squircle" Standard (Continuous Curves)
Avoid simple geometric rounded corners (e.g., `12px`). Use the **Squircle** curvature for an organic, approachable feel.
- **Global Token**: `var(--radius-squircle)` (24px) for cards, modals, and layouts.
- **Button Token**: `var(--radius-button)` (12px) for interactive elements.
- **Rule**: Never use `4px` or `8px` for primary cards; they must be generous (`24px`).

### B. Materials & Layering (Glassmorphism)
Everything should feel like it has physical depth and realistic material properties.
- **Glass Finish**: Use `backdrop-filter: blur(var(--glass-blur))` (15px-20px) for headers, modals, and floating cards.
- **Shadows**: Use `var(--shadow-premium)` for soft, expansive depth. Elements should feel like they "float" above the midnight canvas.
- **Satin Accents**: Borders in dark mode should be extremely subtle (`rgba(255,255,255,0.08)`) to create a "satin" edge, not a harsh outline.

### C. Fluid Typography & Spacing
Designs must feel balanced regardless of screen size.
- **Proportional Scaling**: Always use `clamp()` for font sizes and padding.
- **Breathing Room**: Prioritize white space. If a layout feels cramped, increase the gap or padding using `clamp(1rem, 5vw, 3rem)`.
- **Weight Hierarchy**: Use `800` for titles, `600` for subtitles, and `400-500` for body text.

### D. Sophisticated Midnight Palette
Avoid aggressive saturations. Use colors functionally (to signify status), not structurally (as borders or backgrounds).
- **Core Environment**: Midnight Black (`#050505`) or Deep Space Gray (`#121214`).
- **Accent Palette**: Sophisticated Mint (`#70f3da`) and Electric Blue (`#60a5fa`).
- **Rule**: Use the mint/blue accents only for status, icons, or text highlights.

---

## 13. General Rules Summary
| Rule | Policy |
|------|--------|
| Prohibited Colors | ❌ Hardcoded Hex, Neon/Aggressive Saturations — always use CSS variables |
| Theme / Palette Changes | 🔒 Requires explicit user permission |
| Corner Radius | ✅ `var(--radius-squircle)` (24px) for major cards, `var(--radius-button)` (12px) for controls |
| Action Buttons | ✅ Max 1 `.halo-button` per footer/bar (primary CTA only); secondary actions use quiet ghost/outline buttons; no solid fills |
| Badge Backgrounds | ✅ Semi-transparent / `color-mix()` only |
| Selected States | ✅ Halo border or subtle tint (no solid fills, never both border + glow) |
| Spacing & Fonts | ✅ `clamp()` for fluid responsiveness |
| Depth | ✅ `backdrop-filter` and `var(--shadow-premium)` |
| Assignee Badges | ❌ Only render in vertical-specific tile components (e.g., `HubTaskTile`) |
| Layout Consistency | ✅ Must be tested at 1024px (11") and 1280px (13") |

---

## 14. Mobile Viewport Adaptations

All mobile-specific styles MUST follow these rules to ensure zero impact on the desktop experience.

### A. Breakpoints
| Name | Max-Width | Target Devices |
|------|-----------|----------------|
| **Tablet** | `768px` | iPads, Android tablets, small laptops in portrait |
| **Phone** | `480px` | All smartphones (iPhone SE to iPhone Pro Max) |

### B. Touch Target Minimum
- **Rule**: ALL interactive elements (`button`, `a`, `select`, `input`, `[role="button"]`) MUST have `min-height: 44px` and `min-width: 44px` on mobile viewports.
- **Source**: Apple Human Interface Guidelines + Material Design 3.
- **Input Font Size**: All text inputs MUST be `font-size: 16px` minimum on mobile to prevent iOS Safari auto-zoom.

### C. Design Token Scaling
| Token | Desktop | Tablet (768px) | Phone (480px) |
|-------|---------|-----------------|----------------|
| `--radius-squircle` | 24px | 20px | 16px |
| `--radius-button` | 12px | 10px | 8px |
| `--glass-blur` | 20px | 14px | 12px |
| `--shadow-premium` | `0 12px 40px` | `0 8px 24px` | `0 4px 16px` |

### D. Safe Area Handling
- **Rule**: Use `env(safe-area-inset-*)` for padding on edges that touch the screen boundary.
- **Pattern**: Define CSS variables `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` with `env()` fallback.
- **Prerequisite**: `<meta name="viewport" content="viewport-fit=cover">` must be in `index.html`.

### E. Mobile Navigation
- **Desktop**: Left sidebar (always visible or toggle).
- **Mobile (≤768px)**: Sidebar becomes a full-height overlay (slide from left), triggered by the logo/hamburger button. Overlay has `backdrop-filter: blur(4px)` and semi-transparent background.
- **Phone (≤480px)**: Sidebar takes full viewport width.

### F. Testing Requirements
Test all mobile changes at these viewport widths:
- `360px` — Small Android (Galaxy S series)
- `390px` — iPhone 14 / 15
- `428px` — iPhone 14 Pro Max
- `768px` — iPad Mini / tablet boundary

### G. Zero Desktop Impact Rule
- **Rule**: ALL mobile CSS MUST be inside `@media screen and (max-width: Xpx)` queries.
- **Verification**: After any mobile CSS change, open the app at `1440px` width and confirm ZERO visual differences from the previous state.
- **Violation**: Any mobile CSS that escapes its `@media` query and affects desktop is a blocking bug.

---

## 15. Depth-Layering Color Scale & Visual Minimalism

### A. Preferred Background Palette (Soft Guideline)
These four values define a strict tonal step-ladder from darkest to lightest. Apply them where they make contextual sense — they are **intentional guidelines, not rigid rules**.

| Layer         | Value     | Typical Usage                          |
|---------------|-----------|----------------------------------------|
| Page / Canvas | `#050505` | The outermost backdrop / `<body>`      |
| Sidebar       | `#090909` | Left nav, sub-sidebars, drawer panels  |
| Card          | `#0d0d0d` | Content cards, panels, list items      |
| Hover / Lift  | `#121212` | Hovered row, active card, focused item |

**Intent**: Each layer is only ~4–8 luminance points brighter than the one below it. This creates a subtle sense of depth without needing borders or shadows to separate surfaces. When implementing, prefer this tonal separation over hard outlines.

### B. Glow + Border Conflict Rule ⚠️
- **Preferred**: Use **either** a glow (`box-shadow`) **or** a border — not both on the same element at the same time.
- When a glow is present, the border should be dropped (set to `transparent` or `none`).
- When a border is present (e.g., a focused form block), suppress the ambient glow.
- **Exception**: `.halo-button` in its baseline resting state may retain a very faint border + faint glow together only because they are both near-invisible at rest. On hover, the stronger effect (glow) should dominate and the border can remain but must not be visually doubled.

### C. Border Minimalism Principle
- **Default posture**: Prefer NO border. Let tonal layering (the step-ladder above) do the separation work.
- Introduce a border only when:
  1. Two adjacent surfaces share the same background value (tonal separation is insufficient).
  2. A focusable interactive element needs a clear affordance boundary (form inputs, selects).
  3. A semantic divider is genuinely required (e.g., modal header/body split).
- When a border IS used, default to `1px solid rgba(255, 255, 255, 0.06)` (near-invisible satin edge) — not `var(--border-color)` at full opacity unless the context demands visibility.

### D. Hard Visual Cleanliness Limits (Anti-Clutter Gate)
- **Max 1 primary CTA**: Only 1 `.halo-button` per modal footer or action bar; secondary actions stay quiet (ghost/neutral outline).
- **Max 1 border layer**: Never stack nested borders around form inputs or cards.
- **Zero duplicate copy**: State helper/limit notes once (in context) — never repeat disclaimers in sticky footers.
- **No idle animations**: Never animate resting badges, counters, or background elements (no infinite pulse/bounce).
- **Phone footer discipline (`<= 480px`)**: Single-row `>= 44px` actions, no footer disclaimers, and omit redundant `Cancel` when the modal header already has a `×` close button.

---

## 16. Canonical Modal Footer & Action Bar System

All active modal footers, drawer action bars, and confirmation dialogs MUST use the single canonical system defined in `src/styles/systems/systemModals.css` and `src/styles/systems/systemButtons.css`. Never invent bespoke `.foo-footer` or `.foo-cancel-btn` CSS.

| Pattern | Classes | Visual & Behavior Standard |
|---|---|---|
| **1. Review / Approval Drawers & Action Bars** | `.sys-modal-footer.sys-modal-footer--equal` or `.sys-action-bar` | **Borderless, no background at rest**, equal width & equidistant (`flex: 1 1 0`), identical Sentence-case typography (`0.875rem`, `font-weight: 600`, `38px` desktop / `44px` mobile). Color-only hierarchy: `var(--status-danger)` Reject, `var(--text-secondary)` Revise/Secondary, `var(--brand-green)` Approve. Keep labels concise (e.g., `Approve`, `Revise`, `Reject` — never `Approve & Next`). |
| **2. Form / Create / Edit Modals** | `.sys-modal-footer` (+ `.sys-footer-cancel` on Cancel) | Same borderless, no-background Sentence-case buttons (`0.875rem`, `600`), **symmetrically placed** in equal-width columns (`flex: 1 1 0` — 100% centered for 1 action, 50/50 for 2, 33/33/33 for 3). On `<= 480px`, `.sys-footer-cancel` auto-hides whenever the modal header has `×`, keeping the footer a single centered `44px` row. |
| **3. View-Only / Read-Only Modals** | *(none)* | **Zero footer bar (`0px`).** Dismiss via header `×`, `Escape`, backdrop tap, or Android back button. Never render a sticky `Close` button. |
| **4. Rare / Maintenance Actions** | `.sys-inline-action` / `.sys-inline-action--danger` | Demote rare actions (`Re-open`, `Sync live snapshot`, `Reset mocks`, `Duplicate`, `Recalculate units`) to quiet borderless inline text links inside the modal body — never full-width footer CTAs. |
| **5. High-Impact Confirm Dialogs (No `×`)** | `ConfirmDialog` (`.sys-confirm-actions`) | Headerless high-impact prompts keep 2 equal buttons: borderless quiet `Cancel` + tinted `1px` hairline primary/danger CTA (`0.875rem`, `600`, Sentence case) so irreversible actions command clear attention. |

