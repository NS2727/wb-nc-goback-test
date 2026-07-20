/**
 * Address + geolocation cascade (WES/Bob's, CL-02 / CL-06, PC-8).
 *
 * PC-8 (Nick, 2026-07-01): the WORK ORDER is the single controlling record for a
 * lot's service address AND geolocation. Editing address or lat/long on the Work
 * Order propagates ONE-WAY to:
 *     → the parent Lot Account (Billing* + Shipping*)
 *     → every sibling Service Appointment under that WO
 * and a newly-created SA inherits address + geo from its Work Order.
 *
 * This SUPERSEDES the earlier bidirectional model (CL-02, Adam Barhan / Kayleigh
 * Campos, 2026-04-28) in which the address could be entered on the Account, the WO,
 * or any SA and would sync in every direction. Per PC-8 the reverse / independent
 * flows are removed so there is exactly one source of truth: the Work Order. (The
 * former Account→down handler is intentionally no longer registered — see below.)
 *
 * Loop control: the runtime trigger engine sets batchActive=true for a handler's
 * duration and short-circuits re-entrant fires, so the WO→Account/SA writes here
 * don't re-trigger. We also equality-guard each write so an unchanged value never
 * dirties LastModifiedDate.
 *
 * Touches: WorkOrder, Account, ServiceAppointment.
 * See: docs/feedback/2026-04-28-poc-v2-feedback.md §CL-02; PC Pass 2026-07-01 §PC-8.
 */

/* ---------- shared helpers ---------- */

// Address field-lists. Account uses Billing*/Shipping* prefixes; WO/SA use bare names.
const ACCOUNT_ADDRESS_FIELDS  = ['BillingStreet',  'BillingCity',  'BillingState',  'BillingPostalCode'];
const ACCOUNT_SHIPPING_FIELDS = ['ShippingStreet', 'ShippingCity', 'ShippingState', 'ShippingPostalCode'];
const PLACE_ADDRESS_FIELDS    = ['Street',         'City',         'State',         'PostalCode'];

// PC-8 geolocation field-lists (lat/long), same prefix pattern as the address fields.
const ACCOUNT_GEO_FIELDS          = ['BillingLatitude',  'BillingLongitude'];
const ACCOUNT_SHIPPING_GEO_FIELDS = ['ShippingLatitude', 'ShippingLongitude'];
const PLACE_GEO_FIELDS            = ['Latitude',         'Longitude'];

// Lot/site accounts receive the cascade. 'Lot' is what Create-Work-Orders stamps;
// 'Residential' is the post-remap label. Accept both.
const SITE_ACCOUNT_TYPES = new Set(['Lot', 'Residential']);

function _readAddress(record, fields){
  return {
    Street:     record[fields[0]] ?? null,
    City:       record[fields[1]] ?? null,
    State:      record[fields[2]] ?? null,
    PostalCode: record[fields[3]] ?? null,
  };
}
function _writeAddress(addr, fields){
  return { [fields[0]]: addr.Street, [fields[1]]: addr.City, [fields[2]]: addr.State, [fields[3]]: addr.PostalCode };
}
function _sameAddress(a, b){
  const norm = (v) => (v === '' || v == null) ? null : v;
  return norm(a.Street) === norm(b.Street) && norm(a.City) === norm(b.City)
      && norm(a.State) === norm(b.State) && norm(a.PostalCode) === norm(b.PostalCode);
}

// Geo helpers — numeric compare, treats '' / null as "unset".
function _readGeo(record, fields){
  const num = (v) => (v === '' || v == null) ? null : (Number.isFinite(Number(v)) ? Number(v) : null);
  return { Latitude: num(record[fields[0]]), Longitude: num(record[fields[1]]) };
}
function _writeGeo(geo, fields){
  return { [fields[0]]: geo.Latitude, [fields[1]]: geo.Longitude };
}
function _sameGeo(a, b){
  return a.Latitude === b.Latitude && a.Longitude === b.Longitude;
}

/* ---------- Auto-1 (REMOVED per PC-8) ----------
 * The former `AddressCascade_AccountDown` handler (Account address change → cascade
 * down to WOs + SAs) is intentionally NOT registered. Under PC-8 the Work Order is
 * the single source of truth: editing a lot Account's address/geo no longer
 * propagates — those values are entered and changed on the Work Order. The helpers
 * above stay shared with Auto-2 / Auto-3.
 */

/* ---------- Auto-2: WorkOrder (authoritative) → Account + ServiceAppointments ---------- */

