/* ============================================================
   bid-systems.jsx — Per-plan editing UI for the NC Bid LWC:
   recalcBidOfp() roll-up helper, field primitives, the HVAC
   System card (matching Adam's /bid layout), the AHRI match card,
   and the six-group Project-Level Options panel.

   Shares scope with bid-pricing.jsx and FloorPlanBid.jsx (the
   runtime concatenates all engagement components into one IIFE).
   Editing here writes ONLY to OFP / System / Option records —
   never to the base Floor_Plan__c template.
   ============================================================ */

/* ----- System Options catalog (HARDCODED for now — convert to a
   System_Option_Type__mdt Custom Metadata Type before SF export; see questions
   list #55). Each entry projects a flat rollup field on the system into a
   normalized option record so the cover sheet / FSL / textareas can read real
   records, WITHOUT moving pricing off the flat fields (bid-pricing.jsx stays
   the source of truth). Records are priced $0 here — they're a display/projection
   of the count, so recalc's subtotal is unaffected (no double-count). ----- */
const SYSTEM_OPTION_CATALOG = [
  { field: 'Supply_Count__c', name: 'Supplies',    group: 'Supplies'  },
  { field: 'Return_Count__c', name: 'Returns',     group: 'Supplies'  },
  { field: 'Lineset_Qty__c',  name: 'Line Set',    group: 'Accessory' },
  { field: 'Misc_Qty__c',     name: 'Misc',        group: 'Accessory' },
  { field: 'Labor_Hours__c',  name: 'Labor (hrs)', group: 'Other'     },
];

/* Upsert/refresh the catalog option records from a system's flat fields.
   qty > 0 → upsert (matched by Option_Name); qty <= 0 → delete the line.
   Idempotent — safe to call on every save. Only touches the catalog's named
   lines, so genuinely-added options are left alone. */
function syncSystemOptions(system, optionSobj, parentField, planField, planId) {
  if (!system || !system.Id) return;
  const existing = org.list(optionSobj, o => o[parentField] === system.Id);
  SYSTEM_OPTION_CATALOG.forEach(cat => {
    const qty = Number(system[cat.field]) || 0;
    const rec = existing.find(o => o.Option_Name__c === cat.name);
    if (qty > 0) {
      const patch = { Name: cat.name, Option_Name__c: cat.name, Qty__c: qty, Option_Group__c: cat.group, Optional__c: false, Pricing_Type__c: 'fixed', Unit_Price__c: 0, Line_Total__c: 0 };
      if (rec) org.update(optionSobj, rec.Id, patch);
      else org.create(optionSobj, { ...patch, [parentField]: system.Id, [planField]: planId });
    } else if (rec) {
      org.delete(optionSobj, rec.Id);
    }
  });
}

/* ----- roll-up recompute: stamp child + OFP totals client-side -----
   WOFP-2: parameterized by object family (fam). Defaults to the OFP family so every
   existing OFP call path (recalcBidOfp(ofpId)) is byte-identical. The WOFP editor
   passes the WorkOrder_Floor_Plan__c family so the same recompute stamps WO_FP_* rows. */
function recalcBidOfp(ofpId, fam) {
  fam = fam || (typeof bidFamilyFor === 'function' ? bidFamilyFor('Opportunity_Floor_Plan__c') : {
    planObj: 'Opportunity_Floor_Plan__c', systemObj: 'Opp_FP_System__c', systemOptionObj: 'Opp_FP_System_Option__c',
    projectOptionObj: 'Opp_FP_Project_Option__c', sysParent: 'Opportunity_Floor_Plan__c', sysOptParent: 'Opp_FP_System__c',
    sysOptPlan: 'Opportunity_Floor_Plan__c', ploParent: 'Opportunity_Floor_Plan__c',
  });
  const ofp = org.get(fam.planObj, ofpId);
  if (!ofp) return;
  const systems = org.list(fam.systemObj, s => s[fam.sysParent] === ofpId);
  let sysSub = 0;
  systems.forEach(s => {
    // Project the flat option fields into normalized system-option records on every
    // recompute/save (display projection; pricing stays on the flat fields — these
    // are $0 lines so the subtotal is unchanged).
    syncSystemOptions(s, fam.systemOptionObj, fam.sysOptParent, fam.sysOptPlan, ofpId);
    // T-retail: materialize each equipment slot's Sale Price = LIST (cost × equip markup)
    // when blank — so cloned-from-template plans, seed plans, and any recompute end up with
    // a populated Sale Price without clobbering a deliberate entry. WOLIs read these.
    if (typeof bidBackfillSalePrices === 'function') {
      const _sp = bidBackfillSalePrices(s);
      if (Object.keys(_sp).length) { org.update(fam.systemObj, s.Id, _sp); Object.assign(s, _sp); }
    }
    // T-retail: stamp the system-level Equipment_Sale_Price__c.
    //  • DUCTED  → the read-only rollup (Σ component sales) for the page-layout display;
    //    display-only, pricing always re-sums the components (bidSystemEquipLine).
    //  • DUCTLESS → this field IS the outdoor unit's editable honored sale; only DEFAULT it
    //    (outdoor list × markup) when blank — never clobber the estimator's entry.
    if (typeof bidEquipSellPerUnit === 'function') {
      const _isD = /Ductless/.test(s.Equipment_Type__c || '');
      if (_isD) {
        const _hasEq = (typeof bidHasEquipment === 'function') ? bidHasEquipment(s) : !!s.Equipment_Selection__c;
        const _spN = Number(s.Equipment_Sale_Price__c);
        // Blank OR cleared-to-0/negative → re-default to outdoor list × markup (never save blank).
        if (_hasEq && (s.Equipment_Sale_Price__c == null || s.Equipment_Sale_Price__c === '' || isNaN(_spN) || _spN <= 0)) {
          const _od = bidRound2(bidEquipCost(s) * (1 + (Number(s.Equip_Markup_Pct__c ?? 70) / 100)));
          org.update(fam.systemObj, s.Id, { Equipment_Sale_Price__c: _od }); s.Equipment_Sale_Price__c = _od;
        }
      } else {
        const _roll = bidEquipSellPerUnit(s);
        if (_roll != null && bidRound2(Number(s.Equipment_Sale_Price__c)) !== _roll) {
          org.update(fam.systemObj, s.Id, { Equipment_Sale_Price__c: _roll }); s.Equipment_Sale_Price__c = _roll;
        }
      }
    }
    const t = bidSystemTotal(s);
    if ((Number(s.Line_Total__c) || 0) !== t) org.update(fam.systemObj, s.Id, { Line_Total__c: t });
    sysSub += t;
    org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === s.Id).forEach(o => {
      const ot = bidOptionTotal(o);
      if ((Number(o.Line_Total__c) || 0) !== ot) org.update(fam.systemOptionObj, o.Id, { Line_Total__c: ot });
      if (!o.Optional__c) sysSub += ot;
    });
  });
  let projSub = 0;
  // B4 [T2-16]: a non-custom catalog option must carry the Product lookup of the
  // Product2 that generated it. Resolve the option's Item name -> its tagged Product2
  // (the same source bidSectionProducts renders the picker from), with a name-match
  // fallback. Custom/freehand lines stay product-less. Backfills any PLO created via
  // the options editor, a template seed, or a sibling clone — single point, runs on
  // every recompute/save, idempotent (skips lines that already carry a product).
  const _resolvePloProduct = (group, item) => {
    if (!item) return null;
    try {
      if (typeof bidSectionProducts === 'function' && group) {
        const hit = (bidSectionProducts(group) || []).find(r => r.item === item && r.productId);
        if (hit) return hit.productId;
      }
      const m = org.list('Product2', x => x.Name === item && x.NC_Bid_Section__c && x.IsActive !== false)[0];
      return m ? m.Id : null;
    } catch (_) { return null; }
  };
  org.list(fam.projectOptionObj, p => p[fam.ploParent] === ofpId).forEach(p => {
    const pt = bidOptionTotal(p);
    const patch = {};
    if ((Number(p.Line_Total__c) || 0) !== pt) patch.Line_Total__c = pt;
    if (!p.Product__c && !p.Is_Custom__c && p.Item__c) {
      const pid = _resolvePloProduct(p.Option_Group__c, p.Item__c);
      if (pid) patch.Product__c = pid;
    }
    if (Object.keys(patch).length) org.update(fam.projectOptionObj, p.Id, patch);
    projSub += pt;
  });
  const tripCharge = ofp.Trip_Charge__c != null ? (Number(ofp.Trip_Charge__c) || 0) : 170; // A2: OFP trip charge (null=unset=$170 default)
  const bidTotal = Math.round((sysSub + projSub + tripCharge) * 100) / 100;
  const patch = {
    System_Count__c: systems.length,
    Systems_Subtotal__c: Math.round(sysSub * 100) / 100,
    Equipment_Subtotal__c: Math.round(sysSub * 100) / 100,
    Project_Options_Subtotal__c: Math.round(projSub * 100) / 100,
    Bid_Total__c: bidTotal,
    Total_Per_Lot__c: bidTotal,
  };
  const changed = Object.keys(patch).some(k => (Number(ofp[k]) || 0) !== (Number(patch[k]) || 0));
  if (changed) org.update(fam.planObj, ofpId, patch);
}

/* ----- B3: on Save, copy every project-option line flagged Apply_To_All_Plans__c
   to all OTHER floor plans on the same opportunity (upsert by group+item; the
   copies are not themselves flagged). Returns the count of source lines applied. */
function bidApplyFlaggedOptionsToAllPlans(ofp) {
  if (!ofp || !ofp.Id || !ofp.Opportunity__c) return 0;
  const flagged = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofp.Id && p.Apply_To_All_Plans__c);
  if (!flagged.length) return 0;
  const siblings = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === ofp.Opportunity__c && o.Id !== ofp.Id);
  flagged.forEach(src => {
    siblings.forEach(sib => {
      const existing = (src.Item__c ? org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === sib.Id && p.Option_Group__c === src.Option_Group__c && p.Item__c === src.Item__c && !!p.Is_Custom__c === !!src.Is_Custom__c) : [])[0];
      const q = Number(src.Qty__c) || 0, u = Number(src.Unit_Price__c) || 0;
      const f = { Name: src.Name || src.Item__c || 'Custom line', Opportunity_Floor_Plan__c: sib.Id, Option_Group__c: src.Option_Group__c, Item__c: src.Item__c, Product__c: src.Product__c || null, Pricing_Type__c: src.Pricing_Type__c || 'fixed', Is_Custom__c: !!src.Is_Custom__c, Qty__c: q, Unit_Price__c: u, List_Price__c: Number(src.List_Price__c) || u, Line_Total__c: q * u, Add_As_Option__c: !!src.Add_As_Option__c, Apply_To_All_Plans__c: false };  // B4 [T2-16]: carry the catalog Product__c onto apply-to-all copies
      if (existing) org.update('Opp_FP_Project_Option__c', existing.Id, f); else org.create('Opp_FP_Project_Option__c', f);
    });
  });
  // Uncheck the source lines once applied — the flag is a one-shot batch action,
  // it should not stay checked after the apply completes.
  flagged.forEach(src => org.update('Opp_FP_Project_Option__c', src.Id, { Apply_To_All_Plans__c: false }));
  // T1-4: this mass edit modifies every sibling. Any sibling that is still a
  // PRISTINE account-template plan (derived from a Floor_Plan__c template AND its
  // Plan_Number still matches that template) would now trip the rename rule and
  // be unsaveable — so rename it by appending ".U" (marks a bulk update). Plans
  // that are already custom are left alone; a plan that becomes "X.U" no longer
  // matches its template, so a later mass edit won't append a second ".U".
  siblings.forEach(sib => {
    const tpl = sib.Floor_Plan__c ? (() => { try { return org.get('Floor_Plan__c', sib.Floor_Plan__c); } catch (_) { return null; } })() : null;
    if (!tpl) return;
    const pristine = String(sib.Plan_Number__c || '').trim().toLowerCase() === String(tpl.Plan_Number__c || '').trim().toLowerCase();
    if (pristine) org.update('Opportunity_Floor_Plan__c', sib.Id, { Plan_Number__c: (sib.Plan_Number__c || tpl.Plan_Number__c || 'PLAN') + '.U' });
  });
  siblings.forEach(sib => recalcBidOfp(sib.Id));
  return flagged.length;
}
if (typeof window !== 'undefined') { window.bidApplyFlaggedOptionsToAllPlans = bidApplyFlaggedOptionsToAllPlans; }

