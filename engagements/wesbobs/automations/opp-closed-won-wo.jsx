/**
 * Opportunity Closed Won → WorkOrder (WES/Bob's, T1.9).
 *
 * **DISABLED BY DEFAULT 2026-05-05.** Retail-side closed-won fanout has
 * moved to manual creation via the "New Work Order" quick action on the
 * Opportunity layout, which now exposes a "Create Appointment"
 * checkbox + "Appointment Type" dropdown to spawn the SA inline.
 * The automation is preserved with `defaultEnabled: false` so it can
 * be flipped back on from Demo Controls → Automations during a
 * presentation without code changes.
 *
 * NC types (New Construction - Production / Custom) continue through
 * automations/closed-won-project.jsx unchanged.
 *
 * Original behavior (for re-enable reference):
 * When an Opportunity flips to StageName = 'Closed Won' AND its Type is one
 * of the WorkOrder-bound categories (Retrofit, Service, Retail, Replacement),
 * spawn a WorkOrder. FSL auto-spawns the primary ServiceAppointment from
 * the WorkType.
 *
 * Type → WorkType derivation:
 *   Retrofit       → Replacement Install
 *   Service        → Service
 *   Retail         → Install
 *   Replacement    → Replacement Install
 *
 * Builder - Production / Builder - Custom are intentionally NOT routed here.
 * They go through automations/closed-won-project.jsx (PMT_Project flow).
 * That existing automation currently only fires when Account.Program__c is
 * present — a separate future pass will upgrade it to find-or-create the
 * Program for both Production and Custom Builder Opportunities.
 *
 * Idempotency: short-circuits if a WorkOrder is already linked to this Opp
 * via WorkOrder.Opportunity_Id__c.
 */

const TYPE_TO_WORKTYPE = {
  'Retail':     'Install',
  'Commercial': 'Install',
  'Solar':      'Install',
  'Solutions':  'Install',
};

