/* ============================================================
   NewFloorPlanProductModal — Create or edit a single
   Floor_Plan_Product__c (BOM line) on a Floor Plan template.

   Dual-purpose:
     - Create mode:  {params:{defaultFloorPlanId}, onClose, onCreated}
     - Edit mode:    {params:{editLineId},         onClose, onCreated}

   v2 field surface:
     Floor_Plan__c, Product__c, Quantity__c, Unit_Price__c,
     Category__c, Event_Number__c, Optional__c, Note__c
   ============================================================ */

function NewFloorPlanProductModal({params, onClose, onCreated}){
  useOrg();
  const defaultFloorPlanId = params?.defaultFloorPlanId || params?.planId || params?.plan || '';
  const editLineId         = params?.editLineId || params?.id || '';

  const plans    = org.list('Floor_Plan__c');
  const products = org.list('Product2', p => p.IsActive);

  const existingRec = editLineId ? org.get('Floor_Plan_Product__c', editLineId) : null;
  const isEdit = !!existingRec;

  const [form, setForm] = React.useState(() => existingRec ? {
    Floor_Plan__c:   existingRec.Floor_Plan__c,
    Product__c:      existingRec.Product__c || '',
    Quantity__c:     existingRec.Quantity__c || 1,
    Category__c:     existingRec.Category__c || 'Equipment',
    Event_Number__c: existingRec.Event_Number__c || 10,
    Optional__c:     !!existingRec.Optional__c,
    Note__c:         existingRec.Note__c || '',
  } : {
    Floor_Plan__c:   defaultFloorPlanId || plans[0]?.Id || '',
    Product__c:      '',
    Quantity__c:     1,
    Category__c:     'Equipment',
    Event_Number__c: 10,
    Optional__c:     false,
    Note__c:         '',
  });

  const prod = form.Product__c    ? org.get('Product2',      form.Product__c)    : null;
  const plan = form.Floor_Plan__c ? org.get('Floor_Plan__c', form.Floor_Plan__c) : null;
  const canSubmit = !!form.Floor_Plan__c && !!form.Product__c;

  const existingLines = form.Floor_Plan__c
    ? org.list('Floor_Plan_Product__c', f => f.Floor_Plan__c === form.Floor_Plan__c)
    : [];
  const suggestedEventNumber = existingLines.length
    ? (Math.max(...existingLines.map(l => l.Event_Number__c || 0)) + 10)
    : 10;

  React.useEffect(() => {
    if(isEdit) return; // don't auto-bump event # when editing an existing line
    setForm(f => ({...f, Event_Number__c: suggestedEventNumber}));
    // eslint-disable-next-line
  }, [form.Floor_Plan__c]);

  const submit = () => {
    const displayName = (plan?.Name || 'Plan') + ' · ' + (prod?.Name || 'Product');
    const unitPrice   = prod?.Unit_Price__c || existingRec?.Unit_Price__c || 0;

    if(isEdit){
      org.update('Floor_Plan_Product__c', editLineId, {
        ...form,
        Name:            displayName,
        Unit_Price__c:   unitPrice,
        Quantity__c:     Number(form.Quantity__c)     || 1,
        Event_Number__c: Number(form.Event_Number__c) || 10,
      });
      pushToast({msg: 'BOM line updated on ' + (plan?.Name || 'plan'), kind: 'info'});
      onCreated(editLineId);
      return;
    }

    const fpp = org.create('Floor_Plan_Product__c', {
      ...form,
      Name:            displayName,
      Unit_Price__c:   unitPrice,
      Quantity__c:     Number(form.Quantity__c)     || 1,
      Event_Number__c: Number(form.Event_Number__c) || 10,
    });
    pushToast({msg: 'BOM line added to ' + (plan?.Name || 'plan'), kind: 'info'});
    onCreated(fpp.Id);
  };

  const categoryValues = ['Equipment','Strip Heat','Thermostat','Supplies','Accessory','Fan','Labor','Permit','Note'];

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Floor_Plan_Product__c" size={24}/>
          <span className="title">{isEdit ? 'Edit BOM Line' : 'Add BOM Line'}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px 24px'}}>
            <div style={{gridColumn:'1/3'}}><label>Floor Plan <span className="required">*</span></label>
              <select value={form.Floor_Plan__c} onChange={e => setForm({...form, Floor_Plan__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}} disabled={!!defaultFloorPlanId || isEdit}>
                <option value="">—</option>
                {plans.map(p => {
                  const acc = org.get('Account', p.Builder_Account__c);
                  return (<option key={p.Id} value={p.Id}>{p.Name} ({acc?.Name || '—'})</option>);
                })}
              </select>
            </div>
            <div style={{gridColumn:'1/3'}}><label>Product <span className="required">*</span></label>
              <select value={form.Product__c} onChange={e => setForm({...form, Product__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                <option value="">—</option>
                {products.map(p => (<option key={p.Id} value={p.Id}>{p.ProductCode} — {p.Name} ({USD(p.Unit_Price__c)})</option>))}
              </select>
              {prod && <div className="hint" style={{marginTop:4}}>{prod.Manufacturer__c || '—'} · {prod.Family || '—'} · <strong>{USD(prod.Unit_Price__c)}</strong></div>}
            </div>
            <div><label>Quantity <span className="required">*</span></label>
              <input type="number" min="0" step="0.5" value={form.Quantity__c} onChange={e => setForm({...form, Quantity__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Category</label>
              <select value={form.Category__c} onChange={e => setForm({...form, Category__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {categoryValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div><label>Event #</label>
              <input type="number" value={form.Event_Number__c} onChange={e => setForm({...form, Event_Number__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
              <div className="hint">Sequence for BOM ordering.</div>
            </div>
            <div><label className="checkbox-row" style={{marginTop:18}}>
              <input type="checkbox" checked={form.Optional__c} onChange={e => setForm({...form, Optional__c: e.target.checked})}/>Optional line
            </label></div>
            <div style={{gridColumn:'1/3'}}><label>Note</label>
              <textarea rows={2} value={form.Note__c} onChange={e => setForm({...form, Note__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,fontFamily:'inherit'}} placeholder="e.g. 1 per indoor head"/>
            </div>
          </div>
          {prod && form.Quantity__c > 0 && (
            <div style={{marginTop:14,padding:10,background:'#f3f9ff',borderRadius:4,fontSize:13,display:'flex',justifyContent:'space-between'}}>
              <div><strong>Line Extended</strong> · {form.Quantity__c} × {USD(prod.Unit_Price__c)}</div>
              <div style={{fontWeight:700,color:'#032d60'}}>{USD((Number(form.Quantity__c) || 0) * (prod.Unit_Price__c || 0))}</div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={!canSubmit}>{isEdit ? 'Save Changes' : 'Save BOM Line'}</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewFloorPlanProductModal', NewFloorPlanProductModal);
