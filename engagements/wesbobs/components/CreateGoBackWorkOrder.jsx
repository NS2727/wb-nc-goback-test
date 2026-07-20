/**
 * Create Go-Back Work Order (Work Item 4).
 *
 * Launched from an existing New Construction install Work Order via the
 * "Create Go-Back Work Order" header action. Spawns a CHILD chargeable
 * go-back Work Order (RecordType NC_Chargeable_GoBack, WorkType "NC
 * Chargeable Go Back") plus a linked Service Appointment in one submit —
 * the same one-shot WO+SA pattern as NewWorkOrderFromOpp, scoped down to
 * the lean go-back intake.
 *
 * Context copied forward from the source install WO (Nick 2026-07-17: use
 * the original work order's account, no parent/child hierarchy handling):
 *   Account, Contact, Owner, Brand, Project, Jurisdiction, Service
 *   Territory, and the jobsite address. Parent_Work_Order__c links the
 *   go-back back to the install WO for traceability.
 *
 * Optional at-creation line items: Trip Charge, replacement equipment, a
 * negative Discount / Reduction line, or an Additional Materials bucket.
 * Line money rolls onto Subtotal / Tax / Grand Total via the
 * GoBack_Pricing_Rollup automation.
 */

function CreateGoBackWorkOrder({ workOrderId, onClose, onCreated }) {
  useOrg();

  const GO_BACK_RT = '012000000000017';  // RecordType NC_Chargeable_GoBack
  const GO_BACK_WT = '08q000000000027';  // WorkType  NC Chargeable Go Back

  const wo = ORG().get('WorkOrder', workOrderId);
  if (!wo) {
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
  const con = wo.ContactId ? ORG().get('Contact', wo.ContactId) : null;

  // Default the go-back appointment duration from the "NC Chargeable Go Back"
  // WorkType (EstimatedDuration is minutes per its DurationType); SA.Duration
  // is stored in hours.
  const defaultDurationHours = React.useMemo(() => {
    const gwt = ORG().get('WorkType', GO_BACK_WT);
    const raw = Number(gwt?.EstimatedDuration);
    if (!raw) return 2;
    const isMinutes = String(gwt?.DurationType || 'Minutes').toLowerCase() === 'minutes';
    return Math.round((isMinutes ? raw / 60 : raw) * 100) / 100;
  }, []);

  // Product catalog for the optional line adder — go-back adjustment products
  // (Trip Charge / Additional Materials / Discount) surfaced first.
  const products = React.useMemo(() => {
    const all = (ORG().query('Product2', {}) || []).filter(p => p.IsActive !== false);
    const isGB = p => String(p.ProductCode || '').startsWith('GB-');
    return all.sort((a, b) => {
      if (isGB(a) !== isGB(b)) return isGB(a) ? -1 : 1;
      return (a.Name || '').localeCompare(b.Name || '');
    });
  }, []);

  const [draft, setDraft] = React.useState({
    Description: '',
    EarliestStart: '',
    DueDate: '',
    Duration: defaultDurationHours,
    AddProducts: false,
  });
  const onChange = (k, v) => setDraft(d => ({ ...d, [k]: v }));

  // Locally-staged line items (not written until submit).
  const lineKey = React.useRef(0);
  const [lines, setLines] = React.useState([]);
  const [pick, setPick] = React.useState({ product2Id: '', subject: '', quantity: 1, unitPrice: 0 });
  const [prodSearch, setProdSearch] = React.useState('');   // type-to-filter over the 570+ product catalog
  const [prodOpen, setProdOpen] = React.useState(false);

  const onPickProduct = (pid) => {
    const p = pid ? products.find(x => x.Id === pid) : null;
    setPick(pk => ({
      ...pk,
      product2Id: pid,
      subject: p ? p.Name : pk.subject,
      unitPrice: p ? (Number(p.Unit_Price__c) || 0) : pk.unitPrice,
    }));
    if (p) { setProdSearch(p.Name); setProdOpen(false); }
  };
  const addLine = () => {
    if (!pick.subject && !pick.product2Id) {
      pushToast({ msg: 'Pick a product or enter a description first', kind: 'warn' });
      return;
    }
    setLines(ls => [...ls, { _k: lineKey.current++, ...pick,
      quantity: Math.max(1, Math.floor(Number(pick.quantity) || 1)), unitPrice: Number(pick.unitPrice) || 0 }]);
    setPick({ product2Id: '', subject: '', quantity: 1, unitPrice: 0 });
    setProdSearch('');
  };
  const removeLine = (k) => setLines(ls => ls.filter(l => l._k !== k));

  const lineType = (ln) => {
    const p = ln.product2Id ? products.find(x => x.Id === ln.product2Id) : null;
    if ((p && p.ProductCode === 'GB-DISC') || Number(ln.unitPrice) < 0) return 'Discount';
    return 'Equipment';
  };
  const stagedSubtotal = lines.reduce((s, l) => s + (Number(l.unitPrice) || 0) * (Number(l.quantity) || 0), 0);

  const submit = () => {
    // 1) Child go-back Work Order (context copied forward from the install WO).
    const gb = org.create('WorkOrder', {
      Parent_Work_Order__c: wo.Id,
      RecordTypeId: GO_BACK_RT,
      WorkTypeId:   GO_BACK_WT,
      AccountId:    wo.AccountId,
      ContactId:    wo.ContactId || null,
      OwnerId:      wo.OwnerId,
      Brand__c:     wo.Brand__c,
      Project__c:       wo.Project__c || null,
      Jurisdiction__c:  wo.Jurisdiction__c || null,
      ServiceTerritoryId: wo.ServiceTerritoryId || null,
      Street:     wo.Street,
      City:       wo.City,
      State:      wo.State,
      PostalCode: wo.PostalCode,
      Department__c: 'New Construction',
      Status:  'New',
      Subject: 'Chargeable Go-Back — ' + (wo.Subject || wo.WorkOrderNumber),
      Description: draft.Description,
      StartDate: draft.EarliestStart || null,
      EndDate:   draft.DueDate || null,
    });

    // 2) Optional at-creation line items (Trip Charge / equipment / discount / materials).
    let woliCount = 0;
    if (draft.AddProducts) {
      for (const ln of lines) {
        org.create('WorkOrderLineItem', {
          WorkOrderId: gb.Id,
          Product2Id:  ln.product2Id || null,
          Subject:     ln.subject || 'Go-Back Line',
          Quantity:    Math.max(1, Math.floor(Number(ln.quantity) || 1)),
          UnitPrice:   Number(ln.unitPrice) || 0,
          Discount:    0,
          Status:      'Added',
          Type__c:     lineType(ln),
          OwnerId:     gb.OwnerId,
          Is_Asset__c: (() => { try { return ln.product2Id ? org.get('Product2', ln.product2Id)?.Is_Asset__c === true : false; } catch (_) { return false; } })(),
        });
        woliCount += 1;
      }
    }

    // 3) Linked Service Appointment (WorkOrderId link; ParentRecordId does not exist).
    org.create('ServiceAppointment', {
      Subject:     gb.Subject,
      WorkOrderId: gb.Id,
      AccountId:   gb.AccountId,
      ContactId:   gb.ContactId || null,
      OwnerId:     gb.OwnerId,
      Project__c:  gb.Project__c || null,
      Brand__c:    gb.Brand__c,
      Status:      'None',
      WorkTypeId:  gb.WorkTypeId,
      ServiceTerritoryId: gb.ServiceTerritoryId || null,
      EarliestStartTime: draft.EarliestStart || null,
      DueDate:           draft.DueDate || null,
      Duration:     Number(draft.Duration) || defaultDurationHours,
      DurationType: 'Hours',
      Description:  draft.Description,
      Address: [gb.Street, gb.City, gb.State, gb.PostalCode].filter(Boolean).join(', '),
    });

    const parts = ['Go-Back Work Order'];
    if (woliCount > 0) parts.push(`${woliCount} line item${woliCount === 1 ? '' : 's'}`);
    parts.push('Service Appointment');
    pushToast({ msg: parts.join(' + ') + ' created', kind: 'success' });
    if (onCreated) onCreated(gb.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ minWidth: 580, maxWidth: 760 }}>
        <div className="modal-head">
          <span className="title">Create Go-Back Work Order</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{ padding: '0 0 12px 0', color: '#706e6b', fontSize: 13 }}>
            <strong>From install WO:</strong> {wo.WorkOrderNumber} — {wo.Subject}<br/>
            <strong>Builder:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
            <strong>Contact:</strong> {con ? con.Name : '—'} &nbsp;·&nbsp;
            <strong>Jobsite:</strong> {[wo.Street, wo.City, wo.State, wo.PostalCode].filter(Boolean).join(', ') || '—'}
          </div>

          <div className="dg" style={{ gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="dg-field" style={{ gridColumn: 'span 2' }}>
              <div className="label">Repair Description</div>
              <textarea className="ap-input" rows={3} value={draft.Description}
                        placeholder="What the go-back is for — e.g. thermostat callback, missed register, warranty rework."
                        onChange={e => onChange('Description', e.target.value)} />
            </div>
            <div className="dg-field">
              <div className="label">Earliest Start</div>
              <input className="ap-input" type="date" value={draft.EarliestStart}
                     onChange={e => onChange('EarliestStart', e.target.value)} />
            </div>
            <div className="dg-field">
              <div className="label">Due Date</div>
              <input className="ap-input" type="date" value={draft.DueDate}
                     onChange={e => onChange('DueDate', e.target.value)} />
            </div>
            <div className="dg-field">
              <div className="label">Duration (hrs)</div>
              <input className="ap-input" type="number" step="0.25" min="0" value={draft.Duration}
                     onChange={e => onChange('Duration', e.target.value)} />
            </div>
            <div className="dg-field">
              <div className="label">Appointment Work Type</div>
              <input className="ap-input" type="text" readOnly value="NC Chargeable Go Back" />
            </div>
          </div>

          {/* Optional at-creation line items. Off by default; the tech can also
              add lines later on mobile ("Add from Truck") or via New Line Item. */}
          <div style={{ marginTop: 16, padding: '12px 14px', background: '#f9f9fb', border: '1px solid #dddbda', borderRadius: 4 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: '#16325c', cursor: 'pointer' }}>
              <input type="checkbox" checked={draft.AddProducts}
                     onChange={e => onChange('AddProducts', e.target.checked)} style={{ width: 14, height: 14 }} />
              Add line items now
            </label>
            {draft.AddProducts && (
              <div style={{ marginTop: 12 }}>
                {/* Product picker: one-click the go-back staples, or type to filter the full catalog. */}
                <div className="dg-field" style={{ marginBottom: 10 }}>
                  <div className="label">Product</div>
                  <input className="ap-input" type="text"
                         placeholder="Type to search the product catalog, or leave blank for a manual line"
                         value={prodSearch}
                         onChange={e => { setProdSearch(e.target.value); setProdOpen(true); if (pick.product2Id) setPick(pk => ({ ...pk, product2Id: '' })); }}
                         onFocus={() => setProdOpen(true)} />
                  {!prodSearch.trim() && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                      {products.filter(p => String(p.ProductCode || '').startsWith('GB-')).map(p => (
                        <button key={p.Id} type="button" className="btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }}
                                onClick={() => onPickProduct(p.Id)}>
                          + {p.Name}{p.Unit_Price__c ? ` · $${p.Unit_Price__c}` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                  {prodOpen && prodSearch.trim() && (() => {
                    const q = prodSearch.trim().toLowerCase();
                    const list = products.filter(p => (p.Name || '').toLowerCase().includes(q) || String(p.ProductCode || '').toLowerCase().includes(q)).slice(0, 30);
                    return (
                      <div style={{ marginTop: 4, border: '1px solid #dddbda', borderRadius: 4, maxHeight: 210, overflowY: 'auto', background: '#fff' }}>
                        {list.length === 0 && (
                          <div style={{ padding: '9px 10px', fontSize: 12.5, color: '#706e6b' }}>No product matches. Clear the box and type a Description below for a manual line.</div>
                        )}
                        {list.map(p => {
                          const isGB = String(p.ProductCode || '').startsWith('GB-');
                          return (
                            <div key={p.Id} onClick={() => onPickProduct(p.Id)}
                                 style={{ padding: '7px 10px', fontSize: 13, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid #f3f2f2', background: isGB ? '#fff7f1' : '#fff' }}
                                 onMouseEnter={e => { e.currentTarget.style.background = '#ecebea'; }}
                                 onMouseLeave={e => { e.currentTarget.style.background = isGB ? '#fff7f1' : '#fff'; }}>
                              <span>{isGB ? '★ ' : ''}{p.Name}</span>
                              <span style={{ color: '#706e6b', whiteSpace: 'nowrap' }}>{p.Unit_Price__c ? `$${p.Unit_Price__c}` : ''}</span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
                <div className="dg" style={{ gridTemplateColumns: '3fr 1fr 1fr auto', gap: 8, alignItems: 'end' }}>
                  <div className="dg-field">
                    <div className="label">Description</div>
                    <input className="ap-input" type="text" value={pick.subject}
                           onChange={e => setPick(pk => ({ ...pk, subject: e.target.value }))} />
                  </div>
                  <div className="dg-field">
                    <div className="label">Qty</div>
                    <input className="ap-input" type="number" step="1" min="1" value={pick.quantity}
                           onChange={e => setPick(pk => ({ ...pk, quantity: e.target.value }))} />
                  </div>
                  <div className="dg-field">
                    <div className="label">Unit Price</div>
                    <input className="ap-input" type="number" step="0.01" value={pick.unitPrice}
                           onChange={e => setPick(pk => ({ ...pk, unitPrice: e.target.value }))} />
                  </div>
                  <button className="btn-secondary" onClick={addLine} style={{ height: 34 }}>Add</button>
                </div>
                {lines.length > 0 && (
                  <table style={{ width: '100%', marginTop: 10, fontSize: 12, borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ color: '#706e6b', textAlign: 'left' }}>
                        <th style={{ padding: '4px 6px' }}>Line</th>
                        <th style={{ padding: '4px 6px', textAlign: 'right' }}>Qty</th>
                        <th style={{ padding: '4px 6px', textAlign: 'right' }}>Unit</th>
                        <th style={{ padding: '4px 6px', textAlign: 'right' }}>Amount</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map(l => (
                        <tr key={l._k} style={{ borderTop: '1px solid #eee' }}>
                          <td style={{ padding: '4px 6px' }}>{l.subject} <span style={{ color: '#a8a8a8' }}>({lineType(l)})</span></td>
                          <td style={{ padding: '4px 6px', textAlign: 'right' }}>{Number(l.quantity) || 0}</td>
                          <td style={{ padding: '4px 6px', textAlign: 'right' }}>${(Number(l.unitPrice) || 0).toFixed(2)}</td>
                          <td style={{ padding: '4px 6px', textAlign: 'right' }}>${((Number(l.unitPrice) || 0) * (Number(l.quantity) || 0)).toFixed(2)}</td>
                          <td style={{ padding: '4px 6px', textAlign: 'right' }}>
                            <button className="modal-close" style={{ fontSize: 14 }} onClick={() => removeLine(l._k)}>×</button>
                          </td>
                        </tr>
                      ))}
                      <tr style={{ borderTop: '2px solid #dddbda', fontWeight: 600 }}>
                        <td style={{ padding: '4px 6px' }} colSpan={3}>Subtotal (pre-tax)</td>
                        <td style={{ padding: '4px 6px', textAlign: 'right' }}>${stagedSubtotal.toFixed(2)}</td>
                        <td></td>
                      </tr>
                    </tbody>
                  </table>
                )}
                <div style={{ fontSize: 11, color: '#706e6b', marginTop: 6 }}>
                  Use a negative Unit Price (or the "Discount / Reduction" product) for a discount line. Tax is applied from the jobsite jurisdiction after creation.
                </div>
              </div>
            )}
          </div>

          <div style={{ padding: '12px 0 0 0', fontSize: 12, color: '#706e6b' }}>
            Creates a chargeable go-back WO (Record Type "NC Chargeable Go-Back") plus a Service Appointment. Account, jurisdiction and jobsite address carry over from the install WO.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}>Create Go-Back Work Order</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('CreateGoBackWorkOrder', CreateGoBackWorkOrder);
