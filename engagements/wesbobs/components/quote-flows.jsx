/* ============================================================
   quote-flows.jsx — Bundles the two Create Quote screen flows
   and their supporting helpers into a single registered component.

   Only CreateQuoteModal is registered (as the 'CreateQuoteModal'
   slot). It dispatches on Opportunity.Type:
     • 'Builder - Production' → ProductionQuoteFlow (3 screens)
     • otherwise               → CustomQuoteFlow (6 screens)

   All field references use v2 Salesforce Metadata API names
   (snake_case __c customs). Runtime helpers used:
     org.get / org.list / org.create / org.update / useOrg
     resolveOfpMatrixRow (global, from app.jsx)
     pushToast / USD / navigate
   ============================================================ */

const todayISO = () => new Date().toISOString().slice(0, 10);
const addDays  = (iso, n) => { const d = new Date(iso); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

/* ----- FlowLoader: simulated Screen Flow spinner (1.3-2.4s) ----- */
const flowLoadMs = () => 1300 + Math.floor(Math.random() * 1101);

function FlowLoader({label, onDone}){
  React.useEffect(() => {
    const t = setTimeout(() => onDone && onDone(), flowLoadMs());
    return () => clearTimeout(t);
  }, []);
  return (
    <div style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:'48px 24px',minHeight:260,gap:12}}>
      <div className="flow-spinner" aria-label="loading"></div>
      <div style={{fontSize:13,color:'#54698d',fontWeight:600}}>{label || 'Loading Screen Flow…'}</div>
      <div style={{fontSize:11,color:'#706e6b'}}>Fetching records and evaluating flow logic</div>
    </div>
  );
}

/* ----- Secondary qty formula evaluator -----
   Understands simple natural-language patterns written in
   Quote_Process_Line__c.Secondary_Formula__c. */
function evalSecondaryFormula(formula, ctx){
  if(!formula) return null;
  const f = formula.toLowerCase();
  const pq = ctx.primaryQty || ctx.primaryCount || 1;
  const pc = ctx.primaryCount || 1;
  if(f.includes('per indoor head')) return Math.max(2, Math.ceil(ctx.systemSize || 2)) * pq;
  if(f.includes('per outdoor unit') || f.includes('per primary') || f.includes('match primary') || f.includes('outdoor condenser match') || f.includes('match furnace') || f.includes('per air handler')) return pq;
  if(f.includes('per system')) return pc;
  if(f.includes('2 per')) return pq * 2;
  if(f.includes('3 per')) return pq * 3;
  return null;
}

/* ----- Warm-start default qty helper ----- */
function computeDefaultQty(qpl, anchorFpp /* Floor_Plan_Product__c[] */, anchorOfp){
  if(!anchorFpp || !anchorFpp.length) return qpl.Default_Quantity__c || 1;
  const hit = anchorFpp.find(x => x.Product__c === qpl.Product__c);
  if(hit && hit.Quantity__c) return hit.Quantity__c;
  return qpl.Default_Quantity__c || 1;
}

/* ============================================================
   Production Bid Matrix Flow — 3 screens
   1 Confirm Floor Plans · 2 Bid Matrix Preview · 3 Confirm & Create
   ============================================================ */
