# PC v2 Feedback Session — Changelist & Implementation Plan
**Document v2** — incorporates Jason's review notes (Apr 29). Collisions with v1 are flagged inline.

**Session date:** April 28, 2026
**Engagement:** WES / Bob's Heating & Cooling — New Construction
**Scope reviewed:** Builder bid request → Opportunity → Floor plan selection → Quote → Close-Won → auto-created PMT Project → **Create Work Orders** screen flow → child Lot Account creation → auto-created first Service Appointment → scheduling via *Get Candidates* / *Book Appointment*.

**Attendees**
- **WES / Bob's:** Adam Barhan, Patrick "Pat" Beulke, Kayleigh Campos, Jennifer Kelly
- **Cirrius:** Jason Pomeroy, Hannah Piersall, Bobby Basden (referenced), Matt (POC builder, referenced)

**Verdict:** Adam and Pat both gave the green light to share with the broader New Construction team after the P0 changes land.

---

## 1. Changelist (revised)

### CL-01 — First auto-created Service Appointment must be **Layout**, not Rough-In  `P0` ✅ confirmed
**Source:** Adam Barhan.
**Action:** In `SpawnWorkOrdersModal.jsx`, swap the auto-spawned SA from Rough-in to **Layout**.
- Subject: `'Layout — ' + lotLabel + ' — ' + fpLabel`
- WorkType: Layout (add to seed/work-types if not yet present)
- WO `WorkTypeId` and `Subject` (`'Install — …'`) — TBD whether the WO itself stays "Install" (parent container) or is also retitled. **Recommendation:** keep the WO subject generic ("Install — …"); only the SA flips to Layout. Confirm with Adam.
- Update the modal's footer copy and "Out of scope v1" note (currently says "Only Rough-in SA spawned per WO") to reflect Layout-first.
- Subsequent SAs (Rough-In, Line-Set, Trim, Gas Pipe, Hook-Up) continue to be created manually via existing per-WO action — no change.

**Touches:** `engagements/wesbobs/components/SpawnWorkOrdersModal.jsx`, `engagements/wesbobs/seed.json` (WorkType row for Layout if missing).

---

### CL-02 — Address handling — **revised understanding**  `P0` (with collision fixes)
**Source:** Adam Barhan, Kayleigh Campos. **Jason's review note:** v1 misread the current state.

**v1 said:** "Street Address is required on the Create Work Orders screen flow." **This was wrong.**

**Actual current state (verified in `SpawnWorkOrdersModal.jsx`):**
```js
const rowIsValid = (r) => !!r.OFPId && (!!r.LotNumber.trim() || !!r.Street.trim());
```
The flow already accepts **Lot # OR Street Address (or both)** plus an OFP. The schema also already permits Lot Account `BillingStreet` and Work Order `Street` to be null. So the "make it optional" ask is **already satisfied** — but the *propagation* and *editability* asks are not.

**What still needs to change:**

**(a) Bidirectional address propagation between Lot Account ↔ Work Order ↔ Service Appointment.** Per Jason's note, model this as two record-triggered automations (mirror image of each other):

- **Auto-1: Lot Account address change → cascade down.** When an Account with `Type='Lot'` has its `BillingStreet` / `BillingCity` / `BillingState` / `BillingPostalCode` updated:
  - Update **all related Work Orders** (`WorkOrder.AccountId = Account.Id`) — fields `Street`, `City`, `State`, `PostalCode`.
  - Update **all related Service Appointments** under those Work Orders — same fields.
- **Auto-2: Work Order address change → cascade up + sideways.** When a Work Order's address fields are updated:
  - Update the **parent Lot Account's** `Billing*` fields.
  - Update **all sibling Service Appointments** under that Work Order.

**Loop guard:** each automation should check "did the address actually change?" before firing, and skip the write if the target value already matches the source. This prevents Auto-1 → Auto-2 → Auto-1 ping-pong.

**(b) Editability after creation.** No code change needed — record pages already allow edit. Just confirm the address field is on the Service Appointment layout (`layouts/ServiceAppointment.json`) so a presenter can demonstrate it.

