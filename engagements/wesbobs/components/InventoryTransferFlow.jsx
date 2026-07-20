// @salesforce-equivalent: LWC (InventoryTransferLWC)
// @invoked-from: components/FieldServiceMobileApp.jsx — Actions drawer ("Manage Inventory")
// C11 — Manage Inventory LWC. Three functions:
//   • Transfer (Equipment): warehouse → tech's van for this job's WOLIs
//   • Return: un-installed WOLI quantities van → warehouse, WOLI Status → Returned
//   • Request Parts: product search + qty list → Status=Requested WOLIs + one
//     dispatcher Task whose Description is the exact payload synced to Acumatica
// Security: same-company warehouses only; no WES↔Bob's cross-visibility.
// Source warehouse is always a non-mobile Warehouse Location (the tech's
// ServiceResource.Default_Warehouse__c may point at their VAN — that is the
// transfer DESTINATION, never the source).
(function () {

const SFS_ORANGE  = '#c46f0a';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_DIVIDER = '#ecebea';

// ── Security & location helpers ──────────────────────────────────
// @poc-only: brand-name-based company filter. Production uses ServiceTerritory.Brand__c.
function activeSR() {
  const uid = (typeof PERMS === 'function' && PERMS()) ? PERMS().getActiveUserId() : null;
  if (!uid) return null;
  return ((ORG().query('ServiceResource', {}) || []).find(sr => sr.RelatedRecordId === uid)) || null;
}
// Resolve the tech's van: Default_Warehouse__c when it's a mobile (Vehicle)
// Location; otherwise the mobile Location whose name references the tech or
// their crew; otherwise the Location linked to their ServiceResource.
function resolveVan(sr) {
  if (!sr) return null;
  const def = sr.Default_Warehouse__c ? ORG().get('Location', sr.Default_Warehouse__c) : null;
  if (def && def.IsMobile) return def;
  const mobiles = (ORG().query('Location', {}) || []).filter(l => l.IsMobile && l.IsInventoryLocation);
  const srName = String(sr.Name || '').toLowerCase();
  const byName = srName && mobiles.find(l => String(l.Name || '').toLowerCase().includes(srName));
  if (byName) return byName;
  const bySr = mobiles.find(l => l.Service_Resource__c === sr.Id);
  return bySr || null;
}
function sameCompanyWarehouses(woBrand) {
  const hint = woBrand === 'Bobs' ? "Bob's" : 'WES';
  return (ORG().query('Location', {}) || []).filter(l =>
    l.IsInventoryLocation && !l.IsMobile && l.LocationType === 'Warehouse' && l.Name.includes(hint)
  );
}
// Default source warehouse: brand-matching main warehouse. If the SR's
// Default_Warehouse__c happens to be a non-mobile warehouse in the brand
// list, prefer it; the van never qualifies as a source.
function defaultSourceWarehouseId(sr, warehouses) {
  if (sr?.Default_Warehouse__c) {
    const hit = warehouses.find(l => l.Id === sr.Default_Warehouse__c);
    if (hit) return hit.Id;
  }
  return warehouses[0]?.Id || '';
}
function getOrCreatePI(locationId, product2Id) {
  const ex = (ORG().query('ProductItem', {}) || []).find(
    p => p.LocationId === locationId && p.Product2Id === product2Id
  );
  if (ex) return ex;
  return ORG().create('ProductItem', { Product2Id: product2Id, LocationId: locationId, QuantityOnHand: 0, QuantityUnitOfMeasure: 'Each' });
}
// Move quantity between two Locations. Creates a Product Transfer (FSL
// standard) per product, decrements the source PI, increments the destination
// PI (creating it if absent), and writes a PIT ledger row per side —
// TransactionType 'Transferred', RelatedRecord_Type__c 'ProductTransfer'
// referencing the new Product Transfer. [Pass 3 — inventory model]
function doTransfer(fromId, toId, items, description) {
  const now = new Date().toISOString();
  const desc = description || 'C11 Manage Inventory transfer';
  for (const { product2Id, qty } of items) {
    if (!product2Id || !qty) continue;
    const src = getOrCreatePI(fromId, product2Id);
    const dst = getOrCreatePI(toId, product2Id);
    // Product Transfer — received immediately in this POC (no in-transit step).
    let xferId = null;
    try {
      const xfer = ORG().create('ProductTransfer', {
        Product2Id:            product2Id,
        SourceLocationId:      fromId,
        DestinationLocationId: toId,
        SourceProductItemId:   src.Id,
        QuantitySent:          qty,
        QuantityReceived:      qty,
        IsReceived:            true,
        QuantityUnitOfMeasure: src.QuantityUnitOfMeasure || 'Each',
        Description:           desc,
        CreatedDate:           now,
        LastModifiedDate:      now,
      });
      xferId = xfer ? xfer.Id : null;
    } catch (e) { console.warn('[doTransfer] ProductTransfer create failed', e); }
    const srcAfter = Math.max(0, (Number(src.QuantityOnHand) || 0) - qty);
    ORG().update('ProductItem', src.Id, { QuantityOnHand: srcAfter });
    ORG().create('ProductItemTransaction', { ProductItemId: src.Id, TransactionType: 'Transferred', QuantityChange: -qty, RelatedRecordId: xferId, RelatedRecord_Type__c: 'ProductTransfer', Description: desc, CreatedDate: now });
    const dstAfter = (Number(dst.QuantityOnHand) || 0) + qty;
    ORG().update('ProductItem', dst.Id, { QuantityOnHand: dstAfter });
    ORG().create('ProductItemTransaction', { ProductItemId: dst.Id, TransactionType: 'Transferred', QuantityChange: qty, RelatedRecordId: xferId, RelatedRecord_Type__c: 'ProductTransfer', Description: desc, CreatedDate: now });
  }
}

// Return default: the warehouse the van's stock was most recently transferred
// FROM (i.e., where the parts were originally pulled). Data-driven off the
// Product Transfer history into this van; falls back to null. [Pass 3]
function originalSourceWarehouseId(vanId) {
  if (!vanId) return '';
  const inbound = (ORG().query('ProductTransfer', {}) || [])
    .filter(t => t.DestinationLocationId === vanId && t.SourceLocationId)
    .sort((a, b) => String(b.CreatedDate || '').localeCompare(String(a.CreatedDate || '')));
  for (const t of inbound) {
    const loc = ORG().get('Location', t.SourceLocationId);
    if (loc && !loc.IsMobile) return loc.Id;
  }
  return '';
}

// ── Shared UI primitives (match MobileUpdateWoliFlow look) ───────
function ItfFrame({ title, onClose, children }) {
  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18,lineHeight:1}}>×</button>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>{title}</div>
      </div>
      <div style={{flex:1,overflowY:'auto'}}>{children}</div>
    </div>
  );
}
function ItfFooter({ left, right }) {
  return (
    <div style={{display:'flex',gap:10,padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER,background:'#fff'}}>
      <div style={{flex:1}}>{left}</div><div>{right}</div>
    </div>
  );
}
function ItfBtn({ primary, onClick, children, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled}
      style={{padding:'12px 22px',fontSize:14,fontWeight:600,border:primary?'none':'1px solid '+SFS_LINK,
        background:disabled?'#c8c6c6':(primary?SFS_LINK:'#fff'),color:primary?'#fff':SFS_LINK,
        borderRadius:4,cursor:disabled?'default':'pointer',minWidth:90,fontFamily:'inherit'}}>
      {children}
    </button>
  );
}

