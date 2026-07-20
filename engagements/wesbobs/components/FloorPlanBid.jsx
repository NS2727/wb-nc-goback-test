/* ============================================================
   FloorPlanBid — New Construction Bid LWC (Phase 1 centerpiece,
   Pass-3 redesign per the 6/11 review).

   Opportunity "Floor Plans" tab now shows ONLY the Bid Matrix:
   · Plan-name links open the full edit modal (project info,
     HVAC systems, project options, live totals).
   · Row checkboxes + Delete button (with confirmation modal).
   · "Add Plan" → screen 1: radio "Use Builder Floor Plan
     Template" / "Start from scratch" (template dropdown lists
     ALL active plans on the builder account — templates are
     persistent and reusable) → Continue → screen 2: the full
     editor, preloaded from the template or blank.
   · Nothing lands on the Bid Matrix until the user presses
     Save. New plans are staged as Status__c='Draft' OFPs and
     promoted to 'Planned' on Save; closing without saving
     discards the draft and its children.
   · Save validates the plan identifier (required) and rejects
     a duplicate identifier on a *different* OFP of the same
     Opportunity (editing a plan never trips on itself).

   Edits write ONLY to OFP / System / Option records — the base
   Floor_Plan__c template is never mutated.
   Depends on bid-pricing.jsx + bid-systems.jsx (shared IIFE scope).
   salesforceEquivalent: LWC
   ============================================================ */

/* ----- live totals breakdown for one plan (the six Bid Totals rows) ----- */
function computeBidTotals(ofpId, tcOverride, fam) {
  fam = fam || bidFamilyFor('Opportunity_Floor_Plan__c');   // WOFP-2: default = OFP family
  let equipBase = 0, equipMU = 0, laborBase = 0, laborMU = 0, fixed = 0;
  const r2 = (n) => Math.round(n * 100) / 100;
  // Systems: equipment line (cost + equip markup) + supplies/labor build-up (+ labor markup)
  org.list(fam.systemObj, s => s[fam.sysParent] === ofpId).forEach(s => {
    const qty = Number(s.Qty__c) || 1;
    // T-retail — the equipment line (honored override / ductless additive outdoor+heads+AH
    // / ducted component sum / derived) is computed by the shared bidSystemEquipLine() so
    // the System card and this Live Bid Totals panel ALWAYS agree, and ductless indoor
    // heads are included in the total. The sale-priced line already carries markup, so the
    // whole amount lands in equipBase (no separate equip-markup contribution per system).
    if (typeof bidSystemEquipLine === 'function') {
      equipBase += bidSystemEquipLine(s);
    } else {
      const eb = bidEquipCost(s) * qty;
      equipBase += eb; equipMU += eb * (Number(s.Equip_Markup_Pct__c ?? 70) / 100);
    }
    const lb = bidLaborBase(s);
    laborBase += lb; laborMU += lb * (Number(s.Labor_Markup_Pct__c ?? 70) / 100);
    // non-optional system options keep their own pricing type
    org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === s.Id && !o.Optional__c).forEach(o => {
      const t = o.Pricing_Type__c || 'fixed', q = Number(o.Qty__c) || 0, u = Number(o.Unit_Price__c) || 0;
      if (t === 'equip') { equipBase += q * u; equipMU += q * u * 0.7; }
      else if (t === 'labor') { laborBase += q * u; laborMU += q * u * 0.7; }
      else fixed += q * u;
    });
  });
  // Project options by their pricing type
  org.list(fam.projectOptionObj, p => p[fam.ploParent] === ofpId).forEach(p => {
    const t = p.Pricing_Type__c || 'fixed', q = Number(p.Qty__c) || 0, u = Number(p.Unit_Price__c) || 0;
    if (t === 'equip') { equipBase += q * u; equipMU += q * u * 0.7; }
    else if (t === 'labor') { laborBase += q * u; laborMU += q * u * 0.7; }
    else fixed += q * u;
  });
  // A2: OFP-level trip charge (flat, no qty) folds into the fixed bucket. Null =
  // unset = the $170 default; an explicit 0 stays 0.
  const _tcRaw = (tcOverride !== undefined) ? tcOverride : (org.get(fam.planObj, ofpId) || {}).Trip_Charge__c;
  fixed += (_tcRaw != null ? Number(_tcRaw) || 0 : 170);
  const grand = r2(equipBase + equipMU + laborBase + laborMU + fixed);
  return { equipBase: r2(equipBase), equipMU: r2(equipMU), laborBase: r2(laborBase), laborMU: r2(laborMU), fixed: r2(fixed), grand };
}

/* ----- shared cascade delete: OFP + systems + system options + project options -----
   @apex-equivalent: OfpService.deleteCascade(Id ofpId)
   @invoked-from: FloorPlanBid (Bid Matrix Delete button + Add-Plan draft discard) */
function bidDeleteOfpCascade(ofpId, fam) {
  fam = fam || bidFamilyFor('Opportunity_Floor_Plan__c');   // WOFP-2: default = OFP family
  org.list(fam.systemObj, s => s[fam.sysParent] === ofpId).forEach(s => {
    org.list(fam.systemOptionObj, o => o[fam.sysOptParent] === s.Id).forEach(o => org.delete(fam.systemOptionObj, o.Id));
    org.delete(fam.systemObj, s.Id);
  });
  org.list(fam.projectOptionObj, p => p[fam.ploParent] === ofpId).forEach(p => org.delete(fam.projectOptionObj, p.Id));
  org.delete(fam.planObj, ofpId);
}

/* ----- default System 1 field shape (scratch plans / templates without children) ----- */
/* Thin alias over the shared window.bidPicklistOptions (defined in
   bid-pricing.jsx). Load-order safe: if the hub hasn't evaluated yet,
   returns the curated fallback. */
function bidPick(sobj, field, fallback) {
  return (typeof window !== 'undefined' && window.bidPicklistOptions)
    ? window.bidPicklistOptions(sobj, field, fallback)
    : fallback;
}

function bidDefaultSystemFields(ofpId, n, fam) {
  fam = fam || bidFamilyFor('Opportunity_Floor_Plan__c');   // WOFP-2: default = OFP family
  return {
    Name: 'System - ' + (n || 1), [fam.sysParent]: ofpId, System_Number__c: n || 1,
    Tonnage__c: 3.0, Air_Handler_Location__c: 'Main floor mechanical room', Fuel_Source__c: 'Electric',
    Equipment_Brand__c: 'Bryant', Equipment_Type__c: 'Heat Pump/Air Handler/Strip Heat', Qty__c: 1,
    Equip_Markup_Pct__c: 70, Labor_Markup_Pct__c: 70, Pricing_Type__c: 'equip_labor',
    Thermostat__c: 'Honeywell Lyric T-6', Filter__c: '16x25x4 media',
    Lineset_Parts__c: 650, Lineset_Qty__c: 1, Misc_Parts__c: 435, Misc_Qty__c: 1,
    Supply_Count__c: 0, Supply_Unit__c: 0, Return_Count__c: 0, Return_Unit__c: 0, Labor_Hours__c: 4, Labor_Rate__c: 95,
  };
}

/* ----- Customer Bid (Titan/PDF stub) ----- */
/* ----- DM-9: render the (possibly generated) Bid Includes text faithfully.
   A "generated" block carries structure the legacy boilerplate does not:
   plan headers (no number prefix), numbered system/item lines, and indented
   a/b/c component lines. When generated we render that structure (bold headers,
   numbered lines, indented letters) and SKIP the separate options append (the
   options are already inside the text). Legacy text keeps the old bullet list. ----- */
function bidIncludesLooksGenerated(raw) {
  const t = (raw || '');
  // A lettered component line ("a. …") or a "System …:" numbered line ⇒ generated.
  return /(^|\n)\s*[a-z]\.\s/.test(t) || /(^|\n)\s*\d+\.\s.*:\s*(\n|$)/.test(t);
}
function renderBidIncludesLines(rawLines) {
  return rawLines.map((x, i) => {
    if (/^[a-z]\.\s/.test(x)) return <div key={i} style={{ paddingLeft: 24 }}>{x}</div>;         // a/b/c component
    if (/^\d+\.\s/.test(x))   return <div key={i} style={{ paddingLeft: 4 }}>{x}</div>;           // numbered line
    return <div key={i} style={{ fontWeight: 700, color: '#032d60', marginTop: i ? 8 : 0 }}>{x}</div>; // plan header
  });
}
function BidCustomerDoc({ oppId, ofpIds, onClose }) {
  useOrg();
  const opp = org.get('Opportunity', oppId);
  const acct = opp && org.get('Account', opp.AccountId);
  const ofps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId && o.Status__c !== 'Draft').filter(o => !ofpIds || ofpIds.includes(o.Id));
  const grand = ofps.reduce((s, o) => s + (Number(o.Bid_Total__c || o.Total_Per_Lot__c) || 0), 0);
  const allOpts = [];
  ofps.forEach(o => org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === o.Id).forEach(p => allOpts.push({ plan: o.Plan_Number__c || o.Name, ...p })));
  // Customer PDF: included project options show as NAME + QTY only (no price)
  // under "Bids Include"; only "Add as option" lines show in the priced Options
  // section. (Vern, Jun 2026.)
  const includedOpts = allOpts.filter(l => (Number(l.Qty__c) || 0) > 0 && !l.Add_As_Option__c);
  const flaggedOpts = allOpts.filter(l => l.Add_As_Option__c);
  const fmtD = (d) => d ? String(d).slice(0, 10) : '—';
  const brand = (opp?.Brand__c === 'WES')
    ? { company: 'Washington Energy Services', logo: '../assets/WES_WhiteBg_FullNameAndLogo_Widescreen.png' }
    : { company: "Bob's Heating & Air Conditioning", logo: '../assets/BobsLogo-White.webp' };
  const bidInclOpp = (opp?.Bid_Includes__c || '').trim().split('\n').map(l => l.trim()).filter(Boolean);
  return (
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><Icon sobj="Quote" size={22} /><span className="title">Customer Bid — Titan / PDF (stub)</span><button className="modal-close" onClick={onClose}>×</button></div>
        <div className="modal-body" id="bid-customer-doc">
          <div style={{ border: '1px solid #dddbda', borderRadius: 6, padding: 24, background: '#fff', maxWidth: 760, margin: '0 auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid #032d60', paddingBottom: 10, marginBottom: 14 }}>
              <div><img src={brand.logo} alt={brand.company} style={{ height: 46, display: 'block', marginBottom: 6 }} /><div style={{ fontSize: 20, fontWeight: 800, color: '#032d60' }}>{brand.company}</div><div style={{ fontSize: 12, color: '#706e6b' }}>New Construction Bid · Customer Copy</div></div>
              <div style={{ textAlign: 'right', fontSize: 12, color: '#3e3e3c' }}><div><strong>{acct && acct.Name}</strong></div><div>{opp && opp.Name}</div><div>Bid Date {ofps[0] && ofps[0].Bid_Date__c || new Date().toISOString().slice(0, 10)}</div></div>
            </div>
            <table className="bm" style={{ marginBottom: 16 }}><thead><tr><th>Plan</th><th>Revised</th><th>Sq Ft</th><th>Building Type</th><th style={{ textAlign: 'right' }}>Price / Lot</th></tr></thead>
              <tbody>{ofps.map(o => (<tr key={o.Id}><td>{o.Plan_Number__c || o.Name}</td><td>{fmtD(o.LastModifiedDate)}</td><td>{o.Square_Footage__c || '—'}</td><td>{o.Building_Type__c || '—'}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{USD(o.Bid_Total__c || o.Total_Per_Lot__c)}</td></tr>))}
                <tr className="plan-total"><td colSpan="4" style={{ textAlign: 'right' }}>Grand Total</td><td className="total" style={{ textAlign: 'right' }}>{USD(grand)}</td></tr></tbody></table>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Bids Include</div>
                {bidIncludesLooksGenerated(opp?.Bid_Includes__c)
                  ? <div style={{ fontSize: 11.5, color: '#3e3e3c', lineHeight: 1.5 }}>{renderBidIncludesLines(bidInclOpp)}</div>
                  : <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, color: '#3e3e3c', lineHeight: 1.5 }}>
                      {(bidInclOpp.length > 0 ? bidInclOpp : BID_INCLUDES).map((x, i) => <li key={i}>{x.replace(/^\d+\.\s*/, '')}</li>)}
                      {includedOpts.map((l, i) => <li key={'opt' + i}>{l.Item__c}{(Number(l.Qty__c) || 0) > 1 ? ' × ' + l.Qty__c : ''}</li>)}
                    </ul>}
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Options</div>
                {flaggedOpts.length === 0 ? <div style={{ fontSize: 12, color: '#a8a8a8' }}>No optional items.</div> : (
                  <table className="bm"><tbody>{flaggedOpts.map((l, i) => (<tr key={i}><td style={{ fontSize: 11 }}>{l.Item__c}{(Number(l.Qty__c) || 0) > 1 ? ' × ' + l.Qty__c : ''}</td><td style={{ textAlign: 'right', fontSize: 11 }}>{USD((Number(l.Qty__c) || 0) > 0 ? bidOptionTotal(l) : (Number(l.Unit_Price__c) || 0))}</td></tr>))}</tbody></table>
                )}
                <div style={{ fontSize: 13, fontWeight: 700, color: '#032d60', margin: '14px 0 6px' }}>Notes</div>
                <div style={{ fontSize: 11.5, color: '#3e3e3c', lineHeight: 1.5 }}>Pricing valid 30 days. Subject to final plan review and current code. Permit fees billed at cost where not itemized. Gas piping by others unless listed under Options.</div>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Close</button>
                    <button className="btn primary" onClick={() => window.print()}>Print / Save PDF</button>
        </div>
      </div>
    </div>
  );
}

