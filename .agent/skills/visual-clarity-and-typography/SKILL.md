---
name: visual-clarity-and-typography
description: Enforces human-scannable UI with a 2-3 focal-point cognitive budget, strict 3-step type scale, sibling typography symmetry, zero duplicate copy, and clear badge-vs-button hierarchy across desktop and mobile.
---

# Visual Clarity, Cognitive Load & Typography Restraint

Use this skill whenever designing, building, or refactoring **any** UI screen, modal, drawer, or card in PowerProject. Synthesizes utilitarian minimalism (Apple/Linear restraint, `jakubkrehel/skills`, `typography-skills`) with PowerProject's design tokens.

## 1. The 2–3 Item Cognitive Budget
A person looking at a screen—especially on a phone—can perceive **at most 2–3 primary pieces of information** at once.
- Before writing JSX or CSS, name the **1–3 things** the user actually needs to decide or verify on this screen.
- Place ONLY those 1–3 items above the fold.
- Demote all secondary context (derived math, exception/override actions, notes, rare toggles) below the fold or behind progressive disclosure.

## 2. Strict 3-Step Type Scale (Zero Font-Size Soup)
Inside any modal, drawer, or card, constrain typography to **3 tiers** (plus standardized `0.65rem` status badges from `ui-design-system`):

| Tier | Size | Weight | Usage |
|------|------|--------|-------|
| **1. Primary Data** | `1.25rem` (`20px`) | `700` | The 1–2 hero values being verified or entered (`tabular-nums`, mono for codes/readings) |
| **2. Body / Controls** | `0.875rem` (`14px`) | `400–600` | Inputs, dropdowns, body text, secondary readouts (mobile inputs `>= 1rem` to prevent iOS zoom) |
| **3. Labels / Meta** | `0.8125rem` (`13px`) | `400–600` | Field labels (Sentence case, `600`), attribution, hints (`400`, `var(--text-secondary)`) |

### Hard Rules
- **No arbitrary intermediate sizes** (`0.75rem`, `0.78rem`, `0.9rem`, `0.95rem`, `1.15rem`, `1.35rem`) scattered across a component stylesheet.
- **Max 2 font weights per card** (`400–500` resting + `600–700` emphasis). Prefer opacity/tonal contrast (`var(--text-color)` vs `var(--text-secondary)`) and whitespace over adding more bolding or sizes.
- **Sibling Symmetry:** Peer labels MUST share one class (never mix uppercase micro-eyebrows with sentence-case labels for peer fields). Peer values MUST share one class (exact same font family, size, weight, and resting color).

## 3. Zero Duplicate Data & Zero Filler Copy
- **State every fact once per viewport:** If the date or label is in the top context strip, do not repeat it under the photo or next to the value.
- **Strip redundant chrome copy:** Remove filler prefixes (`"Submitted by "`, `"in app"`, `"Selected "`, `"Please enter..."`). Show the concise noun/value (`Meter #`, `Field Operator`).

## 4. Badge vs. Button Clarity
- Read-only status tags (`PENDING`, `HIGH SPIKE`) belong cleanly in the context/header strip.
- Action rows use neutral tonal backgrounds (`color-mix(in srgb, var(--text-color), transparent 96%)`) with plain text + a single unmistakable interactive button—never 3 same-colored boxes stacked on a same-colored background.

## 5. Pre-Ship Typography & Clarity Audit
Before concluding any UI task, verify:
1. Count distinct `font-size` values in the touched CSS — are there `<= 3` content sizes?
2. Do all sibling labels and sibling values in the same card share identical typography?
3. Can the user complete the 90% primary action on a phone using only the 2–3 items visible above the fold?
4. Is any piece of data (date, code, label, helper copy) repeated twice on screen?
5. Are zero unnecessary wrapper phrases (`Submitted by`, `in app`, etc.) cluttering the UI?
