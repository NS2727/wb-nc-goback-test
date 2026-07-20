/**
 * New Work Order Line Item — manual creation modal.
 *
 * Launched from the WorkOrder layout's Line Items related list. Lets
 * the user add ad-hoc line items to a Work Order without going through
 * the standard "Add Products" flow on an Opportunity. Useful for
 * service / warranty work where the line items are one-off (e.g.,
 * "Diagnostic charge", "Service trip") rather than products from the
 * catalog.
 *
 * Required: Subject, Quantity, Sales Price.
 * Optional: Product (catalog link), Description, Status (defaults New).
 *
 * Salesforce equivalent: a quick action with a screen flow that
 * creates a WorkOrderLineItem under the parent Work Order.
 */

function NewWorkOrderLineItem({workOrderId, onClose, onCreated}){
  useOrg();
  const wo = ORG().get('WorkOrder', workOrderId);
  if(!wo){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Work Order not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load work order {workOrderId}.</div>
        </div>
      </div>
    );
  }

  const acc = wo.AccountId ? ORG().get('Account', wo.AccountId) : null;

  // Catalog of products — alphabetical, active only. Used to populate
  // the optional Product picker. Selecting a product auto-fills Subject
  // (with the product Name) and Sales Price (from a default PBE if we
  // can find one), but the user can override either.
  const productOptions = React.useMemo(() => {
    const all = ORG().query('Product2', {}) || [];
    return all
      .filter(p => p.IsActive !== false)
      .sort((a, b) => (a.Name || '').localeCompare(b.Name || ''));
  }, []);

  // Pricebook used by the parent WO (or its Opportunity), for default
  // UnitPrice resolution.
  const pricebookId = wo.Pricebook2Id || null;

  const statusValues = SCHEMA().WorkOrderLineItem?.fields?.Status?.picklistValues || [];
  const defaultStatus = statusValues.find(v => v.default)?.fullName || (statusValues[0]?.fullName || 'New');

  const [draft, setDraft] = React.useState({
    Subject:    '',
    Product2Id: '',
    Quantity:   1,
    UnitPrice:  '',
    Discount:   0,
    Status:     defaultStatus,
    Description:'',
  });

  const onChange = (k, v) => setDraft(d => ({...d, [k]: v}));

  // When a product is picked, auto-fill Subject and try to pull a default
  // Sales Price from the WO's pricebook (or the Standard Pricebook as
  // fallback). The user can still override.
  const onProductChange = (id) => {
    const product = id ? ORG().get('Product2', id) : null;
    let nextSubject = d => d.Subject;
    let nextPrice = d => d.UnitPrice;
    if (product) {
      // Only overwrite Subject if it's currently empty.
      nextSubject = d => d.Subject?.trim() ? d.Subject : product.Name;
      // Find a PBE for this product on the WO's pricebook (or Standard).
      const pbes = ORG().query('PricebookEntry', {where: pe => pe.Product2Id === id}) || [];
      const preferredPbe = pbes.find(p => p.Pricebook2Id === pricebookId)
                       || pbes.find(p => {
                            const pb = ORG().get('Pricebook2', p.Pricebook2Id);
                            return pb && pb.IsStandard;
                          })
                       || pbes[0];
      if (preferredPbe && preferredPbe.UnitPrice != null) {
        nextPrice = d => d.UnitPrice === '' ? Number(preferredPbe.UnitPrice) : d.UnitPrice;
      }
    }
    setDraft(d => ({
      ...d,
      Product2Id: id,
      Subject:    nextSubject(d),
      UnitPrice:  nextPrice(d),
    }));
  };

  const submit = () => {
    if(!draft.Subject?.trim()){
      pushToast({msg: 'Subject is required', kind: 'warn'});
      return;
    }
    const woli = org.create('WorkOrderLineItem', {
      Subject:     draft.Subject,
      WorkOrderId: wo.Id,
      Product2Id:  draft.Product2Id || null,
      Quantity:    Number(draft.Quantity) || 1,
      UnitPrice:   Number(draft.UnitPrice) || 0,
      Discount:    Number(draft.Discount) || 0,
      Status:      draft.Status,
      Description: draft.Description || null,
      OwnerId:     wo.OwnerId,
      // T2-9: inherit asset-worthiness from the chosen product (crew can toggle on the related list).
      Is_Asset__c: (() => { try { return draft.Product2Id ? org.get('Product2', draft.Product2Id)?.Is_Asset__c === true : false; } catch(_) { return false; } })(),
    });

    pushToast({msg: 'Line item created', kind: 'success'});
    if(onCreated) onCreated(woli.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 560, maxWidth: 720}}>
        <div className="modal-head">
          <span className="title">New Line Item</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding:'0 0 12px 0', color:'#706e6b', fontSize:13}}>
            <strong>Work Order:</strong> {wo.WorkOrderNumber || wo.Id} — {wo.Subject || ''}<br/>
            <strong>Account:</strong> {acc ? acc.Name : '—'}
          </div>

          <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:12}}>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Subject *</div>
              <input className="ap-input" type="text" value={draft.Subject}
                     onChange={e => onChange('Subject', e.target.value)}
                     placeholder="(e.g., Diagnostic charge, Service trip, Bryant 38MURA)"/>
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Product (optional)</div>
              <select className="ap-input" value={draft.Product2Id}
                      onChange={e => onProductChange(e.target.value)}>
                <option value="">— None (ad-hoc line) —</option>
                {productOptions.map(p => (
                  <option key={p.Id} value={p.Id}>{p.Name}</option>
                ))}
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Quantity *</div>
              <input className="ap-input" type="number" min="0" step="1"
                     value={draft.Quantity}
                     onChange={e => onChange('Quantity', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Sales Price *</div>
              <input className="ap-input" type="number" min="0" step="0.01"
                     value={draft.UnitPrice}
                     onChange={e => onChange('UnitPrice', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Discount (%)</div>
              <input className="ap-input" type="number" min="0" max="100" step="0.1"
                     value={draft.Discount}
                     onChange={e => onChange('Discount', e.target.value)}/>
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
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Description</div>
              <textarea className="ap-input" rows={3} value={draft.Description}
                        onChange={e => onChange('Description', e.target.value)}/>
            </div>
          </div>

          <div style={{padding:'12px 0 0 0', fontSize:12, color:'#706e6b'}}>
            Picking a Product auto-fills Subject and Sales Price from the catalog. Leave Product blank for ad-hoc lines (service trips, diagnostic fees, etc.).
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}
                  disabled={!draft.Subject?.trim()}>Create Line Item</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewWorkOrderLineItem', NewWorkOrderLineItem);
