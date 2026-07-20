/**
 * Opportunity Probability auto-stamp.
 *
 * On StageName change, set Probability (%) so it tracks the Stage — mirroring
 * the standard Salesforce "Probability follows Stage" behavior. The POC stages
 * don't 1:1 the Salesforce-native set, so the values below are a sentiment-
 * aligned mapping against the native stage probabilities (Prospecting 10 …
 * Negotiation/Review 90 / Closed Won 100 / Closed Lost 0).
 *
 * Idempotent — only writes when the value actually differs (so the update it
 * issues re-fires afterUpdate, sees no change, and no-ops).
 *
 * @future: per-stage probabilities should live on the StageName picklist values
 * (schema-editor editable) — this reads that value when present and only falls
 * back to the constant below. See todo "stage probabilities as schema props".
 */
const STAGE_PROBABILITY = {
  'New': 10,
  'Appointment Scheduled': 15,
  'Consultation': 15,
  'Estimating': 25,
  'Estimate Sent': 50,
  'Builder Review': 65,
  'Customer Review': 65,
  'Estimate Revision': 55,
  'Follow-Up Needed': 40,
  'Financing Pending': 75,
  'Contract Received': 90,
  'Closed Won': 100,
  'Closed Lost': 0,
};

function _probabilityForStage(stage){
  // Prefer a probability declared on the StageName picklist value (future:
  // editable in the schema editor). Fall back to the sentiment-aligned constant.
  try {
    const pv = (SCHEMA().Opportunity?.fields?.StageName?.picklistValues || [])
      .find(v => (v && (v.fullName || v.value)) === stage);
    if (pv && pv.probability != null) return Number(pv.probability);
  } catch(_){}
  return STAGE_PROBABILITY[stage];
}

registerTrigger({
  name: 'Opp_Stamp_Probability',
  object: 'Opportunity',
  when: 'afterUpdate',
  fields: ['StageName'],
  description: 'On StageName change, stamp Probability (%) from the stage→probability mapping (sentiment-aligned to Salesforce-native stage probabilities).',
  triggers: 'Opportunity.StageName changes.',
  handler: ({ org, ev }) => {
    const opp = ev.record || {};
    const before = ev.before || {};
    if (opp.StageName === before.StageName) return;
    const p = _probabilityForStage(opp.StageName);
    if (p == null) return;
    if (Number(opp.Probability) === Number(p)) return;
    org.update('Opportunity', opp.Id, { Probability: p });
  },
});
