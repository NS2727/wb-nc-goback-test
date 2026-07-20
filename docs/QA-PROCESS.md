# WES/Bob's POC QA Process

Standing process for every drop, merge, and pre-publish of the POC (NC and Retail lineages). Born from the 7/13 drop QA: two independent runs caught different bugs because one went through the org bridge and one through the UI. This process makes both paths mandatory and repeatable.

## Roles

- **Author** builds the drop. **QA is always someone else** (the second-pair-of-eyes rule: Nick and Matt swap). The author never signs off their own drop.
- One person owns the seedVersion bump per release (retail repo convention).

## The gates, in order (every drop)

**G1. seedVersion check.** If `schema.json` or `seed.json` changed, bump `seedVersion` in `manifest.json` or returning visitors run stale cached data under new code (the Round 3B P1). Layouts/components/automations need no bump (cache-busted per load). Retail repo guard: `scripts/check-seedversion.sh`.

**G2. Lint / integrity.** Retail repo: `node scripts/lint-poc.mjs` (seed vs schema, layouts vs schema, manifest wiring); no NEW errors vs the triaged baseline. NC lineage: no linter yet; treat a clean boot with zero console errors as the floor.

**G3. Automated suites on a CLEAN boot.** Fresh profile or cleared `poccloud:*` keys, DEFAULT persona (suites fail spuriously under a field-tech persona). Load with `?qa=1`, run both tiers via the QA panel, or headless:
`node scripts/run-qa.js <port>` (in this repo; requires Playwright).
Green bar as of 2026-07-15: **Tier-1 31/31, Tier-2 6/7** (the spawn-modal step is a tracked known-fail; anything else red blocks the drop).

**G4. Targeted manual QA of the changed items.** Generate an interactive Pass/Fail/Blocked script per drop (model: `Keystone/uat/Keystone_NC_FS_POC_QA_2026-07-13.html`): one step per changed item, exact clicks, expected result, known defects pre-flagged as EXPECT FAIL. Rules learned the hard way:
- Drive the UI path, not the org bridge; bridge staging masks UI bugs (missing layout fields, required-field gates, dead prefills).
- Check the field is ON THE LAYOUT, not just in schema.
- Exercise the revert/undo path of any automation, not just the happy path.
- Multi-record cases (several SAs on one WO) for anything selection-based.

**G5. Evidence archived.** Export the QA results (Copy summary / txt) plus screenshots of each pass and fail into `~/Engagements/Keystone/briefs/<drop>/`. Defects get a root cause and an owner in the drop's review doc, and land in the known-defect register below.

**G6. Merge discipline.** Fixes land as atomic commits (one concern per commit) on a git-tracked copy. Cross-lineage changes travel as **handoff docs** (intent + exact before/after + verification, model: `MERGE-HANDOFF-2026-07-15.md` / Matt's SA-fix handoff), never file copies between snapshots. Receiving side re-implements natively and re-runs G3.

**G7. Pre-publish (Netlify).** On the exact tree being pushed: re-run G3, re-check G1, and smoke the four core surfaces by hand: bid editor (edit + save a system), WO cover sheet (text + phases + Printable View), Dispatch Console (Weekly), FSL mobile shell (schedule tap, Actions drawer, pricing hidden). Confirm the deployed seedVersion afterward (`/engagements/wesbobs/manifest.json` on the live site): wbkeystone.netlify.app sat on v86 while v89 was in QA and nobody noticed.

## Known-defect register (current)

| Defect | State | Owner |
|---|---|---|
| Tier-2 spawn-modal step fails on clean boot (seed data verified correct; driver or modal-open issue) | OPEN | Bobby / next driver debug |
| Fire_Off stale stamp | FIXED 7/15 (this repo, commit 2983798), pending merge to Matt's branches | Matt merge |
| Sqft-only edit not refreshing cover text | FIXED 7/15 (556ef02), pending merge | Matt merge |
| Multi_Day__c missing from SA layout | FIXED 7/15 (525b734), pending merge | Matt merge |
| Completed By blank on unassigned SAs | FIXED 7/15 (cddd1e3, semantics flagged for review), pending merge | Matt merge |
| SA-selection wrong appointment | FIXED 7/14 (Matt), ported to this lineage 7/15 | done |

## Cadence

- Every drop/merge: G1 through G6.
- Every Netlify publish: G7.
- Weekly (or before any client session): G3 on both lineages plus a 10-minute G7 smoke, even with no drops, to catch environment rot.
