// @salesforce-equivalent: Rollup (WorkOrder → PMT_Project__c) via record-triggered flow / Apex.
// T2-13 — Roll **Total Homes Started** / **Total Homes Completed** onto the PMT
// Project from its Work Orders. Bobby (6/26): "total homes started = the work
// orders that are in progress but not complete; total homes completed = the work
// orders that have been completed." Status mapping confirmed with Matt (6/28):
//   • Started   = WorkOrder.Status in (In Progress, On Hold)   ← work underway, not done
//   • Completed = WorkOrder.Status in (Completed, Closed)
//   • New / Technical Review / Ready / Cannot Complete / Canceled → neither bucket
// Total Homes Contracted is stamped once at project creation (closed-won-project)
// from the Opportunity's Lot Count; this rollup keeps Started/Completed live as the
// project's Work Orders progress. Each Work Order = one home (one lot).
(function () {

  const STARTED   = new Set(['In Progress', 'On Hold']);
  const COMPLETED = new Set(['Completed', 'Closed']);

  function _rollHomes(org, projectId) {
    if (!projectId) return;
    let proj;
    try { proj = org.get('PMT_Project__c', projectId); } catch (_) { return; }
    if (!proj) return;

    const wos = org.list
      ? org.list('WorkOrder', w => w.Project__c === projectId)
      : (org.query('WorkOrder', {}) || []).filter(w => w.Project__c === projectId);

    let started = 0, completed = 0;
    for (const w of wos) {
      if (COMPLETED.has(w.Status)) completed++;
      else if (STARTED.has(w.Status)) started++;
    }

    const patch = {};
    if ((Number(proj.Total_Homes_Started__c)   || 0) !== started)   patch.Total_Homes_Started__c   = started;
    if ((Number(proj.Total_Homes_Completed__c) || 0) !== completed) patch.Total_Homes_Completed__c = completed;
    if (Object.keys(patch).length === 0) return;

    org.update('PMT_Project__c', projectId, patch);
    console.info(`[WO_ProjectHomesRollup] Project ${projectId} → ${started} started / ${completed} completed.`);
  }

  registerTrigger({
    name: 'WO_Project_Homes_Rollup',
    object: 'WorkOrder',
    when: 'afterUpdate',
    fields: ['Status', 'Project__c'],
    description: 'Rolls Total Homes Started / Completed onto the parent PMT Project from its Work Orders (Started = In Progress/On Hold; Completed = Completed/Closed). [T2-13]',
    triggers: 'WorkOrder Status or Project changes.',
    handler: ({ org, ev }) => {
      const wo = ev.record || {};
      _rollHomes(org, wo.Project__c);
      // Re-parent: also refresh the project the WO moved off of.
      const before = ev.before || {};
      if (before.Project__c && before.Project__c !== wo.Project__c) _rollHomes(org, before.Project__c);
    },
  });

  registerTrigger({
    name: 'WO_Project_Homes_Rollup_Insert',
    object: 'WorkOrder',
    when: 'afterInsert',
    description: 'On WorkOrder insert, refresh the parent PMT Project Homes Started/Completed counts. [T2-13]',
    triggers: 'WorkOrder created.',
    handler: ({ org, ev }) => { _rollHomes(org, (ev.record || {}).Project__c); },
  });

  registerTrigger({
    name: 'WO_Project_Homes_Rollup_Delete',
    object: 'WorkOrder',
    when: 'afterDelete',
    description: 'On WorkOrder delete, refresh the parent PMT Project Homes Started/Completed counts. [T2-13]',
    triggers: 'WorkOrder deleted.',
    handler: ({ org, ev }) => { _rollHomes(org, (ev.record || {}).Project__c); },
  });

})();
