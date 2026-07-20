# Wes/Bob's Combined Retail Process — Feature Catalog

**Source:** `miscellaneous/Bob's_WES Processes_ Lucidchart Combined Retail.pdf`
**Date:** 2026-05-04 (revised 2026-05-05 based on client feedback)
**Author:** Cirrius (POC author pass)

This document enumerates every step on the Combined Retail process diagram and classifies each as one of:

| Tag | Meaning |
|---|---|
| **STD** | Standard Salesforce — handled by relationships, page layouts, related lists, list views, compact layouts, rollups, validation rules, formula/rollup fields, or standard SF objects out of the box. No custom logic needed. |
| **AUTO** | Record-triggered, scheduled, or platform-event-triggered Flow / Apex Trigger. The diagram itself flags many of these with "(Automation)". |
| **FLOW** | Screen Flow — multi-step, user-driven, branching UI. Usually invoked from a quick action, button, or list view. |
| **EXT** | External system (not Salesforce). Acumatica, EBizCharge, Goldmine, Hero Sale, Vimeo, Adobe Sign, manufacturer-warranty registration, etc. Goes through MuleSoft Anypoint as the integration backbone — not a Salesforce build. |
| **FSL** | Salesforce Field Service Lightning — leverages the FSL managed/unmanaged objects already in the schema (WorkOrder, ServiceAppointment, ServiceResource, ServiceTerritory, OperatingHours, WorkType, etc.). |
| **SHARINPIX** | Modeled later via SharinPix Forms (not in this pass). Document-capture, photo-capture, form-completion workflows. |

> **Diagram callouts** (italic-looking boxes labeled "Callout") are noted at the bottom as design constraints, not process steps.
>
> **GMPE "Lines" decoder.** In the source-system Goldmine Premium Edition, "Lines" are CONTHIST entries — essentially a single overloaded record type with a Type field that the team built reports on. In Salesforce these almost always map to a **Task assigned to a queue**. So "Permit Line", "Schedule Install Call Line", "Accounting Approval Line", and "Inspection Follow-up Line" all become Tasks routed to the appropriate queue.
>
> **No LWCs in this catalog.** Earlier draft proposed two LWCs (Job Packet completeness, Tech Upsell composer). Both removed for cost reasons (~300 hours each). Job Packet completeness is solved with a multi-select picklist + formula field on WorkOrder. Tech Upsell flows the technician from FSL Mobile into the Salesforce app to use standard New Opportunity / New Quote functionality (possibly wrapped in a screen flow).
>
> **Approval Processes deprecated.** Earlier draft proposed several Approval Processes for Sales Support / Ops review. Per client direction, most of these collapse to picklist + routing + Chatter @mention rather than full Approval Process metadata.

---

## 1. Customer Intake & Request Classification

