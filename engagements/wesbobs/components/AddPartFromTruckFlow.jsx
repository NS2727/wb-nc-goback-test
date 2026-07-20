// AddPartFromTruckFlow — FS Mobile "Add Part from Truck" (retail service).
//
// 2026-07-16 (Matt): REBUILT to match the accelerator flow XML `SFS Mobile - Add WOLI`
// (SFS_Mobile_Add_WOLI_v1.json). That flow is a SINGLE SELF-LOOPING screen, not a list:
//   Get Work Order → Get SA → [Add Products screen: pick ONE product + Qty + Description]
//   → "Was Product Selected?" decision → Create WOLI → loop BACK to the Add Products screen
//   → repeat until the tech leaves the product on "No Product" and exits.
// This component now mirrors that: one product dropdown at a time; "Add to Work Order" creates
// the line and resets the form (the loop); "Done" exits. Per the earlier ask, the accelerator's
// "All Work Order Line Items have been created!" completion screen is intentionally omitted.
//
// PRICING RULES:
//   • Selectable products = INNER JOIN of (on the tech's truck/van) AND (has a PricebookEntry
//     in the Work Order's pricebook = Picture Perfect Pricing). Truck parts without a PPP price
//     are excluded (ordered through a different process).
//   • Price is applied to the WOLI straight from that PPP PricebookEntry, but is NOT shown to
//     the technician anywhere in this flow — per "Hide prices on list [DO]" (Matt / doc).
//
// @conversion-caveat (real SFDC): this action's VISIBILITY should be governed by the
//   TECHNICIAN'S PROFILE (only service technicians get the action), NOT by the Work Order.
//   The POC approximates that by surfacing the FSL Actions-drawer row only on Service Work
//   Orders (FieldServiceMobileApp `isServiceWo`). On conversion, replace the WO-based gate with
//   profile-/permission-based action assignment.
//
// @apex-equivalent: TruckPartService.addLineItemFromTruckStock(Id workOrderId, Id product2Id, Decimal qty)
// @invoked-from:    FieldServiceMobileApp Actions drawer ("Add Part from Truck")
// @reads:  ServiceResource, Location (IsMobile van), ProductItem, Product2, PricebookEntry, WorkOrder
// @writes: WorkOrderLineItem (create, Status 'Added'; UnitPrice from PPP PBE). Does NOT decrement
//          van inventory in this build (consumption deferred — shared woli-status-consumed).

