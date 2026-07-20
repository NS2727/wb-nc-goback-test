/* ============================================================
   sa-multiday.jsx — Multi-day Service Appointment support.

   Models Salesforce Field Service "Multiday" scheduling. Duration is the amount of
   WORK time (hours). Scheduled End = Scheduled Start + Duration laid across the daily
   working window (6 AM–9 PM) and skipping the nightly off-hours (9 PM–6 AM) — off-hours
   never count toward Duration. Every calendar day is a working day (the Dispatch Console
   doesn't discriminate weekends).

   On any change to SchedStartTime or Duration of a scheduled SA, this recomputes
   SchedEndTime and stamps Multi_Day__c — TRUE when the working-hours span crosses into a
   later calendar day, FALSE otherwise (auto-computed both ways). The recompute write is
   marked { _internal:true } so it (a) doesn't re-fire triggers — no loop — and (b) doesn't
   trip the SA scheduling validation rule (it's a system field write, like a rollup).
   Hydration bypasses triggers, so a seed SA is stamped the first time it's scheduled/edited.
   ============================================================ */
var MD_WORK_START = 6;    // 6 AM — start of the daily working window
var MD_WORK_END   = 21;   // 9 PM — end of the daily working window (matches the Dispatch Console default)

// Scheduled End = startISO + durHours of WORK time, distributed across the daily
// [6a, 9p] window, skipping the nightly off-hours. Returns an ISO datetime string.
function _md_rollEnd(startISO, durHours){
  var d = new Date(startISO);
  var remaining = Number(durHours) || 0;
  var h = d.getHours() + d.getMinutes()/60 + d.getSeconds()/3600;
  // Normalize the cursor into a working window.
  if(h < MD_WORK_START){ d.setHours(MD_WORK_START, 0, 0, 0); h = MD_WORK_START; }
  else if(h >= MD_WORK_END){ d.setDate(d.getDate()+1); d.setHours(MD_WORK_START, 0, 0, 0); h = MD_WORK_START; }
  if(remaining <= 0) return d.toISOString();
  var guard = 0;
  while(guard++ < 4000){
    var leftToday = MD_WORK_END - h;                 // working hours remaining in this day
    if(remaining <= leftToday + 1e-9){
      var end = new Date(d.getTime());
      end.setMinutes(end.getMinutes() + Math.round(remaining * 60));
      return end.toISOString();
    }
    remaining -= leftToday;
    d.setDate(d.getDate() + 1);
    d.setHours(MD_WORK_START, 0, 0, 0);
    h = MD_WORK_START;
  }
  return d.toISOString();
}

// TRUE when the (working-hours) span from start to end crosses into a later calendar day.
function _md_isMultiDay(startISO, endISO){
  if(!startISO || !endISO) return false;
  var s = new Date(startISO), e = new Date(endISO);
  return s.getFullYear() !== e.getFullYear() || s.getMonth() !== e.getMonth() || s.getDate() !== e.getDate();
}

function _md_stamp(org, saId){
  if(!saId) return;
  var sa = org.get('ServiceAppointment', saId);
  if(!sa) return;
  var start = sa.SchedStartTime;
  var dur = Number(sa.Duration);
  if(!start || !Number.isFinite(dur) || dur <= 0){
    // Unscheduled or no duration → not a multi-day appointment.
    if(sa.Multi_Day__c) org.update('ServiceAppointment', saId, { Multi_Day__c: false }, { _internal: true });
    return;
  }
  var endISO = _md_rollEnd(start, dur);
  var multi = _md_isMultiDay(start, endISO);
  var patch = {};
  if(!sa.SchedEndTime || new Date(sa.SchedEndTime).getTime() !== new Date(endISO).getTime()) patch.SchedEndTime = endISO;
  if(!!sa.Multi_Day__c !== multi) patch.Multi_Day__c = multi;
  if(Object.keys(patch).length) org.update('ServiceAppointment', saId, patch, { _internal: true });
}

registerTrigger({
  name: 'SA_MultiDay_Insert',
  object: 'ServiceAppointment',
  when: 'afterInsert',
  description: 'Computes SchedEndTime (Duration rolled across the 6a–9p working window, skipping nightly off-hours) and stamps Multi_Day__c on a newly scheduled Service Appointment.',
  triggers: 'ServiceAppointment created.',
  handler: ({ org, ev }) => _md_stamp(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'SA_MultiDay_Update',
  object: 'ServiceAppointment',
  when: 'afterUpdate',
  fields: ['SchedStartTime', 'Duration'],
  description: 'Recomputes SchedEndTime + Multi_Day__c whenever a Service Appointment is (re)scheduled or its Duration changes. Off-hours (9 PM–6 AM) never count toward Duration; Multi_Day__c is TRUE when the working-hours span crosses into a later calendar day.',
  triggers: 'ServiceAppointment.SchedStartTime or Duration changes.',
  handler: ({ org, ev }) => _md_stamp(org, (ev.record || {}).Id),
});
