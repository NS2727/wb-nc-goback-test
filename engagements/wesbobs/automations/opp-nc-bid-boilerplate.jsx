/**
 * NC Opportunity bid-doc boilerplate seeding (Jun-18, Matt).
 *
 * On creation of a NEW CONSTRUCTION Opportunity, stamp the builder bid-document
 * boilerplate onto the Opportunity's rich-text fields (Bid_Includes__c,
 * Bid_Notes__c) when they are blank. Previously this boilerplate lived ONLY in
 * the Floor Plan LWC as a display-time fallback (shown when the Opp fields were
 * empty), so it wasn't editable/queryable on the record. Now it is pre-populated
 * on the record itself; the LWC keeps its fallback for display safety.
 *
 * NC detection: Opportunity RecordType DeveloperName starts with "NC_" (the
 * NC_Production / NC_Custom record types). Falls back to Department = New
 * Construction when no RecordType is set.
 *
 * Source text: the live BID_INCLUDES / BID_NOTES constants from bid-pricing.jsx
 * when in scope (single source of truth); an inline copy is kept as a safety
 * fallback so the automation is self-sufficient if load order ever changes.
 *
 * @apex-equivalent: OpportunityNcBidBoilerplate.stamp(Opportunity opp)
 * @invoked-from:    automations/opp-nc-bid-boilerplate.jsx (this file)
 */
