// @apex-equivalent: NCPhaseTaskService (multiple trigger handlers)
// @invoked-from: ServiceAppointment after-update (Status → Completed),
//                sharinpix__Form_Answer__c after-insert (pass_fail QC answers)
// C16 — Per-phase Task automations. Related To (WhatId) = the PROJECT
// (PMT_Project__c) so coordinators work a project-level task list; the Work
// Order to amend is named + linked (router href) in the Task Description.
// Assigned to: Project owner (WO.Project__c → PMT_Project__c.OwnerId), falling
// back to the WO owner.
// Does NOT automate permit→WO date stamping (DEF-7/Q27). No Materials List / Notify Warehouse (Q30).
//
// Round-9 rework: the SharinPix pass/fail pipeline previously hung off a
// 'spx:passfail' DOM CustomEvent that the runtime never delivered (this file
// was not registered on the automation bus, so the listener never attached).
// It now registers NC_QC_PassFail_FormAnswer on the same triggers engine as
// every other automation: when a sharinpix__Form_Answer__c with
// Element_Api_Name = 'pass_fail' is inserted, the handler resolves the Form
// Response → Work Order and (a) stamps the mapped WO QC date field on Pass +
// creates a "Create & schedule next appointment" Task, or (b) creates the
// re-inspection Task on Fail.

