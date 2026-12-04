# Phase 4 Runbook — Google Sheets → Zoho Books Draft Invoices

**Parent Roadmap:** [README.md](./README.md)  
**Prerequisite:** Phase 3 live and verified across 1–2 billing cycles ([phase-3-google-sheets-auto-population.md](./phase-3-google-sheets-auto-population.md)).  
**Existing Foundation PRD:** [zoho_books_draft_invoicing.md](../../features/zoho_books_draft_invoicing.md)  
**Status:** `Parked / Deferred — Do NOT Implement Yet`  
**Scope:** Pull billing-ready rows from Google Sheets — supporting **both** Category 2 (Meter-Based Billing) and Category 1 (Transaction-Level Billing) — preview & validate them at **0 Zoho API calls**, and create **Draft** invoices in `books.zoho.in` with strict duplicate protection.

---

## 1. What Is Already Built (And Currently Paused)

PowerProject **already contains** the complete Zoho Books Draft Invoicing foundation (currently plugged out so it consumes **0 Zoho API credits**):
- **Edge Function Proxy:** `supabase/functions/zoho-books-service/index.ts` (OAuth token refresh + 55-min warm cache, India `.in` DC, server-side RBAC, Draft-Only enforcement, idempotency protection).
- **Zero-Credit Catalog Cache:** `billing_zoho_catalog_cache` table in Supabase (caches Zoho Customers, Items, and Taxes locally — browsing & matching uses **0 Zoho API calls**).
- **Draft Audit & Duplicate Guard:** `billing_zoho_draft_invoices` table in Supabase (records Zoho Invoice ID, Invoice #, Customer, Amount, Creator, and unique `idempotency_key`).
- **Frontend Board & Service:** `ZohoInvoicingBoard.jsx`, `DraftInvoiceModal.jsx`, `useZohoInvoicing.js`, and `zohoBooksService.js`.
- **3 Active Kill-Switches (KEEP OFF until Phase 4B):**
  1. `BILLING` in `LOCKED_VERTICAL_OVERRIDES` (`src/constants/verticals.js`) + `locked: true`.
  2. `ZOHO_INTEGRATION_ENABLED = false` in `src/services/core/zohoBooksService.js`.
  3. `ZOHO_INTEGRATION_ENABLED` defaults to `false` in `supabase/functions/zoho-books-service/index.ts`.

---

## 2. Supporting Both Invoice Categories Through One Unified Pipeline

| Category | Priority | Source Sheet | Typical Shape | How It Enters Phase 4 |
|---|---|---|---|---|
| **Category 2: Meter-Based** | **High** | Auto-populated by Phase 3 from approved meter readings | Hub / Meter / Billing Period / Units / Tariff / GST | Selected via "Meter Billing" sheet preset |
| **Category 1: Transaction-Level** | **Lower** | Maintained by team in Google Sheets | Customer / Line Items / Qty / Rate / Tax / Reference | Selected via "Transaction Billing" sheet preset |

Both categories pass through the **exact same 3-stage safety funnel**:
```
1. Pull & Parse Sheet (0 Zoho API calls)
   └─> 2. Validate & Match vs Cached Zoho Catalog (0 Zoho API calls)
         └─> 3. Create Selected Drafts in Zoho Books (1 Zoho API call per draft)
```

---

## 3. Sub-Phased Execution Plan (Ultra-Slow Rollout)

### Sub-Phase 4A — Pull, Map & Dry-Run Preview (0 Zoho API Calls)
1. **Lock Sheet Mapping Presets:** Define clean column-to-invoice mappings for each sheet type (Meter-Based vs. Transaction-Level), including **grouping rules** (e.g., 1 row = 1 invoice vs. group multiple rows sharing the same `Customer + Billing Month` into 1 multi-line invoice).
2. **Pull Sheet Rows:** Read rows via existing `googleSheetsService.readSheet(...)`. Skip rows that already have a Zoho Draft Invoice # recorded in the Sheet's status column.
3. **Zero-Credit Matching:** Match every row's Customer name, Item name/SKU, and Tax/GST rate against `billing_zoho_catalog_cache` in Supabase.
4. **Dry-Run Preview Table:** Show every prospective draft invoice with a clear traffic-light status:
   - **Green (Ready):** Customer, Item(s), Tax, Qty, Rate, and Place of Supply all matched cleanly.
   - **Amber (Already Drafted):** Matching `idempotency_key` already exists in `billing_zoho_draft_invoices` or the Sheet status column is populated — checkbox disabled by default.
   - **Red (Blocked — Fix Required):** Missing customer match in Zoho, invalid rate/qty (`<= 0`), missing GST/tax mapping, or missing date. Hover/click explains the exact fix needed.
5. **No Zoho calls happen in 4A** — Finance can inspect the preview and verify totals against the Sheet until 100% confident.

### Sub-Phase 4B — Single-Draft Live Test (Master Admin Only)
1. Deploy/verify `20261201073700_billing_zoho_invoicing.sql` and `20261202190500_billing_zoho_rls_hardening.sql` on Staging (then Production when ready).
2. Configure Zoho OAuth secrets (`ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REFRESH_TOKEN`, `ZOHO_ORG_ID`, `ZOHO_DC=in`) in Supabase Edge Function Secrets.
3. Unplug the 3 kill-switches **for Master Admin only** (keep `canAccessZohoInvoicing` unassigned for all other users).
4. Run **1 manual Catalog Sync** (populates `billing_zoho_catalog_cache`).
5. Select **1 single Green row** from the Meter-Based preview and click **"Create Draft in Zoho Books"**.
6. Open the created draft in `books.zoho.in` via the direct link and verify:
   - Status is strictly **Draft** (NOT Sent, NO email triggered).
   - Customer GSTIN, Place of Supply, CGST/SGST vs IGST split, HSN/SAC, Line Item descriptions, Notes, and Grand Total match Finance's expectation to the paisa.
7. Repeat for **1 single Transaction-Level row** when ready.

### Sub-Phase 4C — Controlled Batch Creation + Sheet Write-Back
1. Allow selecting multiple **Green** rows (e.g., 5–20 invoices at a time) and creating drafts sequentially with a live progress bar (`3 of 10 created...`).
2. **Idempotency Key Formula:** `sheet:{spreadsheet_id}:{tab_name}:{row_or_group_key}:{billing_period}` stored in `billing_zoho_draft_invoices` (unique index) so re-running or double-clicking **never** creates duplicate drafts in Zoho Books.
3. **Sheet Status Write-Back (Optional but Strongly Recommended):** Immediately after Zoho returns `invoice_id` and `invoice_number`, write `DRAFT | INV-0042 | 2026-12-03` back into a designated **Zoho Draft Status** column in the Google Sheet via `sheets-service` (`updateSheet`), so anyone viewing the Sheet immediately knows which rows are already drafted.
4. **Partial Batch Failure Handling:** If Draft #4 of 10 fails a Zoho validation rule (e.g., customer inactive in Zoho), stop or skip #4 with Zoho's exact error message, keep #1–3 cleanly recorded, and let the user fix and retry only the failed rows.

### Sub-Phase 4D — Gradual RBAC Rollout
1. Run 1 full billing cycle with Master Admin executing batches.
2. Grant `BILLING` + `canAccessZohoInvoicing` (`Contributor` or `Editor`) to authorized Finance staff via User Management (`UserEditorModal` / `BoardRBACModal`).
3. Keep `Viewer` strictly read-only (enforced in both UI and `zoho-books-service` Edge Function).

---

## 4. Non-Negotiable Safety Invariants

1. **Draft-Only Forever (from PowerProject):** `zoho-books-service` MUST NEVER send, email, or mark invoices as Sent. Final review and sending always happen inside `books.zoho.in`.
2. **Minimum Zoho API Credits:** Catalog lookups always read from `billing_zoho_catalog_cache` (0 Zoho calls); catalog sync is manual only; each invoice draft costs strictly 1 Zoho API call.
3. **Server-Side RBAC & Secret Custody:** Zero Zoho credentials in client code; every Edge Function call re-verifies the caller's Supabase JWT and `BILLING` / `canAccessZohoInvoicing` permission level.
4. **No Silent Overwrites:** Never overwrite existing Zoho drafts or Finance formula columns in Google Sheets.

---

## 5. Verification Checklist (When Executed)

- [ ] **Dry-Run 0-Credit Verification:** Load a 50-row sheet preview and confirm 0 requests to `zoho-books-service` in Network tab / Edge Function logs.
- [ ] **Single-Draft GST Verification:** Verify 1 intra-state (CGST+SGST) and 1 inter-state (IGST) draft in `books.zoho.in`.
- [ ] **Idempotency Test:** Attempt to submit the exact same sheet row twice; verify Zoho receives only 1 request and the UI reports *"Already drafted as INV-XXXX"*.
- [ ] **RBAC Negative Test:** Attempt to invoke `zoho-books-service` as a `Viewer` or user without `BILLING` access; confirm HTTP `403 Forbidden`.
- [ ] **Sheet Write-Back Test:** Confirm the Zoho Draft Invoice # writes cleanly into the designated status column without disturbing any formula columns.

---

## 6. Emergency Rollback (Instant Zero-Credit Kill-Switch)

If anything unexpected occurs during Phase 4:
1. Set `ZOHO_INTEGRATION_ENABLED=false` in Supabase Edge Function Secrets (immediately blocks **all** Zoho API calls globally with HTTP `503`).
2. Set `ZOHO_INTEGRATION_ENABLED = false` in `src/services/core/zohoBooksService.js` and re-add `'BILLING'` to `LOCKED_VERTICAL_OVERRIDES` if UI lock is desired.
3. All drafts already created remain safely untouched in `books.zoho.in`, and Phases 1–3 (Meter Capture, Approval, and Google Sheets Auto-Population) continue running with zero disruption.
