// @salesforce-equivalent: Flow (Screen Flow) — ChangeOrder.SyncToWorkOrder
// @consumes: Opportunity, OpportunityLineItem, WorkOrder, WorkOrderLineItem,
//            Product2, PricebookEntry
// @writes:   WorkOrderLineItem (creates new positive WOLIs with Status=Added
//            for positive OLIs; creates negative offset WOLIs with Status
//            mirroring the original's flipped status — Substituted for swaps,
//            Removed for removals).
// @invoked-from: layouts/Opportunity.json header action "Sync to Work Order".
//
// T8.M Item D — Sync to Work Order screenflow. User-initiated, idempotent.
//
// Pre-flight (all must pass before sync proceeds):
//   1. Opportunity.Work_Order__c is set (i.e., this IS a Change Order Opp).
//   2. Opportunity.StageName == "Closed Won" (CSR has accepted the change).
//   3. No WOLIs on the linked WO already point at OLIs on this CO Opp
//      (idempotency — sync only runs once per CO Opp).
//
// On apply, for each OLI on this CO Opp:
//   • Positive Quantity → create a new WOLI on the WO with Status="Added",
//     Quantity = OLI.Quantity, UnitPrice = OLI.UnitPrice,
//     Product2Id = OLI.Product2Id, PricebookEntryId = OLI.PricebookEntryId,
//     Change_Order_Type__c = OLI.Change_Order_Type__c,
//     Opportunity_Product__c = OLI.Id.
//   • Negative Quantity → create an offset WOLI on the WO with Status
//     MIRRORING the original's flipped status (Substituted for swaps,
//     Removed for removals), Quantity = OLI.Quantity (negative),
//     UnitPrice = OLI.UnitPrice, Product2Id = OLI.Product2Id,
//     Change_Order_Type__c = OLI.Change_Order_Type__c,
//     Opportunity_Product__c = OLI.Id.
//
// Math after sync: original WOLI (positive qty, Status=Substituted/Removed)
//   + offset WOLI (negative qty, same Status as original) = net 0 on that
//   product. For substitutions, new WOLI (positive qty, Status=Added) adds
//   the substitute back in.
//
// Math BEFORE sync is intentionally "wrong" (original is Status=Removed/
//   Substituted but qty is still positive, no offset yet). Demo
//   conversation piece per Matt round-8.

