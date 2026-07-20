/* ============================================================
   ofp-cover-text.jsx — RT-flow projections that populate the
   Cover Sheet / FSL text blocks. Related lists can't render on
   the Field Service mobile cover sheet, so we flatten the OFP's
   options + equipment (and the WO's permits) into LongTextArea
   fields.

   Source of truth:
     · System Options   → Opp_FP_System_Option__c records (qty × name)
     · Project Options  → Opp_FP_Project_Option__c records (qty × name)
     · Equipment        → OFP systems → asset-worthy components
                          (SAME resolver as WOLI creation — see note)
     · Permits          → Permit__c records on the Work Order (type — status)

   Flow:
     · OFP create/update  → recompute the OFP's three text fields, then
       propagate them to every related Work Order (guarded against loops).
     · WO create / OFP-link change → pull the OFP's three text fields.
     · Permit create/update/delete → rebuild the parent WO's Permits text.

   NOTE on parity: _resolveSystemComponents below is a faithful copy of the
   resolver in components/SpawnWorkOrdersModal.jsx. Per the build rule we do
   NOT edit the WOLI-creation logic; this duplicate must stay in sync with it
   so the Equipment text == the WO's WOLI related list. (Convert both to one
   shared util during the #56 WOLI-subflow refactor.)
   ============================================================ */

/* ----- formatting ----- */
function _ct_qty(q){ return String(Number(q) || 0).padStart(2, '0'); }       // zero-padded 2-char qty so lines align (08, 09, 42, 80…); 100+ just runs longer
function _ct_line(qty, name){ return _ct_qty(qty) + ' x ' + (name || '—'); }

/* ----- resolver — KEEP IN SYNC with SpawnWorkOrdersModal._resolveSystemComponents ----- */
function _ct_resolveSystemComponents(sys){
  const out = [];
  const seen = new Set();
  const push = (productId, qty, role) => {
    if(!productId || seen.has(productId)) return;
    seen.add(productId);
    out.push({ productId, qty: Number(qty) || 1, role });
  };
  push(sys.Outdoor_Unit_Product__c, 1, 'Outdoor Unit');
  push(sys.Air_Handler_Product__c,  1, 'Air Handler');
  push(sys.Coil_Product__c,         1, 'Coil');
  push(sys.Furnace_Product__c,      1, 'Furnace');
  push(sys.Strip_Heat_Product__c,   1, 'Strip Heat');
  push(sys.Thermostat_Product__c,   1, 'Thermostat');
  push(sys.Filter_Product__c,       1, 'Filter');
  if(out.length === 0 && sys.Equipment_Selection__c){
    const rows = org.list('Bundle_Component__c', b => b.Bundle_Product__c === sys.Equipment_Selection__c);
    for(const b of rows) push(b.Component_Product__c, b.Quantity__c, b.Component_Role__c);
  }
  if(out.length === 0 && sys.Equipment_Selection__c){
    push(sys.Equipment_Selection__c, 1, 'Equipment');
  }
  return out;
}

/* ----- object families (OFP vs WOFP) so the SAME builders serve both the
   Opportunity Floor Plan and the per-WO Work Order Floor Plan snapshot. ----- */
var _CT_OFP_FAM  = { systemObj: 'Opp_FP_System__c',  systemOptionObj: 'Opp_FP_System_Option__c',  projectOptionObj: 'Opp_FP_Project_Option__c',  planObj: 'Opportunity_Floor_Plan__c', sysParent: 'Opportunity_Floor_Plan__c', sysOptParent: 'Opp_FP_System__c', ploParent: 'Opportunity_Floor_Plan__c' };
var _CT_WOFP_FAM = { systemObj: 'WO_FP_System__c',   systemOptionObj: 'WO_FP_System_Option__c',   projectOptionObj: 'WO_FP_Project_Option__c',   planObj: 'WorkOrder_Floor_Plan__c',  sysParent: 'WorkOrder_Floor_Plan__c',  sysOptParent: 'WO_FP_System__c',  ploParent: 'WorkOrder_Floor_Plan__c' };

