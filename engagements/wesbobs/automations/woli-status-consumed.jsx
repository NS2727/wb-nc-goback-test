// @apex-equivalent: InventoryConsumptionService.consumeOnWoliComplete(Id woliId)
// @invoked-from: WorkOrderLineItem after-update (Status → Completed or Installed) and after-insert (Status = Completed or Installed)
// C1 — added 'Installed' as a second terminal status for NC WOs (Q18, GF-3). woli-status-consumed now fires on both Completed and Installed so
//       NC inventory consumption is not missed when the NC mobile flow uses 'Installed' instead of 'Completed'.
// @poc-only: Default_Warehouse__c on ServiceResource is the POC pattern. Real
//            SFS uses the tech's van Location (Service_Resource__c on Location)
//            which is deferred to a future round per
//            docs/feedback/mobile-simulator-todo.md §Inventory.
/**
 * Inventory consumption automation (T8.L Item J).
 *
 * When a Work Order Line Item flips to Status = 'Completed' OR 'Installed' (C1/Q18/GF-3), generate the
 * Field Service Inventory paperwork that real SFS would emit automatically:
 *
 *   1. Create a ProductConsumed row (user-facing entity linking WO/WOLI to
 *      the consumed Product2).
 *   2. Create a ProductItemTransaction row of TransactionType='Consumed'
 *      with a negative QuantityChange.
 *   3. Decrement the matching ProductItem.QuantityOnHand at the consuming
 *      Location.
 *
 * Round-7 simplification (per Matt round-7): the consuming Location is
 * resolved as the regional WAREHOUSE matching the active user's brand
 * — not the tech's van. Vans / mobile-locations are deferred. When that
 * future pass lands, only the locationFor() helper below needs to swap.
 *
 * Idempotency:
 *   The automation guards against double-consumption by checking for a
 *   pre-existing ProductConsumed scoped to (WorkOrderLineItemId = woli.Id).
 *   If one exists, the trigger no-ops. This protects against re-flipping a
 *   Completed WOLI back to In Progress and forward to Completed again,
 *   which would otherwise create a phantom second consumption.
 *
 * Behavior on missing data:
 *   - WOLI has no Product2Id and no PricebookEntryId  → skip with warn.
 *   - No ProductItem at the resolved Location for the Product → still
 *     create ProductConsumed (with null ProductItemId) and a PIT with
 *     null ProductItemId. The audit trail survives; the PI just isn't
 *     decremented. Warn so the demoer notices the missing seed.
 *
 * Touches: WorkOrderLineItem (trigger), ProductConsumed (create),
 *          ProductItemTransaction (create), ProductItem (update).
 */

