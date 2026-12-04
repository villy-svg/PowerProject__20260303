# Phase 2 Runbook — Meter Reading Approval Workflow (Maker-Checker)

**Parent Roadmap:** [README.md](./README.md)  
**Prerequisite:** Phase 1 live and reliably used by pilot hubs ([phase-1-meter-capture-and-whatsapp-share.md](./phase-1-meter-capture-and-whatsapp-share.md)).  
**Status:** `Planned (2nd — Do NOT Implement Yet)`  
**Scope:** Review, verify/correct, approve, or reject captured meter readings inside PowerProject with full audit history.  
**Explicitly Out of Scope in Phase 2:** Google Sheets auto-population (Phase 3) and Zoho Books draft invoicing (Phase 4).

---

## 1. Objective & Success Criteria

### Objective
Turn raw field submissions (`pending_approval`) into **verified, audit-grade billing numbers** inside PowerProject. Approvers inspect the actual meter photo side-by-side with the typed number and previous approved reading, fix any OCR/typing error with a mandatory reason, and approve or reject in seconds — completely eliminating manual WhatsApp verification.

### Success Metrics (Gate to Phase 3)
- **Turnaround SLA:** >95% of submitted meter readings reviewed within 24–48 hours.
- **Accuracy:** Every approved reading has been visually verified against its attached meter photo; zero unverified numbers enter the approved ledger.
- **Auditability:** 100% of approvals, rejections, and numeric corrections record `who`, `when`, `original_value`, `approved_value`, and `reason`.
- **Zero Premature Downstream Calls:** Still **0** Google Sheets writes and **0** Zoho Books API calls.

---

## 2. State Machine & Business Rules

```
                  ┌──────────────────────┐
   Field Submit   │   pending_approval   │◄──── Field user resubmits
  ───────────────►│                      │      after revision
                  └──┬────────┬────────┬─┘
                     │        │        │
            Approve  │        │ Reject │ Request Revision
                     ▼        ▼        ▼
              ┌──────────┐ ┌────────┐ ┌────────────────────┐
              │ approved │ │rejected│ │ revision_requested │
              └──────────┘ └────────┘ └────────────────────┘
               (Locked)     (Closed)   (Editable by Maker)
```

### Mandatory Business Rules
1. **Maker-Checker Segregation:** A user **cannot approve their own submitted reading** (`submitted_by != auth.uid()`), enforced both in the UI and at the database/RPC layer. *(Exception: Master Admin override, logged explicitly in the audit trail.)*
2. **Immutability After Approval:** Once a reading is `approved`, normal users (including Editors) **cannot** edit or delete it. Only a **Master Admin** can unlock/re-open an approved reading (with a mandatory reason logged to an audit table), because in Phases 3–4 approved rows feed financial records.
3. **Inline Typo Correction Without Re-Shooting:** If the photo clearly shows `14,671` but the field staff typed `14,761`, the approver does **not** need to reject and make the field staff walk back to the meter. The approver can edit `approved_reading = 14671` and enter a short `correction_reason` (e.g., *"Transposed digits on photo"*). Both `submitted_reading` (`14761`) and `approved_reading` (`14671`) are preserved permanently.
4. **Photo Blur / Wrong Meter → Request Revision:** If the photo is unreadable or shows the wrong meter, the approver clicks **"Request Revision"** with a reason (e.g., *"Photo blurry — digits cut off"*). The submitter gets notified and can upload a fresh photo against the same entry (or submit a new linked reading).
5. **Chronological Consistency:** Approving a reading automatically recomputes `units_consumed` using the latest prior `approved` reading for that `meter_id` (unless `is_meter_reset = true`).

---

## 3. Database & Backend Plan (Additive to Phase 1)

### 3a. Columns Activated on `hub_meter_readings`
*(Already reserved in Phase 1 schema so Phase 2 needs minimal DDL)*:
- `approved_reading` (`NUMERIC(14,3)` — defaults to `submitted_reading` if unchanged)
- `approved_by` (`UUID`, FK → `auth.users.id`)
- `approved_at` (`TIMESTAMPTZ`)
- `correction_reason` (`TEXT`, required if `approved_reading != submitted_reading`)
- `rejection_reason` (`TEXT`, required when status becomes `rejected` or `revision_requested`)

### 3b. New Audit Table: `hub_meter_reading_events`
Immutable append-only history for every state transition:
- `id` (`UUID`, PK)
- `reading_id` (`UUID`, FK → `hub_meter_readings.id`, NOT NULL)
- `action` (`TEXT`: `submitted`, `approved`, `corrected_and_approved`, `revision_requested`, `rejected`, `reopened`)
- `actor_id` (`UUID`, FK → `auth.users.id`, NOT NULL)
- `previous_status`, `new_status` (`TEXT`)
- `previous_value`, `new_value` (`NUMERIC(14,3)`, nullable)
- `reason` (`TEXT`, nullable)
- `created_at` (`TIMESTAMPTZ`, default `now()`)

