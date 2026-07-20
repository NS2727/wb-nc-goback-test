# WES / Bob's — NC Test Coverage Map

Living coverage for the New Construction build. The QA **runner** is engine code
(`runtime/qa-panel.jsx`, promoted to runtime so every engagement inherits it); the
**suites** below are NC-specific and live here in the engagement.

**Run:** Demo Controls → "Run QA Tests" (or load with `?qa=1` and, in console:
`await (await fetch('/engagements/wesbobs/qa/nc-regression.js')).text().then(eval); await window.__qaNC();`
— and `nc-ui.js` → `window.__qaNCUI()`).

_Last run: **Tier 1 31/31 · Tier 2 10/10** — all green, fully self-cleaning (seedVersion 85, 2026-06-29)._

## Tier 1 — `nc-regression.js` (headless / data) → `window.__qaNC()`

| Module | Coverage | Process node |
|---|---|---|
| M1 | Schema presence — WO Geolocation/Job_Number/QC dates/billing checkboxes, WOLI Is_Asset+Serial, Product2 Is_Asset, WO Crew/Technician notes | — |
| M2 | Closed Won → PMT_Project__c created + Total_Homes_Contracted = Opp Lot Count | A10 (ClosedWon_SpawnProject) |
| M3 | Opp insert stamps Required_Deposit_Pct__c | A1 (Opp_Stamp_Deposit_Pct) |
| M4 | Advancing Opp stage creates a follow-up Task | A10 (NC_Opp_Stage_Tasks) |
| M5 | Permit Wait_Time_Days__c computed from Applied→Issued | B2 (Permit_StampWaitTime) |
| M6 | Rough-In SA Completed → "Perform Rough-In QC" Task **+ negative** (non-NC dept → none) | D (NC_Phase_Task_SA_Completed) |
| M7 | QC **Pass** → stamps WO QC date + Task, **no auto-SA**; QC **Fail** → re-inspection Task, no date | D5 (NC_QC_PassFail_FormAnswer) |
| M8 | WO close → Asset carrying WOLI serial **+ negative** (no Installed WOLI → no Asset) | E1 (WO_Assets_On_Close) |
| M9 | SA Job_Notes → WO Crew_Notes; SA Technician_Notes → WO Technician_Notes | B3/D (WO_Rollups) |
| M10 | WO In Progress → Total_Homes_Started; Completed → Total_Homes_Completed | B/E (WO_Project_Homes_Rollup) |
| M11 | Rough-In Billing checkbox → Acumatica/billing activity | E3 (WO_BillingCheckbox) |
| M12 | Installed WOLI → ProductConsumed | D2 (WOLI_Status_Consumed) |

All set up → assert → self-clean (tracked deletes + a Task sweep for automation-spawned tasks).

## Tier 2 — `nc-ui.js` (UI walkthrough) → `window.__qaNCUI()`

| # | Coverage | Process node |
|---|---|---|
| UI-1 | Opp "Floor Plans" tab renders the bid matrix | A2 |
| UI-2 | WO "New Appointment" → SA inherits PMT Project + copies Notes-for-tech → Job_Notes | C2 (6/29 fix) |
| UI-3 | "New Permit" is a visible header action (not overflow) + opens the flow | B2 (6/29 fix) |
| UI-4 | Project "Create Work Orders" → spawns WO with per-unit qty-1 asset WOLIs (plan 2230 → 8 units) | B1 (ductless converter fix) |

Drives the real DOM via the `?qa=1` bridge; self-cleans records + run-opened tabs.

## Candidates to deepen
- Tier-2: full mobile cover-sheet walkthrough (geolocation row, check-in/out, SharinPix forms), bid LWC equipment-slot rendering per equipment type, Apply-to-All bulk edit.
- Tier-1: subdivision cascade Opp→Project→WO; address autopop; permit passed-date tasks.
