# Field & Object Index — Reconciliation Discrepancies

**Source:** `miscellaneous/Bob's_WES Customer Copy Security & Object Index Workbook.xlsx`  
**Date:** 2026-05-04  
**Author:** Cirrius (POC author pass)  

This document captures every place the workbook and the engagement schema disagreed during the Step 3 (new objects) and Step 4 (reconciliation) passes. Defaults preserve existing data and functionality — when the workbook says one thing and the schema says another, the schema's existing type wins, and the discrepancy lands here for a feedback round.

---

## Summary

| Category | Count |
|---|---|
| Type conflicts (schema preserved) | 3 |
| Lookup targets not in schema | 23 |
| Picklist fields with no values supplied | 10 |
| Workbook rows with no Data Type | 25 |
| Placeholder / unfilled workbook tabs | 15 |
| Fields newly added from workbook | 2 |
| Other | 0 |

---

## 1. Type conflicts — schema preserved, workbook flagged

These are fields where the workbook specifies a different type than the existing schema. Per the user direction, the schema type was preserved to avoid losing data or breaking existing functionality. Each row shows what the workbook proposed and what was kept, plus impact and proposed resolution.

### `Account.ParentId`

- **Schema (kept):** `type=Lookup; referenceTo=Account`
- **Workbook proposed:** `data_type=Hierarchy; parsed_type=Lookup`
- **Impact:** Lookup target differs. Switching reference would orphan existing related records.
- **Proposed resolution:** Confirm intended referenceTo. Migrating the reference requires a data migration plan.

### `WorkOrder.Discount`

- **Schema (kept):** `type=Percent; precision=5; scale=2`
- **Workbook proposed:** `data_type=Percent(3, 2); parsed_type=Percent; parsed_precision=3; parsed_scale=2`
- **Impact:** Type mismatch. Existing data shape preserved; new field semantics require a deliberate migration.
- **Proposed resolution:** Review workbook entry and existing schema; decide whether to migrate the schema or correct the workbook.

### `WorkOrderLineItem.Discount`

- **Schema (kept):** `type=Percent; precision=5; scale=2`
- **Workbook proposed:** `data_type=Percent(3, 2); parsed_type=Percent; parsed_precision=3; parsed_scale=2`
- **Impact:** Type mismatch. Existing data shape preserved; new field semantics require a deliberate migration.
- **Proposed resolution:** Review workbook entry and existing schema; decide whether to migrate the schema or correct the workbook.

---

## 2. Lookups to objects not in schema

Workbook fields whose Lookup target isn't an object the engagement currently has. These rows were skipped during reconciliation. To turn any of them on, add the target object first (or remove the row from the workbook).

| Target | Object.field references | Impact |
|---|---|---|
| Asset | `Case.AssetId`, `WorkOrderLineItem.AssetId` | These fields would not resolve until Asset is added to the schema. |
| Asset Warranty | `Case.AssetWarrantyId`, `WorkOrderLineItem.AssetWarrantyId` | These fields would not resolve until Asset Warranty is added to the schema. |
| Business Hours | `Case.BusinessHoursId`, `WorkOrderLineItem.BusinessHoursId` | These fields would not resolve until Business Hours is added to the schema. |
| Campaign | `Account.CampaignName`, `Opportunity.CampaignId` | These fields would not resolve until Campaign is added to the schema. |
| Contract | `Opportunity.ContractId` | These fields would not resolve until Contract is added to the schema. |
| Entitlement | `Case.EntitlementId`, `WorkOrderLineItem.EntitlementId` | These fields would not resolve until Entitlement is added to the schema. |
| Individual | `Lead.IndividualId` | These fields would not resolve until Individual is added to the schema. |
| Location | `WorkOrderLineItem.LocationId` | These fields would not resolve until Location is added to the schema. |
| Maintenance Plan | `WorkOrderLineItem.MaintenancePlanId` | These fields would not resolve until Maintenance Plan is added to the schema. |
| Maintenance Work Rule | `WorkOrderLineItem.MaintenanceWorkRuleId` | These fields would not resolve until Maintenance Work Rule is added to the schema. |
| Price Book | `Opportunity.Pricebook2Id`, `WorkOrderLineItem.Pricebook2Id` | These fields would not resolve until Price Book is added to the schema. |
| Return Order | `WorkOrderLineItem.ReturnOrderId` | These fields would not resolve until Return Order is added to the schema. |
| Return Order Line Item | `WorkOrderLineItem.ReturnOrderLineItemId` | These fields would not resolve until Return Order Line Item is added to the schema. |
| Service Contract | `Case.ServiceContractId`, `WorkOrderLineItem.ServiceContractId` | These fields would not resolve until Service Contract is added to the schema. |
| Service Report Layout | `WorkOrderLineItem.ServiceReportTemplateId` | These fields would not resolve until Service Report Layout is added to the schema. |
| Social Post,Chat Transcript,Email Message,Messaging Session | `Case.SourceId` | These fields would not resolve until Social Post,Chat Transcript,Email Message,Messaging Session is added to the schema. |

