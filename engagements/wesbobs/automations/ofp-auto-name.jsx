/**
 * OFP auto-name — keep the "OFP Number" (Opportunity_Floor_Plan__c.Name) in
 * sync with the deal-specific Floor Plan Identifier (Plan_Number__c).
 *
 * Why: estimators pull a template down to the OFP and may rename the identifier
 * for this deal (e.g. "1740" -> "1740-A"). The Create-Work-Orders Floor Plan
 * dropdown already reflects that (see _ofpLabel in SpawnWorkOrdersModal.jsx),
 * but the OFP's own Name — shown as the "OFP Number" link in related lists
 * (e.g. the Project's "Opportunity Floor Plans" list) — was stamped once at
 * create and never re-synced. This trigger closes that gap so the displayed
 * OFP Number always tracks the current identifier.
 *
 * Naming convention (parity with the dropdown's _ofpLabel):
 *     Name = Plan_Number__c || Floor_Plan__c.Name || existing Name
 *
 * Fires on create (stamp) and on update (re-sync after the identifier changes).
 * The handler is idempotent: it only writes when the computed name differs from
 * the stored Name, so the org.update it issues re-fires afterUpdate, finds the
 * name already correct, and no-ops — no trigger loop.
 *
 * @apex-equivalent: OfpAutoName.compute(Opportunity_Floor_Plan__c ofp)
 * @invoked-from:    automations/ofp-auto-name.jsx (this file)
 */

function computeOfpName(org, ofp) {
  const planNum = (ofp.Plan_Number__c || '').trim();
  if (planNum) return planNum;
  const fp = ofp.Floor_Plan__c ? org.get('Floor_Plan__c', ofp.Floor_Plan__c) : null;
  const planName = (fp && fp.Name) ? String(fp.Name).trim() : '';
  // No 'OFP' fallback: a blank identifier must stay blank so the editor's
  // required-Plan validation blocks the save instead of silently naming it "OFP".
  return planName || ofp.Name || '';
}

function syncOfpName({ org, ev }) {
  const ofp = ev.record || {};
  if (!ofp.Id) return;
  const desired = computeOfpName(org, ofp);
  if (desired && ofp.Name !== desired) {
    org.update('Opportunity_Floor_Plan__c', ofp.Id, { Name: desired });
  }
}

registerTrigger({
  name: 'OFP_AutoName_Insert',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterInsert',
  description: 'Stamp OFP Number (Name) from the Floor Plan Identifier (Plan_Number__c) on create — parity with the Create-WO Floor Plan dropdown.',
  triggers: 'An Opportunity Floor Plan is created.',
  handler: syncOfpName,
});

registerTrigger({
  name: 'OFP_AutoName_Update',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterUpdate',
  description: 'Re-sync OFP Number (Name) when the Floor Plan Identifier (Plan_Number__c) changes. Idempotent — only writes when the name differs, so it will not loop.',
  triggers: 'An Opportunity Floor Plan is updated (e.g. Plan_Number__c renamed).',
  handler: syncOfpName,
});
