# Partner AG Master Sheets — Button, Formula & Script Policy

Whenever you modify any of the **7 Partner AG Master Sheets** in Google Sheets (Battery Smart, ChargeZone, Exponent, Honda, Sun Mobility, YuMa, Zenergize), you MUST read and follow `.agent/skills/partner-ag-master-sheets/SKILL.md` first and enforce these rules:

## 1. Never Shift Control Columns (`A1:U2`)
- Columns `A:U` in Rows 1–2 hold partner pricing controls referenced by `$C$2`–`$S$2` formulas across every month block. **Never insert or shift columns inside `A:U`.**
- Action buttons and metadata live to the right in the frozen gray bar (`V` = Partner Type, `W` = Append Next Month, `X` = Add New Meter, `Y` = Undo Last Action). Place any new button in the next free column (`Z1:Z2`, `AA1:AA2`, etc.).

## 2. Always Use Checkbox Buttons (Not Drawings)
- Add interactive buttons as **Row 1 colored action header + Row 2 strict `BOOLEAN` checkbox** deployed directly via `gsheets mutate raw-batch` across all 7 sheets.
- Checkbox buttons work on **both Desktop and Mobile** and deploy in seconds via CLI without needing Drawings.
- Keep `onEdit(e)` handlers **simple-trigger safe**: never call `ui.prompt()` or `ui.alert()` inside `onEdit(e)` (breaks on Mobile); always wrap mutations in `LockService.getDocumentLock()` and reset the checkbox back to `false` inside `finally`.

## 3. Avoid Repeating 7-Sheet Manual Apps Script Edits
- **Prefer single-source updates:** When adding or revising Apps Script logic across all 7 sheets, recommend or use either a **Shared Apps Script Library** (1 central script + 10-line stub per sheet) or **`@google/clasp`** CLI (1-command push).
- **If pushing via browser:** Batch all 7 sheets in a single `browser` subagent pass using the Spreadsheet IDs stored in `.agent/skills/partner-ag-master-sheets/SKILL.md` — never search Google Drive repeatedly for IDs (avoids `drive.googleapis.com` rate limits).

## 4. Formula & Row-Insertion Invariants
- **Row 4** is always the latest month's `TOTAL` row; **Rows 5..N** are the latest month's `METER` rows.
- Whenever inserting a new meter row at the bottom of the latest month (`insertRowAfter(lastMeterRow)`), **explicitly expand Row 4's `SUM(...)` formulas** across `I` and `M:U` (`:Col{lastMeterRow}` → `:Col{newRow}`).
- Always explicitly set **Prev Reading (`Col L`)** on a newly added meter row to `=IFERROR(VLOOKUP(G{r},$G{r+1}:$K$2000,5,FALSE),0)` so it never inherits a hardcoded baseline reading from the cloned row.