**Proposed resolution:** for each target, decide whether to add it to the engagement (these are mostly Salesforce-standard or FSL-managed objects: Asset, AssetWarranty, Entitlement, Business Hours, Service Contract, Pricebook2/PricebookEntry, Campaign, Contract, Location, Maintenance Plan, Maintenance Work Rule, Return Order, Individual). If yes, add the object then re-run reconciliation. If no, remove the workbook row.

---

## 3. Picklist fields with no values supplied

These workbook rows are typed `Picklist` but the Picklist Values column is empty. Schema received a placeholder value `Other` so lints don't fail and the field renders, but the demo will need real values.

| Object.field | Action taken |
|---|---|
| `Case.Origin` | added placeholder Other |
| `Case.Reason` | added placeholder Other |
| `Case.Language` | added placeholder Other |
| `Case.Priority` | added placeholder Other |
| `Case.Status` | added placeholder Other |
| `Case.Type` | added placeholder Other |
| `Lead.GenderIdentity` | added placeholder Other |
| `Lead.Status` | added placeholder Other |
| `Lead.Pronouns` | added placeholder Other |
| `Lead.Rating` | added placeholder Other |

**Proposed resolution:** customer to provide picklist values. Until then the demo shows just `Other`.

---

## 4. Workbook rows with no recognizable Data Type

Rows with a Field Label but no parseable Data Type cell. Either the cell is blank or the value is a free-form note that doesn't match a Salesforce field type.

| Object | Field | Workbook value | Impact |
|---|---|---|---|
| `Jurisdiction__c` | `Zipcode` | label=Zipcode; comments=Can we have this autopopulate off geocoordinates? Like s | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `City` | label=City | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `Notes_Block__c` | label=Notes Block | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `State` | label=State | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `what data points need to capture for unique areas?` | label=what data points need to capture for unique areas? | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `what fields do we need visilbe to the crew?` | label=what fields do we need visilbe to the crew? | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `meet with tribal knowledge members; need to notate and create perameters` | label=meet with tribal knowledge members; need to notate and create perameters | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `this can be division based, or location based.` | label= | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `generating tasks based on work order` | label= | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `Trends in the requirements you can identify` | label= | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `csr or OSR looks up the juridiction` | label=csr or OSR looks up the juridiction | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `least common denomator - for smallest jurisdiction` | label=least common denomator - for smallest jurisdiction | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `jurisdictions cross contaminate- overlap not ideal.` | label=jurisdictions cross contaminate- overlap not ideal. | POC runs on baseline; client can fill in workbook to expand |
| `Jurisdiction__c` | `manual` | label=manual | POC runs on baseline; client can fill in workbook to expand |
| `Opportunity` | `Reference` | None | field not added to schema |
| `Opportunity` | `Bid Price` | None | field not added to schema |
| `Opportunity` | `Rough In %` | None | field not added to schema |
| `Opportunity` | `Bid Hours` | None | field not added to schema |
| `Opportunity` | `Air Supplies` | None | field not added to schema |
| `Opportunity` | `Salesman` | None | field not added to schema |
| `Opportunity` | `Air Returns` | None | field not added to schema |
| `Opportunity` | `Plan #` | None | field not added to schema |
| `Opportunity` | `Plat` | None | field not added to schema |
| `Opportunity` | `LV#` | None | field not added to schema |
| `WorkOrderLineItem` | `LineItemCount` | Roll-Up Summary (COUNT Work Order Line Item) | field not added |

