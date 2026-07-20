/**
 * Builder Discount resolver (R2-14 / R2-15 / R2-16, WES/Bob's).
 *
 * Surfaces the Account's builder discount onto the Opportunity when it applies:
 *   - Opportunity.Apply_Builder_Discount__c is checked (default true), AND
 *   - the builder's discount window is active — today is within
 *     Account.Builder_Discount_Start_Date__c .. Builder_Discount_End_Date__c
 *     (blank bounds are open-ended), AND
 *   - Account.Builder_Discount_Pct__c > 0.
 *
 * Stamps Opportunity.Applied_Builder_Discount_Pct__c (0 when not applicable) so the
 * applied discount is visible on the opportunity (R2-15). This is a SEPARATE mechanism
 * from the floor-plan adj% (MO-Q2 = "Separate").
 *
 * REVIEW FLAG: how the applied % reduces the bid grand total (pre/post markup, which
 * lines) was not specified — that pricing integration is intentionally NOT wired here.
 * This automation only resolves + displays the applicable discount.
 *
 * @apex-equivalent: OpportunityBuilderDiscount.resolve(Opportunity opp)
 */
(function () {
  function _todayISO() { return new Date().toISOString().slice(0, 10); }

  function _inWindow(startISO, endISO, refISO) {
    if (startISO && refISO < String(startISO)) return false;
    if (endISO && refISO > String(endISO)) return false;
    return true;
  }

  function _resolve(org, opp) {
    // Apply ONLY when the box is explicitly checked (=== true). Undefined/null/false —
    // including a create that didn't set the field — means "do not apply", so an
    // in-window discount never applies unless the rep actually checks the box. [bugfix 2026-07-08]
    if (!opp || opp.Apply_Builder_Discount__c !== true) return 0;
    if (!opp.AccountId) return 0;
    var acct = null; try { acct = org.get('Account', opp.AccountId); } catch (_) {}
    if (!acct) return 0;
    var pct = Number(acct.Builder_Discount_Pct__c) || 0;
    if (pct <= 0) return 0;
    if (!_inWindow(acct.Builder_Discount_Start_Date__c, acct.Builder_Discount_End_Date__c, _todayISO())) return 0;
    return pct;
  }

  function _stamp(ctx) {
    var org = ctx.org, opp = ctx.ev.record || {};
    if (!opp.Id) return;
    var applied = _resolve(org, opp);
    // Re-entrant DML is suppressed by the engine's batchActive guard.
    if ((Number(opp.Applied_Builder_Discount_Pct__c) || 0) !== applied) {
      org.update('Opportunity', opp.Id, { Applied_Builder_Discount_Pct__c: applied });
    }
  }

  registerTrigger({
    name: 'Opp_BuilderDiscount_OnInsert',
    object: 'Opportunity',
    when: 'afterInsert',
    description: 'On Opportunity create, resolve + stamp Applied_Builder_Discount_Pct__c from the Account builder discount (respecting the discount window + the Apply Builder Discount flag). [R2-14/15/16]',
    triggers: 'An Opportunity is created.',
    handler: _stamp,
  });

  registerTrigger({
    name: 'Opp_BuilderDiscount_OnUpdate',
    object: 'Opportunity',
    when: 'afterUpdate',
    fields: ['AccountId', 'Apply_Builder_Discount__c'],
    description: 'On Opportunity Account or Apply-Builder-Discount change, re-resolve + stamp Applied_Builder_Discount_Pct__c. [R2-14/15/16]',
    triggers: 'Opportunity.AccountId or Apply_Builder_Discount__c changes.',
    handler: _stamp,
  });
})();
