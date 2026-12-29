# UI & Design System Enforcement

These rules ensure visual consistency and adherence to the PowerProject premium design aesthetics.

## 1. Zero Inline Styling
- **Strict Prohibition**: The `style={{}}` prop or inline HTML styles are **strictly prohibited**.
- **External CSS**: All styling MUST use CSS classes defined in external stylesheets.

## 2. Design System Tokens (No Hardcoded Colors)
- **CSS Variables Only**: You MUST use established CSS variables for all colors, spacing, and border radii (e.g., `var(--brand-green)`, `var(--radius-squircle)`).
- **No Hex Codes**: Hardcoded hex colors are prohibited. Introducing new palettes requires explicit user permission.

## 3. Primary Action Buttons (1-Primary-CTA Rule)
- **One Halo CTA per Bar/Footer**: Max **1** `.halo-button` per modal footer or action group — reserved strictly for the primary submit/create action.
- **Quiet Secondary Actions**: Secondary actions (Cancel, Upload Only, Export/Import) use neutral ghost/outline buttons with no glow.
- **No Solid Fills**: Do not use solid fill buttons for primary actions unless specifically designated by a component's active state.

## 4. Unified 4-Color Status Palette
All status, priority, and attendance indicators must strictly use:
- **Danger**: `var(--status-danger)` (`#f43f5e`)
- **Warning**: `var(--status-warning)` (`#f59e0b`)
- **Neutral**: `var(--status-neutral)` (`#3b82f6`)
- **Success**: `var(--status-success)` (`#10b981`)
*(Note: Direct usage of `#ef4444` is deprecated).*

## 5. Standardized Forms & Dropdowns (Single-Border Rule)
- **Max 1 Border Layer**: Never stack a bordered `.form-group` around a bordered `.form-input-container` (box-in-a-box). Use `.form-group` for spacing/tonal grouping only; put the single border on the interactive input/control itself.
- **Master Dropdowns**: All `<select>` dropdowns must use `.master-dropdown` to avoid default browser styling (white backgrounds on options).

## 6. Glow vs Border Conflict
- **Choose One**: Use *either* an ambient glow (`box-shadow`) *or* a border. Do not stack both on the same active element unless one is near-invisible (like the default `.halo-button` resting state).

## 7. Visual Cleanliness Limits
- **No Duplicate Copy**: Never repeat helper/disclaimer text in both the body and sticky footer.
- **No Idle Animations**: Never use infinite/pulsing animations on resting badges or status elements.
- **Phone Footer Budget (`<= 480px`)**: Single-row `>= 44px` actions, `>= 16px` inputs, no sticky footer disclaimers, and omit redundant `Cancel` buttons (`.sys-footer-cancel`) when a modal header `×` already exists.
- **Canonical Modal Footers (§16)**: Use `.sys-modal-footer` (symmetrical equal-width `flex: 1 1 0` columns by default across 1, 2, or 3 buttons — centered, 50/50, or 33/33/33). Patterns 1–4 (Review, Form, View-only, Maintenance) use borderless, no-background Sentence-case (`0.875rem`, `600`) buttons differentiated by color (`var(--brand-green)`, `var(--text-secondary)`, `var(--status-danger)`). View-only modals render **no footer** (`0px`). Rare/maintenance actions use quiet inline `.sys-inline-action` links in the modal body. Only headerless high-impact `ConfirmDialog` (`.sys-confirm-actions`, Pattern 5) uses a tinted `1px` hairline CTA button.