(function () {

// ── Helpers ───────────────────────────────────────────────────────────────────
function ncProjectOwner(org, wo) {
  // Priority: WO.Project__c owner (project owner per round-9 direction) →
  // WO.OwnerId (set from Opp owner at Closed Won per Q25).
  if (!wo) return null;
  const project = wo.Project__c ? org.get('PMT_Project__c', wo.Project__c) : null;
  return (project && project.OwnerId) || wo.OwnerId || null;
}

function createTask(org, { subject, description, wo, ownerId }) {
  const woId  = wo && wo.Id;
  const woNum = (wo && wo.WorkOrderNumber) || woId;
  const projectId = (wo && wo.Project__c) || null;
  // Tasks live at the PROJECT so coordinators work a project-level task list;
  // the Work Order to amend is named + linked (router-clickable href) in the
  // Description. Fall back to the WO when it has no Project (never orphan).
  const relatedId   = projectId || woId || null;
  const relatedType = projectId ? 'PMT_Project__c' : 'WorkOrder';
  const woLink = woId ? `\n\nWork Order to amend: ${woNum} — open: #/o/WorkOrder/${woId}` : '';
  try {
    org.create('Task', {
      Subject: subject,
      Description: (description || '') + woLink,
      WhatId: relatedId,
      WhatType__c: relatedType,
      Status: 'Not Started',
      Priority: 'Normal',
      OwnerId: ownerId || null,
      ActivityDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    });
    console.info('[NC_Phase_Tasks] Task created:', subject, '→', relatedType, relatedId);
  } catch (err) {
    console.warn('[NC_Phase_Tasks] Task creation failed:', err);
  }
}

// Create a follow-on / next-phase ServiceAppointment. Mirrors the Check-Out
// "Cannot Complete" follow-on pattern (FieldServiceMobileApp.jsx): unscheduled
// (Status 'None', no Sched times), with an Earliest/Due window for dispatch to
// slot. Brand/Company/Department are copied from the launch SA when present,
// else the Work Order, else NC defaults. The address is stamped automatically
// by the AddressInherit_ServiceAppointmentInsert trigger on insert.
function createFollowOnSA(org, { wo, launchSa, subject, earliestDays, dueDays }) {
  try {
    const now = Date.now();
    const fields = {
      Subject: subject,
      WorkOrderId: wo.Id,
      AccountId: wo.AccountId || (launchSa && launchSa.AccountId) || null,
      Status: 'None',
      EarliestStartTime: new Date(now + earliestDays * 864e5).toISOString(),
      DueDate: new Date(now + dueDays * 864e5).toISOString(),
      Department__c: (launchSa && launchSa.Department__c) || wo.Department__c || 'New Construction',
    };
    const brand   = (launchSa && launchSa.Brand__c)   || wo.Brand__c;
    if (brand)   fields.Brand__c   = brand;
    const company = (launchSa && launchSa.Company__c) || wo.Company__c;
    if (company) fields.Company__c = company;
    const sa = org.create('ServiceAppointment', fields);
    console.info('[NC_Phase_Tasks] Follow-on SA created:', sa.Id, '→ WO', wo.Id);
    return sa;
  } catch (err) {
    console.warn('[NC_Phase_Tasks] Follow-on SA creation failed:', err);
    return null;
  }
}

// Work Type name → phase label mapping (for task subjects)
const PHASE_LABEL = {
  'Layout':            'Layout',
  'Rough-In':         'Rough-In',
  'Rough In':         'Rough-In',
  'PVC / Line Set':   'PVC / Line Set',
  'Line Set':         'PVC / Line Set',   // seed WorkType.Name is "Line Set" — normalizer also covers case/spacing variants
  'PVC Line Set':     'PVC / Line Set',
  'Gas Pipe':         'Gas Pipe',
  'Low Voltage':      'Low Voltage',
  'Low Volt':         'Low Voltage',
  'Trim':             'Trim',
  'Calibration':      'Calibration & Start-Up',
  'Calibration & Start-Up': 'Calibration & Start-Up',
  'Start-Up':         'Calibration & Start-Up',
};

// Resolve a Work Type name → canonical phase label, tolerant of case, hyphen and
// spacing variants in the underlying data (e.g. the seed WorkType is "Rough-in"
// with a lowercase i, and "Start Up" with no hyphen). We do NOT change any Work
// Type names or labels anywhere — this only normalizes the KEY used for lookup,
// so a misspelled/odd-cased Work Type name still maps to the right phase. [Jun-18]
const _wtNormKey = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
const PHASE_LABEL_NORM = Object.keys(PHASE_LABEL).reduce((m, k) => {
  m[_wtNormKey(k)] = PHASE_LABEL[k];
  return m;
}, {});
function phaseLabelFor(name) {
  return PHASE_LABEL[name] || PHASE_LABEL_NORM[_wtNormKey(name)] || name || 'Phase';
}

// Phases that require a generic permit-inspection reminder task on SA completion.
// Rough-In is intentionally NOT here — it gets its own dedicated "Permit Inspection –
// Rough-In" task (below), moved off the Create Work Orders modal per Bobby.
const PERMIT_PHASES = new Set(['PVC / Line Set','Gas Pipe','Low Voltage','Trim','Calibration & Start-Up']);

// ── C16 Trigger 1: NC SA Completion → next-appointment Task + permit-inspection Task ─
registerTrigger({
  name: 'NC_Phase_Task_SA_Completed',
  object: 'ServiceAppointment',
  when: 'afterUpdate',
  description: 'When an NC ServiceAppointment flips to Completed: (1) Task to the Project owner to create & schedule the next appointment — EXCEPT the Layout phase, whose next (Rough-In) appointment is gated on the Layout QC pass, not SA completion. (2) If the completed phase requires a permit inspection, a separate permit-detail-reminder Task. Related To = the Project (PMT_Project__c); the WO to amend is named + linked in the Description. No permit→WO date automation (DEF-7/Q27). [C16/Q28]',
  triggers: 'NC SA Status changes to Completed.',
  handler: ({ org, ev }) => {
    const cur  = ev.record   || {};
    const prev = ev.previous || {};

    if (cur.Status !== 'Completed') return;
    if (prev.Status === 'Completed') return;

    // Only NC department
    if (cur.Department__c !== 'New Construction') return;

    const woId = cur.WorkOrderId;
    if (!woId) return;
    const wo = org.get('WorkOrder', woId);
    if (!wo) return;

    const ownerId = ncProjectOwner(org, wo);
    const wt = cur.WorkTypeId ? org.get('WorkType', cur.WorkTypeId) : null;
    const phaseLabel = phaseLabelFor(wt?.Name);

    // Task 1: Create & schedule next appointment.
    // EXCEPTIONS: Layout and Rough-In do NOT raise this on SA completion — their
    // next step is gated on the phase QC form PASSING (NC_QC_PassFail_FormAnswer):
    // Layout pass → schedule Rough-In; Rough-In pass → schedule the next phase.
    // All other work types are unaffected. [Jun-17]
    if (phaseLabel !== 'Layout' && phaseLabel !== 'Rough-In') {
      createTask(org, {
        subject:     `Create & Schedule Next Appointment — ${phaseLabel} Complete`,
        description: `The ${phaseLabel} appointment (SA ${cur.AppointmentNumber || cur.Id.slice(-6)}) on Work Order ${wo.WorkOrderNumber || woId} has been completed. Please create and schedule the next phase appointment promptly.`,
        wo,
        ownerId,
      });
    }

    // Task 2: Permit inspection reminder (if phase has a permit)
    if (PERMIT_PHASES.has(phaseLabel)) {
      createTask(org, {
        subject:     `Schedule Permit Inspection & Check Permit Status — ${phaseLabel}`,
        description: `${phaseLabel} is complete on WO ${wo.WorkOrderNumber || woId}. Reminder to: (1) Confirm the ${phaseLabel} permit inspection is scheduled; (2) Update the Permit record Status and the WO's ${phaseLabel} Permit Passed date once inspection passes.`,
        wo,
        ownerId,
      });
    }

    // Rough-In complete → Task to create & schedule the Rough-In QC inspection
    // appointment. The NEXT phase appointment is gated on the Rough-In QC form
    // PASSING (NC_QC_PassFail_FormAnswer), mirroring the Layout → Rough-In gate.
    // ("Stage Materials for Rough-In" is now raised on the Layout QC pass.) [Jun-17]
    if (phaseLabel === 'Rough-In') {
      createTask(org, {
        subject:     'Perform Rough-In QC',
        description: `Rough-In is complete on WO ${wo.WorkOrderNumber || woId}. Please perform the Rough-In QC inspection (NC Rough-In QC). The next phase appointment is scheduled once the Rough-In QC passes.`,
        wo,
        ownerId,
      });
      // Permit Inspection – Rough-In — moved off the Create Work Orders modal; now
      // raised when the Rough-In appointment is completed (Bobby).
      createTask(org, {
        subject:     'Permit Inspection – Rough-In',
        description: `Rough-In is complete on WO ${wo.WorkOrderNumber || woId}. Schedule the Rough-In permit inspection and update the Permit record Status + the WO's Rough-In Permit Passed date once it passes.`,
        wo,
        ownerId,
      });
    }
  },
});

// ── Permit Inspection – Final: raised once EVERY ServiceAppointment on the WO has
//    reached a resolved status. Its own trigger (NOT the Completed-only handler
//    above) because the LAST appointment may resolve as No Show / Cannot Complete /
//    etc. rather than Completed, and Final must still fire. [Bobby] ────────────────
// 'Waiting on Parts' is intentionally EXCLUDED — it's a paused, non-terminal state
// (the appointment resumes later), so it must not count toward the Final gate. [Bobby]
const SA_FINAL_DONE_STATUSES = new Set([
  'Completed', 'No Show', 'Cannot Complete', 'Cancelled', 'Return Trip Required',
]);
registerTrigger({
  name: 'NC_Permit_Final_On_All_SAs_Done',
  object: 'ServiceAppointment',
  when: 'afterUpdate',
  fields: ['Status'],
  description: 'When an NC ServiceAppointment reaches a resolved Status (Completed, No Show, Cannot Complete, Cancelled, Return Trip Required) and EVERY ServiceAppointment on the same Work Order is now in one of those statuses, create the Permit Inspection – Final reminder Task (idempotent per WO). Waiting on Parts is excluded (non-terminal). Moved off the Create Work Orders modal.',
  triggers: 'The last open NC ServiceAppointment on a Work Order reaches a resolved status.',
  handler: ({ org, ev }) => {
    const cur  = ev.record   || {};
    const prev = ev.previous || {};
    if (!SA_FINAL_DONE_STATUSES.has(cur.Status)) return;   // this SA isn't "done" yet
    if (prev.Status === cur.Status) return;                // no real status transition
    if (cur.Department__c !== 'New Construction') return;  // NC only
    const woId = cur.WorkOrderId;
    if (!woId) return;
    const wo = org.get('WorkOrder', woId);
    if (!wo) return;
    // Treat the just-updated SA as done in case the store hasn't reflected the write.
    const allSas = org.list('ServiceAppointment', s => s.WorkOrderId === woId) || [];
    const allDone = allSas.length > 0 && allSas.every(s => SA_FINAL_DONE_STATUSES.has(s.Status) || s.Id === cur.Id);
    if (!allDone) return;
    const finalSubject = `Permit Inspection – Final — ${wo.WorkOrderNumber || woId}`;
    if ((org.list('Task', t => t.Subject === finalSubject) || []).length > 0) return;   // idempotent per WO
    createTask(org, {
      subject:     finalSubject,
      description: `All appointments on WO ${wo.WorkOrderNumber || woId} are resolved (completed or otherwise closed out). Schedule the FINAL permit inspection and update the Permit record Status + the WO's Final Permit Passed date once it passes.`,
      wo,
      ownerId: ncProjectOwner(org, wo),
    });
  },
});

// ── C16 Trigger 2: SharinPix QC Pass/Fail → WO QC date stamp + Tasks ──────────
// Driven off sharinpix__Form_Answer__c insertion on the automation bus (the
// form's submit creates the Response, then one Answer row per question — the
// 'pass_fail' answer is the QC verdict). The Response carries both the SA the
// tech launched from and the Work Order, so the WO resolves either way.
const TEMPLATE_TO_WO_FIELD = {
  'NC Rough-In QC':                    'Rough_In_QC__c',
  'NC PVC & Line Set QC (Supervisor)': 'Line_Set_PVC_QC__c',
  'NC PVC & Line Set QC (Installers)': 'Line_Set_PVC_QC__c',
  'NC Gas Pipe QC':                    'Gas_Pipe_QC__c',
  'NC Low Volt QC':                    'Low_Volt_QC__c',
  'NC Calibration':                    'Calibration_QC__c',
  'NC Start Up':                       'Calibration_QC__c',
  'NC Trim Install Completion':        'Trim_QC__c',
  'NC Trim Photos':                    'Trim_QC__c',
  'NC Layout Checklist':               'Layout_Completed_On__c',
};

registerTrigger({
  name: 'NC_QC_PassFail_FormAnswer',
  object: 'sharinpix__Form_Answer__c',
  when: 'afterInsert',
  description: 'When a SharinPix form answer with Element Api Name "pass_fail" is created: on Pass, stamps the template-mapped WO QC date field (Rough-In QC → Rough_In_QC__c, PVC/Line Set QC → Line_Set_PVC_QC__c, Trim Install Completion → Trim_QC__c, …). On Fail, creates a Task for the QC manager to manually create & schedule a correction/re-inspection appointment. Per the Jun-12 final review (Bobby): the system does NOT auto-create ServiceAppointments off a QC result — the next/re-inspection appointment is created manually. The generic "Create & Schedule Next Appointment" Task is raised by NC_Phase_Task_SA_Completed on SA completion. Resolves the WO via the Form Response (WO lookup, or the launch SA → WO). [C16/C15/Q26/Q27/Jun-12 review]',
  triggers: "sharinpix__Form_Answer__c created with Element Api Name = 'pass_fail'.",
  handler: ({ org, ev }) => {
    const ans = ev.record || {};
    if (ans.sharinpix__Element_Api_Name__c !== 'pass_fail') return;
    const result = ans.sharinpix__Value__c;
    if (result !== 'Pass' && result !== 'Fail') return;

    const resp = ans.sharinpix__Form_Response__c
      ? org.get('sharinpix__Form_Response__c', ans.sharinpix__Form_Response__c)
      : null;
    if (!resp) return;

    // Resolve the Work Order: direct WO lookup on the response, else via the
    // launch SA's parent WO.
    const launchSa = resp.sharinpix__Service_Appointment__c
      ? org.get('ServiceAppointment', resp.sharinpix__Service_Appointment__c)
      : null;
    const woId = resp.sharinpix__Work_Order__c || (launchSa && launchSa.WorkOrderId) || null;
    if (!woId) return;
    const wo = org.get('WorkOrder', woId);
    if (!wo) return;

    const tpl = resp.sharinpix__Form_Template__c
      ? org.get('sharinpix__Form_Template__c', resp.sharinpix__Form_Template__c)
      : null;
    const templateName = tpl?.Name || '';
    const today = new Date().toISOString().slice(0, 10);

    if (result === 'Pass') {
      // (a) stamp the mapped WO QC date field — only if not already stamped
      const qcField = TEMPLATE_TO_WO_FIELD[templateName];
      if (qcField && !wo[qcField]) {
        try {
          org.update('WorkOrder', woId, { [qcField]: today });
          console.info('[NC_Phase_Tasks] QC date stamped:', qcField, '=', today, 'on WO', woId);
        } catch (err) {
          console.warn('[NC_Phase_Tasks] QC date stamp failed:', err);
        }
      }
      // NC Layout Checklist pass → ALWAYS raise TWO tasks: (1) stage materials
      // for Rough-In (moved here from SA completion — only stage once Layout
      // actually PASSES), and (2) create & schedule the Rough-In appointment.
      // Tasks, not auto-created SAs, per Bobby. [Jun-18]
      if (templateName === 'NC Layout Checklist') {
        createTask(org, {
          subject:     'Stage Materials for Rough-In — Layout Complete',
          description: `The NC Layout Checklist passed on WO ${wo.WorkOrderNumber || woId}. Please coordinate with the warehouse to stage and confirm equipment + supplies at the job site before the Rough-In appointment.`,
          wo,
          ownerId: ncProjectOwner(org, wo),
        });
        createTask(org, {
          subject:     'Create & Schedule Rough-In Appointment — Layout Passed',
          description: `The NC Layout Checklist passed on WO ${wo.WorkOrderNumber || woId}. Please create and schedule the Rough-In appointment for this job.`,
          wo,
          ownerId: ncProjectOwner(org, wo),  // T2-5: route to the project owner (was hardcoded to Natalya)
        });
        console.info('[NC_Phase_Tasks] Layout passed → Stage Materials + Rough-In scheduling Tasks on WO', woId);
      }
      // NC Rough-In QC pass → Task to create & schedule the NEXT phase
      // appointment (project level), mirroring the Layout → Rough-In gate. [Jun-17]
      if (templateName === 'NC Rough-In QC') {
        createTask(org, {
          subject:     'Create & Schedule Next Appointment — Rough-In Passed',
          description: `The NC Rough-In QC passed on WO ${wo.WorkOrderNumber || woId}. Please create and schedule the next phase appointment.`,
          wo,
          ownerId: ncProjectOwner(org, wo),
        });
        console.info('[NC_Phase_Tasks] Rough-In QC passed → next-appointment Task on WO', woId);
      }
      // (b) Per Jun-12 review (Bobby): the system does NOT auto-create the
      // next ServiceAppointment on a QC pass — the QC manager / dispatcher
      // creates it manually. The generic "Create & Schedule Next Appointment"
      // Task is already raised by NC_Phase_Task_SA_Completed when the phase
      // SA completes, so on a QC pass we only stamp the date here.
    } else {
      // Fail → Task for the QC manager to manually create & schedule the
      // correction / re-inspection appointment (NOT an auto-created SA), per
      // Jun-12 review. Related To = the Project; the WO is linked in the Description.
      const _isLayout = templateName === 'NC Layout Checklist';
      createTask(org, {
        subject:     _isLayout
          ? 'Layout QC Failed — Review Job (Minor Change or Re-Bid)'
          : `QC Failed — Create & Schedule Re-Inspection — ${templateName}`,
        description: _isLayout
          ? `The NC Layout Checklist did NOT pass on WO ${wo.WorkOrderNumber || woId}. Review the job and determine if the packet requires a minor change or if the job requires a re-bid, then take the appropriate action. [C16/Jun-12 review]`
          : `The ${templateName} QC did NOT pass on WO ${wo.WorkOrderNumber || woId}. Review the failed QC items, then manually create and schedule a correction / re-inspection appointment to address them. [C16/Jun-12 review]`,
        wo,
        ownerId: ncProjectOwner(org, wo),
      });
    }

    if (typeof pushToast === 'function') {
      pushToast({
        msg: `QC ${result === 'Pass' ? '✓ Pass' : '✗ Fail'} — ${templateName}${result === 'Pass' ? ' · QC date stamped' : ' · re-inspection task created for QC manager'}`,
        kind: result === 'Pass' ? 'success' : 'warn',
      });
    }
  },
});

})();
// [round-9] pass/fail pipeline rebuilt on the automation bus.
