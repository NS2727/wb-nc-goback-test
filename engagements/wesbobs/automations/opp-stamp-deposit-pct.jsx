/**
 * Opportunity-stamp-deposit-pct (T8.K.F, per Matt round-6 refinement).
 *
 * When an Opportunity is created, stamp `Required_Deposit_Pct__c` from
 * the parent Account's `Default_Deposit_Pct__c`. If the Account doesn't
 * have a value, fall back to the org default constant (20%).
 *
 * `Opportunity.Deposit_Amount__c` is a Formula (= pct × Amount) — it
 * computes live from whatever pct ends up on the Opp. We only stamp the
 * pct; the amount falls out for free.
 *
 * Rep can override `Required_Deposit_Pct__c` on the Opp after create.
 * The formula updates live; no second automation needed.
 *
 * Trusted Builder accounts (Toll Brothers seeded at 0%) inherit 0% →
 * Deposit_Amount__c = $0 → Balance_Due__c = GrandTotal. Demonstrates the
 * trusted-account skip-deposit story.
 *
 * @sf-equivalent: Record-triggered before-save Flow on Opportunity. The
 *                 20% constant maps to a Custom Metadata Type record:
 *                 POC_Defaults__mdt.Default_Deposit_Pct__c. Build phase
 *                 creates the CMT; this constant is the POC placeholder.
 * @invoked-from:  automations/opp-stamp-deposit-pct.jsx (this file)
 */

// @sf-equivalent: Custom Metadata Type POC_Defaults__mdt.Default_Deposit_Pct__c
// Build-phase deployment will create a CMT row holding this value; the
// stamp logic below will read from CMT instead of this constant. Single
// source of truth for the org-wide deposit default.
const ORG_DEFAULT_DEPOSIT_PCT = 0.20;

registerTrigger({
  name: 'Opp_Stamp_Deposit_Pct',
  object: 'Opportunity',
  when: 'afterInsert',
  description: 'On Opportunity create, stamp Required_Deposit_Pct__c from Account.Default_Deposit_Pct__c (falls back to 20% org-default constant). Deposit_Amount__c is a Formula that consumes the pct — no separate amount-stamp needed.',
  triggers: 'Opportunity is created.',
  handler: ({ org, ev }) => {
    const opp = ev.record || {};

    // Don't overwrite a value that came in on the insert (e.g. from a flow
    // that explicitly set it). Stamp only when blank.
    if (opp.Required_Deposit_Pct__c != null && opp.Required_Deposit_Pct__c !== '') {
      return;
    }

    let pct = null;
    if (opp.AccountId) {
      const acc = org.get('Account', opp.AccountId);
      if (acc && acc.Default_Deposit_Pct__c != null && acc.Default_Deposit_Pct__c !== '') {
        pct = Number(acc.Default_Deposit_Pct__c);
      }
    }
    if (pct == null || Number.isNaN(pct)) {
      pct = ORG_DEFAULT_DEPOSIT_PCT;
    }

    org.update('Opportunity', opp.Id, { Required_Deposit_Pct__c: pct });
  },
});