**(c) Display when address is blank.** When `Street` is empty, the lot account name already includes "— Lot N" via the existing modal logic (`builder.Name + ' — ' + lotLabel`). Verify list views and SA subject lines fall back to lot label gracefully. No new work expected; flag if it doesn't.

**Open question for Bobby (carry forward):** how does dispatch route a Layout SA with no street address? Lat/long? Lot map handoff? Field Service Mobile considerations.

**Touches:**
- `engagements/wesbobs/automations/` — add `lot-account-address-cascade.jsx` (Auto-1) and `work-order-address-cascade.jsx` (Auto-2). Reuse the pattern from `closed-won-project.jsx`.
- Verify `layouts/ServiceAppointment.json` exposes Street/City/State/PostalCode editably.

---

### CL-03 — Continuous Work Order add to a single Project  `P0` ✅ confirmed already supported; phase change deferred
**Source:** Adam Barhan. **Jason's review note:** already works; no code change needed for the P0 ask.

**Action:**
- **No code change** for the continuous-add ask. In the next demo, explicitly walk through invoking *Create Work Orders* a second and third time on the same Project to show no record limit.
- **Demo prep:** add a second/third batch of seeded plats to the existing demo project so the related list visibly shows growth across runs.

**Phase tracking — deferred (added to backlog with concrete design):**
> **Backlog idea — "freehand Phase with smart suggestions" screen flow.** On the Work Order layout, add a `Phase__c` open-text field. When the user opens a Work Order to edit Phase (or when running a future "Set Phase" action), launch a screen flow that:
> 1. **GETs** all Work Orders under the same `Project__c`.
> 2. Constructs a **dynamic Choice Set** from the distinct, non-null `Phase__c` values currently in use on that Project.
> 3. Renders a combined picker: existing phases as radio/dropdown options + "Add new phase…" text input.
> 4. On new-phase entry, normalize to **Proper Case** before save (e.g. user types `phase 1.4` → saved as `Phase 1.4`).
>
> This avoids a managed picklist (each builder uses different naming), keeps data clean (Proper Case dedup), and scales to the hundreds-of-homes subdivisions Adam mentioned.

**Touches:** none for P0. Backlog item added to §3.

---

### CL-04 — Cover Sheet emulation as a Lightning Web Component  `P1 → moved to last slice` (Jason's call)
**Source:** Adam Barhan. **Jason's review note:** explicitly in scope as an LWC; defer to last slice; reference PDFs uploaded.

**Reference materials reviewed:**
- `uploads/cover-sheet-blank.pdf` (`04_New Construction Cover Sheet (2021).pdf`) — fields populated at job creation, before crews start.
- `uploads/cover-sheet-complete.pdf` (`10_New Construction Cover Sheet complete (2021) .pdf`) — same job after all phases booked, with installer names and dates filled in.

**Field inventory extracted from the PDFs:**

*Header block (job identity):*
| PDF field | Likely Salesforce source |
|---|---|
| Code Year (2021) | `WorkOrder.Code_Year__c` (inherited from Opportunity) |
| Company line ("Bob's Heating And Air Conditioning") | `ServiceAppointment.Company__c` |
| Job# (e.g. `MNC2-09`) | `WorkOrder.WorkOrderNumber` or builder PO/job id — confirm |
| Builder | `Account` (parent of Lot Account) — `Builder.Name` |
| Plan# (e.g. `1740/D`) | `Floor_Plan__c.Plan_Number__c` |
| Low Volt Permit | TBD field; new `WorkOrder.Low_Volt_Permit__c` text? |
| DBA / County | new `Account.County__c` or formula off zip |
| Job Location ("Magnolia Crest Ph 2/MNC2-09") | `PMT_Project__c.Name` + Phase + Job# |
| Address / City / Zip | Lot Account `Billing*` (post-CL-02) |
| Air Supplies / Air Returns | `Opportunity_Floor_Plan__c.Supply_Count__c` / `Return_Count__c` (verify) |
| Sq.Ft. | `Floor_Plan__c.Square_Footage__c` |

