/**
 * Add Products to Opportunity (T2.11) — two-screen modal that mirrors
 * Salesforce's standard quoting "Add Products" → "Edit Selected Products".
 *
 * Screen 1: search + multi-select grid of PricebookEntries from the active
 *   pricebook. Columns: checkbox | Product Name | Product Code | List
 *   Price | Description | Family. "Show Selected (n)" filter toggles
 *   between the full list and just-selected rows.
 *
 * Screen 2: editable grid for the chosen products. Columns: Product
 *   (display) | *Quantity | *Sales Price | Line Description.
 *   Trash icon on each row to remove. Save creates one
 *   OpportunityLineItem per row.
 *
 * Pricebook strategy: prefer the Opportunity's Pricebook2Id; if none, use
 * the Retail pricebook; fall back to Standard.
 */

function AddProductsToOpp({oppId, onClose, onCreated}){
  useOrg();
  const opp = ORG().get('Opportunity', oppId);
  if(!opp){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Opportunity not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load opportunity {oppId}.</div>
        </div>
      </div>
    );
  }

  // Resolve which Pricebook to use
  const pbId = (() => {
    if(opp.Pricebook2Id) return opp.Pricebook2Id;
    const retail = ORG().query('Pricebook2', {where: p => p.Name === 'Retail'})[0];
    if(retail) return retail.Id;
    const std = ORG().query('Pricebook2', {where: p => p.IsStandard === true})[0];
    return std ? std.Id : null;
  })();
  const pricebook = pbId ? ORG().get('Pricebook2', pbId) : null;

  // Pull all entries for this pricebook
  const entries = React.useMemo(() => {
    if(!pbId) return [];
    return ORG().query('PricebookEntry', {
      where: e => e.Pricebook2Id === pbId && e.IsActive,
    });
  }, [pbId]);

  // Build display rows: PBE + Product2 joined
  const rows = React.useMemo(() => {
    return entries.map(e => {
      const p = ORG().get('Product2', e.Product2Id);
      if(!p || p.IsActive === false) return null;
      return {
        pbeId: e.Id,
        productId: e.Product2Id,
        Name: p.Name,
        ProductCode: p.ProductCode || '',
        ListPrice: e.UnitPrice,
        Description: p.Description || '',
        Family: p.Family || '',
      };
    }).filter(Boolean);
  }, [entries]);

  const [step, setStep] = React.useState(1);
  const [search, setSearch] = React.useState('');
  const [selected, setSelected] = React.useState({});  // { pbeId: { Quantity, UnitPrice, Description } }
  const [showSelectedOnly, setShowSelectedOnly] = React.useState(false);

  const selectedCount = Object.keys(selected).length;

  const filteredRows = React.useMemo(() => {
    let pool = rows;
    if(showSelectedOnly){
      pool = pool.filter(r => selected[r.pbeId]);
    }
    if(search.trim()){
      const q = search.toLowerCase();
      pool = pool.filter(r =>
        r.Name.toLowerCase().includes(q) ||
        r.ProductCode.toLowerCase().includes(q) ||
        r.Family.toLowerCase().includes(q));
    }
    return pool.slice(0, 200);  // cap render
  }, [rows, search, showSelectedOnly, selected]);

  const toggleSelect = (row) => {
    setSelected(prev => {
      const next = {...prev};
      if(next[row.pbeId]){
        delete next[row.pbeId];
      } else {
        next[row.pbeId] = {
          Quantity: 1,
          UnitPrice: row.ListPrice,
          Description: '',
          _row: row,
        };
      }
      return next;
    });
  };

  const updateLineField = (pbeId, key, value) => {
    setSelected(prev => ({...prev, [pbeId]: {...prev[pbeId], [key]: value}}));
  };

  const removeLine = (pbeId) => {
    setSelected(prev => {
      const next = {...prev};
      delete next[pbeId];
      return next;
    });
  };

  const submit = () => {
    let created = 0;
    for(const [pbeId, line] of Object.entries(selected)){
      const row = line._row;
      org.create('OpportunityLineItem', {
        Name: row.Name,
        OpportunityId: opp.Id,
        Product2Id: row.productId,
        PricebookEntryId: pbeId,
        Quantity: Number(line.Quantity) || 1,
        UnitPrice: Number(line.UnitPrice) || 0,
        Description: line.Description || null,
      });
      created += 1;
    }
    pushToast({msg: `Added ${created} product${created === 1 ? '' : 's'} to Opportunity`, kind: 'success'});
    if(onCreated) onCreated(created);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 920, maxWidth: 1200, maxHeight: '85vh'}}>
        <div className="modal-head">
          <span className="title">{step === 1 ? 'Add Products' : 'Edit Selected Products'}</span>
          {pricebook && <span style={{marginLeft: 12, fontSize: 12, color: '#706e6b'}}>
            Price Book: <strong>{pricebook.Name}</strong>
          </span>}
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        {step === 1 && (
          <div className="modal-body" style={{maxHeight: '65vh', overflow: 'hidden', display: 'flex', flexDirection: 'column'}}>
            <div style={{display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 8}}>
              <input className="ap-input" type="text" value={search}
                     onChange={e => setSearch(e.target.value)} autoFocus
                     placeholder="Search products by name, code, or family…"
                     style={{flex: 1}}/>
              <a className="link" style={{fontSize: 13, whiteSpace: 'nowrap', cursor: 'pointer'}}
                 onClick={() => setShowSelectedOnly(s => !s)}>
                {showSelectedOnly ? 'Show all' : `Show Selected (${selectedCount})`}
              </a>
            </div>
            <div style={{flex: 1, overflowY: 'auto', border: '1px solid #dddbda', borderRadius: 4}}>
              <table className="rl-table" style={{width: '100%'}}>
                <thead style={{position: 'sticky', top: 0, background: '#f3f3f3'}}>
                  <tr>
                    <th style={{width: 32}}></th>
                    <th>Product Name</th>
                    <th>Product Code</th>
                    <th style={{textAlign: 'right'}}>List Price</th>
                    <th>Description</th>
                    <th>Product Family</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map(r => {
                    const isSel = !!selected[r.pbeId];
                    return (
                      <tr key={r.pbeId}
                          style={{cursor: 'pointer', background: isSel ? '#eef4ff' : ''}}
                          onClick={() => toggleSelect(r)}>
                        <td>
                          <input type="checkbox" checked={isSel} readOnly/>
                        </td>
                        <td><a className="link">{r.Name}</a></td>
                        <td>{r.ProductCode}</td>
                        <td style={{textAlign: 'right'}}>{USD(r.ListPrice)}</td>
                        <td style={{fontSize: 12, color: '#3e3e3c', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>
                          {r.Description}
                        </td>
                        <td>{r.Family}</td>
                      </tr>
                    );
                  })}
                  {filteredRows.length === 0 && (
                    <tr><td colSpan={6} style={{padding: 24, textAlign: 'center', color: '#706e6b'}}>
                      {showSelectedOnly && selectedCount === 0
                        ? 'Nothing selected yet.'
                        : 'No products match.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="modal-body" style={{maxHeight: '65vh', overflowY: 'auto'}}>
            <table className="rl-table" style={{width: '100%'}}>
              <thead>
                <tr>
                  <th style={{width: 32}}>#</th>
                  <th>*Product</th>
                  <th style={{width: 120}}>*Quantity</th>
                  <th style={{width: 140}}>*Sales Price</th>
                  <th>Line Description</th>
                  <th style={{width: 36}}></th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(selected).map(([pbeId, line], i) => {
                  const row = line._row;
                  return (
                    <tr key={pbeId}>
                      <td style={{color: '#706e6b'}}>{i + 1}</td>
                      <td><a className="link">{row.Name}</a></td>
                      <td>
                        <input className="ap-input" type="number" min="0" step="0.01"
                               value={line.Quantity}
                               onChange={e => updateLineField(pbeId, 'Quantity', e.target.value)}
                               style={{width: '100%'}}/>
                      </td>
                      <td>
                        <input className="ap-input" type="number" min="0" step="0.01"
                               value={line.UnitPrice}
                               onChange={e => updateLineField(pbeId, 'UnitPrice', e.target.value)}
                               style={{width: '100%'}}/>
                      </td>
                      <td>
                        <input className="ap-input" type="text"
                               value={line.Description || ''}
                               onChange={e => updateLineField(pbeId, 'Description', e.target.value)}
                               placeholder=""
                               style={{width: '100%'}}/>
                      </td>
                      <td>
                        <button type="button"
                                onClick={() => removeLine(pbeId)}
                                title="Remove line"
                                style={{background: 'none', border: 'none', color: '#c23934', cursor: 'pointer', fontSize: 16}}>
                          🗑
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {selectedCount === 0 && (
              <div style={{padding: 24, textAlign: 'center', color: '#706e6b'}}>
                Nothing selected. Go back to add products.
              </div>
            )}
          </div>
        )}

        <div className="modal-foot">
          {step === 1 && (
            <>
              <button className="btn-secondary" onClick={onClose}>Cancel</button>
              <button className="btn-primary" disabled={selectedCount === 0}
                      onClick={() => setStep(2)}>Next</button>
            </>
          )}
          {step === 2 && (
            <>
              <button className="btn-secondary" onClick={() => setStep(1)}>Back</button>
              <button className="btn-secondary" onClick={onClose}>Cancel</button>
              <button className="btn-primary" disabled={selectedCount === 0}
                      onClick={submit}>Save</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

registerComponent('AddProductsToOpp', AddProductsToOpp);
