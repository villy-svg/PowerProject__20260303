# Phase 3 Runbook — Auto-Populate Google Sheets from Approved Readings

**Parent Roadmap:** [README.md](./README.md)  
**Prerequisite:** Phase 2 live and trusted for 1–2 billing cycles ([phase-2-meter-reading-approval-workflow.md](./phase-2-meter-reading-approval-workflow.md)).  
**Status:** `Parked / Deferred — Do NOT Implement Yet`  
**Scope:** Automatically write approved meter readings from PowerProject into the designated Google Sheet(s), eliminating manual copy-paste while keeping Google Sheets as a safe, inspectable financial checkpoint.  
**Explicitly Out of Scope in Phase 3:** Zoho Books API calls or draft invoice creation (Phase 4 — Zoho kill-switches remain OFF).

---

## 1. Objective & Why Keep Google Sheets in the Loop

### Objective
The moment a meter reading is **Approved** in Phase 2, PowerProject automatically writes a clean, standardized row into your billing Google Sheet — with zero duplicate rows and without touching any tariff/formula columns managed by finance.

### Why This Intermediate Phase Matters
- **Zero Disruption to Finance:** Finance can keep existing formulas, tariff lookups, pivot tables, and client-facing verification sheets working exactly as today.
- **Safety Checkpoint:** Operations and Finance can visually verify 100% of auto-populated rows in Google Sheets across 1–2 billing cycles *before* Phase 4 connects those rows to Zoho Books.
- **Reuses Existing Infrastructure:** PowerProject already has `supabase/functions/sheets-service/index.ts` and `src/services/core/googleSheetsService.js` (`readSheet`, `getSpreadsheet`, `appendRow`, `updateSheet`).

### Success Metrics (Gate to Phase 4)
- **Zero Duplicates:** 0 duplicate rows written to Google Sheets across 1–2 full billing cycles (verified via `reading_id` uniqueness).
- **Zero Formula Corruption:** 0 finance-owned formula cells overwritten or shifted.
- **Reliability:** ≥99% automatic sync success rate; any transient Sheets API error is surfaced cleanly and recoverable with 1-click **"Retry Sync"**.

---

## 2. Pre-Implementation Prerequisites (Lock Before Coding Phase 3)

Before writing any code for Phase 3, confirm these exact sheet details with Operations & Finance:
1. **Target Spreadsheet ID & Tab Name(s):** Single consolidated tab for all hubs, or one tab per hub / per month?
2. **Exact Column Contract:** Which columns does PowerProject **own** (write to) vs. which columns does Finance **own** (formulas, tariff rates, GST %, ₹ totals — PowerProject MUST NEVER touch these)?
3. **Service Account Permissions:** Confirm the Google Service Account used by `supabase/functions/sheets-service` has **Editor** access to the target staging test sheet AND the production billing sheet.
4. **Photo Link Policy:** Should the Sheet include a direct link back to the PowerProject reading record (e.g., `https://.../meter-readings?id=<uuid>`)? *(Recommended over raw Storage URLs, since private signed URLs expire after 1 hour.)*

### Example Column Contract (Illustrative — Finalize Before Phase 3)
| Col | Header | Owner | Notes |
|---|---|---|---|
| A | `Reading ID` | PowerProject | Hidden or rightmost ID column — **idempotency key** to prevent duplicates |
| B | `Reading Date` | PowerProject | `YYYY-MM-DD` (`USER_ENTERED` format) |
| C | `Hub Name` | PowerProject | Standardized hub name |
| D | `Meter Code` | PowerProject | From `hub_meters_master` |
| E | `Previous Reading` | PowerProject | Numeric |
| F | `Approved Reading` | PowerProject | Numeric (post-correction if edited by approver) |
| G | `Units Consumed` | PowerProject | Numeric `(Approved − Previous) × Multiplier` |
| H | `Approved By` | PowerProject | Approver name + timestamp |
| I | `Photo / Record Link` | PowerProject | Deep link to PowerProject reading |
| J+ | `Tariff / Subtotal / GST / Total` | **Finance (Formulas)** | **NEVER overwritten by PowerProject** |

---

## 3. Technical Architecture & Idempotency Design

### 3a. Sync State Columns on `hub_meter_readings`
Activate the reserved Phase 3 tracking columns:
- `sheet_sync_status` (`TEXT`, default `'not_synced'` — `CHECK IN ('not_synced', 'syncing', 'synced', 'failed')`)
- `sheet_spreadsheet_id` (`TEXT`, nullable)
- `sheet_tab_name` (`TEXT`, nullable)
- `sheet_row_number` (`INTEGER`, nullable — exact row index written in Google Sheets)
- `sheet_synced_at` (`TIMESTAMPTZ`, nullable)
- `sheet_sync_error` (`TEXT`, nullable — last error message for Admin visibility)

