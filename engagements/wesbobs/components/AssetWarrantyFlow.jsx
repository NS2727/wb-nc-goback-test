// @salesforce-equivalent: ScreenFlow (AssetWarrantyFlow)
// @invoked-from: Asset record page — "New Warranty" header action button
// C19/Q33: Screen flow (NOT a quick action) launched from the Asset actions section.
// Prefills Owner (record owner), Brand (from asset.Brand__c), Asset (current record).
// Asset warranties only — no master warranty terms; standard fields, trimmed.
(function () {

function AssetWarrantyFlow({ record, sobj, id, onClose }) {
  useOrg();
  const asset = record || (id ? ORG().get('Asset', id) : null);
  if (!asset) return null;

  // Owner is always the running user; Brand defaults to the user's assigned
  // (default) brand when set, else the Asset's brand, else WES. Start Date and
  // Registered On are pulled from the Asset's install date.
  const user = (window.__POC__ && window.__POC__.perms && window.__POC__.perms.getActiveUser)
    ? window.__POC__.perms.getActiveUser() : null;
  const brand = (user && user.Brand__c) || asset.Brand__c || 'WES';
  const installDate = asset.InstallDate || null;

  const warrantyTypeValues = (() => {
    try {
      const vals = window.__POC__?.schema?.objects?.AssetWarranty?.fields?.WarrantyType?.picklistValues || [];
      return vals.map(v => v.fullName);
    } catch(_) {
      return ['Manufacturer Standard', 'Extended', 'Labor', 'Parts', 'Other'];
    }
  })();

  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = React.useState({
    Name: (asset.Name || 'Asset') + ' Warranty',
    AssetId: asset.Id,
    OwnerId: (user && user.Id) || asset.OwnerId || null,
    Brand__c: brand,
    WarrantyType: warrantyTypeValues[0] || 'Manufacturer Standard',
    StartDate: installDate || today,
    RegisteredOn__c: installDate || today,
    EndDate: '',
    WarrantyTerms: '',
    IsActive: true,
  });
  const [step, setStep] = React.useState('form'); // 'form' | 'done'
  const [createdId, setCreatedId] = React.useState(null);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  function submit() {
    if (!form.WarrantyType) { pushToast({ msg: 'Warranty Type is required.', kind: 'warn' }); return; }
    const warranty = ORG().create('AssetWarranty', {
      Name:         form.Name,
      AssetId:      form.AssetId,
      OwnerId:      form.OwnerId || null,
      Brand__c:     form.Brand__c,
      WarrantyType: form.WarrantyType,
      StartDate:    form.StartDate || null,
      RegisteredOn__c: form.RegisteredOn__c || null,
      EndDate:      form.EndDate   || null,
      WarrantyTerms: form.WarrantyTerms || null,
      IsActive:     form.IsActive,
    });
    setCreatedId(warranty.Id);
    setStep('done');
    pushToast({ msg: 'Asset Warranty created: ' + warranty.Name, kind: 'success' });
  }

  const inp = { width:'100%', padding:'8px 10px', border:'1px solid #c9c7c5', borderRadius:4, fontSize:13, boxSizing:'border-box', fontFamily:'inherit' };
  const lbl = { fontSize:12, fontWeight:600, color:'#3e3e3c', display:'block', marginBottom:4 };

  return (
    <div style={{position:'fixed',inset:0,zIndex:9000,background:'rgba(0,0,0,.4)',display:'flex',alignItems:'center',justifyContent:'center'}}
         onMouseDown={e=>{if(e.target===e.currentTarget) onClose&&onClose();}}>
      <div style={{width:'min(560px,96vw)',background:'#fff',borderRadius:10,overflow:'hidden',boxShadow:'0 8px 32px rgba(0,0,0,.18)'}}>
        <div style={{background:'#032d60',color:'#fff',padding:'16px 20px',display:'flex',alignItems:'center',gap:10}}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
          <span style={{fontSize:16,fontWeight:700}}>New Asset Warranty</span>
          <button onClick={()=>onClose&&onClose()} style={{marginLeft:'auto',background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:20}}>&times;</button>
        </div>

        {step === 'done' ? (
          <div style={{padding:'40px 24px',textAlign:'center'}}>
            <div style={{fontSize:48,marginBottom:12,color:'#3ba755'}}>&#10003;</div>
            <div style={{fontSize:16,fontWeight:700,color:'#032d60',marginBottom:8}}>Warranty Created</div>
            <div style={{fontSize:13,color:'#706e6b',marginBottom:20}}>The warranty has been linked to {asset.Name}.</div>
            <div style={{display:'flex',gap:10,justifyContent:'center'}}>
              <button className="btn" onClick={()=>onClose&&onClose()}>Close</button>
              {createdId && <button className="btn primary" onClick={()=>{onClose&&onClose();navigate('#/o/AssetWarranty/'+createdId);}}>View Warranty</button>}
            </div>
          </div>
        ) : (
          <>
            <div style={{padding:'20px 24px',display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
              <div style={{gridColumn:'1/3'}}>
                <label style={lbl}>Warranty Name</label>
                <input style={inp} value={form.Name} onChange={e=>set('Name',e.target.value)} />
              </div>
              <div>
                <label style={lbl}>Brand</label>
                <select style={inp} value={form.Brand__c} onChange={e=>set('Brand__c',e.target.value)}>
                  <option value="WES">WES</option>
                  <option value="Bobs">Bob&apos;s</option>
                </select>
              </div>
              <div>
                <label style={lbl}>Warranty Type <span style={{color:'#c23934'}}>*</span></label>
                <select style={inp} value={form.WarrantyType} onChange={e=>set('WarrantyType',e.target.value)}>
                  {warrantyTypeValues.map(v=><option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Start Date</label>
                <input type="date" style={inp} value={form.StartDate} onChange={e=>set('StartDate',e.target.value)} />
              </div>
              <div>
                <label style={lbl}>Registered On</label>
                <input type="date" style={inp} value={form.RegisteredOn__c} onChange={e=>set('RegisteredOn__c',e.target.value)} />
              </div>
              <div>
                <label style={lbl}>End Date</label>
                <input type="date" style={inp} value={form.EndDate} onChange={e=>set('EndDate',e.target.value)} />
              </div>
              <div>
                <label style={{...lbl,display:'flex',alignItems:'center',gap:8,cursor:'pointer',marginTop:22}}>
                  <input type="checkbox" checked={form.IsActive} onChange={e=>set('IsActive',e.target.checked)} style={{width:16,height:16}} />
                  Active warranty
                </label>
              </div>
              <div style={{gridColumn:'1/3'}}>
                <label style={lbl}>Warranty Terms</label>
                <textarea style={{...inp, minHeight:70, resize:'vertical', fontFamily:'inherit'}}
                          value={form.WarrantyTerms}
                          onChange={e=>set('WarrantyTerms',e.target.value)}
                          placeholder="Coverage details / terms — e.g. Bryant 10-yr parts, 2-yr labor." />
              </div>
              <div style={{gridColumn:'1/3',fontSize:12,color:'#706e6b',fontStyle:'italic',paddingTop:4}}>
                Asset and Owner are set automatically (this asset; you as owner). Brand defaults to your assigned brand; Start Date and Registered On are pulled from the asset&rsquo;s install date. [C19/Q33]
              </div>
            </div>
            <div style={{display:'flex',gap:10,padding:'12px 24px 20px',borderTop:'1px solid #ecebea'}}>
              <button className="btn" onClick={()=>onClose&&onClose()}>Cancel</button>
              <div style={{flex:1}}/>
              <button className="btn primary" onClick={submit} disabled={!form.WarrantyType}>Create Warranty</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

registerComponent('AssetWarrantyFlow', AssetWarrantyFlow);

})();
