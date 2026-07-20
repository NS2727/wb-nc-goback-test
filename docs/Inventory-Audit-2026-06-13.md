# Inventory Subsystem — Full Audit (2026-06-13)

**Scope:** Transcript requirements → data model → deployed POC → layout surfacing → CRUD/CRED
pathways. Per Matt's instruction, **return *objects* are explicitly out of scope** (returns are
handled by a WOLI status flip, not a Product Return object). No build in this pass — findings only.

**Bottom line:** the core inventory pipeline (transfer, consume, return-as-status, request) is
**built and matches Bobby's spec.** Two correctness items were fixed today (permissions). The
remaining gaps are fidelity/edge items, listed in §6.

---

## 1. What Bobby specified (transcript: `subsume/NC POC Final Review/NC POC Final Review.md`)

- **Two records per movement.** A *transfer* creates a **Product Transfer** record **and** a
  **Product Item Transaction** ("you create two records, a product transfer record and a product
  item transaction"). A *consume* creates a **Product Consumed** **and** a **Product Item
  Transaction** ("it will create both of those records at the same time… almost like a receipt").
- **Placement of related lists:**
  - **Work Order →** Product Consumed **only.** *"Work order be product consumed. That's all you
    care about on work order… The other stuff is on the product item itself."*
  - **Product Item →** Product Item Transactions **+** Product Transfers. *"For each product item
    within that location you have product item transfers and product item transactions."*
  - **Location →** Product Items only. *"A location only has product items… the inventory counts
    at this location."*
  - **Product Transfer →** the Product Item Transaction is the related list that matters. *"What
    needs to be on there for the related list under product transfer is the product item
    transaction."*
- **Product Transfer shape:** source + destination location ("to and from location"). Transfer is
  **not** related to the Work Order — *"the work order is not [related]… it's got a relationship to
  the product transfer and the product item."*
- **Returns:** **not** a separate object for this POC. Returns are done in the Manage Inventory LWC,
  which flips the WOLI **Status → Returned** ("we'll automatically set a status of returned… that
  lightning web component will automatically update those work order line items"). WOLI-level
  return fields are **not** needed ("you're not going to need that").
- **Transaction types Bobby named:** Consumed, Transferred, plus **manual Adjusted / Replenished**
  ("this product was adjusted manually… we added 50 more… we removed five").
- **Consumption draws from the tech's vehicle inventory** ("create a product consumed record from
  your vehicle inventory").

---

## 2. Data model (schema.json)

| Object | Key fields | Lookups / relationships |
|---|---|---|
| **Location** (`0kE`) | LocationType, IsInventoryLocation, IsMobile, Service_Resource__c | → ServiceResource (van owner) |
| **ProductItem** (`1iE`) | QuantityOnHand, QuantityUnitOfMeasure | Product2Id, **LocationId** (the Product×Location stock row) |
| **ProductConsumed** (`1iC`) | QuantityConsumed, UnitPrice | **WorkOrderId**, WorkOrderLineItemId, Product2Id, ProductItemId, PricebookEntryId |
| **ProductTransfer** (`0pt`) | QuantitySent, QuantityReceived, IsReceived | Product2Id, **SourceLocationId**, **DestinationLocationId**, **SourceProductItemId** *(no DestinationProductItemId — see §6.3)* |
| **ProductItemTransaction** (`1iT`) | TransactionType (Replenished/Consumed/Adjusted/Transferred), QuantityChange (signed) | **ProductItemId**, RelatedRecordId + RelatedRecord_Type__c (polymorphic → ProductConsumed / ProductTransfer) |
| **ProductRequired** (`1iR`) | QuantityRequired | Product2Id, ParentRecordId + Parent_Record_Type__c (WO/WOLI/WorkType) — *future-state, not seeded* |

This matches FSL standard. The two POC simplifications (single `RelatedRecordId` + `Type__c`
sidecar instead of dedicated lookups; `ParentRecordId` text instead of polymorphic) are documented
in the schema and are intentional.

---

## 3. Deployed pathways (components / automations)

| Operation | Where | What it does | Matches spec? |
|---|---|---|---|
| **Consume** (WOLI → Installed/Completed) | `automations/woli-status-consumed.jsx` | Creates **ProductConsumed** + **PIT** (Consumed, −qty), decrements the consuming PI. Idempotent (skips if a PC already exists for the WOLI). | ✅ Yes |
| **Transfer** (warehouse → van) | `components/InventoryTransferFlow.jsx` → `doTransfer` | Creates **ProductTransfer** (Source/Dest location, SourceProductItem, QtySent/Received, IsReceived=true) + **two PITs** (Transferred −qty at source, +qty at dest); decrements source PI, increments/creates dest PI. | ✅ Yes — exact two-record model |
| **Return** (van → warehouse, not-installed) | `InventoryTransferFlow.jsx` → `ReturnScreen` | Runs `doTransfer` van→warehouse, then flips fully-returned **WOLI Status → 'Returned'**. No return object created. | ✅ Yes (matches the "status flip, no object" decision) |
| **Request Parts** | `InventoryTransferFlow.jsx` (request mode) | Sets WOLIs Status=Requested + one dispatcher Task with the Acumatica payload. | ✅ Yes |
| **Manual Adjust / Replenish** | — | *No UI writes an Adjusted/Replenished PIT; editing QuantityOnHand directly is not ledgered.* | ⚠️ Gap — see §6.4 |

Consumption resolves the consuming Location via `ServiceResource.Default_Warehouse__c` → brand
warehouse fallback. In the live demo this correctly resolves to the tech's **van** (the screenshot
of PI-0784 "NC Crew 1 Van" shows both a Transferred +1 and a Consumed −1 PIT on the van's stock),
so the "consume from vehicle inventory" requirement is satisfied as long as the active
ServiceResource's `Default_Warehouse__c` points at the van.

---

## 4. Layout surfacing — confirmed in all cases

| Record page | Related list(s) present | Matches Bobby? |
|---|---|---|
| **Work Order** (`WorkOrder.json`) | Products Consumed (`WorkOrderId`) — ungated, shows on NC and non-NC | ✅ |
| **Product Item** (`ProductItem.json`) | Product Item Transactions (`ProductItemId`) + Product Transfers (`SourceProductItemId`) | ✅ (caveat §6.3) |
| **Location** (`Location.json`) | Product Items (`LocationId`) | ✅ |
| **Product Transfer** (`ProductTransfer.json`) | Product Item Transactions (`RelatedRecordId`) | ✅ — exactly what Bobby asked for |
| **Product Consumed** (`ProductConsumed.json`) | Product Item Transactions (`RelatedRecordId`) | ✅ (drill-down to the ledger) |
| **Product Item Transaction** (`ProductItemTransaction.json`) | none (leaf ledger row) — Details only | ✅ correct |

All six inventory objects have layouts; every related list Bobby called out is present and points at
the right foreign key.

---

## 5. Permissions / visibility — FIXED TODAY

**Root cause of "Transfer not in App Launcher":** `PERMS.can('read', sobj)` requires an
`ObjectPermissions` row on the active user's permset, and the App Launcher hides anything that
fails it. The **System Administrator** permset (`0PS000000000001`, Ken Bell — the demo user) was
missing rows for **6 objects added in later passes**: `ProductTransfer`, `ServiceCrew`,
`ServiceCrewMember`, `Floor_Plan_System__c`, `Floor_Plan_Project_Option__c`, `RecordType`.

**Fix applied:** added full-CRUD `ObjectPermissions` rows for all 6 to the SysAdmin permset
(seed.json). ProductTransfer (and the others) are now readable → searchable in the App Launcher.
Verified: the ObjectPermissions array parses cleanly (253 rows, no duplicate Ids).

Follow-ups (not done — see §6):
- The 4 **role permsets** (Standard User / Sales Rep / Field Tech / CSR) were intentionally curated
  subsets; they should get role-appropriate access to the inventory objects (esp. **Field Tech** for
  the mobile inventory flows) — but the demo runs as SysAdmin, so this isn't demo-blocking.
- Inventory objects aren't pinned in the Sales Console nav (`manifest.apps.SalesConsole.navItems`),
  so ProductTransfer / ProductItemTransaction / ProductConsumed reach the user via related lists +
  App-Launcher search, not a dedicated tab. This is consistent with Bobby's related-list model.

---

## 6. Findings / gaps (excluding return objects)

1. **[FIXED] SysAdmin ObjectPermissions gap** — 6 objects invisible in App Launcher. Resolved.

2. **[Open · low] Role-permset coverage for inventory objects.** Field Tech especially should have
   read/create on ProductItem / ProductTransfer / ProductItemTransaction / ProductConsumed for the
   mobile flows to run as that persona. Not demo-blocking (demo = SysAdmin).

3. **[Open · low/med] ProductTransfer has `SourceProductItemId` but no `DestinationProductItemId`.**
   The Product Item "Product Transfers" related list is keyed on `SourceProductItemId`, so a record
   shows only **outbound** transfers. A van receiving stock sees the movement only via its +qty
   "Transferred" PIT, not in the Product Transfers list. Real FSL carries both PI references. Add
   `DestinationProductItemId` + a second related list (or an inbound/outbound combined view) for
   full fidelity.

4. **[Open · med] No manual Adjust / Replenish pathway.** The PIT `TransactionType` picklist
   includes Adjusted and Replenished (Bobby called these out), but no action writes them, and
   editing `ProductItem.QuantityOnHand` directly is not ledgered. If audit-grade manual adjustments
   are in scope, add an "Adjust Quantity" action that writes an Adjusted PIT and updates QoH
   atomically.

5. **[Open · cosmetic] PIT related lists key on `RelatedRecordId` without filtering
   `RelatedRecord_Type__c`.** Works today because record Ids are globally unique (PC=`1iC`,
   PT=`0pt`), so no cross-contamination — but adding the type filter would be more correct and
   future-proof.

6. **[By design] Returns = WOLI status flip, no Product Return object.** Confirmed correct per
   Bobby + Matt's scope decision. `ReturnScreen` flips Status → Returned and reverses stock via a
   van→warehouse transfer. No action needed.

7. **[Deferred] ProductRequired** — schema + permissions exist; not seeded, no WO related list
   (per Matt's instruction to leave it off as future-state). No action.

---

## 7. Verdict

The inventory data model and the **create/update side-effects** (the CRED operations that matter —
ProductConsumed, ProductTransfer, ProductItemTransaction, PI quantity changes) are **correctly
implemented and surfaced**, matching Bobby's spec and the FSL standard. The only functional gap of
note is **manual Adjust/Replenish** (§6.4); the rest are fidelity/permission refinements. With
today's permissions fix, every inventory object is now visible and reachable.
