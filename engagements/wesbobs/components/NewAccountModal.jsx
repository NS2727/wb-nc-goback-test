/* ============================================================
   NewAccountModal — Single-screen modal for creating a new
   Account record. Defaults tuned for Builder accounts (the
   primary WES/Bob's audience) but usable for Homeowner, Lot,
   and Vendor types too.

   Props: {params:{defaultType}, onClose, onCreated(accId)}
   ============================================================ */

function NewAccountModal({params, onClose, onCreated}){
  useOrg();
  const defaultType = params?.defaultType || 'Builder';

  const [form, setForm] = React.useState({
    Name: '',
    Type: defaultType,
    Phone: '',
    BillingStreet: '',
    BillingCity: '',
    BillingState: 'WA',
    BillingPostalCode: '',
    Industry: 'Construction',
    Website: '',
    Primary_Service_Type__c: 'HVAC',
    Service_Zone__c: 'North-Bothell',
    Assigned_Warehouse__c: 'Bothell',
    Annual_Lot_Target__c: '',
    Customer_Status__c: 'Prospect',
    BNC_Warranty__c: '2-Year',
  });
  const canSubmit = !!form.Name && !!form.Type;

  const submit = () => {
    const payload = {
      ...form,
      Annual_Lot_Target__c: Number(form.Annual_Lot_Target__c) || null,
    };
    const acc = org.create('Account', payload);
    pushToast({msg: 'Account "' + form.Name + '" created', kind: 'info'});
    onCreated(acc.Id);
  };

  // Inline picklist sources (v2 schema picklistValues mapped to simple arrays)
  // T8.I.A — Account.Type picklist remap (Residential/Commercial/Builder/Property Manager/Realtor/Other).
  const typeValues            = ['Residential','Commercial','Builder','Property Manager','Realtor','Other'];
  const serviceTypeValues     = ['HVAC','Electrical','Both'];
  const serviceZoneValues     = ['North-Bothell','South-Fife','Central-Seattle','East-Redmond','West-Kitsap'];
  const warehouseValues       = ['Bothell','Fife','Seattle','Redmond'];
  const customerStatusValues  = ['Active','Prospect','Inactive','Churned'];
  const bncWarrantyValues     = ['1-Year','2-Year','Lifetime','None'];
  const industryValues        = ['Construction','Real Estate','Retail','Residential','Other'];

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Account" size={24}/>
          <span className="title">New Account</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px 24px'}}>
            <div><label>Account Name <span className="required">*</span></label>
              <input value={form.Name} onChange={e => setForm({...form, Name: e.target.value})} placeholder="e.g. Horton Communities Northwest" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Type <span className="required">*</span></label>
              <select value={form.Type} onChange={e => setForm({...form, Type: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {typeValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
              <div className="hint">Builder = parent developer account; Lot = individual home; Homeowner/Vendor = support roles.</div>
            </div>
            <div><label>Phone</label>
              <input value={form.Phone} onChange={e => setForm({...form, Phone: e.target.value})} placeholder="(425) 555-0100" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Website</label>
              <input value={form.Website} onChange={e => setForm({...form, Website: e.target.value})} placeholder="https://" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>Industry</label>
              <select value={form.Industry} onChange={e => setForm({...form, Industry: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {industryValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div><label>Primary Service Type</label>
              <select value={form.Primary_Service_Type__c} onChange={e => setForm({...form, Primary_Service_Type__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {serviceTypeValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div style={{gridColumn:'1/3'}}><label>Billing Street</label>
              <input value={form.BillingStreet} onChange={e => setForm({...form, BillingStreet: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div><label>City</label>
              <input value={form.BillingCity} onChange={e => setForm({...form, BillingCity: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 2fr',gap:8}}>
              <div><label>State</label>
                <input value={form.BillingState} onChange={e => setForm({...form, BillingState: e.target.value})} maxLength={2} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
              </div>
              <div><label>Zip</label>
                <input value={form.BillingPostalCode} onChange={e => setForm({...form, BillingPostalCode: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
              </div>
            </div>
            <div><label>Service Zone</label>
              <select value={form.Service_Zone__c} onChange={e => setForm({...form, Service_Zone__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {serviceZoneValues.map(v => (<option key={v} value={v}>{v.replace('-',' — ')}</option>))}
              </select>
            </div>
            <div><label>Assigned Warehouse</label>
              <select value={form.Assigned_Warehouse__c} onChange={e => setForm({...form, Assigned_Warehouse__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {warehouseValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            {form.Type === 'Builder' && (
              <div><label>Annual Lot Target</label>
                <input type="number" value={form.Annual_Lot_Target__c} onChange={e => setForm({...form, Annual_Lot_Target__c: e.target.value})} placeholder="e.g. 120" style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}/>
              </div>
            )}
            <div><label>Customer Status</label>
              <select value={form.Customer_Status__c} onChange={e => setForm({...form, Customer_Status__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {customerStatusValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
            <div><label>BNC Warranty</label>
              <select value={form.BNC_Warranty__c} onChange={e => setForm({...form, BNC_Warranty__c: e.target.value})} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}>
                {bncWarrantyValues.map(v => (<option key={v} value={v}>{v}</option>))}
              </select>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={!canSubmit}>Save Account</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewAccountModal', NewAccountModal);