// ── Transfer screen: warehouse → van ─────────────────────────────
function TransferScreen({ woId, woBrand, onBack, onDone }) {
  useOrg();
  const sr = activeSR();
  const van = resolveVan(sr);
  const warehouses = sameCompanyWarehouses(woBrand);
  const [fromId, setFromId] = React.useState(() => defaultSourceWarehouseId(sr, warehouses));
  const [sel, setSel] = React.useState({});   // { woliId: qty }

  const wolis = (ORG().query('WorkOrderLineItem', {}) || [])
    .filter(w => w.WorkOrderId === woId && Number(w.Quantity || 0) > 0
                 && !['Removed','Substituted','Canceled','Closed'].includes(w.Status));

  function toggle(id, defaultQty) {
    setSel(s => { const n = {...s}; n[id] ? delete n[id] : n[id] = defaultQty; return n; });
  }

  function confirm() {
    if (!van) { pushToast({ msg: 'No van Location resolved for your Service Resource.', kind: 'warn' }); return; }
    const items = Object.entries(sel).map(([id, qty]) => {
      const w = ORG().get('WorkOrderLineItem', id);
      return { product2Id: w?.Product2Id, qty: Number(qty) };
    }).filter(i => i.product2Id && i.qty > 0);
    if (!items.length) { pushToast({ msg: 'Select at least one item.', kind: 'warn' }); return; }
    doTransfer(fromId, van.Id, items, 'C11 Manage Inventory — warehouse to van transfer');
    const fromName = (ORG().get('Location', fromId))?.Name || 'warehouse';
    onDone(`${items.length} line item(s) transferred from ${fromName} → ${van.Name}. Van inventory updated.`);
  }

  return (
    <ItfFrame title="Transfer (Equipment)" onClose={onBack}>
      <div style={{padding:'16px'}}>
        <div style={{marginBottom:14}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>FROM (WAREHOUSE)</div>
          <select value={fromId} onChange={e => setFromId(e.target.value)}
            style={{width:'100%',padding:'10px',fontSize:14,border:'1px solid #c8c6c6',borderRadius:4,background:'#fff',fontFamily:'inherit'}}>
            {warehouses.map(l => <option key={l.Id} value={l.Id}>{l.Name}</option>)}
            {!warehouses.length && <option value="">No warehouses available</option>}
          </select>
        </div>
        <div style={{marginBottom:16}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>TO (YOUR VAN)</div>
          <div style={{padding:'10px',background:'#f3f3f3',borderRadius:4,fontSize:14,color:van?SFS_TEXT:'#c23934'}}>
            {van ? van.Name : '⚠ No van Location resolved (set Default Warehouse on your Service Resource to your van, or name the van after your crew).'}
          </div>
        </div>
        <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:8}}>
          WORK ORDER LINE ITEMS — {Object.keys(sel).length} SELECTED
        </div>
        {wolis.length === 0
          ? <div style={{padding:'20px',textAlign:'center',color:SFS_MUTED,fontSize:13}}>No open line items on this Work Order.</div>
          : wolis.map(w => {
            const prod = w.Product2Id ? ORG().get('Product2', w.Product2Id) : null;
            const checked = !!sel[w.Id];
            return (
              <div key={w.Id} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 0',borderBottom:'1px solid '+SFS_DIVIDER}}>
                <input type="checkbox" checked={checked} onChange={() => toggle(w.Id, Number(w.Quantity)||1)}
                  style={{width:20,height:20,cursor:'pointer'}} />
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:checked?600:400,color:SFS_TEXT}}>{w.Subject || prod?.Name || 'Line Item'}</div>
                  <div style={{fontSize:11,color:SFS_MUTED}}>Qty on WO: {w.Quantity}</div>
                </div>
                {checked && (
                  <input type="number" value={sel[w.Id]} min={1} max={99}
                    onChange={e => setSel(s => ({...s, [w.Id]: Math.max(1, Number(e.target.value)||1)}))}
                    style={{width:56,padding:'6px',fontSize:13,border:'1px solid #c8c6c6',borderRadius:3,textAlign:'right'}} />
                )}
              </div>
            );
          })
        }
      </div>
      <ItfFooter left={<ItfBtn onClick={onBack}>Cancel</ItfBtn>}
        right={<ItfBtn primary onClick={confirm} disabled={!Object.keys(sel).length || !van}>Confirm Transfer</ItfBtn>} />
    </ItfFrame>
  );
}

