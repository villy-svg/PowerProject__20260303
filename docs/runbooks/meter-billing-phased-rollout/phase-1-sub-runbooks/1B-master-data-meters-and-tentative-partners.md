# Sub-Runbook 1B — Admin Master Data: Hub Meters (20–30/Hub) & Tentative Partners

**Parent:** [Phase 1 Runbook](../phase-1-meter-capture-and-whatsapp-share.md) | [Master Roadmap](../README.md)  
**Prerequisite:** [Sub-Runbook 1A](./1A-billing-vertical-unlock-and-schema-foundation.md)  
**Status:** `Planned — Do NOT Implement Yet`  
**Build Order:** **2nd** (So hubs, meters, and tentative partners exist before operators start capturing)

---

## 1. Objective
Give the Master Admin (and authorized Editors) fast, zero-friction screens inside **Billing → Meter Readings → Setup** to populate and maintain:
1. **Tentative Partner List** (`billing_tentative_partners`) — the exact list operators pick from during capture, built to map into the future `PARTNERS` vertical.
2. **Hub Meters Directory** (`billing_hub_meters`) — designed specifically for **20–30 meters per hub** so setting up a hub takes 1–2 minutes instead of tedious one-by-one forms.

---

## 2. Managing "Tentative Partner Names"

### What It Looks Like (Desktop Modal / Tab)
- Clean table showing: **Partner Name**, **Short Code** (e.g., `BLUSMART`), **WhatsApp Search Tag** (e.g., `#BluSmart` — auto-generated, editable), **Status** (`Active` / `Archived`), and **Future Partner Link** (`Not Mapped Yet` badge — ready for when the `PARTNERS` vertical unlocks).
- **Quick Add Bar:** Type Partner Name → Short Code & `#WhatsAppTag` auto-fill cleanly (stripping spaces/special characters so WhatsApp Desktop search never breaks) → hit **Add**.
- **Safe Deactivation (Never Hard-Delete):** Archiving a Tentative Partner hides it from new operator captures while preserving all historical meter readings that referenced it.
- **Future `PARTNERS` Vertical Bridge:** When the `PARTNERS` vertical is launched later, Master Admin simply maps each `billing_tentative_partners` row to its official `partner_id` (`mapped_partner_id`) — automatically linking every historical reading without data migration.

---

## 3. Managing 20–30 Meters per Hub

With 20–30 meters per hub, a standard "click Add → fill 6 fields → Save" modal 30 times is painful. We will support **4 core workflows** to manage meters:

1. **Hub-Filtered Meter Table (plus `Spare` & `Spoilt / Retired` Views):**
   - Pick a Hub at the top (or switch to **Spare Pool** / **Retired**) → see all active meters in **walking order** (`display_order`, drag or arrow reorder so the operator's app list matches the physical order they walk past the meters!).
   - Columns: Order `#`, Meter Code (`MTR01`), Serial # (optional), Meter Label (`Bay 01 Charger Meter`), Zone/Group (`Zone A`), Default Tentative Partner (optional), Multiplier (`1`), Lifecycle Status (`Active` / `Spare` / `Spoilt — Retired`).
2. **Inline Quick-Add (Desktop + Mobile) + Bulk CSV Paste:**
   - **Quick-Add Row / Mobile Quick-Add Sheet:** Lets Admins/Editors add a newly installed meter or new Tentative Partner in seconds right from desktop or mobile (no waiting to get back to a laptop).
   - **Bulk Paste / CSV Import** modal: paste a simple list from Excel/Sheets (`meter_code, serial_number, meter_label, meter_group, default_partner_code, multiplier`) → preview & validate → insert all 25 meters for a hub in **one click**.
3. **Optional Default Tentative Partner per Meter:**
   - If Meter `CHG-04` is dedicated to Partner `BluSmart`, setting `Default Tentative Partner = BluSmart` means when the operator selects `CHG-04`, the Partner field is **already pre-filled** (they just confirm or override if a different partner used it).
4. **Guided Meter Lifecycle Actions (Move / Spare / Retire Spoilt):**
   - **Pending-Reading Guard:** Before executing a Move or Retire, the modal checks for any `pending_approval` readings on that meter and displays a non-blocking warning (*"N pending reading(s) exist for this meter — review first or proceed"*). Historical rows remain safely snapshotted to the old hub/partner.
   - **Move to Another Hub or Reassign Partner:** Keeps the same `meter_id` (preserving physical kWh continuity), optionally records a closing/opening **handoff reading** on the move date so the old hub/partner and new hub/partner units don't bleed into each other, and writes an immutable entry to `billing_meter_assignment_history`.
   - **Move to Spare Pool:** Sets `status = 'spare'` and `hub_id = NULL` (removes from hub checklist until deployed again).
   - **Mark Spoilt & Retire (Permanent):** Sets `status = 'spoilt_retired'` with mandatory `retired_reason`. **Terminal state** — cannot be reactivated or moved; frees up the bay's `meter_code` (e.g. `MTR04`) so a brand-new replacement meter can be installed cleanly without losing historical readings.

---

## 4. Access & Safeguards
- **Manage Tentative Partners:** Master Admin / Billing Admin only.
- **Manage Hub Meters / Move / Retire:** Billing Admin & Editor (Master Admin only to override/audit retired entries).
- **Retire Instead of Delete:** Meters with existing readings can never be hard-deleted so audit history and photo links are never broken. `spoilt_retired` is strictly one-way (enforced by DB trigger/RPC).
- **Validation:** Enforce unique active `(hub_id, meter_code)`, globally unique `serial_number` (when provided), and alphanumeric-only `whatsapp_tag` (no hyphens/slashes/spaces).

---

## 5. Verification Checklist (When Executed)
- [ ] Master Admin can add 5 Tentative Partners and see clean auto-generated `#WhatsAppTags`.
- [ ] Master Admin can bulk-import 25 meters for a pilot hub in < 60 seconds and reorder them into physical walking order.
- [ ] Moving a meter from Hub A → Hub B preserves all historical Hub A readings under Hub A, logs `billing_meter_assignment_history`, and keeps physical kWh continuity on Hub B.
- [ ] Marking a meter `spoilt_retired` permanently locks it from reactivation/relocation and allows adding a new replacement meter with the same `meter_code` at that hub.
- [ ] Contributor / Viewer cannot access Setup / Bulk Import / Move / Retire controls (both UI & RLS blocked).