/* ----- text builders (family-parameterized; default to the OFP family) ----- */
function _ct_systemOptionsText(org, ofpId, fam){
  fam = fam || _CT_OFP_FAM;
  // Per-system cover-sheet blocks. Each system gets a numbered header carrying its
  // square footage + rolled-up supply/return counts (SA/RA), then the equipment
  // location, the DM-1 per-zone supply/return breakdown, and the system's add-on
  // option lines lettered a/b/c (so an email can say "change 2b"). Zone lines
  // (Zone_Measure__c set) feed the Supplies/Returns breakdown, not the option list.
  // Renders on the WorkOrder Cover Sheet layout and the FSL mobile cover sheet —
  // both read this single field, so restructuring here updates every surface.
  const systems = org.list(fam.systemObj, s => s[fam.sysParent] === ofpId)
    .sort((a, b) => (Number(a.System_Number__c) || 0) - (Number(b.System_Number__c) || 0));
  if(!systems.length) return null;
  const IND = '     ';
  const blocks = [];
  let n = 0;
  systems.forEach(sys => {
    n++;
    const label = (sys.Name && String(sys.Name).trim())
      ? String(sys.Name).trim()
      : ('System ' + (sys.System_Number__c || n));
    const sqft = Number(sys.System_Square_Footage__c) || 0;
    const sa = Number(sys.Supply_Count__c) || 0;
    const ra = Number(sys.Return_Count__c) || 0;
    const sqftPart = sqft > 0 ? ' — ' + sqft.toLocaleString() + ' sqft' : '';
    const lines = [ n + '. ' + label + sqftPart + ' | SA:' + sa + ' RA:' + ra ];
    const loc = (sys.Air_Handler_Location__c === 'Other')
      ? String(sys.Air_Handler_Location_Custom__c || '').trim()
      : String(sys.Air_Handler_Location__c || '').trim();
    if(loc) lines.push(IND + 'Location: ' + loc);
    const zones = org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === sys.Id && !!o.Zone_Measure__c && (Number(o.Qty__c) || 0) > 0);
    const zoneLine = (measure) => {
      const zs = zones.filter(z => z.Zone_Measure__c === measure);
      return zs.length ? zs.map(z => (z.Option_Name__c || 'Zone') + ' ' + (Number(z.Qty__c) || 0)).join(', ') : null;
    };
    const sup = zoneLine('Supply');
    const ret = zoneLine('Return');
    if(sup) lines.push(IND + 'Supplies: ' + sup);
    if(ret) lines.push(IND + 'Returns: ' + ret);
    // Exclude the Supplies / Returns / Labor projection rows — they duplicate the SA/RA
    // header (and the per-zone breakdown) or aren't needed on the cover sheet. Real add-on
    // options (Line Set, Misc, gas, etc.) still list.
    org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === sys.Id && !o.Zone_Measure__c && (Number(o.Qty__c) || 0) > 0 && !/^\s*(supplies|returns|labor)\b/i.test(o.Option_Name__c || o.Name || ''))
      .sort((a, b) => String(a.Option_Name__c || a.Name || '').localeCompare(String(b.Option_Name__c || b.Name || '')))
      .forEach((o, i) => lines.push(IND + String.fromCharCode(97 + i) + '. ' + _ct_line(o.Qty__c, o.Option_Name__c || o.Name)));
    blocks.push(lines.join('\n'));
  });
  return blocks.length ? blocks.join('\n\n') : null;
}
function _ct_projectOptionsText(org, ofpId, fam){
  fam = fam || _CT_OFP_FAM;
  const rows = org.list(fam.projectOptionObj, p => p[fam.ploParent] === ofpId && (Number(p.Qty__c) || 0) > 0)
    .sort((a, b) => String(a.Item__c || a.Name || '').localeCompare(String(b.Item__c || b.Name || '')));
  if(!rows.length) return null;
  return rows.map(p => _ct_line(p.Qty__c, p.Item__c || p.Name)).join('\n');
}
function _ct_equipmentText(org, ofpId){
  const systems = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === ofpId);
  const lines = [];
  systems.forEach(sys => {
    const sysQty = Math.max(1, Number(sys.Qty__c) || 1);
    _ct_resolveSystemComponents(sys).forEach(c => {
      let prod = null; try { prod = org.get('Product2', c.productId); } catch(_){}
      if(!prod || prod.Is_Asset__c !== true) return;   // same Is_Asset__c gate as WOLI creation
      lines.push(_ct_line((Number(c.qty) || 1) * sysQty, prod.Name));
    });
  });
  return lines.length ? lines.join('\n') : null;
}

