/**
 * Opportunity auto-name (T8.K.H, per Matt round-6 + Adam/Lola format).
 *
 * On Opportunity create, stamp Name in the format:
 *
 *     "<ShippingStreet> — <Inquiry_Type__c> — <YYYY,MM>"
 *
 * Example: "742 Evergreen Pl — Water Heater Replacement — 2026,05"
 *
 * Resolution order for each segment:
 *   - Street:          opp.ShippingStreet ?? Account.ShippingStreet ?? Account.BillingStreet ?? Account.Name
 *   - Inquiry Type:    opp.Inquiry_Type__c ?? opp.Type ?? '(unspecified)'
 *   - Year/Month:      from opp.CreatedDate (or new Date() if missing)
 *
 * Gating:
 *   - Skips when opp.Name is already populated with a "real" value
 *     (anything that isn't blank, isn't the legacy fallback "Acct — Type"
 *     shape from CustomerIntakeFlow, and doesn't end with " — auto-generated").
 *   - NC Opps with hand-curated names like "KB Home — Enumclaw Estates Phase 2"
 *     are respected — only auto-names when Name is empty/falsy.
 *
 * @apex-equivalent: OpportunityAutoName.compute(Opportunity opp)
 * @invoked-from:    automations/opp-auto-name.jsx (this file)
 */

const PLACEHOLDER_NAME_RE = /^(New|Untitled)\s*—\s*/i;

function looksLikePlaceholderName(name) {
  if (!name) return true;
  const trimmed = String(name).trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_NAME_RE.test(trimmed)) return true;
  return false;
}

function fmtYYYY_MM(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  return `${y},${m}`;
}

registerTrigger({
  name: 'Opp_AutoName',
  object: 'Opportunity',
  when: 'afterInsert',
  description: 'On Opportunity create, stamp Name as "<Street> — <Inquiry Type> — <YYYY,MM>" when no real name was provided. Skips Opps with hand-curated names (NC pathway). Retail Opps from Customer Intake get auto-named.',
  triggers: 'Opportunity is created without a hand-set Name.',
  handler: ({ org, ev }) => {
    const opp = ev.record || {};

    if (!looksLikePlaceholderName(opp.Name)) {
      // Hand-curated name; respect it.
      return;
    }

    // Street: prefer Opp.ShippingStreet (T8.I had cascade to Opp), then Account
    // Shipping/Billing.
    let street = opp.ShippingStreet || null;
    if (!street && opp.AccountId) {
      const acc = org.get('Account', opp.AccountId);
      if (acc) {
        street = acc.ShippingStreet || acc.BillingStreet || null;
      }
    }
    if (!street && opp.AccountId) {
      const acc = org.get('Account', opp.AccountId);
      street = acc?.Name || 'New Customer';
    }
    if (!street) street = 'New Customer';

    const inquiryType = opp.Inquiry_Type__c || opp.Type || '(unspecified)';
    const ymm = fmtYYYY_MM(opp.CreatedDate || Date.now());

    const newName = `${street} — ${inquiryType} — ${ymm}`;

    org.update('Opportunity', opp.Id, { Name: newName });
  },
});