/* ----- field primitives ----- */
function BidLabel({ children }) {
  return <div style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.04em', textTransform: 'uppercase', marginBottom: 4 }}>{children}</div>;
}
// Labeled field wrapper used by the new-plan modal.
function BidField({ label, children, span }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, gridColumn: span ? '1/-1' : 'auto' }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.04em', textTransform: 'uppercase' }}>{label}</span>
      {children}
    </label>
  );
}
const bidInputStyle = { width: '100%', padding: '7px 9px', border: '1px solid #c9c7c5', borderRadius: 4, fontSize: 13, background: '#fff', boxSizing: 'border-box', fontFamily: 'inherit' };
/* Thin alias over the shared window.bidPicklistOptions (defined in
   bid-pricing.jsx). Load-order safe: if the hub hasn't evaluated yet,
   returns the curated fallback. */
function bidPick(sobj, field, fallback) {
  return (typeof window !== 'undefined' && window.bidPicklistOptions)
    ? window.bidPicklistOptions(sobj, field, fallback)
    : fallback;
}

function BidSelect({ value, onChange, options, disabled }) {
  return (
    <select value={value ?? ''} disabled={disabled} onChange={e => onChange(e.target.value)} style={{ ...bidInputStyle, opacity: disabled ? 0.6 : 1, appearance: 'auto' }}>
      {options.map(o => {
        const v = typeof o === 'string' ? o : o.value;
        const l = typeof o === 'string' ? o : o.label;
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}
function BidNum({ value, onChange, step, min }) {
  // Show a 0/blank value as an EMPTY cell (not "0") so clicking in starts empty
  // — avoids the "cursor lands left of the 0, user types into the tens place"
  // data-entry bug (Matt, Jun 2026). select-all on focus also lets editing a
  // non-zero value be replaced cleanly by the next keystroke.
  const display = (value === 0 || value == null || value === '') ? '' : value;
  return <input type="number" step={step || 1} min={min ?? 0} value={display}
    onFocus={e => { try { e.target.select(); } catch (_) {} }}
    onChange={e => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
    style={{ ...bidInputStyle, textAlign: 'right' }} />;
}
function BidText({ value, onChange, placeholder }) {
  return <input type="text" value={value ?? ''} placeholder={placeholder || ''} onChange={e => onChange(e.target.value)} style={bidInputStyle} />;
}

/* ----- AHRI certified-match card ----- */
function BidAhriMatch({ system, editable, onSet }) {
  // Editable (OFP bid): the estimator manually enters the AHRI certification for
  // THIS Opportunity Floor Plan system. Fields live on Opp_FP_System__c and are
  // not promoted to the Floor Plan template. "Look up on AHRI" opens the public
  // directory; no Copy-SKUs button (removed per Bobby).
  if (editable) {
    const fld = (label, key, num, w) => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, width: w }}>
        <span style={{ fontSize: 9, color: '#706e6b', fontWeight: 700, letterSpacing: .3 }}>{label}</span>
        <input type={num ? 'number' : 'text'} step={num ? 'any' : undefined}
          value={system[key] ?? ''}
          onChange={e => onSet && onSet({ [key]: num ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value })}
          style={{ ...bidInputStyle, width: '100%' }} />
      </div>
    );
    return (
      <div style={{ borderLeft: '3px solid #1b96ff', background: '#f3f9ff', borderRadius: '0 6px 6px 0', padding: '12px 16px', marginTop: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.04em' }}>AHRI MATCH</span>
          <a className="btn btn-sm" href="https://www.ahridirectory.org/" target="_blank" rel="noopener" style={{ marginLeft: 'auto' }}>Look up on AHRI ↗</a>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          {fld('AHRI Ref #', 'AHRI_Ref__c', false, 130)}
          {fld('SEER2', 'SEER2__c', true, 68)}
          {fld('EER2', 'EER2__c', true, 68)}
          {fld('HSPF2', 'HSPF2__c', true, 68)}
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#3e3e3c', cursor: 'pointer', paddingBottom: 6 }}>
            <input type="checkbox" checked={!!system.AHRI_Verified__c} onChange={e => onSet && onSet({ AHRI_Verified__c: e.target.checked })} /> Verified
          </label>
        </div>
        <div style={{ fontSize: 11, color: '#706e6b', marginTop: 8 }}>Entered per this Opportunity Floor Plan — not promoted to the template.</div>
      </div>
    );
  }
  const a = bidAhriLookup(system);
  if (!a) {
    return (
      <div style={{ borderLeft: '3px solid #c9c7c5', background: '#f7f9fb', borderRadius: '0 6px 6px 0', padding: '12px 16px', marginTop: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.04em' }}>AHRI MATCH</div>
        <div style={{ fontSize: 13, color: '#706e6b', marginTop: 4 }}>Pick equipment to see its AHRI match data.</div>
      </div>
    );
  }
  const chip = (k, v) => (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '4px 12px', background: '#fff', border: '1px solid #dddbda', borderRadius: 4, minWidth: 58 }}>
      <span style={{ fontSize: 9, color: '#706e6b', fontWeight: 700, letterSpacing: .3 }}>{k}</span>
      <span style={{ fontSize: 15, fontWeight: 700, color: '#032d60' }}>{v || '—'}</span>
    </div>
  );
  return (
    <div style={{ borderLeft: '3px solid #1b96ff', background: '#f3f9ff', borderRadius: '0 6px 6px 0', padding: '12px 16px', marginTop: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.04em' }}>AHRI MATCH</span>
        <span style={{ fontFamily: 'monospace', fontSize: 12, color: '#3e3e3c' }}>Ref# {a.ref}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 10, background: a.verified ? '#d3f2de' : '#fde8c4', color: a.verified ? '#025738' : '#7a4a00' }}>{a.verified ? '✓ Certified match' : '⚠ Unverified'}</span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {chip('SEER2', a.seer2)}
        {chip('EER2', a.eer2)}
        {chip('HSPF2', a.hspf2)}
        <a className="btn btn-sm" href="https://www.ahridirectory.org/" target="_blank" rel="noopener" style={{ marginLeft: 'auto' }}>Look up on AHRI ↗</a>
      </div>
      {a.models && a.models.length > 0 && <div style={{ fontFamily: 'monospace', fontSize: 11, color: '#3e3e3c', marginTop: 8 }}>{a.models.join('  +  ')}</div>}
    </div>
  );
}

/* ----- Supplies / Returns / Labor table (DM-1 zones + DM-3 multiplier) ----- */
function BidLaborTable({ system, onSet, sobj, onChanged }) {
  useOrg();
  const lines = bidLaborLines(system);
  const cell = { padding: '8px 10px', borderTop: '1px solid #ecebea', fontSize: 13, color: '#080707' };
  const zcell = { padding: '4px 10px', borderTop: '1px dashed #ecebea', fontSize: 12.5, background: '#f7fbff', color: '#080707' };
  // Family resolver: the SAME editor drives the OFP (Opp_FP_*) and WOFP (WO_FP_*) families.
  // Resolve the system-option / project-option objects + parent fields from the system's
  // `sobj` so zones and Total Hours work on BOTH. For the Opp family these resolve to the exact
  // same object names as before → OFP behavior is byte-identical. The Floor Plan template
  // (Floor_Plan_System__c) has no family here → zones stay off there (unchanged).
  const fam = (typeof window !== 'undefined' && window.BID_FAMILIES)
    ? Object.keys(window.BID_FAMILIES).map(k => window.BID_FAMILIES[k]).filter(f => f.systemObj === sobj)[0]
    : null;
  // DM-5: per-system Labor Hours = (Supply + Return) × Complexity Multiplier (the computed
  // labor line below). Total Install Hours is a PLAN-level rollup (Σ systems + venting), so it
  // no longer lives here — see bidPlanTotalInstallHours + the Live Bid Totals block.
  const setQty = (key, v) => {
    const map = { lineset: 'Lineset_Qty__c', misc: 'Misc_Qty__c', pvc: 'Furnace_PVC_Qty__c', gaspipe: 'Gas_Pipe_Qty__c', supply: 'Supply_Count__c', return: 'Return_Count__c', labor: 'Labor_Hours__c' };
    onSet({ [map[key]]: v });
  };
  // DM-1: zoned Supplies/Returns. A zone is a <fam.systemOptionObj> child of the system, tagged
  // Zone_Measure__c (Supply|Return), Option_Name__c = zone name, Qty__c = count. Supplies &
  // Returns are INDEPENDENT. Enabled on the bid (Opp) AND work-order (WO) families so a WOFP can
  // be re-zoned per lot; the Floor Plan template has no family → off. Per-zone counts aggregate
  // into Supply_Count__c / Return_Count__c; the main Qty is read-only when zoned.
  const zonesOn = !!fam && !!system.Id && typeof org !== 'undefined' && !!org.list;
  const zoneRows = (measure) => zonesOn
    ? org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === system.Id && o.Zone_Measure__c === measure)
        .slice().sort((a, b) => ((Number(a.Sort_Order__c) || 0) - (Number(b.Sort_Order__c) || 0)) || String(a.Id).localeCompare(String(b.Id)))
    : [];
  const aggregate = (measure) => {
    const total = org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === system.Id && o.Zone_Measure__c === measure)
      .reduce((s, r) => s + (Number(r.Qty__c) || 0), 0);
    onSet(measure === 'Supply' ? { Supply_Count__c: total } : { Return_Count__c: total });
    onChanged && onChanged();
  };
  const addZone = (measure) => {
    const n = org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === system.Id && o.Zone_Measure__c === measure).length;
    org.create(fam.systemOptionObj, { Name: measure + ' Zone ' + (n + 1), [fam.sysOptParent]: system.Id, [fam.sysOptPlan]: system[fam.sysParent] || null, Zone_Measure__c: measure, Option_Name__c: '', Qty__c: 0, Sort_Order__c: n + 1, Optional__c: false, Pricing_Type__c: 'fixed', Unit_Price__c: 0, Line_Total__c: 0 });
    aggregate(measure);
  };
  const setZone = (measure, id, patch) => { org.update(fam.systemOptionObj, id, patch); aggregate(measure); };
  const removeZone = (measure, id) => { org.delete(fam.systemOptionObj, id); aggregate(measure); };
  return (
    <table className="bm" style={{ marginTop: 6 }}>
      <thead><tr>
        <th>Line</th><th style={{ width: 90 }}>Type</th><th style={{ width: 110, textAlign: 'right' }}>Qty / Hrs</th>
        <th style={{ width: 110, textAlign: 'right' }}>Parts $</th><th style={{ width: 110, textAlign: 'right' }}>Labor $</th><th style={{ width: 110, textAlign: 'right' }}>Subtotal</th>
      </tr></thead>
      <tbody>
        {lines.map(l => {
          const measure = l.key === 'supply' ? 'Supply' : l.key === 'return' ? 'Return' : null;
          const zoneable = zonesOn && !!measure;
          const zrows = zoneable ? zoneRows(measure) : [];
          const zoned = zrows.length > 0;
          return (
            <React.Fragment key={l.key}>
              <tr>
                <td style={cell}>{l.label}{zoneable && (
                  <button type="button" onClick={() => addZone(measure)} title={'Add a ' + measure.toLowerCase() + ' zone'}
                    style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: '#0b5cab', background: '#fff', border: '1px solid #c9c7c5', borderRadius: 4, padding: '1px 8px', cursor: 'pointer' }}>+ Zones</button>)}</td>
                <td style={cell}><span style={{ fontSize: 10, fontWeight: 700, color: l.kind === 'labor' ? '#7a4a00' : '#0b5cab', background: l.kind === 'labor' ? '#fff1c2' : '#e8f1fb', border: '1px solid ' + (l.kind === 'labor' ? '#f0d98a' : '#b6d4f0'), borderRadius: 3, padding: '1px 6px' }}>{l.kind === 'labor' ? 'LABOR' : 'PARTS'}</span></td>
                <td style={{ ...cell, textAlign: 'right' }}>{l.fixed
                  ? <span style={{ display: 'inline-block', width: 64, color: '#706e6b' }}>{l.qty}</span>
                  : l.computed
                    ? <span style={{ display: 'inline-block', width: 64, color: '#706e6b', fontWeight: 600 }} title="Formula: (Supply + Return) × Complexity Multiplier">{l.qty}</span>
                    : zoned
                      ? <span style={{ display: 'inline-block', width: 64, color: '#706e6b', fontWeight: 600 }} title="Total of zones (read-only)">{l.qty}</span>
                      : <div style={{ width: 64, marginLeft: 'auto' }}><BidNum value={l.qty} step={l.key === 'labor' ? 0.5 : 1} onChange={v => setQty(l.key, v)} /></div>}</td>
                <td style={{ ...cell, textAlign: 'right' }}>{l.kind === 'parts' ? USD(l.parts) : '—'}</td>
                <td style={{ ...cell, textAlign: 'right' }}>{l.kind === 'labor' ? USD(l.labor) : '—'}</td>
                <td style={{ ...cell, textAlign: 'right', fontWeight: 600 }}>{USD(l.subtotal)}</td>
              </tr>
              {zrows.map(z => (
                <tr key={z.Id}>
                  <td style={{ ...zcell, paddingLeft: 26 }} colSpan={2}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ color: '#706e6b', fontSize: 11 }}>↳ zone</span>
                      <div style={{ flex: 1, maxWidth: 240 }}><BidText value={z.Option_Name__c || ''} placeholder="Zone name (e.g. Main Floor)" onChange={v => setZone(measure, z.Id, { Option_Name__c: v })} /></div>
                    </div>
                  </td>
                  <td style={{ ...zcell, textAlign: 'right' }}><div style={{ width: 64, marginLeft: 'auto' }}><BidNum value={Number(z.Qty__c) || 0} step={1} onChange={v => setZone(measure, z.Id, { Qty__c: v })} /></div></td>
                  <td style={zcell}></td>
                  <td style={zcell}></td>
                  <td style={{ ...zcell, textAlign: 'center' }}><button type="button" onClick={() => removeZone(measure, z.Id)} title="Remove zone" style={{ border: 'none', background: 'none', color: '#c23934', cursor: 'pointer', fontSize: 14 }}>×</button></td>
                </tr>
              ))}
            </React.Fragment>
          );
        })}
        {/* DM-3: per-system Complexity Multiplier — mutable manual number directly under
            Labor Hours. Feeds the (deferred) labor-hours formula (DM-5). Default 1. */}
        <tr>
          <td style={cell}>Complexity Multiplier</td>
          <td style={cell}><span style={{ fontSize: 10, fontWeight: 700, color: '#7a4a00', background: '#fff1c2', border: '1px solid #f0d98a', borderRadius: 3, padding: '1px 6px' }}>×MULT</span></td>
          <td style={{ ...cell, textAlign: 'right' }}><div style={{ width: 64, marginLeft: 'auto' }}><BidNum value={Number(system.Complexity_Multiplier__c) || 1} step={0.5} onChange={v => onSet({ Complexity_Multiplier__c: v })} /></div></td>
          <td style={{ ...cell, textAlign: 'right', color: '#a8a8a8' }}>—</td>
          <td style={{ ...cell, textAlign: 'right', color: '#a8a8a8' }}>—</td>
          <td style={{ ...cell, textAlign: 'right', color: '#a8a8a8' }}>—</td>
        </tr>
      </tbody>
    </table>
  );
}