(function () {
  // Brand → Location.Name fallback mapping. Used when the active user has
  // no ServiceResource (e.g., SysAdmin demo persona doing inline test) or
  // their SR has no Default_Warehouse__c set. Primary resolution path is
  // ServiceResource.Default_Warehouse__c (added T8.M).
  const BRAND_TO_WAREHOUSE_NAME = {
    'WES':  "WES Main Warehouse",
    'Bobs': "Bob's Main Warehouse",
  };
  const DEFAULT_WAREHOUSE_NAME = "WES Main Warehouse";

  /** Resolve the active user's ServiceResource (if any). */
  function activeServiceResource(org) {
    // PERMS() global from runtime/app.jsx — get the active user id.
    const uid = (typeof PERMS === 'function' && PERMS()) ? PERMS().getActiveUserId() : null;
    if (!uid) return null;
    const srs = org.query ? org.query('ServiceResource', { where: { RelatedRecordId: uid } }) : [];
    return srs && srs.length ? srs[0] : null;
  }

  /** Resolve the Product2 Id for a WOLI. Prefer the direct lookup, fall
   *  back to PricebookEntry.Product2Id. */
  function resolveProduct2Id(org, woli) {
    if (woli.Product2Id) return woli.Product2Id;
    if (woli.PricebookEntryId) {
      const pbe = org.get ? org.get('PricebookEntry', woli.PricebookEntryId) : null;
      if (pbe && pbe.Product2Id) return pbe.Product2Id;
    }
    return null;
  }

  /** Resolve the consuming Location for a given WO + active user.
   *
   *  T8.M Item — switched the primary resolution path to read the active
   *  user's ServiceResource.Default_Warehouse__c lookup. Real SFS would
   *  use the tech's van Location (deferred); the ServiceResource-level
   *  default-warehouse lookup is the engagement-side proxy.
   *
   *  Resolution order:
   *    1. active user → ServiceResource → Default_Warehouse__c
   *    2. Brand-mapped warehouse keyed by WO.Brand__c (fallback)
   *    3. Any IsInventoryLocation=true Location (last-ditch fallback)
   *
   *  Also fixed the query call shape — org.query takes options as
   *  `{ where: {...} }`. Earlier draft passed filters at the top level,
   *  which meant the call returned ALL rows and [0] always picked
   *  the same row → the "1.5T heat pump always decremented" bug. */
  function resolveLocation(org, wo) {
    // Primary: active user's ServiceResource → Default_Warehouse__c
    const sr = activeServiceResource(org);
    if (sr && sr.Default_Warehouse__c) {
      const loc = org.get ? org.get('Location', sr.Default_Warehouse__c) : null;
      if (loc) {
        console.info(`[WOLI_Consumed] consuming Location resolved via ServiceResource ${sr.Id} → ${loc.Name}`);
        return loc;
      }
      console.warn(`[WOLI_Consumed] ServiceResource ${sr.Id} has Default_Warehouse__c ${sr.Default_Warehouse__c} but Location not found.`);
    }
    // Fallback: brand-mapped warehouse
    const brand = wo && wo.Brand__c;
    const targetName = BRAND_TO_WAREHOUSE_NAME[brand] || DEFAULT_WAREHOUSE_NAME;
    const locs = org.query ? org.query('Location', { where: { Name: targetName } }) : [];
    if (locs && locs.length) {
      console.info(`[WOLI_Consumed] consuming Location resolved via brand fallback (Brand=${brand||'(blank)'}) → ${targetName}`);
      return locs[0];
    }
    // Last-ditch: any inventory location.
    const all = org.query ? org.query('Location', { where: { IsInventoryLocation: true } }) : [];
    return all && all.length ? all[0] : null;
  }

  /** Find the ProductItem row at (location, product) — null if none exists. */
  function findProductItem(org, locationId, product2Id) {
    if (!locationId || !product2Id) return null;
    const matches = org.query
      ? org.query('ProductItem', { where: { LocationId: locationId, Product2Id: product2Id } })
      : [];
    // Defensive sanity check — if the query returned multiple rows for the
    // same (location, product), pick the first but log so a future seed
    // mistake (duplicate PIs) doesn't silently consume from the wrong one.
    if (matches.length > 1) {
      console.warn(`[WOLI_Consumed] Multiple PIs found at Location ${locationId} for Product ${product2Id} — using first. Seed dup?`);
    }
    return matches && matches.length ? matches[0] : null;
  }

  /** Idempotency check: has this WOLI already produced a ProductConsumed? */
  function alreadyConsumed(org, woliId) {
    const existing = org.query
      ? org.query('ProductConsumed', { where: { WorkOrderLineItemId: woliId } })
      : [];
    return existing && existing.length > 0;
  }

  /** Core consumption side-effect. Creates ProductConsumed + PIT + decrements PI. */
  function consume(org, woli, qty) {
    // qty = units to consume for THIS event — an "Apply to Quantity" increment
    // (NC partial / multi-day) or a full Quantity (non-NC Completed). Each call
    // consumes only the amount passed, so installing 2 then 6 of a 10-unit line
    // yields two ProductConsumed rows (2 + 6), never a double full-qty consume.
    qty = Number(qty) || 0;
    if (qty <= 0) return;

    const product2Id = resolveProduct2Id(org, woli);
    if (!product2Id) {
      console.warn(`[WOLI_Consumed] WOLI ${woli.Id} has no Product2Id (direct or via PBE) — skipping consumption.`);
      return;
    }

    const wo = woli.WorkOrderId && org.get ? org.get('WorkOrder', woli.WorkOrderId) : null;
    const loc = resolveLocation(org, wo);
    if (!loc) {
      console.warn(`[WOLI_Consumed] No inventory Location resolved for WOLI ${woli.Id} — creating audit rows with null Location.`);
    }

    const pi = loc ? findProductItem(org, loc.Id, product2Id) : null;
    if (loc && !pi) {
      console.warn(`[WOLI_Consumed] No ProductItem at ${loc.Name} for Product2 ${product2Id} — creating audit row with null ProductItemId.`);
    }

    const ownerId = woli.OwnerId || null;
    const now = new Date().toISOString();

    // 1. Create ProductConsumed (the user-facing audit row).
    const pc = org.create('ProductConsumed', {
      WorkOrderId:         woli.WorkOrderId,
      WorkOrderLineItemId: woli.Id,
      Product2Id:          product2Id,
      ProductItemId:       pi ? pi.Id : null,
      QuantityConsumed:    qty,
      UnitPrice:           Number(woli.UnitPrice) || 0,
      PricebookEntryId:    woli.PricebookEntryId || null,
      OwnerId:             ownerId,
      CreatedById:         ownerId,
      LastModifiedById:    ownerId,
      CreatedDate:         now,
      LastModifiedDate:    now,
    });
    const pcId = pc && pc.Id ? pc.Id : (typeof pc === 'string' ? pc : null);

    // 2. Create ProductItemTransaction (the system-generated ledger row).
    //    Only when we have a PI to attach to — PIT.ProductItemId is
    //    required per the schema, so the prior "null-PI fallback" was
    //    actually broken and threw a validation error. With universal PI
    //    seeding (T8.M — every active Product2 gets a PI at both
    //    warehouses), a missing PI here means a seed gap or a brand-new
    //    Product2 the demoer just created. Skip + warn rather than blow
    //    up the consumption — the ProductConsumed record still captures
    //    the audit trail.
    if (pi) {
      org.create('ProductItemTransaction', {
        ProductItemId:          pi.Id,
        TransactionType:        'Consumed',
        QuantityChange:         -qty,
        RelatedRecordId:        pcId,
        RelatedRecord_Type__c:  'ProductConsumed',
        Description:            `Auto-generated: consumed ${qty} on WOLI ${woli.Subject || woli.LineItemNumber || woli.Id}`,
        OwnerId:                ownerId,
        CreatedDate:            now,
      });

      // 3. Decrement the ProductItem.QuantityOnHand (floored at 0).
      const before = Number(pi.QuantityOnHand) || 0;
      const after  = Math.max(0, before - qty);
      if (after === 0 && before < qty) {
        console.warn(`[WOLI_Consumed] PI ${pi.Id} would go negative (${before} - ${qty}); flooring at 0. Demo seed may need a higher quantity.`);
      }
      org.update('ProductItem', pi.Id, { QuantityOnHand: after });
    } else {
      console.warn(`[WOLI_Consumed] No ProductItem at the consuming Location for Product2 ${product2Id} — ProductConsumed ${pcId} created without a matching PIT. Seed a PI for this product at the consuming warehouse to enable inventory tracking.`);
    }

    console.info(`[WOLI_Consumed] WOLI ${woli.Id} → ProductConsumed ${pcId} (qty ${qty}${pi ? `, decremented PI ${pi.Id}` : `, no PI matched`}).`);
  }

  // Trigger on after-update when Status crosses from non-Completed → Completed.
  registerTrigger({
    name: 'WOLI_StatusConsumed_AfterUpdate',
    object: 'WorkOrderLineItem',
    when: 'afterUpdate',
    description: "On WorkOrderLineItem.Status → 'Completed' or 'Installed' (C1/Q18), generate ProductConsumed + ProductItemTransaction (Consumed) rows and decrement the matching ProductItem.QuantityOnHand at the consuming Location. 'Installed' is the NC-mobile terminal status (replacing 'Completed' in the NC Update-WOLI flow — C12). Idempotent: skips if a ProductConsumed already exists for this WOLI.",
    triggers: "WOLI Status changes to 'Completed' or 'Installed'.",
    handler: ({ org, ev }) => {
      const cur = ev.record || {};
      const prev = ev.previous || {};
      // NC partial path (Q18 + Jun-13): consume the INCREASE in Installed_Qty__c
      // — i.e. each "Apply to Quantity" on the mobile Update-WOLI flow. Multi-day
      // safe: install 2 then 6 of 10 → consume 2, then 6 (Installed 2→8).
      const delta = (Number(cur.Installed_Qty__c) || 0) - (Number(prev.Installed_Qty__c) || 0);
      if (delta > 0) { consume(org, cur, delta); return; }
      // Non-NC path: a line flipped to Completed WITHOUT installed-qty tracking
      // (desktop / change-order flows) consumes its full Quantity once. Idempotent.
      if (cur.Status === 'Completed' && prev.Status !== 'Completed' && (Number(cur.Installed_Qty__c) || 0) <= 0) {
        if (!alreadyConsumed(org, cur.Id)) consume(org, cur, Number(cur.Quantity) || 1);
      }
    },
  });

  // Trigger on after-insert in case a WOLI is created directly with Status='Completed'.
  registerTrigger({
    name: 'WOLI_StatusConsumed_AfterInsert',
    object: 'WorkOrderLineItem',
    when: 'afterInsert',
    description: "If a WorkOrderLineItem is created with Status='Completed' or 'Installed' (C1/Q18 — 'Installed' is the NC terminal status), still emit ProductConsumed + PIT.",
    triggers: "WOLI created with Status = 'Completed' or 'Installed'.",
    handler: ({ org, ev }) => {
      const cur = ev.record || {};
      // Direct-insert: if it carries an installed quantity, consume that; else a
      // Completed/Installed line with no qty tracking consumes its full Quantity.
      const curInst = Number(cur.Installed_Qty__c) || 0;
      if (curInst > 0) { consume(org, cur, curInst); return; }
      if ((cur.Status === 'Completed' || cur.Status === 'Installed') && !alreadyConsumed(org, cur.Id)) {
        consume(org, cur, Number(cur.Quantity) || 1);
      }
    },
  });
})();
