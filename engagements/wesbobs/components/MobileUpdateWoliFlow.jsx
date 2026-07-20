// @salesforce-equivalent: Flow (FieldServiceMobile) — SFS_Mobile_Update_WOLI
// @consumes: WorkOrderLineItem
// @writes:   WorkOrderLineItem.Status (bulk update on Finish)
// @invoked-from: components/FieldServiceMobileApp.jsx — Actions drawer
//                ("Update Work Order Line Items") or WOLI row kebab.
//
// T8.L Item E — Mobile Update WOLI flow. Mirrors the ACCL flow at
//   subsume/real-sfdc-metadata/All ACCL Flows Fields Objects/flows/
//   SFS_Mobile_Update_WOLI/flow_metadata.json
//
// Shape:
//   1. Lookup open WOLIs scoped to (woId, woliId?) — WHERE
//      WorkOrderId = woId AND Status NOT IN
//      ('Completed','Closed','Canceled','Removed'). If a specific
//      woliId was passed, filter to that single line.
//   2. If no open WOLIs, jump to the final confirmation screen with a
//      "no open WOLIs" variant.
//   3. Loop over WOLIs in Id-asc order. Each iteration shows the
//      WOLI Subject + a Status dropdown defaulting to current.
//   4. Accumulate { id, Status } into a virtual collection.
//   5. On Finish, bulk org.update each WOLI with its chosen status.
//      Triggers the inventory consumption automation (Item J) for any
//      WOLI flipped to Completed.
//   6. Final confirmation screen.
//
// The WOLI Update flow is form-factor-agnostic logic; the rendering is
// mobile-shaped (full-width buttons, big tap targets, single-line
// dropdown) but the persistence goes through the same org.update path
// as desktop.

