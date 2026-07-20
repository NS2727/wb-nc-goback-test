# Future Passes — Filed for Later

**Date:** 2026-05-05
**Author:** Cirrius (Tier 1 build wrap)

These items came up during the Tier 1 build but were deliberately scoped out. Each is filed here so the next pass picks them up cleanly.

## 1. Closed-Won-Project automation upgrade — find-or-create Program

**Today's behavior.** `automations/closed-won-project.jsx` only fires when the Account already has a `Program__c` populated. Builder - Custom Opportunities (and edge cases on Production where Program is missing) close-won and produce nothing.

**Future-state behavior.** When `Opportunity.Type IN ('Builder - Production', 'Builder - Custom')` flips to Closed Won:
1. Look up `Account.Program__c`. If populated, use it.
2. If not populated, look up an existing `PMT_Program__c` for this Account by some criterion (Brand + Year? Builder + Region?). Use it if found.
3. If still nothing, create a new `PMT_Program__c` keyed off the Account.
4. Spawn `PMT_Project__c` under that Program (existing logic).

**Coupling with Tier 1.** The new `OppClosedWon_SpawnWorkOrder` automation explicitly skips Builder - Production and Builder - Custom Opportunities so it doesn't double-fire with the upgraded closed-won-project. The two automations route by `Opportunity.Type` cleanly today.

**Open questions for the upgrade pass.**
- What's the find-or-create criterion for Program (Builder + Year? Builder + Service Territory? Some other key)?
- Does Builder - Custom always get its own Program, or can it share with Builder - Production for the same Account?
- Should the upgrade also backfill `Account.Program__c` on the Account record once a new Program is created?

## 2. Picklist consistency check — POC vs. workbook

**Goal.** Walk every `Picklist` and `MultiselectPicklist` field in `engagements/wesbobs/schema.json` and compare each one's `picklistValues` with the workbook's `Picklist Values` column.

**Output.** A new feedback doc `docs/feedback/<date>-picklist-consistency.md` with three buckets:
1. **POC has values, workbook is empty** — POC values came from the process diagram, canonical Salesforce defaults, or this build pass. Flag for backfill into workbook (Matt to handle in Google Sheet).
2. **POC and workbook both have values, but they differ** — flag for reconciliation. Schema preserves existing values per the binding rule (Defaults preserve data and functionality).
3. **Workbook has values, POC has only `Other`** — POC needs to absorb the workbook values.

**Tooling.** Add `scripts/check_picklist_consistency.py` that runs the comparison and emits the markdown.

## 3. WorkOrder.Status picklist additions implied by the diagram

The Combined Retail process diagram references three Status values that aren't in the current `WorkOrder.Status` picklist (or in the workbook):

- `Ready` — *"Update to 'Ready' once complete"*
- `Technical Review` — *"Updates status to 'Technical Review' once complete"*
- `On Hold` — *"Work Order Status 'On Hold' based on Equip ETA"*

**Action.** Backfill these into the workbook's `Work Order` tab → `Status` row → Picklist Values column. The picklist consistency check (#2) will pick them up automatically and add them to the schema. Picklist consistency check should also flag these.

## 4. SharinPix-modeled fields

Trim QC photo capture, Job Packet auto-population, install photos, etc. Defer until SharinPix Forms is confirmed in the customer's stack and we model it intentionally rather than hand-baking custom objects (e.g., a `Trim_QC_Photo__c` object would be unnecessary if SharinPix will handle it).

**When to revisit.** After the customer confirms SharinPix purchase / configuration scope.

## 5. APEX appointment-extension action

Tech-driven "I need 20 more hours" request that extends a `ServiceAppointment.SchedEndTime`. Per Bobby's call, this requires Apex (a quick action with an Apex handler that posts a duration update event). Build phase, not POC.

## 6. MuleSoft / Acumatica integration scaffolding

POC fields like `Acumatica_Id__c`, `WES_Acumatica_Id__c`, `Bobs_Acumatica_Id__c`, `Acumatica_Sync_Status__c` (TBD), and the Platform Event types are scaffolded but not wired to MuleSoft. Defer to the build phase. Confirm with the customer:

- Outbound: Salesforce → MuleSoft → Acumatica via Platform Events (vs. outbound message vs. REST callout from a record-triggered flow).
- Inbound: Acumatica → MuleSoft → Salesforce REST callback that updates a record.
- Error handling: what happens when MuleSoft fails? Retry? Notification? Manual reconciliation?

## 7. NC progress billing / retention from Acumatica

For `PMT_Project__c`: Acumatica-side accounting tracks progress billing (monthly on the 25th, sometimes 20th) and commercial retention (5-10%). Mirror in Salesforce via inbound MuleSoft updates writing to `Acumatica_Billing_Status__c` and `Retention_Outstanding__c`. Not in Tier 1.

## 8. Dispatcher Console

Per Bobby's call, **not building a POC for this**. Use the existing FSL demo org for the dispatcher walkthrough. No work item.

## 9. Permission-set audit

`FieldPermissions` is still empty across the engagement. Tier 1 added `ObjectPermissions` for new objects but not field-level perms for the new fields. Consider an FLS-authoring pass before any production cutover.

## 10. Brand-driven default behaviors not yet wired

