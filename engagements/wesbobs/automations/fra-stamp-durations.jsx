/**
 * FRA_StampDurations (§2.7) — stamps Field_Resource_Appointment__c durations.
 *
 * Travel_Time__c and Job_Time__c are Number FORMULA fields in SFDC:
 *   Job_Time__c    = (Job_End__c - Job_Start__c) * 24
 *   Travel_Time__c = (Travel_End__c - Travel_Start__c) * 24, DOUBLED when Travel_Home__c
 * The POC formula engine can't diff Time values, so we stamp the hours here
 * on insert/update. @formula-equivalent on the fields — conversion replaces
 * this with the real formulas and drops the automation.
 *
 * Loop-safety: afterUpdate watches only the input time fields + Travel_Home__c;
 * this handler writes Travel_Time__c / Job_Time__c (NOT watched), and only when
 * the value changes, so the self-update can't re-fire the trigger.
 */

function _fraMinsToHrs(start, end) {
  if (!start || !end) return null;
  const p = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t)); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  const a = p(start), b = p(end);
  if (a == null || b == null) return null;
  return (b - a) / 60;
}

// Resolve an FRA's parent Work Order — direct Work_Order__c lookup, or the
// SA's parent WO when only the Service Appointment is set.
function _fraWoId(org, fra) {
  if (fra.Work_Order__c) return fra.Work_Order__c;
  if (fra.Service_Appointment__c) {
    try { const sa = org.get('ServiceAppointment', fra.Service_Appointment__c); if (sa && sa.WorkOrderId) return sa.WorkOrderId; }
    catch (_) { /* fall through */ }
  }
  return null;
}

// §2.7 — Roll FRA durations up to the parent Work Order:
//   Total_Working_Time__c = SUM of Job_Time__c     — 5 techs × 1h on site = 5 billable hrs.
//   Total_Travel_Time__c  = AVERAGE of Travel_Time__c — 5 techs sharing a 1h drive ≈ 1h,
//                           NOT 5 (one van, one trip). Crew-lead travel isn't modeled on
//                           the FRA, so the mean is the faithful, simple choice.
function _rollupWoTimes(org, woId) {
  if (!woId) return;
  const all = (org.query ? org.query('Field_Resource_Appointment__c', {}) : []) || [];
  const mine = all.filter(f => _fraWoId(org, f) === woId);
  let work = 0;
  for (const f of mine) work += Number(f.Job_Time__c) || 0;
  const travels = mine.map(f => Number(f.Travel_Time__c)).filter(v => !isNaN(v) && v > 0);
  const r2 = (n) => Math.round(n * 100) / 100;
  const workTotal = r2(work);
  const travelAvg = travels.length ? r2(travels.reduce((a, b) => a + b, 0) / travels.length) : 0;
  const wo = org.get ? org.get('WorkOrder', woId) : null;
  if (!wo) return;
  const same = (a, b) => (Number(a) || 0) === (Number(b) || 0);
  const patch = {};
  if (!same(workTotal, wo.Total_Working_Time__c)) patch.Total_Working_Time__c = workTotal;
  if (!same(travelAvg, wo.Total_Travel_Time__c)) patch.Total_Travel_Time__c = travelAvg;
  if (!Object.keys(patch).length) return;
  try { org.update('WorkOrder', woId, patch); }
  catch (e) { console.warn('[FRA_RollupWoTimes] could not roll up WO', woId, e); }
}

function _rollupFromFra({ org, ev }) {
  _rollupWoTimes(org, _fraWoId(org, ev.record || {}));
}

function _stampFraDurations({ org, ev }) {
  const fra = ev.record || {};
  if (!fra.Id) return;
  const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
  const job = r2(_fraMinsToHrs(fra.Job_Start__c, fra.Job_End__c));
  let travel = _fraMinsToHrs(fra.Travel_Start__c, fra.Travel_End__c);
  if (travel != null && fra.Travel_Home__c) travel = travel * 2;   // Travel Home doubles
  travel = r2(travel);
  const patch = {};
  const same = (a, b) => (a == null && (b == null || b === '')) || Number(a) === Number(b);
  if (!same(job, fra.Job_Time__c)) patch.Job_Time__c = job;
  if (!same(travel, fra.Travel_Time__c)) patch.Travel_Time__c = travel;
  if (!Object.keys(patch).length) return;
  try { org.update('Field_Resource_Appointment__c', fra.Id, patch); }
  catch (e) { console.warn('[FRA_StampDurations] could not stamp', fra.Id, e); }
}

registerTrigger({
  name: 'FRA_StampDurations',
  object: 'Field_Resource_Appointment__c',
  when: 'afterInsert',
  description: 'Stamps FRA Travel_Time__c / Job_Time__c (hours). Travel_Time doubles when Travel_Home__c. @formula-equivalent — replaced by Number formulas on conversion.',
  triggers: 'Field_Resource_Appointment__c insert.',
  handler: _stampFraDurations,
});

registerTrigger({
  name: 'FRA_StampDurations_Update',
  object: 'Field_Resource_Appointment__c',
  when: 'afterUpdate',
  fields: ['Job_Start__c', 'Job_End__c', 'Travel_Start__c', 'Travel_End__c', 'Travel_Home__c'],
  description: 'Recomputes FRA durations when any time field or Travel_Home changes.',
  triggers: 'Field_Resource_Appointment__c update of a time field or Travel_Home__c.',
  handler: _stampFraDurations,
});

// §2.7 — Roll FRA durations up to the Work Order (Working = sum, Travel = average).
// Fires on insert and when the Log Time LWC stamps Job_Time__c / Travel_Time__c
// (its follow-up write). Writes only WO total fields — no FRA write, so no loop.
registerTrigger({
  name: 'FRA_RollupWoTimes_Insert',
  object: 'Field_Resource_Appointment__c',
  when: 'afterInsert',
  description: 'Rolls FRA Job_Time__c (sum) / Travel_Time__c (average) up to WorkOrder.Total_Working_Time__c / Total_Travel_Time__c. [§2.7]',
  triggers: 'Field_Resource_Appointment__c insert.',
  handler: _rollupFromFra,
});
registerTrigger({
  name: 'FRA_RollupWoTimes_Update',
  object: 'Field_Resource_Appointment__c',
  when: 'afterUpdate',
  fields: ['Job_Time__c', 'Travel_Time__c', 'Work_Order__c', 'Service_Appointment__c'],
  description: 'Recomputes WO Working/Travel rollups when an FRA duration or its WO/SA link changes.',
  triggers: 'Field_Resource_Appointment__c update of a duration or parent link.',
  handler: _rollupFromFra,
});