// ── Return screen: un-installed WOLI quantities van → warehouse ──
// Lists this WO's WOLIs that are NOT installed/terminal — i.e. items with
// remaining quantity on the truck. On confirm: warehouse PI +qty, van PI
// −qty, PIT 'Transferred' rows ("Return to warehouse"), and fully-returned
// WOLIs flip Status → 'Returned'.
const RETURN_EXCLUDED_STATUSES = ['Installed','Returned','Canceled','Removed','Substituted','Completed','Closed'];
function ReturnScreen({ woId, woBrand, onBack, onDone }) {
  useOrg();
  const sr = activeSR();
  const van = resolveVan(sr);
  const warehouses = sameCompanyWarehouses(woBrand);
  // Default the return destination to the warehouse these parts were
  // originally pulled from (data-driven off the van's transfer history);
  // fall back to the brand's main warehouse. Tech can override. [Pass 3]
  const [toId, setToId] = React.useState(() => originalSourceWarehouseId(van) || defaultSourceWarehouseId(sr, warehouses));
  const [sel, setSel] = React.useState({});   // { woliId: qty }

  // Returnable = units neither installed nor already returned (caps the qty input
  // and the default). [Jun-13]
  const returnableQty = (w) => Math.max(0, (Number(w.Quantity) || 0) - (Number(w.Installed_Qty__c) || 0) - (Number(w.Returned_Qty__c) || 0));
  const wolis = (ORG().query('WorkOrderLineItem', {}) || [])
    .filter(w => w.WorkOrderId === woId
                 && returnableQty(w) > 0
                 && !RETURN_EXCLUDED_STATUSES.includes(w.Status));

  function toggle(id, defaultQty) {
    setSel(s => { const n = {...s}; n[id] ? delete n[id] : (n[id] = defaultQty); return n; });
  }

  function confirm() {
    if (!van || !toId) { pushToast({ msg: 'Van or warehouse not set.', kind: 'warn' }); return; }
    const picked = Object.entries(sel).map(([id, qty]) => {
      const w = ORG().get('WorkOrderLineItem', id);
      return { woli: w, product2Id: w?.Product2Id, qty: Number(qty) };
    }).filter(i => i.woli && i.product2Id && i.qty > 0);
    if (!picked.length) { pushToast({ msg: 'Select at least one item.', kind: 'warn' }); return; }
    // Inventory move: van → warehouse, ledgered as 'Transferred' with the
    // return description on both PIT rows.
    doTransfer(van.Id, toId,
      picked.map(i => ({ product2Id: i.product2Id, qty: i.qty })),
      'Return to warehouse');
    // Track Returned_Qty__c so Remaining (= Quantity − Installed − Returned)
    // nets out returns and the units can't later be marked installed. Flip
    // Status → Returned only when the WHOLE line is returned (nothing installed,
    // all units returned). [Jun-13]
    let returned = 0;
    for (const i of picked) {
      const w = ORG().get('WorkOrderLineItem', i.woli.Id) || i.woli;
      const lineQty   = Number(w.Quantity) || 1;
      const installed = Number(w.Installed_Qty__c) || 0;
      const newReturned = (Number(w.Returned_Qty__c) || 0) + (Number(i.qty) || 0);
      const patch = { Returned_Qty__c: newReturned, LastModifiedDate: new Date().toISOString() };
      if (installed <= 0 && newReturned >= lineQty) { patch.Status = 'Returned'; returned++; }
      ORG().update('WorkOrderLineItem', i.woli.Id, patch);
    }
    const toName = (ORG().get('Location', toId))?.Name || 'warehouse';
    onDone(`${picked.length} item(s) returned from ${van.Name} → ${toName}.` +
           (returned ? ` ${returned} line item(s) marked Returned.` : ''));
  }

  return (
    <ItfFrame title="Return" onClose={onBack}>
      <div style={{padding:'16px'}}>
        <div style={{marginBottom:14}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>FROM (YOUR VAN)</div>
          <div style={{padding:'10px',background:'#f3f3f3',borderRadius:4,fontSize:14,color:van?SFS_TEXT:'#c23934'}}>
            {van ? van.Name : '⚠ No van Location resolved.'}
          </div>
        </div>
        <div style={{marginBottom:16}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>TO (WAREHOUSE)</div>
          <select value={toId} onChange={e => setToId(e.target.value)}
            style={{width:'100%',padding:'10px',fontSize:14,border:'1px solid #c8c6c6',borderRadius:4,background:'#fff',fontFamily:'inherit'}}>
            {warehouses.map(l => <option key={l.Id} value={l.Id}>{l.Name}</option>)}
          </select>
        </div>
        <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:8}}>
          NOT-INSTALLED LINE ITEMS — {Object.keys(sel).length} SELECTED
        </div>
        {wolis.length === 0
          ? <div style={{padding:'20px',textAlign:'center',color:SFS_MUTED,fontSize:13}}>
              Nothing to return — every line item on this Work Order is installed or already returned.
            </div>
          : wolis.map(w => {
            const prod = w.Product2Id ? ORG().get('Product2', w.Product2Id) : null;
            const checked = !!sel[w.Id];
            const maxQty = returnableQty(w);
            return (
              <div key={w.Id} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 0',borderBottom:'1px solid '+SFS_DIVIDER}}>
                <input type="checkbox" checked={checked} onChange={() => toggle(w.Id, maxQty)}
                  style={{width:20,height:20,cursor:'pointer'}} />
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:checked?600:400,color:SFS_TEXT}}>{w.Subject || prod?.Name || 'Line Item'}</div>
                  <div style={{fontSize:11,color:SFS_MUTED}}>{w.Status || 'New'} · Returnable: {maxQty} of {w.Quantity}</div>
                </div>
                {checked && (
                  <input type="number" value={sel[w.Id]} min={1} max={maxQty}
                    onChange={e => setSel(s => ({...s, [w.Id]: Math.min(maxQty, Math.max(1, Number(e.target.value)||1))}))}
                    style={{width:56,padding:'6px',fontSize:13,border:'1px solid #c8c6c6',borderRadius:3,textAlign:'right'}} />
                )}
              </div>
            );
          })
        }
      </div>
      <ItfFooter left={<ItfBtn onClick={onBack}>Cancel</ItfBtn>}
        right={<ItfBtn primary onClick={confirm} disabled={!Object.keys(sel).length || !van}>Confirm Return</ItfBtn>} />
    </ItfFrame>
  );
}