/* ----- Build C-4: Ductless head builder (outdoor + N indoor heads).
   Matches Adam's /bid ductless flow: pick an outdoor unit (the Selected Equipment
   dropdown), then "+ Add Head" to add indoor heads via Product2 LOOKUPS
   (Is_Ductless_Head__c). Single Head Ductless = same builder capped at 1; Multi
   capped at 5 numbered head fields (Head_1..5_Product__c, no child object — Bobby).
   Heads are asset-worthy and flow to WOLIs like other components. ----- */
function BidDuctlessHeads({ system, onPatch, showSalePrice = false }) {
  useOrg();
  const isSingle = (system.Equipment_Type__c || '') === 'Single Head Ductless';
  const brand = system.Equipment_Brand__c || '';
  const prod = (id) => { if (!id) return null; try { return org.get('Product2', id); } catch (_) { return null; } };
  const _mu = 1 + (Number(system.Equip_Markup_Pct__c ?? 70) / 100);
  const _headCost = (id) => { const p = prod(id); return Number(p && p.Unit_Price__c) || 0; };
  const outdoor = system.Equipment_Selection__c ? prod(system.Equipment_Selection__c) : null;
  // Cap = the selected outdoor unit's Max_Heads__c (single-zone units = 1, multi
  // condensers carry 2–5). Falls back to 1 (single) / 5 (multi) before an outdoor
  // is picked. Keeps single-head and multi-head outdoor lists correctly capped.
  const outdoorMax = Number((outdoor || {}).Max_Heads__c) || 0;
  const cap = isSingle ? 1 : (outdoorMax > 0 ? outdoorMax : 5);
  const slotIds = [1, 2, 3, 4, 5].map(i => system['Head_' + i + '_Product__c'] || null);
  const filled = slotIds.filter(Boolean).length;
  const [shown, setShown] = React.useState(Math.max(filled, isSingle ? 1 : 0));
  const visible = Math.min(cap, Math.max(shown, filled, isSingle ? 1 : 0));
  const setHead = (i, id) => {
    const cnt = [1, 2, 3, 4, 5].map(n => (n === i ? id : system['Head_' + n + '_Product__c'])).filter(Boolean).length;
    const patch = { ['Head_' + i + '_Product__c']: id, Ductless_Head_Count__c: cnt };
    // T-retail: setting a head defaults its Sale = List × equip markup; clearing nulls it.
    if (showSalePrice) patch['Head_' + i + '_Sale_Price__c'] = id ? bidRound2(_headCost(id) * _mu) : null;
    onPatch && onPatch(patch);
  };
  const setHeadSale = (i, v) => onPatch && onPatch({ ['Head_' + i + '_Sale_Price__c']: v });
  const setLoc = (i, v) => onPatch && onPatch({ ['Head_' + i + '_Location__c']: v });
  const removeHead = (i) => { setHead(i, null); setShown(s => Math.max(isSingle ? 1 : 0, s - 1)); };
  const totalBtu = slotIds.reduce((a, id) => a + (id ? (Number((prod(id) || {}).BTU__c) || 0) : 0), 0);
  const outBtu = Number((outdoor || {}).BTU__c) || 0;
  const btuOver = outBtu > 0 && totalBtu > outBtu;
  // T1-1: when the head cap shrinks below the heads already built (e.g. the outdoor
  // unit is changed to a smaller condenser, or multi→single), drop the now-extra
  // heads. Runs after commit (effect), so it's Rules-of-Hooks / flushSync safe.
  React.useEffect(() => {
    const overflow = {};
    for (let n = cap + 1; n <= 5; n++) {
      if (system['Head_' + n + '_Product__c']) { overflow['Head_' + n + '_Product__c'] = null; overflow['Head_' + n + '_Location__c'] = ''; }
    }
    if (Object.keys(overflow).length) {
      overflow.Ductless_Head_Count__c = [1, 2, 3, 4, 5].slice(0, cap).filter(n => system['Head_' + n + '_Product__c']).length;
      onPatch && onPatch(overflow);
      setShown(s => Math.min(s, cap));
    }
  }, [cap]); // eslint-disable-line react-hooks/exhaustive-deps
  // Brand lock (per Dmitry): on a ductless system the indoor heads must match the system's
  // (outdoor unit's) brand. The head picker above is filtered to that brand; this effect drops
  // any already-selected head whose brand no longer matches when the system brand changes.
  // Heads with no Manufacturer__c (legacy/unbranded) are left alone, matching the primary
  // equipment brand filter. The Air Handler slot is intentionally NOT brand-locked.
  React.useEffect(() => {
    if (!brand) return;
    const patch = {};
    [1, 2, 3, 4, 5].forEach(n => {
      const hid = system['Head_' + n + '_Product__c'];
      const hp = hid ? prod(hid) : null;
      if (hp && hp.Manufacturer__c && hp.Manufacturer__c !== brand) { patch['Head_' + n + '_Product__c'] = null; patch['Head_' + n + '_Location__c'] = ''; }
    });
    if (Object.keys(patch).length) {
      patch.Ductless_Head_Count__c = [1, 2, 3, 4, 5].filter(n => {
        if (patch['Head_' + n + '_Product__c'] === null) return false;
        return !!system['Head_' + n + '_Product__c'];
      }).length;
      onPatch && onPatch(patch);
    }
  }, [brand]); // eslint-disable-line react-hooks/exhaustive-deps
  const td = { padding: '6px 8px', borderTop: '1px solid #ecebea', fontSize: 12.5 };
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.04em', textTransform: 'uppercase' }}>Indoor Heads</div>
        <span style={{ fontSize: 11, fontWeight: 700, color: '#0b6e4f', background: '#d3f2de', borderRadius: 10, padding: '1px 9px' }}>{filled} ADDED{cap > 1 ? ' / MAX ' + cap : ''}</span>
        {totalBtu > 0 && <span style={{ fontSize: 11, fontWeight: btuOver ? 700 : 400, color: btuOver ? '#c23934' : '#706e6b' }}>BTU Load: {totalBtu.toLocaleString()}{outBtu ? ' / ' + outBtu.toLocaleString() : ''}{btuOver ? ' ⚠' : ''}</span>}
        <button type="button" disabled={visible >= cap}
          onClick={() => setShown(s => Math.min(cap, Math.max(s, filled) + 1))}
          style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 600, color: visible >= cap ? '#a8a8a8' : '#0b5cab', background: '#fff', border: '1px solid #c9c7c5', borderRadius: 4, padding: '4px 10px', cursor: visible >= cap ? 'default' : 'pointer' }}>+ Add Head</button>
      </div>
      {btuOver && (
        <div style={{ background: '#fef1f0', border: '1px solid #ea9b94', borderRadius: 6, padding: '6px 10px', marginBottom: 6, fontSize: 11.5, color: '#9a2b22' }}>
          ⚠ Indoor head BTU load ({totalBtu.toLocaleString()}) exceeds the outdoor unit's rated capacity ({outBtu.toLocaleString()}). Choose a larger condenser or remove a head.
        </div>
      )}
      <table className="bm" style={{ width: '100%' }}>
        <thead><tr>
          <th style={{ textAlign: 'left' }}>Indoor Head</th><th style={{ textAlign: 'left' }}>Location</th>
          <th style={{ width: 70, textAlign: 'right' }}>BTU</th><th style={{ width: 90, textAlign: 'right' }}>List $</th>
          {showSalePrice && <th style={{ width: 100, textAlign: 'right' }}>Sale $</th>}<th style={{ width: 30 }}></th>
        </tr></thead>
        <tbody>
          {visible === 0 && <tr><td colSpan={showSalePrice ? 6 : 5} style={{ ...td, textAlign: 'center', color: '#706e6b', fontStyle: 'italic' }}>No heads added yet — click "+ Add Head" above.</td></tr>}
          {Array.from({ length: visible }, (_, k) => k + 1).map(i => {
            const hp = prod(system['Head_' + i + '_Product__c']);
            return (
              <tr key={i}>
                <td style={td}><LookupCombobox value={system['Head_' + i + '_Product__c'] || null} onChange={id => setHead(i, id)} targetObj="Product2"
                  filter={p => p.Is_Ductless_Head__c === true && p.IsActive !== false && !(brand && p.Manufacturer__c && p.Manufacturer__c !== brand)}
                  placeholder="Search indoor head…" allowCreate={false} /></td>
                <td style={td}><BidText value={system['Head_' + i + '_Location__c'] || ''} placeholder="Room / zone" onChange={v => setLoc(i, v)} /></td>
                <td style={{ ...td, textAlign: 'right' }}>{hp && hp.BTU__c ? Number(hp.BTU__c).toLocaleString() : '—'}</td>
                <td style={{ ...td, textAlign: 'right' }} title="List price (head list) — markup applies to Sale only">{hp ? USD(Number(hp.Unit_Price__c) || 0) : '—'}</td>
                {showSalePrice && <td style={{ ...td, textAlign: 'right' }}>{hp ? (<div style={{ width: 84, marginLeft: 'auto' }}><BidNum value={system['Head_' + i + '_Sale_Price__c']} min={0} step={25} onChange={v => setHeadSale(i, v)} /></div>) : '—'}</td>}
                <td style={{ ...td, textAlign: 'center' }}><button type="button" onClick={() => removeHead(i)} title="Remove head" style={{ border: 'none', background: 'none', color: '#c23934', cursor: 'pointer', fontSize: 14 }}>×</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {isSingle && <div style={{ marginTop: 4, fontSize: 11, color: '#706e6b' }}>Single-head system — capped at 1 indoor head.</div>}
    </div>
  );
}

/* ----- C3/SQ-5: Bundle component slots — read-only display driven by the selected bundle.
   Slots derive from: (a) Product2 children via Parent_Product__c, or
   (b) the snapshot model-number fields on the system (compound bundles).
   Read-only per SQ-5 answer — estimators swap the whole bundle, not individual components.
   ============================================================ */
function BidBundleSlots({ system, editable = false, onPatch, showSalePrice = false }) {
  useOrg();
  const _isDuctlessType = /Ductless/.test(system.Equipment_Type__c || '');
  const bundleId = system.Equipment_Selection__c;
  const bundle   = bundleId ? org.get('Product2', bundleId) : null;
  // Children via C1 Parent_Product__c
  const children = bundleId
    ? org.list('Product2', p => p.Parent_Product__c === bundleId && p.IsActive !== false)
    : [];
  const childByFamily = (families) =>
    children.find(c => families.includes(c.Family)) || null;
  // Option B — Bundle_Component__c junction rows for this bundle.
  const bundleComps = bundleId
    ? org.list('Bundle_Component__c', b => b.Bundle_Product__c === bundleId)
    : [];
  // Resolve a component's display name: prefer the system's component-product
  // lookup, then the bundle junction, then a legacy Parent_Product__c child.
  const lookupName = (id) => { if(!id) return null; try { return org.get('Product2', id)?.Name || null; } catch(_){ return null; } };
  const roleName = (role, lookupField, families) =>
    lookupName(system[lookupField])
    || lookupName((bundleComps.find(b => b.Component_Role__c === role) || {}).Component_Product__c)
    || (childByFamily(families)?.Name || null);

  // Editable component slots (FP mode) — LookupCombobox filtered by Family + brand
  if (editable) {
    // Build C-4: ductless types use the head builder (outdoor dropdown handled by
    // the Selected Equipment card above), NOT the standard component slots.
    if (_isDuctlessType) {
      return (
        <div style={{ marginTop: 10, padding: '10px 12px', background: '#f9f9f9', borderRadius: 4, border: '1px solid #ecebea' }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 4 }}>
            Indoor Heads
            <span style={{ fontWeight: 400, color: '#706e6b', marginLeft: 6 }}>Lookup → Product2 (ductless heads)</span>
          </div>
          <BidDuctlessHeads system={system} onPatch={onPatch} showSalePrice={showSalePrice} />
          {/* R2-02: optional Air Handler slot for ductless systems (Dmitry — a ducted
              mini-split / air handler alongside the heads). Optional and NOT auto-selected
              by the bundle; leave blank if unused. */}
          <div style={{ marginTop: 10, borderTop: '1px solid #ecebea', paddingTop: 8 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 6 }}>
              Air Handler <span style={{ fontWeight: 400, color: '#706e6b', marginLeft: 6 }}>Optional — leave blank if not used</span>
            </div>
            {(() => {
              const _muAh = 1 + (Number(system.Equip_Markup_Pct__c ?? 70) / 100);
              const _ahCost = (() => { const id = system.Air_Handler_Product__c; if (!id) return 0; try { return Number(org.get('Product2', id) && org.get('Product2', id).Unit_Price__c) || 0; } catch (_) { return 0; } })();
              return (
                <div style={{ display: 'grid', gridTemplateColumns: showSalePrice ? '130px 1fr 96px 108px' : '130px 1fr', gap: '8px 10px', alignItems: 'center' }}>
                  {showSalePrice && (
                    <React.Fragment>
                      <span></span><span></span>
                      <span style={{ fontSize: 9, fontWeight: 700, color: '#706e6b', letterSpacing: '.04em', textAlign: 'right' }}>LIST $</span>
                      <span style={{ fontSize: 9, fontWeight: 700, color: '#706e6b', letterSpacing: '.04em', textAlign: 'right' }}>SALE $</span>
                    </React.Fragment>
                  )}
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a' }}>Air Handler</span>
                  <LookupCombobox
                    value={system.Air_Handler_Product__c || null}
                    onChange={id => { if (!onPatch) return; const patch = { Air_Handler_Product__c: id }; if (showSalePrice) patch.Air_Handler_Sale_Price__c = id ? bidRound2(((() => { try { return Number(org.get('Product2', id) && org.get('Product2', id).Unit_Price__c) || 0; } catch (_) { return 0; } })()) * _muAh) : null; onPatch(patch); }}
                    targetObj="Product2"
                    filter={p => p.Family === 'Air Handler' && p.IsActive !== false && !p.Is_Bid_Equipment__c}
                    placeholder="Search Air Handler…"
                    allowCreate={false}
                  />
                  {showSalePrice && (
                    <div title="List price (product list) — markup applies to Sale only" style={{ ...bidInputStyle, textAlign: 'right', background: '#f7f9fb', color: '#3e3e3c', cursor: 'default', padding: '5px 7px' }}>{system.Air_Handler_Product__c ? USD(bidRound2(_ahCost)) : '—'}</div>
                  )}
                  {showSalePrice && (
                    <BidNum value={system.Air_Handler_Sale_Price__c} min={0} step={25} onChange={v => onPatch && onPatch({ Air_Handler_Sale_Price__c: v })} />
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      );
    }
    const _brand = system.Equipment_Brand__c || '';
    const _t = system.Equipment_Type__c || '';
    const _isHPAH = _t === 'Heat Pump/Air Handler/Strip Heat';
    const _isHPCoil = _t === 'Heat Pump/Coil/Furnace';
    const _isACCoil = _t === 'Air Conditioner/Coil/Furnace';
    const _isFurnaceOnly = _t === 'Furnace Only';
    const _isVRF = _t === 'VRF/VRV';
    // "Custom" equipment type exposes ALL component dropdowns so the estimator
    // can hand-build a system (custom homes / morning-of-rough-in substitutions).
    const _isCustom = _t === 'Custom';
    // Component slots are TYPE-SPECIFIC (match Adam's /bid). Filter & Thermostat
    // are not equipment specifics (Bobby). Furnace Only → only the Gas Furnace;
    // HP/AH/Strip → Outdoor + Air Handler + Strip Heat; Coil/Furnace types →
    // Outdoor + Coil + Furnace; VRF → Outdoor condenser. Ductless handled above.
    const _componentSlots = [
      { label: 'Outdoor Unit',    field: 'Outdoor_Unit_Product__c', families: ['Heat Pump','Air Conditioner','Mini-Split'], show: _isHPAH || _isHPCoil || _isACCoil || _isVRF || _isCustom },
      { label: 'Air Handler',     field: 'Air_Handler_Product__c',  families: ['Air Handler'],  show: _isHPAH || _isCustom },
      { label: 'Evaporator Coil', field: 'Coil_Product__c',         families: ['Coil'],         show: _isHPCoil || _isACCoil || _isCustom },
      { label: 'Gas Furnace',     field: 'Furnace_Product__c',      families: ['Furnace'],      show: _isHPCoil || _isACCoil || _isFurnaceOnly || _isCustom },
      { label: 'Strip Heat',      field: 'Strip_Heat_Product__c',   families: ['Strip Heat'],   show: _isHPAH || _isCustom },
    ].filter(s => s.show);
    // T-retail Item 1 — per-component List/Sale columns (opportunity-level only).
    // List = product cost × (1 + equip markup); Sale = honored component price.
    // Swapping a component clears its OWN sale price (a new part is a fresh
    // pricing decision). Component sale field = product field with _Product__c
    // → _Sale_Price__c (Thermostat/Filter have none and never appear here).
    const _mu = 1 + (Number(system.Equip_Markup_Pct__c ?? 70) / 100);
    const _prodCost = (id) => { if (!id) return 0; try { const p = org.get('Product2', id); return Number(p && p.Unit_Price__c) || 0; } catch (_) { return 0; } };
    const _gridCols = showSalePrice ? '130px 1fr 96px 108px' : '130px 1fr';
    return (
      <div style={{ marginTop: 10, padding: '10px 12px', background: '#f9f9f9', borderRadius: 4, border: '1px solid #ecebea' }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 10 }}>
          Component Slots
          <span style={{ fontWeight: 400, color: '#706e6b', marginLeft: 6 }}>Lookup → Product2 · filtered by type — brands can be mixed (R2-03)</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: _gridCols, gap: '8px 10px', alignItems: 'center' }}>
          {showSalePrice && _componentSlots.length > 0 && (
            <React.Fragment>
              <span></span><span></span>
              <span style={{ fontSize: 9, fontWeight: 700, color: '#706e6b', letterSpacing: '.04em', textAlign: 'right' }}>LIST $</span>
              <span style={{ fontSize: 9, fontWeight: 700, color: '#706e6b', letterSpacing: '.04em', textAlign: 'right' }}>SALE $</span>
            </React.Fragment>
          )}
          {_componentSlots.map(s => {
            const _saleField = s.field.replace('_Product__c', '_Sale_Price__c');
            const _listPrice = bidRound2(_prodCost(system[s.field]));   // List = raw list price (no markup)
            return (
              <React.Fragment key={s.field}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a' }}>{s.label}</span>
                <LookupCombobox
                  value={system[s.field] || null}
                  onChange={id => { if (!onPatch) return; const patch = { [s.field]: id }; if (showSalePrice) patch[_saleField] = id ? bidRound2(_prodCost(id) * _mu) : null; onPatch(patch); }}
                  targetObj="Product2"
                  filter={p => s.families.includes(p.Family) && p.IsActive !== false && !p.Is_Bid_Equipment__c}
                  placeholder={'Search ' + s.label + '…'}
                  allowCreate={false}
                />
                {showSalePrice && (
                  <div title="List price (product list) — markup is applied to Sale only" style={{ ...bidInputStyle, textAlign: 'right', background: '#f7f9fb', color: '#3e3e3c', cursor: 'default', padding: '5px 7px' }}>{system[s.field] ? USD(_listPrice) : '—'}</div>
                )}
                {showSalePrice && (
                  <BidNum value={system[_saleField]} min={0} step={25} onChange={v => onPatch && onPatch({ [_saleField]: v })} />
                )}
              </React.Fragment>
            );
          })}
          {_componentSlots.length === 0 && (
            <span style={{ gridColumn: '1/-1', fontSize: 12, color: '#706e6b', fontStyle: 'italic' }}>
              No applicable component slots for the current equipment type.
            </span>
          )}
        </div>
        {showSalePrice && _componentSlots.length > 0 && (
          <div style={{ fontSize: 10.5, color: '#706e6b', marginTop: 8, fontStyle: 'italic' }}>
            Set a component Sale $ to honor a per-component price. Any component sale price active makes the component sum the equipment line (unless a system-level Sale Price is set, which wins). Swapping a component clears its sale price.
          </div>
        )}
      </div>
    );
  }

  // Build C-4: ductless read-only — show the indoor heads list (not bundle components).
  if (_isDuctlessType) {
    const headRows = [1, 2, 3, 4, 5].map(i => system['Head_' + i + '_Product__c']).filter(Boolean)
      .map(id => { try { return org.get('Product2', id); } catch (_) { return null; } }).filter(Boolean);
    return (
      <div style={{ marginTop: 10, padding: '10px 12px', background: '#f9f9f9', borderRadius: 4, border: '1px solid #ecebea' }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 7 }}>
          Indoor Heads <span style={{ fontWeight: 400, color: '#a8a8a8', marginLeft: 6 }}>(read-only)</span>
        </div>
        {headRows.length === 0
          ? <span style={{ fontSize: 12, color: '#706e6b', fontStyle: 'italic' }}>No indoor heads selected.</span>
          : <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 4 }}>
              {headRows.map((h, k) => (
                <span key={k} style={{ fontSize: 12, fontFamily: 'monospace', color: '#080707', background: '#fff', border: '1px solid #ecebea', borderRadius: 3, padding: '2px 7px' }}>{h.Name}{h.BTU__c ? ' · ' + Number(h.BTU__c).toLocaleString() + ' BTU' : ''}</span>
              ))}
            </div>}
      </div>
    );
  }

  if (!bundleId || !bundle) {
    return (
      <div style={{ marginTop: 8, padding: '8px 12px', background: '#f3f2f2', borderRadius: 4, fontSize: 12, color: '#706e6b', fontStyle: 'italic' }}>
        Select equipment above to see component slots.
      </div>
    );
  }

  // Slot values: prefer the system's component-product lookup, then the
  // Bundle_Component__c junction, then a legacy Parent_Product__c child, then
  // the compound model-number / snapshot fields.
  const slots = [
    { label: 'Outdoor Unit',    val: (roleName('Outdoor Unit', 'Outdoor_Unit_Product__c', ['Heat Pump','Air Conditioner','Mini-Split']) || bundle.Outdoor_Unit_Model__c || bundle.ProductCode || bundle.Name) },
    { label: 'Air Handler',     val: (roleName('Air Handler', 'Air_Handler_Product__c', ['Air Handler']) || system.Air_Handler__c || bundle.Air_Handler_Model__c || null) },
    { label: 'Evaporator Coil', val: (roleName('Coil', 'Coil_Product__c', ['Coil']) || system.Coil__c || bundle.Coil_Model__c || null) },
    { label: 'Gas Furnace',     val: (roleName('Furnace', 'Furnace_Product__c', ['Furnace']) || system.Furnace__c || bundle.Furnace_Model__c || null) },
    { label: 'Strip Heat',      val: (roleName('Strip Heat', 'Strip_Heat_Product__c', ['Strip Heat']) || system.Strip_Heat__c || null) },
    // Thermostat & Filter removed from equipment specifics (Jun 2026, Bobby) — see editable slots note.
  ].filter(s => s.val);

  return (
    <div style={{ marginTop: 10, padding: '10px 12px', background: '#f9f9f9', borderRadius: 4, border: '1px solid #ecebea' }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.05em', textTransform: 'uppercase', marginBottom: 7 }}>
        Bundle Components
        <span style={{ fontWeight: 400, color: '#a8a8a8', marginLeft: 6 }}>(read-only)</span>
        {bundleComps.length > 0
          ? <span style={{ marginLeft: 6, color: '#04844b' }}>✓ {bundleComps.length} component{bundleComps.length > 1 ? 's' : ''} via Bundle_Component__c</span>
          : children.length > 0 && <span style={{ marginLeft: 6, color: '#04844b' }}>✓ {children.length} child product{children.length > 1 ? 's' : ''} via Parent_Product__c</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: '4px 10px', alignItems: 'center' }}>
        {slots.map(s => (
          <React.Fragment key={s.label}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a' }}>{s.label}</span>
            <span style={{ fontSize: 12, fontFamily: 'monospace', color: '#080707', background: '#fff', border: '1px solid #ecebea', borderRadius: 3, padding: '2px 7px' }}>{s.val}</span>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

/* ----- one HVAC System card (Adam's /bid layout) ----- */
function BidSystemCard({ system, buildingType, onChanged, sobj = 'Opp_FP_System__c', onPatch, editableSlots = false }) {
  const ifttt = bidApplyIftt(system, buildingType);
  // persist a patch, apply IFTTT side-effects, clear stale equipment selection, recompute
  const set = (patch) => {
    const merged = { ...system, ...patch };
    const r = bidApplyIftt(merged, buildingType);
    const finalPatch = { ...patch };
    if (r.fuel !== merged.Fuel_Source__c) finalPatch.Fuel_Source__c = r.fuel;
    if (r.type !== merged.Equipment_Type__c) finalPatch.Equipment_Type__c = r.type;
    if ('Equipment_Brand__c' in patch || 'Fuel_Source__c' in patch || 'Equipment_Type__c' in patch) {
      // clear selection if it no longer matches the new filter
      const probe = { ...merged, ...finalPatch };
      const stillOk = probe.Equipment_Selection__c && bidEligibleEquipment(probe).some(p => p.Id === probe.Equipment_Selection__c);
      // Jun 2026: clear-on-change — when Brand/Fuel/Type change makes the current
      // selection ineligible, clear BOTH the snapshot text slots AND the
      // component-product lookups so stale components don't linger (the
      // hidden-slot-retains-value bug). Thermostat/Filter lookups cleared too
      // since those slots are gone.
      if (!stillOk) Object.assign(finalPatch, {
        Equipment_Selection__c: null, Equip_Cost__c: 0,
        Outdoor_Unit__c: '', Air_Handler__c: '', Coil__c: '', Furnace__c: '', Strip_Heat__c: '',
        Outdoor_Unit_Product__c: null, Air_Handler_Product__c: null, Coil_Product__c: null,
        Furnace_Product__c: null, Strip_Heat_Product__c: null, Thermostat_Product__c: null, Filter_Product__c: null,
        // T-retail Item 1: component sale prices reference now-cleared components — drop them too.
        Outdoor_Unit_Sale_Price__c: null, Air_Handler_Sale_Price__c: null, Coil_Sale_Price__c: null,
        Furnace_Sale_Price__c: null, Strip_Heat_Sale_Price__c: null,
        AHRI_Ref__c: '', SEER2__c: 0, EER2__c: 0, HSPF2__c: 0, AHRI_Verified__c: false,
      });
    }
    // Clear ductless indoor heads when the equipment type changes — a prior
    // multi-head build must not persist into a single-head (or non-ductless)
    // system (the "heads linger in the background" bug).
    if ('Equipment_Type__c' in patch && patch.Equipment_Type__c !== system.Equipment_Type__c) {
      for (let n = 1; n <= 5; n++) { finalPatch['Head_' + n + '_Product__c'] = null; finalPatch['Head_' + n + '_Location__c'] = ''; finalPatch['Head_' + n + '_Sale_Price__c'] = null; }
      finalPatch.Ductless_Head_Count__c = 0;
    }
    // T-retail: Sale reacts to the Equip Markup % in real time. When the markup changes,
    // recompute every auto-tracking component + head sale (= List × new markup); manual
    // overrides are preserved. Opportunity-level only (the sale fields live there).
    if (sobj === 'Opp_FP_System__c' && 'Equip_Markup_Pct__c' in finalPatch
        && finalPatch.Equip_Markup_Pct__c !== system.Equip_Markup_Pct__c) {
      if (typeof bidReactSalesToMarkup === 'function') {
        Object.assign(finalPatch, bidReactSalesToMarkup(system, system.Equip_Markup_Pct__c, finalPatch.Equip_Markup_Pct__c));
      }
      // Ductless outdoor sale (Equipment_Sale_Price) tracks the markup too, unless the
      // estimator manually overrode it (i.e. it's still at the old list × markup default).
      if (/Ductless/.test((finalPatch.Equipment_Type__c || system.Equipment_Type__c) || '')) {
        const oldDef = bidRound2(bidEquipCost(system) * (1 + (Number(system.Equip_Markup_Pct__c ?? 70) / 100)));
        const cur = system.Equipment_Sale_Price__c;
        const nCur = Number(cur);
        // Blank, cleared-to-0 (BidNum empties to 0), or still at the old auto default → re-follow markup.
        if (cur == null || cur === '' || isNaN(nCur) || nCur <= 0 || bidRound2(nCur) === oldDef) {
          finalPatch.Equipment_Sale_Price__c = bidRound2(bidEquipCost(system) * (1 + (Number(finalPatch.Equip_Markup_Pct__c ?? 70) / 100)));
        }
      }
    }
    // recalcBidOfp removed — Bid Matrix only updates on explicit Save (Add to Bid Matrix button)
    if (onPatch) { onPatch(finalPatch); } else { org.update(sobj, system.Id, finalPatch); }
    onChanged && onChanged();
  };
  // Maps a Bundle_Component__c role to the system's component-product lookup.
  const ROLE_TO_LOOKUP = {
    'Outdoor Unit': 'Outdoor_Unit_Product__c',
    'Air Handler':  'Air_Handler_Product__c',
    'Coil':         'Coil_Product__c',
    'Furnace':      'Furnace_Product__c',
    'Strip Heat':   'Strip_Heat_Product__c',
    'Thermostat':   'Thermostat_Product__c',
    'Filter':       'Filter_Product__c',
  };
  const FAMILY_TO_LOOKUP = {
    'Heat Pump':       'Outdoor_Unit_Product__c',
    'Air Conditioner': 'Outdoor_Unit_Product__c',
    'Air Handler':     'Air_Handler_Product__c',
    'Coil':            'Coil_Product__c',
    'Furnace':         'Furnace_Product__c',
    'Strip Heat':      'Strip_Heat_Product__c',
    'Thermostat':      'Thermostat_Product__c',
    'Filter':          'Filter_Product__c',
  };
  const ALL_COMPONENT_LOOKUPS = ['Outdoor_Unit_Product__c','Air_Handler_Product__c','Coil_Product__c','Furnace_Product__c','Strip_Heat_Product__c','Thermostat_Product__c','Filter_Product__c'];
  // T-retail Item 1 — component-level honored sale-price fields. Swapping the whole
  // bundle clears every COMPONENT sale price (each new part is a fresh pricing
  // decision); the system-level Equipment_Sale_Price__c is intentionally NOT cleared
  // here — a honored system price is meant to survive model swaps.
  const ALL_COMPONENT_SALE_FIELDS = ['Outdoor_Unit_Sale_Price__c','Air_Handler_Sale_Price__c','Coil_Sale_Price__c','Furnace_Sale_Price__c','Strip_Heat_Sale_Price__c'];
  // Snapshot TEXT slots the Bid Matrix / cover sheet read (filled with SKUs).
  const ROLE_TO_TEXT = {
    'Outdoor Unit': 'Outdoor_Unit__c', 'Air Handler': 'Air_Handler__c', 'Coil': 'Coil__c',
    'Furnace': 'Furnace__c', 'Strip Heat': 'Strip_Heat__c', 'Thermostat': 'Thermostat__c',
  };
  const FAMILY_TO_TEXT = {
    'Heat Pump': 'Outdoor_Unit__c', 'Air Conditioner': 'Outdoor_Unit__c', 'Air Handler': 'Air_Handler__c',
    'Coil': 'Coil__c', 'Furnace': 'Furnace__c', 'Strip Heat': 'Strip_Heat__c', 'Thermostat': 'Thermostat__c',
  };

  const pickEquipment = (bundleId) => {
    if (!bundleId) {
      // clear the selection AND every component-product lookup (+ component sale prices)
      const cleared = { Equipment_Selection__c: null, Equip_Cost__c: 0, Equipment_Sale_Price__c: null };
      ALL_COMPONENT_LOOKUPS.forEach(f => { cleared[f] = null; });
      ALL_COMPONENT_SALE_FIELDS.forEach(f => { cleared[f] = null; });
      set(cleared);
      return;
    }
    const snap = bidSnapshotBundle(system, bundleId);
    // C3/SQ-5: hydrate text slots from Product2 children (legacy Parent_Product__c bundles)
    const children = org.list ? org.list('Product2', p => p.Parent_Product__c === bundleId && p.IsActive !== false) : [];
    // Snapshot TEXT slots (Outdoor_Unit__c, Strip_Heat__c, …) drive the Bid Matrix
    // + cover sheet. Fill any gaps from legacy children using the SKU (ProductCode),
    // not the product name — SKUs are the correct display.
    children.forEach(c => {
      const tf = FAMILY_TO_TEXT[c.Family];
      if (tf && !snap[tf]) snap[tf] = c.ProductCode || c.Name;
    });
    // Option B: populate the component-product LOOKUPS from the Bundle_Component__c
    // junction (poor-man's product bundle). These lookups are what the
    // Create-Work-Orders flow expands into asset-worthy WOLIs, so a bundle
    // selection here drives the downstream Work Order Line Items. We ALSO stamp
    // the matching snapshot text slot with the component's SKU, so every component
    // (incl. Strip Heat, previously blank) shows on the matrix / cover sheet.
    ALL_COMPONENT_LOOKUPS.forEach(f => { snap[f] = null; });
    // T-retail Item 1: swapping the whole bundle clears every component sale price.
    ALL_COMPONENT_SALE_FIELDS.forEach(f => { snap[f] = null; });
    let bcRows = org.list ? org.list('Bundle_Component__c', b => b.Bundle_Product__c === bundleId) : [];
    if (bcRows.length) {
      bcRows.forEach(b => {
        const field = ROLE_TO_LOOKUP[b.Component_Role__c];
        if (field && !snap[field]) snap[field] = b.Component_Product__c;
        const tf = ROLE_TO_TEXT[b.Component_Role__c];
        if (tf) {
          const cp = b.Component_Product__c ? (() => { try { return org.get('Product2', b.Component_Product__c); } catch(_) { return null; } })() : null;
          if (cp && (cp.ProductCode || cp.Name)) snap[tf] = cp.ProductCode || cp.Name;
        }
      });
    } else {
      // Fallback: derive lookups from legacy Parent_Product__c children by Family.
      children.forEach(c => {
        const field = FAMILY_TO_LOOKUP[c.Family];
        if (field && !snap[field]) snap[field] = c.Id;
      });
    }
    // Single-component "bundle" (e.g. Furnace Only = one furnace) — if nothing
    // exploded into a component slot, map the selected product itself into its
    // own Family's slot so the slot (e.g. Gas Furnace) isn't left blank.
    const _selProd = (() => { try { return org.get('Product2', bundleId); } catch (_) { return null; } })();
    if (_selProd) {
      const selfField = FAMILY_TO_LOOKUP[_selProd.Family];
      if (selfField && !snap[selfField]) {
        snap[selfField] = bundleId;
        const selfText = FAMILY_TO_TEXT[_selProd.Family];
        if (selfText && !snap[selfText]) snap[selfText] = _selProd.ProductCode || _selProd.Name;
      }
    }
    // T-retail: when a bundle populates the component slots, each slot's Sale Price
    // defaults to that component's LIST price (cost × equip markup). Editable down
    // afterward; WOLI creation reads these per-slot sale prices. Opportunity-level
    // only — the master Floor Plan template has no sale-price fields.
    if (sobj === 'Opp_FP_System__c') {
      const _muSel = 1 + (Number(system.Equip_Markup_Pct__c ?? 70) / 100);
      [['Outdoor_Unit_Product__c', 'Outdoor_Unit_Sale_Price__c'],
       ['Air_Handler_Product__c',  'Air_Handler_Sale_Price__c'],
       ['Coil_Product__c',         'Coil_Sale_Price__c'],
       ['Furnace_Product__c',      'Furnace_Sale_Price__c'],
       ['Strip_Heat_Product__c',   'Strip_Heat_Sale_Price__c']].forEach(([pf, sf]) => {
        const pid = snap[pf];
        if (!pid) return;
        let c = 0; try { const p = org.get('Product2', pid); c = Number(p && p.Unit_Price__c) || 0; } catch (_) {}
        snap[sf] = bidRound2(c * _muSel);
      });
      // Ductless: the Selected Equipment IS the outdoor unit, so reset its own honored sale
      // (Equipment_Sale_Price) to the new outdoor list × markup. Ducted leaves it to recalc
      // (rollup). snap.Equip_Cost__c holds the newly-selected outdoor's cost.
      if (/Ductless/.test(system.Equipment_Type__c || '')) {
        snap.Equipment_Sale_Price__c = bidRound2((Number(snap.Equip_Cost__c) || 0) * _muSel);
      }
    }
    if (onPatch) { onPatch(snap); } else { org.update(sobj, system.Id, snap); }
    onChanged && onChanged();
  };

  const eligible = bidEligibleEquipment(system);
  // Jun-13 review: the dropdown shows a SKU in every component slot (outdoor /
  // air-handler|coil / furnace|strip), matching the client /bid format
  // "Brand 2.0T 37MUHAQ24AA3 / 45MUAAQ24XX3 / EHKMC05KN — $4,050" — not abbreviations.
  const bidEquipLabel = (p) => {
    const skus = [p.Outdoor_Unit_Model__c, p.Air_Handler_Model__c, p.Coil_Model__c, p.Furnace_Model__c, p.Strip_Heat_Model__c].filter(Boolean);
    const brand = p.Manufacturer__c || '';
    const ton = (p.Tonnage__c !== null && p.Tonnage__c !== undefined && p.Tonnage__c !== '') ? Number(p.Tonnage__c).toFixed(1) + 'T' : '';
    const skuPart = skus.length ? skus.join(' / ') : (p.ProductCode || p.Name);
    // T1-2: surface the outdoor unit's head capacity on ductless options.
    const heads = Number(p.Max_Heads__c) || 0;
    const headPart = heads > 0 ? '  ·  max ' + heads + ' head' + (heads === 1 ? '' : 's') : '';
    return [brand, ton, skuPart].filter(Boolean).join(' ') + '  —  $' + (Number(p.Unit_Price__c) || 0).toLocaleString() + headPart;
  };
  const equipOptions = [{ value: '', label: '— pick one —' }, ...eligible.map(p => ({ value: p.Id, label: bidEquipLabel(p) }))];

  // T-retail Item 1 — honored equipment sale price. Opportunity-level bids ONLY
  // (Opp_FP_System__c); master Floor Plans (Floor_Plan_System__c) stay derived-only.
  const showSalePrice = sobj === 'Opp_FP_System__c';
  // T-retail — DUCTED: the Selected Equipment row's List + Sale are READ-ONLY ROLLUPS of
  // the component sales (blank when no equipment). DUCTLESS: the Selected Equipment IS the
  // outdoor unit — its List is the outdoor list and its Sale is EDITABLE (the outdoor's own
  // honored price); the indoor heads + air handler carry their own Sale prices below.
  const _isDuctlessSys = /Ductless/.test(system.Equipment_Type__c || '');
  const _hasEquip = (typeof bidHasEquipment === 'function') ? bidHasEquipment(system) : !!system.Equipment_Selection__c;
  const _equipListPerUnit = (typeof bidEquipListPerUnit === 'function') ? bidEquipListPerUnit(system) : null;
  const _equipSellPerUnit = (typeof bidEquipSellPerUnit === 'function') ? bidEquipSellPerUnit(system) : null;
  // Ductless outdoor-unit list + editable sale (default = outdoor list × equip markup).
  const _outdoorList = _hasEquip ? bidRound2(bidEquipCost(system)) : null;
  const _outdoorSaleDefault = _hasEquip ? bidRound2(bidEquipCost(system) * (1 + Number(system.Equip_Markup_Pct__c ?? 70) / 100)) : null;
  // Blank OR cleared-to-0/negative → treat as auto so the input previews the List × markup
  // default (and clearing the field visibly reverts to auto rather than showing empty).
  const _sysSaleN = Number(system.Equipment_Sale_Price__c);
  const _sysSaleBlank = (system.Equipment_Sale_Price__c == null || system.Equipment_Sale_Price__c === '' || isNaN(_sysSaleN) || _sysSaleN <= 0);

  return (
    <div>
      {/* System Name — editable, prefilled "System - #" (Dimitri, Jun-18). Free
         naming of the plan's systems. Persists via set() (staged in the Floor Plan
         editor, immediate in the OFP bid editor). Editable editors only. */}
      {editableSlots && (
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 260px', maxWidth: 360 }}>
            <BidLabel>Name</BidLabel>
            <BidText value={system.Name || ''} placeholder={'System - ' + (system.System_Number__c || 1)}
              onChange={v => set({ Name: v })} />
          </div>
          <div style={{ flex: '0 0 150px' }}>
            <BidLabel>System Sq Ft</BidLabel>
            <BidNum value={system.System_Square_Footage__c} min={0}
              onChange={v => set({ System_Square_Footage__c: v })} />
          </div>
        </div>
      )}
      {/* System rules banner */}
      <div style={{ background: '#fffbe6', border: '1px solid #f0d98a', borderRadius: 6, padding: '8px 14px', marginBottom: 16, fontSize: 13, color: '#3e3e3c' }}>
        <strong>System rules:</strong> filtered by Brand=&nbsp;<code style={{ background: '#fff', padding: '1px 5px', borderRadius: 3 }}>{system.Equipment_Brand__c}</code>, Type=&nbsp;<code style={{ background: '#fff', padding: '1px 5px', borderRadius: 3 }}>{system.Equipment_Type__c}</code>, Fuel=&nbsp;<code style={{ background: '#fff', padding: '1px 5px', borderRadius: 3 }}>{system.Fuel_Source__c}</code>.
        {ifttt.fired.length > 0 && <span style={{ marginLeft: 8, color: '#7a4a00' }}>⚡ {ifttt.fired[0]}</span>}
        {ifttt.autoNotes && ifttt.autoNotes.length > 0 && (
          <div style={{ marginTop: 5, paddingTop: 5, borderTop: '1px solid #f0d98a', fontSize: 12, color: '#7a4a00' }}>
            {ifttt.autoNotes.map((n, i) => <div key={i}>📌 {n}</div>)}
          </div>
        )}
      </div>

      {/* four selectors */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 18, marginBottom: 18 }}>
        <div><BidLabel>{/Ductless/.test(system.Equipment_Type__c || '') ? 'Outdoor Unit Mount Location' : 'Furnace / Air-Handler Location'}</BidLabel><BidSelect value={system.Air_Handler_Location__c} options={bidPick(sobj, 'Air_Handler_Location__c', ['Main floor mechanical room', 'Upstairs mechanical room', 'Closet', 'Garage', 'Attic', 'Crawlspace', 'Other'])} onChange={v => set({ Air_Handler_Location__c: v, ...(v !== 'Other' ? { Air_Handler_Location_Custom__c: '' } : {}) })} />{system.Air_Handler_Location__c === 'Other' && (<div style={{ marginTop: 6 }}><BidText value={system.Air_Handler_Location_Custom__c} placeholder="Type custom location…" onChange={v => set({ Air_Handler_Location_Custom__c: v })} /></div>)}</div>
        <div><BidLabel>Fuel Source</BidLabel><BidSelect value={system.Fuel_Source__c} options={bidPick(sobj, 'Fuel_Source__c', ['Electric', 'Gas'])} onChange={v => set({ Fuel_Source__c: v })} /></div>
        <div><BidLabel>Equipment Brand</BidLabel><BidSelect value={system.Equipment_Brand__c} options={BID_BRANDS} onChange={v => set({ Equipment_Brand__c: v })} /></div>
        <div><BidLabel>Equipment Type</BidLabel><BidSelect value={system.Equipment_Type__c} options={(ifttt.allowedTypes || []).includes('Custom') ? ifttt.allowedTypes : [...(ifttt.allowedTypes || []), 'Custom']} onChange={v => set({ Equipment_Type__c: v })} /></div>
      </div>

      {/* equipment selection */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <BidLabel>Equipment Selection</BidLabel>
        <span style={{ fontSize: 11, fontWeight: 700, color: '#0b6e4f', background: '#d3f2de', borderRadius: 10, padding: '1px 9px', marginBottom: 4 }}>{eligible.length} ELIGIBLE</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: showSalePrice ? '2fr 0.55fr 1fr 1fr 1fr 1fr' : '2fr 0.7fr 1fr 1fr', gap: 18, alignItems: 'end' }}>
        <div><BidLabel>{/Ductless/.test(system.Equipment_Type__c || '') ? 'Outdoor Unit' : 'Selected Equipment'}</BidLabel><BidSelect value={system.Equipment_Selection__c || ''} options={equipOptions} onChange={pickEquipment} /></div>
        <div><BidLabel>Qty</BidLabel><BidNum value={system.Qty__c} min={1} onChange={v => set({ Qty__c: v })} /></div>
        {showSalePrice && (
          <div><BidLabel>List Price $</BidLabel>
            <div title={_isDuctlessSys ? 'Outdoor unit list price. Read-only; follows the selected outdoor unit.' : 'Equipment list — rollup of the component list prices. Read-only; blank until equipment is chosen.'}
              style={{ ...bidInputStyle, textAlign: 'right', background: '#f7f9fb', color: '#3e3e3c', cursor: 'default' }}>{_isDuctlessSys ? (_outdoorList != null ? USD(_outdoorList) : '—') : (_equipListPerUnit != null ? USD(_equipListPerUnit) : '—')}</div>
          </div>
        )}
        {showSalePrice && _isDuctlessSys && (
          <div><BidLabel>Sale Price $ <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: '#a8a8a8' }}>(outdoor)</span></BidLabel>
            <BidNum value={_hasEquip ? (_sysSaleBlank ? _outdoorSaleDefault : system.Equipment_Sale_Price__c) : undefined} min={0} step={50} onChange={v => set({ Equipment_Sale_Price__c: v })} /></div>
        )}
        {showSalePrice && !_isDuctlessSys && (
          <div><BidLabel>Sale Price $ <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, color: '#a8a8a8' }}>(rollup)</span></BidLabel>
            <div title="Equipment sale — rollup of the component sale prices. Read-only; set the per-component Sale prices below to change it."
              style={{ ...bidInputStyle, textAlign: 'right', background: '#f7f9fb', color: '#0b6e4f', fontWeight: 600, cursor: 'default' }}>{_equipSellPerUnit != null ? USD(_equipSellPerUnit) : '—'}</div>
          </div>
        )}
        <div><BidLabel>Equip Markup %</BidLabel><BidNum value={system.Equip_Markup_Pct__c} onChange={v => set({ Equip_Markup_Pct__c: v })} /></div>
        <div><BidLabel>Labor Markup %</BidLabel><BidNum value={system.Labor_Markup_Pct__c} onChange={v => set({ Labor_Markup_Pct__c: v })} /></div>
      </div>

      {/* Jun 2026: selecting a "bundle" (Selected Equipment) is a shortcut that
         populates each component, but the components must stay individually
         editable (custom homes + morning-of-rough-in substitutions). So the
         component slots now render in BOTH modes: editable in the bid editor
         (editableSlots=true) and read-only in the /bid prototype path. */}
      <BidBundleSlots system={system} editable={editableSlots} showSalePrice={showSalePrice}
        onPatch={onPatch || ((patch) => org.update(sobj, system.Id, patch))} />

      <BidAhriMatch system={system} editable={editableSlots} onSet={set} />

      {/* supplies / returns / labor */}
      <div style={{ marginTop: 16 }}>
        <BidLabel>Supplies / Returns / Labor</BidLabel>
        <BidLaborTable system={system} onSet={set} sobj={sobj} onChanged={onChanged} />
      </div>

      {/* equipment cost line readout — equipment line is the component/head sale rollup. */}
      <div style={{ marginTop: 10, padding: '8px 12px', background: '#f7f9fb', borderRadius: 4, display: 'flex', gap: 20, flexWrap: 'wrap', fontSize: 12.5, color: '#3e3e3c', alignItems: 'center' }}>
        {showSalePrice ? (
          <span><strong>Equipment (sale)</strong> {_equipSellPerUnit != null ? USD(_equipSellPerUnit) : '—'} × {system.Qty__c || 1}</span>
        ) : (
          <>
            <span><strong>Equipment cost</strong> {USD(bidEquipCost(system))} × {system.Qty__c || 1}</span>
            <span><strong>+ Equip markup</strong> {system.Equip_Markup_Pct__c ?? 70}%</span>
          </>
        )}
        <span><strong>Supplies/Labor</strong> {USD(bidLaborBase(system))} <span style={{ color: '#706e6b' }}>+ {system.Labor_Markup_Pct__c ?? 70}%</span></span>
        <span style={{ marginLeft: 'auto', fontSize: 15 }}><strong>System Total</strong> <span style={{ color: '#04844b', fontWeight: 800 }}>{USD(bidSystemTotal(system))}</span></span>
      </div>
    </div>
  );
}