function ProductionQuoteFlow({oppId, onClose, onDone}){
  useOrg();
  const opp = org.get('Opportunity', oppId);
  const allOfps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId);
  const [launching, setLaunching] = React.useState(true);
  const [transitioning, setTransitioning] = React.useState(false);
  const [step, setStep] = React.useState(1);
  const [selectedOfpIds, setSelectedOfpIds] = React.useState(() => new Set(allOfps.map(o => o.Id)));
  const [quoteName, setQuoteName] = React.useState(
    (opp?.Name || '') + ' — Q-' + String(org.list('Quote').length + 1).padStart(4, '0') + ' v1'
  );
  const [markupPct, setMarkupPct] = React.useState(35);
  const [notes, setNotes] = React.useState('');

  const selectedOfps = allOfps.filter(o => selectedOfpIds.has(o.Id));
  const selectedRows = selectedOfps.map(o => resolveOfpMatrixRow(o)).filter(Boolean);

  // In v2, lot count lives on the Opportunity (Estimated_Lot_Count__c),
  // not the OFP. We split evenly across OFPs so each OFP gets at least 1 lot.
  const lotsPerOfp = (o) => {
    const total = Number(opp?.Estimated_Lot_Count__c) || selectedOfps.length || 1;
    return Math.max(1, Math.round(total / (selectedOfps.length || 1)));
  };
  const internalPerLotTotal = selectedOfps.reduce((s, o) => s + (Number(o.Total_Per_Lot__c) || 0), 0);
  const internalFullTotal   = selectedOfps.reduce((s, o) => s + ((Number(o.Total_Per_Lot__c) || 0) * lotsPerOfp(o)), 0);
  const clientFullTotal     = Math.round(internalFullTotal * (1 + markupPct / 100) * 100) / 100;

  const toggle = (id) => {
    setSelectedOfpIds(prev => {
      const next = new Set(prev);
      if(next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const goTo = (nextStep) => { setStep(nextStep); setTransitioning(true); };
  const next = () => goTo(step + 1);
  const back = () => goTo(step - 1);

  const finish = () => {
    org.list('Quote', q => q.OpportunityId === oppId && q.Status !== 'Superseded' && q.Status !== 'Rejected')
       .forEach(q => org.update('Quote', q.Id, {Status: 'Superseded'}));
    const q = org.create('Quote', {
      Name: quoteName,
      QuoteNumber: 'Q-' + String(org.list('Quote').length).padStart(4, '0'),
      OpportunityId: oppId,
      Status: 'Presented',
      Version__c: (Math.max(0, ...org.list('Quote', x => x.OpportunityId === oppId).map(x => x.Version__c || 0)) || 0) + 1,
      Quote_Type__c: 'Production - Bid Matrix',
      // T8.M — Brand__c is required on Quote per schema. Inherit from the
      // parent Opportunity so the Quote brands consistently with its Opp.
      Brand__c: opp?.Brand__c || 'WES',
      Markup_Percent__c: markupPct,
      ExpirationDate: addDays(todayISO(), 30),
      Subtotal: internalFullTotal,
      Tax: 0,
      GrandTotal: clientFullTotal,
      Description: notes || ('Production Bid Matrix quote generated from ' + selectedOfps.length + ' floor plan(s).'),
    });
    selectedOfps.forEach((o, i) => {
      // T8.H — QLI carries the un-marked Total_Per_Lot__c (cost figure).
      // Markup is applied at Quote.GrandTotal via the schema formula
      // `Subtotal * (1 + Markup_Percent__c/100) + Tax`. Stamping the
      // marked-up value on the line item would double-apply the markup
      // when GrandTotal recomputes.
      const perLot = Number(o.Total_Per_Lot__c) || 0;
      const lots = lotsPerOfp(o);
      org.create('QuoteLineItem', {
        Name: o.Plan_Number__c,
        QuoteId: q.Id,
        Source_OFP__c: o.Id,
        Description: 'Plan ' + (o.Plan_Number__c || '?') + ' · ' + (o.System_Size__c || '?') + 'T · Supply/Return ' + (o.Supply_Return_Ratio__c || '—'),
        Quantity: lots,
        UnitPrice: perLot,
        TotalPrice: Math.round(perLot * lots * 100) / 100,
        Category__c: 'Equipment',
        Event_Number__c: (i + 1) * 10,
      });
    });
    org.update('Opportunity', oppId, {
      SyncedQuoteId: q.Id,
      Amount: clientFullTotal,
      StageName: opp.StageName === 'Qualification' ? 'Proposal/Price Quote' : opp.StageName,
    });
    pushToast({msg: 'Quote ' + quoteName + ' created and synced to Opportunity', kind: 'info'});
    onDone(q.Id);
  };

  const stepLabels = ['Confirm Floor Plans', 'Bid Matrix Preview', 'Confirm & Create'];
  const disabled = launching || transitioning;

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Quote" size={24}/>
          <div style={{flex:1}}>
            <div className="flow-step">Step {step} of 3 · Production Bid Matrix · {stepLabels[step-1]}</div>
            <div className="title">Create Quote — {opp.Name}</div>
          </div>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {launching ? (
            <FlowLoader key="launch" label="Launching Production Bid Matrix flow…" onDone={() => setLaunching(false)}/>
          ) : transitioning ? (
            <FlowLoader key={'trans-' + step} label={'Loading Step ' + step + ' · ' + stepLabels[step-1] + '…'} onDone={() => setTransitioning(false)}/>
          ) : (<>
            {step === 1 && (
              <div>
                <div className="flow-screen-title">Confirm Floor Plans</div>
                <div className="flow-screen-help">These are the Opportunity Floor Plan records attached to {opp.Name}. Check the plans that should roll up into this Quote revision — uncheck any being excluded from this bid iteration.</div>
                {allOfps.length === 0 ? (
                  <div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>This Opportunity has no Floor Plan records attached. Add at least one OFP before creating a Quote.</div>
                ) : (
                  <table className="flow-dt">
                    <thead><tr><th style={{width:36}}></th><th>Plan</th><th>System Size</th><th>Supply/Return</th><th>RVSX50</th><th>Jumper duct</th><th>Lots</th><th style={{textAlign:'right'}}>Total / Lot</th></tr></thead>
                    <tbody>
                      {allOfps.map(o => (
                        <tr key={o.Id} style={selectedOfpIds.has(o.Id) ? null : {opacity:0.5}}>
                          <td><input type="checkbox" checked={selectedOfpIds.has(o.Id)} onChange={() => toggle(o.Id)}/></td>
                          <td className="plan">{o.Plan_Number__c}</td>
                          <td>{o.System_Size__c || '—'}T</td>
                          <td style={{textAlign:'center'}}>{o.Supply_Return_Ratio__c || '—'}</td>
                          <td style={{textAlign:'center'}}>{o.RVSX50_Count__c ?? '—'}</td>
                          <td style={{textAlign:'center'}}>{o.Jumper_Duct_Count__c ?? '—'}</td>
                          <td style={{textAlign:'center'}}>{lotsPerOfp(o)}</td>
                          <td style={{textAlign:'right'}}>{USD(o.Total_Per_Lot__c || 0)}</td>
                        </tr>
                      ))}
                      <tr className="plan-total">
                        <td colSpan="7" style={{textAlign:'right'}}>Selected Plans Subtotal ({selectedOfps.length} of {allOfps.length})</td>
                        <td className="total" style={{textAlign:'right'}}>{USD(internalPerLotTotal)}</td>
                      </tr>
                    </tbody>
                  </table>
                )}
                <div className="flow-note">SKUs are sourced from the Floor Plan template; Supply/Return, RVSX50, and Jumper duct counts live on the OFP record. To change a SKU, edit the Floor Plan. To change a count, edit the OFP.</div>
              </div>
            )}
            {step === 2 && (
              <div>
                <div className="flow-screen-title">Bid Matrix Preview</div>
                <div className="flow-screen-help">Read-only preview of the bid matrix that will appear on the Quote record. Columns mirror Bob's Heating builder bid sheet. Interior cells show SKU codes from the Floor Plan template; only the right column shows price.</div>
                <div style={{overflowX:'auto'}}>
                  <table className="bm">
                    <thead>
                      <tr>
                        <th style={{minWidth:80}}>Plan</th>
                        <th style={{minWidth:130}}>Outdoor Unit</th>
                        <th style={{minWidth:130}}>Air-Handler</th>
                        <th style={{minWidth:110}}>Strip-Heat</th>
                        <th style={{minWidth:90}}>Supply/Return</th>
                        <th style={{minWidth:70}}>RVSX50</th>
                        <th style={{minWidth:80}}>Jumper duct</th>
                        <th style={{minWidth:100,textAlign:'right'}}>Price / Lot</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedRows.map(r => (
                        <tr key={r.ofp.Id}>
                          <td className="plan">{r.ofp.Plan_Number__c}</td>
                          <td style={{fontFamily:'monospace',fontSize:12}}>{r.outdoor?.ProductCode || '—'}</td>
                          <td style={{fontFamily:'monospace',fontSize:12}}>{r.airHandler?.ProductCode || '—'}</td>
                          <td style={{fontFamily:'monospace',fontSize:12}}>{r.stripHeat?.ProductCode || '—'}</td>
                          <td style={{textAlign:'center'}}>{r.ofp.Supply_Return_Ratio__c || '—'}</td>
                          <td style={{textAlign:'center'}}>{r.ofp.RVSX50_Count__c ?? '—'}</td>
                          <td style={{textAlign:'center'}}>{r.ofp.Jumper_Duct_Count__c ?? '—'}</td>
                          <td className="total" style={{textAlign:'right'}}>{USD(r.ofp.Total_Per_Lot__c || 0)}</td>
                        </tr>
                      ))}
                      <tr className="plan-total">
                        <td colSpan="7" style={{textAlign:'right'}}>Internal Subtotal (per-lot)</td>
                        <td className="total" style={{textAlign:'right'}}>{USD(internalPerLotTotal)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="flow-note" style={{marginTop:10}}>The next step will apply your markup % and lot counts to generate Quote Line Items. Client-facing pricing is not finalized until Step 3.</div>
              </div>
            )}
            {step === 3 && (
              <div>
                <div className="flow-screen-title">Confirm &amp; Create Quote</div>
                <div className="flow-screen-help">Name this Quote revision, set the client-facing markup, and add presenter notes. Finish creates the Quote record, generates one Quote Line Item per selected Floor Plan (Quantity = lot count), and syncs the Opportunity.</div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
                  <div><label>Quote Name</label><input value={quoteName} onChange={e => setQuoteName(e.target.value)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/></div>
                  <div><label>Markup % (client-facing)</label><input type="number" value={markupPct} onChange={e => setMarkupPct(Number(e.target.value) || 0)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/><div className="hint">Applied to each plan's Total / Lot on finish</div></div>
                  <div style={{gridColumn:'1/3'}}><label>Notes (for presenter / quote record)</label><textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,fontFamily:'inherit'}} placeholder="Anything the presenter should mention (delivery, lead time, conditional pricing)…"/></div>
                </div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,padding:12,background:'#f3f9ff',borderRadius:4,marginBottom:12}}>
                  <div><div className="hl-fl">Plans</div><div style={{fontSize:16,fontWeight:700}}>{selectedOfps.length}</div></div>
                  <div><div className="hl-fl">Internal Full Total</div><div style={{fontSize:16,fontWeight:700}}>{USD(internalFullTotal)}</div></div>
                  <div><div className="hl-fl">Markup</div><div style={{fontSize:16,fontWeight:700}}>{markupPct}%</div></div>
                  <div><div className="hl-fl">Client Grand Total</div><div style={{fontSize:16,fontWeight:700,color:'#04844b'}}>{USD(clientFullTotal)}</div></div>
                </div>
                <div className="flow-note">Finish will supersede the current synced Quote (if any), create <strong>{selectedOfps.length}</strong> Quote Line Items (one per plan), set <strong>Opportunity.SyncedQuoteId</strong>, and advance the stage to Proposal/Price Quote if the Opp is still in Qualification.</div>
              </div>
            )}
          </>)}
        </div>
        <div className="modal-foot">
          {!disabled && step > 1 && <button className="btn" onClick={back}>Back</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          {!disabled && step < 3 && <button className="btn primary" onClick={next} disabled={step === 1 && selectedOfps.length === 0}>Next</button>}
          {!disabled && step === 3 && <button className="btn primary" onClick={finish} disabled={selectedOfps.length === 0}>Finish &amp; Create Quote</button>}
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   Custom Quote 6-screen Flow
   Quote Process-driven datatable UX with warm-start from OFP.
   Screens: 1 Process · 2 Primary · 3 Secondary (formula-driven)
            · 4 Standards · 5 Options · 6 Review
   ============================================================ */
function CustomQuoteFlow({oppId, ofpId, onClose, onDone}){
  useOrg();
  const opp = org.get('Opportunity', oppId);
  const ofps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId);

  // Warm-start only fires when launched from a specific OFP (Production Opp
  // user drilling into a plan to spin up a Custom variant). Builder-Custom /
  // Retrofit Opps have no OFPs and must build from zero.
  const warmStartEnabled = !!ofpId;
  const anchorOfp = warmStartEnabled ? ofps.find(o => o.Id === ofpId) : null;
  const anchorPlan = anchorOfp ? org.get('Floor_Plan__c', anchorOfp.Floor_Plan__c) : null;
  const anchorFpp  = anchorPlan ? org.list('Floor_Plan_Product__c', f => f.Floor_Plan__c === anchorPlan.Id) : [];
  const anchorProductIds = new Set(anchorFpp.map(x => x.Product__c));
  const processes = org.list('Quote_Process__c', q => q.Active__c);
  const matchProcByPlan = (plan) => {
    if(!plan?.Primary_System_Type__c) return processes[0];
    return processes.find(q => q.System_Type__c === plan.Primary_System_Type__c) || processes[0];
  };

  const [launching, setLaunching] = React.useState(true);
  const [transitioning, setTransitioning] = React.useState(false);
  const [step, setStep] = React.useState(1);
  const [processId, setProcessId] = React.useState(() => {
    const p = matchProcByPlan(anchorPlan);
    return p?.Id || processes[0]?.Id || null;
  });
  const [systemSize, setSystemSize] = React.useState(anchorOfp?.System_Size__c || 3);
  const [codeYear,   setCodeYear]   = React.useState(opp?.Code_Year__c || '2021');
  const [markupPct,  setMarkupPct]  = React.useState(35);
  const [notes, setNotes] = React.useState('');

  // Per-QPL selections — Map<QPL.Id, {include:boolean, qty:number}>
  const [selections, setSelections] = React.useState({});

  // Reset selections when process changes (rebuild from process + warm-start from OFP BOM)
  React.useEffect(() => {
    if(!processId) return;
    const lines = org.list('Quote_Process_Line__c', l => l.Quote_Process__c === processId);
    const init = {};
    lines.forEach(l => {
      const onPlan = anchorProductIds.has(l.Product__c);
      init[l.Id] = {
        include: l.Role__c === 'Primary' ? (onPlan || !Array.from(anchorProductIds).length)
               : (l.Role__c === 'Option' ? onPlan : true),
        qty: computeDefaultQty(l, anchorFpp, anchorOfp),
      };
    });
    // If no Primary is on the plan, default to first Primary in the process
    const hasPrim = lines.filter(l => l.Role__c === 'Primary').some(l => init[l.Id]?.include);
    if(!hasPrim){
      const firstPrim = lines.find(l => l.Role__c === 'Primary');
      if(firstPrim) init[firstPrim.Id] = {...init[firstPrim.Id], include: true};
    }
    setSelections(init);
  // eslint-disable-next-line
  }, [processId, ofpId]);

  const processLines = processId ? org.list('Quote_Process_Line__c', l => l.Quote_Process__c === processId) : [];
  const linesByRole = (role) => processLines.filter(l => l.Role__c === role);

  // Primary count = # of included Primary lines; Primary qty = sum of quantities
  // on included Primary lines. Secondary formulas scale on primaryQty.
  const primaryCount = linesByRole('Primary').filter(l => selections[l.Id]?.include).length || 1;
  const primaryQty = linesByRole('Primary')
    .filter(l => selections[l.Id]?.include)
    .reduce((s, l) => s + (Number(selections[l.Id]?.qty) || l.Default_Quantity__c || 1), 0) || 1;

  // Apply formula-driven recompute whenever primary qty/count/system size changes.
  React.useEffect(() => {
    setSelections(prev => {
      const next = {...prev};
      processLines.filter(l => l.Role__c === 'Secondary' && l.Secondary_Formula__c).forEach(l => {
        const inferredQty = evalSecondaryFormula(l.Secondary_Formula__c, {primaryCount, primaryQty, systemSize});
        if(next[l.Id] && next[l.Id].__qtyFromFormula !== false){
          next[l.Id] = {...next[l.Id], qty: inferredQty || next[l.Id].qty || l.Default_Quantity__c || 1};
        }
      });
      return next;
    });
  // eslint-disable-next-line
  }, [primaryCount, primaryQty, systemSize, processId]);

  const toggleLine = (id) => setSelections(prev => ({...prev, [id]: {...prev[id], include: !prev[id]?.include}}));
  // Editing a secondary qty marks it as user-overridden so subsequent formula
  // recomputes don't clobber it. Editing a Primary leaves secondaries in
  // formula-driven mode so the recompute effect re-derives them.
  const setLineQty = (id, q) => setSelections(prev => {
    const next = {...prev, [id]: {...prev[id], qty: Number(q) || 0}};
    const edited = processLines.find(l => l.Id === id);
    if(edited?.Role__c !== 'Primary'){
      next[id] = {...next[id], __qtyFromFormula: false};
    }
    return next;
  });

  const goTo = (s) => { setStep(s); setTransitioning(true); };
  const next = () => goTo(step + 1);
  const back = () => goTo(step - 1);

  // Compute preview line items
  const computeLines = () => {
    const out = [];
    processLines.forEach((l, i) => {
      const sel = selections[l.Id];
      if(!sel?.include) return;
      const p = org.get('Product2', l.Product__c);
      if(!p) return;
      const qty = sel.qty || l.Default_Quantity__c || 1;
      const unitPrice = Number(p.Unit_Price__c) || 0;
      out.push({
        Product2Id: l.Product__c,
        Quote_Process_Line__c: l.Id,
        Name: (i + 1) + ' · ' + p.Name,
        Description: p.Name + (l.Secondary_Formula__c ? ' (' + l.Secondary_Formula__c + ')' : ''),
        Quantity: qty,
        UnitPrice: unitPrice,
        TotalPrice: Math.round(qty * unitPrice * 100) / 100,
        Category__c: (l.Role__c === 'Primary' || l.Role__c === 'Secondary')
                      ? (p.Family === 'Strip Heat' ? 'Strip Heat' : 'Equipment')
                      : (l.Role__c === 'Standard' ? 'Labor' : 'Permit'),
        Event_Number__c: (i + 1) * 10,
      });
    });
    return out;
  };
  const previewLines = computeLines();
  const subtotal = previewLines.reduce((s, l) => s + l.TotalPrice, 0);
  const clientTotal = Math.round(subtotal * (1 + markupPct / 100) * 100) / 100;
  const proc = processId ? org.get('Quote_Process__c', processId) : null;

  const finish = () => {
    if(previewLines.length === 0){
      pushToast({msg: 'No lines selected — add at least one Primary before finishing', kind: 'warn'});
      return;
    }
    org.list('Quote', q => q.OpportunityId === oppId && q.Status !== 'Superseded' && q.Status !== 'Rejected')
       .forEach(q => org.update('Quote', q.Id, {Status: 'Superseded'}));
    const q = org.create('Quote', {
      Name: opp.Name + ' — Custom Q-' + String(org.list('Quote').length + 1).padStart(4, '0') + ' v1',
      QuoteNumber: 'Q-' + String(org.list('Quote').length).padStart(4, '0'),
      OpportunityId: oppId,
      Status: 'Presented',
      Version__c: (Math.max(0, ...org.list('Quote', x => x.OpportunityId === oppId).map(x => x.Version__c || 0)) || 0) + 1,
      Quote_Type__c: 'Custom - Itemized',
      // T8.M — Brand__c is required on Quote per schema. Inherit from parent Opp.
      Brand__c: opp?.Brand__c || 'WES',
      Markup_Percent__c: markupPct,
      ExpirationDate: addDays(todayISO(), 30),
      Subtotal: subtotal,
      Tax: 0,
      GrandTotal: clientTotal,
      Description: notes || ('Custom itemized quote — process: ' + (proc?.Name || '—') + '.'),
    });
    previewLines.forEach(l => org.create('QuoteLineItem', {
      ...l,
      QuoteId: q.Id,
      Source_OFP__c: anchorOfp?.Id || null,
    }));
    org.update('Opportunity', oppId, {
      SyncedQuoteId: q.Id,
      Amount: clientTotal,
      StageName: opp.StageName === 'Qualification' ? 'Proposal/Price Quote' : opp.StageName,
    });
    pushToast({msg: 'Custom Quote created with ' + previewLines.length + ' line items', kind: 'info'});
    onDone(q.Id);
  };

  const stepLabels = ['Process', 'Primary', 'Secondary', 'Standards', 'Options', 'Review'];
  const disabled = launching || transitioning;

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Quote" size={24}/>
          <div style={{flex:1}}>
            <div className="flow-step">Step {step} of 6 · Custom Bid · {stepLabels[step-1]}</div>
            <div className="title">Create Custom Quote — {opp.Name}</div>
          </div>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {launching ? (
            <FlowLoader key="launch" label="Launching Custom Quote flow…" onDone={() => setLaunching(false)}/>
          ) : transitioning ? (
            <FlowLoader key={'trans-' + step} label={'Loading Step ' + step + ' · ' + stepLabels[step-1] + '…'} onDone={() => setTransitioning(false)}/>
          ) : (<>
            {step === 1 && (
              <div>
                <div className="flow-screen-title">Select Quote Process</div>
                <div className="flow-screen-help">
                  The Quote Process drives which equipment, labor, and options are available on the downstream screens. The warm start pre-selects a process based on the anchor Floor Plan's system type{anchorPlan ? ` (${anchorPlan.Name} · ${anchorPlan.Primary_System_Type__c || '—'})` : ''}.
                </div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(2,1fr)',gap:10,marginBottom:14}}>
                  {processes.map(p => (
                    <label key={p.Id} className="flow-process-card" style={{borderColor: processId === p.Id ? '#1589ee' : '#dddbda', background: processId === p.Id ? '#f3f9ff' : '#fff'}}>
                      <input type="radio" name="proc" checked={processId === p.Id} onChange={() => setProcessId(p.Id)}/>
                      <div style={{marginLeft:8,flex:1}}>
                        <div style={{fontSize:14,fontWeight:600,color:'#080707'}}>{p.Name}</div>
                        <div style={{fontSize:12,color:'#706e6b',marginTop:2}}>{p.System_Type__c}</div>
                        <div style={{fontSize:12,color:'#3e3e3c',marginTop:4,lineHeight:1.4}}>{p.Description__c}</div>
                      </div>
                    </label>
                  ))}
                </div>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:12,marginBottom:10}}>
                  <div><label>Code Year</label>
                    <select value={codeYear} onChange={e => setCodeYear(e.target.value)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                      {['2015','2018','2021'].map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>
                  <div><label>System Size (tons)</label><input type="number" step="0.5" value={systemSize} onChange={e => setSystemSize(Number(e.target.value) || 0)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/></div>
                  <div><label>Markup % (client-facing)</label><input type="number" value={markupPct} onChange={e => setMarkupPct(Number(e.target.value) || 0)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/></div>
                </div>
                {anchorOfp && (
                  <div className="flow-note">Warm-started from OFP <strong>{anchorOfp.Plan_Number__c || '—'}</strong>{anchorPlan ? ' (plan ' + anchorPlan.Name + ')' : ''}. Selected Primary/Secondary lines on the next screens are pre-checked against the plan BOM.</div>
                )}
              </div>
            )}
            {step === 2 && (
              <CustomFlowLineTable
                title="Primary Equipment"
                help={'Pick the primary heating/cooling equipment. Uncheck defaults and check others as needed. Quantity defaults to 1; adjust for multi-unit homes.'}
                lines={linesByRole('Primary')}
                selections={selections}
                toggle={toggleLine}
                setQty={setLineQty}
                showFormula={false}
              />
            )}
            {step === 3 && (
              <CustomFlowLineTable
                title="Secondary Equipment"
                help={'Thermostats, linesets, coils, air handlers. Quantities are formula-driven — edit the number to override.'}
                lines={linesByRole('Secondary')}
                selections={selections}
                toggle={toggleLine}
                setQty={setLineQty}
                showFormula={true}
              />
            )}
            {step === 4 && (
              <CustomFlowLineTable
                title="Standard Labor"
                help={'Labor line items — included by default. Uncheck any that don\u2019t apply to this job.'}
                lines={linesByRole('Standard')}
                selections={selections}
                toggle={toggleLine}
                setQty={setLineQty}
                showFormula={false}
              />
            )}
            {step === 5 && (
              <CustomFlowLineTable
                title="Options &amp; Add-Ons"
                help={'Permits, warranty, insurance, and optional add-ons. Default selections reflect the plan BOM.'}
                lines={linesByRole('Option')}
                selections={selections}
                toggle={toggleLine}
                setQty={setLineQty}
                showFormula={false}
              />
            )}
            {step === 6 && (
              <div>
                <div className="flow-screen-title">Review &amp; Finish</div>
                <div className="flow-screen-help">Confirm the Quote Line Items that will be written. Finish creates the Quote, one QuoteLineItem per row below, and syncs the Opportunity.</div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginBottom:12,fontSize:13}}>
                  <div><div className="hl-fl">Process</div><div>{proc?.Name || '—'}</div></div>
                  <div><div className="hl-fl">System / Size</div><div>{proc?.System_Type__c || '—'} · {systemSize}T</div></div>
                  <div><div className="hl-fl">Code Year</div><div>{codeYear}</div></div>
                  <div><div className="hl-fl">Markup</div><div>{markupPct}%</div></div>
                </div>
                <table className="flow-dt">
                  <thead><tr><th>#</th><th>Product</th><th>Description</th><th style={{width:60,textAlign:'right'}}>Qty</th><th style={{width:90,textAlign:'right'}}>Unit Price</th><th style={{width:100,textAlign:'right'}}>Extended</th></tr></thead>
                  <tbody>
                    {previewLines.map((l, i) => {
                      const p = org.get('Product2', l.Product2Id);
                      return (<tr key={i}>
                        <td>{i + 1}</td>
                        <td style={{fontFamily:'monospace',fontSize:12}}>{p?.ProductCode || '—'}</td>
                        <td>{p?.Name}</td>
                        <td style={{textAlign:'right'}}>{l.Quantity}</td>
                        <td style={{textAlign:'right'}}>{USD(l.UnitPrice)}</td>
                        <td style={{textAlign:'right'}}>{USD(l.TotalPrice)}</td>
                      </tr>);
                    })}
                    <tr className="plan-total"><td colSpan="5" style={{textAlign:'right'}}>Internal Subtotal</td><td className="total" style={{textAlign:'right'}}>{USD(subtotal)}</td></tr>
                    <tr className="plan-total"><td colSpan="5" style={{textAlign:'right'}}>Markup ({markupPct}%)</td><td className="total" style={{textAlign:'right'}}>{USD(clientTotal - subtotal)}</td></tr>
                    <tr className="plan-total"><td colSpan="5" style={{textAlign:'right',color:'#04844b'}}>Client Grand Total</td><td className="total" style={{textAlign:'right',color:'#04844b'}}>{USD(clientTotal)}</td></tr>
                  </tbody>
                </table>
                <div style={{marginTop:10}}><label>Notes</label><textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,fontFamily:'inherit'}} placeholder="Anything the presenter should mention…"/></div>
              </div>
            )}
          </>)}
        </div>
        <div className="modal-foot">
          {!disabled && step > 1 && <button className="btn" onClick={back}>Back</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          {!disabled && step < 6 && <button className="btn primary" onClick={next}>Next</button>}
          {!disabled && step === 6 && <button className="btn primary" onClick={finish} disabled={previewLines.length === 0}>Finish &amp; Create Quote</button>}
        </div>
      </div>
    </div>
  );
}

