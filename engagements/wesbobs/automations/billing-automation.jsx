// @apex-equivalent: BillingCheckboxTrigger
// @invoked-from: WorkOrder after-update (Rough_In_Billing__c / Trim_Billing__c / Retention_Billing__c → true)
// C17/Q29: Billing checkbox → @poc-only "sent to Acumatica" Activity in the sidebar.
// NOT a real Acumatica Task — MuleSoft owns the real hand-off (QB-3/QB-11).
// Trim Billing → also creates a Task to schedule the next appointment (Start-Up & Commissioning) [TX].
(function () {

const BILLING_FLAGS = [
  { field: 'Rough_In_Billing__c',    label: 'Rough-In'   },
  { field: 'Trim_Billing__c',         label: 'Trim'        },
  { field: 'Retention_Billing__c',    label: 'Retention'   },
];

registerTrigger({
  name: 'WO_BillingCheckbox_AcumaticaActivity',
  object: 'WorkOrder',
  when: 'afterUpdate',
  // Only run when a billing checkbox is actually edited (not on every WO save).
  fields: ['Rough_In_Billing__c', 'Trim_Billing__c', 'Retention_Billing__c'],
  description: 'When a billing checkbox flips to true on an NC Work Order, creates a @poc-only "sent to Acumatica" completed Task visible in the sidebar Activity timeline. NOT a real Acumatica Task — the production hand-off is MuleSoft (QB-3/QB-11). Trim Billing also creates a scheduling Task. [C17/Q29/TX]',
  triggers: 'WO.Rough_In_Billing__c, Trim_Billing__c, or Retention_Billing__c is edited from false to true.',
  handler: ({ org, ev }) => {
    const cur  = ev.record || {};
    // Use `before` (not `previous`): the org event payload exposes the prior
    // record as `before`. Reading `previous` returned {}, so the false→true
    // guard never held and the task fired on every save. [Jun-13]
    const prev = ev.before || {};

    for (const { field, label } of BILLING_FLAGS) {
      if (!cur[field] || prev[field]) continue;   // only fires on the false→true transition

      const woNum = cur.WorkOrderNumber || cur.Id.slice(-8);

      // @poc-only: Acumatica activity in the sidebar (completed Task = shows as past activity)
      org.create('Task', {
        Subject:     `Sent to Acumatica for ${label} Billing (@poc-only)`,
        Description: `BILLING SENT: WO ${woNum} — ${label} billing request dispatched to Acumatica at ${new Date().toLocaleTimeString()}.\n\n@poc-only: this Task simulates the Acumatica activity that production would show via the MuleSoft inbound sync. The real integration does NOT use this Task — see QB-3 and QB-11. MuleSoft handles the actual hand-off to the Acumatica tenant. [C17/Q29]`,
        WhatId:      cur.Id,
        WhatType__c: 'WorkOrder',
        Status:      'Completed',
        Priority:    'Normal',
        OwnerId:     cur.OwnerId || null,
        ActivityDate: new Date().toISOString().slice(0, 10),
      });

      console.info(`[WO_Billing] @poc-only Acumatica activity created for ${label} Billing on WO ${woNum}`);

      // Trim Billing → Task to schedule Start-Up & Commissioning [TX/C17]
      if (field === 'Trim_Billing__c') {
        org.create('Task', {
          Subject:     'Schedule Start-Up & Commissioning Appointment',
          Description: `Trim Billing has been initiated for WO ${woNum}. Please schedule the Calibration & Start-Up appointment per the NC process diagram. [C17/TX]\n\nWork Order to amend: ${woNum} — open: #/o/WorkOrder/${cur.Id}`,
          WhatId:      cur.Project__c || cur.Id,
          WhatType__c: cur.Project__c ? 'PMT_Project__c' : 'WorkOrder',
          Status:      'Not Started',
          Priority:    'High',
          OwnerId:     cur.OwnerId || null,
          ActivityDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        });
        console.info(`[WO_Billing] Start-Up & Commissioning scheduling Task created for WO ${woNum}`);
      }
    }
  },
});

})();
