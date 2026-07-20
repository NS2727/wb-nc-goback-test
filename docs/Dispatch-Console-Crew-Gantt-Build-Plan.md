# Dispatch Console — Crew Visibility & Gantt Overlap: Requirements & Build Plan

**Status:** Requirements gathering + build plan. No build yet.
**Date:** 2026-06-13

---

## 1. The gap (observed)

When a Service Appointment is assigned to a **crew**, it shows only on the crew's Gantt row.
The crew's **individual members** (e.g., Ken Bell) show no occupancy for that time, so the
dispatcher sees them as wide open when they're actually out on the crew's job. Utilization and
availability for individual resources are therefore wrong.

---

## 2. How Salesforce actually models this (official spec)

Sources at the end. Key facts that shape the requirement:

- **A crew is a Service Resource of type "Crew."** You don't assign an SA to each tech — you assign
  it to the **crew resource** (one `AssignedResource` row → the Crew-type resource). The crew
  resource *represents* the group.
- **Membership is date-effective** via Service Crew Member records (each points to a member Service
  Resource; one can be flagged the leader). A member can join/leave over time.
- **Crew availability = the members' combined availability.** The Apex work rule *"Service Crew
  Resources Availability"* only schedules a crew to an SA when the crew meets the parent record's
  **minimum crew size**, and **member resource absences are honored**. So the platform *does* treat
  members as occupied for scheduling purposes — a member on a crew job isn't independently bookable.
- **Gantt caveat (important for expectations):** Salesforce's own docs state **service crews aren't
  yet included in scheduling optimization or the Gantt in the FSL managed package.** Classic Dispatch
  Console has a *"View Service Crews on the Gantt"* setting that controls crew display, but crew
  Gantt support is acknowledged as limited. So there is no rich, fully-baked "crew member shows the
  crew's appointment" visual we're just failing to copy — we're implementing a sensible, faithful
  representation of the underlying truth (member is occupied by the crew's SA).

**Net:** the *correct* behavior is that a crew-assigned SA makes every active crew **member** occupied
for that window. The visual representation is partly up to us, since the platform's Gantt crew
support is thin.

---

## 3. Our POC data model (already in place)

- **Crew resource:** `ServiceResource` of type `C` (Crew), carrying `ServiceCrewId`.
- **Members:** `ServiceCrewMember` (`TechnicianId` → member ServiceResource, `ServiceCrewId`,
  `IsLeader`).
- **Assignment:** `AssignedResource` links the SA to the **crew resource** (`ServiceResourceId` =
  crew resource) with `ServiceCrewId` set.

So the data needed to project crew SAs onto member rows already exists; the Dispatch Console just
isn't reading it that way.

---

## 4. Requirements

**R1 — Member occupancy from crew assignments.** For each individual resource row, in addition to
its own directly-assigned SAs, render the SAs of any **crew it is an active member of** for the
visible window. The member is shown as occupied for that block so availability/utilization is
correct (Ken Bell no longer looks free while on a crew job).

**R2 — Distinguish crew blocks from direct assignments.** A crew-derived block on a member row
should read differently from a direct assignment — e.g., a ghosted/striped bar labeled
*"On [Crew Name] · SA-####"* — so the dispatcher can tell it's a crew commitment, not an individually
dispatched job. Clicking it focuses the underlying crew SA.

**R3 — Don't double-count.** The crew SA still lives canonically on the crew row (one assignment).
Member rows show a *projection* of it (read-only), not a second assignment. Utilization math should
count the member as busy without creating a duplicate AssignedResource.

**R4 — Honor membership effective dates / leader.** Only project onto rows for resources who are
members during that SA's window. (Leader flag optional for display; the transcript noted "lead" may
not drive this.)

**R5 (secondary) — Gantt overlap stacking.** When multiple SAs on the **same row** overlap in time,
stack them vertically and grow that row's height to fit, rather than overlapping/clipping them
(matches the prod Gantt screenshot). Row height = base × max concurrent overlap for that row.

---

## 5. Proposed build (DispatchConsole component)

**Phase 1 — Member occupancy projection (R1–R4).**
- For each resource row, compute its blocks as: direct SAs (`AssignedResource.ServiceResourceId` =
  this resource) **plus** crew SAs — found by: this resource's `ServiceCrewMember` rows → the crew(s)
  → `AssignedResource` rows on the crew resource → those SAs, filtered to membership-effective window.
- Render crew-derived blocks with a distinct style (ghosted/striped, "On [Crew] · SA-####"), click →
  open the crew SA. Mark them read-only (no drag).
- Feed crew blocks into the per-resource utilization % so the header stat is honest.

**Phase 2 — Overlap stacking (R5).**
- Within a row, lay out overlapping blocks in sub-lanes (interval-graph greedy assignment); set the
  row height to `laneCount × laneHeight`. Applies to both direct and crew-projected blocks.

**Effort:** Phase 1 ≈ 1–1.5 days (data plumbing + render + utilization); Phase 2 ≈ 0.5–1 day (layout
math + row-height CSS). Both are contained to the DispatchConsole component.

---

## 6. Open questions for Bobby / the spec

- Should a crew block on a member row be **clickable through to the crew SA** (R2), or purely a
  read-only "busy" shade?
- Do we ever assign an SA to **both** a crew and an extra individual resource (helper)? If so, the
  member projection must de-dupe against a direct assignment for the same SA.
- Is **minimum crew size** in scope for the POC (work-rule analog), or is crew assignment manual?

---

Sources: [View Service Crews on the Gantt](https://help.salesforce.com/s/articleView?id=service.pfs_service_crews_dispatcher_console.htm&language=en_US&type=5), [Considerations for Scheduling Service Crews](https://help.salesforce.com/s/articleView?id=sf.pfs_service_crews_considerations.htm&language=en_US&type=5), [Work Rule Type: Service Crew Resources Availability](https://help.salesforce.com/s/articleView?id=service.pfs_optimization_theory_work_rules_service_crew_resources_availability.htm&language=en_US&type=5), [Work in the Field Service Classic Dispatch Console Gantt](https://help.salesforce.com/s/articleView?id=service.pfs_gantt.htm&language=en_US&type=5), [Create Service Resources for Field Service](https://help.salesforce.com/s/articleView?id=service.fs_create_resources.htm&language=en_US&type=5).