/* ----- Project-Level Options (six accordion groups, preset catalog) ----- */
function BidProjectOptions({ ofp, onChanged, optionSobj = 'Opp_FP_Project_Option__c', parentField = 'Opportunity_Floor_Plan__c', tripCharge, onTripCharge }) {
  const [open, setOpen] = React.useState({});   // all Project-Level Option sections start collapsed
  const [, _bumpSync] = React.useState(0);
  // SE-2/SE-5: populate the Product2 library once, then render each section from the
  // tagged, filtered Product2 lookup (bidSectionProducts). This one-time backfill does
  // org.update writes, so it MUST run in an effect (post-commit) — running it during
  // render triggered a "Cannot update a component while rendering a different component"
  // warning via the org change subscribers (e.g. NotificationsBell). [render-phase-write fix 2026-07-08]
  React.useEffect(() => {
    if (typeof bidSyncOptionProducts === 'function' && !BidProjectOptions._synced) {
      try { bidSyncOptionProducts(); } catch (_) {}
      BidProjectOptions._synced = true;
      _bumpSync(n => n + 1); // re-render this instance so freshly-synced products show
    }
  }, []);
  const all = org.list(optionSobj, p => p[parentField] === ofp.Id);
  // existing record for a preset (group + item, non-custom)
  // Matches a PRESET line only (not custom lines, and NOT "Add Product" pick rows —
  // otherwise a pick row sharing a preset's product name would wire into / resurrect
  // that preset row). Pick rows are handled separately via productPicks.
  const recFor = (group, item) => all.find(p => p.Option_Group__c === group && p.Item__c === item && !p.Is_Custom__c && !p.Is_Product_Pick__c);

  // DM-4: conditional Location field. Shows on Fans / Thermostats / Tankless / ERV lines
  // ONLY when the plan is zoned (any system on this OFP has supply/return zones) AND the
  // line qty > 0. Location lives on the option line (Location__c). Feeds the builder PDF.
  const LOCATION_GROUPS = ['Fans', 'Thermostats & Controllers', 'Tankless & HWT', 'ERV & Miscellaneous Venting'];
  // Family-aware zone lookup: works for both OFP (Opp_FP_*) and WOFP (WO_FP_*). parentField is
  // the plan-object key ('Opportunity_Floor_Plan__c' / 'WorkOrder_Floor_Plan__c'), which is also
  // the BID_FAMILIES key; for the Opp family this resolves identically to the old hardcoded query.
  const _locFam = (typeof window !== 'undefined' && window.bidFamilyFor) ? window.bidFamilyFor(parentField) : null;
  const _zoneObj = _locFam ? _locFam.systemOptionObj : 'Opp_FP_System_Option__c';
  const _zonePlan = _locFam ? _locFam.sysOptPlan : 'Opportunity_Floor_Plan__c';
  const zonedPlan = (typeof org !== 'undefined' && org.list)
    ? org.list(_zoneObj, o => o[_zonePlan] === ofp.Id && !!o.Zone_Measure__c).length > 0
    : false;
  const setPresetLoc = (group, preset, v) => { const rec = recFor(group, preset.item); if (rec) { org.update(optionSobj, rec.Id, { Location__c: v }); onChanged && onChanged(); } };
  // DM-5b: editable Description shown under the "Fans, Dryer & Range Venting (each)" line —
  // overrides the proposal wording when filled (e.g. "2 dryers, 1 range"). Empty = standard label.
  const FANS_DESC_ITEM = 'Fans, Dryer & Range Venting (each)';
  const setPresetDesc = (group, preset, v) => { const rec = recFor(group, preset.item); if (rec) { org.update(optionSobj, rec.Id, { Description__c: v }); onChanged && onChanged(); } };

  // SE-4 (Dmitri #10) + DM-6 — Fans / ERV section rules (post-split):
  //  (a) min-5: the "Fans, Dryer & Range Venting (each)" line floors at 5 whenever it is in use.
  //      The floor is on THAT line alone — the Dryer Box and Pass-through are their own lines and
  //      must NOT lower it (2026-07 fix: they previously fed a combined floor, which let this line
  //      sit at 3-4). qty 1-4 → snaps to 5; qty 0 → stays 0 (not in use).
  //  (b) ERV mutual-exclusion: any ERV system selected (now in the ERV & Miscellaneous
  //      Venting section) → deselect "WH Fan Flow Hood Test" (in the Fans section).
  const FAN_GROUP = 'Fans';
  const ERV_GROUP = 'ERV & Miscellaneous Venting';
  const GAS_GROUP = 'Gas Piping';   // PC-1: the Trip Charge (OFP-level, per-project) renders inside this section
  const ERV_ITEMS = ['Broan B150E75NT ERV System', 'Broan BLP150E75NSHWF ERV System', 'Panasonic FV-10VE2 ERV System', 'Panasonic FV-O6VE1 Spot ERV'];
  const applyFanRules = () => {
    const fanRows = org.list(optionSobj, p => p[parentField] === ofp.Id && p.Option_Group__c === FAN_GROUP && !p.Is_Custom__c);
    const ervRows = org.list(optionSobj, p => p[parentField] === ofp.Id && p.Option_Group__c === ERV_GROUP && !p.Is_Custom__c);
    const recOf = item => fanRows.find(p => p.Item__c === item);
    const qtyOf = item => { const r = recOf(item); return r ? (Number(r.Qty__c) || 0) : 0; };
    const ervQtyOf = item => { const r = ervRows.find(p => p.Item__c === item); return r ? (Number(r.Qty__c) || 0) : 0; };
    // (b) ERV system (ERV section) → zero WH Fan Flow Hood Test (Fans section)
    if (ERV_ITEMS.some(i => ervQtyOf(i) > 0)) {
      const wh = recOf('WH Fan Flow Hood Test');
      if (wh && (Number(wh.Qty__c) || 0) > 0) org.update(optionSobj, wh.Id, { Qty__c: 0, Line_Total__c: 0 });
    }
    // (a) min-5 floor on the "Fans, Dryer & Range Venting (each)" line ALONE (Fans section).
    // Dryer Box / Pass-through are separate lines and do NOT count toward this floor.
    const fansItem = 'Fans, Dryer & Range Venting (each)';
    const r = recOf(fansItem);
    const fq = r ? (Number(r.Qty__c) || 0) : 0;
    if (r && fq > 0 && fq < 5) {
      const sale = r.Unit_Price__c != null ? Number(r.Unit_Price__c) : 170;
      org.update(optionSobj, r.Id, { Qty__c: 5, Line_Total__c: 5 * sale });
    }
  };
  // set preset qty: upsert when >0, delete when 0 (unless flagged as an option).
  // Preserves an edited Sale price; stamps List Price from the catalog.
  const setPresetQty = (group, preset, qty) => {
    const rec = recFor(group, preset.item);
    const q = Number(qty) || 0;
    if (q > 0) {
      if (rec) {
        const sale = rec.Unit_Price__c != null ? Number(rec.Unit_Price__c) : preset.price;
        org.update(optionSobj, rec.Id, { Qty__c: q, Unit_Price__c: sale, Line_Total__c: q * sale, List_Price__c: rec.List_Price__c != null ? rec.List_Price__c : preset.price });
      } else {
        org.create(optionSobj, { Name: preset.item, [parentField]: ofp.Id, Option_Group__c: group, Item__c: preset.item, Pricing_Type__c: 'fixed', Is_Custom__c: false, Qty__c: q, Unit_Price__c: preset.price, List_Price__c: preset.price, Line_Total__c: q * preset.price });
      }
    } else if (rec) {
      // Keep a zero-qty line if it's flagged "add as option" — it lives only in
      // the proposal's Options section, not the main priced bid; else remove it.
      if (rec.Add_As_Option__c) org.update(optionSobj, rec.Id, { Qty__c: 0, Line_Total__c: 0 });
      else org.delete(optionSobj, rec.Id);
    }
    if (group === FAN_GROUP || group === ERV_GROUP) applyFanRules();
    onChanged && onChanged();
  };
  // R2-05/R2-06: "Add Product" appends a product-pick row to the section. The row shows
  // a section-filtered Product lookup (see render) in the item cell instead of preset
  // text; the estimator picks the product, which stamps its name + price. The row is
  // removed only by the red × — unchecking Option does NOT delete it.
  const addProduct = (group) => {
    org.create(optionSobj, { Name: 'Select product…', [parentField]: ofp.Id, Option_Group__c: group, Item__c: '', Pricing_Type__c: 'fixed', Is_Custom__c: false, Is_Product_Pick__c: true, Qty__c: 1, Unit_Price__c: 0, List_Price__c: 0, Line_Total__c: 0 });
    onChanged && onChanged();
  };
  // Stamp the Product2 chosen in a product-pick row's lookup onto the line (name + price).
  // Upgrade products (named "Standard → Upgrade") auto-check the Option box on first pick.
  const setPick = (rec, productId) => {
    let p = null; try { p = productId ? org.get('Product2', productId) : null; } catch (_) {}
    const price = p ? (Number(p.Unit_Price__c) || 0) : 0;
    const q = Number(rec.Qty__c) || 0;
    const patch = { Product__c: productId || null, Item__c: p ? p.Name : '', Name: p ? p.Name : 'Select product…', Unit_Price__c: price, List_Price__c: price, Line_Total__c: q * price };
    if (p && /→/.test(p.Name || '') && !rec.Add_As_Option__c) patch.Add_As_Option__c = true;
    org.update(optionSobj, rec.Id, patch);
    onChanged && onChanged();
  };
  // edit a preset's SALE price (defaults to List); List Price stays the catalog price.
  const setPresetSale = (group, preset, sale) => {
    let rec = recFor(group, preset.item);
    const s = Number(sale) || 0;
    if (!rec) rec = org.create(optionSobj, { Name: preset.item, [parentField]: ofp.Id, Option_Group__c: group, Item__c: preset.item, Pricing_Type__c: 'fixed', Is_Custom__c: false, Qty__c: 0, List_Price__c: preset.price });
    const q = Number(rec.Qty__c) || 0;
    org.update(optionSobj, rec.Id, { Unit_Price__c: s, Line_Total__c: q * s, List_Price__c: rec.List_Price__c != null ? rec.List_Price__c : preset.price });
    onChanged && onChanged();
  };
  // "Add as option" — flag a line so it shows in the proposal's Options section
  // (with price). Ensures a record exists; removes a zero-qty unflagged line.
  const setOption = (group, preset, checked) => {
    let rec = recFor(group, preset.item);
    if (!rec) {
      if (!checked) { onChanged && onChanged(); return; }
      rec = org.create(optionSobj, { Name: preset.item, [parentField]: ofp.Id, Option_Group__c: group, Item__c: preset.item, Pricing_Type__c: 'fixed', Is_Custom__c: false, Qty__c: 0, Unit_Price__c: preset.price, List_Price__c: preset.price, Line_Total__c: 0 });
    }
    org.update(optionSobj, rec.Id, { Add_As_Option__c: !!checked });
    if (!checked && (Number(rec.Qty__c) || 0) === 0) org.delete(optionSobj, rec.Id);
    onChanged && onChanged();
  };
  const addCustom = (group) => {
    // Gas keeps its $360 default; other groups start at 0 so the estimator
    // types their own price for the custom open-text item.
    const dflt = group === 'Gas Piping' ? BID_CUSTOM_GASLINE_DEFAULT : 0;
    org.create(optionSobj, { Name: 'Custom line', [parentField]: ofp.Id, Option_Group__c: group, Item__c: '', Qty__c: 1, Pricing_Type__c: 'fixed', Unit_Price__c: dflt, List_Price__c: dflt, Line_Total__c: dflt, Is_Custom__c: true });
    onChanged && onChanged();
  };
  const setCustom = (rec, patch) => {
    const merged = { ...rec, ...patch };
    org.update(optionSobj, rec.Id, { ...patch, Line_Total__c: (Number(merged.Qty__c) || 0) * (Number(merged.Unit_Price__c) || 0) });
    onChanged && onChanged();
  };
  const delCustom = (rec) => { org.delete(optionSobj, rec.Id); onChanged && onChanged(); };
  // B3: flag/unflag this line as "apply to all plans". The actual copy to every
  // other plan on the opportunity happens when the user presses SAVE on the bid
  // editor (bidApplyFlaggedOptionsToAllPlans) — not silently here.
  const setApplyAll = (group, preset, checked) => {
    let rec = recFor(group, preset.item);
    if (!rec) {
      if (!checked) { onChanged && onChanged(); return; }
      rec = org.create(optionSobj, { Name: preset.item, [parentField]: ofp.Id, Option_Group__c: group, Item__c: preset.item, Pricing_Type__c: 'fixed', Is_Custom__c: false, Qty__c: 0, Unit_Price__c: preset.price, List_Price__c: preset.price, Line_Total__c: 0 });
    }
    org.update(optionSobj, rec.Id, { Apply_To_All_Plans__c: !!checked });
    if (!checked && (Number(rec.Qty__c) || 0) === 0 && !rec.Add_As_Option__c) org.delete(optionSobj, rec.Id);
    onChanged && onChanged();
  };

  const fixedBadge = <span style={{ fontSize: 10, fontWeight: 700, color: '#0b6e4f', letterSpacing: '.04em' }}>FIXED</span>;
  const th = { textAlign: 'left', fontSize: 10, fontWeight: 700, color: '#706e6b', letterSpacing: '.05em', padding: '6px 10px', borderBottom: '1px solid #ecebea' };
  const td = { padding: '6px 10px', borderTop: '1px solid #f3f2f2', fontSize: 13, color: '#080707', verticalAlign: 'middle' };

  return (
    <div>
      {BID_OPTION_GROUPS.map(group => {
        const presets = (typeof bidSectionProducts === 'function') ? bidSectionProducts(group) : (BID_OPTION_PRESETS[group] || []);
        // R2-05: only always-shown preset products (or ones already added to this plan)
        // render as preset rows; the rest are reachable via the "Add Product" button
        // (which appends a product-pick row with a section-filtered lookup).
        const shown  = presets.filter(pr => pr.showAlways !== false || recFor(group, pr.item));
        const customs = all.filter(p => p.Option_Group__c === group && p.Is_Custom__c);
        const productPicks = all.filter(p => p.Option_Group__c === group && p.Is_Product_Pick__c);
        const activeCount = presets.filter(pr => { const r = recFor(group, pr.item); return r && (Number(r.Qty__c) || 0) > 0; }).length + customs.length + productPicks.length;
        const sub = all.filter(p => p.Option_Group__c === group).reduce((s, p) => s + bidOptionTotal(p), 0);
        const isOpen = !!open[group];
        return (
          <div key={group} style={{ border: '1px solid #dddbda', borderRadius: 6, marginBottom: 8, background: '#fff', overflow: 'hidden' }}>
            {/* accordion header */}
            <div onClick={() => setOpen(o => ({ ...o, [group]: !o[group] }))} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', background: '#fafaf9', cursor: 'pointer', borderBottom: isOpen ? '1px solid #ecebea' : 'none' }}>
              <span style={{ fontSize: 11, color: '#706e6b', width: 10 }}>{isOpen ? '▼' : '▶'}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#080707' }}>{BID_GROUP_LABEL[group] || group}</span>
              {activeCount > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: '#0b6e4f', background: '#d3f2de', borderRadius: 10, padding: '0 8px' }}>{activeCount}</span>}
              <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700, color: sub > 0 ? '#032d60' : '#a8a8a8' }}>{USD(sub)}</span>
            </div>
            {isOpen && (
              <div>
                {group === FAN_GROUP && (
                  <div style={{ padding: '7px 12px', background: '#fffbe6', borderBottom: '1px solid #f0d98a', fontSize: 11.5, color: '#7a4a00' }}>
                    Fans, Dryer &amp; Range Venting auto-fills to a minimum of 5 when in use. Selecting an ERV system deselects the WH Fan Flow Hood Test.
                  </div>
                )}
                {group === GAS_GROUP && onTripCharge && (
                  /* PC-1/PC-2: Trip Charge — OFP-level, ONE per project (not per system). The gas-piping team
                     makes a single trip regardless of how many gas systems the home has. Folds into the bid total once. */
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', background: '#f4f8fb', borderBottom: '1px solid #d6e4ef' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#080707' }}>Trip Charge</span>
                    <span style={{ fontSize: 11, color: '#54698d', fontStyle: 'italic' }}>One per project — a single gas-piping trip regardless of the number of gas systems.</span>
                    <div style={{ marginLeft: 'auto', width: 100 }}>
                      <BidNum value={tripCharge != null ? tripCharge : 170} step="5" onChange={v => onTripCharge(v)} />
                    </div>
                  </div>
                )}
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr>
                    <th style={th}>ITEM</th><th style={{ ...th, width: 90, textAlign: 'right' }}>QTY</th>
                    <th style={{ ...th, width: 64, textAlign: 'center' }} title="Show on the proposal's Options section, with price">OPTION</th>
                    <th style={{ ...th, width: 80 }}>TYPE</th><th style={{ ...th, width: 100, textAlign: 'right' }}>LIST</th><th style={{ ...th, width: 110, textAlign: 'right' }}>SALE</th>
                    <th style={{ ...th, width: 120, textAlign: 'right' }}>TOTAL</th>
                    <th style={{ ...th, width: 92, textAlign: 'center' }} title="Check to copy this line (qty + price) to every plan on this opportunity when you press Save">Apply to all plans</th>
                    <th style={{ ...th, width: 44 }}></th>
                  </tr></thead>
                  <tbody>
                    {shown.map(pr => {
                      const rec = recFor(group, pr.item);
                      const qty = rec ? (Number(rec.Qty__c) || 0) : 0;
                      const sale = rec && rec.Unit_Price__c != null ? (Number(rec.Unit_Price__c) || 0) : pr.price;
                      const total = qty * sale;
                      return (
                        <tr key={pr.item} style={{ background: qty > 0 ? '#fbfdff' : 'transparent' }}>
                          <td style={td}>{pr.item}
                            {LOCATION_GROUPS.includes(group) && zonedPlan && qty > 0 && rec && (
                              <div style={{ marginTop: 4, maxWidth: 260 }} title="Location / note (shown because this plan is zoned)">
                                <BidText value={rec.Location__c || ''} placeholder="Location (e.g. Main Floor, Master)" onChange={v => setPresetLoc(group, pr, v)} />
                              </div>
                            )}
                            {group === FAN_GROUP && pr.item === FANS_DESC_ITEM && qty > 0 && rec && (
                              <div style={{ marginTop: 4, maxWidth: 300 }} title="Proposal description override for this line (blank = standard label)">
                                <BidText value={rec.Description__c || ''} placeholder={pr.item + ' (default)'} onChange={v => setPresetDesc(group, pr, v)} />
                              </div>
                            )}
                          </td>
                          <td style={{ ...td, textAlign: 'right' }}><div style={{ width: 64, marginLeft: 'auto' }}><BidNum value={qty} min={0} onChange={v => setPresetQty(group, pr, v)} /></div></td>
                          <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={!!(rec && rec.Add_As_Option__c)} onChange={e => setOption(group, pr, e.target.checked)} title="Add as a customer-selectable option (shows on the proposal with price)" /></td>
                          <td style={td}>{fixedBadge}</td>
                          <td style={{ ...td, textAlign: 'right', color: '#706e6b' }}>{USD(pr.price)}</td>
                          <td style={{ ...td, textAlign: 'right' }}><div style={{ width: 84, marginLeft: 'auto' }}><BidNum value={rec ? rec.Unit_Price__c : pr.price} step="5" onChange={v => setPresetSale(group, pr, v)} /></div></td>
                          <td style={{ ...td, textAlign: 'right', fontWeight: 600, color: total > 0 ? '#04844b' : '#a8a8a8' }}>{USD(total)}</td>
                          <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={!!(rec && rec.Apply_To_All_Plans__c)} onChange={e => setApplyAll(group, pr, e.target.checked)} title="Apply this line (qty + price) to every plan on this opportunity when you press Save" /></td>
                          <td style={td}></td>
                        </tr>
                      );
                    })}
                    {customs.map(rec => (
                      <tr key={rec.Id} style={{ background: '#fffdf5' }}>
                        <td style={td}><BidText value={rec.Item__c} placeholder={'Describe a custom line item…'} onChange={v => setCustom(rec, { Item__c: v, Name: v || 'Custom line' })} /></td>
                        <td style={{ ...td, textAlign: 'right' }}><div style={{ width: 64, marginLeft: 'auto' }}><BidNum value={rec.Qty__c} min={0} onChange={v => setCustom(rec, { Qty__c: v })} /></div></td>
                        <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={!!rec.Add_As_Option__c} onChange={e => setCustom(rec, { Add_As_Option__c: e.target.checked })} title="Add as a customer-selectable option (shows on the proposal with price)" /></td>
                        <td style={td}>{fixedBadge}</td>
                        <td style={{ ...td, textAlign: 'right', color: '#706e6b' }}>{USD(rec.List_Price__c != null ? rec.List_Price__c : rec.Unit_Price__c)}</td>
                        <td style={{ ...td, textAlign: 'right' }}><div style={{ width: 84, marginLeft: 'auto' }}><BidNum value={rec.Unit_Price__c} step="5" onChange={v => setCustom(rec, { Unit_Price__c: v })} /></div></td>
                        <td style={{ ...td, textAlign: 'right', fontWeight: 600, color: '#04844b' }}>{USD(bidOptionTotal(rec))}</td>
                        <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={!!rec.Apply_To_All_Plans__c} onChange={e => setCustom(rec, { Apply_To_All_Plans__c: e.target.checked })} title="Apply this line (qty + price) to every plan on this opportunity when you press Save" /></td>
                        <td style={{ ...td, textAlign: 'center' }}><button onClick={() => delCustom(rec)} title="Remove custom line" style={{ border: '1px solid #ea9b94', background: '#fff', color: '#c23934', borderRadius: 4, width: 26, height: 26, cursor: 'pointer', fontSize: 15, lineHeight: 1 }}>×</button></td>
                      </tr>
                    ))}
                    {/* R2-05/R2-06: product-pick rows added via "Add Product" — a section-
                        filtered Product lookup in the item cell; removed only by the red ×
                        (unchecking Option leaves the row in place). */}
                    {productPicks.map(rec => (
                      <tr key={rec.Id} style={{ background: '#f5faff' }}>
                        <td style={td}>
                          <LookupCombobox
                            value={rec.Product__c || null}
                            onChange={id => setPick(rec, id)}
                            targetObj="Product2"
                            filter={p => p.NC_Bid_Section__c && String(p.NC_Bid_Section__c).split(';').includes(group) && p.IsActive !== false && p.Display_Always__c === false}
                            placeholder={'Search products in ' + (BID_GROUP_LABEL[group] || group) + '…'}
                            allowCreate={false}
                          />
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}><div style={{ width: 64, marginLeft: 'auto' }}><BidNum value={rec.Qty__c} min={0} onChange={v => setCustom(rec, { Qty__c: v })} /></div></td>
                        <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={!!rec.Add_As_Option__c} onChange={e => setCustom(rec, { Add_As_Option__c: e.target.checked })} title="Add as a customer-selectable option (shows on the proposal with price)" /></td>
                        <td style={td}>{fixedBadge}</td>
                        <td style={{ ...td, textAlign: 'right', color: '#706e6b' }}>{USD(rec.List_Price__c != null ? rec.List_Price__c : rec.Unit_Price__c)}</td>
                        <td style={{ ...td, textAlign: 'right' }}><div style={{ width: 84, marginLeft: 'auto' }}><BidNum value={rec.Unit_Price__c} step="5" onChange={v => setCustom(rec, { Unit_Price__c: v })} /></div></td>
                        <td style={{ ...td, textAlign: 'right', fontWeight: 600, color: '#04844b' }}>{USD(bidOptionTotal(rec))}</td>
                        <td style={{ ...td, textAlign: 'center' }}><input type="checkbox" checked={!!rec.Apply_To_All_Plans__c} onChange={e => setCustom(rec, { Apply_To_All_Plans__c: e.target.checked })} title="Apply this line (qty + price) to every plan on this opportunity when you press Save" /></td>
                        <td style={{ ...td, textAlign: 'center' }}><button onClick={() => delCustom(rec)} title="Remove product line" style={{ border: '1px solid #ea9b94', background: '#fff', color: '#c23934', borderRadius: 4, width: 26, height: 26, cursor: 'pointer', fontSize: 15, lineHeight: 1 }}>×</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* R2-05/R2-06: Add custom line (open text) + Add Product (adds a section-
                    filtered product-lookup row). Add Product is available in every section. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px' }}>
                  {BID_GROUP_ALLOWS_CUSTOM[group] && <button className="btn btn-sm" onClick={() => addCustom(group)}>+ Add custom line</button>}
                  <button className="btn btn-sm" onClick={() => addProduct(group)}>+ Add Product</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
