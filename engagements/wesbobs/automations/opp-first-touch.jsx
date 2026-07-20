/**
 * Opportunity first-touch follow-up Task (T8.F, per Bobby's round-2 feedback).
 *
 * When a non-NC Opportunity is created (Retail / Commercial / Solar /
 * Solutions), a follow-up Task is auto-created so the sales rep has a
 * concrete first-contact action on their queue. NC Opportunities skip
 * this — their next step is the Floor Plan / Bid Matrix workflow, not a
 * customer phone call.
 *
 * RT gating: hides on NC_Production / NC_Custom (the catalog of NC
 * Opportunity RTs). Anything else — or an Opp without an RT — is
 * treated as direct-to-customer and gets the touch Task.
 */

const NC_OPP_RT_DEVNAMES = new Set(['NC_Production', 'NC_Custom']);

registerTrigger({
  name: 'Opp_FirstTouch_Followup',
  object: 'Opportunity',
  when: 'afterInsert',
  description: 'When a non-NC Opportunity is created (Retail / Commercial / Solar / Solutions), spawns a first-touch Call Task so the sales rep has a concrete next-step on their queue. NC Opportunities skip — their next step is the Floor Plan / Bid Matrix flow, not a phone call.',
  triggers: 'Opportunity is created with a non-NC RecordType (or no RecordType).',
  handler: ({ org, ev }) => {
    const o = ev.record || {};
    // Resolve RT.DeveloperName for gating
    let rtDevName = null;
    if (o.RecordTypeId) {
      const rt = org.get ? org.get('RecordType', o.RecordTypeId) : null;
      rtDevName = rt?.DeveloperName || null;
    }
    if (rtDevName && NC_OPP_RT_DEVNAMES.has(rtDevName)) {
      console.info(`[Opp_FirstTouch] Opp ${o.Id} RT '${rtDevName}' is NC — skip.`);
      return;
    }
    const ownerId = o.OwnerId;
    if (!ownerId) {
      console.warn(`[Opp_FirstTouch] Opp ${o.Id} has no OwnerId — skip.`);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const subject = `Initial customer outreach — ${o.Name || 'Opportunity'}`;
    org.create('Task', {
      Subject:      subject,
      ActivityDate: today,
      Status:       'Not Started',
      Priority:     'High',
      Type:         'Call',
      OwnerId:      ownerId,
      OwnerType__c: 'User',
      WhoId:        o.ContactId || null,
      WhatId:       o.Id,
      WhatType__c:  'Opportunity',
      Description:  `Auto-generated first-touch task. ${rtDevName ? `Opportunity RT: ${rtDevName}.` : 'Opportunity has no RecordType.'} Reach out to confirm scope and walk the customer through next steps.`,
    });
    if (typeof window !== 'undefined' && typeof window.pushToast === 'function') {
      window.pushToast({
        kind: 'info',
        msg: `First-touch Task created for ${o.Name || 'this Opportunity'}`,
      });
    }
  },
});
