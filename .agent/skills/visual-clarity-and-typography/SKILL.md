---
name: visual-clarity-and-typography
description: Enforces human-scannable UI with a 2-3 focal-point cognitive budget, single Inter font family, strict 4-token type scale, sentence-case labels, neutral modal headers, single vertical alignment rail, and global systemSheets primitives across desktop and mobile.
---

# Visual Clarity, Cognitive Load & Typography Restraint

Use this skill whenever designing, building, or refactoring **any** UI screen, modal, drawer, or card in PowerProject.

## 1. The 2–3 Item Cognitive Budget
A person looking at a screen—especially on a phone—can perceive **at most 2–3 primary pieces of information** at once.
- Name the **1–3 things** the user needs to decide or verify on this screen and place ONLY those above the fold.
- Demote secondary context (derived calculations, partner classification, switches, overrides, notes) into clean flat hairline rows below or behind progressive disclosure.

## 2. Single Font Family & Strict 4-Token Scale (Zero Font-Size Soup)
- **Single Font Family:** Use `var(--font-main)` (`Inter`) + `font-variant-numeric: tabular-nums` across ALL text, labels, numeric readouts, inputs, and buttons. Reserve `'JetBrains Mono'` strictly for centralized `.badge-base` status chips (`0.65rem`).
- **Mobile Root & Anti-Zoom:** `src/index.css` sets `clamp(15px, 1vw + 11px, 16px)` and `index.html` sets `maximum-scale=1.0` to suppress iOS focus auto-zoom. **Never** add `font-size: 16px !important` or `max(1rem, 1em)` input inflation overrides — native `<input>`, `<textarea>`, `<select>`, and `<CustomSelect>` triggers MUST share the exact same `var(--font-sm)` size.
- **Allowed Font Tokens (`src/styles/globalTheme.css`):**

| Token | Size | Weight | Usage |
|---|---|---|---|
| `var(--font-xs)` | `0.75rem` | `400–500` | Sentence-case field labels, subtitles, hints, timestamps |
| `var(--font-sm)` | `0.875rem` | `500–600` | **Universal default:** all values, native inputs, dropdown triggers, switches, tabs, mobile modal headers, footer buttons |
| `var(--font-base)` | `1rem` | `400–700` | Desktop modal titles and prominent body prose |
| `var(--font-lg)` | `1.125rem` | `700` | Single hero title input (e.g., `Task summary...`) or top-level section title only |

### Hard Rules
- **Zero raw intermediate sizes:** Never write `0.72rem`, `0.78rem`, `0.82rem`, `0.95rem`, `1.25rem`, `13px`, etc. in component CSS.
- **Box Border = Input Affordance:** A crisp `1px` border signals an editable field; never inflate font size or add bold/color gimmicks to signify an input.
- **Neutral Data & Neutral Headers:** Modal headers render in neutral `var(--text-color)` Sentence case (inherited from `TaskModal.css` / `systemModals.css`). Normal numeric values (including `Units used`) rest in neutral `var(--text-color)` at weight `600` — reserve semantic colors (`--status-warning`, `--status-danger`, `--brand-green`) strictly for real warnings, errors, active states, and primary CTAs.
- **Max 2 Font Weights per Card:** `400–500` (labels/meta) + `600` (values/controls); `700` only on headers or a single hero title.

## 3. Single Vertical Alignment Rail & Global Sheet Primitives
Keep every label and value aligned on one consistent `12px` inner rail (top chips + bottom hairline rows) so nothing zig-zags down the page.

Always compose from `src/styles/systems/systemSheets.css` (imported globally in `globalTheme.css`) rather than writing component-specific duplicates:
- **Typography:** `.sys-field-label`, `.sys-field-value`, `.sys-field-value--warning`, `.sys-field-sub`
- **Primary Summary / Editable Chips (Top):** `.sys-chip-grid`, `.sys-chip`, `.sys-chip--editable`, `.sys-chip--filled`, `.sys-chip--full`, `.sys-chip-input`
- **Secondary Flat Hairline Rows (Bottom):** `.sys-flat-list`, `.sys-flat-row`, `.sys-flat-row--first`, `.sys-flat-row--stack`, `.sys-flat-row__head`, `.sys-flat-row__text`, `.sys-flat-row__control`
- **Toggle Switch:** `.sys-switch`, `.sys-switch--warn`

## 4. Zero Duplicate Data & Clear Badge vs. Button Distinction
- **State every fact once per viewport:** Never repeat operator name, date, or status twice.
- **Cut filler prefixes:** Omit `"Submitted by "`, `"in app"`, `"Please enter..."`.
- **Badge vs. Button:** Read-only tags belong in the context strip; action rows use neutral tonal surfaces with unmistakable buttons.

## 5. Pre-Ship Typography & Clarity Audit
Before concluding any UI task, verify:
1. Zero non-token `font-size` values in touched CSS (only `var(--font-xs|sm|base|lg)` + `0.65rem` badges/compact cells + `>= 1.8rem` display icons) and zero dead `16px !important` / `max(1rem, 1em)` input inflation rules.
2. Single font family (`Inter` + `tabular-nums`) across all sibling fields; Sentence-case labels; neutral modal header.
3. Top chips and bottom hairline rows share the same `12px` inner left/right rail — zero indentation drift.
4. No decorative accent colors or bold soup on normal numeric readouts; box border alone signifies editable inputs.
5. Global `.sys-*` classes reused from `systemSheets.css` with zero duplicated CSS in sub-files.
