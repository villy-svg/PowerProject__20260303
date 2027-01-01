---
name: partner-ag-master-sheets
description: Standard operating guide for the 8 Partner AG Master Sheets in Google Sheets (Battery Smart, ChargeZone, Exponent, Honda, Sun Mobility, YuMa, Zenergize, Rakesh Okaya). Use whenever adding buttons/checkbox triggers, updating Apps Script helpers, inserting meters or months, or modifying layout/formulas across the AG Partner Master Sheets.
---

# Partner AG Master Sheets Skill

## 1. Spreadsheet Registry (All 8 Active AG Master Sheets)
Always use these IDs directly with `gsheets` CLI instead of running `gdrive readonly search` (avoids Drive API rate limits). All 8 sheets use `sheetId: 0` for their primary Master tab.

| Partner | Spreadsheet ID | Direct URL |
|---|---|---|
| **Battery Smart** | `1I60E1bmiDSDyO9OcdETUA2oxolK1z7JL2xbwjf2g3J0` | `https://docs.google.com/spreadsheets/d/1I60E1bmiDSDyO9OcdETUA2oxolK1z7JL2xbwjf2g3J0/edit` |
| **ChargeZone** | `152RCGTu6DcImgCzgrdsOW2Aia840-ajbqptuR-eDtCo` | `https://docs.google.com/spreadsheets/d/152RCGTu6DcImgCzgrdsOW2Aia840-ajbqptuR-eDtCo/edit` |
| **Exponent** | `1d9sue2_m6mwgp4LgdeHot_Mp9HqYunm-qfhvZMNUb0U` | `https://docs.google.com/spreadsheets/d/1d9sue2_m6mwgp4LgdeHot_Mp9HqYunm-qfhvZMNUb0U/edit` |
| **Honda** | `1-O_xI3K2KTCR45-Z3S34b4j55M1XF5o2rzF-RL19Wq4` | `https://docs.google.com/spreadsheets/d/1-O_xI3K2KTCR45-Z3S34b4j55M1XF5o2rzF-RL19Wq4/edit` |
| **Sun Mobility** | `1yEcHh0BzDqK-9K8QsL7rQ4-hgSzUtt1j2o6bZFBudYM` | `https://docs.google.com/spreadsheets/d/1yEcHh0BzDqK-9K8QsL7rQ4-hgSzUtt1j2o6bZFBudYM/edit` |
| **YuMa** | `1GsbJZ6TCsa8cT-fX5YFbxNOFQDXJ7LUsZ-GI-IdFISw` | `https://docs.google.com/spreadsheets/d/1GsbJZ6TCsa8cT-fX5YFbxNOFQDXJ7LUsZ-GI-IdFISw/edit` |
| **Zenergize** | `1SXsuDim-eH40yy5z16MCdtlC8nnXpvw1_rxrnk0_GV4` | `https://docs.google.com/spreadsheets/d/1SXsuDim-eH40yy5z16MCdtlC8nnXpvw1_rxrnk0_GV4/edit` |
| **Rakesh Okaya** | `1v6bcohXpa2keA40EeC3T7hiZQBtwfs7is42jcwhQMxI` | `https://docs.google.com/spreadsheets/d/1v6bcohXpa2keA40EeC3T7hiZQBtwfs7is42jcwhQMxI/edit` |

## 2. Standardized Sheet Layout (`A:AM`, 39 Columns)
- **Rows 1–3 are frozen.**
- **Row 1–2 (`A:U`)**: Partner Control Panel (`Partner`, `Pricing Model`, `MG Scope`, `Def MG/Asset`, ..., `Def CT`). **Never shift these columns.**
- **Row 1–2 (`V:AM`)**: Action & Metadata Bar:
  - `V1:V2` (col index `21`): `Partner Type` (`Client` / `Vendor` / `Both` dropdown)
  - `W1:W2` (col index `22`): `Append Next Month` (green header + `BOOLEAN` checkbox trigger)
  - `X1:X2` (col index `23`): `Add New Meter` (blue header + `BOOLEAN` checkbox trigger)
  - `Y1:Y2` (col index `24`): `Undo Last Action` (amber header + `BOOLEAN` checkbox trigger — undoes last `W2` or `X2` action)
  - **Next free button slot:** `Z1:Z2` (col index `25`, 1-based col `26`)
- **Row 3 (`A:AM`)**: Master Table Headers with Basic Filter (`F = Meter ID`, `G = Meter Code`, `H = Asset Key`, `I = Asset IDs`, `J = Assets`, `K = CT`, `L = Reading`, `M = Prev Reading`, `N:V = Actual kWh..Adjustment`, ..., `AM = Notes`).
- **Row 4**: Latest month's `TOTAL` row (`C4 = "TOTAL"`), with `=SUM(...)` across `J` (col 10) and `N:V` (cols 14–22).
- **Rows 5..N**: Latest month's `METER` rows (`C = "METER"`), followed by the previous month's `TOTAL` row at `N+1`.

