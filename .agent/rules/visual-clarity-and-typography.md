# Visual Clarity, Cognitive Load & Typography Restraint

Enforces clean, human-scannable UI across desktop and mobile. Prevents font-size soup, mixed casing, redundant copy, and visual overload.

## 1. The 2–3 Focal-Point Rule (Cognitive Budget)
- **Max 2–3 primary pieces of information per viewport:** A human scans 2–3 items at a glance. Put only the essential decision/verification data above the fold (e.g., Photo + Meter # + Reading).
- **Demote everything secondary:** Move secondary calculations, override actions, notes, and infrequently changed fields cleanly below the fold or behind progressive disclosure.

## 2. Strict 3-Step Type Scale per Screen/Card
Never invent arbitrary intermediate font sizes (`0.75rem`, `0.78rem`, `0.9rem`, `0.95rem`, `1.15rem`, `1.35rem`, etc.) inside one view. Lock every screen/card to at most **3 sizes**:
1. **Primary Data / Hero (`1.25rem`, weight `700`)**: The 1–2 key values being read or verified (use `tabular-nums` for numbers).
2. **Body / Controls (`0.875rem`, weight `400–600`)**: Inputs, dropdowns, body copy, and secondary values.
3. **Labels / Meta (`0.8125rem`, weight `400–600`)**: Field labels, secondary metadata, and attribution.
*(Standardized status badges remain at the `0.65rem` mono badge spec in `ui-design-system.md`.)*

## 3. Sibling Symmetry (Same Role = Exact Same Font)
- **Sibling Labels Match:** Labels for peer fields in the same card MUST share the exact same class, casing, size, weight, and color (never mix an `8.5px UPPERCASE` eyebrow with a `12px Bold Sentence Case` label for peer items).
- **Sibling Values Match:** Peer data values (e.g., Meter # and Meter Reading) MUST share the exact same font family, size, weight, and color unless one carries an explicit semantic warning state.
- **Max 2 Font Weights per Card:** Use regular (`400–500`) + emphasis (`600–700`). Create hierarchy through spacing and tonal contrast (`var(--text-color)` vs `var(--text-secondary)`) before adding extra sizes or bolding.

## 4. Zero Duplicate Data & Zero Filler Copy
- **Show Every Fact Once:** Never repeat a date, meter label, or status badge twice in the same viewport.
- **Cut Obvious Prefixes:** Omit filler phrases like `"Submitted by "`, `"in app"`, `"Click here to..."`. Render concise labels (`Meter #`, `Field Operator`).

## 5. Clear Badge vs. Button Distinction
- Never stack same-colored read-only badges and interactive buttons on a same-colored tinted banner. Keep containers neutral and give actions unmistakable button styling.
