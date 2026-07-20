// @apex-equivalent: PermitInspectionTrigger (record-triggered Flow on Permit__c)
// @invoked-from: Permit__c afterUpdate (Status__c → Passed / Failed) + afterInsert (Account__c default)
//
// Pass 3 — Permit inspection automations:
//
//   Status__c → 'Passed':
//     · Stamps the related Work Order's permit-passed milestone keyed off
//       Permit_Type__c (mapping below) with today's date ('Final' flips the
//       Final_Inspection_Passed__c checkbox instead).
//     · Creates a Task "Create & schedule next appointment" on the WO,
//       assigned to the WO's PROJECT owner (WorkOrder.Project__c →
//       PMT_Project__c.OwnerId) falling back to the WO owner.
//
//   Status__c → 'Failed':
//     · Creates a Task "Schedule re-inspection — <permit type>" on the WO.
//
//   afterInsert (before-save-style guard — the trigger bus has no before
//   hooks, so this is an immediate backfill):
//     · A Permit created from a Work Order (Work_Order__c set) with no
//       Account__c defaults Account__c from the WO's AccountId. The WO
//       layout's New Permit route also pre-fills Account__c={AccountId};
//       this covers every other creation path.
//
// Permit_Type__c → WorkOrder milestone mapping. Current schema picklist:
// Mechanical, Gas Piping, Refrigeration, Low Volt, Electrical, Plumbing.
// Rough-In / Gas Pipe / Low Voltage / Trim / Final are accepted as aliases
// so the module keeps working if the picklist is extended.
//   · Mechanical / Rough-In / Rough In → Rough_In_Permit_Passed__c (the
//     mechanical permit's passed rough-in inspection)
//   · Gas Piping / Gas Pipe           → Gas_Pipe_Permit_Passed__c
//   · Low Volt / Low Voltage          → Low_Volt_Permit_Passed__c
//   · Trim                            → Trim_Permit_Passed__c
//   · Final                           → Final_Inspection_Passed__c (Checkbox → true)
//   · Refrigeration / Electrical / Plumbing — no WO milestone field exists
//     for these trades; the scheduling Task is still created, no stamp.
//
// Idempotency (same discipline as billing-automation.jsx): both Task
// creators no-op when an open Task for the same permit + outcome already
// exists, and the milestone stamp is skipped when already set.

