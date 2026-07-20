/* ============================================================
   wo-subject-stamp.jsx — WorkOrder naming (BeforeSave analog).

   Stamps WorkOrder.Subject = "Subdivision/Plat Lot # - Address/Geolocation".
   Address wins; geolocation ("lat, long") is the fallback when there's no street.
   Re-stamps whenever a naming input changes (e.g. an address added after the WO was
   created without one), then cascades the new name to child Service Appointments and
   reminder Tasks (their Subject = WO Subject + " — " + <work type>, so we preserve the
   appended suffix and just swap the WO-subject prefix).

   The runtime fires triggers AFTER the write, so this models a BeforeSave stamp as an
   after-insert / after-update recompute. Subject is intentionally NOT in the watched
   field list, so writing Subject here does not re-fire the trigger (no loop). Kept in
   sync with SpawnWorkOrdersModal._woSubjectFor so a WO created by the Create Work Orders
   flow and a WO edited later name identically.

   Scope: New Construction WorkOrders only (Department__c === 'New Construction'), so
   Service / Retail / other WO-creation flows keep their own subjects untouched.
   ============================================================ */
function _wos_subject(wo){
  const plat = String(wo.Subdivision__c || '').trim();
  const lot  = String(wo.Lot_Number__c || '').trim();
  const head = [plat, lot ? 'Lot ' + lot : ''].filter(Boolean).join(' ');
  let loc = String(wo.Street || '').trim();
  const g = wo.Geolocation__c;
  if(!loc && g && g.latitude != null && g.longitude != null){
    loc = g.latitude + ', ' + g.longitude;
  }
  return [head, loc].filter(Boolean).join(' - ') || (lot ? 'Lot ' + lot : 'Work Order');
}

// Re-stamp children: keep the appended work-type suffix (everything after the last " — ").
function _wos_cascade(org, woId, newSubject){
  // Re-prefix only children that follow our "prefix — worktype" pattern; leave any
  // differently-named record untouched so we never clobber a hand-set subject.
  const reprefix = (cur) => {
    const i = String(cur || '').lastIndexOf(' — ');
    if(i < 0) return null;
    return newSubject + cur.slice(i);   // keep " — <worktype>", swap the prefix
  };
  for(const sa of (org.list('ServiceAppointment', s => s.WorkOrderId === woId) || [])){
    const next = reprefix(sa.Subject);
    if(next && (sa.Subject || '') !== next) org.update('ServiceAppointment', sa.Id, { Subject: next });
  }
  for(const t of (org.list('Task', x => x.WhatId === woId) || [])){
    const next = reprefix(t.Subject);
    if(next && (t.Subject || '') !== next) org.update('Task', t.Id, { Subject: next });
  }
}

function _wos_stamp(org, woId){
  if(!woId) return;
  const wo = org.get('WorkOrder', woId);
  if(!wo) return;
  if(wo.Department__c !== 'New Construction') return;   // NC Create-Work-Orders naming only
  // Do NOT overwrite a Subject already set — the Create Work Orders screen flow (or a
  // manual edit) owns the name, so the value chosen there is saved as-is. Only stamp when
  // the Subject is blank: e.g. a WO created without one, or an address that arrives later
  // on a still-unnamed WO. This is the BeforeSave fallback, not an override.
  if(wo.Subject && String(wo.Subject).trim()) return;
  const subj = _wos_subject(wo);
  if((wo.Subject || '') !== subj){
    org.update('WorkOrder', woId, { Subject: subj });
    _wos_cascade(org, woId, subj);
  }
}

registerTrigger({
  name: 'WO_Subject_Stamp_Insert',
  object: 'WorkOrder',
  when: 'afterInsert',
  description: 'Stamps a New Construction WorkOrder.Subject = Subdivision/Plat Lot # - Address/Geolocation on insert, and names child appointments/tasks to match. No-op when the flow already set the same value.',
  triggers: 'Work Order created.',
  handler: ({ org, ev }) => _wos_stamp(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'WO_Subject_Stamp_Update',
  object: 'WorkOrder',
  when: 'afterUpdate',
  fields: ['Street', 'City', 'State', 'PostalCode', 'Geolocation__c', 'Subdivision__c', 'Lot_Number__c'],
  description: 'Re-stamps a New Construction WorkOrder.Subject (and its child SA / Task subjects) when a naming input changes — e.g. an address added after the WO was created without one.',
  triggers: 'WorkOrder Street / City / State / Zip / Geolocation / Subdivision / Lot # changes.',
  handler: ({ org, ev }) => _wos_stamp(org, (ev.record || {}).Id),
});