(function () {

  // Safety copies — keep in sync with bid-pricing.jsx BID_INCLUDES / BID_NOTES.
  const FALLBACK_INCLUDES = [
    'Venting of range, dryer and bath fans',
    'Dryer Box, model DBX1000',
    '18" × 6" pass-through grill in utility',
    'Low volt permit and wire',
    'Cut heat holes and framing straps',
    'Duct seal',
    'Seal all supply and return vents to protect from dust',
    'Duct test',
  ];
  const FALLBACK_NOTES = [
    'Drain stub for air handler provided by plumber.',
    'Water heater by others.',
    'Water heater venting and the final hook up provided by others.',
    'Kitchen hood exhaust field test (per M1505.4.4.3.1) by others.',
    'Energy Star options not included in bid pricing.',
    'Acoustical engineering and attenuation for heat pump to be provided by others.',
    'System design includes replacing the utility room fan with the ERV return vent.',
    'Mandatory duct test per R403.3.3.6',
  ];
  const FALLBACK_EXCLUSIONS = [
    'Taxes and permits not itemized above.',
    'Structural or architectural modifications.',
    'Electrical service upgrades or panel work.',
    'Gas service installation or meter set.',
    'Underground gas piping (unless listed under Options above).',
  ];
  const FALLBACK_PAYMENT_TERMS = '35% due at Rough-In completion. 65% due at Trim completion. Retention (if applicable) due upon Final Inspection approval. All invoices net 30 days. Price valid for 30 days from date of bid. Pricing subject to change based on final plan review and current energy code. Permit fees billed at cost where not itemized.';

  const _isBlank = (v) => v == null || String(v).trim() === '';

  // R2-12: build the Payment Terms block for a given term (default Net 30) by folding
  // the selected term into the standard invoice-terms clause. Rebuilt from the base
  // template each time, so a re-stamp reflects the current term.
  function _buildPayStr(term) {
    const base = (typeof BID_PAYMENT_TERMS !== 'undefined' && BID_PAYMENT_TERMS) ? BID_PAYMENT_TERMS : FALLBACK_PAYMENT_TERMS;
    return base.replace(/All invoices net 30 days\./i, 'Invoices ' + (term || 'Net 30') + '.');
  }

  registerTrigger({
    name: 'Opp_NC_BidBoilerplate',
    object: 'Opportunity',
    when: 'afterInsert',
    description: 'On New Construction Opportunity create, (a) inherit builder-account defaults onto the Opp when blank — Payment Terms (CC-1), Rough-In/Trim/Retention billing % (CC-2), Wrap Insurance % (CC-3) — all editable per job; and (b) pre-populate the builder bid-document boilerplate (Bid Includes, Bid Notes, Payment Terms block) onto the Opportunity rich-text fields when blank, so the boilerplate lives on the record (editable) rather than only as an LWC display fallback.',
    triggers: 'A New Construction Opportunity is created.',
    handler: ({ org, ev }) => {
      const opp = ev.record || {};

      // NC gate — prefer the RecordType (NC_Production / NC_Custom), fall back to
      // Department when no RecordType is set on the record.
      if (opp.RecordTypeId) {
        const rt = org.get('RecordType', opp.RecordTypeId);
        if (!rt || !String(rt.DeveloperName || '').startsWith('NC_')) return;
      } else if (opp.Department__c !== 'New Construction') {
        return;
      }

      // Use the live LWC constants when in scope (single source of truth); else
      // the inline safety copies. (typeof guard is safe for undeclared globals.)
      const incArr   = (typeof BID_INCLUDES !== 'undefined' && Array.isArray(BID_INCLUDES) && BID_INCLUDES.length) ? BID_INCLUDES : FALLBACK_INCLUDES;
      const notesArr = (typeof BID_NOTES    !== 'undefined' && Array.isArray(BID_NOTES)    && BID_NOTES.length)    ? BID_NOTES    : FALLBACK_NOTES;
      const exclArr  = (typeof BID_EXCLUSIONS !== 'undefined' && Array.isArray(BID_EXCLUSIONS) && BID_EXCLUSIONS.length) ? BID_EXCLUSIONS : FALLBACK_EXCLUSIONS;
      const patch = {};

      // CC-1/CC-2/CC-3: inherit builder-account defaults onto the new NC Opportunity
      // (blank-only, so anything set on the create form wins). All stay editable on the
      // Opp for per-job overrides.
      //   · Payment_Terms__c        ← Account.Payment_Terms__c            (CC-1)
      //   · Rough/Trim/Retention %  ← Account.Default_*_Billing_Pct__c    (CC-2)
      //   · Wrap_Insurance_Pct__c   ← Account.Wrap_Insurance_Pct__c       (CC-3)
      const _numOrNull = (v) => (v === '' || v == null || !Number.isFinite(Number(v))) ? null : Number(v);
      const acct = opp.AccountId ? org.get('Account', opp.AccountId) : null;
      if (acct) {
        if (_isBlank(opp.Payment_Terms__c) && !_isBlank(acct.Payment_Terms__c)) patch.Payment_Terms__c = acct.Payment_Terms__c;
        if (_isBlank(opp.Rough_In_Billing_Pct__c)  && _numOrNull(acct.Default_Rough_In_Billing_Pct__c)  !== null) patch.Rough_In_Billing_Pct__c  = _numOrNull(acct.Default_Rough_In_Billing_Pct__c);
        if (_isBlank(opp.Trim_Billing_Pct__c)      && _numOrNull(acct.Default_Trim_Billing_Pct__c)      !== null) patch.Trim_Billing_Pct__c      = _numOrNull(acct.Default_Trim_Billing_Pct__c);
        if (_isBlank(opp.Retention_Billing_Pct__c) && _numOrNull(acct.Default_Retention_Billing_Pct__c) !== null) patch.Retention_Billing_Pct__c = _numOrNull(acct.Default_Retention_Billing_Pct__c);
        if (_isBlank(opp.Wrap_Insurance_Pct__c)    && _numOrNull(acct.Wrap_Insurance_Pct__c)            !== null) patch.Wrap_Insurance_Pct__c    = _numOrNull(acct.Wrap_Insurance_Pct__c);
      }

      // R2-12/CC-1: fold the effective Payment Terms (account-stamped value wins over the
      // record's current value) into the bid Payment Terms block.
      const payStr = _buildPayStr(patch.Payment_Terms__c || opp.Payment_Terms__c);

      if (_isBlank(opp.Bid_Includes__c)) patch.Bid_Includes__c = incArr.join('\n');
      if (_isBlank(opp.Bid_Notes__c))    patch.Bid_Notes__c    = notesArr.join('\n');
      if (_isBlank(opp.Bid_Exclusions__c))    patch.Bid_Exclusions__c    = exclArr.join('\n');
      if (_isBlank(opp.Bid_Payment_Terms__c)) patch.Bid_Payment_Terms__c = payStr;

      if (Object.keys(patch).length) {
        org.update('Opportunity', opp.Id, patch);
        console.info('[Opp_NC_BidBoilerplate] Stamped bid boilerplate on NC Opp', opp.Id, Object.keys(patch));
      }
    },
  });

  // R2-12: re-stamp the Payment Terms block when the picklist changes on Save
  // (record-triggered). If Payment Terms is CLEARED (non-null → null/blank), leave
  // the existing block untouched.
  registerTrigger({
    name: 'Opp_NC_PaymentTerms_ReStamp',
    object: 'Opportunity',
    when: 'afterUpdate',
    fields: ['Payment_Terms__c'],
    description: 'On NC Opportunity Payment Terms change, re-stamp the Bid Payment Terms block with the newly-selected term. If Payment Terms is cleared (non-null → null/blank), the block is left as-is. [R2-12]',
    triggers: 'Opportunity.Payment_Terms__c changes to a non-blank value.',
    handler: ({ org, ev }) => {
      const opp = ev.record || {};
      const before = ev.before || {};
      if (opp.RecordTypeId) {
        const rt = org.get('RecordType', opp.RecordTypeId);
        if (!rt || !String(rt.DeveloperName || '').startsWith('NC_')) return;
      } else if (opp.Department__c !== 'New Construction') {
        return;
      }
      const newTerm = opp.Payment_Terms__c;
      if (_isBlank(newTerm)) return;                                          // cleared → leave block alone
      if (String(newTerm) === String(before.Payment_Terms__c || '')) return; // no real change
      org.update('Opportunity', opp.Id, { Bid_Payment_Terms__c: _buildPayStr(newTerm) });
      console.info('[Opp_NC_PaymentTerms_ReStamp] Re-stamped Payment Terms on Opp', opp.Id, '→', newTerm);
    },
  });

})();
