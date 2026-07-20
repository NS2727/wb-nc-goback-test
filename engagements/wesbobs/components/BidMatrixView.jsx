/* ============================================================
   BidMatrixView — builder-facing matrix rendered as the "Bid Matrix"
   tab on Production-Builder Quote records. Rows are the Opportunity
   Floor Plans (OFPs) on the Quote's Opportunity; columns mirror the
   Bob's Heating bid sheet.

   In real Salesforce: this would be an embedded Screen Flow that
   joins Opportunity_Floor_Plan__c → Floor_Plan__c → Floor_Plan_Product__c
   → Product2, rendered in an LWC tabContent slot on the Quote page.

   Read-only: to change a SKU, edit the Floor Plan template; to change
   counts (Supply/Return, RVSX50, Jumper duct), edit the OFP.
   ============================================================ */

function resolveOfpMatrixRow(ofp){
  if(!ofp) return null;
  // Source equipment from the OFP's systems (per-bid snapshot) so the matrix and
  // PDFs match the bid editor exactly — including Coil, Furnace, and ductless heads.
  const systems = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === ofp.Id)
    .sort((a, b) => (a.System_Number__c || 0) - (b.System_Number__c || 0));
  const s1 = systems[0] || {};
  const code = (v) => v ? { ProductCode: v } : null;
  const heads = bidSystemHeadCodes(s1).map(c => ({ ProductCode: c }));
  return {
    ofp,
    systems,
    outdoor:    code(s1.Outdoor_Unit__c),
    coil:       code(s1.Coil__c),
    airHandler: code(s1.Air_Handler__c),
    furnace:    code(s1.Furnace__c),
    stripHeat:  code(s1.Strip_Heat__c),
    heads,
  };
}

function BidMatrixView({record}){
  useOrg();
  // Layout slot contract passes the full record (the Quote).
  const quote = record;
  if(!quote) return null;
  const lines = org.list('QuoteLineItem', l => l.QuoteId === quote.Id);

  // Resolve OFPs: prefer QLI.Source_OFP__c, fallback to Opp's OFPs.
  let ofpIds = Array.from(new Set(lines.map(l => l.Source_OFP__c).filter(Boolean)));
  if(ofpIds.length === 0 && quote.OpportunityId){
    ofpIds = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === quote.OpportunityId)
             .map(o => o.Id);
  }
  const rows = ofpIds
    .map(id => resolveOfpMatrixRow(org.get('Opportunity_Floor_Plan__c', id)))
    .filter(Boolean);

  const priceFor = (ofpId) => {
    const qliSum = lines.filter(l => l.Source_OFP__c === ofpId)
                        .reduce((s, l) => s + (Number(l.TotalPrice) || 0), 0);
    if(qliSum) return qliSum;
    const ofp = org.get('Opportunity_Floor_Plan__c', ofpId);
    return Number(ofp?.Total_Per_Lot__c) || 0;
  };
  const grand = rows.reduce((s, r) => s + priceFor(r.ofp.Id), 0);

  return (
    <div className="tile">
      <div className="tile-header">
        <Icon sobj="QuoteLineItem" size={20}/>
        <span className="title">Bid Matrix — Builder-Facing</span>
        <span className="count">({rows.length} plans · {USD(grand)} total)</span>
        <div className="actions" style={{marginLeft:'auto',fontSize:11,color:'#706e6b'}}>
          Read-only · simulated via embedded Screen Flow
        </div>
      </div>
      <div style={{padding:12, overflowX:'auto'}}>
        <table className="bm">
          <thead>
            <tr>
              <th style={{minWidth:80}}>Plan</th>
              <th style={{minWidth:90}}>Revised</th>
              <th style={{minWidth:130}}>Outdoor Unit</th>
              <th style={{minWidth:120}}>Coil</th>
              <th style={{minWidth:130}}>Air-Handler</th>
              <th style={{minWidth:120}}>Furnace</th>
              <th style={{minWidth:110}}>Strip-Heat</th>
              <th style={{minWidth:140}}>Indoor Heads</th>
              <th style={{minWidth:90}}>Supply/Return</th>
              <th style={{minWidth:70}}>RVSX50</th>
              <th style={{minWidth:80}}>Jumper duct</th>
              <th style={{minWidth:100, textAlign:'right'}}>Price</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.ofp.Id}>
                <td className="plan">
                  <a className="link"
                     onClick={()=> navigate('#/o/Opportunity_Floor_Plan__c/'+r.ofp.Id)}>
                    {r.ofp.Plan_Number__c}
                  </a>
                </td>
                <td>{r.ofp.LastModifiedDate ? String(r.ofp.LastModifiedDate).slice(0,10) : '—'}</td>
                <td style={{fontFamily:'monospace', fontSize:12}}>{r.outdoor?.ProductCode || '—'}</td>
                <td style={{fontFamily:'monospace', fontSize:12}}>{r.coil?.ProductCode || '—'}</td>
                <td style={{fontFamily:'monospace', fontSize:12}}>{r.airHandler?.ProductCode || '—'}</td>
                <td style={{fontFamily:'monospace', fontSize:12}}>{r.furnace?.ProductCode || '—'}</td>
                <td style={{fontFamily:'monospace', fontSize:12}}>{r.stripHeat?.ProductCode || '—'}</td>
                <td style={{fontFamily:'monospace', fontSize:12}}>{r.heads && r.heads.length ? r.heads.map(h=>h.ProductCode).join(' · ') : '—'}</td>
                <td style={{textAlign:'center'}}>{r.ofp.Supply_Return_Ratio__c || '—'}</td>
                <td style={{textAlign:'center'}}>{r.ofp.RVSX50_Count__c ?? '—'}</td>
                <td style={{textAlign:'center'}}>{r.ofp.Jumper_Duct_Count__c ?? '—'}</td>
                <td className="total" style={{textAlign:'right'}}>{USD(priceFor(r.ofp.Id))}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan="12" style={{textAlign:'center',color:'#706e6b',padding:'18px 8px',fontStyle:'italic'}}>
                No floor plans on this Quote yet.
              </td></tr>
            )}
            {rows.length > 0 && (
              <tr className="plan-total">
                <td colSpan="11" style={{textAlign:'right'}}>Grand Total</td>
                <td className="total" style={{textAlign:'right'}}>{USD(grand)}</td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="flow-note" style={{marginTop:12}}>
          This matrix is rendered by an embedded Screen Flow that joins <strong>Opportunity_Floor_Plan__c</strong> → <strong>Floor_Plan__c</strong> → <strong>Floor_Plan_Product__c</strong> → <strong>Product2</strong>. The <strong>Floor Plan</strong> is a reusable template — when it's added to an Opportunity, the estimator pulls it down to the <strong>Opportunity Floor Plan</strong> and is free to adjust the plan identifier, SKUs, equipment, and counts for this deal. The template provides the starting point; edits made on the OFP only affect this bid (an OFP that ends up identical to its template is perfectly fine). Open a plan in the editor to modify it.
        </div>
      </div>
    </div>
  );
}

registerComponent('BidMatrixView', BidMatrixView);