/* ----- C3/SQ-4: Bid-doc rich-text accordions (per-Opportunity editable boilerplate) ----- */
function BidDocEditor({ field, oppId, initialVal, onSave, readOnly }) {
  const [val, setVal] = React.useState(initialVal || '');
  React.useEffect(() => { setVal(initialVal || ''); }, [initialVal]);
  // DM-9: Bid Includes is derived (auto-generated on plan save) → read-only here.
  if (readOnly) {
    return (
      <div style={{ padding: '8px 10px' }}>
        <textarea rows={6} value={initialVal || ''} readOnly
          style={{ width: '100%', padding: '6px 8px', border: '1px solid #ecebea', borderRadius: 3, fontSize: 12, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box', background: '#fafaf9', color: '#3e3e3c' }} />
        <div style={{ fontSize: 11, color: '#706e6b', marginTop: 4, fontStyle: 'italic' }}>Auto-generated from the plans on this Opportunity — edit the plans, systems, or options to change this.</div>
      </div>
    );
  }
  return (
    <div style={{ padding: '8px 10px' }}>
      <textarea rows={6} value={val} onChange={e => setVal(e.target.value)}
        style={{ width: '100%', padding: '6px 8px', border: '1px solid #c9c7c5', borderRadius: 3, fontSize: 12, fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' }} />
      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
        <button className="btn btn-sm primary" onClick={() => onSave(field, val)}>Save</button>
        <button className="btn btn-sm" onClick={() => setVal(initialVal || '')}>Revert</button>
      </div>
    </div>
  );
}
function BidDocAccordions({ oppId, opp, onChanged }) {
  useOrg();
  const [open, setOpen] = React.useState({});
  const toggle = (k) => setOpen(o => ({ ...o, [k]: !o[k] }));
  const save = (field, val) => {
    org.update('Opportunity', oppId, { [field]: val });
    onChanged && onChanged();
    pushToast({ msg: field.replace(/__c$/, '').replace(/_/g, ' ') + ' saved.', kind: 'info' });
  };
  const sections = [
    { key: 'Bid_Includes__c',      label: 'Bids Include',   field: 'Bid_Includes__c' },
    { key: 'Bid_Notes__c',         label: 'Bid Notes',      field: 'Bid_Notes__c' },
    { key: 'Bid_Exclusions__c',    label: 'Exclusions',     field: 'Bid_Exclusions__c' },
    { key: 'Bid_Payment_Terms__c', label: 'Payment Terms',  field: 'Bid_Payment_Terms__c' },
  ];
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: '#5c5c5a', letterSpacing: '.05em', textTransform: 'uppercase', margin: '0 0 8px 2px' }}>
        Builder Bid Document · Editable Boilerplate
        <span style={{ fontWeight: 400, color: '#706e6b', marginLeft: 6, fontStyle: 'italic' }}>feeds Builder PDF</span>
      </div>
      {/* Native field-section styling: one bordered surface with gray
          collapsible headers per boilerplate field (Opportunity rich-text). */}
      <div className="detail-sections">
        {sections.map(s => {
          const isOpen = !!open[s.key];
          const val = (opp && opp[s.field]) || '';
          return (
            <div key={s.key} className={'detail-section' + (isOpen ? '' : ' collapsed')}>
              <div className="ds-head" onClick={() => toggle(s.key)}>
                <span className="ds-chevron"><svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 6l4 5 4-5z"/></svg></span>
                <span className="title">{s.label}</span>
                {/* DM-9: Bid Includes is auto-generated from the plans whenever any plan is saved. */}
                {s.key === 'Bid_Includes__c' && <span style={{ marginLeft: 'auto', fontSize: 11, color: '#706e6b', fontStyle: 'italic' }}>auto from plans</span>}
                {val && <span style={{ marginLeft: s.key === 'Bid_Includes__c' ? 8 : 'auto', fontSize: 11, color: '#04844b' }}>✓ seeded</span>}
              </div>
              {isOpen && <BidDocEditor field={s.field} oppId={oppId} initialVal={val} onSave={save} readOnly={s.field === 'Bid_Includes__c'} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ----- C5/Q8: Builder PDF — KB Home format, boilerplate from Opp rich-text (QB-14) ----- */
function BidBuilderDoc({ oppId, adjMap, onClose }) {
  useOrg();
  const opp  = org.get('Opportunity', oppId);
  const acct = opp && org.get('Account', opp.AccountId);
  const ofps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId && o.Status__c !== 'Draft')
    .sort((a, b) => String(a.Plan_Number__c||a.Name).localeCompare(String(b.Plan_Number__c||b.Name)));
  // Brand-resolved letterhead (logo + company) from the Opportunity's Brand.
  const brand = (opp?.Brand__c === 'WES')
    ? { company: 'Washington Energy Services', logo: '../assets/WES_WhiteBg_FullNameAndLogo_Widescreen.png' }
    : { company: "Bob's Heating & Air Conditioning", logo: '../assets/BobsLogo-White.webp' };

  // C5/SQ-4: data-driven from Opp fields; falls back to constants when blank
  const lines = (raw, fb) => raw?.trim()
    ? raw.split('\n').map(l => l.trim()).filter(Boolean)
    : (fb || []).map((x, i) => (i+1) + '. ' + x);
  const bidIncludes  = lines(opp?.Bid_Includes__c,      BID_INCLUDES);
  const bidNotes     = lines(opp?.Bid_Notes__c,          BID_NOTES);
  const bidExcl      = lines(opp?.Bid_Exclusions__c,     BID_EXCLUSIONS);
  const bidPmt       = (opp?.Bid_Payment_Terms__c || '').trim() || BID_PAYMENT_TERMS;

  // Plan rows + project options. Included options (qty>0, not flagged) list as
  // name+qty under Bids Include; only "Add as option" lines are priced in the
  // Options section. (Jun 2026 — parity with the customer bid.)
  const rows = ofps.map(o => bidPlanRow(o));
  const allProjOpts = [];
  ofps.forEach(o => org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === o.Id)
    .forEach(p => allProjOpts.push({ planLabel: o.Plan_Number__c || o.Name, ...p })));
  const includedProjOpts = allProjOpts.filter(p => (Number(p.Qty__c)||0) > 0 && !p.Add_As_Option__c);
  const flaggedProjOpts  = allProjOpts.filter(p => p.Add_As_Option__c);
  // Group flagged options by item + price; list the applicable plans under each.
  const groupedOptions = (() => {
    const m = new Map();
    flaggedProjOpts.forEach(o => {
      const item = o.Item__c || o.Name || 'Option';
      const price = (Number(o.Qty__c)||0) > 0 ? bidOptionTotal(o) : (Number(o.Unit_Price__c)||0);
      const key = item + '|' + price;
      if (!m.has(key)) m.set(key, { item, price, plans: [] });
      m.get(key).plans.push(o.planLabel);
    });
    return Array.from(m.values()).sort((a, b) => a.item.localeCompare(b.item));
  })();

  const th = { fontSize: 10, fontWeight: 700, color: '#706e6b', letterSpacing: .3, textAlign: 'left', padding: '5px 8px', borderBottom: '2px solid #dddbda', whiteSpace: 'nowrap' };
  const td = (extra={}) => ({ padding: '6px 8px', borderBottom: '1px solid #f3f3f2', fontSize: 11, color: '#080707', verticalAlign: 'middle', ...extra });

  return (
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()} style={{ maxWidth: 920 }}>
        <div className="modal-head">
          <Icon sobj="Quote" size={22} />
          <span className="title">Builder PDF — KB Home Format</span>
          <span style={{ fontSize: 11, color: '#706e6b', fontStyle: 'italic', marginLeft: 8 }}>Boilerplate from Opportunity fields</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body" id="bid-builder-doc" style={{ padding: 24 }}>
          <div style={{ border: '1px solid #dddbda', borderRadius: 6, padding: 28, background: '#fff', fontFamily: 'Arial, sans-serif' }}>

            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid #032d60', paddingBottom: 14, marginBottom: 18 }}>
              <div>
                <img src={brand.logo} alt={brand.company} style={{ height: 46, display: 'block', marginBottom: 6 }} />
                <div style={{ fontSize: 20, fontWeight: 800, color: '#032d60' }}>{brand.company}</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#3e3e3c', marginTop: 2 }}>New Construction — Builder Bid</div>
              </div>
              <div style={{ textAlign: 'right', fontSize: 12, color: '#3e3e3c' }}>
                <div style={{ fontWeight: 700 }}>{acct?.Name}</div>
                <div>{[acct?.BillingCity, acct?.BillingState].filter(Boolean).join(', ')}</div>
                <div>Bid Date: {ofps[0]?.Bid_Date__c || new Date().toISOString().slice(0,10)}</div>
                <div>Estimator: {ofps[0]?.Estimator__c || 'Doug Quinn'}</div>
              </div>
            </div>

            {/* Plan table — KB Home columns */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#032d60', marginBottom: 8, textTransform: 'uppercase', letterSpacing: .4 }}>Plans</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                <thead>
                  <tr>
                    {['Plan','Revised','Sq Ft','Bid Hr','System','Outdoor Unit','Coil','Air-Handler','Furnace','Strip-Heat','Indoor Heads','Supply/Return','Price / Lot']
                      .map(h => <th key={h} style={{ ...th, textAlign: h.startsWith('P') && h !== 'Plan' ? 'right' : (h==='Price / Lot'?'right':'left') }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {/* R2-11: mirror the Bid Matrix grouping in the builder PDF — plan-level
                      columns rowSpan across one inner row per system, each with its own
                      equipment + a System tag (number · tonnage · type · location). */}
                  {rows.map((r, i) => {
                    const ofp = ofps[i];
                    const adj = adjMap && adjMap[ofp?.Id] != null ? adjMap[ofp.Id] : 0;
                    const price = Math.round((r.price||0) * (1 + adj/100) * 100) / 100;
                    const sysRows = r.systems.length ? r.systems : [null];
                    const span = sysRows.length;
                    const eq = { ...td(), fontFamily: 'monospace', fontSize: 10, verticalAlign: 'middle' };
                    return sysRows.map((s, si) => {
                      const first = si === 0;
                      const heads = s ? bidSystemHeadCodes(s) : [];
                      // CC-4: System column shows the free-text system Name (not the "S1 · meta" tag).
                      const sysName = s ? (s.Name || ('System ' + (s.System_Number__c || (si + 1)))) : '—';
                      return (
                        <tr key={r.plan + ':' + si} style={{ background: i%2===0?'#fafaf9':'#fff', borderTop: first ? '2px solid #d8d6d4' : '1px dashed #ededed' }}>
                          {first && <td rowSpan={span} style={{ ...td(), fontWeight: 700, verticalAlign: 'middle' }}>{r.plan}</td>}
                          {first && <td rowSpan={span} style={{ ...td(), verticalAlign: 'middle' }}>{ofp && ofp.LastModifiedDate ? String(ofp.LastModifiedDate).slice(0, 10) : '—'}</td>}
                          {first && <td rowSpan={span} style={{ ...td(), textAlign: 'right', verticalAlign: 'middle' }}>{r.sqft || '—'}</td>}
                          {first && <td rowSpan={span} style={{ ...td(), textAlign: 'right', verticalAlign: 'middle' }}>{r.hr}</td>}
                          <td style={{ ...td(), fontSize: 10, verticalAlign: 'middle' }}>{s ? <span style={{ fontWeight: 700 }}>{sysName}</span> : '—'}</td>
                          <td style={eq}>{s ? (s.Outdoor_Unit__c || '—') : '—'}</td>
                          <td style={eq}>{s ? (s.Coil__c || '—') : '—'}</td>
                          <td style={eq}>{s ? (s.Air_Handler__c || '—') : '—'}</td>
                          <td style={eq}>{s ? (s.Furnace__c || '—') : '—'}</td>
                          <td style={eq}>{s ? (s.Strip_Heat__c || '—') : '—'}</td>
                          <td style={eq}>{s ? (heads.length ? heads.join(' · ') : '—') : '—'}</td>
                          <td style={{ ...td(), textAlign: 'right', verticalAlign: 'middle' }}>{s ? ((Number(s.Supply_Count__c) || 0) + '/' + (Number(s.Return_Count__c) || 0)) : '—'}</td>
                          {first && <td rowSpan={span} style={{ ...td(), textAlign: 'right', fontWeight: 700, color: '#04844b', verticalAlign: 'middle' }}>{USD(price)}</td>}
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>

            {/* Bids Include + Notes */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, marginBottom: 16 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Bids Include</div>
                {bidIncludesLooksGenerated(opp?.Bid_Includes__c)
                  ? <div style={{ fontSize: 11, color: '#3e3e3c', lineHeight: 1.7 }}>{renderBidIncludesLines(bidIncludes)}</div>
                  : <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11, color: '#3e3e3c', lineHeight: 1.7 }}>
                      {bidIncludes.map((x, i) => <li key={i}>{x.replace(/^\d+\.\s*/, '')}</li>)}
                      {[...new Set(includedProjOpts.map(p => (p.Item__c || 'Option') + ((Number(p.Qty__c)||0) > 1 ? ' × ' + p.Qty__c : '')))].map((t, i) => <li key={'io' + i}>{t}</li>)}
                    </ul>}
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Notes</div>
                <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11, color: '#3e3e3c', lineHeight: 1.7 }}>
                  {bidNotes.map((x, i) => <li key={i}>{x.replace(/^\d+\.\s*/, '')}</li>)}
                </ul>
              </div>
            </div>

            {/* Options — grouped by item; applicable plans listed beneath each. */}
            {groupedOptions.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Options</div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                  <tbody>
                    {groupedOptions.map((g, i) => (
                      <tr key={i}>
                        <td style={td()}>
                          <div style={{ fontWeight: 600 }}>{g.item}</div>
                          <div style={{ fontSize: 10, color: '#706e6b' }}>Plans: {g.plans.join(', ')}</div>
                        </td>
                        <td style={{ ...td(), textAlign: 'right', verticalAlign: 'top' }}>ADD: {USD(g.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Exclusions */}
            {bidExcl.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Exclusions</div>
                <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11, color: '#3e3e3c', lineHeight: 1.7 }}>
                  {bidExcl.map((x, i) => <li key={i}>{x.replace(/^\d+\.\s*/, '')}</li>)}
                </ul>
              </div>
            )}

            {/* Payment Terms */}
            {bidPmt && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#032d60', marginBottom: 6 }}>Payment Terms</div>
                <div style={{ fontSize: 11, color: '#3e3e3c', lineHeight: 1.7 }}>{bidPmt}</div>
              </div>
            )}

            {/* Sign-off */}
            <div style={{ borderTop: '1px solid #dddbda', paddingTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
              <div style={{ fontSize: 11, color: '#706e6b' }}>
                <div>Pricing valid 30 days from bid date.</div>
                <div>Subject to final plan review and current code. Taxes and permits not included.</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ borderBottom: '1px solid #3e3e3c', width: 200, marginBottom: 4 }}></div>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#3e3e3c' }}>{ofps[0]?.Estimator__c || 'Doug Quinn'}</div>
                <div style={{ fontSize: 10, color: '#706e6b' }}>Authorized Representative</div>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Close</button>
                    <button className="btn primary" onClick={() => window.print()}>Print / Save PDF</button>
        </div>
      </div>
    </div>
  );
}

/* ----- C4/Q7 + FP data model: Floor Plan record — full bid UI from FP_System + FP_Project_Option children ----- */
function FloorPlanBidFPMode({ record }) {
  useOrg();
  const [, force] = React.useReducer(x => x + 1, 0);
  const [edits, setEdits] = React.useState({});
  const [sysEdits, setSysEdits] = React.useState({});   // staged system patches — written on Save only
  const [activeSysId, setActiveSysId] = React.useState(null);
  const fp = record;
  if (!fp?.Id) return null;

  const edit = (key, val) => setEdits(e => ({ ...e, [key]: val }));
  const merged = { ...fp, ...edits };
  const builder = fp.Builder_Account__c ? org.get('Account', fp.Builder_Account__c) : null;
  const systems = org.list('Floor_Plan_System__c', s => s.Floor_Plan__c === fp.Id)
    .sort((a, b) => (a.System_Number__c || 0) - (b.System_Number__c || 0));
  const changed = Object.keys(edits).length;
  const hasSysEdits = Object.values(sysEdits).some(p => Object.keys(p).length > 0);
  const r2 = (n) => Math.round(n * 100) / 100;

  const cur = systems.find(s => s.Id === activeSysId) || systems[0] || null;
  const mergedCur = cur ? { ...cur, ...(sysEdits[cur.Id] || {}) } : null;
  const handleSysPatch = (patch) => {
    if (!cur) return;
    setSysEdits(p => ({ ...p, [cur.Id]: { ...(p[cur.Id] || {}), ...patch } }));
    force();
  };

  // Multi-system support on the Floor Plan template. Mirrors the Opportunity
  // bid's addSystem/removeSystem, but writes to Floor_Plan_System__c children
  // of this master plan. A Floor Plan can carry up to 10 systems.
  const addSystem = () => {
    if (systems.length >= 10) { pushToast({ msg: 'Max 10 systems per plan', kind: 'warn' }); return; }
    const n = (systems.reduce((m, s) => Math.max(m, s.System_Number__c || 0), 0) || 0) + 1;
    const rec = org.create('Floor_Plan_System__c', {
      Name: 'System - ' + n, Floor_Plan__c: fp.Id, System_Number__c: n, Tonnage__c: 3.0,
      Air_Handler_Location__c: 'Main floor mechanical room', Fuel_Source__c: 'Electric', Equipment_Brand__c: 'Bryant',
      Equipment_Type__c: 'Heat Pump/Air Handler/Strip Heat', Qty__c: 1, Equip_Markup_Pct__c: 70, Labor_Markup_Pct__c: 70,
      Pricing_Type__c: 'equip_labor', Thermostat__c: 'Honeywell Lyric T-6', Filter__c: '16x25x4 media',
      Lineset_Parts__c: 650, Lineset_Qty__c: 1, Misc_Parts__c: 435, Misc_Qty__c: 1,
      Supply_Count__c: 0, Supply_Unit__c: 0, Return_Count__c: 0, Return_Unit__c: 0, Labor_Hours__c: 4, Labor_Rate__c: 95,
    });
    setActiveSysId(rec.Id); force();
    pushToast({ msg: 'System ' + n + ' added.', kind: 'success' });
  };
  const removeSystem = (s) => {
    if (!s) return;
    if (!window.confirm('Remove System ' + (s.System_Number__c || '') + ' from this Floor Plan? This cannot be undone.')) return;
    org.delete('Floor_Plan_System__c', s.Id);
    if (activeSysId === s.Id) setActiveSysId(null);
    setSysEdits(p => { const next = { ...p }; delete next[s.Id]; return next; });
    force();
    pushToast({ msg: 'System removed.', kind: 'info' });
  };

  // Live totals — use staged values for the active system
  let equipT = 0, laborT = 0, optsT = 0;
  systems.map(s => s.Id === cur?.Id ? mergedCur : s).filter(Boolean).forEach(s => {
    const qty = Number(s.Qty__c) || 1;
    const eqBase = (Number(s.Equip_Cost__c) || 0) * qty;
    equipT += eqBase + r2(eqBase * (Number(s.Equip_Markup_Pct__c) || 0) / 100);
    const lBase = (Number(s.Labor_Hours__c) || 0) * (Number(s.Labor_Rate__c) || 0) * qty
      + (Number(s.Lineset_Parts__c) || 0) * qty + (Number(s.Misc_Parts__c) || 0) * qty;
    laborT += lBase + r2(lBase * (Number(s.Labor_Markup_Pct__c) || 0) / 100)
      + ((Number(s.Supply_Count__c)||0)*(Number(s.Supply_Unit__c)||0)
        + (Number(s.Return_Count__c)||0)*(Number(s.Return_Unit__c)||0)) * qty;
  });
  org.list('Floor_Plan_Project_Option__c', p => p.Floor_Plan__c === fp.Id)
    .forEach(p => { optsT += (Number(p.Qty__c)||0) * (Number(p.Unit_Price__c)||0); });
  const grandT = r2(equipT + laborT + optsT);

  const save = () => {
    if (!changed && !hasSysEdits) { pushToast({ msg: 'No changes to save.', kind: 'info' }); return; }
    if (changed) org.update('Floor_Plan__c', fp.Id, edits);
    Object.entries(sysEdits).forEach(([sysId, patch]) => {
      if (Object.keys(patch).length) org.update('Floor_Plan_System__c', sysId, patch);
    });
    setEdits({});
    setSysEdits({});
    force();
    pushToast({ msg: 'Floor Plan saved.', kind: 'success' });
  };

  const fc = (label, node) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ fontSize: 11, fontWeight: 600, color: '#3e3e3c' }}>{label}</span>
      {node}
    </div>
  );

  return (
    <div>
      {/* Plan details + Save */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header">
          <Icon sobj="Floor_Plan__c" size={20} />
          <span className="title">Floor Plan</span>
          <span className="count">{merged.Plan_Number__c || merged.Name}{builder ? ' · ' + builder.Name : ''}</span>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            {(!!changed || hasSysEdits) && <span style={{ fontSize: 11, color: '#c96900', fontStyle: 'italic' }}>Unsaved changes</span>}
            <button className="btn primary" onClick={save}>Save</button>
          </div>
        </div>
        <div style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}>
          {fc('Plan Name',          <BidText value={merged.Name || ''} onChange={v => edit('Name', v)} />)}
          {fc('Plan Number',        <BidText value={merged.Plan_Number__c || ''} onChange={v => edit('Plan_Number__c', v)} />)}
          {fc('Square Footage',     <BidNum  value={merged.Square_Footage__c} step={10} onChange={v => edit('Square_Footage__c', Number(v))} />)}
          {fc('Stories',            <BidNum  value={merged.Stories__c || 1} min={1} onChange={v => edit('Stories__c', Number(v))} />)}
          {fc('Bedrooms',           <BidNum  value={merged.Bedrooms__c || 0} min={0} onChange={v => edit('Bedrooms__c', Number(v))} />)}
          {fc('Primary System Type',<BidSelect value={merged.Primary_System_Type__c || 'Heat Pump + Air Handler'}
            options={bidPick('Floor_Plan__c', 'Primary_System_Type__c', ['Heat Pump + Air Handler','Gas Furnace + AC','Heat Pump + Strip Heat','Ductless Mini-Split'])}
            onChange={v => edit('Primary_System_Type__c', v)} />)}
          {fc('Code Year',  <BidSelect value={merged.Code_Year__c || '2021'} options={bidPick('Floor_Plan__c', 'Code_Year__c', ['2018','2021','2024'])} onChange={v => edit('Code_Year__c', v)} />)}
          {fc('Status',     <BidSelect value={merged.Status__c || 'Active'} options={bidPick('Floor_Plan__c', 'Status__c', ['Active','Draft','Archived'])} onChange={v => edit('Status__c', v)} />)}
        </div>
      </div>

      {/* System selector + add — multi-system support on the Floor Plan template */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
        {systems.map(s => (
          <button key={s.Id} onClick={() => setActiveSysId(s.Id)}
            className={'btn btn-sm' + (s.Id === (cur && cur.Id) ? ' primary' : '')}>
            {s.Name || ('System ' + (s.System_Number__c || '?'))}
          </button>
        ))}
        <button className="btn btn-sm" onClick={addSystem} disabled={systems.length >= 10}
          style={{ marginLeft: systems.length ? 4 : 0 }}
          title={systems.length >= 10 ? 'Max 10 systems per plan' : 'Add another HVAC system to this plan'}>
          + Add System
        </button>
      </div>

      {/* System card — onPatch stages edits; nothing writes until Save is pressed */}
      {mergedCur ? (
        <div className="tile" style={{ marginBottom: 12 }}>
          <div className="tile-header">
            <span className="title">System {mergedCur.System_Number__c || 1}</span>
            <span className="count">{mergedCur.Equipment_Brand__c} · {mergedCur.Equipment_Type__c} · {mergedCur.Tonnage__c}T</span>
            {sysEdits[cur.Id] && Object.keys(sysEdits[cur.Id]).length > 0 && (
              <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 700, color: '#c96900', background: '#fff3e0', borderRadius: 10, padding: '1px 8px' }}>unsaved</span>
            )}
            {systems.length > 1 && (
              <button className="btn btn-sm" onClick={() => removeSystem(cur)}
                style={{ marginLeft: 'auto', color: '#c23934' }}>Remove System</button>
            )}
          </div>
          <div style={{ padding: 14 }}>
            <BidSystemCard key={mergedCur.Id} system={mergedCur}
              buildingType={merged.Building_Type__c || 'Production Single Family'}
              onChanged={force} sobj="Floor_Plan_System__c"
              onPatch={handleSysPatch} editableSlots={true} />
          </div>
        </div>
      ) : (
        <div className="tile" style={{ marginBottom: 12 }}>
          <div style={{ padding: '20px 16px', color: '#706e6b', fontStyle: 'italic' }}>
            No systems configured yet. Click <strong>+ Add System</strong> above to configure the first HVAC system for this plan, or use “Save to Builder” on an Opportunity bid to populate.
          </div>
        </div>
      )}

      {/* Project-Level Options — saves to Floor_Plan_Project_Option__c */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header">
          <span className="title">Project-Level Options</span>
          <span className="count">six groups · once per plan</span>
        </div>
        <div style={{ padding: 12 }}>
          <BidProjectOptions ofp={fp} onChanged={force}
            optionSobj="Floor_Plan_Project_Option__c" parentField="Floor_Plan__c" />
        </div>
      </div>

      {/* Live Totals */}
      <div className="tile">
        <div className="tile-header">
          <span className="title">Live Totals</span>
          <span className="count">per plan · system + options</span>
        </div>
        <div style={{ padding: '14px 16px', display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 16 }}>
          {[['EQUIPMENT', r2(equipT)], ['LABOR + SUPPLIES', r2(laborT)], ['OPTIONS', r2(optsT)], ['TOTAL / PLAN', grandT]].map(([l, v]) => (
            <div key={l}>
              <div style={{ fontSize: 11, color: '#706e6b', fontWeight: 600, letterSpacing: .3 }}>{l}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: l === 'TOTAL / PLAN' ? '#04844b' : '#032d60' }}>{USD(v)}</div>
            </div>
          ))}
          {/* DM-5: plan-level Total Install Hours (Σ systems' labor + venting, counted once). */}
          {(() => { const ih = bidPlanTotalInstallHours(fp.Id, (typeof bidFamilyFor === 'function' ? bidFamilyFor('Floor_Plan__c') : null)); return (
            <div>
              <div style={{ fontSize: 11, color: '#706e6b', fontWeight: 600, letterSpacing: .3 }}>TOTAL INSTALL HOURS</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#0a6b3b' }} title={'Σ systems’ labor ' + ih.labor + ' hr + venting ' + ih.vent + ' hr — plan-level (venting counted once)'}>{ih.total} hrs</div>
            </div>
          ); })()}
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   Add Plan — screen 1 of the new-plan modal flow.
   Radio: "Use Builder Floor Plan Template" / "Start from scratch".
   Template dropdown = ALL active master plans on the builder
   account (persistent — using one never removes it from the
   list, per Bobby: they're templates). Continue stamps a
   Status__c='Draft' OFP (+ children when a template is chosen)
   and hands off to the editor (screen 2).
   ============================================================ */
function AddPlanModal({ oppId, onClose, onContinue }) {
  useOrg();
  const opp = org.get('Opportunity', oppId);
  const accId = opp && opp.AccountId;
  const acct = accId ? org.get('Account', accId) : null;
  const templates = accId
    ? org.list('Floor_Plan__c', p => p.Builder_Account__c === accId && p.Status__c === 'Active')
        .sort((a, b) => String(a.Plan_Number__c || a.Name).localeCompare(String(b.Plan_Number__c || b.Name)))
    : [];
  // Sibling floor plans already built on THIS opportunity (e.g. a gas Option 1)
  // — offered as templates too so a gas/electric variant can be cloned without
  // promoting it to a builder master plan.
  // A4 (Bobby): hide opportunity plans that are just unmodified copies of an
  // account plan (same Plan number) — those are already offered under "Builder
  // account plans". Only CUSTOMIZED opp plans (e.g. 1740.1) appear here.
  const _normPlan = v => String(v || '').trim().toLowerCase();
  const _acctPlanNums = new Set(templates.map(t => _normPlan(t.Plan_Number__c || t.Name)));
  const siblingOfps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId && o.Status__c !== 'Draft')
    .filter(o => !_acctPlanNums.has(_normPlan(o.Plan_Number__c || o.Name)))
    .sort((a, b) => String(a.Plan_Number__c || a.Name).localeCompare(String(b.Plan_Number__c || b.Name)));
  const [mode, setMode] = React.useState('');           // '' | 'template' | 'scratch'
  const [templateId, setTemplateId] = React.useState('');
  const canContinue = mode === 'scratch' || (mode === 'template' && !!templateId);

  // DM-8: WH Fan Flow Hood Test is defaulted ON for every newly-created plan (qty 1) —
  // unless the plan already has it or already carries an ERV system (ERV and the WH test are
  // the two mutually-exclusive whole-house ventilation methods; applyFanRules also zeroes the
  // WH test if an ERV is later selected). Skipped on sibling-clone (that copies intentionally).
  const ensureDefaultWhTest = (ofpId) => {
    const opts = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofpId);
    const hasWh = opts.some(p => p.Item__c === 'WH Fan Flow Hood Test');
    const ERV_SYS = ['Broan B150E75NT ERV System', 'Broan BLP150E75NSHWF ERV System', 'Panasonic FV-10VE2 ERV System', 'Panasonic FV-O6VE1 Spot ERV'];
    const hasErv = opts.some(p => ERV_SYS.includes(p.Item__c) && (Number(p.Qty__c) || 0) > 0);
    if (!hasWh && !hasErv) {
      org.create('Opp_FP_Project_Option__c', { Name: 'WH Fan Flow Hood Test', Opportunity_Floor_Plan__c: ofpId, Option_Group__c: 'Fans', Item__c: 'WH Fan Flow Hood Test', Pricing_Type__c: 'fixed', Is_Custom__c: false, Qty__c: 1, Unit_Price__c: 25, List_Price__c: 25, Line_Total__c: 25 });
    }
  };
  const instantiate = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (mode === 'template') {
      const [src, srcId] = String(templateId).split(':');
      // (a) Clone from a sibling Opportunity floor plan on this same opportunity
      // (gas vs. electric variant) — copy systems + options into a new Draft OFP.
      if (src === 'ofp') {
        const srcOfp = org.get('Opportunity_Floor_Plan__c', srcId);
        if (!srcOfp) return null;
        const { Id: _i, CreatedDate: _c, LastModifiedDate: _l, ...ofpFields } = srcOfp;
        const ofp = org.create('Opportunity_Floor_Plan__c', {
          ...ofpFields, Opportunity__c: oppId,
          Name: (srcOfp.Plan_Number__c || srcOfp.Name || 'Plan') + ' (copy)',
          Plan_Number__c: '', Bid_Date__c: today, Status__c: 'Draft',
        });
        org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === srcId).forEach(s => {
          const { Id: srcSysId, Opportunity_Floor_Plan__c: _r, ...sFields } = s;
          const newSys = org.create('Opp_FP_System__c', { ...sFields, Opportunity_Floor_Plan__c: ofp.Id });
          org.list('Opp_FP_System_Option__c', o => o.Opp_FP_System__c === srcSysId).forEach(o => {
            const { Id: _o, Opp_FP_System__c: _sr, Opportunity_Floor_Plan__c: _or, ...oF } = o;
            org.create('Opp_FP_System_Option__c', { ...oF, Opp_FP_System__c: newSys.Id, Opportunity_Floor_Plan__c: ofp.Id });
          });
        });
        org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === srcId).forEach(p => {
          const { Id: _p, Opportunity_Floor_Plan__c: _r, ...pF } = p;
          org.create('Opp_FP_Project_Option__c', { ...pF, Opportunity_Floor_Plan__c: ofp.Id });
        });
        recalcBidOfp(ofp.Id);
        return ofp.Id;
      }
      // (b) Start from a builder-account master Floor Plan template.
      const fpId = src === 'fp' ? srcId : templateId;
      const fp = org.get('Floor_Plan__c', fpId);
      if (!fp) return null;
      const snap = typeof snapshotFpToOfp === 'function' ? snapshotFpToOfp(fpId) : {};
      const ofp = org.create('Opportunity_Floor_Plan__c', {
        Name: (fp.Name || 'Plan') + ' — ' + (opp.Name || 'Opportunity'),
        Opportunity__c: oppId, Floor_Plan__c: fpId, Plan_Number__c: fp.Plan_Number__c || '',
        Square_Footage__c: fp.Square_Footage__c || 0, Building_Type__c: 'Production Single Family',
        Estimator__c: 'Doug Quinn', Bid_Date__c: today, ...(snap || {}),
        Status__c: 'Draft',                       // draft until the user presses Save in the editor
      });
      // Inherit systems + options from the master template (it is never mutated)
      const fpSystems = org.list('Floor_Plan_System__c', s => s.Floor_Plan__c === fpId);
      if (fpSystems.length > 0) {
        fpSystems.forEach(s => {
          const { Id: srcSysId, Floor_Plan__c: _fpRef, ...sFields } = s;
          const newSys = org.create('Opp_FP_System__c', { ...sFields, Opportunity_Floor_Plan__c: ofp.Id });
          // R6: prefill the editable component slots from the bundle when the
          // template system carries a bundle (Equipment_Selection__c) but no
          // component-product lookups, so the exploded slots aren't blank.
          if (newSys.Equipment_Selection__c) {
            const _roleToLookup = { 'Outdoor Unit': 'Outdoor_Unit_Product__c', 'Air Handler': 'Air_Handler_Product__c', 'Coil': 'Coil_Product__c', 'Furnace': 'Furnace_Product__c', 'Strip Heat': 'Strip_Heat_Product__c', 'Thermostat': 'Thermostat_Product__c', 'Filter': 'Filter_Product__c' };
            const slotPatch = {};
            org.list('Bundle_Component__c', b => b.Bundle_Product__c === newSys.Equipment_Selection__c).forEach(b => {
              const f = _roleToLookup[b.Component_Role__c];
              if (f && !newSys[f]) slotPatch[f] = b.Component_Product__c;
            });
            if (Object.keys(slotPatch).length) org.update('Opp_FP_System__c', newSys.Id, slotPatch);
          }
          // Mirror this template system's options → Opp_FP_System_Option__c
          // children of the freshly-created OFP system. Parity with the
          // project-option copy below; the system-option object now exists, so
          // these survive as real records instead of being lost on instantiate.
          org.list('Floor_Plan_System_Option__c', o => o.Floor_Plan_System__c === srcSysId).forEach(o => {
            const { Id: _oid, Floor_Plan_System__c: _sRef, Floor_Plan__c: _ofRef, ...oFields } = o;
            org.create('Opp_FP_System_Option__c', { ...oFields, Opp_FP_System__c: newSys.Id, Opportunity_Floor_Plan__c: ofp.Id });
          });
        });
        org.list('Floor_Plan_Project_Option__c', p => p.Floor_Plan__c === fpId).forEach(p => {
          const { Id: _id, Floor_Plan__c: _fpRef, ...pFields } = p;
          org.create('Opp_FP_Project_Option__c', { ...pFields, Opportunity_Floor_Plan__c: ofp.Id });
        });
      } else {
        org.create('Opp_FP_System__c', bidDefaultSystemFields(ofp.Id, 1));
      }
      // DM-8 note: a template-spawned OFP must be an EXACT mirror of its Floor Plan
      // (ofpModifiedFromTemplate compares option counts), so we do NOT inject the default
      // WH Fan Flow Hood Test here — injecting it made an unedited plan look "modified" and
      // blocked save. The WH-test default lives on the scratch path (below) and, for
      // template-spawned plans, belongs on the Floor Plan templates themselves (seed).
      recalcBidOfp(ofp.Id);
      return ofp.Id;
    }
    // Start from scratch — everything blank; user builds the plan in the editor.
    const ofp = org.create('Opportunity_Floor_Plan__c', {
      Name: '', Opportunity__c: oppId, Plan_Number__c: '', Square_Footage__c: 0,
      Status__c: 'Draft', Building_Type__c: 'Production Single Family',
      Estimator__c: 'Doug Quinn', Bid_Date__c: today,
    });
    ensureDefaultWhTest(ofp.Id);   // DM-8: default WH Fan Flow Hood Test on
    return ofp.Id;
  };

  const go = () => {
    if (!canContinue) return;
    const ofpId = instantiate();
    if (ofpId) onContinue(ofpId);
  };

  const radioRow = (value, label, sub) => (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', border: '1px solid ' + (mode === value ? '#1b96ff' : '#dddbda'), background: mode === value ? '#eef6ff' : '#fff', borderRadius: 6, cursor: 'pointer', marginBottom: 8 }}>
      <input type="radio" name="addplan-mode" checked={mode === value} onChange={() => setMode(value)} style={{ marginTop: 3 }} />
      <span>
        <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#080707' }}>{label}</span>
        <span style={{ display: 'block', fontSize: 11.5, color: '#706e6b', marginTop: 2 }}>{sub}</span>
      </span>
    </label>
  );

  return (
    <div className="modal-back">
      <div className="modal" onClick={e => e.stopPropagation()} style={{ minWidth: 540 }}>
        <div className="modal-head"><Icon sobj="Opportunity_Floor_Plan__c" size={22} /><span className="title">Add Plan</span><button className="modal-close" onClick={onClose}>×</button></div>
        <div className="modal-body">
          {radioRow('template', 'Start with a floor plan template',
            'Reuse one of ' + (acct ? acct.Name + '’s' : 'the builder’s') + ' master plans, or clone another plan already on this opportunity (e.g. a gas vs. electric option). The source is never changed.')}
          {mode === 'template' && (
            <div style={{ margin: '0 0 10px 30px' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#3e3e3c', marginBottom: 3 }}>Floor Plan Template</div>
              <select value={templateId} onChange={e => setTemplateId(e.target.value)} disabled={mode !== 'template'}
                style={{ ...bidInputStyle, width: '100%' }}>
                <option value="">--Select a floor plan--</option>
                {templates.length > 0 && (
                  <optgroup label="Builder account plans">
                    {templates.map(p => (
                      <option key={p.Id} value={'fp:' + p.Id}>
                        {(p.Plan_Number__c ? p.Plan_Number__c + ' · ' : '') + p.Name + ' · ' + (p.Square_Footage__c || '?') + ' sf'}
                      </option>
                    ))}
                  </optgroup>
                )}
                {siblingOfps.length > 0 && (
                  <optgroup label="This opportunity's custom plans">
                    {siblingOfps.map(o => (
                      <option key={o.Id} value={'ofp:' + o.Id}>
                        {(o.Plan_Number__c ? o.Plan_Number__c + ' · ' : '') + (o.Name || 'Plan') + ' · ' + (o.Square_Footage__c || '?') + ' sf'}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {templates.length === 0 && siblingOfps.length === 0 && <div style={{ fontSize: 11, color: '#c23934', marginTop: 4 }}>No reusable floor plans yet — start from scratch instead.</div>}
            </div>
          )}
          {radioRow('scratch', 'Start from scratch',
            'Begin with a blank plan and build it up — name, systems, supplies, and options. Nothing is added to the Bid Matrix until you press Save.')}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={go} disabled={!canContinue}>Continue</button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   BidPlanEditor — screen 2: the full plan editor, in a modal.
   Used for BOTH editing an existing OFP (plan-name link in the
   Bid Matrix) and finishing a new draft from Add Plan. Also
   rendered inline (no modal chrome) on the OFP record page.
   Save = validate identifier → persist field edits → promote
   Draft → Planned → recalc → Bid Matrix updates. The Bid Matrix
   never live-updates while typing (C28/C29).
   ============================================================ */
function BidPlanEditor({ oppId, ofpId, isDraft, inline, onClose, onSaved, planSobj }) {
  useOrg();
  const fam = bidFamilyFor(planSobj || 'Opportunity_Floor_Plan__c');   // WOFP-2: object family
  const isWofp = fam.isWofp;
  const [, force] = React.useReducer(x => x + 1, 0);
  const [draft, setDraft] = React.useState({});
  const [err, setErr] = React.useState('');
  const [errSeq, setErrSeq] = React.useState(0);   // bumped on every failed save so the scroll-to-error fires each time, not only on the first error
  const [activeSysId, setActiveSysId] = React.useState(null);
  const [saveToBuilderConfirm, setSaveToBuilderConfirm] = React.useState(false);
  const [saveToBuilderLink, setSaveToBuilderLink] = React.useState(null);
  const sessRef = React.useRef(null);       // WOFP-2: the save-on-Save edit session
  const touchedRef = React.useRef(false);   // any edit made this session (scalar or child)
  const errRef = React.useRef(null);
  const flagErr = (m) => { setErr(m); setErrSeq(n => n + 1); };
  React.useEffect(() => {
    if (err && errRef.current) errRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [errSeq]); // eslint-disable-line

  // WOFP-2 — save-on-Save: snapshot the plan subtree on open. Child edits still run
  // live, but the WOFP WOLI-regen is deferred until commit() on Save; unmount without a
  // commit rolls the snapshot back. Skipped for never-saved OFP drafts (Cancel discards
  // the whole draft via bidDeleteOfpCascade instead).
  React.useEffect(() => {
    if (isDraft) return undefined;
    const s = makeBidEditSession(fam.planObj, ofpId);
    s.begin(); sessRef.current = s;
    // On unmount, finish() (clear the regen-deferral flag, keep live edits) — NOT
    // rollback. Rollback is reserved for an explicit Cancel; using it here would let a
    // tab-switch, re-render, or rejected save silently discard the user's edits (an OFP
    // regression, since the inline OFP editor has always persisted child edits live).
    return () => { if (sessRef.current) { sessRef.current.finish(); sessRef.current = null; } };
  }, [ofpId]); // eslint-disable-line

  const active = org.get(fam.planObj, ofpId);
  let opp = null, wo = null, acct = null;
  if (isWofp) {
    wo = (active && active.Work_Order__c) ? org.get('WorkOrder', active.Work_Order__c) : null;
    acct = (wo && wo.AccountId) ? org.get('Account', wo.AccountId) : null;
  } else {
    opp = org.get('Opportunity', oppId);
    acct = opp && org.get('Account', opp.AccountId);
  }
  if (!active || (!isWofp && !opp)) return null;

  const view = { ...active, ...draft };
  const dirty = Object.keys(draft).length > 0;
  const setOfp = (patch) => { touchedRef.current = true; setDraft(d => ({ ...d, ...patch })); if (err) setErr(''); };
  const markTouched = () => { touchedRef.current = true; force(); };
  const systems = org.list(fam.systemObj, s => s[fam.sysParent] === ofpId)
    .sort((a, b) => (a.System_Number__c || 0) - (b.System_Number__c || 0));
  const totals = computeBidTotals(ofpId, view.Trip_Charge__c, fam);
  const installHrs = bidPlanTotalInstallHours(ofpId, fam);   // DM-5: plan-level Total Install Hours (Σ systems' labor + venting, counted once)
  const ident = String(view.Plan_Number__c || view.Name || '').trim();

  const addSystem = () => {
    if (systems.length >= 10) { pushToast({ msg: 'Max 10 systems per plan', kind: 'warn' }); return; }
    const n = (systems.reduce((m, s) => Math.max(m, s.System_Number__c || 0), 0) || 0) + 1;
    const rec = org.create(fam.systemObj, bidDefaultSystemFields(ofpId, n, fam));
    touchedRef.current = true; recalcBidOfp(ofpId, fam); setActiveSysId(rec.Id); force();
  };
  const removeSystem = (s) => { org.delete(fam.systemObj, s.Id); if (activeSysId === s.Id) setActiveSysId(null); touchedRef.current = true; recalcBidOfp(ofpId, fam); force(); };

  // C3/Q5: promote OFP → new master Floor Plan on the builder (never overwrites)
  const promoteToBuilder = () => {
    if (!acct) return;
    const sysCfg = systems[0] || {};
    const fp = org.create('Floor_Plan__c', {
      Name: (view.Plan_Number__c || 'Plan') + ' — ' + (acct.Name || 'Builder') + ' (promoted)',
      Builder_Account__c: acct.Id, Plan_Number__c: view.Plan_Number__c || '',
      Square_Footage__c: view.Square_Footage__c || 0,
      Primary_System_Type__c: sysCfg.Fuel_Source__c === 'Gas' ? 'Gas Furnace + AC' : 'Heat Pump + Air Handler',
      Code_Year__c: opp.Code_Year__c || '2021', Status__c: 'Active', OwnerId: opp.OwnerId,
    });
    systems.forEach((s, i) => {
      const { Id: _id, Opportunity_Floor_Plan__c: _ofpRef, ...sFields } = s;
      org.create('Floor_Plan_System__c', { ...sFields, Floor_Plan__c: fp.Id, System_Number__c: i + 1 });
    });
    org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofpId).forEach(p => {
      const { Id: _id, Opportunity_Floor_Plan__c: _ref, ...pFields } = p;
      org.create('Floor_Plan_Project_Option__c', { ...pFields, Floor_Plan__c: fp.Id });
    });
    setSaveToBuilderLink(fp.Id); setSaveToBuilderConfirm(false);
    pushToast({ msg: 'Floor Plan "' + fp.Name + '" created on ' + acct.Name + ' with ' + systems.length + ' system' + (systems.length !== 1 ? 's' : '') + '. Existing plans never overwritten.', kind: 'success' });
    force();
  };

  // Detect whether a template-derived OFP has been modified from its source
  // master Floor Plan. Excludes the R6 auto-prefilled component lookups (Outdoor/
  // AH/Coil/Furnace/Strip) to avoid false positives at instantiate; compares the
  // meaningful config (type/brand/fuel/bundle/heads/labor/supplies + options + sqft).
  const ofpModifiedFromTemplate = (fpId) => {
    const fp = fpId ? org.get('Floor_Plan__c', fpId) : null;
    if (!fp) return false;
    const num = v => Number(v) || 0;
    // OFP-level
    if (num(view.Square_Footage__c) !== num(fp.Square_Footage__c)) return true;
    const tcO = view.Trip_Charge__c != null ? num(view.Trip_Charge__c) : 170;
    const tcT = fp.Trip_Charge__c != null ? num(fp.Trip_Charge__c) : 170;
    if (tcO !== tcT) return true;
    // Systems — COMPREHENSIVE key over every editable input: equipment selection,
    // location, qty, markups, the full supplies/returns/labor build-up, and ductless
    // heads. Excludes the R6-prefilled component lookups, snapshot text, and AHRI
    // (all derive from the bundle, so they'd false-positive at instantiate).
    const oSys = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === ofpId);
    const tSys = org.list('Floor_Plan_System__c', s => s.Floor_Plan__c === fpId);
    if (oSys.length !== tSys.length) return true;
    const sysKey = s => [s.Equipment_Type__c, s.Equipment_Brand__c, s.Fuel_Source__c, s.Equipment_Selection__c, s.Air_Handler_Location__c, (s.Air_Handler_Location_Custom__c || ''),
      num(s.Tonnage__c), num(s.Qty__c), num(s.Equip_Markup_Pct__c), num(s.Labor_Markup_Pct__c),
      num(s.Lineset_Qty__c), num(s.Lineset_Parts__c), num(s.Misc_Qty__c), num(s.Misc_Parts__c),
      num(s.Supply_Count__c), num(s.Supply_Unit__c), num(s.Return_Count__c), num(s.Return_Unit__c),
      num(s.Labor_Hours__c), num(s.Labor_Rate__c), num(s.Ductless_Head_Count__c),
      s.Head_1_Product__c || '', s.Head_2_Product__c || '', s.Head_3_Product__c || '', s.Head_4_Product__c || '', s.Head_5_Product__c || '',
      s.Head_1_Location__c || '', s.Head_2_Location__c || '', s.Head_3_Location__c || '', s.Head_4_Location__c || '', s.Head_5_Location__c || ''].join('|');
    if (oSys.map(sysKey).sort().join('#') !== tSys.map(sysKey).sort().join('#')) return true;
    // Project options
    const oOpt = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofpId);
    const tOpt = org.list('Floor_Plan_Project_Option__c', p => p.Floor_Plan__c === fpId);
    if (oOpt.length !== tOpt.length) return true;
    const ok = p => [p.Option_Group__c, p.Item__c, num(p.Qty__c), num(p.Unit_Price__c), !!p.Add_As_Option__c].join('|');
    if (oOpt.map(ok).sort().join('#') !== tOpt.map(ok).sort().join('#')) return true;
    return false;
  };

  // FIX-10: WOFP ↔ Source OFP divergence check — the WOFP analog of
  // ofpModifiedFromTemplate. Same "meaningful config" comparison (sqft + the full
  // systems key + project options), reading the WOFP's own WO_FP_* children against
  // the Source OFP's Opp_FP_* children. Deliberately EXCLUDES trivial per-lot fields:
  // Trip Charge and Attention do NOT count as divergence (per Matt) — only substantive
  // plan changes (systems, options, sqft) trigger the rename requirement.
  const wofpModifiedFromOfp = (srcOfpId) => {
    const src = srcOfpId ? org.get('Opportunity_Floor_Plan__c', srcOfpId) : null;
    if (!src) return false;
    const num = v => Number(v) || 0;
    if (num(view.Square_Footage__c) !== num(src.Square_Footage__c)) return true;
    const wSys = org.list('WO_FP_System__c', s => s.WorkOrder_Floor_Plan__c === ofpId);
    const sSys = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === srcOfpId);
    if (wSys.length !== sSys.length) return true;
    const sysKey = s => [s.Equipment_Type__c, s.Equipment_Brand__c, s.Fuel_Source__c, s.Equipment_Selection__c, s.Air_Handler_Location__c, (s.Air_Handler_Location_Custom__c || ''),
      num(s.Tonnage__c), num(s.Qty__c), num(s.Equip_Markup_Pct__c), num(s.Labor_Markup_Pct__c),
      num(s.Lineset_Qty__c), num(s.Lineset_Parts__c), num(s.Misc_Qty__c), num(s.Misc_Parts__c),
      num(s.Supply_Count__c), num(s.Supply_Unit__c), num(s.Return_Count__c), num(s.Return_Unit__c),
      num(s.Labor_Hours__c), num(s.Labor_Rate__c), num(s.Ductless_Head_Count__c),
      s.Head_1_Product__c || '', s.Head_2_Product__c || '', s.Head_3_Product__c || '', s.Head_4_Product__c || '', s.Head_5_Product__c || '',
      s.Head_1_Location__c || '', s.Head_2_Location__c || '', s.Head_3_Location__c || '', s.Head_4_Location__c || '', s.Head_5_Location__c || ''].join('|');
    if (wSys.map(sysKey).sort().join('#') !== sSys.map(sysKey).sort().join('#')) return true;
    const wOpt = org.list('WO_FP_Project_Option__c', p => p.WorkOrder_Floor_Plan__c === ofpId);
    const sOpt = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === srcOfpId);
    if (wOpt.length !== sOpt.length) return true;
    const ok = p => [p.Option_Group__c, p.Item__c, num(p.Qty__c), num(p.Unit_Price__c), !!p.Add_As_Option__c].join('|');
    if (wOpt.map(ok).sort().join('#') !== sOpt.map(ok).sort().join('#')) return true;
    return false;
  };

  // Save — identifier required + duplicate validation (never trips on itself)
  const save = () => {
    if (!String(view.Plan_Number__c || '').trim()) {
      flagErr('Plan identifier is required. Enter a Plan number before saving.');
      return;
    }
    // FIX-2: WOFP lock — if any work order line item is Installed, the plan is locked.
    // Show an explicit validation error on Save (NOT a hidden Save button); no changes commit.
    if (isWofp && wo && wo.Id && typeof window !== 'undefined' && window.__WOFP__ && typeof window.__WOFP__.gateReason === 'function') {
      const _reason = window.__WOFP__.gateReason(wo.Id);
      if (_reason) { flagErr('This Work Order Floor Plan is locked — ' + _reason + '. Changes to the plan can’t be saved once installation has started.'); return; }
    }
    // FIX-10: WOFP rename rule (mirror of the OFP rule below). If the WOFP name still
    // matches its Source OFP's Plan number AND the plan has diverged from that OFP
    // (systems / options / sqft — NOT Attention / Trip Charge), require a new Plan number.
    if (isWofp) {
      const _srcOfp = view.Source_Opportunity_Floor_Plan__c ? org.get('Opportunity_Floor_Plan__c', view.Source_Opportunity_Floor_Plan__c) : null;
      if (_srcOfp) {
        const _same = String(view.Plan_Number__c || '').trim().toLowerCase() === String(_srcOfp.Plan_Number__c || '').trim().toLowerCase();
        if (_same && wofpModifiedFromOfp(view.Source_Opportunity_Floor_Plan__c)) {
          flagErr('This work order floor plan started from "' + (_srcOfp.Plan_Number__c || _srcOfp.Name) + '" and has been modified beyond that plan, so it no longer matches it. Give it a new Plan number (e.g. ' + (_srcOfp.Plan_Number__c || 'PLAN') + '.L14) before saving.');
          return;
        }
      }
    }
    if (!isWofp) {
      // Rename rule (Bobby) — OFP only: a plan started from an account-master template
      // that has been modified no longer represents it and must be renamed before save.
      // (A WOFP is a per-lot snapshot, not a template-derived Opportunity plan — skip.)
      const _srcFp = view.Floor_Plan__c ? org.get('Floor_Plan__c', view.Floor_Plan__c) : null;
      if (_srcFp) {
        const _same = String(view.Plan_Number__c || '').trim().toLowerCase() === String(_srcFp.Plan_Number__c || '').trim().toLowerCase();
        if (_same && ofpModifiedFromTemplate(view.Floor_Plan__c)) {
          flagErr('This plan started from the account template "' + (_srcFp.Plan_Number__c || _srcFp.Name) + '" and has been modified, so it no longer represents that template. Give it a new Plan number (e.g. ' + (_srcFp.Plan_Number__c || 'PLAN') + '.1) before saving.');
          return;
        }
      }
      // Duplicate-identifier check across the Opportunity's plans (OFP only).
      const norm = (v) => String(v || '').trim().toLowerCase();
      const dup = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId && o.Id !== ofpId)
        .find(o => norm(o.Plan_Number__c || o.Name) === norm(ident));
      if (dup) {
        flagErr('A different floor plan with the identifier "' + ident + '" is already on this Opportunity. Choose a different plan identifier.');
        return;
      }
    }
    const patch = { ...draft };
    if (isWofp) {
      // WOFP record name is a derived identifier: WOFP-{work order number}-{plan identifier}
      // (e.g. WO-01004 + plan 1047bc → WOFP-01004-1047bc). Recomputed on every save so
      // renaming the plan identifier renames the record too.
      patch.Name = 'WOFP-' + String((wo && wo.WorkOrderNumber) || '').replace(/^WO-/i, '') + '-' + ident;
    } else if (!String(view.Name || '').trim()) {
      patch.Name = ident + ' — ' + (opp.Name || 'Opportunity');
    }
    if (active.Status__c === 'Draft' && !patch.Status__c) patch.Status__c = 'Planned';
    if (Object.keys(patch).length) org.update(fam.planObj, ofpId, patch);
    setDraft({});
    recalcBidOfp(ofpId, fam);
    // B3 (OFP only): propagate "Apply to all plans"-flagged option lines to sibling plans.
    let _applied = 0;
    if (!isWofp && typeof bidApplyFlaggedOptionsToAllPlans === 'function') _applied = bidApplyFlaggedOptionsToAllPlans(org.get(fam.planObj, ofpId)) || 0;
    // WOFP-2: commit the edit session — clears the regen-deferral flag and (WOFP)
    // regenerates the WO line items from the now-final plan, once. Nulling the ref
    // stops the unmount cleanup from rolling the just-saved edits back.
    if (sessRef.current) { sessRef.current.commit(); sessRef.current = null; }
    touchedRef.current = false;
    pushToast({ msg: 'Plan ' + ident + (isDraft ? ' saved — added to the Bid Matrix.' : (isWofp ? ' saved — work order line items updated.' : ' saved — Bid Matrix updated.')) + (_applied ? ' · ' + _applied + ' option' + (_applied > 1 ? 's' : '') + ' applied to all plans' : ''), kind: 'success' });
    onSaved && onSaved(ofpId);
  };

  // Cancel/close — discard a never-saved draft entirely (incl. children)
  const cancel = () => {
    if (isDraft && active.Status__c === 'Draft') {
      if (!window.confirm('Discard this new plan? Nothing has been added to the Bid Matrix yet.')) return;
      sessRef.current = null;                 // whole-draft discard supersedes any snapshot
      bidDeleteOfpCascade(ofpId, fam);
      pushToast({ msg: 'Draft plan discarded.', kind: 'info' });
    } else if (dirty || touchedRef.current) {
      // Guard against an accidental Cancel wiping unsaved edits (Dmitri's "hit save
      // and nothing saved" turned out to be an accidental cancel).
      if (!window.confirm('You have unsaved changes to this plan. Discard them and close?')) return;
      // WOFP-2: roll the snapshot back so nothing edited this session persists.
      if (sessRef.current) { sessRef.current.rollback(); sessRef.current = null; }
    }
    onClose && onClose();
  };

  const fieldCell = (label, node) => (<div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}><span style={{ fontSize: 11, fontWeight: 600, color: '#3e3e3c' }}>{label}</span>{node}</div>);
  const ro = (v) => <span style={{ fontSize: 13, color: '#080707', padding: '5px 0' }}>{v || '—'}</span>;

  const body = (
    <div>
      {err && (
        <div ref={errRef} style={{ marginBottom: 12, padding: '10px 14px', background: '#fef1ee', border: '1px solid #c23934', borderRadius: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: '#c23934', fontWeight: 800 }}>⚠</span>
          <span style={{ fontSize: 12.5, color: '#3e3e3c' }}><strong style={{ color: '#c23934' }}>Validation error:</strong> {err}</span>
        </div>
      )}

      {/* Project Information */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header"><span className="title">Project Information</span><span className="count">{ident || 'new plan'}</span></div>
        <div style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}>
          {fieldCell('Builder', ro(acct && acct.Name))}
          {fieldCell(isWofp ? 'Work Order' : 'Project Name', ro(isWofp ? ((wo && wo.WorkOrderNumber) || '—') : (opp && opp.Name)))}
          {fieldCell('Attention', <BidText value={view.Attention__c} onChange={v => setOfp({ Attention__c: v })} />)}
          {fieldCell('Address', ro(acct && (acct.BillingCity ? acct.BillingCity + ', ' + (acct.BillingState || '') : (acct.BillingStreet || ''))))}
          {fieldCell('Plan (identifier) *', <BidText value={view.Plan_Number__c} onChange={v => setOfp({ Plan_Number__c: v })} placeholder="e.g. 1740" />)}
          {fieldCell('Job #', <BidText value={view.Job_Number__c} onChange={v => setOfp({ Job_Number__c: v })} />)}
          {fieldCell('Bid Date', <input type="date" value={view.Bid_Date__c || ''} onChange={e => setOfp({ Bid_Date__c: e.target.value })} style={bidInputStyle} />)}
          {fieldCell('Estimated Start', <input type="date" value={view.Estimated_Start_Date__c || ''} onChange={e => setOfp({ Estimated_Start_Date__c: e.target.value })} style={bidInputStyle} />)}
          {fieldCell('Sq Ft', <BidNum value={view.Square_Footage__c} step="10" onChange={v => setOfp({ Square_Footage__c: v })} />)}
          {fieldCell('Estimator', <BidSelect value={view.Estimator__c} options={bidPick('Opportunity_Floor_Plan__c', 'Estimator__c', ['Doug Quinn', 'Vern Olson', 'Dmitry Vishniakov', 'Sam Miller'])} onChange={v => setOfp({ Estimator__c: v })} />)}
          {fieldCell('Building Type', <BidSelect value={view.Building_Type__c} options={bidPick('Opportunity_Floor_Plan__c', 'Building_Type__c', ['Custom Single Family', 'Production Single Family', 'Production Multi Family', 'Commercial'])} onChange={v => setOfp({ Building_Type__c: v })} />)}
          {/* A2/PC-1: Trip Charge relocated OUT of Project Information — it now renders inside the Gas Piping section of Project-Level Options (per Dmitry 6/29). Still the OFP-level flat field; folds into the bid total once (per project, not per system). */}
          {/* Status field hidden Jun 2026 (Vern: not needed on the floor plan). Kept in schema and still set programmatically (Draft→Planned on save); re-enable by flipping the guard. */}
          {false && fieldCell('Status', <BidSelect value={view.Status__c === 'Draft' ? 'Planned' : view.Status__c} options={bidPick('Opportunity_Floor_Plan__c', 'Status__c', ['Planned', 'Approved', 'In Progress', 'Complete'])} onChange={v => setOfp({ Status__c: v })} />)}
          <div style={{ gridColumn: '1/-1' }}>{fieldCell('Internal Notes', <textarea rows={2} value={view.Copy_Notes__c || ''} onChange={e => setOfp({ Copy_Notes__c: e.target.value })} style={{ ...bidInputStyle, resize: 'vertical' }} />)}</div>
        </div>
      </div>

      {/* HVAC Systems */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header"><span className="title">HVAC Systems</span><span className="count">1–10 child records · Opp_FP_System__c</span></div>
        <div style={{ padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
            {systems.map(s => {
              const sel = (activeSysId || (systems[0] && systems[0].Id)) === s.Id;
              return (
                <span key={s.Id} onClick={() => setActiveSysId(s.Id)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid ' + (sel ? '#1b96ff' : '#dddbda'), background: sel ? '#eef6ff' : '#fff', color: '#080707', borderRadius: 5, padding: '5px 10px', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                  {s.Name || ('System ' + (s.System_Number__c || '?'))}
                  <button onClick={(e) => { e.stopPropagation(); removeSystem(s); }} title="Remove system" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#706e6b', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>
                </span>
              );
            })}
            <button className="btn btn-sm" onClick={addSystem} disabled={systems.length >= 10} style={{ marginLeft: 2 }}>+ Add System</button>
          </div>
          {systems.length === 0
            ? <div style={{ color: '#a8a8a8', fontStyle: 'italic', padding: '6px 0' }}>No systems yet. Click <strong>+ Add System</strong> to add System 1.</div>
            : (() => {
              const cur = systems.find(s => s.Id === activeSysId) || systems[0];
              // T-retail: pass an explicit onPatch so EVERY system edit (incl. component /
              // ductless-head slot writes, which otherwise bypassed markTouched) flags the
              // plan dirty. That's what makes Cancel / the header X reliably roll back the
              // edit-session snapshot — nothing persists unless the user presses Save.
              return <BidSystemCard key={cur.Id} system={cur} buildingType={view.Building_Type__c}
                onChanged={markTouched} editableSlots={true} sobj={fam.systemObj}
                onPatch={(patch) => { org.update(fam.systemObj, cur.Id, patch); markTouched(); }} />;
            })()}
        </div>
      </div>

      {/* Project-Level Options */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header"><span className="title">Project-Level Options</span><span className="count">six groups · once per plan</span></div>
        <div style={{ padding: 12 }}><BidProjectOptions ofp={active} onChanged={markTouched}
          optionSobj={fam.projectOptionObj} parentField={fam.ploParent}
          tripCharge={view.Trip_Charge__c != null ? view.Trip_Charge__c : 170}
          onTripCharge={v => setOfp({ Trip_Charge__c: v })} /></div>
      </div>

      {/* Live Bid Totals */}
      <div className="tile" style={{ marginBottom: inline ? 12 : 0 }}>
        <div className="tile-header"><span className="title">Live Bid Totals</span><span className="count">{ident || 'new plan'}</span></div>
        <div style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14 }}>
          {[['Equipment subtotal', totals.equipBase], ['Equipment markup', totals.equipMU], ['Supplies / Labor subtotal', totals.laborBase], ['Supplies / Labor markup', totals.laborMU], ['Fixed bundles', totals.fixed]].map(([l, v]) => (
            <div key={l}><div style={{ fontSize: 11, color: '#706e6b', fontWeight: 600, letterSpacing: .3 }}>{l.toUpperCase()}</div><div style={{ fontSize: 18, fontWeight: 700, color: '#032d60' }}>{USD(v)}</div></div>
          ))}
          <div><div style={{ fontSize: 11, color: '#706e6b', fontWeight: 700, letterSpacing: .3 }}>GRAND TOTAL / LOT</div><div style={{ fontSize: 22, fontWeight: 800, color: '#04844b' }}>{USD(totals.grand)}</div></div>
          <div><div style={{ fontSize: 11, color: '#706e6b', fontWeight: 700, letterSpacing: .3 }}>TOTAL INSTALL HOURS</div><div style={{ fontSize: 18, fontWeight: 700, color: '#0a6b3b' }} title={'Σ systems’ labor ' + installHrs.labor + ' hr + venting ' + installHrs.vent + ' hr' + (installHrs.vent ? ' (' + (installHrs.vent / 2) + ' vents × 2)' : '') + ' — plan-level (venting counted once)'}>{installHrs.total} hrs</div></div>
        </div>
        {/* Save to Builder (promote) — OFP only (C3/Q5); never overwrites a master plan.
            Hidden in WOFP context: a per-lot snapshot is not promoted to an account template. */}
        <div style={{ padding: '10px 14px', borderTop: '1px solid #ecebea', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {!isWofp && <button className="btn btn-sm" title="You're creating a Floor Plan specific to this Opportunity. To save it for re-use on other Opportunities for this builder, click here." onClick={() => { setSaveToBuilderConfirm(true); setSaveToBuilderLink(null); }}>Save to Builder</button>}
          {/* B5: visible help text (not just a tooltip) explaining Save to Builder. */}
          {!isWofp && <span style={{ fontSize: 11.5, color: '#706e6b', fontStyle: 'italic', flexBasis: '100%', order: 3, marginTop: 2 }}>
            Saves this plan as a reusable <strong>master Floor Plan</strong> on {acct ? acct.Name : 'the builder'}'s account so it can be applied to future opportunities. Creates a new plan — it never overwrites an existing one.
          </span>}
          {!isWofp && saveToBuilderLink && (
            <a className="btn btn-sm" href={'#/o/Floor_Plan__c/' + saveToBuilderLink}
              onClick={e => { e.preventDefault(); navigate('#/o/Floor_Plan__c/' + saveToBuilderLink); }}
              style={{ color: '#1b96ff', borderColor: '#1b96ff' }}>Click here to view the floor plan ↗</a>
          )}
          {(dirty || touchedRef.current) && <span style={{ marginLeft: 'auto', fontSize: 12, color: '#c23934', fontWeight: 600 }}>● Unsaved changes</span>}
        </div>
        {!isWofp && saveToBuilderConfirm && (
          <div style={{ margin: '0 14px 14px', padding: '12px 14px', background: '#fff3e0', border: '1px solid #f0b429', borderRadius: 6 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Save to Builder — Are you sure?</div>
            <div style={{ fontSize: 12, color: '#706e6b', marginBottom: 10 }}>
              Creates a <strong>new</strong> master Floor Plan on <strong>{acct && acct.Name}</strong>. Existing plans are never overwritten.
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm primary" onClick={promoteToBuilder}>Yes, create new Floor Plan</button>
              <button className="btn btn-sm" onClick={() => setSaveToBuilderConfirm(false)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (inline) {
    return (
      <div>
        {body}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 2px' }}>
          <button className="btn primary" onClick={save}>Save</button>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-back">
      <div className="modal xwide" onClick={e => e.stopPropagation()} style={{ width: 'min(1120px, 94vw)', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-head">
          <Icon sobj="Opportunity_Floor_Plan__c" size={22} />
          <span className="title">{isDraft ? 'New Floor Plan' : 'Edit Floor Plan'}{ident ? ' — ' + ident : ''}</span>
          <span style={{ fontSize: 11, color: '#706e6b', fontStyle: 'italic', marginLeft: 8 }}>nothing is saved to the Bid Matrix until you press Save</span>
          <button className="modal-close" onClick={cancel}>×</button>
        </div>
        <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          {body}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={cancel}>Cancel</button>
          <button className="btn primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   FloorPlanBid — main component. Opportunity context renders
   the Bid Matrix page; OFP record page renders the inline
   editor; Floor_Plan__c renders FP mode.
   ============================================================ */
function FloorPlanBid({ record, sobj, id }) {
  useOrg();
  const [, force] = React.useReducer(x => x + 1, 0);
  const oppId = sobj === 'Opportunity' ? id : (record && record.Opportunity__c);
  const opp = oppId && org.get('Opportunity', oppId);

  const [selected, setSelected] = React.useState({});       // ofpId -> true (matrix checkboxes)
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [editor, setEditor] = React.useState(null);         // { ofpId, isDraft }
  const [addPlan, setAddPlan] = React.useState(false);
  const [showCustomerDoc, setShowCustomerDoc] = React.useState(false);
  const [showBuilderDoc, setShowBuilderDoc] = React.useState(false);
  const [showArchived, setShowArchived] = React.useState(false);
  const [adj, setAdj] = React.useState({});                  // ofpId -> adj %
  const [bulkAdj, setBulkAdj] = React.useState(0);

  if (sobj === 'Floor_Plan__c') return <FloorPlanBidFPMode record={record} />;

  // WOFP-2: Work Order Floor Plan record page → the SAME inline editor, save-on-Save,
  // scoped to the WO_FP_* family. Mounted before the Opportunity guard (a WOFP has no
  // Opportunity — it belongs to a Work Order).
  if (sobj === 'WorkOrder_Floor_Plan__c') {
    return <BidPlanEditor inline planSobj="WorkOrder_Floor_Plan__c" ofpId={id} isDraft={false} onSaved={() => force()} onClose={() => {}} />;
  }

  if (!opp) return <div className="tile"><div style={{ padding: 20, color: '#706e6b' }}>This Bid component must be mounted on an Opportunity (or Opportunity Floor Plan).</div></div>;

  // OFP record page → inline single-plan editor (no matrix chrome)
  if (sobj === 'Opportunity_Floor_Plan__c') {
    return <BidPlanEditor inline oppId={oppId} ofpId={id} isDraft={false} onSaved={() => force()} onClose={() => {}} />;
  }

  const ofpsAll = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId)
    .sort((a, b) => String(a.Plan_Number__c || a.Name).localeCompare(String(b.Plan_Number__c || b.Name)));
  // Drafts (mid-Add-Plan, never saved) are invisible to the matrix, totals, and exports.
  const ofps = ofpsAll.filter(o => o.Status__c !== 'Draft');

  // C3/Q4: NC-Custom 1-plan rule — detect Record Type and violation state
  const ncCustomRt = org.list('RecordType', r => r.DeveloperName === 'NC_Custom' && r.SobjectType === 'Opportunity')[0];
  const isNcCustom = !!(opp && ncCustomRt && opp.RecordTypeId === ncCustomRt.Id);
  // C3/Q4 relaxed (Jun 2026): NC-Custom Opps may now carry multiple floor plans
  // (e.g. gas vs. electric Option 1 / Option 2 kept active side-by-side), so the
  // single-plan cap no longer gates Export / Customer PDF / Add Plan.
  const ncCustomViolation = false;
  // C5/C24: any NC Opp (Production or Custom) hides Finalize → Quote (NC produces no QLI)
  const ncProdRt = org.list('RecordType', r => r.DeveloperName === 'NC_Production' && r.SobjectType === 'Opportunity')[0];
  const isNcOpp = isNcCustom || !!(opp && ncProdRt && opp.RecordTypeId === ncProdRt.Id);

  // ---- Bid Matrix derived rows ----
  const matrixOfps = ofps.filter(o => showArchived || o.Status__c !== 'Complete');
  const planAdj = (o) => (adj[o.Id] != null ? adj[o.Id] : 0);
  const planPrice = (o) => Math.round((Number(o.Bid_Total__c || o.Total_Per_Lot__c) || 0) * (1 + planAdj(o) / 100) * 100) / 100;
  const matrixGrand = matrixOfps.reduce((s, o) => s + planPrice(o), 0);
  // Resolve a system's ductless indoor-head lookups to product codes (blank when none).
  const matrixHeadCodes = (s) => [1, 2, 3, 4, 5]
    .map(n => s['Head_' + n + '_Product__c']).filter(Boolean)
    .map(id => { const p = org.get('Product2', id); return p ? (p.ProductCode || p.Name) : null; })
    .filter(Boolean);
  const applyBulk = () => { const next = {}; matrixOfps.forEach(o => next[o.Id] = bulkAdj); setAdj(a => ({ ...a, ...next })); pushToast({ msg: 'Applied ' + bulkAdj + '% to ' + matrixOfps.length + ' active plan(s)', kind: 'info' }); };

  // ---- checkbox selection + delete ----
  const selIds = matrixOfps.filter(o => selected[o.Id]).map(o => o.Id);
  const toggleRow = (oid) => setSelected(s => ({ ...s, [oid]: !s[oid] }));
  const allChecked = matrixOfps.length > 0 && matrixOfps.every(o => selected[o.Id]);
  const toggleAll = () => {
    if (allChecked) setSelected({});
    else { const next = {}; matrixOfps.forEach(o => next[o.Id] = true); setSelected(next); }
  };
  const doDelete = () => {
    const names = matrixOfps.filter(o => selIds.includes(o.Id)).map(o => o.Plan_Number__c || o.Name);
    selIds.forEach(oid => bidDeleteOfpCascade(oid));
    setSelected({}); setConfirmDelete(false); force();
    pushToast({ msg: 'Deleted ' + names.length + ' plan' + (names.length === 1 ? '' : 's') + ' from the Bid Matrix: ' + names.join(', '), kind: 'info' });
  };

  const finalize = () => {
    if (ofps.length === 0) { pushToast({ msg: 'Add at least one plan before finalizing', kind: 'warn' }); return; }
    ofps.forEach(o => recalcBidOfp(o.Id));
    // supersede current quotes
    org.list('Quote', q => q.OpportunityId === oppId && q.Status !== 'Superseded' && q.Status !== 'Rejected')
      .forEach(q => org.update('Quote', q.Id, { Status: 'Superseded' }));
    const lotsTotal = Number(opp.Estimated_Lot_Count__c) || ofps.length;
    const lotsFor = () => Math.max(1, Math.round(lotsTotal / ofps.length));
    const seq = org.list('Quote').length + 1;
    const internalFull = ofps.reduce((s, o) => s + (Number(o.Bid_Total__c || o.Total_Per_Lot__c) || 0) * lotsFor(), 0);
    const clientFull = ofps.reduce((s, o) => s + planPrice(o) * lotsFor(), 0);
    const avgAdj = matrixOfps.length ? Math.round(matrixOfps.reduce((s, o) => s + planAdj(o), 0) / matrixOfps.length) : 0;
    const q = org.create('Quote', {
      Name: opp.Name + ' — Q-' + String(seq).padStart(4, '0') + ' (NC Bid)',
      QuoteNumber: 'Q-' + String(seq).padStart(4, '0'), OpportunityId: oppId, Status: 'Presented',
      Version__c: (Math.max(0, ...org.list('Quote', x => x.OpportunityId === oppId).map(x => x.Version__c || 0)) || 0) + 1,
      Quote_Type__c: 'Production - Bid Matrix', Brand__c: opp.Brand__c || 'WES', Markup_Percent__c: avgAdj,
      ExpirationDate: (() => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toISOString().slice(0, 10); })(),
      Subtotal: Math.round(internalFull * 100) / 100, Tax: 0, GrandTotal: Math.round(clientFull * 100) / 100,
      Description: 'NC Bid — ' + ofps.length + ' floor plan(s), one QLI per plan. Systems/options detail stays on the OFP records.',
    });
    // one QuoteLineItem per Opp Floor Plan (specifics stay on OFP/System/Options)
    ofps.forEach((o, i) => {
      const perLot = Number(o.Bid_Total__c || o.Total_Per_Lot__c) || 0;
      const lots = lotsFor();
      const sysCount = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === o.Id).length;
      org.create('QuoteLineItem', {
        Name: o.Plan_Number__c || o.Name, QuoteId: q.Id, Source_OFP__c: o.Id,
        Description: 'Plan ' + (o.Plan_Number__c || '?') + ' · ' + sysCount + ' system(s) · ' + (o.Building_Type__c || '') + ' · per-lot ' + USD(perLot),
        Quantity: lots, UnitPrice: perLot, TotalPrice: Math.round(perLot * lots * 100) / 100,
        Category__c: 'Equipment', Event_Number__c: (i + 1) * 10,
      });
    });
    org.update('Opportunity', oppId, { SyncedQuoteId: q.Id, Amount: Math.round(clientFull * 100) / 100, StageName: opp.StageName === 'Estimating' ? 'Estimate Sent' : opp.StageName });
    pushToast({ msg: 'Finalized — Quote created with ' + ofps.length + ' QLI (one per plan)', kind: 'success' });
    navigate('#/o/Quote/' + q.Id);
  };

  return (
    <div>
      {/* header / actions */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header">
          <Icon sobj="Opportunity_Floor_Plan__c" size={20} />
          <span className="title">New Construction Bid</span>
          <span className="count">{ofps.length} plan{ofps.length === 1 ? '' : 's'} · {USD(matrixGrand)} bid total</span>
          <div className="actions" style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button className="btn" disabled={ncCustomViolation} onClick={() => bidExportMatrixCsv(oppId, adj)}
              title={ncCustomViolation ? 'Disabled — NC-Custom bids must have exactly 1 plan' : undefined}>Export Bid Matrix → Excel</button>
            <button className="btn" onClick={() => setShowBuilderDoc(true)}>Builder PDF</button>
            {/* T1-5: Customer Bid button hidden per final review (Matt). Modal + handler kept wired for easy restore. */}
            {false && (
              <button className="btn" disabled={ncCustomViolation} onClick={() => setShowCustomerDoc(true)}
                title={ncCustomViolation ? 'Disabled — NC-Custom bids must have exactly 1 plan' : undefined}>Customer Bid → PDF</button>
            )}
            {!isNcOpp && <button className="btn primary" onClick={finalize}>Finalize → Quote</button>}
          </div>
        </div>
      </div>

      {/* Builder Bid Document — editable boilerplate (Opportunity rich-text),
          surfaced here between the bid header and the Bid Matrix per Bobby. */}
      <BidDocAccordions oppId={oppId} opp={opp} onChanged={force} />

      {/* C3/Q4 relaxed (Jun 2026): the NC-Custom single-plan banner/cap was
          removed — Custom NC bids may now carry multiple floor plans. */}

      {/* Bid Matrix — the page. Plan links edit; checkboxes + Delete remove; Add Plan creates. */}
      <div className="tile" style={{ marginBottom: 12 }}>
        <div className="tile-header"><span className="title">Bid Matrix</span><span className="count">{matrixOfps.length} plan{matrixOfps.length === 1 ? '' : 's'} · {USD(matrixGrand)}</span>
          <div className="actions" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ fontSize: 12, color: '#3e3e3c', display: 'flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Show archived</label>
            <span style={{ fontSize: 12, color: '#3e3e3c' }}>Bulk adj %</span>
            <input type="number" value={bulkAdj} onChange={e => setBulkAdj(Number(e.target.value) || 0)} style={{ ...bidInputStyle, width: 70, textAlign: 'right' }} />
            <button className="btn btn-sm" onClick={applyBulk}>Apply to Active</button>
            {selIds.length > 0 && (
              <button className="btn btn-sm" onClick={() => setConfirmDelete(true)}
                style={{ color: '#c23934', borderColor: '#ea9b94', fontWeight: 700 }}>
                Delete ({selIds.length})
              </button>
            )}
            <button className="btn btn-sm primary" onClick={() => setAddPlan(true)}>Add Plan</button>
          </div>
        </div>
        <div style={{ padding: 12, overflowX: 'auto' }}>
          {matrixOfps.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#706e6b' }}>
              No floor plans on this Opportunity yet. Click <strong>Add Plan</strong> to start from a builder template or from scratch.
            </div>
          ) : (
            <table className="bm">
              <thead><tr>
                <th style={{ width: 28 }}><input type="checkbox" checked={allChecked} onChange={toggleAll} title="Select all" /></th>
                <th>Plan</th><th>Revised</th><th>Sq Ft</th><th>Bid Hr</th><th>System</th><th>Outdoor Unit</th><th>Coil</th><th>Air-Handler</th><th>Furnace</th><th>Strip-Heat</th><th>Indoor Heads</th><th>Supply/Return</th><th style={{ width: 76 }}>Adj %</th><th style={{ textAlign: 'right' }}>Bid Price</th>
              </tr></thead>
              <tbody>
                {/* R2-11: each plan is a GROUP — the plan-level columns (checkbox, Plan,
                    Revised, Sq Ft, Bid Hr, Adj, Bid Price) rowSpan across one inner row
                    PER SYSTEM, so a multi-system plan breaks its systems out into distinct
                    rows (each with its own equipment + a System tag: number · tonnage ·
                    type · air-handler location). Plans are separated by a heavier top
                    border; systems within a plan by a light dashed border. */}
                {matrixOfps.map(o => {
                  const r = bidPlanRow(o);
                  const sysRows = r.systems.length ? r.systems : [null];
                  const span = sysRows.length;
                  const rowBg = selected[o.Id] ? '#fef6f5' : undefined;
                  const eq = { fontFamily: 'monospace', fontSize: 11, verticalAlign: 'middle' };
                  return sysRows.map((s, si) => {
                    const first = si === 0;
                    const heads = s ? matrixHeadCodes(s) : [];
                    // CC-4: System column shows the free-text system Name (estimators may
                    // include the location), not the "S1 · tonnage · type · location" tag.
                    const sysName = s ? (s.Name || ('System ' + (s.System_Number__c || (si + 1)))) : '—';
                    return (
                      <tr key={o.Id + ':' + si} style={{ background: rowBg, borderTop: first ? '2px solid #c9c7c5' : '1px dashed #ecebea' }}>
                        {first && <td rowSpan={span} style={{ verticalAlign: 'middle' }}><input type="checkbox" checked={!!selected[o.Id]} onChange={() => toggleRow(o.Id)} /></td>}
                        {first && <td rowSpan={span} className="plan" style={{ verticalAlign: 'middle' }}><a className="link" title="Open this plan in the editor" onClick={() => setEditor({ ofpId: o.Id, isDraft: false })}>{r.plan}</a></td>}
                        {first && <td rowSpan={span} style={{ verticalAlign: 'middle' }}>{o.LastModifiedDate ? String(o.LastModifiedDate).slice(0,10) : '—'}</td>}
                        {first && <td rowSpan={span} style={{ verticalAlign: 'middle' }}>{r.sqft || '—'}</td>}
                        {first && <td rowSpan={span} style={{ verticalAlign: 'middle' }}>{r.hr}</td>}
                        <td style={{ verticalAlign: 'middle', fontSize: 11 }}>
                          {s ? <span style={{ fontWeight: 700 }}>{sysName}</span> : '—'}
                        </td>
                        <td style={eq}>{s ? (s.Outdoor_Unit__c || '—') : '—'}</td>
                        <td style={eq}>{s ? (s.Coil__c || '—') : '—'}</td>
                        <td style={eq}>{s ? (s.Air_Handler__c || '—') : '—'}</td>
                        <td style={eq}>{s ? (s.Furnace__c || '—') : '—'}</td>
                        <td style={eq}>{s ? (s.Strip_Heat__c || '—') : '—'}</td>
                        <td style={eq}>{s ? (heads.length ? heads.join(' · ') : '—') : '—'}</td>
                        <td style={{ verticalAlign: 'middle', textAlign: 'center' }}>{s ? ((Number(s.Supply_Count__c) || 0) + '/' + (Number(s.Return_Count__c) || 0)) : '—'}</td>
                        {first && <td rowSpan={span} style={{ verticalAlign: 'middle' }}><input type="number" value={planAdj(o)} onChange={e => setAdj(a => ({ ...a, [o.Id]: Number(e.target.value) || 0 }))} style={{ ...bidInputStyle, width: 60, textAlign: 'right' }} /></td>}
                        {first && <td rowSpan={span} className="total" style={{ textAlign: 'right', fontWeight: 700, verticalAlign: 'middle' }}>{USD(planPrice(o))}</td>}
                      </tr>
                    );
                  });
                })}
                <tr className="plan-total"><td colSpan="14" style={{ textAlign: 'right' }}>Grand Total (adjusted)</td><td className="total" style={{ textAlign: 'right' }}>{USD(matrixGrand)}</td></tr>
              </tbody>
            </table>
          )}
          <div className="flow-note" style={{ marginTop: 10 }}>Click a plan name to open it in the editor — changes only land on the Bid Matrix when you press <strong>Save</strong>. Check rows and press <strong>Delete</strong> to remove plans. Excel export uses the full builder column layout plus the standard <strong>Bid Includes / Notes / Options</strong> template blocks.</div>
        </div>
      </div>

      {/* delete confirmation modal */}
      {confirmDelete && (
        <div className="modal-back">
          <div className="modal" onClick={e => e.stopPropagation()} style={{ minWidth: 460 }}>
            <div className="modal-head"><span className="title">Delete plans?</span><button className="modal-close" onClick={() => setConfirmDelete(false)}>×</button></div>
            <div className="modal-body">
              <div style={{ fontSize: 13, color: '#3e3e3c', marginBottom: 10 }}>
                You're about to delete <strong>{selIds.length} plan{selIds.length === 1 ? '' : 's'}</strong> from this Opportunity's Bid Matrix. This also removes each plan's systems and options. Master floor plans on the builder account are not affected. This cannot be undone.
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: '#080707' }}>
                {matrixOfps.filter(o => selIds.includes(o.Id)).map(o => <li key={o.Id}><strong>{o.Plan_Number__c || o.Name}</strong> · {USD(o.Bid_Total__c || o.Total_Per_Lot__c)}</li>)}
              </ul>
            </div>
            <div className="modal-foot">
              <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button className="btn" onClick={doDelete} style={{ background: '#c23934', borderColor: '#c23934', color: '#fff', fontWeight: 700 }}>Delete {selIds.length} plan{selIds.length === 1 ? '' : 's'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Plan (screen 1) → editor (screen 2) */}
      {addPlan && (
        <AddPlanModal oppId={oppId} onClose={() => setAddPlan(false)}
          onContinue={(ofpId) => { setAddPlan(false); setEditor({ ofpId, isDraft: true }); }} />
      )}
      {editor && (
        <BidPlanEditor oppId={oppId} ofpId={editor.ofpId} isDraft={editor.isDraft}
          onClose={() => { setEditor(null); force(); }}
          onSaved={() => { setEditor(null); force(); }} />
      )}

      {showBuilderDoc && <BidBuilderDoc oppId={oppId} adjMap={adj} onClose={() => setShowBuilderDoc(false)} />}
      {showCustomerDoc && <BidCustomerDoc oppId={oppId} onClose={() => setShowCustomerDoc(false)} />}
    </div>
  );
}

registerComponent('FloorPlanBid', FloorPlanBid);
registerComponent('BidPricing', function () { return null; });
registerComponent('BidSystems', function () { return null; });
