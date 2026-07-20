/**
 * Case first-touch follow-up Task (T8.C, per Bobby's round-2 feedback).
 *
 * When a Case is created via an indirect channel — anything other than a
 * live phone call — a follow-up Task is auto-created so the CSR has a
 * concrete next-step on their queue. A phone-origin Case is itself the
 * first touch, so no Task is generated for that origin.
 *
 * Indirect channels (config below): Email, Web, Walk-in, Tech Field
 * Visit, FS Mobile App, Other. Adjust INDIRECT_ORIGINS as the Origin
 * picklist evolves — anything not listed is treated as direct (no Task).
 */

const INDIRECT_ORIGINS = new Set([
  'Email',
  'Web',
  'Walk-in',
  'Tech Field Visit',
  'FS Mobile App',
  'Other',
]);

registerTrigger({
  name: 'Case_FirstTouch_Followup',
  object: 'Case',
  when: 'afterInsert',
  description: 'When a Case is created via an indirect channel (Email / Web / Walk-in / Tech Field Visit / FS Mobile App / Other), spawns a follow-up Call Task so the CSR has a concrete first-contact action on their queue. Phone-origin Cases skip — the call IS the first touch.',
  triggers: 'Case is created with Origin in (Email, Web, Walk-in, Tech Field Visit, FS Mobile App, Other).',
  handler: ({ org, ev }) => {
    const c = ev.record || {};
    if (!INDIRECT_ORIGINS.has(c.Origin)) {
      console.info(`[Case_FirstTouch] Case ${c.Id} Origin '${c.Origin}' is direct — skip.`);
      return;
    }
    const ownerId = c.OwnerId;
    if (!ownerId) {
      console.warn(`[Case_FirstTouch] Case ${c.Id} has no OwnerId — skip.`);
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const subject = `Initial customer outreach — ${c.Subject || c.Name || 'Case'}`;
    org.create('Task', {
      Subject:      subject,
      ActivityDate: today,
      Status:       'Not Started',
      Priority:     'High',
      Type:         'Call',
      OwnerId:      ownerId,
      OwnerType__c: 'User',
      WhatId:       c.Id,
      WhatType__c:  'Case',
      Description:  `Auto-generated first-touch task. Case Origin: ${c.Origin}. Reach out to confirm the issue and next steps.`,
    });
    if (typeof window !== 'undefined' && typeof window.pushToast === 'function') {
      window.pushToast({
        kind: 'info',
        msg: `First-touch Task created for ${c.Origin} Case`,
      });
    }
  },
});
