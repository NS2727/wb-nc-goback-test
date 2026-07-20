/* ============================================================
   material-request-task.jsx — Material Request → task for Brian / Yuri.

   T-retail Item 3c (Bobby): "skip the middleman [Natalya]... go directly to
   either Brian or Yuri depending on what area." When a "Request Additional
   Materials" (Material Request) SharinPix form is submitted — a
   sharinpix__Form_Response__c is created for that template — we create a Task
   routed by the Work Order's Service Territory:
     · Brian Ostrander (Fabrication Shop Lead)  → north territories
     · Yuri Kessler   (Materials Coordinator)   → south territory
   The territory→user map is a representative split (no live boundary was given);
   trivially re-keyed once Bob's/WES supplies real boundaries. Natalya (the old
   consolidation middleman) is no longer in the loop.

   The Task links to the WorkOrder + form submission and (per Vern) calls out any
   attached custom duct sketch/photo, bumping Priority to High when one is present.
   Notification with a link to the record comes for free — notification-task-assigned.jsx
   already notifies on any owned Task insert. The daily consolidated by-job report
   is still deferred.

   Seed hydration loads existing Form Responses directly (no triggers), so this only
   fires on live submissions — no spurious tasks at boot.
   ============================================================ */
var _MR_BRIAN_USER_ID = '005000000000034';   // Brian Ostrander — Fabrication Shop Lead
var _MR_YURI_USER_ID  = '005000000000035';   // Yuri Kessler — Materials Coordinator
// Service Territory → recipient. Representative north/south split; re-key on real boundaries.
var _MR_ROUTING = {
  '0Hh000000000101': _MR_BRIAN_USER_ID,   // → Brian (north)
  '0Hh000000000102': _MR_BRIAN_USER_ID,   // → Brian (north)
  '0Hh000000000103': _MR_YURI_USER_ID,    // → Yuri (south)
};
var _MR_ROUTING_DEFAULT = _MR_BRIAN_USER_ID;
var _MR_MATERIALS_TPL_ID = 'a14000000000020';

function _mr_isMaterialRequest(org, resp){
  const tplId = resp && resp.sharinpix__Form_Template__c;
  if(!tplId) return false;
  if(tplId === _MR_MATERIALS_TPL_ID) return true;
  let tpl; try { tpl = org.get('sharinpix__Form_Template__c', tplId); } catch(_) { return false; }
  return !!tpl && /material|additional materials/i.test(tpl.Name || '');
}

function _mr_task(org, resp){
  if(!resp || !_mr_isMaterialRequest(org, resp)) return;
  const woId = resp.sharinpix__Work_Order__c || null;
  const wo = woId ? org.get('WorkOrder', woId) : null;
  const jobLabel = wo ? (wo.WorkOrderNumber + (wo.Subject ? ' · ' + wo.Subject : '')) : (resp.Name || 'form submission');
  // Territory-based routing (skip the middleman → straight to Brian or Yuri).
  const recipientId = (wo && _MR_ROUTING[wo.ServiceTerritoryId]) || _MR_ROUTING_DEFAULT;
  // Pull this submission's answers to surface the sketch/photo + notes (Item 3b).
  const answers = (typeof org.list === 'function')
    ? org.list('sharinpix__Form_Answer__c', a => a.sharinpix__Form_Response__c === resp.Id)
    : [];
  const sketchAns = answers.find(a => a.sharinpix__Element_Api_Name__c === 'custom_duct_sketch');
  const hasSketch = !!(sketchAns && (sketchAns.sharinpix__Media_Url__c || sketchAns.sharinpix__Value__c));
  const notesAns = answers.find(a => a.sharinpix__Element_Api_Name__c === 'notes_description');
  const notes = notesAns ? notesAns.sharinpix__Value__c : null;
  // Router-clickable links, same #/o/<object>/<id> convention the other task
  // automations use (e.g. nc-phase-tasks): the WorkOrder and the form submission.
  const woLink   = woId ? ('\n\nWork Order: ' + (wo ? wo.WorkOrderNumber : woId) + ' — open: #/o/WorkOrder/' + woId) : '';
  const formLink = '\n\nForm submission: #/o/sharinpix__Form_Response__c/' + resp.Id;
  const descParts = [
    'A Material Request ("Request Additional Materials") form was submitted'
      + (wo ? ' for ' + wo.WorkOrderNumber : '') + '. Review and fulfill the additional materials.',
    notes ? 'Notes: ' + String(notes) : null,
    hasSketch ? 'Includes a custom duct sketch/photo — see the form response for the image.' : null,
  ].filter(Boolean);
  org.create('Task', {
    Subject: 'Additional Materials Request — ' + jobLabel,
    OwnerId: recipientId,
    OwnerType__c: 'User',
    Status: 'Not Started',
    Priority: hasSketch ? 'High' : 'Normal',
    ActivityDate: new Date().toISOString().slice(0, 10),
    ...(woId ? { WhatId: woId, WhatType__c: 'WorkOrder' } : {}),
    Description: descParts.join('\n\n') + woLink + formLink,
  });
}

registerTrigger({
  name: 'MaterialRequest_Task_Route',
  object: 'sharinpix__Form_Response__c',
  when: 'afterInsert',
  description: 'On submission of a Material Request ("Request Additional Materials") SharinPix form, creates a Task routed by the Work Order Service Territory to Brian Ostrander (north) or Yuri Kessler (south), skipping the Natalya consolidation step. Links the WorkOrder + form submission; flags an attached duct sketch/photo and raises Priority to High when present. Daily consolidated report still deferred.',
  triggers: 'sharinpix__Form_Response__c created for the Material Request template.',
  handler: ({ org, ev }) => {
    const id = (ev.record || {}).Id;
    _mr_task(org, (id ? org.get('sharinpix__Form_Response__c', id) : null) || ev.record || {});
  },
});
