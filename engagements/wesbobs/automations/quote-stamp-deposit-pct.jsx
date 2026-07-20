/**
 * Quote-stamp-deposit-pct (T8.K.F, per Matt round-6 refinement).
 *
 * When a Quote is created, stamp `Required_Deposit_Pct__c` from the
 * parent Opportunity. The Opp value was itself stamped from the Account
 * (or fell back to the 20% org default) by `opp-stamp-deposit-pct.jsx`,
 * so this propagates that decision down to the Quote.
 *
 * Rep can override `Required_Deposit_Pct__c` on the Quote independently
 * after create — useful when negotiating a one-off deposit different
 * from the Account/Opp default. `Quote.Deposit_Amount__c` is a Formula
 * (= pct × GrandTotal) so the dollar amount updates live as either the
 * pct or the GrandTotal (incl. rebate QLIs) changes.
 *
 * @sf-equivalent: Record-triggered before-save Flow on Quote.
 * @invoked-from:  automations/quote-stamp-deposit-pct.jsx (this file)
 */

registerTrigger({
  name: 'Quote_Stamp_Deposit_Pct',
  object: 'Quote',
  when: 'afterInsert',
  description: 'On Quote create, stamp Required_Deposit_Pct__c from the parent Opportunity. Quote.Deposit_Amount__c is a Formula that consumes the pct — no amount-stamp needed.',
  triggers: 'Quote is created.',
  handler: ({ org, ev }) => {
    const q = ev.record || {};

    // Honor an explicit value provided at insert time.
    if (q.Required_Deposit_Pct__c != null && q.Required_Deposit_Pct__c !== '') {
      return;
    }

    if (!q.OpportunityId) return;
    const opp = org.get('Opportunity', q.OpportunityId);
    if (!opp) return;

    const pct = (opp.Required_Deposit_Pct__c != null && opp.Required_Deposit_Pct__c !== '')
      ? Number(opp.Required_Deposit_Pct__c)
      : null;

    if (pct == null || Number.isNaN(pct)) return;

    org.update('Quote', q.Id, { Required_Deposit_Pct__c: pct });
  },
});