/* ----- OFP → text, then propagate to related Work Orders ----- */
function _ct_ofpTexts(org, ofpId){
  return {
    System_Options_Text__c:  _ct_systemOptionsText(org, ofpId),
    Project_Options_Text__c: _ct_projectOptionsText(org, ofpId),
    Equipment_Text__c:       _ct_equipmentText(org, ofpId),
  };
}
function _ct_changed(rec, t){
  return (rec.System_Options_Text__c || null)  !== (t.System_Options_Text__c || null)
      || (rec.Project_Options_Text__c || null) !== (t.Project_Options_Text__c || null)
      || (rec.Equipment_Text__c || null)       !== (t.Equipment_Text__c || null);
}
function _ct_writeOfp(org, ofpId){
  if(!ofpId) return;
  const ofp = org.get('Opportunity_Floor_Plan__c', ofpId);
  if(!ofp) return;
  const t = _ct_ofpTexts(org, ofpId);
  if(_ct_changed(ofp, t)) org.update('Opportunity_Floor_Plan__c', ofpId, t);   // guard prevents trigger loop
  org.list('WorkOrder', w => w.Opportunity_Floor_Plan__c === ofpId).forEach(w => {
    if(_ct_changed(w, t)) org.update('WorkOrder', w.Id, t);
  });
}
function _ct_pullWo(org, woId){
  if(!woId) return;
  const wo = org.get('WorkOrder', woId);
  if(!wo || !wo.Opportunity_Floor_Plan__c) return;
  const ofp = org.get('Opportunity_Floor_Plan__c', wo.Opportunity_Floor_Plan__c);
  if(!ofp) return;
  const t = {
    System_Options_Text__c:  ofp.System_Options_Text__c || null,
    Project_Options_Text__c: ofp.Project_Options_Text__c || null,
    Equipment_Text__c:       ofp.Equipment_Text__c || null,
  };
  if(_ct_changed(wo, t)) org.update('WorkOrder', woId, t);
}

/* ----- WOFP direct edit → recompute the WOFP's OWN cover-text blocks from its WO_FP_*
   children. The OFP-side triggers only fire on Opportunity Floor Plan objects, so a plan
   edited via the Floor Plan tab ON the Work Order (WOFP) never refreshed its text. Reads
   the WOFP family and writes the WorkOrder_Floor_Plan__c record (changed-guard = no loop). ----- */
function _ct_writeWofp(org, wofpId){
  if(!wofpId) return;
  const wofp = org.get('WorkOrder_Floor_Plan__c', wofpId);
  if(!wofp) return;
  const t = {
    System_Options_Text__c:  _ct_systemOptionsText(org, wofpId, _CT_WOFP_FAM),
    Project_Options_Text__c: _ct_projectOptionsText(org, wofpId, _CT_WOFP_FAM),
  };
  if((wofp.System_Options_Text__c || null) !== (t.System_Options_Text__c || null)
     || (wofp.Project_Options_Text__c || null) !== (t.Project_Options_Text__c || null)){
    org.update('WorkOrder_Floor_Plan__c', wofpId, t);
  }
  // Propagate up to the parent Work Order — the Cover Sheet / FSL mobile read the
  // text off the WorkOrder, not the WOFP. Editing the plan on the WO must refresh
  // those fields (WOFP is a per-WO snapshot, so a direct WOFP edit intentionally
  // overrides the values originally pulled from the OFP). Equipment_Text__c is left
  // untouched — the WOFP does not recompute it. changed-guard prevents a loop.
  const woId = wofp.Work_Order__c;
  if(woId){
    const wo = org.get('WorkOrder', woId);
    if(wo && ((wo.System_Options_Text__c || null) !== (t.System_Options_Text__c || null)
              || (wo.Project_Options_Text__c || null) !== (t.Project_Options_Text__c || null))){
      org.update('WorkOrder', woId, {
        System_Options_Text__c:  t.System_Options_Text__c,
        Project_Options_Text__c: t.Project_Options_Text__c,
      });
    }
  }
}

/* ----- Permits → WO text ----- */
function _ct_writePermits(org, woId){
  if(!woId) return;
  const wo = org.get('WorkOrder', woId);
  if(!wo) return;
  const permits = org.list('Permit__c', p => p.Work_Order__c === woId);
  const txt = permits.length
    ? permits.map(p => (p.Permit_Type__c || 'Permit') + ' — ' + (p.Status__c || '—')).join('\n')
    : null;
  if((wo.Permits_Text__c || null) !== (txt || null)) org.update('WorkOrder', woId, { Permits_Text__c: txt });
}

