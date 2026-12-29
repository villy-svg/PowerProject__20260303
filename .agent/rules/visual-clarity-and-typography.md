# Visual Clarity, Cognitive Load & Typography Restraint

Enforces calm, human-scannable UI across desktop and mobile. Prevents font-size soup, mixed font families, uppercase shouting, indentation zig-zags, and visual overload.

## 1. The 2–3 Focal-Point Rule (Cognitive Budget)
- **Max 2–3 primary pieces of information per viewport:** Put only the essential decision/verification data above the fold (e.g., Photo + Meter # + Reading).
- **Demote everything secondary:** Place secondary calculations, overrides, notes, and infrequently changed controls below the fold or behind progressive disclosure.

## 2. Single Font Family & Strict 4-Token Scale
- **One Font Family Everywhere:** Use `var(--font-main)` (`Inter`) + `font-variant-numeric: tabular-nums` for ALL text, labels, numbers, and controls. Reserve `'JetBrains Mono'` strictly for centralized `.badge-base` status chips (`0.65rem`) — never mix monospace and sans-serif across sibling fields.
- **Zero Hardcoded Font Sizes:** Never write arbitrary `rem`/`px` font sizes (`0.72rem`, `0.78rem`, `0.82rem`, `0.95rem`, `1.25rem`, etc.) in component stylesheets. Use ONLY the 4 tokens in `src/styles/globalTheme.css` (with `15px` mobile root floor in `src/index.css`):
  1. `var(--font-xs)` (`0.75rem`, weight `400–500`): Sentence-case field labels, subtitles, hints, timestamps.
  2. `var(--font-sm)` (`0.875rem`, weight `500–600`): **Universal default** for ALL values, native inputs (`<input>`, `<textarea>`, `<select>`), dropdown triggers, switches, tabs, modal headers (mobile), and footer buttons. (`index.html` sets `maximum-scale=1.0`, so never add dead `16px !important` or `max(1rem, 1em)` input inflation rules.)
  3. `var(--font-base)` (`1rem`, weight `400–700`): Desktop modal titles and prominent body prose.
  4. `var(--font-lg)` (`1.125rem`, weight `700`): Strictly reserved for a single hero title input (e.g., `Task summary...`) or top-level section title.

## 3. Sentence-Case Labels, Neutral Headers & Neutral Data
- **Sentence-Case Labels Everywhere:** All form/drawer field labels use calm muted Sentence case (`Meter #`, `Verified reading (kWh)`, `Hub`, `Priority`) — never uppercase shouting.
- **Neutral Modal Headers:** Modal headers use `var(--text-color)`, Sentence case, weight `700` (inherited canonically from `TaskModal.css` / `systemModals.css` — never override per modal).
- **Box Border = Input Affordance:** A clean `1px` border box signifies an editable field. Never inflate input font sizes or add extra bold/color tricks.
- **Neutral Data by Default:** Rest all values (including derived summaries like `Units used`) in neutral `var(--text-color)` at weight `600`. Use semantic colors (`--status-warning`, `--status-danger`, `--brand-green`) ONLY for real warnings, errors, active states, or primary CTAs.
- **Max 2 Font Weights per Card:** `400–500` (labels/hints) + `600` (values/controls); `700` only on headers/hero titles.

## 4. Single Alignment Rail & Global-First Sheet Primitives
- **Zero Indentation Zig-Zags:** Keep every text line in a modal/sheet on one consistent vertical inner rail (`12px` padding inside both top chips and bottom hairline rows).
- **Global-First Classes (`src/styles/systems/systemSheets.css`):** Call global classes inside components instead of writing bespoke per-modal CSS:
  - Typography: `.sys-field-label`, `.sys-field-value`, `.sys-field-sub`
  - Top Summary / Editable Chips: `.sys-chip-grid`, `.sys-chip`, `.sys-chip--editable`, `.sys-chip--filled`, `.sys-chip--full`, `.sys-chip-input`
  - Flat Hairline Rows (secondary details/controls): `.sys-flat-list`, `.sys-flat-row`, `.sys-flat-row--first`, `.sys-flat-row--stack`, `.sys-flat-row__head`, `.sys-flat-row__text`, `.sys-flat-row__control`
  - Switches: `.sys-switch`

## 5. Zero Duplicate Data & Clear Badge vs. Button Distinction
- **Show Every Fact Once:** Never repeat an operator name, date, meter label, or status badge twice in the same viewport. Cut obvious filler prefixes (`"Submitted by "`, `"in app"`).
- **Clear Hierarchy:** Never stack same-colored read-only badges and interactive buttons on a same-colored tinted banner.