### 3b. Mapping Configuration Table: `hub_meter_sheet_configs`
Avoid hardcoding Spreadsheet IDs in frontend code:
- `id` (`UUID`, PK)
- `hub_id` (`UUID` / `TEXT`, nullable — `NULL` means org-wide default sheet; non-null overrides per hub)
- `spreadsheet_id` (`TEXT`, NOT NULL)
- `tab_name` (`TEXT`, NOT NULL)
- `column_mapping` (`JSONB`, NOT NULL)
- `is_active` (`BOOLEAN`, default `true`)
- `environment` (`TEXT`: `'staging'` | `'production'` — hard guard so staging **never** writes to the production billing sheet!)

### 3c. Server-Side Sync Execution (Recommended Over Browser-Only)
- Trigger sync via an authenticated Edge Function action (extending `sheets-service` or a small wrapper `meter-sheet-sync`) invoked right after `approve_hub_meter_reading` succeeds.
- **Why server-side:** If the approver's browser closes or loses Wi-Fi 100ms after clicking Approve, the reading is still safely marked `approved` in Supabase and can be retried cleanly without half-written state.
- **Strict Idempotency Flow:**
  1. Lock/claim the reading row (`UPDATE ... SET sheet_sync_status = 'syncing' WHERE id = $1 AND status = 'approved' AND sheet_sync_status IN ('not_synced', 'failed')`).
  2. Read the `Reading ID` column of the target tab via `sheets-service` (`readSheet`) to double-check that `reading_id` does not already exist in the sheet.
  3. If it already exists, record its `sheet_row_number` and mark `sheet_sync_status = 'synced'` (zero duplicate!).
  4. Otherwise, call `appendRow` writing **only** PowerProject-owned columns (`A:I`), parse the returned `updatedRange` to extract `sheet_row_number`, and set `sheet_sync_status = 'synced'`, `sheet_synced_at = now()`.
  5. On any Google API error, set `sheet_sync_status = 'failed'` and save `sheet_sync_error` — **never** roll back the Phase 2 approval itself.

### 3d. Handling Post-Approval Re-Opens / Corrections
If a Master Admin re-opens and corrects an already-synced reading:
- Do **not** append a second row.
- Update only the PowerProject-owned columns at `sheet_row_number` (first verifying that Column A on that row still matches `reading_id` — if finance sorted or shifted rows, re-locate `reading_id` dynamically before updating!).

---

## 4. UI Additions (Minimal, High Visibility)

- **Sync Status Pill on Approved Readings:** `Synced to Sheet (Row 42)` (green) | `Sync Pending` (amber) | `Sync Failed` (red with tooltip showing `sheet_sync_error`).
- **Admin Controls:**
  - **"Retry Sync"** button on any failed row.
  - **"Sync All Pending"** batch button (rate-limited, sequential/batched to stay well under Google Sheets 60 writes/min quota).
  - **Staging Banner Guard:** Visually display which Sheet name/ID is connected so Admins can confirm Staging vs Production at a glance.

---

## 5. Failure Modes & Mitigations

| Failure Mode | Impact | Mitigation |
|---|---|---|
| Someone renames the Google Sheet tab | `sheets-service` returns `400 Unable to parse range` | Mark row `failed` with clear error; alert Admin; fix tab name in `hub_meter_sheet_configs` and click **Retry Sync**. |
| Finance sorts the sheet rows | Cached `sheet_row_number` points to a different row | Always verify `Reading ID` in Column A before any `updateSheet` call; dynamically re-scan `Reading ID` column if mismatched. |
| Staging accidentally points to Production Sheet | Test readings pollute live finance sheet | Separate Staging test Spreadsheet ID stored in Staging DB (`environment = 'staging'`); enforce environment check in Edge Function. |
| Google Sheets API rate limit (`429`) during bulk approvals | Some rows fail to sync immediately | Exponential backoff + `Retry Sync` queue; never lose approved data because Supabase is the primary source of truth. |

---

## 6. Verification & Rollout Checklist (When Executed)

- [ ] **Staging Sheet Dry Run:** Create a cloned copy of the real billing Google Sheet for Staging; test approve → auto-append → verify formulas in Columns J+ remain intact.
- [ ] **Duplicate Stress Test:** Trigger sync twice concurrently for the same `reading_id`; verify strictly **1 row** exists in the Sheet.
- [ ] **Row-Shift Correction Test:** Manually insert/sort rows in the test Sheet, then re-open & correct a reading as Master Admin; verify the right row updates by `reading_id` lookup.
- [ ] **Failure Recovery Test:** Temporarily revoke sheet permission, approve a reading, confirm Phase 2 approval still succeeds and row shows `Sync Failed`, restore permission, click **Retry Sync**, confirm `Synced`.

---

## 7. Rollback Plan

- Set `is_active = false` on `hub_meter_sheet_configs` (instant kill-switch — 0 Google Sheets writes).
- Phases 1 & 2 continue operating normally, and Finance can use Phase 2's **"Export Approved CSV"** button while any sheet issue is resolved.