// ── Request Parts: product search + Requested WOLIs + Acumatica Task ─
function RequestPartsScreen({ woId, woBrand, onBack, onClose }) {
  useOrg();
  const wo = woId ? ORG().get('WorkOrder', woId) : null;
  const warehouses = sameCompanyWarehouses(woBrand);   // non-mobile only — techs can't ship to vans
  const [deliverTo, setDeliverTo] = React.useState(warehouses[0]?.Id || '');
  const [needBy, setNeedBy] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [items, setItems] = React.useState([]);        // [{uid, kind:'product'|'custom', product2Id?, name, description?, photo?, qty}]
  const [summary, setSummary] = React.useState(null);  // submitted payload text
  // T2-10: custom freehand part entry (mirrors the PLO custom-line UX).
  const [showCustom, setShowCustom] = React.useState(false);
  const [cName, setCName]   = React.useState('');
  const [cDesc, setCDesc]   = React.useState('');
  const [cPhoto, setCPhoto] = React.useState(false);
  const _uid = () => 'r' + Math.random().toString(36).slice(2, 9);

  const results = query.trim().length >= 2
    ? (ORG().query('Product2', {}) || [])
        .filter(p => (p.IsActive !== false)
                     // Exclude bid equipment bundles — Request Parts is for
                     // individual stocked products, not the bundle containers.
                     && !p.Is_Bid_Equipment__c
                     && String(p.Name || '').toLowerCase().includes(query.trim().toLowerCase())
                     && !items.some(i => i.product2Id === p.Id))
        .slice(0, 8)
    : [];

  function addProduct(p) {
    setItems(list => [...list, { uid: _uid(), kind: 'product', product2Id: p.Id, name: p.Name, qty: 1 }]);
    setQuery('');
  }
  // T2-10: add a freehand custom line (no product) — name · description · photo stub; qty fixed at 1 (READ-D).
  function addCustom() {
    if (!cName.trim()) { pushToast({ msg: 'Enter a part name for the custom line.', kind: 'warn' }); return; }
    setItems(list => [...list, { uid: _uid(), kind: 'custom', product2Id: null, name: cName.trim(), description: cDesc.trim(), photo: cPhoto, qty: 1 }]);
    setCName(''); setCDesc(''); setCPhoto(false); setShowCustom(false);
  }
  function setQty(uid, qty) {
    setItems(list => list.map(i => i.uid === uid ? { ...i, qty: Math.max(1, Number(qty) || 1) } : i));
  }
  function removeItem(uid) {
    setItems(list => list.filter(i => i.uid !== uid));
  }

  function submit() {
    if (!items.length) { pushToast({ msg: 'Add at least one product or custom line.', kind: 'warn' }); return; }
    if (!deliverTo)    { pushToast({ msg: 'Select a Deliver To warehouse.', kind: 'warn' }); return; }
    const whName = (ORG().get('Location', deliverTo))?.Name || 'warehouse';
    // (a) one Requested WOLI per line on the current WO. Custom (freehand) lines
    // carry no Product2Id — Will links the product later — and are always qty 1 (READ-D).
    for (const i of items) {
      const isCustom = i.kind === 'custom';
      const note = isCustom
        ? `Custom part request via Manage Inventory${i.description ? ' — ' + i.description : ''}${i.photo ? ' [photo attached]' : ''} — deliver to ${whName}` + (needBy ? `, need by ${needBy}` : '')
        : `Requested via Manage Inventory — deliver to ${whName}` + (needBy ? `, need by ${needBy}` : '');
      ORG().create('WorkOrderLineItem', {
        WorkOrderId: woId,
        Product2Id:  isCustom ? null : i.product2Id,
        Subject:     i.name,
        Quantity:    isCustom ? 1 : i.qty,
        Status:      'Requested',
        Description: note,
        OwnerId:     wo?.OwnerId || null,
      });
    }
    // (b) ONE Task carrying the exact payload that syncs to Acumatica
    const lines = items.map(i => i.kind === 'custom'
      ? `1 x ${i.name} (custom)${i.description ? ' — ' + i.description : ''}${i.photo ? ' [photo]' : ''}`
      : `${i.qty} x ${i.name}`);
    lines.push(`Deliver To: ${whName}`);
    if (needBy) lines.push(`Need By: ${needBy}`);
    const payload = lines.join('\n');
    ORG().create('Task', {
      Subject: `Product Request — ${wo?.WorkOrderNumber || (woId || '').slice(-8)}`,
      Description: 'Product request from Field Service Mobile. This request syncs to Acumatica (via MuleSoft) for fulfillment.\n\n' + payload,
      WhatId: woId,
      WhatType__c: 'WorkOrder',
      Status: 'Not Started',
      Priority: 'Normal',
      OwnerId: wo?.OwnerId || null,
      ActivityDate: new Date().toISOString().slice(0, 10),
    });
    // FSL flows close on Submit — no confirmation screen [Matt 2026-06-15].
    // (the `summary` screen below is retained for easy reactivation.)
    pushToast({ msg: 'Parts request sent.', kind: 'success' });
    onClose();
  }

  // (c) confirmation screen — shows the exact concatenated text
  if (summary != null) {
    return (
      <ItfFrame title="Request Parts" onClose={onClose}>
        <div style={{padding:'24px 16px',textAlign:'center'}}>
          <div style={{fontSize:44,marginBottom:10,color:'#3ba755'}}>✓</div>
          <div style={{fontSize:16,fontWeight:600,color:SFS_TEXT,marginBottom:6}}>Request submitted</div>
          <div style={{fontSize:12,color:SFS_MUTED,marginBottom:16}}>
            This is the information that will be sent to Acumatica:
          </div>
          <div style={{textAlign:'left',whiteSpace:'pre-wrap',fontFamily:'ui-monospace, Menlo, Consolas, monospace',fontSize:13,color:SFS_TEXT,background:'#f3f3f3',border:'1px solid '+SFS_DIVIDER,borderRadius:6,padding:'12px 14px',lineHeight:1.6}}>
            {summary}
          </div>
          <div style={{fontSize:11,color:SFS_MUTED,marginTop:12,lineHeight:1.4}}>
            One Requested line item was added to the Work Order per product, and a Product Request Task was created for fulfillment.
          </div>
        </div>
        <ItfFooter right={<ItfBtn primary onClick={onClose}>Close</ItfBtn>} />
      </ItfFrame>
    );
  }

  return (
    <ItfFrame title="Request Parts" onClose={onBack}>
      <div style={{padding:'16px'}}>
        <div style={{marginBottom:14}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>DELIVER TO (WAREHOUSE)</div>
          <select value={deliverTo} onChange={e => setDeliverTo(e.target.value)}
            style={{width:'100%',padding:'10px',fontSize:14,border:'1px solid #c8c6c6',borderRadius:4,background:'#fff',fontFamily:'inherit'}}>
            {warehouses.map(l => <option key={l.Id} value={l.Id}>{l.Name}</option>)}
            {!warehouses.length && <option value="">No warehouses available</option>}
          </select>
          <div style={{fontSize:11,color:SFS_MUTED,marginTop:4}}>Parts ship to a warehouse for pickup — not to vans.</div>
        </div>
        <div style={{marginBottom:14}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>NEED BY DATE (OPTIONAL)</div>
          <input type="date" value={needBy} onChange={e => setNeedBy(e.target.value)}
            style={{width:'100%',padding:'10px',fontSize:14,border:'1px solid #c8c6c6',borderRadius:4,background:'#fff',fontFamily:'inherit',boxSizing:'border-box'}} />
        </div>
        <div style={{marginBottom:6}}>
          <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:4}}>ADD PRODUCTS</div>
          <input type="text" value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Search products by name…"
            style={{width:'100%',padding:'10px',fontSize:14,border:'1px solid #c8c6c6',borderRadius:4,fontFamily:'inherit',boxSizing:'border-box'}} />
        </div>
        {results.length > 0 && (
          <div style={{border:'1px solid '+SFS_DIVIDER,borderRadius:6,marginBottom:12,overflow:'hidden'}}>
            {results.map(p => (
              <div key={p.Id} onClick={() => addProduct(p)}
                style={{padding:'10px 12px',borderBottom:'1px solid '+SFS_DIVIDER,cursor:'pointer',fontSize:13,color:SFS_LINK}}>
                + {p.Name}{p.ProductCode ? <span style={{color:SFS_MUTED,fontSize:11}}> · {p.ProductCode}</span> : null}
              </div>
            ))}
          </div>
        )}
        {query.trim().length >= 2 && results.length === 0 && (
          <div style={{fontSize:12,color:SFS_MUTED,padding:'6px 2px 12px'}}>No matching products — add it as a custom part below.</div>
        )}
        {/* T2-10: custom freehand part entry — mirrors the PLO custom-line UX. */}
        {!showCustom
          ? <button onClick={() => setShowCustom(true)}
              style={{background:'transparent',border:'1px dashed #c8c6c6',borderRadius:6,color:SFS_LINK,cursor:'pointer',fontSize:13,padding:'9px 12px',width:'100%',marginTop:8,marginBottom:4}}>
              + Add Custom Part (not in catalog)
            </button>
          : <div style={{border:'1px solid '+SFS_DIVIDER,borderRadius:6,padding:'12px',marginTop:8,marginBottom:4,background:'#fbfaf9'}}>
              <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',marginBottom:6}}>CUSTOM PART</div>
              <input type="text" value={cName} onChange={e => setCName(e.target.value)} placeholder="Part name"
                style={{width:'100%',padding:'9px',fontSize:14,border:'1px solid #c8c6c6',borderRadius:4,fontFamily:'inherit',boxSizing:'border-box',marginBottom:8}} />
              <textarea value={cDesc} onChange={e => setCDesc(e.target.value)} placeholder="Description (size, spec, where it goes…)" rows={2}
                style={{width:'100%',padding:'9px',fontSize:13,border:'1px solid #c8c6c6',borderRadius:4,fontFamily:'inherit',boxSizing:'border-box',resize:'vertical',marginBottom:8}} />
              <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:10}}>
                <button onClick={() => setCPhoto(p => !p)}
                  style={{background:cPhoto?'#eaf5ea':'transparent',border:'1px solid '+(cPhoto?'#3ba755':'#c8c6c6'),borderRadius:4,color:cPhoto?'#1c7a33':SFS_TEXT,cursor:'pointer',fontSize:12,padding:'7px 10px'}}>
                  {cPhoto ? '✓ Photo added' : '📷 Add Photo'}
                </button>
                <span style={{fontSize:11,color:SFS_MUTED}}>{cPhoto ? 'A photo will be attached to this request.' : 'Optional — attach a reference photo.'}</span>
              </div>
              <div style={{display:'flex',gap:8}}>
                <ItfBtn primary onClick={addCustom}>Add to request</ItfBtn>
                <ItfBtn onClick={() => { setShowCustom(false); setCName(''); setCDesc(''); setCPhoto(false); }}>Cancel</ItfBtn>
              </div>
            </div>
        }
        <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.5px',margin:'10px 0 8px'}}>
          REQUESTED PRODUCTS — {items.length}
        </div>
        {items.length === 0
          ? <div style={{padding:'14px',textAlign:'center',color:SFS_MUTED,fontSize:13}}>Search above or add a custom part to this request.</div>
          : items.map(i => (
            <div key={i.uid} style={{display:'flex',alignItems:'flex-start',gap:10,padding:'10px 0',borderBottom:'1px solid '+SFS_DIVIDER}}>
              <div style={{flex:1}}>
                <div style={{fontSize:13,fontWeight:600,color:SFS_TEXT}}>
                  {i.name}
                  {i.kind === 'custom' && <span style={{fontSize:10,fontWeight:700,color:SFS_ORANGE,marginLeft:6,border:'1px solid '+SFS_ORANGE,borderRadius:3,padding:'1px 4px'}}>CUSTOM</span>}
                </div>
                {i.kind === 'custom' && i.description && <div style={{fontSize:11,color:SFS_MUTED,marginTop:2}}>{i.description}</div>}
                {i.kind === 'custom' && i.photo && <div style={{fontSize:11,color:'#1c7a33',marginTop:2}}>📷 Photo attached</div>}
              </div>
              {i.kind === 'custom'
                ? <div style={{width:56,textAlign:'right',fontSize:12,color:SFS_MUTED,padding:'6px 0'}}>Qty 1</div>
                : <input type="number" value={i.qty} min={1}
                    onChange={e => setQty(i.uid, e.target.value)}
                    style={{width:56,padding:'6px',fontSize:13,border:'1px solid #c8c6c6',borderRadius:3,textAlign:'right'}} />}
              <button onClick={() => removeItem(i.uid)} title="Remove"
                style={{background:'transparent',border:'none',color:'#c23934',cursor:'pointer',fontSize:16,padding:'2px 6px'}}>×</button>
            </div>
          ))
        }
      </div>
      <ItfFooter left={<ItfBtn onClick={onBack}>Cancel</ItfBtn>}
        right={<ItfBtn primary onClick={submit} disabled={!items.length || !deliverTo}>Submit Request</ItfBtn>} />
    </ItfFrame>
  );
}