registerTrigger({
  name: 'OppClosedWon_SpawnWorkOrder',
  object: 'Opportunity',
  when: 'afterUpdate',
  fields: ['StageName'],
  // T8.I.Q — default OFF per Bobby. Presenter flips it on in the
  // Demo Controls → Automations panel before showing the auto-spawn.
  defaultEnabled: false,
  description: 'On Closed Won, spawns the install Work Order + primary Service Appointment for retail-style Opportunity Types (Retail / Commercial / Solar / Solutions) and copies the Opportunity Products down as Work Order Line Items. Smart short-circuit: estimate-only WOs (where every SA is an estimate-type visit) DO NOT block this — the install WO is still created. Any non-estimate SA on a related WO blocks creation (the install was already started manually). Default-OFF as of T8.I.Q.',
  triggers: 'Opportunity.StageName changes to "Closed Won" AND Type is one of: Retail, Commercial, Solar, Solutions.',
  handler: ({ org, ev }) => {
    const before = ev.before || {};
    const opp    = ev.record || {};

    // Only fire on the transition into Closed Won.
    if (before.StageName === 'Closed Won') return;
    if (opp.StageName   !== 'Closed Won') return;

    // Only fire on Types that route to WorkOrder. Builder - Production /
    // Builder - Custom go to closed-won-project.jsx instead.
    const wtName = TYPE_TO_WORKTYPE[opp.Type];
    if (!wtName) {
      console.info(`[OppClosedWon_WO] Opp ${opp.Id} Type '${opp.Type}' is not WorkOrder-bound — skip.`);
      return;
    }

    if (!opp.AccountId) {
      console.info(`[OppClosedWon_WO] Opp ${opp.Id} has no AccountId — skip.`);
      return;
    }
    if (!opp.Brand__c) {
      console.warn(`[OppClosedWon_WO] Opp ${opp.Id} has no Brand__c set — defaulting WorkOrder Brand__c to 'WES'.`);
    }

    // Smart idempotency: only skip when an existing WO has at least one
    // non-estimate Service Appointment under it. Estimate-only WOs (e.g. an
    // OSR sales-visit WO created earlier in the Opportunity lifecycle) do
    // NOT block creation of the install WO at Closed Won — that's the
    // whole point of having two separate WOs.
    //
    // Estimate-style WorkType names: anything that's a sales / inspection
    // visit rather than an install or service action. Conservative list —
    // can be extended via a custom field on WorkType later.
    const ESTIMATE_WORKTYPE_NAMES = new Set([
      'Estimate Visit',
      'Field Mgr Visit',
      'Pre-Inspection',
    ]);
    const existingWos = org.query('WorkOrder', {
      where: w => w.Opportunity_Id__c === opp.Id,
    }) || [];

    let blockingWo = null;
    for (const exWo of existingWos) {
      const sas = org.query('ServiceAppointment', {
        where: s => s.WorkOrderId === exWo.Id,
      }) || [];
      if (sas.length === 0) {
        // No SAs at all — can't tell if this is estimate-only or stale.
        // Treat as non-blocking (probably an empty container WO).
        continue;
      }
      const hasNonEstimateSA = sas.some(sa => {
        const wtRow = sa.WorkTypeId ? org.get('WorkType', sa.WorkTypeId) : null;
        if (!wtRow) return true; // unknown WorkType → assume non-estimate (safer)
        return !ESTIMATE_WORKTYPE_NAMES.has(wtRow.Name);
      });
      if (hasNonEstimateSA) {
        blockingWo = exWo;
        break;
      }
    }
    if (blockingWo) {
      console.info(
        `[OppClosedWon_WO] WorkOrder ${blockingWo.Id} (${blockingWo.Subject}) already ` +
        `has a non-estimate Service Appointment for Opp ${opp.Id} — skip.`
      );
      return;
    }

    // Resolve WorkType by Name for the FSL auto-spawn behavior.
    const wt = org.query('WorkType', {
      where: t => t.Name === wtName,
      limit: 1,
    })[0];
    if (!wt) {
      console.warn(`[OppClosedWon_WO] WorkType '${wtName}' not found in org — creating WO without WorkTypeId.`);
    }

    // Resolve a primary Contact for the WO if Opp has a primary or any.
    let contactId = opp.ContactId || null;
    if (!contactId) {
      const c = org.query('Contact', {
        where: c => c.AccountId === opp.AccountId,
        limit: 1,
      })[0];
      contactId = c ? c.Id : null;
    }

    // Resolve a Service Address from the Account (BillingStreet etc.).
    const acc = org.get('Account', opp.AccountId);
    const street = acc?.BillingStreet || acc?.ShippingStreet || '';
    const city   = acc?.BillingCity   || acc?.ShippingCity   || '';
    const state  = acc?.BillingState  || acc?.ShippingState  || '';
    const zip    = acc?.BillingPostalCode || acc?.ShippingPostalCode || '';

    const wo = org.create('WorkOrder', {
      Subject: opp.Name,
      AccountId: opp.AccountId,
      ContactId: contactId,
      OwnerId: opp.OwnerId,
      Brand__c: opp.Brand__c || 'WES',
      Jurisdiction__c: opp.Jurisdiction__c || null,   // T2-1: cascade permitting authority Opp → WO
      Status: 'New',
      Priority: 'Medium',
      Description: opp.Description || `Auto-created from Opportunity ${opp.Name} (Closed Won).`,
      WorkTypeId: wt ? wt.Id : null,
      Pricebook2Id: opp.Pricebook2Id || null,
      Opportunity_Id__c: opp.Id,
      Street: street,
      City: city,
      State: state,
      PostalCode: zip,
    });

    // Copy OpportunityLineItems → WorkOrderLineItems. By the time an Opp
    // hits Closed Won, the products on it are the agreed-upon BOM, so this
    // is the moment to roll them down to the install Work Order. Mirrors
    // the manual "Copy Products to Work Order" checkbox on the New Work
    // Order quick action; CSRs can still delete or amend the WOLIs after.
    const olis = org.query('OpportunityLineItem', {
      where: o => o.OpportunityId === opp.Id,
    }) || [];
    let woliCount = 0;
    for (const oli of olis) {
      org.create('WorkOrderLineItem', {
        Subject:     oli.Name || '',
        WorkOrderId: wo.Id,
        Product2Id:  oli.Product2Id || null,
        Description: oli.Description || null,
        Status:      'New',
        Quantity:    Number(oli.Quantity) || 1,
        UnitPrice:   Number(oli.UnitPrice) || 0,
        Discount:    Number(oli.Discount) || 0,
        OwnerId:     opp.OwnerId,
        // T2-9: inherit asset-worthiness from the product so close-on-WO mints Assets only for equipment.
        Is_Asset__c: (() => { try { return oli.Product2Id ? org.get('Product2', oli.Product2Id)?.Is_Asset__c === true : false; } catch(_) { return false; } })(),
      });
      woliCount += 1;
    }

    // FSL behavior: a WorkOrder created with a WorkTypeId auto-spawns one
    // primary ServiceAppointment with the WorkType's standard duration. We
    // simulate that here so the demo shows the SA in the dispatch list.
    // Duration is normalized to hours (matches SA.Duration label / how the
    // manual New Work Order quick action stamps it).
    if (wt) {
      const rawDur = Number(wt.EstimatedDuration);
      const isMinutes = String(wt.DurationType || 'Minutes').toLowerCase() === 'minutes';
      const hours = !rawDur ? 2 : (isMinutes ? rawDur / 60 : rawDur);
      org.create('ServiceAppointment', {
        Subject: `${wtName} — ${acc ? acc.Name : opp.Name}`,
        WorkOrderId: wo.Id,
        AccountId: opp.AccountId,
        ContactId: contactId,
        OwnerId: opp.OwnerId,
        Brand__c: opp.Brand__c || 'WES',
        Status: 'None',
        WorkTypeId: wt.Id,
        Duration: Math.round(hours * 100) / 100,
        DurationType: 'Hours',
      });
    }

    const parts = ['Work Order'];
    if (woliCount > 0) parts.push(`${woliCount} line item${woliCount === 1 ? '' : 's'}`);
    if (wt)            parts.push('Service Appointment');
    pushToast({
      msg: `${parts.join(' + ')} created on Closed Won (${opp.Type})`,
      kind: 'info',
    });
  },
});