(function () {

const { useState, useMemo } = React;

const SFS_ORANGE  = '#c46f0a';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_BG_SOFT = '#f3f3f3';
const SFS_DIVIDER = '#ecebea';

// Active tech's ServiceResource (matches InventoryTransferFlow.activeSR).
function activeSR(){
  try {
    const uid = (typeof PERMS === 'function' && PERMS()) ? PERMS().getActiveUserId() : null;
    if (!uid) return null;
    return ((ORG().query('ServiceResource', {}) || []).find(sr => sr.RelatedRecordId === uid)) || null;
  } catch (_) { return null; }
}

// Resolve the tech's van (matches InventoryTransferFlow.resolveVan).
function resolveVan(sr){
  if (!sr) return null;
  const def = sr.Default_Warehouse__c ? ORG().get('Location', sr.Default_Warehouse__c) : null;
  if (def && def.IsMobile) return def;
  const mobiles = (ORG().query('Location', {}) || []).filter(l => l.IsMobile && l.IsInventoryLocation);
  const srName = String(sr.Name || '').toLowerCase();
  const byName = srName && mobiles.find(l => String(l.Name || '').toLowerCase().includes(srName));
  if (byName) return byName;
  const bySr = mobiles.find(l => l.Service_Resource__c === sr.Id);
  return bySr || mobiles[0] || null;
}

// Inner-join price: the PricebookEntry for this product in the WO's pricebook (PPP). Returns
// null when the product has no PBE in that book (truck part without PPP price → not selectable).
// NOTE: use ORG().list(sobj, fn) for a predicate — ORG().query(sobj, opts) expects {where: fn};
// a bare function is ignored and returns ALL rows.
function pppEntryFor(pid, pbId){
  if (!pid || !pbId) return null;
  return (ORG().list('PricebookEntry', e => e.Product2Id === pid && e.Pricebook2Id === pbId && e.IsActive !== false) || [])[0] || null;
}

// ─────────────────────────────────────────────────────────────────────
function AddPartFromTruckFlow({ woId, onClose }){
  useOrg();

  const wo  = woId ? ORG().get('WorkOrder', woId) : null;
  const sr  = activeSR();
  const van = resolveVan(sr);
  const pbId = wo && wo.Pricebook2Id;

  // Looping-screen state: ONE product selected at a time (mirrors the XML dropdown), plus a
  // running list of what's been added this visit.
  const [selPiId, setSelPiId] = useState('');
  const [qty, setQty]         = useState(1);
  const [desc, setDesc]       = useState('');
  // Lines ACCUMULATE as PENDING (not created until Save), so the tech can remove them before
  // committing. [Matt 2026-07-16] `checked` holds the removal-checkbox selection.
  const [pending, setPending] = useState([]); // [{key, product2Id, name, qty, price, desc}]
  const [checked, setChecked] = useState({});  // { key: true }

  // Truck stock, INNER-JOINED to the WO's pricebook (PPP). Price is kept internally for the WOLI
  // write but is NEVER surfaced in the UI (hide prices). `remaining` = quantity on the truck
  // MINUS what's already STAGED (pending) for that product, so cumulative staged qty can't
  // exceed the truck total; removing a pending line frees the count back up. Products fully
  // staged drop out of the dropdown. (The van isn't physically decremented — consumption is
  // deferred — so the running total is tracked here.)
  const stock = useMemo(() => {
    if (!van) return [];
    const stagedByProduct = pending.reduce((m, p) => { m[p.product2Id] = (m[p.product2Id] || 0) + (Number(p.qty) || 0); return m; }, {});
    const items = (ORG().query('ProductItem', {}) || []).filter(p => p.LocationId === van.Id && Number(p.QuantityOnHand || 0) > 0);
    return items.map(pi => {
      const prod = ORG().get('Product2', pi.Product2Id) || {};
      // Pricing: retail inner-joins the WO's pricebook (PPP). NC WorkOrders carry
      // no Pricebook2Id, so price go-back replacement parts off Product2.Unit_Price__c
      // (WI8 adaptation — matches the NC "prices off Unit_Price__c" model).
      let price;
      if (pbId) {
        const pbe = pppEntryFor(pi.Product2Id, pbId);
        if (!pbe) return null;   // retail: on the truck but no PPP price → not selectable
        price = Number(pbe.UnitPrice) || 0;
      } else {
        price = Number(prod.Unit_Price__c) || 0;
      }
      const onHand = Number(pi.QuantityOnHand) || 0;
      const remaining = onHand - (stagedByProduct[pi.Product2Id] || 0);
      if (remaining <= 0) return null;   // fully staged this visit → no longer selectable
      return { piId: pi.Id, product2Id: pi.Product2Id, name: prod.Name || pi.Product2Id, onHand, remaining, price };
    }).filter(Boolean).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [van && van.Id, pbId, woId, pending]);

  const selected = stock.find(r => r.piId === selPiId) || null;
  const maxQty = selected ? selected.remaining : 1;
  const canAdd = !!(selected && (Number(qty) || 0) >= 1);
  const checkedCount = Object.keys(checked).filter(k => checked[k]).length;

  // "Add" STAGES a pending line and loops back (resets the form). Nothing is created yet — the
  // WOLIs are generated on Save. (The XML's PBE_Null → Add_Products loop, but deferred so lines
  // can be removed first.)
  function addSelected(){
    if (!canAdd) return;
    const q = Math.max(1, Math.min(Number(qty) || 1, selected.remaining));   // cap at what's still on the truck
    const key = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    setPending(list => [...list, { key, product2Id: selected.product2Id, name: selected.name, qty: q, price: selected.price, desc: (desc || '').trim() }]);
    setSelPiId(''); setQty(1); setDesc('');   // reset → loop back to a fresh selection
  }

  // "Remove Selected" drops the checked pending lines and loops back (form reset). The removed
  // products' counts free up automatically (remaining recomputes). Nothing was created, so
  // there's nothing to delete.
  function removeSelected(){
    if (!checkedCount) return;
    setPending(list => list.filter(p => !checked[p.key]));
    setChecked({});
    setSelPiId(''); setQty(1); setDesc('');
  }

  // "Save" GENERATES the WOLIs for all remaining pending lines, then closes. Prices come from
  // the PPP PricebookEntry (not shown to the tech).
  function save(){
    if (!wo) { onClose(); return; }
    pending.forEach(p => {
      ORG().create('WorkOrderLineItem', {
        WorkOrderId: wo.Id,
        Product2Id:  p.product2Id,
        Subject:     p.name,
        Quantity:    p.qty,
        UnitPrice:   p.price,
        Discount:    0,
        Status:      'Added',
        Type__c:     'Equipment',
        Description: p.desc ? p.desc : 'Added from truck stock.',
        OwnerId:     wo.OwnerId || null,
        // IS-45: inherit asset-worthiness from the linked Product at creation.
        Is_Asset__c: (() => { try { return p.product2Id ? ORG().get('Product2', p.product2Id)?.Is_Asset__c === true : false; } catch(_) { return false; } })(),
      });
    });
    try { if (pending.length) pushToast({ msg: `${pending.length} part line${pending.length === 1 ? '' : 's'} added to the Work Order.`, kind: 'success' }); } catch (_) {}
    onClose();
  }

  const inputStyle = { width:'100%', padding:'9px 10px', fontSize:14, border:'1px solid #c9c7c5', borderRadius:6, boxSizing:'border-box', background:'#fff' };

  return (
    <div style={{position:'absolute', inset:0, background:'#fff', display:'flex', flexDirection:'column', zIndex:40}}>
      <OrangeHeader title="Add Part from Truck" subtitle={wo && wo.WorkOrderNumber ? ('WO • ' + wo.WorkOrderNumber) : ''} onClose={onClose}/>
      <div style={{flex:1, overflowY:'auto', padding:'14px 16px 96px', background:SFS_BG_SOFT}}>
        <div style={{fontSize:11, color:SFS_MUTED, marginBottom:12, lineHeight:1.45}}>
          Select a part stocked on your truck ({van ? (van.Name || 'Van') : 'no van found'}). Pricing is applied automatically from the product catalog. Parts not stocked on your van are not listed.
        </div>

        {!van && (
          <EmptyNote>No truck/van is linked to your Service Resource.</EmptyNote>
        )}
        {van && stock.length === 0 && pending.length === 0 && (
          <EmptyNote>No truck parts are available to add. Use <strong>Manage Inventory → Transfer</strong> to stock this van, then return here.</EmptyNote>
        )}

        {stock.length > 0 && (
          <div style={{background:'#fff', border:'1px solid '+SFS_DIVIDER, borderRadius:10, padding:'14px'}}>
            {/* Product dropdown — one at a time (mirrors the XML "Select a Product" dropdown).
                No prices shown, per "Hide prices on list [DO]". */}
            <div style={{fontSize:12, fontWeight:600, color:SFS_MUTED, marginBottom:5}}>Part</div>
            <select value={selPiId} onChange={(e)=>{ setSelPiId(e.target.value); setQty(1); }} style={inputStyle}>
              <option value="">— Select a part —</option>
              {stock.map(r => (
                <option key={r.piId} value={r.piId}>{r.name} ({r.remaining} available)</option>
              ))}
            </select>

            <div style={{fontSize:12, fontWeight:600, color:SFS_MUTED, margin:'12px 0 5px'}}>Quantity</div>
            <input type="number" min={1} max={maxQty} value={qty} disabled={!selected}
              onChange={(e)=>setQty(Math.max(1, Math.min(Number(e.target.value) || 1, maxQty)))}
              style={{...inputStyle, width:120}}/>

            <div style={{fontSize:12, fontWeight:600, color:SFS_MUTED, margin:'12px 0 5px'}}>Description (optional)</div>
            <textarea rows={2} value={desc} onChange={(e)=>setDesc(e.target.value)} disabled={!selected}
              placeholder="Optional note for this line" style={{...inputStyle, resize:'vertical', fontFamily:'inherit'}}/>

            <button onClick={addSelected} disabled={!canAdd}
              style={{width:'100%', marginTop:14, padding:'11px', fontSize:14, fontWeight:600, background: canAdd ? SFS_ORANGE : '#c9c7c5', color:'#fff', border:'none', borderRadius:6, cursor: canAdd ? 'pointer' : 'not-allowed'}}>
              Add
            </button>
          </div>
        )}

        {pending.length > 0 && (
          <div style={{marginTop:16}}>
            <SectionLabel>To be added ({pending.length})</SectionLabel>
            {pending.map(p => (
              <label key={p.key} style={{display:'flex', alignItems:'center', gap:10, fontSize:13, color:SFS_TEXT, padding:'8px 0', borderBottom:'1px solid '+SFS_DIVIDER, cursor:'pointer'}}>
                <input type="checkbox" checked={!!checked[p.key]}
                  onChange={()=>setChecked(c => ({ ...c, [p.key]: !c[p.key] }))}
                  style={{width:18, height:18, flexShrink:0}}/>
                <span>{p.qty} × {p.name}</span>
              </label>
            ))}
            <button onClick={removeSelected} disabled={!checkedCount}
              style={{marginTop:12, padding:'9px 14px', fontSize:13, fontWeight:600, background:'#fff', color: checkedCount ? '#c23934' : '#a8a8a8', border:'1px solid '+(checkedCount ? '#c23934' : '#c9c7c5'), borderRadius:6, cursor: checkedCount ? 'pointer' : 'not-allowed'}}>
              Remove Selected
            </button>
          </div>
        )}
      </div>
      <StickyFooter>
        <PrimaryButton onClick={save}>{pending.length ? `Save ${pending.length} line item${pending.length === 1 ? '' : 's'}` : 'Done'}</PrimaryButton>
      </StickyFooter>
    </div>
  );
}

function EmptyNote({ children }){
  return <div style={{fontSize:12, color:SFS_MUTED, fontStyle:'italic', padding:'14px 0', lineHeight:1.5}}>{children}</div>;
}

// ── file-local helpers (each component file is its own IIFE) ──────────
function OrangeHeader({ title, subtitle, onBack, onClose, hideClose }){
  return (
    <div style={{background: SFS_ORANGE, color:'#fff', padding:'14px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', minHeight:48}}>
      <div style={{display:'flex', alignItems:'center', gap:10, flex:1, minWidth:0}}>
        {onBack && <button onClick={onBack} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', fontSize:22, padding:0, lineHeight:1}}>‹</button>}
        <div style={{minWidth:0}}>
          <div style={{fontSize:16, fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{title}</div>
          {subtitle && <div style={{fontSize:11, opacity:0.92, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{subtitle}</div>}
        </div>
      </div>
      {!hideClose && onClose && <button onClick={onClose} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', fontSize:18, padding:'0 4px', lineHeight:1}}>×</button>}
    </div>
  );
}
function SectionLabel({ children }){
  return <div style={{fontSize:10, fontWeight:700, color:SFS_MUTED, textTransform:'uppercase', letterSpacing:0.6, marginTop:4, marginBottom:6}}>{children}</div>;
}
function StickyFooter({ children }){
  return <div style={{position:'absolute', bottom:0, left:0, right:0, padding:'10px 14px 14px', background:'#fff', borderTop:'1px solid '+SFS_DIVIDER}}>{children}</div>;
}
function PrimaryButton({ onClick, disabled, children }){
  return (
    <button onClick={onClick} disabled={disabled}
      style={{width:'100%', padding:'12px', fontSize:14, fontWeight:600, background: disabled ? '#c9c7c5' : SFS_ORANGE, color:'#fff', border:'none', borderRadius:6, cursor: disabled ? 'not-allowed' : 'pointer'}}>
      {children}
    </button>
  );
}

registerComponent('AddPartFromTruckFlow', AddPartFromTruckFlow);

})();