## 3. Fast Workflow: Adding a New Checkbox Button to All 8 Sheets

### Step A — Deploy the Checkbox Cell via `gsheets` CLI (~45s for all 8 sheets)
Create a `raw-batch` JSON payload targeting the next free column (`startColumnIndex: <idx>, endColumnIndex: <idx+1>`, `startRowIndex: 0, endRowIndex: 2`, `sheetId: 0`):
- Row 1: Colored action header (`bold: true`, `fontSize: 9`, white text, `wrapStrategy: "WRAP"`).
- Row 2: `boolValue: false`, strict `BOOLEAN` data validation, soft tinted fill, bottom `SOLID_MEDIUM` border (`#2D4260`), and a cell `note` describing the action.

Push to all 8 sheets in one PowerShell loop:
```powershell
$sheets = @(
  "1I60E1bmiDSDyO9OcdETUA2oxolK1z7JL2xbwjf2g3J0", # Battery Smart
  "152RCGTu6DcImgCzgrdsOW2Aia840-ajbqptuR-eDtCo", # ChargeZone
  "1d9sue2_m6mwgp4LgdeHot_Mp9HqYunm-qfhvZMNUb0U", # Exponent
  "1-O_xI3K2KTCR45-Z3S34b4j55M1XF5o2rzF-RL19Wq4", # Honda
  "1yEcHh0BzDqK-9K8QsL7rQ4-hgSzUtt1j2o6bZFBudYM", # Sun Mobility
  "1GsbJZ6TCsa8cT-fX5YFbxNOFQDXJ7LUsZ-GI-IdFISw", # YuMa
  "1SXsuDim-eH40yy5z16MCdtlC8nnXpvw1_rxrnk0_GV4", # Zenergize
  "1v6bcohXpa2keA40EeC3T7hiZQBtwfs7is42jcwhQMxI"  # Rakesh Okaya
)
foreach ($id in $sheets) {
  gsheets mutate raw-batch $id -f <payload.json>
  gsheets readonly read $id "V1:Z2"
}
```

### Step B — Update the Bound Apps Script (`Code.gs`)
Because `gsheets` only holds `spreadsheets` and `drive` OAuth scopes (not `script.googleapis.com`), choose the fastest available path:
1. **Fastest (1-edit architecture — recommended when migrating):** Host all logic in **one Shared Apps Script Library** (`AGBillingLib`) and keep a tiny 10-line stub (`onOpen`, `onEdit`, menu wrappers) in each of the 7 sheets. Future script changes then require editing **1 project only**.
2. **CLI push (zero browser):** Use `@google/clasp` (after enabling Google Apps Script API at `https://script.google.com/home/usersettings` and running `clasp login` once) to push `Code.gs` to all 7 script IDs from the terminal.
3. **Browser batch fallback:** If the 7 sheets still hold standalone `Code.gs` copies, delegate all 7 URLs in a **single** `browser` subagent call to open `Extensions → Apps Script`, replace `Code.gs`, verify Save is disabled (no syntax errors), and close each script tab.

## 4. Apps Script Invariants (Never Break These)
- **Simple-trigger safe `onEdit(e)`:** Never call `ui.prompt()` or `ui.alert()` inside `onEdit(e)` — mobile Google Sheets throws on `getUi()`. Use silent row mutations + `ss.toast(...)` + `sheet.setActiveSelection(...)`.
- **Concurrency & cleanup:** Wrap every mutating handler in `LockService.getDocumentLock()` and reset the trigger checkbox (`range.setValue(false)`) inside `finally`.
- **Timezone-safe month math:** Always format dates with `Utilities.formatDate(topDateVal, ss.getSpreadsheetTimeZone(), 'yyyy-MM')` and construct `new Date(year, monthIndex, 1, 12, 0, 0)`.
- **Row 4 `TOTAL` expansion:** When adding a meter row after `lastMeterRow`, expand all `=SUM(...:{Col}{lastMeterRow})` formulas in Row 4 (`J`, `N:V`) to `{newRow}`.
- **Clean `Prev Reading` (`Col M`):** Always explicitly write `=IFERROR(VLOOKUP(H${newRow},$H${newRow + 1}:$L$2000,5,FALSE),0)` on newly inserted meter rows so hardcoded baseline readings from the cloned row are never copied.
- **No `Ctrl+Z` reliance:** Pair destructive/bulk actions (like `appendNextMonth`) with a `PropertiesService`-backed Undo menu item.
