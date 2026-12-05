# Sub-Runbook 1D — Maker-Checker Approval & Controls (Inside `BILLING`)

**Parent:** [Phase 1 Runbook](../phase-1-meter-capture-and-whatsapp-share.md) | [Phase 2 Runbook](../phase-2-meter-reading-approval-workflow.md) | [Master Roadmap](../README.md)  
**Prerequisite:** [Sub-Runbook 1C](./1C-operator-capture-and-whatsapp-share.md)  
**Status:** `Planned — Do NOT Implement Yet`  
**Build Order:** **5th** (Brings Maker-Checker verification directly onto the captured readings)

---

## 1. Objective
Enforce strict **Maker-Checker** governance on every meter reading inside **Billing → Meter Readings** so that no raw field entry becomes an official approved reading until a second authorized person visually verifies the **meter photo**, **numeric value**, and **Tentative Partner Name**.

---

## 2. Maker-Checker Roles & Rules

| Role | Effective Permission (`BILLING` / `canAccessMeterReadings`) | What They Can Do |
|---|---|---|
| **Maker (Field Operator)** | `Contributor` | Capture photo, enter reading, pick Tentative Partner, share to WhatsApp, view status of own/hub submissions, resubmit when `revision_requested`. **Cannot approve any reading.** |
| **Checker (Hub / Ops / Billing Reviewer)** | `Editor` | Everything Maker does + review & approve/correct/reject **other users'** submissions. **Blocked from self-approving.** |
| **Billing Admin / Master Admin** | `Admin` / `master_admin` | Full Maker-Checker powers across **all hubs**, can override self-approval if needed (logged), and can **re-open** an approved reading with a mandatory audit reason. |
| **Viewer** | `Viewer` | Read-only visibility (cannot submit or approve). |

### Core Integrity Rules (Enforced Server-Side in RPC + RLS)
1. **No Self-Approval:** `submitted_by != auth.uid()` enforced in PostgreSQL `approve_billing_meter_reading(...)` RPC (Master Admin override allowed only with explicit audit log flag).
2. **Inline Correction Preserves Original Submission:**
   - If the photo clearly shows `14671` but the operator typed `14761`, or picked the wrong **Tentative Partner**, the Checker can correct `approved_reading` and/or `approved_tentative_partner_id` directly while approving — **requiring a short `correction_reason`**.
   - Both `submitted_reading` / `tentative_partner_id` and `approved_reading` / `approved_tentative_partner_id` are stored permanently.
3. **Photo Unreadable → Request Revision:** Checker selects **"Request Revision"** with a note (e.g., *"Glare on last 2 digits — retake photo"*). Operator receives an in-app/push alert and can retake/resubmit cleanly.
4. **Immutable Once Approved:** Approved rows are locked from normal edits/deletes. Only Master Admin can re-open an approved entry (logged in `billing_meter_reading_events`).
5. **Out-of-Order Approvals Are Independent ("Latest Reading" = Latest `reading_date`):**
   - If **Dec 5** is approved before **Dec 1**, and later **Dec 1** is approved or rejected, that decision is completely independent — **Dec 5 ALWAYS remains the meter's latest reading** (`ORDER BY reading_date DESC, submitted_at DESC`, never `approved_at DESC`).
   - Approving an older date (Dec 1) computes Dec 1's `previous_reading` from the latest approved reading strictly `< Dec 1`, and refreshes the immediately following approved reading's (`Dec 5`) `previous_reading` / `units_consumed` if needed — without ever demoting Dec 5 from being the latest reading.
6. **Master Admin Manual Repair / Backfill Submission:**
   - Master Admin can submit a direct repair or backfill entry (`entry_type = 'admin_backfill'` or `'baseline'`) for any Hub + Meter + Partner + Date to fix broken history, seed opening readings, or resolve stuck flows.
   - Photo is optional for Master Admin repair entries, a short **Admin Reason** (`notes`) is mandatory, Master Admin can choose to save directly as `approved` (or `pending_approval`), and every action is recorded in `billing_meter_reading_events` (`action = 'master_admin_manual_entry'`).

