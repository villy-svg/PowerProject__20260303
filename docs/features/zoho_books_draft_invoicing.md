# Zoho Books Draft Invoicing Integration — PRD & TRD

**Status:** `Implemented`

**Date Created:** 2026-12-01
**Last Updated:** 2026-12-01
**Author / AI Session:** Antigravity session, Dec 2026

---

## Changelog

| Date | Status Change | Summary of Change |
|---|---|---|
| 2026-12-01 | Draft | Initial PRD & TRD created based on user requirements (dedicated Billing/Invoicing board, live Zoho Books customers/items/taxes, custom RBAC feature toggle, Zoho India `.in` data center). |
| 2026-12-01 | Approved | User approved Option A (Dedicated `BILLING` vertical) + Option 1 (Local draft audit table) + **Minimum Zoho API Calls** priority via Supabase-backed catalog cache (`billing_zoho_catalog_cache`) so browsing/searching uses 0 Zoho API calls and creating a draft uses strictly 1 Zoho API call. |

---

## 0. Context & Objectives

### 0a. Core Objective
Operations and finance team members currently have to leave PowerProject and log into Zoho Books separately to prepare draft invoices. We want to connect PowerProject directly to the company's Zoho Books India (`books.zoho.in`) account via a secure server-side API proxy so authorized users can create **draft invoices** (never sent/finalized automatically) from a dedicated Billing / Invoicing board inside PowerProject.

### 0b. Success Metrics
- **Metric 1 (Functional / End-to-End):** An authorized user can load live Zoho Books customers, items, and taxes, fill quantities/notes, and create a **Draft** invoice in `books.zoho.in` with confirmation showing the Zoho invoice number and direct link in < 3 seconds.
- **Metric 2 (Security / RBAC):** A user without the custom Billing/Invoicing feature permission (or with `Viewer` access) cannot see the create action or invoke the `zoho-books-service` Edge Function to create an invoice (server returns `403 Forbidden`). Zero Zoho OAuth credentials or refresh tokens are exposed to the client bundle.
- **Metric 3 (Adaptive UI):** Works cleanly on both Desktop (`≥1024px`, table + drawer/modal form) and Mobile (`<1024px`, card-based draft log + full-screen/sheet draft creator) with zero horizontal scroll on a 375px viewport.

### 0c. Out of Scope
- ❌ Marking invoices as **Sent**, emailing customers, or recording payments from PowerProject (drafts only; finalization stays in Zoho Books).
- ❌ Creating or editing Zoho Books Customers, Items, or Tax rules from PowerProject (read-only lookup from Zoho).
- ❌ Automatic mapping/syncing with the locked `CLIENTS` vertical (remains locked per RBAC policy).
- ❌ Multi-organization Zoho Books switching (single company Zoho Books `.in` organization).
- ❌ Credit notes, bills, expenses, or recurring invoices.

---

## 1. Current State & Dependencies

### 1a. Technical Dependencies

| Type | Name | Path |
|---|---|---|
| Existing API Proxy Pattern | `sheets-service` | `supabase/functions/sheets-service/index.ts` |
| Existing Frontend Service Pattern | `googleSheetsService` | `src/services/core/googleSheetsService.js` |
| Router | `ContentRouter` | `src/app/shells/ContentRouter.jsx` |
| Shell Classification | `useLayoutShell` | `src/app/shells/useLayoutShell.js` |
| Verticals Registry | `VERTICALS` / `VERTICAL_LIST` | `src/constants/verticals.js` |
| Feature Flags Registry | `VERTICAL_FEATURES` | `src/constants/verticalFeatures.js` |
| RBAC Computation | `useRBAC` | `src/hooks/useRBAC.js` |
| RBAC Tooltip Catalog | `rbacCatalog` | `src/constants/rbacCatalog.js` |
| RBAC Management UI | `UserEditorModal`, `BoardRBACModal` | `src/components/users/UserEditorModal.jsx`, `src/components/modals/BoardRBACModal.jsx` |
| Shared Page Header | `MasterPageHeader` | `src/components/layout/MasterPageHeader.jsx` |