*Phase grid (the heart of the cover sheet):*
A two-column matrix of phase × completion-date × installer. Phases observed: Layout · Installation · Gas Piping · PVC · Low Volt · Hook-Up · Trim · HWT · AC Fire Off. Each row maps cleanly to one Service Appointment under the Work Order:
- `ServiceAppointment.WorkType.Name` → phase label
- `ServiceAppointment.ActualEndTime` (or `Completion_Date__c`) → "COMPLETED"
- `ServiceAppointment.Owner` or assigned `ServiceResource` → "INSTALLER"
- "see notes" / "N/A" annotations → completion-summary fallback

*Equipment block:*
Repeating "HVAC Equipment: …" lines = `WorkOrderLineItem` rows joined to `Product2`. Columns: category · brand · model · location · warranty-expires · circuit. Already mostly modeled; warranty date may be new.

*Static reference block (auto-generated from plan):*
Free-text block containing plan-spec items ("Damper all boots upper and Down", "Dryer box(DBX1000)", "20"x25"x4" filter grill", etc.) — pulled from `Floor_Plan_Product__c` rows tagged as "spec notes" or from a new `Floor_Plan__c.Cover_Sheet_Notes__c` long-text. **Recommendation:** new long-text field on Floor Plan to keep the matrix-style layout the field crews recognize.

*Activity / annotations block:*
The `*** CZEISZLE *** 5/29/2025 12:01:22 PM` lines = chatter / `FeedItem` posts on the Work Order, rendered chronologically.

*Footer:*
Builder contacts ("Ronn Seaward 425-359-5362 | rwseaward@kbhome.com") — pull from related `Contact` records on the builder Account where `Contact.Type='Site Contact'`.

**Implementation approach:**
- Build as a Lightning Web Component, mounted via the runtime's component registration (similar to existing `BidMatrixView` / `OfpEquipmentSheet`).
- Component name suggestion: `coverSheet` (LWC convention) → `CoverSheetView.jsx` in the POC.
- Mount on the **Work Order** record page as the primary tab, and on the **Service Appointment** record page as a "Cover Sheet" sub-tab so techs see it from either entry point.
- Print-styled CSS so it can be exported to PDF cleanly (the field crews will still want hard copies during transition).

**Sequencing (Jason's call):** ship this as the **last slice** of this workstream — it depends on CL-01 (Layout SA exists), CL-02 (address propagation reliable), CL-05 (notes structure finalized), and the Field Service Mobile discovery. Pulling it forward risks rework when those land.

**Touches:** `engagements/wesbobs/components/CoverSheetView.jsx` (new), `engagements/wesbobs/manifest.json` (register), `layouts/WorkOrder.json` and `layouts/ServiceAppointment.json` (add Cover Sheet tab), possibly `schema.json` additions for `Floor_Plan__c.Cover_Sheet_Notes__c`, `WorkOrder.Low_Volt_Permit__c`, `Account.County__c`.

---

### CL-05 — Notes structure on the Service Appointment  `P1` (revised per Jason)
**Source:** Kayleigh Campos / Jennifer Kelly. **Jason's note:** rename section + split the field; rollup suggestions requested.

**Action:**
1. Rename the **section** on `layouts/ServiceAppointment.json` from "Completion Notes" to **"Notes"**.
2. Add a new field: **`Technician_Notes__c`** (long text, ~3000 chars). Free-form, tech-facing, written *during* the visit. Visible to dispatcher and back-office.
3. Rename existing `Description` (or current Completion Notes field) to **"Completion Summary"** — what the tech wrote up *after* the visit closed. Keep API name stable if possible to avoid migrations; just relabel.
4. Both fields render under the new "Notes" section, in that order: Technician Notes (top) → Completion Summary (bottom).

**Rollup suggestions (per Jason's ask):**

> **STATUS 2026-04-29 — Options B and C ROLLED BACK.** Initial implementation shipped Option B (activity-feed rollup trigger posting FeedItems to the parent WO) + Option C (`WorkOrderNotesPanel` component). Both removed: pattern doesn't match OOTB Salesforce (real SFDC never duplicates child-record content into parent FeedItems), and Architect direction is now leaning toward a long-text concatenation field on Work Order. Pending architect spec for the replacement. Files removed: `automations/notes-rollup.jsx`, `components/WorkOrderNotesPanel.jsx`, the Notes tab in `layouts/WorkOrder.json`, and the corresponding manifest entries. The Notes section rename on the SA layout and the `Technician_Notes__c` field add (steps 1–4 above) remain in place — they are independent of the rollup approach. See `NotesRollupReview.html` for the full inventory and rollback record.

Pick one or stack — ~~recommend **Option B + Option C combined**~~ *(superseded — see status note above)*:

- **Option A — Long text formula on Work Order** that concatenates child SA notes. **Not recommended:** Salesforce long-text formulas cap at ~3,900 chars and have ugly delimiter handling; will overflow on multi-phase jobs.
- **Option B — Activity-feed rollup (recommended primary).** Configure a record-triggered flow on `ServiceAppointment` that, on update of `Technician_Notes__c` or `Completion_Summary__c`, posts a `FeedItem` to the parent Work Order with: SA work type, installer name, date, the note delta. Cheap, chronological, scrollable, doesn't bloat the WO record. The cover sheet (CL-04) consumes the same FeedItem stream for its annotations block.
- **Option C — "Latest Notes" panel on Work Order layout (recommended secondary).** A bespoke component (`WorkOrderNotesPanel.jsx`) on the Work Order record page that lists each child SA's two note fields in phase order: Layout → Installation → Gas Piping → … This gives the back-office a one-glance view without scrolling chatter. Read-only; click-through to the SA to edit.
- **Option D — Project-level rollup.** *Not recommended at v1.* A subdivision with 100 lots × 8 phases per lot = 800 SAs; rolling all notes to the Project flattens the signal. Defer until Adam asks.

**Touches:** `schema.json` ServiceAppointment (`Technician_Notes__c` add, label change on existing field), `layouts/ServiceAppointment.json` (section rename, two-field order), `engagements/wesbobs/automations/sa-note-feed.jsx` (Option B), `engagements/wesbobs/components/WorkOrderNotesPanel.jsx` (Option C), `layouts/WorkOrder.json` (mount Notes panel).

---

### CL-06 — Bidirectional address propagation  `P0` — folded into CL-02
Jason confirmed: two mirror-image automations (Lot Account ↔ Work Order, both cascade to Service Appointments). See CL-02 (b) above for the full design. Tracked as one work item with CL-02.

---

### CL-07 — Child Lot Account naming convention  *deferred*
**Jason's note:** defer unless there's an explicit, supported build path. Moved to §2.

---

### CL-08 — *Disregarded* per Jason. Removed.

---

## 2. Deferred (with new entries)

| Item | Source | Why deferred |
|---|---|---|
| **Phase tracking on Work Order** (free-text + screen-flow Choice Set with Proper Case normalization — see CL-03 backlog block) | Adam | P0 ask is already met by continuous add. Phase ergonomics are an enhancement; design captured for future implementation. |
| **Child Lot Account naming convention** (was CL-07) | Hannah | Defer until there's an explicit, supported build path. |
| **Phase as a child object** (`PMT_Project_Phase__c`) | Adam | Validate need with Shauna / NC team. Free-text Phase field meets ergonomic ask first. |
| **Field Service Mobile (technician device view)** | Jason | Scheduled in upcoming FSM discovery. Will inform final Cover Sheet field set. |
| **Reporting / dashboards** (BVA col M) | Jason | Not in current scope. Revisit after NC-team feedback round. |
| **Builder portal / external quote acceptance** | Kayleigh | Manual update accepted for v1. Revisit post-NC-team. |
| **Project-level note rollup** (CL-05 Option D) | — | Signal dilution risk in large subdivisions. Wait for explicit ask. |

---

## 3. Implementation plan (revised sequencing)

### Slice 1 — pre-NC-team-demo polish  *(target: before broader rollout call)*
Owner: Hannah + Matt.

1. **CL-01** Swap auto-created SA to Layout. *Est. 0.5d.*
   - Edit `SpawnWorkOrdersModal.jsx` (subject, WorkTypeId, footer copy, "Out of scope v1" note).
   - Add Layout WorkType to seed if missing.
2. **CL-02** Bidirectional address-propagation automations. *Est. 1d.*
   - Auto-1 (Lot Account → WO/SA) + Auto-2 (WO → Lot Account/SA), both with loop guards.
   - Verify SA layout exposes editable address fields.
3. **CL-03 demo prep** Seed second/third batch of plats; rehearse continuous-add narrative. *Est. 0.25d.*

**Slice 1 acceptance (Hannah):** dry-run end-to-end. Layout is the first SA. Editing the Lot Account address propagates down; editing a WO address propagates up + sideways; no automation loops. Two batches of WOs land on the same Project.

### Slice 2 — alongside NC-team feedback round
Owner: Hannah, in parallel with NC-team show-and-tells.

4. **CL-05** Notes section rename + `Technician_Notes__c` add + Completion Summary relabel. *Est. 0.5d.*
5. **CL-05 (Option B)** SA-note → WO FeedItem rollup automation. *Est. 0.5d.*
6. **CL-05 (Option C)** `WorkOrderNotesPanel` component. *Est. 0.75d.*

### Slice 3 — last (Cover Sheet LWC)  ← Jason's explicit sequencing
Owner: Hannah + Matt, after Slice 1+2 settle and FSM discovery yields.

7. **CL-04** `CoverSheetView` LWC, mounted on Work Order + Service Appointment layouts. *Est. 3–4d.*
   - 30-min field-walkthrough with Adam first to confirm field inventory above.
   - Schema additions: `Floor_Plan__c.Cover_Sheet_Notes__c`, `WorkOrder.Low_Volt_Permit__c`, `Account.County__c` (or formula).
   - Print-styled CSS for PDF export (transitional aid for crews still wanting hardcopies).

### Backlog (post-rollout)
- Phase free-text + screen-flow Choice Set with Proper Case normalization (CL-03 idea).
- Child Account naming convention (was CL-07).
- Phase as child object — validate first.
- Field Service Mobile mockups.
- Reporting / dashboard wireframes.
- Project-level note rollup (CL-05 Option D).

---

## 4. Process improvement (Jason's wrap-up)

Future demos: presenter explicitly **restates each requirement live** as it surfaces (who, what, where in the system) so the transcript yields cleaner machine-readable feedback. To be added to the demo script template before next session.

---

## 5. Decisions log (updated)

- **Decision (Apr 28):** Show current PC to broader NC team now, even before FSM mockups. — Adam, Hannah, Jason.
- **Decision (Apr 28):** Layout replaces Rough-In as the auto-first SA.
- **Decision (Apr 29, Jason):** Address support already exists in the modal; *propagation* is what's missing → bidirectional automations (CL-02 + CL-06 merged).
- **Decision (Apr 29, Jason):** Defer phase field implementation; capture freehand-Phase + screen-flow Choice Set design as backlog.
- **Decision (Apr 29, Jason):** Cover Sheet is an in-scope LWC, sequenced last in this workstream.
- **Decision (Apr 29, Jason):** Notes section split into Technician Notes (during) + Completion Summary (after); roll up via FeedItem stream + bespoke Work Order panel.
- **Decision (Apr 29, Jason):** Defer child-account naming convention.
- **Decision (Apr 29, Jason):** Disregard CL-08 (quote-acceptance helptext).

---

## 6. Open questions to bring back

1. How does dispatch route a Layout SA with no street address? (lat/long? lot map handoff? FSM workflow?) — for **Bobby** + FSM discovery.
2. On CL-01: does the parent Work Order subject also flip to "Layout" or stay generic "Install"? — for **Adam**.
3. Cover Sheet field mapping — confirm the inventory in §CL-04 against a current physical cover sheet during the working session. — for **Adam**.
4. Does the NC team want Technician Notes vs. Completion Summary as two separate fields, or just rename + keep one? — for **NC team round**.
5. Low Volt Permit, Job#, County — are these existing data points elsewhere or new fields? — for **Adam / Bobby**.
