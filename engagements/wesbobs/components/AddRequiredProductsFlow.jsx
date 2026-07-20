/**
 * Add Required Products (SA screenflow) — launched from the "Add Required
 * Products" header action on a Service Appointment. Mirrors Bobby's
 * "SA - Add Required Products Screenflow" from the FS WOLI Structure diagram:
 * choose Equipment-type Work Order Line Items from the appointment's Work
 * Order, and write them as Required Products on the appointment's parent
 * (Parent-type) Work Order Line Item, so a crew viewing that Parent WOLI's
 * Products Required related list sees only the equipment for THIS
 * appointment, not the whole Work Order.
 *
 * Single screen, multi-select datatable (no separate quantity-edit step —
 * quantity defaults to the source WOLI's Quantity; kept intentionally
 * simple per Bobby's "keep it as simple as possible").
 */

function AddRequiredProductsFlow({saId, onClose, onCreated}){
  useOrg();
  const sa = ORG().get('ServiceAppointment', saId);

  if(!sa){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Appointment not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load Service Appointment {saId}.</div>
        </div>
      </div>
    );
  }

  const parentWoli = sa.Parent_Work_Order_Line_Item__c
    ? ORG().get('WorkOrderLineItem', sa.Parent_Work_Order_Line_Item__c)
    : null;

  if(!parentWoli){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">No parent line item</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            This appointment has no Parent Work Order Line Item set, so there is
            nowhere to attach Required Products. Set the Parent Work Order Line
            Item (a Parent-type line) on this appointment first.
          </div>
          <div className="modal-foot">
            <button className="btn-secondary" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    );
  }

  // Source: Equipment-type WOLIs on the same Work Order as this appointment.
  const equipWolis = React.useMemo(() => {
    if(!sa.WorkOrderId) return [];
    return ORG().query('WorkOrderLineItem', {
      where: w => w.WorkOrderId === sa.WorkOrderId && w.Type__c === 'Equipment',
    });
  }, [sa.WorkOrderId, sa.Id]);

  const rows = React.useMemo(() => {
    return equipWolis.map(w => {
      const p = w.Product2Id ? ORG().get('Product2', w.Product2Id) : null;
      return {
        woliId: w.Id,
        productId: w.Product2Id,
        Name: p ? p.Name : (w.Subject || w.Id),
        ProductCode: p ? (p.ProductCode || '') : '',
        Quantity: w.Quantity || 1,
      };
    });
  }, [equipWolis]);

  const [selected, setSelected] = React.useState({});  // { woliId: true }
  const selectedCount = Object.keys(selected).length;

  const toggleSelect = (row) => {
    setSelected(prev => {
      const next = {...prev};
      if(next[row.woliId]) delete next[row.woliId];
      else next[row.woliId] = true;
      return next;
    });
  };

  const submit = () => {
    let created = 0, skipped = 0;
    for(const row of rows){
      if(!selected[row.woliId]) continue;
      // A Required Product needs a product; skip any equipment line that has no
      // Product2 rather than aborting the whole batch.
      if(!row.productId){ skipped += 1; continue; }
      try {
        org.create('ProductRequired', {
          ParentRecordId: parentWoli.Id,
          Parent_Record_Type__c: 'WorkOrderLineItem',
          Parent_Line_Item__c: parentWoli.Id,
          Product2Id: row.productId,
          QuantityRequired: row.Quantity,
        });
        created += 1;
      } catch(e){ skipped += 1; }
    }
    const suffix = skipped ? ` (${skipped} skipped — no product)` : '';
    pushToast({
      msg: `Added ${created} required product${created === 1 ? '' : 's'} to ${parentWoli.LineItemNumber || parentWoli.Id}${suffix}`,
      kind: created ? 'success' : 'warn',
    });
    if(onCreated) onCreated(created);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 720, maxWidth: 960, maxHeight: '85vh'}}>
        <div className="modal-head">
          <span className="title">Add Required Products</span>
          <span style={{marginLeft: 12, fontSize: 12, color: '#706e6b'}}>
            Parent line: <strong>{parentWoli.LineItemNumber || parentWoli.Id}</strong>
          </span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="modal-body" style={{maxHeight: '65vh', overflowY: 'auto'}}>
          <p style={{fontSize: 13, color: '#3e3e3c', marginTop: 0}}>
            Choose the equipment for this appointment. Each selected line becomes
            a Required Product on this appointment's parent line item.
          </p>
          <table className="rl-table" style={{width: '100%'}}>
            <thead>
              <tr>
                <th style={{width: 32}}></th>
                <th>Equipment</th>
                <th>Product Code</th>
                <th style={{textAlign: 'right'}}>Quantity</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const isSel = !!selected[r.woliId];
                return (
                  <tr key={r.woliId}
                      style={{cursor: 'pointer', background: isSel ? '#eef4ff' : ''}}
                      onClick={() => toggleSelect(r)}>
                    <td><input type="checkbox" checked={isSel} readOnly/></td>
                    <td>{r.Name}</td>
                    <td>{r.ProductCode}</td>
                    <td style={{textAlign: 'right'}}>{r.Quantity}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={4} style={{padding: 24, textAlign: 'center', color: '#706e6b'}}>
                  No Equipment-type line items found on this Work Order.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={selectedCount === 0}
                  onClick={submit}>Save</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('AddRequiredProductsFlow', AddRequiredProductsFlow);
