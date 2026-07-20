/* ============================================================
   NewFloorPlanModal — Single-screen modal for creating a new
   Floor_Plan__c (Production Builder plan template).

   Floor_Plan__c is child of Builder_Account__c (not AccountId)
   in v2 schema; Status__c picklist, Code_Year__c picklist,
   Primary_System_Type__c picklist.

   Props: {params:{defaultAccountId}, onClose, onCreated(fpId)}
   ============================================================ */

function NewFloorPlanModal({params, onClose, onCreated}){
  useOrg();
  const defaultAccountId = params?.defaultAccountId || params?.accountId || '';
  const builders = org.list('Account', a => a.Type === 'Builder');

  const [form, setForm] = React.useState({
    Name: '',
    Builder_Account__c: defaultAccountId || builders[0]?.Id || '',
    Plan_Number__c: '',
    Square_Footage__c: '',
    Stories__c: 1,
    Bedrooms__c: 3,
    Bathrooms__c: 2,
    Primary_System_Type__c: 'Heat Pump + Air Handler',
    Code_Year__c: '2021',
    Status__c: 'Active',
    Revision__c: 'R1',
  });
  const canSubmit = !!form.Name && !!form.Builder_Account__c;

  const submit = () => {
    const fp = org.create('Floor_Plan__c', {
      ...form,
      Square_Footage__c: Number(form.Square_Footage__c) || 0,
      Stories__c:        Number(form.Stories__c)        || 0,
      Bedrooms__c:       Number(form.Bedrooms__c)       || 0,
      Bathrooms__c:      Number(form.Bathrooms__c)      || 0,
    });
    pushToast({msg: 'Floor Plan "' + form.Name + '" created', kind: 'info'});
    onCreated(fp.Id);
  };

  const systemTypeValues = ['Heat Pump + Air Handler','Gas Furnace + AC','Ductless Multi-Split','Ductless 1:1','VRF'];
  const codeYearValues   = ['2015','2018','2021'];
  const statusValues     = ['Active','Retired','Draft'];

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Floor_Plan__c" size={24}/>
          <span className="title">New Floor Plan</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px 24px'}}>
            <div><label>Plan Name <span className="required">*</span></label>
              <input value={form.Name} onChange={e => setForm({...form, Name: e.target.value})} placeholder="e.g. Plan 2230" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Builder Account <span className="required">*</span></label>
              <select value={form.Builder_Account__c} onChange={e => setForm({...form, Builder_Account__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                <option value="">—</option>
                {builders.map(b => (<option key={b.Id} value={b.Id}>{b.Name}</option>))}
              </select>
              <div className="hint">Only Builder Accounts can own Floor Plans.</div>
            </div>
            <div><label>Plan Number</label>
              <input value={form.Plan_Number__c} onChange={e => setForm({...form, Plan_Number__c: e.target.value})} placeholder="2230" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Square Footage</label>
              <input type="number" value={form.Square_Footage__c} onChange={e => setForm({...form, Square_Footage__c: e.target.value})} placeholder="2230" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Stories</label>
              <input type="number" min="1" max="3" value={form.Stories__c} onChange={e => setForm({...form, Stories__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Bedrooms</label>
              <input type="number" min="0" value={form.Bedrooms__c} onChange={e => setForm({...form, Bedrooms__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Bathrooms</label>
              <input type="number" min="0" step="0.5" value={form.Bathrooms__c} onChange={e => setForm({...form, Bathrooms__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Primary System Type</label>
              <select value={form.Primary_System_Type__c} onChange={e => setForm({...form, Primary_System_Type__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {systemTypeValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div><label>Code Year</label>
              <select value={form.Code_Year__c} onChange={e => setForm({...form, Code_Year__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {codeYearValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div><label>Status</label>
              <select value={form.Status__c} onChange={e => setForm({...form, Status__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {statusValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div><label>Revision</label>
              <input value={form.Revision__c} onChange={e => setForm({...form, Revision__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
          </div>
          <div className="flow-note" style={{marginTop:14}}>After creation, add Floor Plan Product rows on the Bill of Materials tab to define the per-plan BOM. The BOM is what drives the Bid Matrix rollup on downstream Opportunities.</div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={!canSubmit}>Save Floor Plan</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewFloorPlanModal', NewFloorPlanModal);