---

## 3. What the Checker Review Workbench Looks Like

### Desktop Split-Screen Review Drawer (Fast Clearing of 20–30 Meters/Hub)
- **Queue Header:** Filter by Hub, Tentative Partner, Status (`Pending Approval (18)`), or `Anomalies Only`.
- **Left Half (Photo Canvas):** High-resolution primary meter photo from `links[]` (plus thumbnail strip if optional `role: 'secondary'` photos exist) with **Zoom (+/−)**, **Rotate 90°**, expected unit badge (**`Expected Unit: kWh`**), and full metadata (Hub, Meter Code/Label, Date, Submitter, WhatsApp Shared ✓).
- **Right Half (Verification Panel):**
  - **Previous Approved Reading:** `14,250 kWh (01 Nov)`
  - **Submitted Reading:** `14,671 kWh` *(editable by Checker; changing reveals required `Correction Reason`)*
  - **Calculated Units:** `+421 kWh` *(live recalculated on any edit)*
  - **Tentative Partner:** `BluSmart Mobility` *(editable by Checker if operator picked wrong partner)*
  - **Anomaly Badges (if any):** e.g., `⚠ Higher than 2x avg` or `🔄 Meter Reset Flagged`.
  - **Sticky Action Bar:** **Approve & Next →** (primary — clears 25 meters in ~2 minutes!), **Request Revision**, **Reject**.

### Mobile Checker Sheet (`MobileLayout`)
- Stacked pending cards showing Hub, Meter, Partner, Reading, Units, and anomaly badge.
- Tap card → vertical review sheet (pinch-to-zoom photo on top, editable values in middle, sticky Approve / Revision / Reject bar at bottom).

---

## 4. Atomic Server-Side RPC & Audit Log
- **`approve_billing_meter_reading(reading_id, decision, approved_reading, approved_tentative_partner_id, reason)`** (`SECURITY DEFINER`):
  - Validates caller RBAC (`Editor+` on `BILLING` / `canAccessMeterReadings`).
  - Validates `status = 'pending_approval'` (blocks approving `superseded`, `rejected`, or already-`approved` rows, and prevents double-approval race conditions).
  - Enforces 1 approved reading per `(meter_id, reading_date)` (guarded by `uq_billing_meter_readings_approved_meter_date` with a clean error if a duplicate date is already approved).
  - Enforces Maker-Checker (`submitted_by != auth.uid()` unless Master Admin).
  - Atomically computes `previous_reading` and `units_consumed` from the latest prior `approved` reading strictly `< reading_date` (skipping `superseded`/`rejected`/`unable_to_read` rows), and if a newer `approved` reading already exists (e.g., Dec 5 approved before Dec 1), leaves the newer reading as the meter's latest reading while refreshing its `previous_reading` & `units_consumed` pointer.
  - Appends an immutable event row to `billing_meter_reading_events`.
- **`admin_submit_billing_meter_reading(...)`** (`SECURITY DEFINER`, Master Admin only):
  - Allows direct backfill / baseline / history-repair submissions (optional photo, mandatory reason, optional direct-approve) with full audit logging in `billing_meter_reading_events`.

---

## 5. Verification Checklist (When Executed)
- [ ] Contributor attempting to invoke `approve_billing_meter_reading` receives `403 Forbidden`.
- [ ] Editor attempting to approve their **own** submission is blocked with a clear Maker-Checker error.
- [ ] Editor approving another user's reading with a corrected value requires `correction_reason` and preserves both submitted and approved values.
- [ ] Concurrent approval by two Editors on the same row succeeds for #1 and cleanly notifies #2 (*"Already approved by <Name>"*).
- [ ] All state transitions appear accurately in `billing_meter_reading_events`.