(function () {

const NEXT_APPT_SUBJECT = 'Create & schedule next appointment';

const TYPE_TO_WO_FIELD = {
  'Mechanical':  { field: 'Rough_In_Permit_Passed__c',  kind: 'date' },
  'Rough-In':    { field: 'Rough_In_Permit_Passed__c',  kind: 'date' },
  'Rough In':    { field: 'Rough_In_Permit_Passed__c',  kind: 'date' },
  'Gas Piping':  { field: 'Gas_Pipe_Permit_Passed__c',  kind: 'date' },
  'Gas Pipe':    { field: 'Gas_Pipe_Permit_Passed__c',  kind: 'date' },
  'Low Volt':    { field: 'Low_Volt_Permit_Passed__c',  kind: 'date' },
  'Low Voltage': { field: 'Low_Volt_Permit_Passed__c',  kind: 'date' },
  'Trim':        { field: 'Trim_Permit_Passed__c',      kind: 'date' },
  'Final':       { field: 'Final_Inspection_Passed__c', kind: 'checkbox' },
  // Refrigeration / Electrical / Plumbing intentionally unmapped — no WO
  // milestone field for those trades (Task still fires).
};

function getWorkOrder(org, permit) {
  if (!permit.Work_Order__c) return null;
  try { return org.get('WorkOrder', permit.Work_Order__c); }
  catch (_) { return null; }
}

// WO's project owner via Project__c, falling back to the WO owner.
function resolveTaskOwner(org, wo) {
  if (wo?.Project__c) {
    try {
      const proj = org.get('PMT_Project__c', wo.Project__c);
      if (proj?.OwnerId) return proj.OwnerId;
    } catch (_) { /* fall through */ }
  }
  return wo?.OwnerId || null;
}

// Open Task already created for this permit + marker? (marker is embedded
// in the Task Description so re-flipping the status can't stack dupes.)
function openTaskExists(org, woId, subject, permitId) {
  const marker = `[Permit ${permitId}]`;
  const rows = (org.query('Task', {
    where: t => t.WhatId === woId
             && t.Subject === subject
             && t.Status !== 'Completed'
             && String(t.Description || '').includes(marker),
  }) || []);
  return rows.length > 0;
}

registerTrigger({
  name: 'Permit_Passed_Tasks',
  object: 'Permit__c',
  when: 'afterUpdate',
  fields: ['Status__c'],
  description: 'When Permit__c.Status__c changes to "Passed": stamps the related Work Order\'s permit-passed milestone (Permit_Type__c-keyed: Mechanical/Rough-In → Rough-In, Gas Piping → Gas Pipe, Low Volt → Low Volt, Trim → Trim, Final → Final Inspection checkbox) with today\'s date and creates a "Create & schedule next appointment" Task assigned to the WO\'s project owner (fallback WO owner). On "Failed": creates a "Schedule re-inspection — <type>" Task. Idempotent per permit.',
  triggers: 'Permit__c.Status__c changes to "Passed" or "Failed".',
  handler: ({ org, ev }) => {
    const cur    = ev.record || {};
    const before = ev.before || {};
    const status = cur.Status__c;

    if (status !== 'Passed' && status !== 'Failed') return;
    if (before.Status__c === status) return; // only on the transition

    const wo = getWorkOrder(org, cur);
    if (!wo) {
      console.info(`[Permit_Passed] Permit ${cur.Id} has no Work Order — skip.`);
      return;
    }

    const permitType = cur.Permit_Type__c || 'Permit';
    const permitName = cur.Name || cur.Permit_Number__c || cur.Id;
    const woNum      = wo.WorkOrderNumber || wo.Id.slice(-8);
    const todayISO   = new Date().toISOString().slice(0, 10);
    const taskOwner  = resolveTaskOwner(org, wo);

    if (status === 'Passed') {
      // 1. Stamp the WO's milestone for this permit type (skip when already set).
      const map = TYPE_TO_WO_FIELD[permitType];
      if (map) {
        const alreadySet = map.kind === 'checkbox' ? wo[map.field] === true : !!wo[map.field];
        if (!alreadySet) {
          try {
            org.update('WorkOrder', wo.Id, {
              [map.field]: map.kind === 'checkbox' ? true : todayISO,
            });
            console.info(`[Permit_Passed] Stamped WO ${woNum}.${map.field} for ${permitType} permit ${permitName}.`);
          } catch (e) {
            console.warn(`[Permit_Passed] Could not stamp WO ${wo.Id}.${map.field}:`, e);
          }
        }
      } else {
        console.info(`[Permit_Passed] No WO milestone field for Permit_Type__c '${permitType}' — Task only.`);
      }

      // 2. Scheduling Task for the project owner.
      if (!openTaskExists(org, wo.Id, NEXT_APPT_SUBJECT, cur.Id)) {
        org.create('Task', {
          Subject:      NEXT_APPT_SUBJECT,
          Description:  `${permitType} inspection PASSED on permit ${permitName} (WO ${woNum}). Create and schedule the next phase appointment with the crew. [Permit ${cur.Id}]\n\nWork Order to amend: ${woNum} — open: #/o/WorkOrder/${wo.Id}`,
          WhatId:       wo.Project__c || wo.Id,
          WhatType__c:  wo.Project__c ? 'PMT_Project__c' : 'WorkOrder',
          Status:       'Not Started',
          Priority:     'Normal',
          OwnerId:      taskOwner,
          ActivityDate: todayISO,
        });
        if (typeof pushToast === 'function') {
          pushToast({ kind: 'success', msg: `${permitType} inspection passed — scheduling Task created for WO ${woNum}.` });
        }
      }
      return;
    }

    // status === 'Failed' — re-inspection Task.
    const failSubject = `Schedule re-inspection — ${permitType}`;
    if (!openTaskExists(org, wo.Id, failSubject, cur.Id)) {
      org.create('Task', {
        Subject:      failSubject,
        Description:  `${permitType} inspection FAILED on permit ${permitName} (WO ${woNum}). Address the correction items and schedule the re-inspection with the jurisdiction. [Permit ${cur.Id}]\n\nWork Order to amend: ${woNum} — open: #/o/WorkOrder/${wo.Id}`,
        WhatId:       wo.Project__c || wo.Id,
        WhatType__c:  wo.Project__c ? 'PMT_Project__c' : 'WorkOrder',
        Status:       'Not Started',
        Priority:     'High',
        OwnerId:      taskOwner,
        ActivityDate: todayISO,
      });
      if (typeof pushToast === 'function') {
        pushToast({ kind: 'error', msg: `${permitType} inspection failed — re-inspection Task created for WO ${woNum}.` });
      }
    }
  },
});

// Before-save-style guard (the trigger bus only exposes after hooks, so this
// is an immediate afterInsert backfill): default Account__c from the WO's
// lot account when a Permit is created from a Work Order without one.
registerTrigger({
  name: 'Permit_Default_Account_From_WO',
  object: 'Permit__c',
  when: 'afterInsert',
  description: 'When a Permit__c is created from a Work Order (Work_Order__c set) with no Account__c, defaults Account__c from the WO\'s AccountId (the lot account). Complements the WO layout New Permit route, which pre-fills Account__c={AccountId}.',
  triggers: 'Permit__c created with Work_Order__c set and Account__c blank.',
  handler: ({ org, ev }) => {
    const cur = ev.record || {};
    if (!cur.Work_Order__c || cur.Account__c) return;
    const wo = getWorkOrder(org, cur);
    if (!wo || !wo.AccountId) return;
    try {
      org.update('Permit__c', cur.Id, { Account__c: wo.AccountId });
      console.info(`[Permit_Passed] Defaulted Permit ${cur.Id}.Account__c from WO ${wo.Id}.`);
    } catch (e) {
      console.warn(`[Permit_Passed] Could not default Account__c on Permit ${cur.Id}:`, e);
    }
  },
});

})();
