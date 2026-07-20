# NC Custom Bidding — Current POC State (handoff to Adam-review chat)

**Date:** 2026-05-05
**Purpose:** Brief the next chat (which will compare Adam's POC against ours) on what the WES/Bob's POC currently models for the New Construction Custom bidding process. This is the "before" picture against which Adam's proposed changes can be diffed.

## Type vocabulary

Opportunity.Type values today:

- `New Construction - Production` — Production Builder, Bid Matrix flow
- `New Construction - Custom` — Custom Builder, 6-screen Custom Bid flow
- `Retail`, `Commercial`, `Solar`, `Solutions` — non-NC, route to WO

Each Type has a corresponding Record Type with its own `salesProcess` (Stage filter). See `engagements/wesbobs/schema.json` → `Opportunity.recordTypes`.

## NC Custom flow today

**Entry points:**

- "New NC Opportunity" button on `Account.json` layout, gated to Builder accounts (Type IN Builder).
- Customer Intake screen flow filters its Type dropdown to non-NC only — NC opps come through the Account button, not Customer Intake.

**Bidding model:**

- `Quote_Process__c` — parent record representing one Custom Bid attempt on an Opportunity.
- `Quote_Process_Line__c` — child line items (MasterDetail, Cascade), one per BOM entry.
- `components/quote-flows.jsx` houses the dispatcher (`CreateQuoteModal`) that branches by Type:
  - NC Custom → 6-screen Custom Bid flow (Quote_Process + Lines)
  - NC Production → Bid Matrix flow (drives off `Floor_Plan__c` + `Floor_Plan_Product__c`)
  - Everything else → `SimpleQuoteFromOliFlow` (stamps Quote from OpportunityLineItems)

**Custom-bid relevant fields on Opportunity (T2.1):**

- `Install_Complexity__c` (Picklist: Low / Medium / High) — drives bid hours assumption
- `Bid_Hours__c` (Number) — manual override for the labor estimate

**Closed-Won fanout (T4.3):**

- `automations/closed-won-project.jsx` — fires for `New Construction - Production` and `New Construction - Custom`. Find-or-creates a `PMT_Program__c` per (Account, Year), spawns `PMT_Project__c` under it, backfills `Account.Program__c`.
- Project lives in the PMT (Project Management Tool) Salesforce Labs unmanaged-package model. PMT_Program → PMT_Project → (future: tasks/milestones).

**Open question already filed:** does NC Custom share a Program with NC Production for the same Account, or always get its own? Today they share per (Account, Year). Splitting is a one-line change (add `Type` to find key).

## Floor Plans (Production-only today)

`Floor_Plan__c` + `Floor_Plan_Product__c` model the Production Bid Matrix:

- One Floor Plan per builder model home design.
- BOM lines (Equipment, Strip Heat, Thermostat, Fan, Accessory, Labor, Permit, Supplies, Note) on `Floor_Plan_Product__c`.
- `SpawnWorkOrdersModal` spawns one Layout WO + WOLIs per Lot when an NC-Production project goes operational.

This is the reference point for what NC Custom currently does NOT have — it bids per-opp via Quote_Process rather than per-floor-plan. Adam's POC may propose changing that.

## Files most relevant if Adam's POC touches NC Custom

- `engagements/wesbobs/schema.json` — Opportunity, Quote_Process__c, Quote_Process_Line__c, Floor_Plan__c, Floor_Plan_Product__c, PMT_Program__c, PMT_Project__c
- `engagements/wesbobs/components/quote-flows.jsx` — dispatcher + Custom Bid flow
- `engagements/wesbobs/automations/closed-won-project.jsx` — closed-won routing for NC types
- `engagements/wesbobs/layouts/Opportunity.json` — header actions, sections, "New NC Opportunity" button
- `engagements/wesbobs/layouts/Account.json` — Builder-gated "New NC Opportunity" entry point
- `docs/feedback/2026-05-04-process-feature-catalog.md` — the canonical Combined Retail process catalog (for context on where NC Custom fits in the bigger picture)

## What to ask the next chat to do

When reviewing Adam's POC:

1. Diff Adam's NC Custom screens/data model against the Quote_Process__c + Quote_Process_Line__c shape we have today.
2. Identify which of Adam's changes are: (a) additive — net-new fields/flows we should adopt; (b) substitutive — replacing our model; (c) cosmetic.
3. Flag anything that affects the closed-won automation or the per-Account-per-Year Program heuristic — those interact tightly with NC Custom flow.
4. If Adam introduces new picklist values or fields, add them to the workbook (or schema directly) so the picklist consistency script (`scripts/check_picklist_consistency.py`) keeps passing.