/* ----- DM-9: Opportunity Bid Includes — regenerated from all non-draft plans
   whenever a plan is saved/added/removed. Replaces the manual "Generate from
   plans" button (bidBuildIncludes lives in bid-pricing.jsx, exposed on window).
   Skips the write when nothing generates (no non-draft plans) so a plans-less
   Opp keeps any hand-entered boilerplate; changed-guard prevents trigger loops. ----- */
function _ct_writeOppIncludes(org, oppId){
  if(!oppId || typeof window === 'undefined' || typeof window.bidBuildIncludes !== 'function') return;
  const opp = org.get('Opportunity', oppId);
  if(!opp) return;
  const txt = window.bidBuildIncludes(oppId) || '';
  if(!txt) return;                                            // no non-draft plans yet → leave existing text
  if((opp.Bid_Includes__c || '') !== txt) org.update('Opportunity', oppId, { Bid_Includes__c: txt });
}

/* ----- triggers ----- */
registerTrigger({
  name: 'OFP_BidIncludes_Update',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterUpdate',
  fields: ['System_Count__c', 'Systems_Subtotal__c', 'Equipment_Subtotal__c', 'Project_Options_Subtotal__c', 'Bid_Total__c', 'Total_Per_Lot__c', 'Status__c', 'Plan_Number__c', 'Name'],
  description: 'DM-9: regenerates the Opportunity Bid Includes text from all non-draft plans whenever a plan is saved/edited (a system/option edit restamps OFP subtotals, which fires this).',
  triggers: 'Any plan (OFP) subtotal / status / identifier change.',
  handler: ({ org, ev }) => _ct_writeOppIncludes(org, (ev.record || {}).Opportunity__c),
});
registerTrigger({
  name: 'OFP_BidIncludes_Insert',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterInsert',
  description: 'DM-9: regenerates the Opportunity Bid Includes when a plan is added.',
  triggers: 'Opportunity Floor Plan created.',
  handler: ({ org, ev }) => _ct_writeOppIncludes(org, (ev.record || {}).Opportunity__c),
});
registerTrigger({
  name: 'OFP_BidIncludes_Delete',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterDelete',
  description: 'DM-9: regenerates the Opportunity Bid Includes when a plan is removed.',
  triggers: 'Opportunity Floor Plan deleted.',
  handler: ({ org, ev }) => _ct_writeOppIncludes(org, (ev.record || {}).Opportunity__c),
});
registerTrigger({
  name: 'OFP_CoverText_Update',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterUpdate',
  // Fires when the bid recompute restamps subtotals (which happens whenever a
  // system/option changes). Text fields are intentionally NOT listed → no loop.
  fields: ['System_Count__c', 'Systems_Subtotal__c', 'Equipment_Subtotal__c', 'Project_Options_Subtotal__c', 'Bid_Total__c', 'Total_Per_Lot__c', 'Floor_Plan__c'],
  description: 'Recomputes the OFP System Options / Project Options / Equipment text blocks and propagates them to every related Work Order so the Cover Sheet / FSL stay current.',
  triggers: 'OFP bid subtotals or Floor Plan link change (i.e. a system/option was edited).',
  handler: ({ org, ev }) => _ct_writeOfp(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'OFP_CoverText_Insert',
  object: 'Opportunity_Floor_Plan__c',
  when: 'afterInsert',
  description: 'On OFP insert, stamps the three Cover Sheet text blocks (usually empty until systems/options are added, then refreshed on update).',
  triggers: 'Opportunity Floor Plan created.',
  handler: ({ org, ev }) => _ct_writeOfp(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'OFP_CoverText_SystemDisplayFields',
  object: 'Opp_FP_System__c',
  when: 'afterUpdate',
  // Display-only system fields render in the System Options text but move no
  // subtotal, so a sqft/name/location-only edit never restamped the OFP and the
  // text went stale (symptom: sqft only appeared once a zone edit moved labor).
  fields: ['System_Square_Footage__c', 'Name', 'Air_Handler_Location__c', 'Air_Handler_Location_Custom__c'],
  description: 'Recomputes the Cover Sheet text blocks when a system\u2019s display fields (square footage, name, air-handler location) change without moving a bid subtotal.',
  triggers: 'Opp_FP_System__c display fields change.',
  handler: ({ org, ev }) => _ct_writeOfp(org, (ev.record || {}).Opportunity_Floor_Plan__c),
});
/* ---- WOFP mirrors of the two OFP recompute triggers. A plan edited via the Floor Plan
   tab ON the Work Order writes WO_FP_* children + restamps WorkOrder_Floor_Plan__c
   subtotals (FloorPlanBid.save → recalcBidOfp), but nothing recomputed the WOFP's own
   text — so the Project Systems / Options text went stale. These fix that. No WOFP
   afterInsert trigger: the WOFP pipeline copies the text from the OFP at spawn, and an
   insert-time recompute would clobber it with null before children exist. ---- */
registerTrigger({
  name: 'WOFP_CoverText_Update',
  object: 'WorkOrder_Floor_Plan__c',
  when: 'afterUpdate',
  // Same guard as the OFP side: text fields NOT listed → no loop.
  fields: ['System_Count__c', 'Systems_Subtotal__c', 'Equipment_Subtotal__c', 'Project_Options_Subtotal__c', 'Bid_Total__c', 'Total_Per_Lot__c', 'Floor_Plan__c'],
  description: 'Recomputes the WOFP System Options / Project Options text blocks when its bid subtotals restamp (i.e. a WO_FP_* system/option was edited directly on the Work Order).',
  triggers: 'WOFP bid subtotals or Floor Plan link change (a WO_FP_* system/option was edited).',
  handler: ({ org, ev }) => _ct_writeWofp(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'WOFP_CoverText_SystemDisplayFields',
  object: 'WO_FP_System__c',
  when: 'afterUpdate',
  fields: ['System_Square_Footage__c', 'Name', 'Air_Handler_Location__c', 'Air_Handler_Location_Custom__c'],
  description: 'Recomputes the WOFP text blocks when a WO_FP_System’s display fields (square footage, name, air-handler location) change without moving a bid subtotal.',
  triggers: 'WO_FP_System__c display fields change.',
  handler: ({ org, ev }) => _ct_writeWofp(org, (ev.record || {}).WorkOrder_Floor_Plan__c),
});
registerTrigger({
  name: 'WO_PullCoverText_Insert',
  object: 'WorkOrder',
  when: 'afterInsert',
  description: 'On Work Order insert, pulls the linked OFP’s System Options / Project Options / Equipment text down to the WO for the Cover Sheet / FSL.',
  triggers: 'Work Order created.',
  handler: ({ org, ev }) => _ct_pullWo(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'WO_PullCoverText_Update',
  object: 'WorkOrder',
  when: 'afterUpdate',
  fields: ['Opportunity_Floor_Plan__c'],
  description: 'When a Work Order’s Opportunity Floor Plan link changes, refreshes the synced Cover Sheet text blocks from the new OFP.',
  triggers: 'WorkOrder.Opportunity_Floor_Plan__c changes.',
  handler: ({ org, ev }) => _ct_pullWo(org, (ev.record || {}).Id),
});
registerTrigger({
  name: 'WO_PermitsText_Insert',
  object: 'Permit__c',
  when: 'afterInsert',
  description: 'On Permit insert, rebuilds the parent Work Order’s Permits text block for the FSL Cover Sheet.',
  triggers: 'Permit created.',
  handler: ({ org, ev }) => _ct_writePermits(org, (ev.record || {}).Work_Order__c),
});
registerTrigger({
  name: 'WO_PermitsText_Update',
  object: 'Permit__c',
  when: 'afterUpdate',
  fields: ['Permit_Type__c', 'Status__c', 'Work_Order__c'],
  description: 'On Permit type/status/WO change, rebuilds the parent Work Order’s Permits text block.',
  triggers: 'Permit_Type__c / Status__c / Work_Order__c changes on a Permit.',
  handler: ({ org, ev }) => _ct_writePermits(org, (ev.record || {}).Work_Order__c),
});
registerTrigger({
  name: 'WO_PermitsText_Delete',
  object: 'Permit__c',
  when: 'afterDelete',
  description: 'On Permit delete, rebuilds the parent Work Order’s Permits text block so the removed permit drops off the Cover Sheet.',
  triggers: 'Permit deleted.',
  handler: ({ org, ev }) => _ct_writePermits(org, (ev.record || {}).Work_Order__c),
});