### 3c. Atomic Server-Side RPC: `approve_hub_meter_reading(...)`
Handle approval/rejection inside a PostgreSQL `SECURITY DEFINER` RPC (rather than direct client `UPDATE`) so the server guarantees:
1. Caller has `Editor+` / `canApproveMeterReadings` permission.
2. Maker-Checker check (`submitted_by != auth.uid()` unless Master Admin).
3. Current status is `pending_approval`.
4. `units_consumed` is atomically recalculated from the most recent `approved` reading for that meter.
5. Row status update + `hub_meter_reading_events` audit insert happen in a single transaction.

---

## 4. Approver UX Specification (Desktop & Mobile)

### 4a. Desktop Approval Workbench (`DesktopLayout` — Primary Approver View)
- **Filter Tabs:** `Pending Approval (count)` | `Approved` | `Revision / Rejected` | `All`.
- **Split-View Review Drawer / Modal:**
  - **Left Pane (60%):** High-res meter photo viewer with **Zoom (+/−)**, **Rotate 90°** (crucial for sideways phone photos), and capture metadata (Date, Hub, Meter, Submitter, WhatsApp Shared status).
  - **Right Pane (40%):**
    - Previous Approved Reading & Date.
    - Submitted Reading (highlighted with any anomaly badges from Phase 1).
    - Editable **Approved Reading** field (pre-filled with Submitted Reading; changing it reveals a required *Correction Reason* field).
    - Live **Verified Units Consumed** calculation.
    - Action buttons: **Approve** (primary), **Request Revision** (secondary), **Reject** (danger, requires reason).
    - **"Approve & Next →"** shortcut so an approver can clear 20 meter readings in ~2 minutes without closing the drawer.

### 4b. Mobile Approval View (`MobileLayout`)
- Compact queue of pending cards showing Hub, Meter, Submitted Reading, Units, and anomaly badge.
- Tapping a card opens a single-column vertical review sheet: pinch-to-zoom photo at top, comparison card in the middle, sticky bottom bar with **Approve** / **Revision** / **Reject**.

### 4c. Notifications & Visibility
- **For Approvers:** Badge count on the Meter Readings board + optional daily digest or push notification when new readings await approval.
- **For Field Submitters:** Clear status pills (`Pending`, `Approved`, `Needs Revision`) on their own submissions + push/in-app notification if a reading is sent back for revision with the approver's exact note.

---

## 5. Security & RBAC

New or extended capability flag: `canApproveMeterReadings` (or tied to `Editor` / `Admin` level on `canAccessMeterReadings`).
- **Sync Mandatory:** Update `src/constants/rbacCatalog.js`, `UserEditorModal`, and `BoardRBACModal` per `.agent/skills/rbac-documentation-sync/SKILL.md`.

| Action | Admin | Editor | Contributor | Viewer |
|---|---|---|---|---|
| View Pending / Approved Queue | ✅ | ✅ | ✅ (Own/Hub) | ✅ (Read-only) |
| Approve / Correct / Reject (Others' Submissions) | ✅ | ✅ | ❌ | ❌ |
| Approve Own Submission | ✅ (Master Admin only, logged) | ❌ | ❌ | ❌ |
| Re-open Approved Reading | ✅ (Master Admin only, logged) | ❌ | ❌ | ❌ |

---

## 6. Edge Cases to Handle

1. **Out-of-Order Approvals:** Suppose readings for Nov 1 and Nov 2 are both pending and the approver approves Nov 2 first. Show a clear warning (*"An earlier pending reading exists for this meter on Nov 1 — approve chronologically"*).
2. **Meter Replacement / Rollover:** When `is_meter_reset = true`, require approver confirmation of the starting reading of the new meter so `units_consumed` doesn't go negative.
3. **Concurrent Approvers:** Two managers open the same pending reading simultaneously. The RPC checks `WHERE status = 'pending_approval'` and returns a clean *"Already approved by <Name>"* message to the second manager instead of overwriting.
4. **Approved Data Export (Manual Bridge Before Phase 3):** Provide a simple **"Export Approved CSV"** button in Phase 2 so finance can immediately download clean verified readings even before Phase 3's automatic Google Sheets sync is built.

---

## 7. Verification & Rollout Checklist (When Executed)

- [ ] **Staging Migration & RPC Test:** Test `approve_hub_meter_reading` RPC for Happy Path, Self-Approval Block (`403`), Correction-Without-Reason Block (`400`), and Concurrent Approval conflict.
- [ ] **Unit & Component Tests:** Colocated Vitest tests for split-view drawer, inline correction reason validation, state transitions, and RBAC guards.
- [ ] **Photo Orientation Test:** Verify Rotate 90° and Zoom work smoothly on real portrait/landscape Android meter photos.
- [ ] **Pilot Verification:** Run 1–2 full billing cycles with pilot approvers; confirm >95% approval turnaround and 0 discrepancy against physical meter photos before unlocking Phase 3.

---

## 8. Rollback Plan

- Disable the Approval tab / RPC gate; Phase 1 capture + WhatsApp sharing continues working uninterrupted.
- All audit rows in `hub_meter_reading_events` remain preserved for compliance.