/* ----- Custom flow datatable — used by screens 2-5 ----- */
function CustomFlowLineTable({title, help, lines, selections, toggle, setQty, showFormula}){
  if(!lines || lines.length === 0){
    return <div>
      <div className="flow-screen-title">{title}</div>
      <div className="flow-screen-help">{help}</div>
      <div className="flow-note">No lines available for this role in the selected Quote Process.</div>
    </div>;
  }
  const selCount = lines.filter(l => selections[l.Id]?.include).length;
  const subtotal = lines.reduce((s, l) => {
    const sel = selections[l.Id]; if(!sel?.include) return s;
    const p = org.get('Product2', l.Product__c); if(!p) return s;
    const qty = sel.qty || l.Default_Quantity__c || 1;
    return s + qty * (Number(p.Unit_Price__c) || 0);
  }, 0);
  return (
    <div>
      <div className="flow-screen-title">{title} <span style={{fontSize:12,fontWeight:400,color:'#706e6b',marginLeft:8}}>· {selCount} of {lines.length} selected</span></div>
      <div className="flow-screen-help">{help}</div>
      <table className="flow-dt">
        <thead>
          <tr>
            <th style={{width:36}}></th>
            <th style={{width:120}}>Product Code</th>
            <th>Product Name</th>
            {showFormula && <th style={{width:200}}>Formula</th>}
            <th style={{width:70,textAlign:'right'}}>Qty</th>
            <th style={{width:90,textAlign:'right'}}>Unit Price</th>
            <th style={{width:100,textAlign:'right'}}>Extended</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(l => {
            const p = org.get('Product2', l.Product__c);
            const sel = selections[l.Id] || {include: false, qty: l.Default_Quantity__c || 1};
            const qty = sel.qty || l.Default_Quantity__c || 1;
            const unitPrice = Number(p?.Unit_Price__c) || 0;
            const ext = p ? qty * unitPrice : 0;
            return (
              <tr key={l.Id} style={sel.include ? null : {opacity:0.55}}>
                <td><input type="checkbox" checked={!!sel.include} onChange={() => toggle(l.Id)}/></td>
                <td style={{fontFamily:'monospace',fontSize:12}}>{p?.ProductCode || '—'}</td>
                <td>{p?.Name || '—'}</td>
                {showFormula && <td style={{fontSize:12,color:'#3e3e3c',fontStyle:'italic'}}>{l.Secondary_Formula__c || '—'}</td>}
                <td style={{textAlign:'right'}}><input type="number" min="0" value={qty} onChange={e => setQty(l.Id, e.target.value)} style={{width:60,padding:'3px 6px',border:'1px solid #c9c7c5',borderRadius:3,fontSize:12,textAlign:'right'}}/></td>
                <td style={{textAlign:'right'}}>{USD(unitPrice)}</td>
                <td style={{textAlign:'right'}}>{sel.include ? USD(ext) : <span style={{color:'#a8a8a8'}}>—</span>}</td>
              </tr>
            );
          })}
          <tr className="plan-total"><td colSpan={showFormula ? 6 : 5} style={{textAlign:'right'}}>Running Subtotal (internal)</td><td className="total" style={{textAlign:'right'}}>{USD(subtotal)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

/* ============================================================
   CreateQuoteModal — dispatcher, the only registered component.
   WiredRecordPage passes {oppId, ofpId, onClose, onDone(qid)}.
   ============================================================ */
function CreateQuoteModal({oppId, ofpId, onClose, onDone}){
  const opp = org.get('Opportunity', oppId);
  if(!opp) return null;
  // T2.2: vocabulary changed. NC - Production keeps the 3-screen Production flow.
  // NC - Custom keeps the 6-screen custom flow. Retail / Commercial / Solar /
  // Solutions use the simple "stamp from OpportunityLineItems" path (T2.11).
  const t = opp.Type;
  if(t === 'New Construction - Production' || t === 'Builder - Production'){
    return <ProductionQuoteFlow oppId={oppId} onClose={onClose} onDone={onDone}/>;
  }
  if(t === 'New Construction - Custom' || t === 'Builder - Custom'){
    return <CustomQuoteFlow oppId={oppId} ofpId={ofpId} onClose={onClose} onDone={onDone}/>;
  }
  return <SimpleQuoteFromOliFlow oppId={oppId} onClose={onClose} onDone={onDone}/>;
}

/* ============================================================
   SimpleQuoteFromOliFlow (T2.11) — stamp a Quote from an Opportunity's
   OpportunityLineItems. Mirrors what real Salesforce does when you click
   "New Quote" on an Opportunity that already has Products. Optionally
   syncs the new Quote back to the Opportunity.
   ============================================================ */
function SimpleQuoteFromOliFlow({oppId, onClose, onDone}){
  useOrg();
  const opp = ORG().get('Opportunity', oppId);
  const olis = ORG().query('OpportunityLineItem', {where: o => o.OpportunityId === oppId});

  const [quoteName, setQuoteName] = React.useState(`${opp?.Name || 'Quote'} v1`);
  // T8.M — `syncBack` was a checkbox on the create-quote screen; Matt
  // called it out as a regression because requiring the user to leave it
  // checked AND then run the separate Stop Sync / Start Sync action on
  // the Quote afterward was a redundant two-step. Always sync the new
  // Quote back to its parent Opportunity at create time. (If a future
  // need surfaces for "create without syncing," re-introduce the opt-out
  // as a kebab-menu option on the Quote, not on the create modal.)
  const [syncBack /* always true; checkbox removed */]  = React.useState(true);

  if(!opp){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Opportunity not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load opportunity {oppId}.</div>
        </div>
      </div>
    );
  }

  if(olis.length === 0){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()} style={{minWidth: 480}}>
          <div className="modal-head">
            <span className="title">No products to quote</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            <p>This Opportunity doesn't have any products yet. Add Products first, then come back to create a Quote.</p>
          </div>
          <div className="modal-foot">
            <button className="btn-primary" onClick={onClose}>OK</button>
          </div>
        </div>
      </div>
    );
  }

  const subtotal = olis.reduce((s, o) => s + (Number(o.UnitPrice) || 0) * (Number(o.Quantity) || 0), 0);

  const submit = () => {
    const today = new Date().toISOString().slice(0, 10);
    const exp = new Date(); exp.setDate(exp.getDate() + 30);
    const expIso = exp.toISOString().slice(0, 10);

    const q = org.create('Quote', {
      Name: quoteName || `${opp.Name} Quote`,
      OpportunityId: opp.Id,
      AccountId: opp.AccountId,
      ContactId: opp.ContactId,
      Pricebook2Id: opp.Pricebook2Id || null,
      Status: 'Draft',
      ExpirationDate: expIso,
      Brand__c: opp.Brand__c,
      OwnerId: opp.OwnerId,
    });

    for(const o of olis){
      org.create('QuoteLineItem', {
        Name: o.Name,
        QuoteId: q.Id,
        Product2Id: o.Product2Id,
        Quantity: o.Quantity,
        UnitPrice: o.UnitPrice,
        Description: o.Description,
      });
    }

    if(syncBack){
      org.update('Opportunity', opp.Id, { SyncedQuoteId: q.Id });
    }

    pushToast({msg: `Quote created with ${olis.length} line item${olis.length === 1 ? '' : 's'}`, kind: 'success'});
    if(onDone) onDone(q.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{minWidth: 540}}>
        <div className="modal-head">
          <span className="title">New Quote</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding: '0 0 12px 0', color: '#706e6b', fontSize: 13}}>
            Stamps a Quote from the Opportunity's existing {olis.length} product{olis.length === 1 ? '' : 's'} (subtotal {USD(subtotal)}).
          </div>
          <div className="dg-field" style={{marginTop: 8}}>
            <div className="label">Quote Name</div>
            <input className="ap-input" type="text" value={quoteName}
                   onChange={e => setQuoteName(e.target.value)} autoFocus/>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!quoteName.trim()} onClick={submit}>
            Create Quote
          </button>
        </div>
      </div>
    </div>
  );
}

registerComponent('CreateQuoteModal', CreateQuoteModal);
