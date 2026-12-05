# Sub-Runbook 1E — Master Admin All-Hubs Meter Readings Navigator & Value Explorer

**Parent:** [Phase 1 Runbook](../phase-1-meter-capture-and-whatsapp-share.md) | [Master Roadmap](../README.md)  
**Prerequisites:** [Sub-Runbook 1A](./1A-billing-vertical-unlock-and-schema-foundation.md) & [Sub-Runbook 1B](./1B-master-data-meters-and-tentative-partners.md)  
**Status:** `Planned — Do NOT Implement Yet`  
**Build Order:** **3rd** (Built right after Partner + Hub + Meter mapping so PowerProject visualization is live before operator capture & approval roll out; starts cleanly with empty states and populates automatically once 1C & 1D go live)

---

## 1. Objective
With **20–30 meters per hub** across multiple hubs (easily 100–300+ meters total per billing cycle), a simple flat list becomes overwhelming. This sub-runbook designs a **Master Admin Command Center** inside **Billing → Meter Readings** so you can navigate every hub, every meter, every Tentative Partner, every photo, and every value in seconds — without digging through WhatsApp or SQL.

---

## 2. What the Master Admin View Looks Like (Visual Walkthrough)

### Top Layer — Live Summary Strip (Filtered to Active Date Range / Billing Cycle)
Four compact, clickable KPI cards right under `<MasterPageHeader>`:
1. **Coverage:** `142 / 168 Meters Captured (84%)` — click to show **Missing / Uncaptured Meters**.
2. **Pending Approval:** `19 Pending` — click to jump straight into the Maker-Checker Approval Queue.
3. **Anomalies Flagged:** `3 Alerts` *(lower-than-previous, zero units, or >2x spike)* — click to filter strictly to exceptions.
4. **Total Approved Units:** `64,820 kWh` *(across current filter — e.g., all hubs, one hub, or one Tentative Partner)*.

### Middle Layer — 3 Switchable Navigation Lenses (Same Data, Different Angles)
Right below the KPI strip, Master Admin can toggle between **3 views** depending on what question they are answering:

1. **Lens 1: By Hub (Completion & Operations View)**
   - Expandable Hub cards/rows (e.g., *Whitefield Hub — 26/28 captured · 2 pending · 14,210 kWh*).
   - Clicking a Hub expands all 20–30 of its meters in physical order, showing:
     - Meter Code & Label (`MTR01 · Bay 01`)
     - Tentative Partner (`BluSmart Mobility`)
     - Last Approved Reading → Current Reading → **Units Consumed**
     - Photo thumbnail (1-tap lightbox zoom)
     - WhatsApp Shared badge (`✓` / `Not Shared`)
     - Status (`Approved` / `Pending` / `Missing` / `Revision Needed`)
2. **Lens 2: By Tentative Partner (Billing & Client View)**
   - Groups all readings across **all hubs** by **Tentative Partner Name** (e.g., *BluSmart Mobility — 42 meters across 4 hubs · 28,450 kWh approved · 3 pending*).
   - Immediately answers: *"How many total units did Partner X consume this month across every hub, and are any meters still missing or unapproved?"*
3. **Lens 3: All Readings Ledger (High-Density Search & Audit Table)**
   - Classic high-density desktop table with instant search (`Meter Code`, `Hub`, `Partner`, `Operator`, `Reading #`) and multi-filters:
     - **Hub** (All / specific hub)
     - **Tentative Partner** (All / specific partner)
     - **Status** (`All`, `Pending`, `Approved`, `Revision Requested`, `Rejected`)
     - **Date Range / Billing Month**
     - **Toggles:** `Anomalies Only` | `Edited by Checker Only` | `Not Shared on WhatsApp` | `Include Superseded` *(off by default so repeat-submission history never inflates totals)*

### Deep Layer — Meter History & Value Drill-Down Drawer
Clicking any meter from any of the 3 lenses opens a **Meter Detail Drawer** showing:
- **Meter Profile:** Hub, Meter Code, Label, Zone/Group, Multiplier, Default Tentative Partner.
- **Chronological Value Timeline:** Month-by-month (or reading-by-reading) table of **Date | Previous | Submitted | Approved | Units | Partner | Photo | Maker | Checker**.
- **Audit Trail:** Full `billing_meter_reading_events` log for any selected reading (including any Checker typo corrections or Master Admin re-opens).
- **Master Admin Actions:**
  - **+ Manual / Repair Submission:** Direct entry to fix broken history, seed Day-1 opening/baseline readings, or backfill missed dates (optional photo, mandatory reason, optional direct-approve, fully audited).
  - **Re-open Approved Reading** (with mandatory reason — unlocks for correction).
  - **Re-Share to WhatsApp / Copy Searchable Text** (exact same laptop-searchable format).
  - **Export Filtered View to CSV** (clean bridge for Finance until Phase 3 auto-populates Google Sheets).

---

## 3. Performance & Scalability Guardrails (For 300+ Meters / Thousands of Readings)
- **Server-Side Filtering & Pagination:** Query Supabase with indexed filters (`hub_id`, `tentative_partner_id`, `status`, `reading_date`) rather than loading all historical readings into browser memory.
- **Lazy Photo Loading (Table Always Hot; Media Hot → Cold):** All reading rows always query directly from Postgres (never archived). Photos load lazily on demand — signed URL from `billing-meter-photos` when `links[].tier === 'hot'`, or fetched from the cold storage pointer when `links[].tier === 'cold'`.
- **Zero Zoho / Zero Google Sheets Calls:** Everything in 1E reads purely from Supabase (`billing_*` tables).

---

## 4. Verification Checklist (When Executed)
- [ ] Master Admin can switch smoothly between **By Hub**, **By Tentative Partner**, and **All Readings Ledger** with consistent totals across all 3 lenses.
- [ ] Clicking **Missing / Uncaptured Meters** accurately lists meters in `billing_hub_meters` that have no reading in the selected period.
- [ ] Clicking any meter opens its historical timeline + crisp zoomable meter photos + Maker-Checker audit log.
- [ ] CSV export downloads the exact filtered rows (with approved values, units, partner names, and approver names) cleanly for Excel/Google Sheets.
- [ ] Non-Master-Admin users see only the hubs/actions permitted by their RBAC level.
