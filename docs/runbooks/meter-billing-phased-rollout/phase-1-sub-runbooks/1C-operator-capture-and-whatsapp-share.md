# Sub-Runbook 1C — Field Operator Capture (20–30 Meters/Hub) & Search-Proof WhatsApp Share

**Parent:** [Phase 1 Runbook](../phase-1-meter-capture-and-whatsapp-share.md) | [Master Roadmap](../README.md)  
**Prerequisites:** [Sub-Runbook 1A](./1A-billing-vertical-unlock-and-schema-foundation.md), [Sub-Runbook 1B](./1B-master-data-meters-and-tentative-partners.md) & [Sub-Runbook 1E](./1E-master-admin-navigator-and-analytics-view.md)  
**Status:** `Planned — Do NOT Implement Yet`  
**Build Order:** **4th** (First live field operator capture & WhatsApp share flow)

---

## 1. Objective
Let a field operator walk through a hub with **20–30 meters**, capture each meter's photo + reading + **Tentative Partner Name** in **minimum taps (~15 seconds per meter)**, and share it to the WhatsApp group with text that is **100% searchable in WhatsApp on Laptop (Web/Desktop)**.

---

## 2. Solving the "20–30 Meters per Hub" UX Challenge

With 20–30 meters at one hub, a plain dropdown is slow and error-prone (operators skip meters or shoot the same meter twice). Instead, the operator gets a **Hub Meter Checklist** view on mobile:

### Screen 1 — Hub Meter Checklist (Home Shortcut → Billing → Meter Readings)
- **Top Bar:** Auto-selected Hub (with Hub switcher if assigned to multiple) + Progress Pill: **`12 / 26 Captured Today`**.
- **Quick Filter Chips:** `Remaining (14)` *(default!)* | `Captured (12)` | `All (26)` + instant search box (`MTR04`, `Bay 4`, or Partner name).
- **Ordered List (Physical Walking Order):**
  - Each row shows: **Meter Code & Label** (`MTR04 · Bay 04`), **Default Partner** (if set), **Last Reading** (`14250 kWh`), and a 1-tap **📷 Capture** button.
  - Once captured, the meter automatically moves out of `Remaining` into `Captured` with a green badge (`Pending Approval`) and a quick **WhatsApp Re-Share** icon.

### Screen 2 — Ultra-Fast Capture Sheet (3 Taps Per Meter)
Tapping a meter from the checklist opens a focused mobile capture sheet with **Hub, Meter, Date, and Previous Reading already filled**:
1. **Tap 1 — Take Meter Photo (plus optional 2nd reference photo):**
   - Large **"📷 Take Meter Photo"** button opens the rear camera immediately.
   - Photo compresses silently in the background via `browser-image-compression` (≤ 350–400 KB, crisp digits, ~1s upload).
   - Optional **"+ Add 2nd Photo"** link (appended into `links[]` with `role: 'secondary'` so both primary and secondary photos automatically follow Hot-Cold archival) when the serial/bay sticker or spoilt meter needs a second angle.
