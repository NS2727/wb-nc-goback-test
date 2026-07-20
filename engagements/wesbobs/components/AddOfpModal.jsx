/* ============================================================
   AddOfpModal — Add Floor Plan(s) to an existing Opportunity.

   Mirrors the plan Repeater UX from NewOpportunityModal, but scoped
   to plans on the parent Builder Account that aren't already stamped
   on this Opp. Each selected row stamps a fresh
   Opportunity_Floor_Plan__c via snapshotFpToOfp — same CPQ-style
   snapshot path used at Opp creation, so downstream Bid Matrix /
   Quote flows work identically.

   Props: {oppId, onClose, onAdded(count)}
   N.8: signature aligned with the other bespoke modals
   (SpawnWorkOrdersModal({projectId}), CandidatesModal({appointmentId}))
   — was taking a {params} bag that the caller in runtime/app.jsx
   never actually passed, which short-circuited the modal to null.
   ============================================================ */

function AddOfpModal({oppId, onClose, onAdded}){
  useOrg();
  const opp = oppId ? org.get('Opportunity', oppId) : null;
  const accId = opp?.AccountId;
  const allPlans = accId
    ? org.list('Floor_Plan__c', p => p.Builder_Account__c === accId && p.Status__c === 'Active')
    : [];
  const existingOfps = oppId
    ? org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId)
    : [];
  const alreadyOnOpp = new Set(existingOfps.map(o => o.Floor_Plan__c));
  const availablePlans = allPlans.filter(p => !alreadyOnOpp.has(p.Id));

  const [planRows, setPlanRows] = React.useState([{key: Date.now(), planId: ''}]);
  const addPlanRow    = ()          => setPlanRows(rs => [...rs, {key: Date.now() + Math.random(), planId: ''}]);
  const setRowPlan    = (key, pid)  => setPlanRows(rs => rs.map(r => r.key === key ? {...r, planId: pid} : r));
  const removePlanRow = (key)       => setPlanRows(rs => rs.length <= 1 ? [{key: Date.now(), planId: ''}] : rs.filter(r => r.key !== key));

  const selectedPlanIds = Array.from(new Set(planRows.map(r => r.planId).filter(Boolean)));
  const canSubmit = selectedPlanIds.length > 0;

  const submit = () => {
    selectedPlanIds.forEach(pid => {
      const snap = typeof snapshotFpToOfp === 'function' ? snapshotFpToOfp(pid) : {};
      const fp = org.get('Floor_Plan__c', pid);
      const ofpName = (fp?.Name || 'Plan') + ' \u2014 ' + (opp?.Name || 'Opportunity');
      org.create('Opportunity_Floor_Plan__c', {
        Name: ofpName,
        Opportunity__c: oppId,
        Floor_Plan__c: pid,
        Status__c: 'Planned',
        ...(snap || {}),
      });
    });
    pushToast({msg: selectedPlanIds.length + ' floor plan' + (selectedPlanIds.length === 1 ? '' : 's') + ' added to Opportunity', kind: 'info'});
    onAdded(selectedPlanIds.length);
  };

  if(!opp) return null;

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Opportunity_Floor_Plan__c" size={24}/>
          <span className="title">Add Floor Plan(s)</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding:'10px 12px',background:'#f3f9ff',border:'1px solid #b3d4ff',borderRadius:4,fontSize:12,color:'#3e3e3c',marginBottom:14}}>
            Adding to <strong>{opp.Name}</strong>. New rows stamp from the current Floor Plan template; later edits to the template stay isolated until you Resync.
          </div>
          <div style={{display:'flex',alignItems:'baseline',gap:8,marginBottom:6}}>
            <div style={{fontSize:14,fontWeight:700,color:'#080707'}}>Floor Plans to Add <span className="required">*</span></div>
            <div style={{fontSize:11,color:'#706e6b',fontStyle:'italic'}}>· Repeater screen component</div>
          </div>
          {availablePlans.length === 0 ? (
            allPlans.length === 0
              ? <div className="rl-empty">This builder has no active floor plans. Add one from the Builder Account page first.</div>
              : <div className="rl-empty">All active floor plans for this builder are already on this Opportunity.</div>
          ) : (
            <div className="repeater">
              <div className="repeater-head">
                <div style={{flex:'0 0 36px'}}></div>
                <div style={{flex:'1 1 auto'}}>Floor Plan</div>
                <div style={{flex:'0 0 100px'}}>Plan #</div>
                <div style={{flex:'0 0 80px'}}>Sq Ft</div>
                <div style={{flex:'0 0 110px'}}>System</div>
                <div style={{flex:'0 0 40px'}}></div>
              </div>
              {planRows.map((row, idx) => {
                const selectedPlan = row.planId ? availablePlans.find(p => p.Id === row.planId) : null;
                const takenElsewhere = new Set(planRows.filter(r => r.key !== row.key && r.planId).map(r => r.planId));
                const rowOptions = availablePlans.filter(p => !takenElsewhere.has(p.Id));
                return (
                  <div key={row.key} className="repeater-row">
                    <div style={{flex:'0 0 36px',textAlign:'center',color:'#706e6b',fontSize:12,fontWeight:600}}>{idx + 1}</div>
                    <div style={{flex:'1 1 auto'}}>
                      <select value={row.planId} onChange={e => setRowPlan(row.key, e.target.value)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,background:'#fff'}}>
                        <option value="">--None--</option>
                        {rowOptions.map(p => (<option key={p.Id} value={p.Id}>{p.Name}</option>))}
                      </select>
                    </div>
                    <div style={{flex:'0 0 100px',fontSize:13,color:'#3e3e3c'}}>{selectedPlan?.Plan_Number__c || <span style={{color:'#a8a8a8'}}>—</span>}</div>
                    <div style={{flex:'0 0 80px',fontSize:13,color:'#3e3e3c'}}>{selectedPlan?.Square_Footage__c?.toLocaleString() || <span style={{color:'#a8a8a8'}}>—</span>}</div>
                    <div style={{flex:'0 0 110px',fontSize:12,color:'#3e3e3c'}}>{selectedPlan?.Primary_System_Type__c || <span style={{color:'#a8a8a8'}}>—</span>}</div>
                    <div style={{flex:'0 0 40px',textAlign:'right'}}>
                      <button type="button" className="repeater-remove" onClick={() => removePlanRow(row.key)} title="Remove row" aria-label="Remove row">×</button>
                    </div>
                  </div>
                );
              })}
              <div style={{padding:'10px 12px',borderTop:'1px solid #dddbda',background:'#fafaf9'}}>
                <button type="button" className="btn" onClick={addPlanRow} disabled={selectedPlanIds.length >= availablePlans.length}>+ Add Another Floor Plan</button>
                <span style={{marginLeft:12,fontSize:12,color:'#706e6b'}}>{selectedPlanIds.length} of {availablePlans.length} available plan{availablePlans.length === 1 ? '' : 's'} selected</span>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={!canSubmit}>Add to Opportunity</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('AddOfpModal', AddOfpModal);
