/**
 * Convert to Asset — header action on WorkOrderLineItem.
 *
 * Closeout flow per the Combined Retail diagram: after a Work Order is
 * paid and equipment is installed, the Field Mgr / Admin records each
 * piece of installed equipment as an Asset on the customer's Account.
 * This action streamlines that step from the WOLI side — pulling
 * Account, Contact, Product, and Brand across so the user only fills
 * in the install-specific fields (serial number, install date).
 *
 * Once the new Asset is created, we stamp WOLI.Asset__c with its Id.
 * The header action's showIf (Asset__c == null) hides the button after
 * conversion so the action is one-shot per line.
 *
 * Salesforce equivalent: a quick action with a screen flow that
 * creates an Asset and updates the source WorkOrderLineItem.
 */

function ConvertWoliToAsset({woliId, onClose, onCreated}){
  useOrg();
  const woli = ORG().get('WorkOrderLineItem', woliId);
  if(!woli){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Line Item not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load Work Order Line Item {woliId}.</div>
        </div>
      </div>
    );
  }

  // Resolve parent context: WO → AccountId/ContactId/Brand; Product from WOLI.
  const wo  = woli.WorkOrderId ? ORG().get('WorkOrder', woli.WorkOrderId) : null;
  const acc = wo?.AccountId ? ORG().get('Account', wo.AccountId) : null;
  const product = woli.Product2Id ? ORG().get('Product2', woli.Product2Id) : null;

  const todayKey = new Date().toISOString().slice(0,10);
  const me = ORG().get('User', (MANIFEST() || {}).defaults?.activeUserId) || {};

  // Default Asset Name: prefer the product name, fall back to WOLI subject.
  const defaultName = product?.Name || woli.Subject || 'New Asset';

  const [draft, setDraft] = React.useState({
    Name:           defaultName,
    SerialNumber:   '',
    InstallDate:    todayKey,
    PurchaseDate:   todayKey,
    Status:         'Installed',
    Brand__c:       wo?.Brand__c || 'WES',
    Description:    woli.Description || '',
  });

  const onChange = (k, v) => setDraft(d => ({...d, [k]: v}));

  const statusValues = SCHEMA().Asset?.fields?.Status?.picklistValues || [];

  const submit = () => {
    if(!draft.Name?.trim()){
      pushToast({msg: 'Asset Name is required', kind: 'warn'});
      return;
    }
    const asset = org.create('Asset', {
      Name:         draft.Name,
      AccountId:    wo?.AccountId || null,
      ContactId:    wo?.ContactId || null,
      Product2Id:   woli.Product2Id || null,
      SerialNumber: draft.SerialNumber || null,
      InstallDate:  draft.InstallDate || null,
      PurchaseDate: draft.PurchaseDate || null,
      Status:       draft.Status,
      Quantity:     Number(woli.Quantity) || 1,
      Price:        Number(woli.UnitPrice) || 0,
      Brand__c:     draft.Brand__c,
      OwnerId:      wo?.OwnerId || me.Id,
      Description:  draft.Description || null,
    });

    // Stamp the back-link on the WOLI so the Convert button hides.
    try {
      org.update('WorkOrderLineItem', woli.Id, { Asset__c: asset.Id });
    } catch (e) {
      console.warn('[ConvertWoliToAsset] Could not stamp WOLI.Asset__c:', e);
    }

    pushToast({msg: 'Asset created from line item', kind: 'success'});
    if(onCreated) onCreated(asset.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 560, maxWidth: 720}}>
        <div className="modal-head">
          <span className="title">Convert to Asset</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding:'0 0 12px 0', color:'#706e6b', fontSize:13}}>
            <strong>Line Item:</strong> {woli.LineItemNumber || woli.Id} — {woli.Subject || ''}<br/>
            <strong>Account:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
            <strong>Product:</strong> {product ? product.Name : '—'} &nbsp;·&nbsp;
            <strong>Brand:</strong> {wo?.Brand__c || '—'}
          </div>

          <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:12}}>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Asset Name *</div>
              <input className="ap-input" type="text" value={draft.Name}
                     onChange={e => onChange('Name', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Serial Number</div>
              <input className="ap-input" type="text" value={draft.SerialNumber}
                     onChange={e => onChange('SerialNumber', e.target.value)}
                     placeholder="(optional — record from manufacturer label)"/>
            </div>
            <div className="dg-field">
              <div className="label">Status</div>
              <select className="ap-input" value={draft.Status}
                      onChange={e => onChange('Status', e.target.value)}>
                {statusValues.length === 0 && <option value={draft.Status}>{draft.Status}</option>}
                {statusValues.map(v => (
                  <option key={v.fullName} value={v.fullName}>{v.label}</option>
                ))}
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Install Date</div>
              <input className="ap-input" type="date" value={draft.InstallDate}
                     onChange={e => onChange('InstallDate', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Purchase Date</div>
              <input className="ap-input" type="date" value={draft.PurchaseDate}
                     onChange={e => onChange('PurchaseDate', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Brand</div>
              <select className="ap-input" value={draft.Brand__c}
                      onChange={e => onChange('Brand__c', e.target.value)}>
                <option value="WES">WES</option>
                <option value="Bobs">Bobs</option>
              </select>
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Description</div>
              <textarea className="ap-input" rows={3} value={draft.Description}
                        onChange={e => onChange('Description', e.target.value)}/>
            </div>
          </div>

          <div style={{padding:'12px 0 0 0', fontSize:12, color:'#706e6b'}}>
            Account, Contact, Product, and Quantity carry over from the line item / parent Work Order.
            After save, this line links to the new Asset and the Convert to Asset button hides.
            Add the warranty next from the new Asset's Related list.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}
                  disabled={!draft.Name?.trim()}>Create Asset</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('ConvertWoliToAsset', ConvertWoliToAsset);