`User.Brand__c` is an authored field but not used by any automation. Future:
- Customer Intake screen flow could default Brand to `User.Brand__c` if set, falling back to manual pick.
- WorkOrder owner reassignment based on Brand on a re-route.
- Reporting / dashboards filtered by Brand.

## 11. Subcontractor (WES sub'ing for Bob's) screen flow

Per the architectural direction, when WES subs for Bob's the records are entirely standalone (Brand = WES, possibly with `Parent_Opportunity__c` lookup back to the Bob's Opp). A future screen flow could automate the "WES, please pick up this Bob's job" handoff: clone the relevant Opp/Quote/WorkOrder under Brand = WES with the parent pointer set. Not in Tier 1; the metadata supports it (`Parent_Opportunity__c` is now in schema).

## 12. HubSpot lead scaffolding

HubSpot will own lead intake. Today the POC keeps a manual "New Lead" path so the 3-touch follow-up demo still flows; once the customer answers integration questions (which fields HubSpot sends, sync direction, identity strategy, dedupe rules), build the inbound-from-HubSpot scaffolding and retire the manual path.

## 13. Asset auto-creation on WorkOrder completion

When `WorkOrder.Status` flips to `Completed` for an install-type Work Order, auto-create an `Asset` record (and an `AssetWarranty` row sized to BNC + manufacturer terms) tied to the Account/Contact. Today Assets are seed-only.

## 14. Customer notification scheduled flow

Time-based notifications: "your appointment is tomorrow", "tech is on the way", "your install is complete — please review your warranty". Likely a scheduled flow + Email Alert (or HubSpot/SMS handoff if the integration owns customer comms).

## 15. Truck stock / parts pickup scheduled flows

Morning fan-out flows: warehouse pick lists, truck restock alerts, parts pickup queues for techs whose route includes a parts run. Drives off ServiceAppointment + WorkOrderLineItem inventory needs.

## 16. PPR (Project Permit Review) fan-out flow

Referenced in the Combined Retail process diagram. Probably a scheduled flow that fans out permit-status checks across in-flight WOs whose `Permit_Status__c` is pending. Surface stuck permits to a queue.

## 17. Picklist cleanup — duplicate / malformed fields surfaced by T4.2 report

`scripts/check_picklist_consistency.py` flagged real schema cruft from earlier reconciliation passes:

- `Account.BNCWarranty` has values `['Year', 'Year', 'None', 'Other (See Notes)']` — clearly the result of `1-Year; 2-Year` being split on `-` somewhere. The "good" version is `Account.BNC_Warranty__c` with `['1-Year', '2-Year', 'Lifetime', 'None']`.
- Likely 4–5 other duplicate fields where a `__c`-suffixed variant was added during the reconciliation pass without removing the original. Run `python3 scripts/check_picklist_consistency.py` and skim the "Differ" bucket for entries where two schema fields refer to the same workbook concept.

Decide which is canonical per field, drop the malformed twin, and re-run the consistency check until the bucket is clean.

---

# Session state — 2026-05-05 (T4 series wrap)

**What's done since last session:**

- T4.1: WO.Status picklist now `New → Ready → In Progress → On Hold → Completed → Technical Review → Cannot Complete → Closed → Canceled`. Workbook + path-bar + status pill colors updated.
- T4.2: Picklist consistency check script + report shipped. Latest run: 16 matched / 38 POC-only / 18 differ / 0 workbook-only.
- T4.3: `closed-won-project.jsx` upgraded with `resolveOrCreateProgram()`. Find-or-create key is per-Account-per-Year. Backfills `Account.Program__c` after create. Type filter tightened to NC-Production/Custom only.
- T4.4: All 11 MasterDetail fields now have `deleteConstraint: "Cascade"` (5 were missing).
- T3.7 (earlier in session): `ActivitiesPanel` now branches WhoId vs WhatId by parent sobj; `RecordActivities` filter widened to match either key.
- T3.8 (earlier in session): Opportunity.Amount is now a Rollup of `OpportunityLineItem.TotalPrice`. **Side-effect:** 5 seeded opps with hardcoded Amounts (Enumclaw $13,945, Sumner Ridge $32,400, Bothell Crossing $11,800, Sammamish Ridge $48,906, Michaelson Retrofit $14,200) will now compute to $0 because no OLIs are seeded. Add Products to populate, or seed OLIs for demo realism.

**Open decisions for next session:**

- Seed minimal OLIs for demo opps to keep Amounts populated, or accept $0 default and use Add Products in the demo flow.
- NC Custom vs NC Production: today the Program is shared per (Account, Year). If they should split, add `Type` to the `resolveOrCreateProgram` find key.
- T4.2 differ-bucket triage with the customer — 18 picklists where schema and workbook disagree. Some are POC overrides (intentional), some are workbook-canonical (need schema absorb), some are stale on both sides.
- Picklist field cleanup (item 17 above).

**Recurring infra issue worth knowing:** the bash mount and the file-tool view of files desync. Edit/Write/Read all see a "phantom" complete file; bash and the runtime browser see whatever made it to disk, which is often truncated mid-token. Fix: when bash reports a truncated file, append the missing tail via `cat >> file << 'EOF' ... EOF`. The python rewrite of schema.json in T4.4 forced a clean reflushed write — schema is currently disk-canonical.