(function () {

const SFS_ORANGE  = '#c46f0a';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_DIVIDER = '#ecebea';

// T8.M Item H — added 'Substituted' to the terminal set. The mobile loop
// only iterates lines the tech can still act on; Removed and Substituted
// lines are part of a Change Order's audit history and are filtered out
// of the mobile view entirely.
const TERMINAL_STATUSES = new Set(['Completed', 'Closed', 'Canceled', 'Removed', 'Substituted']);

// Capture Photo button (talking point). A LOCAL copy of the SharinPix capture
// element — NOT the shared window.SpxPhotoCapture. Bobby: "mobile won't show the
// photo unless we use SharinPix. I'd remove the photo preview." No thumbnail and
// no file picker — clicking just toggles between the two label states
// ("(file uploaded)" on / off). Nothing is persisted — state is in-session only.
function WoliPhotoCapture({ value, onChange, verb, inp }){
  const has = !!value;
  return (
    <div>
      <button onClick={() => onChange(has ? '' : 'photo')}
        style={{ ...inp, display:'flex', alignItems:'center', gap:8, cursor:'pointer', textAlign:'left', color:'#1b5e9b', fontWeight:600 }}>
        <span style={{fontSize:16}}>📷</span>
        <span>{verb || 'Take / Upload Photo'}{has ? ' (file uploaded)' : ''}</span>
      </button>
    </div>
  );
}

function MobileUpdateWoliFlow({ woId, woliId, onClose }){
  useOrg();
  // Fetch the candidate WOLIs once at flow-start. Mutating during the
  // flow only affects the buffer; we commit on Finish.
  const initialWolis = useMemo(() => {
    let rows = (ORG().query('WorkOrderLineItem', {}) || []).filter(w => w.WorkOrderId === woId);
    if (woliId) rows = rows.filter(w => w.Id === woliId);
    rows = rows.filter(w => !TERMINAL_STATUSES.has(w.Status));
    // T8.M Item H — also exclude negative-quantity offset lines. A
    // tech can't "update" a -1 quantity offset; it's an accounting row.
    rows = rows.filter(w => Number(w.Quantity || 0) >= 0);
    rows.sort((a,b) => (a.Id < b.Id ? -1 : a.Id > b.Id ? 1 : 0));
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [woId, woliId]);

  // Pre-populate the staged buffer with each WOLI's current status. `apply`
  // is how many to install THIS session (increment) and starts at 0; the
  // already-installed total is read from the WOLI snapshot at commit. [Pass 3]
  const [staged, setStaged] = useState(() => {
    const map = {};
    // T2-8: per-unit model — each line is qty 1 and carries its own serial.
    // Stage the current status + serial; the "apply quantity" input was removed
    // (Bobby 6/26: "you don't need a quantity on there… assume quantity of one").
    initialWolis.forEach(w => { map[w.Id] = { status: w.Status || 'New', serial: w.Serial_Number__c || '' }; });
    return map;
  });

  const [idx, setIdx] = useState(0);  // current loop index
  const [done, setDone] = useState(false);
  // Capture Photo (talking point) — ephemeral, per-WOLI, not persisted anywhere yet.
  const [photos, setPhotos] = useState({});

  // C12/Q18: NC mode — when the WO Department__c == 'New Construction', show only
  // New / Installed / Returned. 'Installed' replaces 'Completed' in this UI.
  // Consumption automation fires on Status=Installed via woli-status-consumed.jsx (updated C1).
  const wo = woId ? ORG().get('WorkOrder', woId) : null;
  const isNcWo = wo?.Department__c === 'New Construction';
  // Pass 3: the Update WOLI screen offers only New / Installed. Returns are
  // handled exclusively in the Manage Inventory LWC (which sets Status =
  // 'Returned'); manual 'Returned' selection here is removed. useMemo kept so
  // hook order stays stable across the early-returns below.
  const statusPicklistValues = useMemo(() => ['New', 'Installed'], []);

  // No open WOLIs → skip straight to the confirmation screen
  // with the "nothing to update" variant.
  const empty = initialWolis.length === 0;
  if (empty || done) {
    return (
      <FlowFrame onClose={onClose} title={empty ? 'No open line items' : 'Work Order Update'}>
        <div style={{padding:'40px 24px', textAlign:'center'}}>
          <div style={{fontSize:46, color:'#3ba755', marginBottom:14}}>✓</div>
          <div style={{fontSize:16, color:SFS_TEXT, fontWeight:600, marginBottom:8}}>
            {empty ? 'No open WOLIs' : 'Work Order Line Item(s) have been updated.'}
          </div>
          <div style={{fontSize:13, color:SFS_MUTED, lineHeight:1.4}}>
            {empty
              ? 'All Work Order Line Items on this Work Order are already in a terminal status (Completed, Closed, Canceled, or Removed). Nothing to update.'
              : 'Inventory consumption automation has fired for any WOLI marked Installed — Product Items Consumed have been generated and van stock decremented accordingly.'}
          </div>
        </div>
        <FlowFooter
          right={<FlowButton primary onClick={onClose}>Finish</FlowButton>}/>
      </FlowFrame>
    );
  }

  const current = initialWolis[idx];
  const isLast  = idx === initialWolis.length - 1;
  const product = current.Product2Id ? ORG().get('Product2', current.Product2Id) : null;

  // Load-time snapshot (initialWolis is frozen at flow start via useMemo) — these
  // do NOT react to the Apply input, so the tech can always see how much is left
  // and the ceiling for Apply to Quantity. [Pass 3 / Jun-13]
  const loadLineQty   = Number(current.Quantity) || 0;
  const loadInstalled = Number(current.Installed_Qty__c) || 0;
  const loadReturned  = Number(current.Returned_Qty__c) || 0;
  // Remaining nets out BOTH installed and returned units, so returned stock can't
  // later be re-installed (count-integrity guardrail). [Jun-13]
  const loadRemaining = Math.max(0, loadLineQty - loadInstalled - loadReturned);

  // Status options: New/Installed are the selectable NC values, but if THIS
  // line's current status is something else (e.g. 'Returned', set by Manage
  // Inventory), keep it on the dropdown for this one line so we don't silently
  // default to 'New' and overwrite it. The tech can switch away and back. [Jun-13]
  const curStatusVal = (staged[current.Id] && staged[current.Id].status) || current.Status || 'New';
  const statusOptions = statusPicklistValues.includes(curStatusVal)
    ? statusPicklistValues
    : [curStatusVal, ...statusPicklistValues];
  // Apply to Quantity is only meaningful when the line is being set New/Installed.
  // If the preserved current status is something else (e.g. 'Returned'), disable
  // the field so a quantity can't be applied to a non-install status. [Jun-13]
  const applyDisabled = !['New', 'Installed'].includes(curStatusVal);

  function setStagedStatus(s){ setStaged(prev => ({ ...prev, [current.Id]: { ...(prev[current.Id] || {}), status: s } })); }
  // T2-8: capture this unit's serial (free text). Each line is qty 1, so there's
  // no quantity multiplier — marking the line Installed installs its single unit.
  function setStagedSerial(v){ setStaged(prev => ({ ...prev, [current.Id]: { ...(prev[current.Id] || {}), serial: v } })); }
  function back(){
    if (idx > 0) setIdx(idx - 1);
  }
  function next(){
    if (isLast) {
      // Commit all staged changes. org.update triggers the inventory
      // automation for WOLIs flipped to Completed/Installed. Quantity is
      // persisted alongside Status so the WOLI reflects what was actually
      // installed (the consume automation reads WOLI.Quantity).
      Object.entries(staged).forEach(([id, st]) => {
        const before = initialWolis.find(w => w.Id === id);
        if (!before || !st) return;
        const total     = Number(before.Quantity) || 0;
        const instSoFar = Number(before.Installed_Qty__c) || 0;
        // T2-8: qty-1 per-unit model — marking a line Installed installs its full
        // (single) quantity; the partial-quantity entry was removed from this screen.
        const newI = st.status === 'Installed' ? total : instSoFar;
        const statusChanged = before.Status !== st.status;
        const qtyChanged    = newI !== instSoFar;
        const serialChanged = (before.Serial_Number__c || '') !== (st.serial || '');
        if (!statusChanged && !qtyChanged && !serialChanged) return; // no-op
        const patch = { LastModifiedDate: new Date().toISOString() };
        if (statusChanged) patch.Status = st.status;
        if (qtyChanged)    patch.Installed_Qty__c = newI;
        if (serialChanged) patch.Serial_Number__c = st.serial ? st.serial.trim() : null;
        // Status → Installed triggers the consumption automation
        // (ProductConsumed + ProductItemTransaction). Returns are handled
        // exclusively in the Manage Inventory LWC. [Pass 3]
        try {
          ORG().update('WorkOrderLineItem', id, patch);
        } catch (err) {
          console.error('[MobileUpdateWoliFlow] update failed', id, err);
        }
      });
      // FSL flows close on Finish — no confirmation screen [Matt 2026-06-15].
      // (the `done` screen above is retained, still used for the `empty` case).
      pushToast({ msg: 'Work Order line item(s) updated.', kind: 'success' });
      onClose();
    } else {
      setIdx(idx + 1);
    }
  }

  return (
    <FlowFrame onClose={onClose} title={`Step ${idx+1} of ${initialWolis.length}`}>
      <div style={{padding:'24px 24px 14px'}}>
        <div style={{fontSize:20, fontWeight:600, color:SFS_TEXT, textAlign:'center', marginBottom:18}}>Work Order Line Item Update</div>
        <div style={{padding:'14px', background:'#f9f9f9', borderRadius:8, marginBottom:18}}>
          <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px', marginBottom:6}}>LINE ITEM</div>
          <div style={{fontSize:14, color:SFS_TEXT, lineHeight:1.4}}>
            <div style={{fontWeight:600}}>{current.LineItemNumber || current.Id.slice(-8)}</div>
            <div style={{marginTop:4}}>{current.Subject || product?.Name || 'Line Item'}</div>
          </div>
        </div>
        <div style={{marginBottom:8, fontSize:13, fontWeight:600, color:SFS_TEXT}}>Status</div>
        <select
          value={curStatusVal}
          onChange={e => setStagedStatus(e.target.value)}
          style={{width:'100%', padding:'12px 10px', fontSize:14, color:SFS_TEXT, border:'1px solid #c8c6c6', borderRadius:4, background:'#fff', fontFamily:'inherit'}}>
          {statusOptions.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
        {/* T2-8: Serial Number replaces the Apply-to-Quantity input. Each line is
            qty 1, listed individually, so the tech records one serial per unit. */}
        <div style={{margin:'16px 0 4px'}}>
          <div style={{fontSize:13, fontWeight:600, color:SFS_TEXT, marginBottom:6}}>Serial Number</div>
          <input type="text"
            value={staged[current.Id]?.serial || ''}
            onChange={e => setStagedSerial(e.target.value)}
            placeholder="Scan or enter this unit's serial (leave blank if none)"
            style={{width:'100%', padding:'12px 10px', fontSize:14, color:SFS_TEXT, border:'1px solid #c8c6c6', borderRadius:4, background:'#fff', fontFamily:'inherit', boxSizing:'border-box'}} />
          <p style={{margin:'8px 0 0', fontSize:12, color:SFS_MUTED, lineHeight:1.6}}>
            One unit per line (qty {loadLineQty || 1}) — enter this unit's serial. Non-serialized lines can be left blank.
          </p>
          {/* Capture Photo (talking point) — local no-preview variant. Sits directly
              under the Serial Number field; label shows "(file uploaded)" once picked. */}
          <div style={{marginTop:12}}>
            <WoliPhotoCapture
              value={photos[current.Id] || ''}
              onChange={v => setPhotos(prev => ({ ...prev, [current.Id]: v }))}
              verb="Take / Upload Photo"
              inp={{width:'100%', padding:'12px 10px', fontSize:14, color:SFS_TEXT, border:'1px solid #c8c6c6', borderRadius:4, background:'#fff', fontFamily:'inherit', boxSizing:'border-box'}}
            />
          </div>
        </div>
        {staged[current.Id] && staged[current.Id].status === 'Installed' && (
          <div style={{marginTop:12, padding:'10px 12px', background:'#e3fad6', border:'1px solid #b9e0a4', borderRadius:4, fontSize:12, color:'#286500', lineHeight:1.4}}>
            On Finish, this product will be consumed from your van inventory. A ProductConsumed record will be generated and the van stock decremented.
          </div>
        )}
        {isNcWo && (
          <div style={{marginTop:6, padding:'6px 10px', background:'#eef6ff', border:'1px solid #b3d4f5', borderRadius:4, fontSize:11, color:'#16325c'}}>
            NC mode — mark lines New or Installed. Returns are handled in Manage Inventory.
          </div>
        )}
      </div>
      <FlowFooter
        left={idx > 0 ? <FlowButton onClick={back}>Back</FlowButton> : null}
        right={<FlowButton primary onClick={next}>{isLast ? 'Finish' : 'Next'}</FlowButton>}/>
    </FlowFrame>
  );
}

// ───────────────────────────────────────────────────────────────────
// Frame + footer primitives — shared with MobileChangeOrderRequest.
// Both flows want a full-screen take-over above the mobile shell's
// body slot. Rendered as a fixed overlay positioned within the phone
// frame (parent ms-frame is position:relative).
// ───────────────────────────────────────────────────────────────────
function FlowFrame({ title, children, onClose }){
  return (
    <div style={{position:'absolute', inset:0, background:'#fff', display:'flex', flexDirection:'column', zIndex:40}}>
      <div style={{background:SFS_ORANGE, color:'#fff', padding:'14px 16px', display:'flex', alignItems:'center', gap:8}}>
        <button onClick={onClose} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', padding:0, fontSize:18, lineHeight:1}}>×</button>
        <div style={{flex:1, fontSize:14, fontWeight:500, textAlign:'center', marginRight:24}}>{title}</div>
      </div>
      <div style={{flex:1, overflowY:'auto'}}>{children}</div>
    </div>
  );
}
function FlowFooter({ left, right }){
  return (
    <div style={{display:'flex', gap:10, padding:'12px 16px 18px', borderTop:'1px solid '+SFS_DIVIDER, background:'#fff'}}>
      <div style={{flex:1}}>{left}</div>
      <div>{right}</div>
    </div>
  );
}
function FlowButton({ primary, onClick, children, disabled }){
  return (
    <button onClick={onClick} disabled={disabled}
            style={{
              padding:'12px 22px', fontSize:14, fontWeight:600,
              border: primary ? 'none' : '1px solid '+SFS_LINK,
              background: disabled ? '#c8c6c6' : (primary ? SFS_LINK : '#fff'),
              color: primary ? '#fff' : SFS_LINK,
              borderRadius:4, cursor: disabled ? 'default' : 'pointer',
              minWidth: 90,
              fontFamily:'inherit',
            }}>
      {children}
    </button>
  );
}

// Make frame primitives accessible to MobileChangeOrderRequest so it
// can reuse the same look-and-feel.
try {
  window.MobileFlowFrame  = FlowFrame;
  window.MobileFlowFooter = FlowFooter;
  window.MobileFlowButton = FlowButton;
} catch(_) {}

registerComponent('MobileUpdateWoliFlow', MobileUpdateWoliFlow);

})();
