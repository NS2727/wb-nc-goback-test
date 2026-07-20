# PC v2 Feedback Session — Changelist & Implementation Plan

**Date:** April 28, 2026
**Engagement:** WES / Bob's Heating & Cooling — New Construction
**Session:** Proof of Concept v2 walkthrough

**Attendees**
- **Client (WES / Bob's):** Adam Barhan, Patrick "Pat" Beulke, Kayleigh Campos, Jennifer Kelly
- **Cirrius Solutions:** Jason Pomeroy, Hannah Piersall, Bobby Basden (referenced), Matt (referenced — POC builder)

**Demo scope covered**
Builder bid request → Opportunity creation → Floor plan selection → Quote generation → Quote acceptance → Close-Won → auto-created PMT Project → Create Work Orders screen flow → child Account creation → auto-created first Service Appointment → scheduling via *Get Candidates* and *Book Appointment*.

**Overall verdict:** Strong proof of concept. Pat and Adam both said it is ready to share with the broader New Construction team after a small set of changes. Adam: "way more than most people could ask for for a proof of concept this early."

---

## 1. Changelist

Each item is tagged with priority and the system area it touches. Priorities:
- **P0** — must change before showing the broader New Construction team
- **P1** — should change in the next iteration; nice for the wider demo, required before UAT
- **P2** — backlog / future iteration

### CL-01 — First auto-created Service Appointment must be **Layout**, not Rough-In  `P0`
**Source:** Adam Barhan
**Quote:** "We should probably swap that rough-in for layout… they generally get a layout appointment — that's the first step where the supervisors go out there. They kind of make their notes on the plans before the roughing crew goes out."
**Current state:** Work Order creation auto-creates a single Rough-In service appointment.
**Target state:** Work Order creation auto-creates a single **Layout** service appointment as the first step. Rough-In, Line-Set, and subsequent appointments are created manually (or by later automation) via the existing *New Appointment* flow on the Work Order.
**Touches:** `engagements/wesbobs/automations/*` (work-order creation flow), the Create Work Orders screen-flow confirmation copy ("auto-create one Rough-In service appointment" → "Layout"), seed data Work Type picklist defaults.

### CL-02 — Work Orders & Service Appointments must save without a street address  `P0`
**Source:** Adam Barhan, Kayleigh Campos
**Quote:** Adam — "the post office oftentimes doesn't address these homes until halfway through or three-quarters of the way through… we just need to be able to save it without a proper street address."  Kayleigh — "And the ability to revise later because sometimes the post office does change those addresses after."
**Current state:** Street Address is required on the Create Work Orders screen flow.
**Target state:**
- Make Street Address **optional** on Work Order, child Account, and Service Appointment.
- Lot # remains required (the canonical identifier early in the job).
- Address is freely editable later, and editing it on the Work Order should propagate to the related child Account and all related Service Appointments via record-triggered automation.
- Display logic: when address is missing, show "Lot #N — address pending" in record names and list views. Use lat/long if captured.
**Open question (flagged to Bobby):** how does Field Service dispatch a Layout appointment without an address? Likely lat/long + lot map handoff. Capture in discovery before UAT.
**Touches:** `schema.json` (Work_Order, Account, ServiceAppointment field definitions), Create Work Orders screen flow validation, address-propagation record-triggered flow (new automation).

### CL-03 — Allow continuous addition of Work Orders to an existing Project; track by phase  `P0` for "continuous add", `P1` for phase tracking
**Source:** Adam Barhan
**Quote:** "Sun Hill Estates might have multiple phases within… we have some subdivisions that are hundreds of homes that have been built through the last decade… being able to continuously modify and add to this and then track them by — I don't know if there's another layer in here where we could track them by phase."
**Current state:** Create Work Orders can be re-run, but there is no phase concept. Project is essentially flat.
**Target state:**
- Confirm and demo that Create Work Orders can be invoked **N times** against the same Project as builder releases new plats — no record limit.
- Add a **Phase** field on Work Order (text or picklist; e.g. "Phase 1.1", "Phase 1.4", or builder-supplied phase name).
- Optionally introduce a `Project_Phase__c` child object under PMT Project for long-running subdivisions; defer until validated with Shauna / NC team.
**Touches:** Create Work Orders screen flow (Phase column), `schema.json` Work_Order, Project related-list grouping.

### CL-04 — Embed "Cover Sheet" data on the Service Appointment / Work Order detail view  `P0`
**Source:** Adam Barhan
**Quote:** "They have a large love affair for the cover sheet… if there's any way you could click on that work order number and have it look like the cover sheet, you'd gain some points there… that's going to be a big change-management thing for them to get rid of the cover sheet mindset."
**Current state:** Detail tab shows generic SA fields.
**Target state:** On the Service Appointment detail layout (especially Layout & Rough-In), surface the fields the field crews currently read off the paper cover sheet. To define with Adam / Bobby; expected fields likely include:
- Lot #, Subdivision / Phase, Service Address (if known), Lat/Long
- Floor Plan #, Plan Variant, Square Footage
- Builder name & site contact, Builder PO / Job #
- Equipment / SKU summary from bid matrix
- Crew, scheduled date/time, work type, duration
- Notes / special instructions
**Demo deliverable for next session:** show one Layout SA and one Rough-In SA side-by-side with cover-sheet-equivalent layouts so the NC team sees the parity.
**Touches:** `engagements/wesbobs/layouts/ServiceAppointment.json`, `WorkOrder.json`, possibly a bespoke `CoverSheetPanel` component registered in `manifest.json`.

### CL-05 — Technician notes belong on the Service Appointment  `P1`
**Source:** Kayleigh Campos / Jennifer Kelly
**Quote:** Kayleigh — "Is there a spot on the work order for technicians to enter their notes or would that live on the account page?"
**Current state:** A generic Completion Notes field exists on SA.
**Target state:**
- Confirm "Completion Notes" lives on the Service Appointment (per-visit notes), not the Account or Work Order.
- Rename / re-label to resonate with technicians (suggestion: "Technician Notes" + a separate "Completion Summary" if needed). Confirm copy with NC team.
- Ensure notes roll up visibly on the Work Order related list and Project timeline so back-office can scan them.
**Touches:** `schema.json` ServiceAppointment fields, `layouts/ServiceAppointment.json`, optional rollup to Work Order activity feed.

### CL-06 — Address-update propagation automation  `P1`
**Source:** Hannah (called out live during demo) + Adam/Kayleigh feedback combined
**Target state:** Record-triggered flow: when Work Order `Service_Address__c` is set or changed, propagate to:
- The child Account's billing/service address
- All related open Service Appointments' addresses
Audit-log the change so we can show this to Kayleigh as a data-quality story.
**Touches:** new flow in `engagements/wesbobs/automations/`.

### CL-07 — Naming conventions for child Accounts  `P2`
**Source:** Hannah's own callout during demo
**Quote:** "This would likely look different — it would include the address in the parent or sorry in the child account name."
**Target state:** Final naming standard for child accounts (e.g. `KB Homes — Sun Hill Estates Lot 1` or `KB Homes — 123 Main St`). Confirm with NC team. Update auto-naming in the work-order creation automation.
**Touches:** automation that creates child Account from Create Work Orders flow.

### CL-08 — Quote acceptance step: keep manual, add hint copy  `P2`
**Source:** Kayleigh Campos
**Quote/context:** Asked whether builder can accept via email link or only verbal.
**Resolution:** Confirmed manual update for now. No code change required. Add a short note on the Quote record (or the demo script) stating: "Status update is manual regardless of whether acceptance arrives by email, phone, or portal."
**Touches:** layout helptext, demo narration.

---

## 2. Items deliberately deferred

| Item | Source | Why deferred |
|---|---|---|
| Phase as a child object vs. flat field | Adam | Validate need with Shauna and NC team before modeling — flat field meets P0 ask. |
| Field Service Mobile (technician device view) | Jason | Scheduled for upcoming Field Service discovery sessions. Will inform CL-04 cover-sheet content. |
| Reporting / dashboards (BVA column M) | Jason | Not yet in scope; revisit after NC team feedback round. |
| Builder portal / external acceptance link | Kayleigh | Manual step accepted for now. Revisit post-NC-team. |

---

## 3. Implementation plan

### Sprint A — pre-NC-team-demo polish (target: before broader rollout call)
Owner: Hannah + Matt. All P0 items.

1. **CL-01** Swap auto-created appointment to Layout. *Est. 0.5d.*
   - Update Create Work Orders screen-flow confirmation copy.
   - Update record-triggered automation that creates the SA on Work Order insert.
   - Update seed data to reflect Layout-first sequencing on existing demo records.
2. **CL-02** Optional Street Address. *Est. 1d.*
   - Schema change on Work Order, Account (child), ServiceAppointment.
   - Update Create Work Orders screen flow validation + UI label ("Street Address — optional, add when available").
   - Add CL-06 propagation flow at the same time (cheap to bundle).
3. **CL-03 (continuous add only)** Verify Create Work Orders can be invoked repeatedly on the same Project. *Est. 0.25d.*
   - If already supported, demonstrate it explicitly in the next walkthrough.
4. **CL-04** Cover-sheet-equivalent SA detail layout. *Est. 1.5d.*
   - 30-min working session with Adam to enumerate exact fields.
   - Update `layouts/ServiceAppointment.json`; if layout JSON can't express the density needed, register a `CoverSheetPanel` bespoke component.
   - Build at least Layout + Rough-In examples in seed data for the demo.

**Sprint A acceptance check (Hannah):** dry-run the demo script end-to-end. Confirm Layout is the first SA, address is blank-able, second batch of work orders adds to the same Project, and the SA detail view reads like a cover sheet.

### Sprint B — alongside NC team feedback round
Owner: Hannah, scheduled in parallel with the NC-team show-and-tell sessions.

5. **CL-03 (phase tracking)** Add Phase field on Work Order; surface on Project related list grouping. *Est. 0.5d.*
6. **CL-05** Technician notes labeling + WO-level rollup. *Est. 0.5d.*
7. **CL-06** Address-propagation flow (if not bundled into Sprint A). *Est. 0.5d.*
8. **CL-07** Child account naming convention. *Est. 0.25d after NC team confirms format.*

### Sprint C — discovery-driven
Triggered by Field Service Mobile discovery (already on docket) and reporting conversations (BVA column M).

9. Field Service Mobile mockups — informs final cover-sheet field set (CL-04 v2).
10. Reporting / dashboard wireframes — separate workstream.

---

## 4. Process improvements (per Jason's wrap-up)

For future feedback sessions, presenters should explicitly **restate each requirement** as it surfaces — who will use it, what they need, where in the system it lives — so the transcript yields cleaner machine-readable feedback. Hannah agreed.

Action: incorporate a "requirement restatement" beat into the demo script template before the next session.

---

## 5. Decisions log

- **Decision:** Show the current PC to the broader New Construction team now, even before Field Service Mobile is mocked. Risk accepted: subject-matter experts may flag fundamental issues we'd want to know early; benefit: maintains momentum, avoids stale-discovery feeling. (Adam recommended; Hannah concurred; Jason approved.)
- **Decision:** Rough-In is no longer the auto-first appointment. Layout is.
- **Decision:** Manual quote-status update is acceptable for v1.

---

## 6. Open questions to bring back

1. How does dispatch route a Layout appointment with no street address? (lat/long? lot map attachment?)
2. Final naming convention for child Accounts — lot-based, address-based, or hybrid?
3. Should Phase be a free-text field, a picklist managed per-builder, or a child object?
4. Which exact fields from the paper cover sheet must appear on the Service Appointment? (Working session needed with Adam.)
5. Does the NC team want the technician-notes field split into "during job" vs. "completion summary"?