| Step on diagram | Tag | Notes |
|---|---|---|
| Customer Intake (Automation) — "Creates new Case, Opportunity, or Lead from current/new Account & Contact" | **FLOW** + **AUTO** | A screen flow ("Customer Intake") collects customer info and chooses Case / Opportunity / Lead. Behind it, an autolaunched flow finds-or-creates the Account and Contact. The screen-flow layer is FLOW; the find-or-create is AUTO. **Brand is selected manually inside the flow** (CSRs handle both companies; we don't auto-default from User.Brand__c yet). |
| Request Classification (Decision: Service / Sell over phone / Outside Sales) | **FLOW** | Decision element inside the Customer Intake screen flow. |
| CSR Creates Case | **STD** | Lightning new-Case quick action with a CSR-tuned Case page layout. The layout drives required fields (Account, Contact, Origin, Type, Subject). Asset lookup default-pre-populated where possible. |
| CSR Creates Opportunity | **STD** | Standard new-Opportunity quick action + Opportunity layout. May be wrapped in a screen flow if pre-population from intake is needed (likely needed). |
| CSR Creates Lead | **STD** | Standard new-Lead quick action + Lead layout. |

---

## 2. Service Path (from Case)

| Step | Tag | Notes |
|---|---|---|
| "Direct Contact?" decision (Yes/No) | **STD** | Picklist field on Case. Layout choice. |
| "Case Resolved Remotely?" decision | **STD** | Picklist field on Case. |
| Close Case | **STD** | Standard Case close action. |
| Create Work Order from Case (Service Appointment created automatically) | **FLOW** + **AUTO** | **User-launched screen flow** ("Create Work Order" quick action on Case) — not record-triggered. The user picks WorkOrder.Type and the primary ServiceAppointment WorkType; Case Description is copied in and editable. On submit the flow creates the WorkOrder and FSL auto-spawns the primary SA from the chosen WorkType. WorkOrder→ServiceAppointment auto-spawn is FSL behavior. |
| ServiceAppointment scheduled with notes for techs (dispatch console) | **FSL** + **STD** | The Field Service Dispatcher Console. **POC will not author a custom dispatcher view** — use the existing FSL demo org for that component per Bobby's call. |

---

## 3. Sales Path — Inside Sales (Sell over phone)

| Step | Tag | Notes |
|---|---|---|
| Inside Sales reviews photos/data on Customer Account/Assets | **STD** | Account + Asset page layouts with Files related list and an Assets related list. |
| Inside Sales creates Quote (Automation) | **AUTO** | Record-triggered or quick-action-launched flow that creates a Quote keyed off the Opportunity. Standard SF Quote object. |
| Inside Sales emails quote to customer | **STD** | Standard "Email Quote" action; lightning email composer with quote PDF attachment. |
| "Customer Proceeds?" decision | **STD** | Stage on Opportunity (Proposal/Price Quote → Negotiation/Review). |
| Inside Sales creates Permit Line | **STD** | **GMPE "Line" interpretation: Task assigned to the Permit Team queue**, not a separate object. The billable permit fee, if charged, is a separate `QuoteLineItem` with Product = "Permit Application Fee — <Jurisdiction>". The Jurisdiction lookup we already authored tells us which fee. No `Permit_Line__c` object needed. |
| "Pre-inspection Required?" decision | **STD** | Checkbox on Opportunity (`Pre_Inspection_Required__c`) + a related ServiceAppointment with WorkType = 'Pre-Inspection'. **Manual creation of the pre-inspection SA** for now (mostly a Bob's concern; not auto-fired by the closed-won-WO flow). |
| Payment Type? (Deposit / Financing) decision | **STD** | Picklist on Opportunity (`Payment_Type__c`). |
| Financing Approval | **STD** | Status field on Opportunity (`Financing_Status__c`). External lender involvement is EXT but the SF surface is just a status. Per client direction, no full Approval Process. |
| Collect Deposit | **EXT** | Adobe Sign + Braintree/PayPal today (incurs fee). Customer is trying to consolidate to EBizCharge. POC models this as `Payment_Method__c` picklist + `Deposit_Status__c` field; integration is MuleSoft. |
| Schedule Field Mgr pre-inspection appt (Bob's as required) | **FSL** | ServiceAppointment with WorkType = 'Pre-Inspection' on dispatch console. |
| CSR Schedules Install Appointment (dispatch console) | **FSL** | Standard FSL scheduling. |

---

## 4. Sales Path — Outside Sales / HPA / OSR

| Step | Tag | Notes |
|---|---|---|
| OSR Conducts Sales Appt & documents outcomes (Laptop) | **STD** | Activity logged on Opportunity (Task with Type = 'Sales Visit'). |
| OSR builds Job Packet (multi-document) | **STD** | **No LWC.** Solved as a `Job_Packet_Sections_Verified__c` MultiselectPicklist on WorkOrder with a `Job_Packet_Complete__c` formula field that returns true when the always-required values are all selected. `inlineHelpText` on the multi-select describes which values are required. Files attach via standard Salesforce Files. (Future: SharinPix Forms could populate the multi-select via an inbound trigger; manual selection works today.) |
| OSR creates Proposal/Pricing Package (Create Quote) | **STD** | Standard Quote creation. |
| Customer Signs Quote | **EXT** + **STD** | Adobe Sign / DocuSign-equivalent (EXT). Status transition on Quote handled standard. |
| OSR Executes Contract / Agreement (down payment as required) | **STD** + **EXT** | Contract object update + EBizCharge / Adobe Sign for down payment. |
| "HVAC job requires additional services?" decision | **STD** | Checkbox / multi-select on Opportunity. |
| "Requirements for install?" check | **STD** | Group of checklist fields or related `Install_Requirement__c` records. |
| Job Ready for Ops/Technical Review | **STD** | Status on WorkOrder (proposed value: 'Technical Review' — see §15). |
| Sales Support reviews job readiness | **STD** | Manual status flip on WorkOrder. Chatter @mention to the reviewer queue. **No Approval Process** per client direction. |
| "Job passes Ops Review?" decision | **STD** | Picklist field flip + routing. |
| Update to "Ready" once complete | **AUTO** | Record-triggered flow that flips status when criteria met (Job Packet complete formula = true, related-list counts hit thresholds, required fields filled). Status value 'Ready' (see §15). |
| Request clarification / more photos / more details | **STD** | Chatter @mention or Task assigned back to OSR. |
| Verify linked documents | **STD** | Same `Job_Packet_Sections_Verified__c` multi-select used during Sales Support review and again at Technical Review. The reviewer toggles values as documents are confirmed. |
| Add Video links | **STD** | URL field(s) on Opportunity / WorkOrder pointing to Vimeo (EXT). |
| Technical review by experienced reviewer / field manager | **STD** | Manual status flip on WorkOrder. **No Approval Process.** |
| Task created assigned to OSR — Call to confirm appt (Day before) | **AUTO** | Time-based / scheduled flow that fires N hours before the ServiceAppointment scheduled start. |
| OSR creates follow-up reminder | **STD** | Standard New Task quick action. |

---

## 5. Lead Path

| Step | Tag | Notes |
|---|---|---|
| Lead Outreach Follow-up Tasks created (1 task per day for 3 business days) | **AUTO** | Record-triggered flow on Lead create with Status = 'Open - Not Contacted'. Creates 3 Tasks (touch 1/2/3) staggered across business days. Date-only (no time-of-day). Task.OwnerId follows Lead.OwnerId. Apex stub helper `BusinessDays.add(date, n)` for "next 3 business days" math (~30 line Apex class, well within stub-marker pattern). When Lead.Status changes away from 'Open - Not Contacted', open touch Tasks are deferred. |
| "Customer Contacted?" decision | **STD** | Lead Status field. |
| Closed Lost | **STD** | Lead Status = 'Closed - Not Converted' with a reason picklist. |
| Renegotiate? (Yes → loop, No → Closed Lost) | **STD** | Status flip. |
| CSR Updates Opportunity to Closed Won | **STD** | Stage = 'Closed Won' via standard Opportunity edit. |
| Create Work Order from Opportunity (Service Appointment created automatically) | **AUTO** | New record-triggered flow described in §6. Reuses existing closed-won-project pattern but routes by Opportunity.Type, not by Account.Program__c. |

---

## 6. Closed-Won → Project / WorkOrder Routing

The existing engagement automation (`automations/closed-won-project.jsx`) handles **Production Builder** opportunities by spawning a `PMT_Project__c` under the Account's Program. A new automation handles everything else, routed by `Opportunity.Type`:

| Opportunity.Type | Routes to | Notes |
|---|---|---|
| Builder - Production | Existing `closed-won-project.jsx` | Today's behavior: skips if no Program. **Future pass:** find-or-create Program before creating Project. |
| Builder - Custom | (Existing flow, future pass) | Currently not handled; will be picked up by the find-or-create-Program upgrade. **Intentionally not routed by the new automation** to avoid duplicate work later. |
| Retrofit | New automation → WorkOrder, WorkType = Replacement Install | |
| Service | New automation → WorkOrder, WorkType = Service | |
| Retail | New automation → WorkOrder, WorkType = Install | |
| Replacement | New automation → WorkOrder, WorkType = Replacement Install | Same downstream as Retrofit; kept distinct so technician-sales reporting can tell them apart. May consolidate after Bobby's review. |

WO field mapping: AccountId, ContactId, Brand__c, OwnerId direct from Opportunity; Subject = Opp.Name; Description = Opp.Description; Pricebook2Id from Opportunity; new `Opportunity_Id__c` lookup on WorkOrder for traceability; Status = New. Primary SA auto-spawns from the chosen WorkType.

---

## 7. Forecasting & Commission

| Step | Tag | Notes |
|---|---|---|
| Forecasted Sale from Opportunity | **STD** | Standard Salesforce Forecasts (Collaborative Forecasts). Opportunity Amount + Forecast Category drives this. |
| Commission calculated from Opportunity | **STD** or **AUTO** | If a flat percentage on Amount: a Formula field. If tiered/role-based: a record-triggered flow that writes a `Commission__c` value on the Opportunity. |

---

## 8. Day-of Execution (Technician on FS Mobile App)

> All "FS Mobile App" steps happen inside the FSL Mobile app (not a Salesforce desktop UI), but the data lands in Salesforce SObjects (ServiceAppointment, WorkOrder, WorkOrderLineItem). The mobile app is platform behavior, not custom build.

| Step | Tag | Notes |
|---|---|---|
| Pre-visit parts prep — weekly tech parts pickup (WES Fri / Bob's Wed) | **AUTO** | Scheduled flow that fires weekly per ServiceTerritory/Brand, creating "Parts Pickup" ServiceAppointments. |
| Tech parts pickup at warehouse (or mgr delivery) | **STD** | Manual workflow tracked via WorkOrderLineItem.Status. |
| Email notification (Dispatcher → tech summary) | **AUTO** | Scheduled flow at end-of-day or pre-shift. Templated email. |
| Customer Notification (WES 1 day before; Bob's 2 days before) | **AUTO** | Scheduled flow keyed off ServiceAppointment.SchedStartTime, lead time branched by `ServiceAppointment.Brand__c`. |
| FS Mobile App: review customer/equipment/history/summary | **FSL** | Native FSL Mobile screens. |
| Technician courtesy call (~30 min) | **STD** | Logged Activity (Task with Type = 'Call'). |
| Tech Initial Diagnosis | **STD** | Long text on ServiceAppointment / WorkOrder. |
| FS Mobile App: Check-In / Update parts / Consume Products / Add Notes / Check-Out / En Route | **AUTO** + **FSL** | Native FSL behaviors; the `(Automation)` tags refer to status rollups via record-triggered flows. |
| Field Manager Visit/Diagnose | **STD** | Separate ServiceAppointment with WorkType = 'Field Mgr Visit'. **Manually created** from the Work Order (not auto-spawned). |
| Repair or Replace? / Parts Required? / Field Mgr or Parts? decisions | **STD** | Status fields. |
| Tech creates part request + warranty eligible flag | **STD** | Inline-create on WorkOrderLineItem related list with `Warranty_Eligible__c`. |
| Order or Stock? | **STD** | Picklist on WorkOrderLineItem (`Source__c`). |
| FS Mobile App: Consume part from truck | **STD** + **FSL** | FSL ProductConsumed. |
| Calls Parts/Warranty Team | **EXT** | Logged as Task. |
| Tech closes appt | **STD** + **FSL** | Standard close. |
| Tech Offers Upsell (filter program, extended labor, maintenance plan) | **FLOW** | **No LWC.** Tech moves from FSL Mobile into the Salesforce app and uses standard New Opportunity / New Quote functionality, optionally wrapped in a screen flow that pre-populates from the WorkOrder context. |
| Tech Collects payment / remaining payment | **EXT** | EBizCharge. |
| Service Dispatch schedules follow-on appt | **FSL** | New ServiceAppointment in dispatch console. |
| Tech marks Appointment "Cannot Complete" → Follow-on Appt created | **AUTO** + **FSL** | Record-triggered flow on ServiceAppointment status flip. |
| Customer pays invoice via Acumatica payment link | **EXT** | Acumatica via MuleSoft. |
| Acumatica updates WorkOrder paid amount | **EXT** + **AUTO** | Inbound MuleSoft payload writes `WorkOrder.Paid_Amount__c`. |
| Asset (equipment added to customer Account) | **AUTO** | Record-triggered flow on WorkOrder Status = Completed → create Asset rows from equipment-class WorkOrderLineItems. |
| Asset Warranty (warranty added to Asset) | **AUTO** | Same flow extends to AssetWarranty creation. |
| Manufacturer website (track equip registration) | **EXT** | Off-platform; URL field on Asset can deep-link. |
| Work Order: Admin closes job | **STD** | Standard close. |

---

## 9. Tech-Initiated Replacement / Upsell Path

| Step | Tag | Notes |
|---|---|---|
| FS Mobile App: Tech creates Opportunity & Quote for replacement / upsell | **FLOW** + **AUTO** | Quick action on WorkOrder launches a screen flow in the Salesforce app (tech moves out of FSL Mobile for this step). Screen flow creates Opportunity + Quote pre-populated from WorkOrder context. Record-triggered flow may add OpportunityLineItems from WorkOrderLineItems. |
| Customer Signs Quote / OSR Executes Contract | **EXT** + **STD** | Adobe Sign / DocuSign + Contract. |
| Customer Accepts Quote? / Follow Up? / Closed Lost decisions | **STD** | Stage flips. |
| Payment Type / Approval / Collect Deposit | (mirrors §3) | Same handling. |
| OSR Updates Opportunity to Closed Won | **STD** | Stage. |
| OSR Creates Work Order (Service Appointment created automatically) | **AUTO** | Reuses §6 closed-won-WO automation (Type = Replacement → WorkType = Replacement Install). |

---

## 10. Parts & Warranty (Acumatica-fronted)

| Step | Tag | Notes |
|---|---|---|
| Acumatica: Parts/Warranty team / order line / vendor / part arrival tracked | **EXT** | External system + team. Inbound MuleSoft payload writes `Part_Arrival_Date__c` on WorkOrderLineItem. |
| Notification: Dispatch contacts customer to schedule install | **AUTO** | Record-triggered flow on Part_Arrival_Date__c populating. |
| Acumatica: Warranty reimbursement processed (outside process) | **EXT** | External. |
| FS Mobile App: Close Appt with Reason "Pending Part" | **STD** + **FSL** | Status field on ServiceAppointment with `Cancellation_Reason__c` picklist value. |
| Acumatica updates WorkOrderLineItem | **EXT** + **AUTO** | Inbound MuleSoft payload. |
| FS Mobile App: Follow-on Appt created | **AUTO** + **FSL** | Record-triggered flow when ServiceAppointment.Status = Cannot Complete & Reason = Pending Part. |
| Tech Replenishes Truck Stock | **STD** | FSL has built-in truck stock support. |
| Warranty / System Replacement | **AUTO** | Record-triggered flow creates a replacement Opportunity (Type = Replacement) linked to the Asset. |

---

## 11. Mechanical / Electrical / Plumbing Estimate Branches

| Step | Tag | Notes |
|---|---|---|
| HVAC / Electrical / Mechanical / Plumbing job? | **STD** | Picklist on WorkOrder (`Discipline__c`) — drives queue assignment and required-fields validation. |
| Service / Estimate / Not Pursued? | **STD** | Picklist on WorkOrder (`Disposition__c`). |
| More info / photo / QA review required? | **STD** | Picklist + routing. (No Approval Process.) |
| Schedule estimate visit (Electrical Super, Mgr) / Mechanical Estimate route | **FSL** | ServiceAppointment with WorkType = 'Estimate Visit'. |
| Closed — Not Pursued | **STD** | Status. |
| Rep calls customer ~30 min before appt / enters notes & next actions | **STD** | Logged Task + long-text on WorkOrder + new Task. |
| Pre-inspect before scheduling | **STD** | Pre-Inspection ServiceAppointment WorkType. |
| Send Work Request to WES CSR | **AUTO** | Record-triggered flow → Chatter @mention or email to CSR queue. |
| If sold → route via Email/Hero Sale into Goldmine | **EXT** | Goldmine retirement target — out of scope. |
| Validate Class B Permit | **STD** | Required field / Validation Rule on WorkOrder. |

---

## 12. PPR Fan-out (Paperwork Packet Received)

When Sales Support marks a sale as PPR Received (status flip on Opportunity or WorkOrder), Goldmine fires off ~4 alerts. In Salesforce these all become **Tasks assigned to queues**:

| GMPE "Line" | SF equivalent |
|---|---|
| Accounting approval line | Task assigned to Accounting queue (instructs accounting to create Acumatica job number / sales order via MuleSoft) |
| Schedule install call line | Task assigned to Coordinator queue |
| Permit requirements line | Task assigned to Permit Team queue |
| Inspection follow-up line | Task assigned to Field/Permit queue |

Single record-triggered flow on the PPR-trigger field handles the fan-out — creates 4 Tasks, sets each Owner to the appropriate queue. Status = Not Started, ActivityDate = today.

---

## 13. Bob's-specific Variants & Callouts

| Callout | Implication |
|---|---|
| Vimeo for install videos | URL field on Asset / WorkOrder. EXT. |
| Prior equipment / cover sheet history is important on Bob's jobs | Asset history must be visible from Account / WorkOrder layout. STD. |
| Bob's installers often rely on printed packets and phones | Printable PDF outputs of WorkOrder + JobPacket needed. STD using standard Salesforce-rendered PDFs. |
| WES-Lead-SVC code / Bob's-RBB warranty referral | Lead Source picklist values. **Already authored** in the new Lead schema. |
| WES 1 day before / Bob's 2 days before customer notification | AUTO with branching by `ServiceAppointment.Brand__c`. |
| WES Fri / Bob's Wed parts pickup | Scheduled Flow that fires weekly per ServiceTerritory/Brand. |
| WES subbing for Bob's on NC | **Standalone records** — WES creates its own Opportunity/Quote/WorkOrder with Brand = WES, optionally with `Parent_Opportunity__c` lookup back to the Bob's Opp for traceability. No dual-record tracking on a single row. |

---

## 14. Inventory of new metadata implied by the diagram

| Item | Status | Notes |
|---|---|---|
| Object: `Asset` (standard SF) | Will be added in Tier 1 | Required for §8 "Equipment added to customer Account". Brand__c on it. |
| Object: `AssetWarranty` (standard SF) | Will be added in Tier 1 | Required for §8 "Warranty added to Asset(s)". |
| Field: `WorkOrder.Discipline__c` | Future pass | HVAC / Electrical / Mechanical / Plumbing. |
| Field: `WorkOrder.Disposition__c` | Future pass | Service / Estimate / Not Pursued. |
| Field: `WorkOrder.Paid_Amount__c` | Future pass | Updated by Acumatica inbound integration. |
| Field: `WorkOrderLineItem.Part_Arrival_Date__c` | Future pass | Updated by Acumatica inbound integration. |
| Field: `WorkOrderLineItem.Warranty_Eligible__c` | Future pass | Boolean. |
| Field: `WorkOrderLineItem.Source__c` | Future pass | Order / Stock. |
| Fields on Opportunity | Tier 1 partial | `Pre_Inspection_Required__c`, `Payment_Type__c`, `Financing_Status__c`, `Opportunity_Id__c` (custom lookup on WorkOrder), `Parent_Opportunity__c` (self-lookup for WES-subbing-Bob's traceability). |
| Field: `WorkOrder.Job_Packet_Sections_Verified__c` (MultiselectPicklist) + `Job_Packet_Complete__c` (Formula) | Tier 1 | Replaces the LWC approach. |
| Lead Source picklist values: `WES-Lead-SVC`, `Bob's-RBB-Warranty` | ✅ already authored | Authored in the new Lead schema. |
| Brand__c picklist on Lead/Case/Opportunity/Quote/Order/WorkOrder/ServiceAppointment/Task/Event/ServiceTerritory | Tier 1 | The two-companies-one-org thesis. |
| Dual Acumatica IDs on Account/Contact (`WES_Acumatica_Id__c`, `Bobs_Acumatica_Id__c`) | Tier 1 | Plus single `Acumatica_Id__c` on transactional objects. |
| `User.Brand__c` | Tier 1 | Optional field for future automation; not used yet. |

> Items previously listed but **removed** in this revision: `Permit_Line__c` (it's a Task assigned to the Permit Team queue, not a separate object); `Required_Document__mdt` (no LWC, so no Custom Metadata Type needed); `Trim_QC_Photo__c` (deferred to a SharinPix-modeling pass).

---

## 15. WorkOrder.Status — diagram-implied additions

The current `WorkOrder.Status` picklist doesn't include several values implied by the diagram. **Surfacing for client backfill into the workbook (not adding to the POC unilaterally):**

| Diagram source | Suggested Status value |
|---|---|
| "Update to 'Ready' once complete" | `Ready` |
| "Updates status to 'Technical Review' once complete" | `Technical Review` |
| "Work Order Status 'On Hold' based on Equip ETA" | `On Hold` |

Will be included in the picklist consistency check (future pass, see §17).

---

## 16. Summary — count by tag (revised)

| Tag | Approx count |
|---|---|
| **STD** (declarative-only) | ~58 |
| **AUTO** (record-triggered or scheduled) | ~22 |
| **FLOW** (screen flow) | 4 — Customer Intake (with classification), Case → WorkOrder, Tech Upsell, Tech Replacement Opportunity |
| **LWC** | 0 ✅ |
| **FSL** | 14 — most are native FSL behaviors |
| **EXT** | 18 — Acumatica, EBizCharge, FS Mobile (where literally external), Goldmine, Hero Sale, Adobe Sign / DocuSign-equivalent, Vimeo, manufacturer registration |
| **SHARINPIX** | TBD — Trim QC, possibly Job Packet population (deferred to a SharinPix-modeling pass) |

---

## 17. What's deliberately **not** classified here / scoped for future passes

- **Closed-won-project upgrade** — find-or-create `PMT_Program__c` for both Builder - Production and Builder - Custom Opportunities, then spawn `PMT_Project__c`. Today's automation only fires when Program already exists; needs upgrading.
- **Picklist consistency check** — walk every Picklist / MultiselectPicklist field in the POC schema, compare with workbook, flag mismatches. Output: `docs/feedback/<date>-picklist-consistency.md`. Buckets: POC has values vs workbook empty; both have values but differ; values in workbook missing from POC.
- **WorkOrder.Status picklist additions** (§15) — to be backfilled to the workbook by the client; reconciliation will pick up automatically.
- **SharinPix-modeled fields** — Trim QC photo capture, Job Packet section auto-population. Defer to a SharinPix pass.
- **APEX appointment-extension action** — "I need 20 more hours" tech request that extends ServiceAppointment duration. Build phase, not POC.
- **MuleSoft integration** — Platform Events for outbound (SF → MuleSoft → Acumatica), REST callbacks for inbound. POC scaffolds the data shape and `Acumatica_Sync_Status__c` fields; doesn't actually call MuleSoft.
- **NC progress billing / retention** — Acumatica-side accounting. SF mirrors via inbound `Acumatica_Billing_Status__c` + `Retention_Outstanding__c` on PMT_Project__c. Future build.
- **Permission requirements per persona** — Out of scope for this catalog; tracked in `permission-set.md`.
- **The Dispatcher Console** — Not a POC build per Bobby; use existing FSL demo org.