**Conflict Detection:** Scanned `docs/features/README.md`. No active or deferred feature touches Zoho Books or Billing/Invoicing. `Unmarked Attendance Manager Tasks` (`In Review`) touches `feature_access` and RBAC files, so any additions to `useRBAC.js`, `verticalFeatures.js`, and `rbacCatalog.js` will be strictly additive.

### 1b. Product Dependencies (Current User Flow)

**Current flow:**
1. User finishes operational work in PowerProject.
2. User switches tabs/apps to `https://books.zoho.in`, logs in, navigates to Sales → Invoices → New.
3. User manually selects customer, adds items/taxes, and saves as Draft.

**Pain point / gap:**
- Context switching slows down billing handoff and requires giving Zoho Books logins to staff who only need to prepare draft invoices.

### 1c. Logical Dependencies (Current Business Rules)
- **Rule 1 (Draft-Only Safety):** Every invoice created through PowerProject MUST remain in `draft` status in Zoho Books (`send=false` / omit `send` query param). PowerProject must never auto-email or finalize an invoice.
- **Rule 2 (Server-Side Token Custody):** Zoho OAuth `client_id`, `client_secret`, and `refresh_token` must live strictly in Supabase Edge Function Secrets — never in `.env` `VITE_*` variables or client storage.
- **Rule 3 (Effective Feature RBAC):** Feature permissions follow PowerProject's intersection rule (`min(verticalLevel, featureLevel)`), with explicit `'none'` overrides respected.
- **Rule 4 (Zoho India Data Center):** OAuth token refresh uses `https://accounts.zoho.in/oauth/v2/token` and Books API calls use `https://www.zohoapis.in/books/v3/...`.

### 1d. Data & State Dependencies

| Table / View | Relevant Columns | Relationships |
|---|---|---|
| `verticals` | `id`, `label`, `order`, `locked` | Referenced by `user_profiles.vertical_access` (if Option A: new `BILLING` vertical is chosen) |
| `user_profiles` | `id`, `role_id`, `vertical_access`, `feature_access` | Stores per-user vertical & custom feature RBAC toggles |
| `billing_zoho_draft_invoices` *(proposed — Option 1)* | `id`, `zoho_invoice_id`, `zoho_invoice_number`, `zoho_customer_id`, `customer_name`, `invoice_date`, `due_date`, `total_amount`, `currency_code`, `notes`, `line_items_summary` (JSONB), `created_by`, `created_at` | `created_by → auth.users.id` |

**Client-side state (React):**
- [ ] Custom hook: `src/features/Billing/hooks/useZohoInvoicing.js` (caches fetched Zoho customers, items, taxes in memory for the session; manages draft list & submission state)
- [ ] Local component state for invoice form (customer, date, due date, line items array, notes, terms, submitting state)

### 1e. Security & Access (RBAC)

Custom feature permission flag: `canAccessZohoInvoicing` (with CRUD derivatives `canReadZohoInvoicing`, `canCreateZohoInvoicing`, `canUpdateZohoInvoicing`, `canDeleteZohoInvoicing`).

| Operation | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| READ (View Billing board & draft history) | ✅ | ✅ | ✅ | ✅ |
| CREATE (Create Draft Invoice in Zoho Books) | ✅ | ✅ | ✅ | ❌ |
| UPDATE (N/A — edits happen in Zoho Books) | ❌ | ❌ | ❌ | ❌ |
| DELETE (Delete local draft log entry only, never Zoho) | ✅ | ❌ | ❌ | ❌ |

**Sphere of Influence applies?** No — billing/invoicing is an organization-level finance operation gated by explicit RBAC feature assignment, not employee reporting hierarchy.

**RLS policy function used:** `public.get_user_permission_level(vertical_id)` + Edge Function verification of user's `role_id` / `feature_access` before calling Zoho Books API.

**Vertical(s) affected:** `BILLING` (new vertical — Option A) OR `CHARGING_HUBS` / `Configuration` (Option B).

---

## 2. Proposed Options & Strategy

### 2a. Technical Options