**Proposed resolution:** customer to fill in Data Type column.

---

## 5. Placeholder / unfilled workbook tabs

Workbook tabs that exist but have no field rows yet. No schema action was taken for these.

- **Floor_Plan__c** — Workbook 'Floor Plan' tab contains discussion notes rather than field definitions
- **Products** — Workbook tab is placeholder (no rows with data)
- **Pricebook Entries** — Workbook tab is placeholder (no rows with data)
- **Quotes** — Workbook tab is placeholder (no rows with data)
- **Quote Line Items** — Workbook tab is placeholder (no rows with data)
- **Orders** — Workbook tab is placeholder (no rows with data)
- **Order Items** — Workbook tab is placeholder (no rows with data)
- **Options** — Workbook tab is placeholder (no rows with data)
- **Config Attributes** — Workbook tab is placeholder (no rows with data)
- **Features** — Workbook tab is placeholder (no rows with data)
- **Custom Lookup Object** — Workbook tab is placeholder (no rows with data)
- **Consumption Schedules & Rates** — Workbook tab is placeholder (no rows with data)
- **Custom Object #3** — Workbook tab is placeholder (no rows with data)
- **Custom Object #4** — Workbook tab is placeholder (no rows with data)
- **Custom Object #5** — Workbook tab is placeholder (no rows with data)

**Proposed resolution:** customer to fill in fields if these objects are in scope. Otherwise these tabs can be deleted in a future workbook revision.

---

## 6. Fields newly added from workbook to schema

| Object.field | Workbook type |
|---|---|
| `WorkOrderLineItem.ParentWorkOrderId` | `Lookup(Work Order)` |
| `WorkOrderLineItem.RootWorkOrderId` | `Lookup(Work Order)` |

---

## 7. Cross-cutting notes

- **Field-level security (FLS) authoring is sparse.** The engagement's `seed.json` has 0 `FieldPermissions` rows today (vs. 99 `ObjectPermissions`). Step 7 will add `FieldPermissions` rows for the *new* fields on existing objects, but the broader gap of "no FLS authored on any prior field" persists. Fixing this is out of scope for the current pass — flagging here for visibility.
- **"In Use" column inconsistency.** Account, Lead, Contact, Work Order, and Service Appointment tabs use the In Use column deliberately. Opportunity has no In Use column at all. Case, Jurisdiction, Floor Plan, and Work Order Line Item have an In Use column but every row is FALSE/null — looks like authoring oversight rather than "no fields are in scope". Reconciliation treated those tabs as "all rows in scope".
- **Floor Plan tab is discussion notes, not field defs.** Its rows are prose questions ("what fields do we need available", "automated process for floor plans") rather than field rows. Existing 15 fields on `Floor_Plan__c` were preserved.
- **Picklist values use `fullName` matching label.** Where workbook supplied no values, a single `Other` placeholder default was added (CONVENTIONS §10 rule 3 requires at least one default).
- **Process diagram fields not yet authored.** Fields explicitly called out in `2026-05-04-process-feature-catalog.md §12` (e.g., `WorkOrder.Discipline__c`, `WorkOrder.Disposition__c`, `Opportunity.Pre_Inspection_Required__c`, etc.) are NOT added by this pass since the workbook doesn't list them. Decide separately whether to author them based on the process catalog.
- **Pre-existing MasterDetail fields without `deleteConstraint`.** Five MasterDetail fields in the schema (on objects this pass did not touch) are missing a `deleteConstraint`, which CONVENTIONS §1.4 says is required: `AssignedResource.ServiceAppointmentId`, `FieldPermissions.ParentId`, `ObjectPermissions.ParentId`, `ServiceResourceSkill.ServiceResourceId`, `ServiceTerritoryMember.ServiceTerritoryId`. Real Salesforce defaults MasterDetail to `Cascade`. Recommend setting `"deleteConstraint": "Cascade"` on each of these five fields in a follow-up pass — non-blocking for the current POC but flagged for the next lint cleanup.

