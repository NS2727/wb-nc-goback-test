// @apex-equivalent: NCOppStageTaskService (record-triggered Flow on Opportunity)
// @invoked-from: Opportunity afterUpdate — StageName changes
// C-post: NC Opportunity stage-change Task automations per the process diagram.
// WhatId = Opportunity (not WO — these are pre-WO tasks).
//
// Pass 3 fixes:
//   · Registered in manifest.json ("NC_Opp_Stage_Tasks") — the module existed
//     but was never listed in manifest.automations, so it never loaded/fired.
//   · ev.previous → ev.before (the org event payload carries `before`;
//     `previous` is always undefined).
//   · Due date is now +3 BUSINESS days (skips Sat/Sun).
//   · Idempotency guard — re-entering Estimate Sent doesn't duplicate the Task.

(function () {

const FOLLOWUP_SUBJECT = 'Follow up on estimate acceptance';

// Adds N business days (Mon–Fri) to today, returns YYYY-MM-DD.
function addBusinessDaysISO(n) {
  const d = new Date();
  let added = 0;
  while (added < n) {
    d.setDate(d.getDate() + 1);
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return d.toISOString().slice(0, 10);
}

registerTrigger({
  name: 'NC_Opp_EstimateSent_Task',
  object: 'Opportunity',
  when: 'afterUpdate',
  fields: ['StageName'],
  description: 'When an NC Opportunity StageName transitions to "Estimate Sent", creates a follow-up Task ("Follow up on estimate acceptance", due +3 business days) for the Opportunity owner. Per the NC process diagram teal Create Task box below "Update Opportunity Status to Estimate Sent". [NC Process Diagram / C-post]',
  triggers: 'Opportunity.StageName changes to "Estimate Sent" on an NC_Production or NC_Custom RecordType.',
  handler: ({ org, ev }) => {
    const cur    = ev.record || {};
    const before = ev.before || {};

    // Only fire on the transition INTO Estimate Sent
    if (cur.StageName !== 'Estimate Sent') return;
    if (before.StageName === 'Estimate Sent') return;

    // Only NC Opportunities
    let rt = null;
    if (cur.RecordTypeId) {
      try { rt = org.get('RecordType', cur.RecordTypeId); } catch (_) { rt = null; }
    }
    const rtName = rt?.DeveloperName || '';
    if (!rtName.startsWith('NC_') && cur.Type !== 'New Construction - Production' && cur.Type !== 'New Construction - Custom') {
      return;
    }

    // Idempotency — flipping the Opp back and forward through Estimate Sent
    // must not stack duplicate follow-up Tasks.
    const existing = (org.query('Task', {
      where: t => t.WhatId === cur.Id && t.Subject === FOLLOWUP_SUBJECT && t.Status !== 'Completed',
    }) || []);
    if (existing.length) {
      console.info('[NC_Opp_Stage] Follow-up Task already open for Opp', cur.Id, '— skip.');
      return;
    }

    const dueDate = addBusinessDaysISO(3);

    org.create('Task', {
      Subject:      FOLLOWUP_SUBJECT,
      Description:  `Estimate has been sent for "${cur.Name || cur.Id}". Follow up with the builder to confirm acceptance via email, portal, or manual process. Update Opportunity to Closed Won once accepted. [NC Process Diagram]`,
      WhatId:       cur.Id,
      WhatType__c:  'Opportunity',
      Status:       'Not Started',
      Priority:     'Normal',
      OwnerId:      cur.OwnerId || null,
      ActivityDate: dueDate,
    });

    if (typeof pushToast === 'function') {
      pushToast({
        msg: 'Estimate Sent — follow-up Task created for ' + (cur.Name || 'this Opportunity'),
        kind: 'info',
      });
    }

    console.info('[NC_Opp_Stage] Follow-up Task created for Estimate Sent on Opp', cur.Id);
  },
});

})();