#### Axis 1: Where the Billing / Invoicing Board Lives
**Option A — New Dedicated `BILLING` Vertical (with `zoho_invoicing` board)**
- Approach: Add an unlocked `BILLING` vertical in `verticals` table + `src/constants/verticals.js`, with `canAccessZohoInvoicing` in `VERTICAL_FEATURES.BILLING`. Appears cleanly in the main sidebar/mobile nav only for users granted access.
- Pros: Clean domain separation; scales naturally if future finance tools (estimates, vendor bills, Zoho sync) are added; works seamlessly with `UserEditorModal` and `BoardRBACModal` custom feature toggles.
- Cons: Requires inserting 1 row in `public.verticals` via migration.
- Complexity: Medium
- Estimated effort: ~1–1.5 days

**Option B — Mount Under Existing `CHARGING_HUBS` Vertical (or `Configuration`)**
- Approach: Add `zoho_invoicing` as a sub-board under `CHARGING_HUBS` (or a tile inside `Configuration`) with `canAccessZohoInvoicing`.
- Pros: No new vertical row needed.
- Cons: Semantically awkward (finance users who don't manage Hubs would need `CHARGING_HUBS` vertical access just to reach Invoicing, or `canAccessConfig` if under Configuration).
- Complexity: Low
- Estimated effort: ~1 day

**Recommended:** **Option A (Dedicated `BILLING` Vertical)** — gives finance/billing users clean, isolated RBAC without granting them access to Hubs or System Configuration.

#### Axis 2: Local Draft History Storage vs. Stateless Proxy
**Option 1 — Edge Function Proxy + Local `billing_zoho_draft_invoices` Audit Table**
- Approach: Edge Function calls Zoho Books to create the draft, then inserts a lightweight audit record in `billing_zoho_draft_invoices` (who created it in PowerProject, Zoho invoice ID/number, customer, total, timestamp). Board displays recent drafts created from PowerProject + a direct "Open in Zoho Books" link.
- Pros: Fast table load without hitting Zoho rate limits; full PowerProject audit trail of *which PowerProject user* created each draft; duplicate-submission protection via idempotency key.
- Cons: Small Supabase migration required; status changes made later inside Zoho Books (e.g., draft → sent) aren't automatically reflected unless user clicks "Refresh from Zoho".
- Complexity: Medium

**Option 2 — Pure Stateless Proxy (Read/Write Directly to Zoho Books API)**
- Approach: No Supabase table; the board fetches `GET /books/v3/invoices?status=draft` live from Zoho Books on every load.
- Pros: Zero DB migration; always shows live Zoho draft list.
- Cons: Slower initial load; counts against Zoho Books API daily quota; no PowerProject user attribution (Zoho only sees the single Self Client API user).
- Complexity: Low

**Recommended:** **Option 1 (Edge Function + `billing_zoho_draft_invoices` Audit Table)** — preserves who created each draft in PowerProject, avoids unnecessary Zoho API calls on page load, and supports idempotency to prevent accidental double-drafts.

### 2b. Product Options (UI/UX)

**Desktop View (`DesktopLayout` — ≥1024px):**
- Uses `<MasterPageHeader>` with title **"Zoho Draft Invoicing"**, live connection badge, and primary **"+ New Draft Invoice"** button snapped right.
- Main canvas displays a clean, dense table of recently created draft invoices (Invoice #, Customer, Date, Due Date, Amount in INR, Created By, "Open in Zoho Books ↗" link).
- Clicking **"+ New Draft Invoice"** opens a structured modal/drawer:
  - Searchable **Customer** selector (loaded live from Zoho Books).
  - **Invoice Date**, **Due Date**, optional **Reference #**.
  - Dynamic **Line Items** table: select Zoho **Item** (auto-fills rate, description, HSN/SAC & default tax) or enter custom description/rate, set **Qty**, choose **Tax** (loaded from Zoho Books), see live subtotal/tax/total preview.
  - **Customer Notes** & **Terms** fields.
  - Primary CTA: **"Save as Draft in Zoho Books"** (clearly labeled as Draft).

**Mobile View (`MobileLayout` — <1024px):**
- Stacked card list of recent draft invoices (Customer name, Invoice #, Total, Date, tap to open in Zoho Books).
- Prominent **"+ New Draft Invoice"** button opens a focused single-column mobile form with stacked line-item cards and sticky bottom total + **"Save Draft"** button.

**Entry point to this feature:**
- Main sidebar (Desktop) / navigation (Mobile) → **Billing** → **Zoho Draft Invoicing** (only visible if `permissions.canAccessZohoInvoicing` is true).

### 2c. Logical Options (RBAC & Security Enforcement)

**Option A — Enforce RBAC in BOTH Edge Function (server-side) AND Frontend UI**
- How it works: Frontend hides the board/button based on `permissions.canAccessZohoInvoicing` / `canCreateZohoInvoicing`. Independently, `zoho-books-service` validates the caller's Supabase JWT, queries `user_profiles` (`role_id`, `vertical_access`, `feature_access`), and enforces `canRead` for GET lookups and `canCreate` (Contributor+) for `POST` draft creation.
- Security: Cannot be bypassed by calling the Edge Function directly with a Viewer's JWT.
- Risk: Minimal — adds ~20ms DB check inside the Edge Function.

**Option B — Frontend-Only RBAC Guard + JWT Auth Only in Edge Function**
- How it works: Edge Function only checks that the user is logged in, relying on React UI to hide buttons.
- Security: Any authenticated Viewer could invoke the Edge Function directly and create invoices in Zoho Books.
- Risk: High security gap — unacceptable for financial APIs.

**Recommended:** **Option A (Server-Side + Frontend RBAC)** — mandatory for financial integrations.

### 2d. Trade-offs (Cost vs. Benefit)

| Dimension | Recommended Approach (New `BILLING` Vertical + Audit Table + Server RBAC) | Alternative (Under Hubs + Stateless + UI-only RBAC) |
|---|---|---|
| Security | ✅ Server-enforced RBAC + secret custody in Edge Function | ❌ Bypassable RBAC; mixes finance with Hubs access |
| Speed to ship | ⚠️ Requires 1 small staging-first migration | ✅ No migration |
| Scalability | ✅ Ready for future billing features; minimal Zoho API calls | ⚠️ Hits Zoho API quota on every page load |
| Reversibility | ✅ Cleanly reversible (drop table/vertical, disable Edge Function) | ✅ Easy to revert |
| Maintenance burden | ✅ Follows exact PowerProject board + Edge Function patterns | ⚠️ Semantic drift in `CHARGING_HUBS` |

**Summary of recommendation:** Build a dedicated `BILLING` vertical with a `zoho-books-service` Supabase Edge Function (mirroring `sheets-service`), a `billing_zoho_draft_invoices` audit table, and full server + UI RBAC using `canAccessZohoInvoicing`.

### 2e. Rollout & Backward Compatibility

**Feature flag required?** Yes — gated by the new RBAC feature toggle `canAccessZohoInvoicing` (initially enabled for Master Admins and explicitly granted to finance users via User Management).

**Database migration required?** Yes (if Option A + Option 1 approved):
- Migration name: `YYYYMMDDHHMMSS_billing_zoho_invoicing.sql`
- Adds `BILLING` row to `public.verticals`, creates `public.billing_zoho_draft_invoices` with RLS policies (`SELECT`, `INSERT`, `DELETE`) and indexes.
- Is migration reversible? Yes (additive table + 1 vertical row; no existing tables altered).
- Data backfill required? No.
- Must be tested on **staging** Supabase first before production.

**Mobile app (Capacitor) impact:**
- Does this break older cached app versions? No — purely additive backend & frontend feature.
- OTA push required after deployment? Yes, to deliver the new Billing board UI to Capacitor mobile users.

**Impact on existing users:**
- None — existing users without `BILLING` / `canAccessZohoInvoicing` access will see zero UI changes.

---

## 3. Risks, Mitigation & Verification

### 3a. Technical Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Zoho OAuth token expires or gets revoked | All Zoho lookups & draft creations fail with `401` | Cache access token in Edge Function memory with 5-min safety buffer; auto-refresh using `ZOHO_REFRESH_TOKEN`; return clear actionable error if refresh fails. |
| Zoho Books India GST fields (`place_of_supply`, `gst_treatment`, `tax_id`) rejected by API | Draft creation returns HTTP 400 from Zoho | Fetch customer's default `place_of_supply` and item's default `tax_id` from Zoho Books; surface Zoho's exact `message` in the UI toast so the user knows which field needs adjustment. |
| Double-click / slow network causes duplicate draft invoices | Two identical drafts created in Zoho Books | Disable submit button immediately while in-flight; generate a client-side `idempotency_key` stored in `billing_zoho_draft_invoices` (unique index) and checked before calling Zoho. |
| Zoho Books API rate limit (100 req/min, daily cap) | Throttled responses (`429`) | Cache Customers / Items / Taxes in React hook memory for the session with a manual "Refresh Zoho Data" button; don't re-fetch on every modal open. |

### 3b. Product Risks

| Risk | Impact | Mitigation |
|---|---|---|
| User thinks "Create Invoice" actually sent the invoice to the client | Confusion or missed follow-up in Zoho Books | Explicitly label all buttons, badges, and confirmation messages **"Draft Invoice"** and include a one-click **"Open Draft in Zoho Books ↗"** link. |
| Large Zoho customer/item lists (500+ records) hard to scroll | Slow form completion | Use a searchable selector (with server-side `search_text` query param to Zoho Books API) rather than loading thousands of rows at once. |

### 3c. Logical Risks (Edge Cases)

| Edge Case | What Goes Wrong | How We Handle It |
|---|---|---|
| Zoho draft succeeds, but local Supabase audit insert fails | Draft exists in Zoho Books, missing from PowerProject table | Return success to user with the Zoho invoice number/link + a non-blocking warning; log failure in Edge Function console. |
| Line item has `quantity <= 0` or `rate < 0` | Zoho Books rejects payload or creates nonsensical draft | Validate client-side AND in Edge Function (`quantity > 0`, `rate >= 0`, at least 1 line item, `customer_id` required). |
| User's RBAC is downgraded to `Viewer` while modal is open | Stale UI still shows Submit button | Edge Function re-verifies RBAC on every request and returns `403 Forbidden`; UI displays permission error. |
| Zoho Books secrets not yet configured in staging/prod | Edge Function crashes with unhandled error | Explicitly check required `Deno.env.get(...)` secrets at startup and return structured `503 Service Unavailable` ("Zoho Books integration not configured"). |

### 3d. Testing Plan

**Pre-deployment checklist:**

```
[ ] TEST 1 — Unauthorized / Viewer role blocked
    Persona: User with Viewer access (or no Billing access)
    Action: Open app and attempt to access Billing board or POST to zoho-books-service
    Expected: Board hidden if no access; if Viewer, "+ New Draft Invoice" button is NOT rendered and direct Edge Function POST returns 403.

[ ] TEST 2 — Authorized user creates Draft Invoice (Happy Path)
    Persona: Master Admin or user with Billing Contributor/Editor/Admin access
    Action: Open Billing → Zoho Draft Invoicing → "+ New Draft Invoice" → pick Zoho Customer, add 2 Zoho Items with qty & tax, add notes → click "Save as Draft in Zoho Books"
    Expected: Draft invoice is created in books.zoho.in with status "Draft" (NOT sent), confirmation shows Zoho Invoice # and direct link, and row appears in PowerProject draft history table.

[ ] TEST 3 — Empty state
    Persona: Authorized user (fresh setup with 0 drafts created from PowerProject)
    Action: Navigate to Zoho Draft Invoicing board
    Expected: Clean empty state UI with "+ New Draft Invoice" CTA (no blank screen or JS error).

[ ] TEST 4 — Zoho API Error state
    Persona: Authorized user
    Action: Submit an invoice that triggers a Zoho validation error (or simulated 500/401)
    Expected: Readable error toast/banner is shown with Zoho's message; form data is preserved so user can fix and retry.

[ ] TEST 5 — Mobile viewport (375px)
    Action: Open Zoho Draft Invoicing board and create-draft form on 375px viewport
    Expected: MobileLayout renders stacked cards and single-column form; zero horizontal scroll; all fields and submit CTA accessible.

[ ] TEST 6 — Desktop viewport (1440px)
    Action: Open Zoho Draft Invoicing board and create-draft modal on 1440px viewport
    Expected: DesktopLayout renders dense draft history table and structured modal with live line-item totals.

[ ] TEST 7 — RBAC Tooltip Sync
    Persona: Master Admin
    Action: Open UserEditorModal and BoardRBACModal for Billing / Zoho Draft Invoicing
    Expected: Feature toggle appears cleanly with accurate RoleTooltip descriptions matching actual capabilities.
```

### 3e. Rollback & Reversibility

**Is this change reversible without data loss?** ✅ Yes (Zoho Books drafts live safely in Zoho Books; removing the PowerProject integration does not delete anything in Zoho).

**Rollback procedure:**
1. **Edge Function:** Delete or disable `zoho-books-service` in the Supabase dashboard. The frontend displays a clean "Service unavailable" banner.
2. **Frontend:** Revert the commit and push a Capacitor OTA update.
3. **Database migration (if needed):** Run `supabase migration repair --status reverted <migration_id>` and drop `billing_zoho_draft_invoices` + remove the `BILLING` row from `public.verticals`. (Only local audit log rows are removed; all drafts remain intact in Zoho Books.)

---

## Implementation Notes

**Status at implementation:** Implemented locally (migration & Edge Function ready for Staging deployment upon user approval).

**Deviations from plan:**
- Added `billing_zoho_catalog_cache` table in Supabase so browsing/searching Zoho customers, items, and taxes uses **0 Zoho API calls** (manual sync only), meeting the user's top priority of minimum Zoho API usage.

**Final migration name(s):**
- `supabase/migrations/20261201073700_billing_zoho_invoicing.sql`

**Unexpected discoveries:**
- `@testing-library/react` is not yet installed in `package.json` `devDependencies`; service unit tests ran via Vitest (`4/4` passed) and component tests are written and ready once `@testing-library/react` + `happy-dom` are installed.

**Follow-up items / future iterations:**
- Push migration to Staging → verify → deploy `zoho-books-service` Edge Function → push to Production.

---

## Amendment: 2026-12-02 — Plugged Out for Phased Rollout (Zero BAU Impact & Zero Zoho API Calls)
**Type:** Minor (Feature-flag / lock-out only — no rollback)
**Requested Change:** Keep all Billing / Zoho Books code and schema intact in the repo, but "plug out" the vertical, feature, and Zoho API calls so BAU is completely unimpacted and **0 Zoho Books API credits** are consumed until ready to plug in phase-by-phase.
**Plugged-Out Safeguards Applied:**
1. **UI & Navigation Lock:** Added `'BILLING'` to `LOCKED_VERTICAL_OVERRIDES` and `locked: true` on `VERTICALS.BILLING`, `BILLING_NAV_ITEMS`, and `VERTICAL_FEATURES.BILLING` — hides Billing from Desktop/Mobile sidebars, User Management, and redirects any direct/stale route to Home.
2. **Frontend Kill-Switch:** Set `ZOHO_INTEGRATION_ENABLED = false` in `src/services/core/zohoBooksService.js` — prevents any Edge Function invocation from the client.
3. **Backend Kill-Switch (Hard Zero-Credit Guarantee):** Added `ZOHO_INTEGRATION_ENABLED === "true"` check in `supabase/functions/zoho-books-service/index.ts` — defaults to `false`, returning `503` before any call to `accounts.zoho.in` or `www.zohoapis.in`.
**How to Plug Back In (When Ready):**
1. Remove `'BILLING'` from `LOCKED_VERTICAL_OVERRIDES` and remove `locked: true` in `verticals.js` & `verticalFeatures.js`.
2. Flip `ZOHO_INTEGRATION_ENABLED = true` in `zohoBooksService.js`.
3. Set `ZOHO_INTEGRATION_ENABLED=true` in Supabase Edge Function Secrets and deploy `zoho-books-service`.
**Approved:** Yes (User requested 2026-12-02)
