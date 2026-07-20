// @salesforce-equivalent: Flow (FieldServiceMobile) — wesbobs simplification of Change_Order_THR_SFS_Flow
// @consumes: WorkOrder, User, Profile
// @writes:   WorkOrder.Change_Order_Needed__c = true
//            WorkOrder.Change_Order_Info__c   = <text>
//            Notification__c (via notify() helper) addressed to the
//            configured CSR recipient (manifest.notificationDefaults.
//            changeOrderRecipientId — defaults to Ken Bell for round 7).
// @invoked-from: components/FieldServiceMobileApp.jsx — Actions drawer
//                ("Change Order").
//
// T8.L Item F — Mobile Change Order Request. Single-screen text-entry
// flow that mirrors the request-side of the wesbobs Change Order
// diagram (subsume/change-order-build-details/change-order-wesbobs-flow.png).
//
// Per Matt round-7 review: send a Notification__c to the CSR (Item A's
// dropdown bell), not a Task. The CSR completes the actual change on
// desktop via the ChangeOrderDesktopFlow (Item G).

(function () {

const SFS_ORANGE  = '#c46f0a';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_DIVIDER = '#ecebea';

// Reuse the frame primitives published by MobileUpdateWoliFlow if loaded,
// otherwise fall back to inline definitions (so this component is
// resilient to load order).
function resolveFrame(){
  if(typeof window !== 'undefined' && window.MobileFlowFrame) return window.MobileFlowFrame;
  // Inline fallback — identical to the one in MobileUpdateWoliFlow
  return function FlowFrame({ title, children, onClose }){
    return (
      <div style={{position:'absolute', inset:0, background:'#fff', display:'flex', flexDirection:'column', zIndex:40}}>
        <div style={{background:SFS_ORANGE, color:'#fff', padding:'14px 16px', display:'flex', alignItems:'center', gap:8}}>
          <button onClick={onClose} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', padding:0, fontSize:18, lineHeight:1}}>×</button>
          <div style={{flex:1, fontSize:14, fontWeight:500, textAlign:'center', marginRight:24}}>{title}</div>
        </div>
        <div style={{flex:1, overflowY:'auto'}}>{children}</div>
      </div>
    );
  };
}
function resolveFooter(){
  if(typeof window !== 'undefined' && window.MobileFlowFooter) return window.MobileFlowFooter;
  return function FlowFooter({ left, right }){
    return (
      <div style={{display:'flex', gap:10, padding:'12px 16px 18px', borderTop:'1px solid '+SFS_DIVIDER, background:'#fff'}}>
        <div style={{flex:1}}>{left}</div><div>{right}</div>
      </div>
    );
  };
}
function resolveButton(){
  if(typeof window !== 'undefined' && window.MobileFlowButton) return window.MobileFlowButton;
  return function FlowButton({ primary, onClick, children, disabled }){
    return (
      <button onClick={onClick} disabled={disabled}
              style={{padding:'12px 22px', fontSize:14, fontWeight:600,
                      border: primary ? 'none' : '1px solid '+SFS_LINK,
                      background: disabled ? '#c8c6c6' : (primary ? SFS_LINK : '#fff'),
                      color: primary ? '#fff' : SFS_LINK,
                      borderRadius:4, cursor: disabled ? 'default' : 'pointer',
                      minWidth: 90, fontFamily:'inherit'}}>{children}</button>
    );
  };
}

function resolveCsrRecipient(){
  // Read the manifest-configured default first.
  const m = window.__POC__?.manifest;
  const configured = m && m.notificationDefaults && m.notificationDefaults.changeOrderRecipientId;
  if (configured) return configured;
  // Fallback — first User with Profile.Name === 'CSR'
  const users = (ORG().query('User', {}) || []);
  for (const u of users){
    const p = u.ProfileId ? ORG().get('Profile', u.ProfileId) : null;
    if (p && (p.Name === 'CSR' || p.Label === 'CSR')) return u.Id;
  }
  return null;
}

function MobileChangeOrderRequest({ woId, onClose }){
  useOrg();
  const wo = woId ? ORG().get('WorkOrder', woId) : null;

  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState(null);

  const FlowFrame  = resolveFrame();
  const FlowFooter = resolveFooter();
  const FlowButton = resolveButton();

  function submit(){
    if(!wo){ setError('No Work Order in scope.'); return; }
    if(!text.trim()){ setError('Please describe what needs to change.'); return; }
    const recipientId = resolveCsrRecipient();
    if(!recipientId){
      // Don't block — proceed without a notification but warn.
      console.warn('[MobileChangeOrderRequest] no CSR recipient resolved; skipping Notification__c.');
    }
    // 1. Flip WO fields
    try {
      ORG().update('WorkOrder', wo.Id, {
        Change_Order_Needed__c: true,
        Change_Order_Info__c:   text,
        LastModifiedDate:       new Date().toISOString(),
      });
    } catch (err) {
      console.error('[MobileChangeOrderRequest] WO update failed', err);
      setError('Could not update the Work Order. Please try again.');
      return;
    }
    // 2. Emit notification (uses notify() helper from app.jsx; honors the
    //    demo-menu visibility flag's self-suppression).
    if (recipientId && typeof window.notify === 'function'){
      try {
        window.notify({
          Recipient__c:         recipientId,
          Title__c:             `Change Order Requested — WO ${wo.WorkOrderNumber || wo.Id.slice(-8)}`,
          Body__c:              (text || '').slice(0, 200),
          Notification_Type__c: 'Change Order Requested',
          Target_Object__c:     'WorkOrder',
          Target_Record_Id__c:  wo.Id,
        });
      } catch (err) {
        console.error('[MobileChangeOrderRequest] notify() failed', err);
        // Continue — the WO flip is the source of truth, the notif is the
        // discovery channel.
      }
    }
    // FSL flows close on Submit — no confirmation screen [Matt 2026-06-15].
    // (the `submitted` screen below is retained for easy reactivation).
    pushToast({ msg: 'Change Order request sent.', kind: 'success' });
    onClose();
  }

  if(submitted){
    return (
      <FlowFrame title="Request Sent" onClose={onClose}>
        <div style={{padding:'40px 24px', textAlign:'center'}}>
          <div style={{fontSize:46, color:'#3ba755', marginBottom:14}}>✓</div>
          <div style={{fontSize:16, color:SFS_TEXT, fontWeight:600, marginBottom:8}}>Request sent</div>
          <div style={{fontSize:13, color:SFS_MUTED, lineHeight:1.5}}>
            A Change Order request has been logged on this Work Order. The CSR team has been notified and will follow up with the change in Salesforce.
          </div>
        </div>
        <FlowFooter right={<FlowButton primary onClick={onClose}>Done</FlowButton>}/>
      </FlowFrame>
    );
  }

  return (
    <FlowFrame title={`Change Order — WO ${wo ? (wo.WorkOrderNumber || wo.Id.slice(-8)) : ''}`} onClose={onClose}>
      <div style={{padding:'24px 24px 14px'}}>
        <div style={{fontSize:13, color:SFS_TEXT, lineHeight:1.5, marginBottom:18}}>
          Describe what needs to change on this Work Order — what product needs to be added or removed, and a brief description of why. A CSR will follow up and make the change in Salesforce.
        </div>
        <textarea
          value={text}
          onChange={e => { setText(e.target.value); if(error) setError(null); }}
          placeholder="What needs to change?"
          rows={8}
          style={{width:'100%', padding:'10px 12px', fontSize:14, color:SFS_TEXT, border:'1px solid #c8c6c6', borderRadius:4, fontFamily:'inherit', resize:'vertical', lineHeight:1.4}}
        />
        {error && <div style={{marginTop:8, fontSize:12, color:'#c23934'}}>{error}</div>}
      </div>
      <FlowFooter
        left={<FlowButton onClick={onClose}>Cancel</FlowButton>}
        right={<FlowButton primary disabled={!text.trim()} onClick={submit}>Submit</FlowButton>}/>
    </FlowFrame>
  );
}

registerComponent('MobileChangeOrderRequest', MobileChangeOrderRequest);

})();