(function () {

const TEXT       = '#16325c';
const MUTED      = '#706e6b';
const LINK       = '#0070d2';
const DIVIDER    = '#ecebea';
const SUCCESS    = '#3ba755';

// ───────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────

function getCoOlis(coOppId){
  return (ORG().query('OpportunityLineItem', {}) || []).filter(o => o.OpportunityId === coOppId);
}

// Idempotency check — has this CO Opp already been synced?
// Returns the existing WOLIs that point back at this CO Opp's OLIs (empty array if not synced yet).
function findExistingSyncedWolis(coOpp){
  const olis = getCoOlis(coOpp.Id);
  if (olis.length === 0) return [];
  const oliIds = new Set(olis.map(o => o.Id));
  const wolis = (ORG().query('WorkOrderLineItem', {}) || []);
  return wolis.filter(w => w.Opportunity_Product__c && oliIds.has(w.Opportunity_Product__c));
}

// For a negative OLI being synced, determine the Status that should be
// applied to the offset WOLI. Mirrors the original WOLI's flipped status
// (Substituted for swaps, Removed for removals) so reporting can group
// by Status to distinguish rejected-entirely vs swapped-for-comparable.
function offsetStatusFor(oli){
  if (oli.Change_Order_Type__c === 'No Change to Price Substitute') return 'Substituted';
  return 'Removed';
}

// Subject for a new WOLI created from a positive OLI.
function deriveSubject(oli){
  if (oli.Name) return oli.Name;
  if (oli.Product2Id) {
    const p = ORG().get('Product2', oli.Product2Id);
    return p?.Name || 'Line Item';
  }
  return 'Line Item';
}

// ───────────────────────────────────────────────────────────────────
// Root component
// ───────────────────────────────────────────────────────────────────

function SyncChangeOrderToWO({ oppId, onClose }){
  useOrg();
  const coOpp = oppId ? ORG().get('Opportunity', oppId) : null;
  const wo    = coOpp && coOpp.Work_Order__c ? ORG().get('WorkOrder', coOpp.Work_Order__c) : null;
  const olis  = coOpp ? getCoOlis(coOpp.Id) : [];

  // Pre-flight resolution — what state are we in?
  let phase;
  if (!coOpp) phase = 'error-no-opp';
  else if (!coOpp.Work_Order__c) phase = 'error-not-co';
  else if (!wo) phase = 'error-wo-missing';
  else if (coOpp.StageName !== 'Closed Won') phase = 'error-not-closed-won';
  else {
    const existing = findExistingSyncedWolis(coOpp);
    if (existing.length > 0) phase = 'already-synced';
    else if (olis.length === 0) phase = 'nothing-to-sync';
    else phase = 'ready';
  }

  const [step, setStep] = useState(phase); // pre-flight | confirm | success | various error states
  const [syncedCount, setSyncedCount] = useState(0);

  // ───────── Sync action ─────────
  function applySync(){
    if (!coOpp || !wo) return;
    const olis = getCoOlis(coOpp.Id);
    let created = 0;
    const now = new Date().toISOString();
    for (const oli of olis) {
      const qty = Number(oli.Quantity) || 0;
      if (qty === 0) continue;
      const isPositive = qty > 0;
      const subject = deriveSubject(oli);
      const status  = isPositive ? 'Added' : offsetStatusFor(oli);
      try {
        ORG().create('WorkOrderLineItem', {
          Subject:               subject,
          WorkOrderId:           wo.Id,
          Product2Id:            oli.Product2Id,
          PricebookEntryId:      oli.PricebookEntryId || null,
          Status:                status,
          Quantity:              qty,                                  // sign preserved
          UnitPrice:             Number(oli.UnitPrice) || 0,
          Description:           oli.Description || null,
          Change_Order_Type__c:  oli.Change_Order_Type__c || null,
          Opportunity_Product__c: oli.Id,
          CreatedDate:           now,
          LastModifiedDate:      now,
        });
        created += 1;
      } catch (err) {
        console.error('[SyncChangeOrderToWO] WOLI create failed for OLI', oli.Id, err);
      }
    }
    setSyncedCount(created);
    setStep('success');
  }

  // ───────── Body branching ─────────
  let body;
  if (step === 'error-no-opp') {
    body = <ErrorScreen title="Opportunity not found" onClose={onClose}>
      The Opportunity record this action was launched from could not be loaded.
    </ErrorScreen>;
  } else if (step === 'error-not-co') {
    body = <ErrorScreen title="Not a Change Order Opportunity" onClose={onClose}>
      This Opportunity is not a Change Order (its <code>Work_Order__c</code> field is empty). The Sync to Work Order action only applies to Change Order Opportunities.
    </ErrorScreen>;
  } else if (step === 'error-wo-missing') {
    body = <ErrorScreen title="Linked Work Order not found" onClose={onClose}>
      This Change Order Opportunity references a Work Order that no longer exists.
    </ErrorScreen>;
  } else if (step === 'error-not-closed-won') {
    body = <ErrorScreen title="Close Won the opportunity first" onClose={onClose}>
      The Change Order Opportunity must be Closed Won before syncing to the Work Order. Stage it as Closed Won — manually, after the customer signs (or after Bob's decides to eat the cost) — and then run Sync to Work Order again.
      <div style={{marginTop:10, fontSize:12, color:MUTED}}>Current stage: <b>{coOpp.StageName || '(blank)'}</b></div>
    </ErrorScreen>;
  } else if (step === 'already-synced') {
    body = <AlreadySyncedScreen coOpp={coOpp} wo={wo} onClose={onClose} />;
  } else if (step === 'nothing-to-sync') {
    body = <ErrorScreen title="Nothing to sync" onClose={onClose}>
      This Change Order Opportunity has no Opportunity Products — there are no line items to sync to the Work Order.
    </ErrorScreen>;
  } else if (step === 'ready') {
    body = <ConfirmScreen coOpp={coOpp} wo={wo} olis={olis}
                           onCancel={onClose}
                           onApply={applySync} />;
  } else if (step === 'success') {
    body = <SuccessScreen coOpp={coOpp} wo={wo} count={syncedCount} onClose={onClose} />;
  }

  return (
    <ModalShell onClose={onClose} title={coOpp ? `Sync to Work Order — ${coOpp.Name}` : 'Sync to Work Order'}>
      {body}
    </ModalShell>
  );
}

// ───────────────────────────────────────────────────────────────────
// Modal frame + step UIs
// ───────────────────────────────────────────────────────────────────

function ModalShell({ title, onClose, children }){
  return (
    <div onClick={onClose}
         style={{position:'fixed', inset:0, background:'rgba(0,0,0,.4)', zIndex:300, display:'flex', alignItems:'center', justifyContent:'center', padding:24}}>
      <div onClick={e => e.stopPropagation()}
           style={{width:'min(640px, 100%)', maxHeight:'90vh', background:'#fff', borderRadius:6, boxShadow:'0 16px 40px rgba(0,0,0,.3)', display:'flex', flexDirection:'column', overflow:'hidden'}}>
        <div style={{padding:'14px 20px', background:'#f7f9fb', borderBottom:'1px solid '+DIVIDER, display:'flex', alignItems:'center'}}>
          <div style={{fontSize:15, fontWeight:600, color:TEXT, flex:1}}>{title}</div>
          <button onClick={onClose} style={{background:'transparent', border:'none', color:MUTED, cursor:'pointer', fontSize:20, lineHeight:1}}>×</button>
        </div>
        <div style={{flex:1, overflowY:'auto'}}>{children}</div>
      </div>
    </div>
  );
}

function Footer({ left, right }){
  return (
    <div style={{padding:'14px 20px', borderTop:'1px solid '+DIVIDER, display:'flex', alignItems:'center', gap:10, background:'#fafaf9'}}>
      <div style={{flex:1}}>{left}</div>
      <div>{right}</div>
    </div>
  );
}

function Btn({ primary, children, onClick, disabled }){
  return (
    <button onClick={onClick} disabled={disabled}
            style={{padding:'8px 18px', fontSize:13, fontWeight:600,
                    border: primary ? 'none' : '1px solid '+LINK,
                    background: disabled ? '#c8c6c6' : (primary ? LINK : '#fff'),
                    color: primary ? '#fff' : LINK,
                    borderRadius:4, cursor: disabled ? 'default' : 'pointer',
                    fontFamily:'inherit'}}>
      {children}
    </button>
  );
}

function ErrorScreen({ title, children, onClose }){
  return (
    <Fragment>
      <div style={{padding:'30px 24px', textAlign:'center'}}>
        <div style={{fontSize:36, color:'#c23934', marginBottom:14}}>!</div>
        <div style={{fontSize:15, fontWeight:600, color:TEXT, marginBottom:10}}>{title}</div>
        <div style={{fontSize:13, color:MUTED, lineHeight:1.5}}>{children}</div>
      </div>
      <Footer right={<Btn primary onClick={onClose}>Done</Btn>}/>
    </Fragment>
  );
}

function AlreadySyncedScreen({ coOpp, wo, onClose }){
  function goToWO(){
    navigate('#/o/WorkOrder/'+wo.Id);
    onClose();
  }
  return (
    <Fragment>
      <div style={{padding:'30px 24px', textAlign:'center'}}>
        <div style={{fontSize:36, color:'#806000', marginBottom:14}}>✓</div>
        <div style={{fontSize:15, fontWeight:600, color:TEXT, marginBottom:10}}>Already synced</div>
        <div style={{fontSize:13, color:MUTED, lineHeight:1.5}}>
          This Change Order Opportunity has already been synced to Work Order <b>{wo.WorkOrderNumber || wo.Id.slice(-8)}</b>. Re-running the sync would create duplicate line items, so it's blocked.
        </div>
      </div>
      <Footer
        left={<Btn onClick={onClose}>Close</Btn>}
        right={<Btn primary onClick={goToWO}>Go to Work Order</Btn>}/>
    </Fragment>
  );
}

function ConfirmScreen({ coOpp, wo, olis, onCancel, onApply }){
  // Tabulate what's going to happen.
  const positives = olis.filter(o => Number(o.Quantity) > 0);
  const negatives = olis.filter(o => Number(o.Quantity) < 0);

  return (
    <Fragment>
      <div style={{padding:'24px'}}>
        <div style={{fontSize:14, fontWeight:600, color:TEXT, marginBottom:6}}>Ready to sync</div>
        <div style={{padding:'10px 12px', background:'#f7f9fb', borderRadius:4, fontSize:12, color:MUTED, marginBottom:14}}>
          Target Work Order: <b style={{color:TEXT}}>{wo.WorkOrderNumber || wo.Id.slice(-8)}</b>{wo.Subject?` — ${wo.Subject}`:''}
        </div>
        <div style={{fontSize:13, color:TEXT, marginBottom:10}}>
          About to create <b>{olis.length}</b> line item{olis.length===1?'':'s'} on the Work Order:
        </div>
        {positives.length > 0 && (
          <div style={{marginBottom:10}}>
            <div style={{fontSize:11, fontWeight:700, color:MUTED, letterSpacing:'.5px', marginBottom:6}}>NEW LINES (Status: Added)</div>
            <ul style={{margin:0, paddingLeft:18, fontSize:12, color:TEXT}}>
              {positives.map(o => {
                const p = o.Product2Id ? ORG().get('Product2', o.Product2Id) : null;
                return <li key={o.Id} style={{marginBottom:3}}>{p?.Name || o.Name} · Qty +{o.Quantity} · ${o.UnitPrice}</li>;
              })}
            </ul>
          </div>
        )}
        {negatives.length > 0 && (
          <div style={{marginBottom:10}}>
            <div style={{fontSize:11, fontWeight:700, color:MUTED, letterSpacing:'.5px', marginBottom:6}}>OFFSET LINES (Status: mirrors original — Substituted or Removed)</div>
            <ul style={{margin:0, paddingLeft:18, fontSize:12, color:TEXT}}>
              {negatives.map(o => {
                const p = o.Product2Id ? ORG().get('Product2', o.Product2Id) : null;
                const offset = offsetStatusFor(o);
                return <li key={o.Id} style={{marginBottom:3}}>{p?.Name || o.Name} · Qty {o.Quantity} · Status: {offset}</li>;
              })}
            </ul>
          </div>
        )}
        <div style={{marginTop:14, fontSize:12, color:MUTED, lineHeight:1.5}}>
          The original Work Order line items that were flagged Removed or Substituted at Change Order submission time remain on the Work Order with their existing (positive) Quantity. The new offset lines balance the math.
        </div>
      </div>
      <Footer
        left={<Btn onClick={onCancel}>Cancel</Btn>}
        right={<Btn primary onClick={onApply}>Sync</Btn>}/>
    </Fragment>
  );
}

function SuccessScreen({ coOpp, wo, count, onClose }){
  function goToWO(){
    navigate('#/o/WorkOrder/'+wo.Id);
    onClose();
  }
  return (
    <Fragment>
      <div style={{padding:'30px 24px', textAlign:'center'}}>
        <div style={{fontSize:46, color:SUCCESS, marginBottom:14}}>✓</div>
        <div style={{fontSize:15, fontWeight:600, color:TEXT, marginBottom:10}}>Sync complete</div>
        <div style={{fontSize:13, color:MUTED, lineHeight:1.5}}>
          Created <b>{count}</b> work order line item{count===1?'':'s'} on Work Order <b>{wo.WorkOrderNumber || wo.Id.slice(-8)}</b>. The Work Order is now up to date with the Change Order's deltas.
        </div>
      </div>
      <Footer
        left={<Btn onClick={onClose}>Close</Btn>}
        right={<Btn primary onClick={goToWO}>View Work Order</Btn>}/>
    </Fragment>
  );
}

registerComponent('SyncChangeOrderToWO', SyncChangeOrderToWO);

})();
