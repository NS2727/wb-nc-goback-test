# Merge Handoff: NC QA fixes (2026-07-15)

**From:** Nick (patched copy of Bobby's 7/13 drop, git-tracked, one commit per change)
**To:** Matt, for merge into `WB_POC - NC` (and `WB_POC - Retail` where applicable) today
**Baseline:** commit `Baseline: qa-new-construction-2026-07-13.zip` = Bobby's drop, seed v89
**Reseed impact:** NONE. No schema.json or seed.json changes anywhere in this set, so no seedVersion bump. Layouts and code are cache-busted per page load.

Apply per the two-snapshot discipline: re-implement each change natively in each folder, no file copying. Every change below lists intent, file, and the exact edit. The git history in this copy has one commit per change if you prefer to diff.

## Change 1: SA-selection port (SKIP on your branches)

Commit `0fe8c65`. This is YOUR 7/14 fix (Changes A + B from your handoff doc) applied verbatim to the 7/13 lineage so this copy is current. `WB_POC - NC` and `WB_POC - Retail` already have it. Only apply to any branch cut before 7/14.

## Change 2: Fire_Off phase stamp never cleared

Commit `2983798`. File: `engagements/wesbobs/automations/wo-rollups.jsx`.
The `PHASES` reset list in `_buildPhaseStampPatch` omitted `Fire_Off`, so stamping worked (keys written on the fly) but clearing never did: reverting or deleting a completed Furnace Fire Off SA left a stale `Fire_Off_Completed_On/By__c` on the WO. HWT cleared correctly (it is in the list).

Edit (one line):
```
- const PHASES = ['Layout','Installation','Gas_Piping','PVC','Low_Volt','Hook_Up','Trim','HWT','Start_Up'];
+ const PHASES = ['Layout','Installation','Gas_Piping','PVC','Low_Volt','Hook_Up','Trim','HWT','Fire_Off','Start_Up'];
```
Verify: complete a Furnace Fire Off SA (WO stamps), revert it to Scheduled: both Fire Off fields clear.

## Change 3: sqft-only bid edits never refreshed the cover sheet text

Commit `556ef02`. File: `engagements/wesbobs/automations/ofp-cover-text.jsx`.
Root cause of the "sqft only shows with multi-zone" symptom from your 7/15 QA run: the cover-text trigger watches only subtotal-moving OFP fields. `System_Square_Footage__c` (and Name / air-handler location) render in the text but move no subtotal, so editing only them never recomputed. Zones fixed it as a side effect (zone edits move Supply/Return counts, then labor, then subtotals).

Edit: register one new trigger next to the existing cover-text triggers:
```jsx
registerTrigger({
  name: 'OFP_CoverText_SystemDisplayFields',
  object: 'Opp_FP_System__c',
  when: 'afterUpdate',
  fields: ['System_Square_Footage__c', 'Name', 'Air_Handler_Location__c', 'Air_Handler_Location_Custom__c'],
  description: 'Recomputes the Cover Sheet text blocks when a system’s display fields (square footage, name, air-handler location) change without moving a bid subtotal.',
  triggers: 'Opp_FP_System__c display fields change.',
  handler: ({ org, ev }) => _ct_writeOfp(org, (ev.record || {}).Opportunity_Floor_Plan__c),
});
```
No loop risk: `_ct_writeOfp` has a changed-guard and the text fields are not in any trigger's watch list.
Retail note: if retail renamed/relocated these automations, apply the same intent against its current cover-text file.
Verify: set System Sq Ft alone in the bid editor, save: the WO cover sheet System Options text shows the sqft immediately, no zone edit needed.

## Change 4: Multi_Day__c was never placed on the SA layout

Commit `525b734`. File: `engagements/wesbobs/layouts/ServiceAppointment.json`.
The field exists in schema and the SA_MultiDay automation stamps it, but the layout never showed it (your step 5 BLOCKED). Added to the "Scheduled Times" section, read-only (automation-driven), replacing the trailing blank cell:
```json
{
  "apiName": "Multi_Day__c",
  "readOnly": true
}
```
Verify: open any SA record: Scheduled Times shows the Multi Day checkbox; a 20-hour SA shows it checked.

## Change 5: Completed By blank on never-assigned SAs

Commit `cddd1e3`. File: `engagements/wesbobs/automations/wo-rollups.jsx`, `_resolveCompletedById`.
Your step 4 finding. "New Appointment" creates the SA with Owner = the WO owner (a CSR with no backing ServiceResource) and no `AssignedResource__c`. The resolver tried the assigned resource, then the OWNER's backing resource, then gave up: date stamped, name blank. Added a last-resort fallback to the COMPLETING user's backing resource:
```jsx
// after the existing OwnerId fallback, before `return null`:
if (sa.LastModifiedById && sa.LastModifiedById !== sa.OwnerId) {
  try {
    const sr = (org.list('ServiceResource', r => r.RelatedRecordId === sa.LastModifiedById) || [])[0];
    if (sr && sr.Id) return sr.Id;
  } catch(_) { /* fall through */ }
}
```
Assigned resource still wins when present. Flag if you disagree with the semantics (blank-when-unassigned was arguably intentional); it is an isolated, revertable commit.

## Change 6: Tier-2 UI suite: fill the now-required appointment dates

Commit (latest). File: `engagements/wesbobs/qa/nc-ui.js`.
Two of the three Tier-2 failures in both our runs were suite drift, not product: PC-6 made Earliest Start + Due Date required in the New Appointment modal, and the walkthrough's minimal fill stopped producing an SA. The suite now fills both inputs before submitting. After this, a clean boot runs Tier-1 31/31 and Tier-2 6/7.

## Still open (not in this set)

- **Tier-2 "Create Work Orders opens the spawn modal (Jurisdiction prefilled)" still fails on a clean boot.** Seed data is correct (City of Enumclaw jurisdiction exists, the KB opp carries it, the project links the opp) and the header action exists on the project layout, so it is the walkthrough driver's modal detection or an actual modal-open regression. Needs Bobby or a deeper driver debug.
- The RFI on additional Completed On/By phase fields (Nick logging).

## Verification run on this copy (2026-07-15, clean boot)

Fire_Off stamps AND clears on revert. Sqft-only edit recomputes the text. Multi Day renders on the SA layout. Completed By resolves via the completing user on an unassigned SA. Schedule tap on a 2nd same-WO card scopes the drawer to the tapped SA with a true (n/N) counter. Suites: Tier-1 31/31, Tier-2 6/7 (spawn-modal item above).
