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

With 20–30 meters per hub, a standard "click Add → fill 6 fields → Save" modal 30 times is painful. We will support **3 fast ways** to manage meters:

1. **Hub-Filtered Meter Table:**
   - Pick a Hub at the top → see all its meters in **walking order** (`display_order`, drag or arrow reorder so the operator's app list matches the physical order they walk past the meters!).
   - Columns: Order `#`, Meter Code (`MTR01`), Meter Label (`Bay 01 Charger Meter`), Zone/Group (`Zone A`), Default Tentative Partner (optional), Multiplier (`1`), Status (`Active`/`Inactive`).
2. **Inline Quick-Add + Bulk CSV Paste:**
   - **Quick-Add Row** at the bottom of the table for adding 1–2 new meters in seconds.
   - **Bulk Paste / CSV Import** modal: paste a simple list from Excel/Sheets (`meter_code, meter_label, meter_group, default_partner_code, multiplier`) → preview & validate → insert all 25 meters for a hub in **one click**.
3. **Optional Default Tentative Partner per Meter:**
   - If Meter `CHG-04` is dedicated to Partner `BluSmart`, setting `Default Tentative Partner = BluSmart` means when the operator selects `CHG-04`, the Partner field is **already pre-filled** (they just confirm or override if a different partner used it).

---

## 4. Access & Safeguards
- **Manage Tentative Partners:** Master Admin / Billing Admin only.
- **Manage Hub Meters:** Billing Admin & Editor.
- **Deactivate Instead of Delete:** Meters with existing readings can only be marked `Inactive` so audit history and photo links are never broken.
- **Validation:** Enforce unique `(hub_id, meter_code)` and alphanumeric-only `whatsapp_tag` (no hyphens/slashes/spaces).

---

## 5. Verification Checklist (When Executed)
- [ ] Master Admin can add 5 Tentative Partners and see clean auto-generated `#WhatsAppTags`.
- [ ] Master Admin can bulk-import 25 meters for a pilot hub in < 60 seconds and reorder them into physical walking order.
- [ ] Archiving a Tentative Partner or Meter hides it from new captures while keeping past readings intact.
- [ ] Contributor / Viewer cannot access Setup / Bulk Import controls (both UI & RLS blocked).