// ── Root component ────────────────────────────────────────────────
function InventoryTransferFlow({ woId, onClose }) {
  useOrg();
  const wo = woId ? ORG().get('WorkOrder', woId) : null;
  const woBrand = wo?.Brand__c || 'WES';
  const [step, setStep] = React.useState('menu');
  const [doneMsg, setDoneMsg] = React.useState('');

  if (step === 'done') return (
    <ItfFrame title="Manage Inventory" onClose={onClose}>
      <div style={{padding:'40px 24px',textAlign:'center'}}>
        <div style={{fontSize:48,marginBottom:12,color:'#3ba755'}}>✓</div>
        <div style={{fontSize:16,fontWeight:600,color:SFS_TEXT,marginBottom:8}}>Done</div>
        <div style={{fontSize:13,color:SFS_MUTED,lineHeight:1.5}}>{doneMsg}</div>
      </div>
      <ItfFooter right={<ItfBtn primary onClick={onClose}>Finish</ItfBtn>} />
    </ItfFrame>
  );
  if (step === 'transfer') return <TransferScreen woId={woId} woBrand={woBrand} onBack={() => setStep('menu')} onDone={m => { setDoneMsg(m); setStep('done'); }} />;
  if (step === 'return')   return <ReturnScreen   woId={woId} woBrand={woBrand} onBack={() => setStep('menu')} onDone={m => { setDoneMsg(m); setStep('done'); }} />;
  if (step === 'request')  return <RequestPartsScreen woId={woId} woBrand={woBrand} onBack={() => setStep('menu')} onClose={onClose} />;

  // Menu — title + descriptive text only (no icons)
  return (
    <ItfFrame title="Manage Inventory" onClose={onClose}>
      <div style={{padding:'20px 16px'}}>
        <div style={{fontSize:11,color:SFS_MUTED,fontWeight:700,letterSpacing:'.6px',marginBottom:16}}>SELECT ACTION</div>
        {[
          { key:'transfer', label:'Transfer (Equipment)', sub:'Move this job\'s equipment from the warehouse to your van.' },
          { key:'return',   label:'Return',               sub:'Send not-installed items back to the warehouse and mark the line items Returned.' },
          { key:'request',  label:'Request Parts',        sub:'Request products for this job — delivered to a warehouse, synced to Acumatica.' },
        ].map(a => (
          <button key={a.key} onClick={() => setStep(a.key)}
            style={{display:'block',width:'100%',padding:'16px 14px',marginBottom:10,background:'#f9f9f9',border:'1px solid '+SFS_DIVIDER,borderRadius:8,cursor:'pointer',textAlign:'left',fontFamily:'inherit'}}>
            <div style={{fontSize:15,fontWeight:600,color:SFS_TEXT}}>{a.label}</div>
            <div style={{fontSize:12,color:SFS_MUTED,marginTop:2,lineHeight:1.4}}>{a.sub}</div>
          </button>
        ))}
        <div style={{marginTop:12,padding:'8px 10px',background:'#f3f3f3',borderRadius:4,fontSize:11,color:SFS_MUTED,lineHeight:1.4}}>
          Security: only {woBrand === 'Bobs' ? "Bob's" : 'WES'} warehouses visible. No cross-company (WES↔Bob's) access. [C11/TX]
        </div>
      </div>
    </ItfFrame>
  );
}

registerComponent('InventoryTransferFlow', InventoryTransferFlow);

})();
