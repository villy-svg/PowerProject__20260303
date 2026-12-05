# Meter Capture to Zoho Draft Invoicing — 4-Phase Rollout Runbooks

**Status:** `Planning Only — Do NOT Implement Yet`  
**Active Focus (Next Up):** Phases 1 & 2 (Meter Capture + WhatsApp Share, then Approval)  
**Deferred / Parked:** Phases 3 & 4 (Google Sheets Auto-Population & Zoho Draft Invoicing)  
**Related Existing PRD:** [zoho_books_draft_invoicing.md](../../features/zoho_books_draft_invoicing.md) *(currently plugged out with 0 Zoho API calls)*  
**Last Updated:** 2026-12-03

---

## 1. Strategic Context & Why 4 Slow Phases

Billing invoices fall into two operational categories:
1. **Category 2 — Meter-Based Billing (Higher Priority):** Field staff click physical meter photos, share them on WhatsApp, and someone manually transcribes readings into Google Sheets before creating Zoho Books draft invoices.
2. **Category 1 — Transaction-Level Billing (Lower Priority):** Team-maintained operational sheets converted into Zoho Books draft invoices.

Instead of automating Zoho invoicing on top of messy, WhatsApp-trapped meter photos, we fix the pipeline **from the source forward**, shipping one small, self-contained phase at a time and proving adoption before unlocking the next:

```
Phase 1: Meter Capture + WhatsApp Share          [ACTIVE PLAN — Build First]
  └─> Phase 2: Maker-Checker Approval Queue      [ACTIVE PLAN — Build Second]
        └─> Phase 3: Auto-Populate Google Sheet  [PARKED — After Phase 2 is trusted]
              └─> Phase 4: Zoho Draft Invoices   [PARKED — After Phase 3 is trusted]
```

> **Hard Scope Guardrail (Current Decision):** Do **NOT** implement Google Sheets writing (Phase 3) or Zoho Books API calls (Phase 4) right now. In Phase 1, we unlock the **`BILLING` vertical** strictly for **Meter Readings** (`canAccessMeterReadings`), while keeping **Zoho Books Draft Invoicing** (`canAccessZohoInvoicing`) completely locked & plugged out (`ZOHO_INTEGRATION_ENABLED = false` on frontend & backend, 0 Zoho API calls).

---

## 2a. Phase 1 Implementation Sub-Runbooks (Detailed Breakdown)

Phase 1 (streamlining **data capture, visualization & Maker-Checker verification** inside `BILLING` — billing models & Zoho drafts stay out of scope for now) is broken into **5 bite-sized implementation sub-runbooks**, ordered to lock the **Partner + Hub + Meter** mapping and PowerProject visualization first, then capture & verification:

| Build Order | Sub-Runbook | Focus |
|---|---|---|
| **1st (1A)** | [1A-billing-vertical-unlock-and-schema-foundation.md](./phase-1-sub-runbooks/1A-billing-vertical-unlock-and-schema-foundation.md) | Unlock `BILLING` for Meter Readings only (Zoho stays locked), create `billing_tentative_partners`, `billing_hub_meters`, `billing_meter_readings` (including `extra_data JSONB`, `superseded` repeat-submission support & idempotency), `billing_meter_reading_events`, private photo bucket, and RBAC |
| **2nd (1B)** | [1B-master-data-meters-and-tentative-partners.md](./phase-1-sub-runbooks/1B-master-data-meters-and-tentative-partners.md) | Admin setup for **Partner + Hub + Meter** primary mapping (Tentative Partner list + fast bulk management of 20–30 meters/hub) |
| **3rd (1E)** | [1E-master-admin-navigator-and-analytics-view.md](./phase-1-sub-runbooks/1E-master-admin-navigator-and-analytics-view.md) | **PowerProject Visualization** — All-hubs command center (By Hub / By Partner / All Readings Ledger), KPI strip, meter history drill-down & CSV export |
| **4th (1C)** | [1C-operator-capture-and-whatsapp-share.md](./phase-1-sub-runbooks/1C-operator-capture-and-whatsapp-share.md) | **Capture & Share Workflow** — Field operator Hub Checklist, 3-tap photo capture, repeat-submission & corner-case handling, and laptop-searchable WhatsApp Share |
| **5th (1D)** | [1D-maker-checker-approval-and-controls.md](./phase-1-sub-runbooks/1D-maker-checker-approval-and-controls.md) | **Verify & Accept Final Reading** — Maker-Checker verification workbench, no self-approval RPC, inline correction with reason, and audit trail |

---

## 2. Phase Overview & Exit Gates