2. **Tap 2 — Enter Reading & Confirm Tentative Partner:**
   - **Expected Unit Reminder Badge:** Prominently displays **`Enter kWh only`** (or the meter's configured `unit`, e.g., `kVAh`) directly above the numeric input so operators don't read the wrong screen on auto-cycling digital meters.
   - **Current Reading:** Numeric keypad (`inputMode="decimal"`) with live `Prev: 14250` and live `Units: +421 kWh` right underneath.
   - **Instant Sanity Warnings:**
     - `Current < Previous` (without *Meter Reset/Replaced* toggle) → red warning requiring confirmation + note.
     - `Current == Previous` → amber *Zero consumption* notice.
     - `Units > 2x` recent average → amber *Double-check digits* notice.
   - **Tentative Partner Name:**
     - If the meter has a `default_tentative_partner_id`, it is **already pre-selected** (0 extra taps — operator can tap to change if needed).
     - Otherwise, a fast searchable picker lists all Active Tentative Partners from `billing_tentative_partners` (required before saving).
3. **Tap 3 — "Save & Share to WhatsApp" (One Combined CTA):**
   - Uploads photo + saves reading (`status = 'pending_approval'`) + **copies search-proof text to clipboard** + **opens WhatsApp Share** with photo & text.
   - On return to PowerProject, the app automatically marks `shared_to_whatsapp_at` and highlights the **next uncaptured meter** in the hub list!

---

## 3. Making Shared Text 100% Searchable in WhatsApp on Laptop

### Why WhatsApp Desktop/Web Search Currently Fails
1. **Prefix-Only Tokenization:** WhatsApp Web/Desktop only matches the **start of a word**. Joined strings like `BLR01-MTR04-BluSmart` cannot be found by searching `MTR04` or `BluSmart`.
2. **Punctuation & Commas:** Searching `14671` fails to match `14,671`. Searching `Dec2026` fails to match `03/12/2026`.
3. **Inconsistent Operator Typing:** Typos and abbreviations (`blr 1`, `M4`, `blu smart`) scatter search results.
4. **Android Share Caption Drop:** Some Android WebViews drop the `text` field when sharing `files` via `navigator.share`, sending a photo with no caption at all.

### Search-Proof Caption Format (Generated Automatically)
```text
METER READING
Hub: Whitefield Hub BLR01
Meter: Bay 04 Meter MTR04
Partner: BluSmart Mobility
Date: 03 Dec 2026 2026-12-03
Reading: 14671 kWh
Prev: 14250 | Units: 421
By: Rahul
#meter #BLR01 #MTR04 #BluSmart #Dec2026
```

### Why Every Laptop Search Works on This Format
- **By Partner:** Searching `BluSmart` or `#BluSmart` matches cleanly.
- **By Hub:** Searching `Whitefield`, `BLR01`, or `#BLR01` matches cleanly.
- **By Meter:** Searching `MTR04`, `#MTR04`, or `Bay` matches cleanly.
- **By Month / Date:** Searching `#Dec2026`, `Dec`, or `2026-12-03` matches cleanly.
- **By Reading Value:** Searching `14671` matches cleanly (no commas).
- **By Operator:** Searching `Rahul` matches cleanly.

### Bulletproof Android Share Strategy (Zero Dropped Captions)
1. **Primary Share:** Invoke Share with **photo file + caption text** (test `navigator.share({ files, text })` on target Android APK/Chrome first; if Android WebView drops `text` when `files` are attached, install `@capacitor/share` + `@capacitor/filesystem` in 1 native APK release).
2. **Automatic Clipboard Safety Net:** Right before launching the Share sheet, always copy the exact caption to the clipboard and show a subtle 1-line hint (*"Caption copied — tap Paste if WhatsApp leaves it blank"*).
3. **Desktop / Fallback:** On desktop browsers where native WhatsApp image share isn't available, provide **Download Photo** + **Copy Searchable Caption** buttons.

---

## 4. Repeat Submissions & Corner-Case Handling

Field data capture is messy. Every submission flows through explicit server + UI guards so bad or duplicate data never silently enters the ledger:

| Corner Case | Policy & System Behavior |
|---|---|
| **Repeat submission on the same `(meter_id, reading_date)` while `pending_approval`** | UI warns: *"A pending reading (`14,671 kWh`) already exists for this meter today."* Operator can either **Cancel** or explicitly choose **"Replace Pending Reading"** — which inserts the new row, marks the old pending row `status = 'superseded'` (`superseded_by = new_id`), preserves the old photo & audit event, and shows only the latest submission in the Checker queue. |
| **Repeat submission on the same `(meter_id, reading_date)` when already `approved`** | **Hard Blocked** (both UI and DB partial unique index `uq_billing_meter_readings_approved_meter_date`). Operator sees *"Already approved for this date — contact Master Admin to re-open if a correction is needed."* |
| **Resubmission after Checker clicks `Request Revision`** | Any authorized operator at that hub (not only the original submitter, in case the original operator is on leave) can tap the `Revision Needed` meter → capture fresh photo/reading → supersede the `revision_requested` row cleanly back to `pending_approval` with full lineage in `billing_meter_reading_events`. |
| **Double-tap or flaky mobile 4G retry** | Client generates a `client_submission_id` (UUID) per capture attempt. If the same request hits Supabase twice, the `UNIQUE` constraint returns the existing row cleanly — **0 duplicate rows, 0 lost photos**. |
| **Future-dated, backdated, or midnight IST readings** | `reading_date` defaults to **IST (`Asia/Kolkata`)** (never UTC). Future dates (`reading_date > today IST`) are **blocked** in UI & DB. Backdating beyond **7 days** is allowed with mandatory remarks and auto-tags `backdated_entry` in `anomaly_flags` for Checker review. |
| **Meter reset / replacement** | Toggling *"Meter Reset / Replaced"* unlocks `Current < Previous`, requires remarks, and stores optional closing/opening meter numbers in `extra_data` (`{ "reset_closing_reading": ..., "new_meter_opening": ... }`) so Checker can verify accurately. |
| **Unlisted meter or new partner on site** | Footer action **"Flag Unlisted Meter"** lets operators capture photo + optional reading + hub + remarks (`entry_type = 'unlisted_meter_flag'`) without being blocked on site; Admin sees it for quick triage and can also quick-add the meter/partner directly from mobile. |
| **Faulty / blank / inaccessible meter** | Operator can select **"Unable to Read / Faulty"** (`entry_type = 'unable_to_read'`), attach a photo of the blank/locked meter + mandatory remark, and clear it from `Remaining` without entering a fake `0` reading. |
| **Shared meter or partner swap mid-cycle** | Pre-filled `default_tentative_partner_id` can be overridden by the operator per reading; overrides are flagged visually for the Checker to confirm. |
| **10x decimal-point typos** | Live `Units: +X kWh` preview highlights extreme spikes (`> 2x` recent average or `> 10x`) in red so operators immediately catch missed decimal points (e.g., `146710` vs `14671.0`). |
| **Photo uploaded, DB insert fails (or low-signal basement hubs)** | Photo uploads first to `billing-meter-photos`; if DB insert fails, UI keeps form + photo state in memory for 1-tap retry. Gallery upload is allowed as fallback and tagged `capture_source: 'gallery'` in `extra_data` for audit visibility. |

---

## 5. Verification Checklist (When Executed)
- [ ] Real Android device test: capture 3 meters in a row from a 25-meter test hub — verify total time per meter is ~15–20 seconds.
- [ ] Send shared photo + caption to a test WhatsApp group, then open **WhatsApp Desktop / Web on laptop** and verify search hits for: `#PartnerTag`, `#HubCode`, `#MeterCode`, `#MonthYear`, exact reading number, and operator name.
- [ ] Confirm `Remaining` checklist counter decrements automatically; test replacing a `pending_approval` reading (old row becomes `superseded`) and confirm attempting to resubmit over an `approved` same-day reading is blocked.
- [ ] Confirm double-tap / offline retry with same `client_submission_id` does not create duplicate rows or lose the captured photo.
