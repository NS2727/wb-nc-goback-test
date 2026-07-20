// @apex-equivalent: GoBackPricingService.rollup(Id workOrderId)
// @invoked-from: WorkOrderLineItem after-insert / after-update / after-delete
/**
 * GoBack pricing rollup (Work Item 3).
 *
 * NC prices go-back line items off Product2.Unit_Price__c (there is no NC price
 * book and no WO-level Pricebook2Id). No existing automation rolls line-item
 * money onto the Work Order — WO_Rollups handles only notes + phase stamps — so
 * this trigger materializes the go-back's money onto the parent record:
 *
 *   Subtotal      = SUM(child WorkOrderLineItem.TotalPrice)   (discount lines carry a negative amount)
 *   GoBack_Tax__c = Subtotal x Jurisdiction Tax_Rate__c / 100 (Percent; e.g. 8.1 => 8.1%)
 *   GrandTotal    = Subtotal + GoBack_Tax__c
 *
 * Writing real totals (not a UI-only sum) lets the invoice and any downstream
 * Acumatica consumer read persisted values. Mirrors the WO_Rollups single-
 * dispatch idiom; keyed only off ev.record.WorkOrderId (no prior record needed).
 *
 * Touches: WorkOrderLineItem (trigger), WorkOrder, Jurisdiction__c.
 * DEPENDS: schema WorkOrder.Subtotal + WorkOrder.GoBack_Tax__c (Work Item 1).
 */

function _rollupPricingToWO(org, woId) {
  if (!woId) return;
  let wo;
  try { wo = org.get('WorkOrder', woId); }
  catch (_) { return; /* WO already deleted — nothing to roll up */ }
  if (!wo) return;

  // Sum every sibling WOLI. TotalPrice is a Formula
  // (UnitPrice * Quantity * (1 - Discount/100)); the org layer does not
  // materialize formulas inline, and the rollup engine may not have recomputed
  // TotalPrice before this trigger fires — so compute each line amount from the
  // raw fields (identical to the TotalPrice formula) to stay race-proof.
  // Discount / Reduction lines carry a negative UnitPrice, so they net down.
  const lineTotal = (li) => {
    const qty  = Number(li.Quantity)  || 0;
    const unit = Number(li.UnitPrice) || 0;
    const disc = Number(li.Discount)  || 0;   // line-level percent
    return unit * qty * (1 - disc / 100);
  };
  const lines = org.list('WorkOrderLineItem', li => li.WorkOrderId === woId);
  const subtotal = Math.round(lines.reduce((s, li) => s + lineTotal(li), 0) * 100) / 100;

  // Sales tax from the WO's Jurisdiction (Percent). NOT WorkOrder.Tax_Rate__c,
  // and NOT a cross-object formula (materialization onto the record is not
  // guaranteed) — read the Jurisdiction rate directly.
  let rate = 0;
  if (wo.Jurisdiction__c) {
    try {
      const j = org.get('Jurisdiction__c', wo.Jurisdiction__c);
      rate = Number(j && j.Tax_Rate__c) || 0;
    } catch (_) { rate = 0; }
  }
  const tax   = Math.round(subtotal * rate) / 100;  // subtotal * (rate/100), to cents
  const grand = subtotal + tax;

  // Only write changed keys (avoid pointless LastModified churn / re-entrancy).
  const patch = {};
  if ((Number(wo.Subtotal)      || 0) !== subtotal) patch.Subtotal      = subtotal;
  if ((Number(wo.GoBack_Tax__c) || 0) !== tax)      patch.GoBack_Tax__c = tax;
  if ((Number(wo.GrandTotal)    || 0) !== grand)    patch.GrandTotal    = grand;

  if (Object.keys(patch).length === 0) return;
  org.update('WorkOrder', woId, patch);
  console.info(
    `[GoBack_Pricing_Rollup] WO ${woId} (${wo.WorkOrderNumber}) — ` +
    `subtotal ${subtotal}, tax ${tax} (@${rate}%), grand ${grand}.`
  );
}

registerTrigger({
  name: 'GoBack_Pricing_FromWOLI_Update',
  object: 'WorkOrderLineItem',
  when: 'afterUpdate',
  fields: ['TotalPrice', 'Quantity', 'UnitPrice', 'Discount', 'WorkOrderId', 'Status'],
  description: 'Rolls WorkOrderLineItem TotalPrice up onto WorkOrder.Subtotal, derives GoBack_Tax__c from the WO Jurisdiction Tax_Rate__c, and sets GrandTotal = Subtotal + Tax so the go-back invoice and downstream consumers read real totals.',
  triggers: 'TotalPrice / Quantity / UnitPrice / Discount / WorkOrderId / Status changes on a Work Order Line Item.',
  handler: ({ org, ev }) => {
    const li = ev.record || {};
    _rollupPricingToWO(org, li.WorkOrderId);
  },
});

registerTrigger({
  name: 'GoBack_Pricing_FromWOLI_Insert',
  object: 'WorkOrderLineItem',
  when: 'afterInsert',
  description: 'On Work Order Line Item insert, refreshes the parent Work Order pricing rollup (Subtotal / Tax / Grand Total).',
  triggers: 'A Work Order Line Item is created.',
  handler: ({ org, ev }) => {
    const li = ev.record || {};
    _rollupPricingToWO(org, li.WorkOrderId);
  },
});

registerTrigger({
  name: 'GoBack_Pricing_FromWOLI_Delete',
  object: 'WorkOrderLineItem',
  when: 'afterDelete',
  description: 'On Work Order Line Item delete, refreshes the parent Work Order pricing rollup so a removed line stops contributing to Subtotal / Tax / Grand Total.',
  triggers: 'A Work Order Line Item is deleted.',
  handler: ({ org, ev }) => {
    const li = ev.record || {};
    _rollupPricingToWO(org, li.WorkOrderId);
  },
});