| Phase | Runbook | Status | What Ships | Immediate Operational Value | Gate to Unlock Next Phase |
|---|---|---|---|---|---|
| **Phase 1** | [phase-1-meter-capture-and-whatsapp-share.md](./phase-1-meter-capture-and-whatsapp-share.md) | **Planned (Next)** | In-app meter photo capture, reading entry with previous-reading sanity checks, and 1-tap Share to WhatsApp | Photos & readings are permanently linked to Hub/Meter/Date while preserving existing WhatsApp visibility | Field team reliably captures 100% of pilot hub meters in-app for 1 full billing cycle |
| **Phase 2** | [phase-2-meter-reading-approval-workflow.md](./phase-2-meter-reading-approval-workflow.md) | **Planned (2nd)** | Side-by-side Photo + Reading Approval Queue (Maker-Checker), typo correction with audit trail, and status tracking | Eliminates WhatsApp scroll-hunting; creates a verified, tamper-proof ledger of approved meter readings | Approvers clear >95% of readings in-app with verified accuracy across 1–2 cycles |
| **Phase 3** | [phase-3-google-sheets-auto-population.md](./phase-3-google-sheets-auto-population.md) | **Parked / Deferred** | Automatic idempotent write of approved readings into the target Google Sheet via existing `sheets-service` | Zero manual transcription from PowerProject/WhatsApp to Google Sheets; keeps Sheets as a safe checkpoint | 0 duplicate rows and 0 broken formulas across 1–2 full billing cycles |
| **Phase 4** | [phase-4-zoho-books-draft-invoicing.md](./phase-4-zoho-books-draft-invoicing.md) | **Parked / Deferred** | Pull & Preview from Google Sheets (Meter + Transaction categories) → 1-click Zoho Books **Draft** creation | End-to-end automated draft invoicing with 0 manual Zoho entry and strict Draft-Only safety | Finance confirms 100% GST/HSN/total accuracy on pilot drafts before team rollout |

---

## 3. Existing PowerProject Assets We Will Reuse

We do **not** need to build infrastructure from scratch across these 4 phases:
- **Mobile Image Compression:** `browser-image-compression` is already installed in `package.json`.
- **Hybrid Mobile Shell:** Capacitor Android (`@capacitor/core`, `@capacitor/app`, `@capacitor/geolocation`, `@capacitor/push-notifications`, `@capgo/capacitor-updater`) is already configured.
- **Google Sheets Proxy (for Phase 3 & 4):** `supabase/functions/sheets-service/index.ts` and `src/services/core/googleSheetsService.js` (`readSheet`, `getSpreadsheet`, `appendRow`, `updateSheet`) already exist.
- **Zoho Books Proxy & Zero-Credit Cache (for Phase 4):** `supabase/functions/zoho-books-service/index.ts`, `src/services/core/zohoBooksService.js`, `billing_zoho_catalog_cache`, `billing_zoho_draft_invoices`, and `ZohoInvoicingBoard.jsx` already exist (safely paused).
- **RBAC & Adaptive UI:** `useRBAC`, `MasterPageHeader`, `DesktopLayout`/`MobileLayout`, and Maker-Checker patterns are already standardized.

---

## 4. Pre-Work Decisions Needed Before Starting Phase 1

Before writing any code or PRD for Phase 1, lock down these 5 product questions:
1. **Where does the Meter Capture screen live?** Under `CHARGING_HUBS` (recommended, since field hub staff already have Hub access) or under a dedicated unlocked `BILLING` vertical?
2. **Meter Master Data:** Does each Hub have 1 meter or multiple meters (e.g., Main LT Meter, Sub-Meter A/B, Charger-level meters)?
3. **Reading Cadence:** Are meter photos taken daily, weekly, or monthly (and do different hubs have different billing dates)?
4. **WhatsApp Sharing Expectation:** Is 1-tap native Android Share Sheet (user picks the WhatsApp group and hits Send) sufficient, or is automated WhatsApp Business API delivery expected later?
5. **Approver Role (for Phase 2 alignment):** Who approves readings — Hub Managers (per-hub Sphere of Influence) or a central Ops/Finance team?

---

## 5. Governance & Process Rules (Applies to Every Phase)

When any phase moves from `Planned` to active execution:
1. Create or update the formal PRD/TRD in `docs/features/` per `.agent/skills/feature-planning-workflow/SKILL.md` and get explicit user approval before writing code.
2. Follow `.agent/skills/database-table-naming-convention/SKILL.md` (`[vertical]_[feature]_[details]`) and test every migration on **Staging Supabase** before Production.
3. Keep all Zoho kill-switches **OFF** during Phases 1, 2, and 3.
4. Update `rbacCatalog.js`, `UserEditorModal`, and `BoardRBACModal` in lockstep with any new RBAC capability.
5. Verify both **Mobile (`375px`)** and **Desktop (`1440px`)** layouts plus colocated Vitest unit/component tests before release.
