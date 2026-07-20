// @apex-equivalent: PermitAccountDefault (after insert)
// Pass 3 (Hannah): "When creating a permit from a work order, the account
// should default to the account on the work order." Permits are created via
// the generic related-list New on the Work Order (which sets Work_Order__c),
// so this after-insert handler back-fills Account__c from the parent Work
// Order when the creator didn't set it. Idempotent — only fills when blank,
// so an explicitly-chosen account is never overwritten.

registerTrigger({
  name: 'Permit_Account_Default',
  object: 'Permit__c',
  when: 'afterInsert',
  description: 'On Permit create, if Account is blank and a Work Order is set, default Account__c from the Work Order’s AccountId. [Pass 3 / Hannah]',
  triggers: 'Permit__c insert with Work_Order__c set and Account__c blank.',
  handler: ({ org, ev }) => {
    const p = ev.record || {};
    if (p.Account__c) return;       // respect an explicitly-set account
    if (!p.Work_Order__c) return;   // nothing to inherit from
    let wo;
    try { wo = org.get('WorkOrder', p.Work_Order__c); }
    catch (e) { return; }
    if (wo && wo.AccountId) {
      try {
        org.update('Permit__c', p.Id, { Account__c: wo.AccountId });
        console.info('[Permit_Account_Default] Permit', p.Id, 'Account defaulted from WO', wo.Id);
      } catch (e) {
        console.warn('[Permit_Account_Default] update failed', e);
      }
    }
  },
});
