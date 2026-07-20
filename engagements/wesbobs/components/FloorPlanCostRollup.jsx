/* ============================================================
   FloorPlanCostRollup — "Cost Rollup" tile rendered aboveTabs
   on a Floor_Plan__c record page. Uses computePlanRollup to
   aggregate the live child Floor_Plan_Product__c lines into a
   4-up subtotals grid (Equipment / Labor+Supplies / Accessory /
   Total Per Plan) and surfaces a count of downstream OFP stamps.

   Props: {record}  — the Floor_Plan__c record (slot contract)
   ============================================================ */

function FloorPlanCostRollup({record}){
  useOrg();
  const rec = record;
  if(!rec?.Id) return null;

  const rollup = computePlanRollup(rec.Id);
  const ofps = org.list('Opportunity_Floor_Plan__c', f => f.Floor_Plan__c === rec.Id);

  return (
    <div className="tile" style={{marginBottom:12}}>
      <div className="tile-header">
        <span className="title">Cost Rollup</span>
        <span className="count">
          Live-computed from {rollup.BOMLineCount} BOM line{rollup.BOMLineCount === 1 ? '' : 's'}
          {' · '}
          {ofps.length} OFP stamp{ofps.length === 1 ? '' : 's'} downstream
        </span>
      </div>
      <div style={{padding:'14px 16px',display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:16}}>
        <div>
          <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>EQUIPMENT</div>
          <div style={{fontSize:18,fontWeight:700,color:'#032d60'}}>{USD(rollup.EquipmentSubtotal)}</div>
        </div>
        <div>
          <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>LABOR + SUPPLIES</div>
          <div style={{fontSize:18,fontWeight:700,color:'#032d60'}}>{USD(rollup.LaborSubtotal)}</div>
        </div>
        <div>
          <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>ACCESSORY</div>
          <div style={{fontSize:18,fontWeight:700,color:'#032d60'}}>{USD(rollup.AccessorySubtotal)}</div>
        </div>
        <div>
          <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>TOTAL PER PLAN</div>
          <div style={{fontSize:20,fontWeight:700,color:'#04844b'}}>{USD(rollup.TotalPerPlan)}</div>
        </div>
      </div>
      <div style={{padding:'0 16px 12px',fontSize:11,color:'#706e6b',fontStyle:'italic'}}>
        Roll-up summary fields on Floor_Plan__c, fed by Master-Detail child Floor_Plan_Product__c. Edits to the BOM update the rollup in real time and flag downstream OFP snapshots as drifted.
      </div>
    </div>
  );
}

registerComponent('FloorPlanCostRollup', FloorPlanCostRollup);
