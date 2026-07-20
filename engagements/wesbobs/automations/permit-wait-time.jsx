/**
 * Permit_StampWaitTime (§2.4) — stamps Permit__c.Wait_Time_Days__c.
 *
 * Salesforce-faithful intent: Wait_Time_Days__c is a Number FORMULA field
 *   IF(ISBLANK(Issued_Date__c), TODAY() - Applied_Date__c, Issued_Date__c - Applied_Date__c)
 * i.e. turnaround once issued, else running days open since Applied. The POC
 * formula engine cannot diff Date values (toNumber on an ISO date string is 0),
 * so we stamp the number on insert/update here instead. Marked
 * @formula-equivalent on the field so conversion replaces this with the real
 * formula and drops the automation.
 *
 * Reporting note: a still-open permit's value is the running days-open at the
 * moment of the last save (it does not tick on its own in the POC). Good enough
 * to flag "no Issued Date AND Wait Time > N" in list views / reports for the demo.
 *
 * Loop-safety: afterUpdate watches only [Applied_Date__c, Issued_Date__c]; this
 * handler writes Wait_Time_Days__c (NOT a watched field) and only when the value
 * actually changes, so the self-update can't re-fire the trigger.
 */

function _permitWaitDays(permit, today) {
  const applied = permit.Applied_Date__c;
  if (!applied) return null;                       // no applied date → nothing to measure
  const end = permit.Issued_Date__c || today;      // issued → turnaround; else running
  const ms = new Date(end + 'T00:00:00Z') - new Date(applied + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.round(ms / 86400000));   // whole days, never negative
}

function _stampPermitWait({ org, ev }) {
  const permit = ev.record || {};
  if (!permit.Id) return;
  const today = new Date().toISOString().slice(0, 10);
  const next = _permitWaitDays(permit, today);
  const cur = permit.Wait_Time_Days__c;
  // Idempotent: only write when the computed value differs from what's stored.
  const same = (next == null && (cur == null || cur === '')) || Number(cur) === Number(next);
  if (same) return;
  try { org.update('Permit__c', permit.Id, { Wait_Time_Days__c: next }); }
  catch (e) { console.warn('[Permit_StampWaitTime] could not stamp', permit.Id, e); }
}

registerTrigger({
  name: 'Permit_StampWaitTime',
  object: 'Permit__c',
  when: 'afterInsert',
  description: 'Stamps Permit__c.Wait_Time_Days__c = days from Applied to Issued (or running days open while unissued). @formula-equivalent — replaced by a Number formula on conversion.',
  triggers: 'Permit__c insert.',
  handler: _stampPermitWait,
});

registerTrigger({
  name: 'Permit_StampWaitTime_Update',
  object: 'Permit__c',
  when: 'afterUpdate',
  fields: ['Applied_Date__c', 'Issued_Date__c'],
  description: 'Recomputes Wait_Time_Days__c when Applied/Issued dates change.',
  triggers: 'Permit__c update of Applied_Date__c or Issued_Date__c.',
  handler: _stampPermitWait,
});