registerTrigger({
  // Name kept stable (legacy "…Up") to avoid breaking Demo-Controls / references;
  // semantically it is now the single WO→Account+SA authoritative push.
  name: 'AddressCascade_WorkOrderUp',
  object: 'WorkOrder',
  when: 'afterUpdate',
  fields: [...PLACE_ADDRESS_FIELDS, ...PLACE_GEO_FIELDS],
  description: 'PC-8: the Work Order is the controlling record for the lot service address AND geolocation. On any WO Street/City/State/PostalCode/Latitude/Longitude change, push the values ONE-WAY to the parent Lot Account (Billing + Shipping) and to every sibling Service Appointment. Loop- and equality-guarded.',
  triggers: 'Any of WorkOrder.Street/City/State/PostalCode/Latitude/Longitude change.',
  handler: ({ org, ev }) => {
    const wo = ev.record || {};
    const addr = _readAddress(wo, PLACE_ADDRESS_FIELDS);
    const geo  = _readGeo(wo, PLACE_GEO_FIELDS);
    let accUpdated = 0, saUpdated = 0;

    // → parent Lot Account (Billing + Shipping): address + geo.
    if (wo.AccountId) {
      let acc;
      try { acc = org.get('Account', wo.AccountId); }
      catch (e) { console.warn(`[AddressCascade_WorkOrder] Account ${wo.AccountId} missing — skip.`, e); }
      if (acc && SITE_ACCOUNT_TYPES.has(acc.Type)) {
        const patch = {};
        if (!_sameAddress(_readAddress(acc, ACCOUNT_ADDRESS_FIELDS), addr) ||
            !_sameAddress(_readAddress(acc, ACCOUNT_SHIPPING_FIELDS), addr)) {
          Object.assign(patch, _writeAddress(addr, ACCOUNT_ADDRESS_FIELDS), _writeAddress(addr, ACCOUNT_SHIPPING_FIELDS));
        }
        if (!_sameGeo(_readGeo(acc, ACCOUNT_GEO_FIELDS), geo) ||
            !_sameGeo(_readGeo(acc, ACCOUNT_SHIPPING_GEO_FIELDS), geo)) {
          Object.assign(patch, _writeGeo(geo, ACCOUNT_GEO_FIELDS), _writeGeo(geo, ACCOUNT_SHIPPING_GEO_FIELDS));
        }
        if (Object.keys(patch).length) { org.update('Account', acc.Id, patch); accUpdated++; }
      }
    }

    // → every sibling Service Appointment under this WO: address + geo.
    const sas = org.list('ServiceAppointment', s => s.WorkOrderId === wo.Id);
    for (const sa of sas) {
      const patch = {};
      if (!_sameAddress(_readAddress(sa, PLACE_ADDRESS_FIELDS), addr)) Object.assign(patch, _writeAddress(addr, PLACE_ADDRESS_FIELDS));
      if (!_sameGeo(_readGeo(sa, PLACE_GEO_FIELDS), geo))            Object.assign(patch, _writeGeo(geo, PLACE_GEO_FIELDS));
      if (Object.keys(patch).length) { org.update('ServiceAppointment', sa.Id, patch); saUpdated++; }
    }

    if (accUpdated || saUpdated) {
      console.info(`[AddressCascade_WorkOrder] WO ${wo.Id} (${wo.WorkOrderNumber}) — updated ${accUpdated} lot account, ${saUpdated} SA(s).`);
      if (typeof window !== 'undefined' && typeof window.pushToast === 'function') {
        const bits = [];
        if (accUpdated) bits.push('lot account');
        if (saUpdated)  bits.push(`${saUpdated} Service Appointment${saUpdated === 1 ? '' : 's'}`);
        window.pushToast({ kind: 'info', msg: `Address / geolocation propagated to ${bits.join(' · ')}.` });
      }
    }
  },
});

/* ---------- Auto-3: ServiceAppointment insert → inherit address + geo from parent WO ----------
 *
 * Update-driven Auto-2 doesn't fire for a newly *inserted* SA, so a follow-on
 * appointment (Cannot Complete / failed-QC spawn, Dispatch, mobile Check Out, flows)
 * would arrive blank. On insert, stamp the SA's address + geo from its Work Order
 * (the source of truth). Never blanks an SA when the WO itself is unaddressed yet.
 */
registerTrigger({
  name: 'AddressInherit_ServiceAppointmentInsert',
  object: 'ServiceAppointment',
  when: 'afterInsert',
  description: 'On Service Appointment create, inherit Street/City/State/PostalCode AND Latitude/Longitude from the connected Work Order (the source of truth per PC-8). Covers follow-on appointments and any creation path the update-driven cascade misses.',
  triggers: 'ServiceAppointment insert whose Work Order carries an address / geolocation.',
  handler: ({ org, ev }) => {
    const sa = ev.record || {};
    if (!sa.WorkOrderId) return;
    let wo;
    try { wo = org.get('WorkOrder', sa.WorkOrderId); }
    catch (e) { console.warn(`[AddressInherit_SA] WorkOrder ${sa.WorkOrderId} missing — skip.`, e); return; }
    if (!wo) return;

    const woAddr = _readAddress(wo, PLACE_ADDRESS_FIELDS);
    const woGeo  = _readGeo(wo, PLACE_GEO_FIELDS);
    const woHasAddr = [woAddr.Street, woAddr.City, woAddr.State, woAddr.PostalCode].some(v => v != null && v !== '');
    const woHasGeo  = woGeo.Latitude != null || woGeo.Longitude != null;

    const patch = {};
    if (woHasAddr && !_sameAddress(_readAddress(sa, PLACE_ADDRESS_FIELDS), woAddr)) Object.assign(patch, _writeAddress(woAddr, PLACE_ADDRESS_FIELDS));
    if (woHasGeo  && !_sameGeo(_readGeo(sa, PLACE_GEO_FIELDS), woGeo))              Object.assign(patch, _writeGeo(woGeo, PLACE_GEO_FIELDS));
    if (Object.keys(patch).length) {
      org.update('ServiceAppointment', sa.Id, patch);
      console.info(`[AddressInherit_SA] SA ${sa.Id} inherited address/geo from WO ${wo.Id} (${wo.WorkOrderNumber || ''}).`);
    }
  },
});
