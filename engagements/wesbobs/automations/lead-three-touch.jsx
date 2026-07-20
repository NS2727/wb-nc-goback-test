/**
 * Lead 3-touch follow-up (WES/Bob's, T1.7).
 *
 * On Lead create with Status = 'Open - Not Contacted', spawn three Tasks
 * staggered across the next three business days (skipping weekends). Each
 * Task is owned by Lead.OwnerId and references the Lead via WhoId.
 *
 * On Lead Status change away from 'Open - Not Contacted', defer (close)
 * any open touch Tasks for that Lead so the rep doesn't keep getting
 * reminders to chase a Lead that's already been worked.
 *
 * Apex equivalent stub:
 *   @apex-equivalent: BusinessDays.add(Date startDate, Integer n)
 *   @invoked-from: automations/lead-three-touch.jsx
 *   Returns the date that is `n` business days after startDate. Skips
 *   Saturday and Sunday. POC doesn't yet honor org-specific holidays —
 *   real implementation would consult the BusinessHours object.
 */

// @apex-equivalent: BusinessDays.add(Date startDate, Integer n)
// @invoked-from: (preserved for future use; POC currently uses calendarDaysAdd)
// Skips Saturday and Sunday. Real implementation should also consult the
// BusinessHours object for org-specific holidays.
function businessDaysAdd(startIso, n) {
  const d = new Date(startIso + 'T12:00:00');
  let added = 0;
  while (added < n) {
    d.setDate(d.getDate() + 1);
    const dow = d.getDay();      // 0=Sun, 6=Sat
    if (dow !== 0 && dow !== 6) added += 1;
  }
  return d.toISOString().slice(0, 10);
}

// Calendar-day add — used by the simplified POC 3-touch flow.
function calendarDaysAdd(startIso, n) {
  const d = new Date(startIso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const TOUCH_SUBJECT_PREFIX = 'Follow-up call (touch ';

registerTrigger({
  name: 'Lead_3_Touch_Followup_Create',
  object: 'Lead',
  when: 'afterInsert',
  description: 'Spawns three follow-up call Tasks for a new Lead — touches 1/2/3 due today, tomorrow, and the day after. Tasks are owned by the Lead\'s OwnerId and stamp WhoId back to the Lead. Skipped if Lead.Status isn\'t "Open - Not Contacted".',
  triggers: 'Lead is created with Status = "Open - Not Contacted".',
  handler: ({ org, ev }) => {
    const lead = ev.record || {};
    if (lead.Status !== 'Open - Not Contacted') return;

    const today = new Date().toISOString().slice(0, 10);
    const ownerId = lead.OwnerId;
    if (!ownerId) {
      console.warn(`[Lead_3_Touch] Lead ${lead.Id} has no OwnerId — skip.`);
      return;
    }

    // Per Bobby: keep this simple. Today / tomorrow / day-after (calendar
    // days). The Apex BusinessDays helper above is preserved as the
    // @apex-equivalent stub for the eventual real implementation, but
    // the POC doesn't need that level of nuance. If reality needs it
    // later, swap calendarDaysAdd for businessDaysAdd here.
    for (let i = 0; i <= 2; i++) {
      const due = calendarDaysAdd(today, i);
      const touch = i + 1;
      const subject = `${TOUCH_SUBJECT_PREFIX}${touch} of 3) — ${lead.Name || lead.LastName || 'Lead'}`;
      org.create('Task', {
        Subject: subject,
        ActivityDate: due,
        Status: 'Not Started',
        Priority: 'Normal',
        Type: 'Call',
        OwnerId: ownerId,
        WhoId: lead.Id,        // Salesforce convention: Lead/Contact pointer
        WhatType__c: 'Lead',
        Description: `Auto-generated follow-up. Touch ${touch} of 3.`,
      });
    }
    pushToast({
      msg: `3 follow-up Tasks scheduled for ${lead.Name || lead.LastName || 'this lead'}`,
      kind: 'info',
    });
  },
});

registerTrigger({
  name: 'Lead_3_Touch_Followup_Cancel',
  object: 'Lead',
  when: 'afterUpdate',
  fields: ['Status'],
  description: 'When a Lead transitions out of "Open - Not Contacted", auto-defers any open follow-up Tasks created by Lead_3_Touch_Followup_Create. Keeps the Tasks discoverable but off the active queue.',
  triggers: 'Lead.Status changes from "Open - Not Contacted" to anything else.',
  handler: ({ org, ev }) => {
    const before = ev.before || {};
    const lead   = ev.record || {};
    // Only fire on transition AWAY from 'Open - Not Contacted'
    if (before.Status !== 'Open - Not Contacted') return;
    if (lead.Status === 'Open - Not Contacted') return;

    const tasks = org.query('Task', {
      where: t => t.WhoId === lead.Id
        && (t.Subject || '').startsWith(TOUCH_SUBJECT_PREFIX)
        && (t.Status || '').toLowerCase() !== 'completed'
        && (t.Status || '').toLowerCase() !== 'deferred',
    });
    if (!tasks.length) return;

    for (const t of tasks) {
      org.update('Task', t.Id, {
        Status: 'Deferred',
        Description: (t.Description ? t.Description + '\n\n' : '')
          + `Auto-deferred: Lead Status changed to ${lead.Status}.`,
      });
    }
    pushToast({
      msg: `Auto-deferred ${tasks.length} follow-up Task${tasks.length === 1 ? '' : 's'} (Lead status changed)`,
      kind: 'info',
    });
  },
});

registerTrigger({
  name: 'Lead_3_Touch_Owner_Reassign',
  object: 'Lead',
  when: 'afterUpdate',
  fields: ['OwnerId'],
  description: 'When a Lead\'s OwnerId changes, reassigns any open follow-up Tasks created by Lead_3_Touch_Followup_Create to the new owner. Preserves due dates and subjects.',
  triggers: 'Lead.OwnerId changes (and old/new owners both populated).',
  handler: ({ org, ev }) => {
    const before = ev.before || {};
    const lead   = ev.record || {};
    if (!before.OwnerId || !lead.OwnerId || before.OwnerId === lead.OwnerId) return;

    const tasks = org.query('Task', {
      where: t => t.WhoId === lead.Id
        && (t.Subject || '').startsWith(TOUCH_SUBJECT_PREFIX)
        && (t.Status || '').toLowerCase() !== 'completed'
        && (t.Status || '').toLowerCase() !== 'deferred',
    });
    if (!tasks.length) return;

    for (const t of tasks) {
      org.update('Task', t.Id, { OwnerId: lead.OwnerId });
    }
  },
});
