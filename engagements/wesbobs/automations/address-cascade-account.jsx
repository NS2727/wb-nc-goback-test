/**
 * Account billing↔shipping address autopop (T2.14, mirrors FSL accelerator).
 *
 * When an Account is created or updated:
 *  - If BillingAddress fields are populated and ShippingAddress fields are blank, copy across.
 *  - If ShippingAddress fields are populated and BillingAddress fields are blank, copy across.
 *  - Skip if either side is fully populated already (don't clobber different addresses).
 *
 * Real Salesforce: this is a flow on Account that runs before insert / before
 * update. Here we use afterInsert + afterUpdate (the POC trigger engine) and
 * write back via org.update.
 */

const BILLING_FIELDS  = ['BillingStreet', 'BillingCity', 'BillingState', 'BillingPostalCode', 'BillingCountry'];
const SHIPPING_FIELDS = ['ShippingStreet', 'ShippingCity', 'ShippingState', 'ShippingPostalCode', 'ShippingCountry'];

function _hasAny(rec, fields) {
  return fields.some(f => rec[f] && String(rec[f]).trim() !== '');
}

function _allBlank(rec, fields) {
  return fields.every(f => !rec[f] || String(rec[f]).trim() === '');
}

function _copy(src, srcFields, dstFields) {
  const patch = {};
  for (let i = 0; i < srcFields.length; i++) {
    patch[dstFields[i]] = src[srcFields[i]] || null;
  }
  return patch;
}

function _runAutopop({ org, ev }) {
  const acc = ev.record || {};
  const billingHas  = _hasAny(acc, BILLING_FIELDS);
  const shippingHas = _hasAny(acc, SHIPPING_FIELDS);
  const billingBlank  = _allBlank(acc, BILLING_FIELDS);
  const shippingBlank = _allBlank(acc, SHIPPING_FIELDS);

  if (billingHas && shippingBlank) {
    org.update('Account', acc.Id, _copy(acc, BILLING_FIELDS, SHIPPING_FIELDS));
    return;
  }
  if (shippingHas && billingBlank) {
    org.update('Account', acc.Id, _copy(acc, SHIPPING_FIELDS, BILLING_FIELDS));
    return;
  }
}

registerTrigger({
  name: 'Account_AddressAutopop_Insert',
  object: 'Account',
  when: 'afterInsert',
  description: 'On Account insert, mirrors Billing↔Shipping address when one side is blank. Field Service accelerator pattern — saves CSRs from typing the same address twice for residential customers whose service location matches their billing.',
  triggers: 'Account record is created.',
  handler: _runAutopop,
});

registerTrigger({
  name: 'Account_AddressAutopop_Update',
  object: 'Account',
  when: 'afterUpdate',
  fields: BILLING_FIELDS.concat(SHIPPING_FIELDS),
  description: 'Same Billing↔Shipping mirroring as the Insert variant, applied when an Account address is edited after creation. Skips fields that are already populated on the destination side.',
  triggers: 'Any of Account.BillingStreet/City/State/PostalCode/Country or Shipping equivalents change.',
  handler: _runAutopop,
});
