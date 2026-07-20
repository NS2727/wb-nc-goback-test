/**
 * New Permit flow — launched from a WorkOrder (replaces the generic
 * "New Permit" quick action on the Permits related list).
 *
 * Same field set as the quick action, but pre-fills everything derivable
 * from the Work Order context so the user rarely has to type:
 *   - Work Order, Account, Jurisdiction, Owner  ← from the WO
 *   - Permit Fee, Wait Time (Days)              ← from the linked Jurisdiction
 *   - Permit Type → Mechanical (NC HVAC default)
 *   - Status → Applied, Applied Date → today
 * Everything stays editable before save. Account/Jurisdiction prefill also
 * lets the Permit_Account_Default / Permit_StampWaitTime automations behave.
 *
 * Props: { workOrderId, onClose, onCreated(permitId) }
 */
function NewPermitFromWO({ workOrderId, onClose, onCreated }) {
  useOrg();
  const wo = ORG().get('WorkOrder', workOrderId);
  if (!wo) {
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Work Order not found</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body">Could not load work order {workOrderId}.</div>
        </div>
      </div>
    );
  }

  const acc  = wo.AccountId ? ORG().get('Account', wo.AccountId) : null;
  // Jurisdiction: prefer the WO's own, else fall back to the associated Account's
  // Jurisdiction (Matt 2026-06-22 — retail WOs often don't carry it directly).
  const jurisId = wo.Jurisdiction__c || (acc && acc.Jurisdiction__c) || null;
  const juris = jurisId ? ORG().get('Jurisdiction__c', jurisId) : null;
  const owner = wo.OwnerId ? ORG().get('User', wo.OwnerId) : null;
  const today = new Date().toISOString().slice(0, 10);

  const [draft, setDraft] = React.useState({
    Work_Order__c:   wo.Id,
    Account__c:      wo.AccountId || null,
    Jurisdiction__c: jurisId,
    OwnerId:         wo.OwnerId || null,
    Permit_Type__c:  'Mechanical',
    Status__c:       '',   // default None — rep sets the status (Matt 2026-06-23 / Loom 11:56)
    Permit_Number__c: '',
    Applied_Date__c: '',
    Date_Scheduled__c: '',
    Issued_Date__c:  '',
    Permit_Fee__c:   (juris && juris.Permit_Fee__c != null) ? juris.Permit_Fee__c : '',
    Wait_Time_Days__c: (juris && juris.Permit_Lead_Time_Days__c != null) ? juris.Permit_Lead_Time_Days__c : '',
    Comments__c:     '',
  });
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }));

  const submit = () => {
    const permit = org.create('Permit__c', {
      Work_Order__c:   wo.Id,
      Account__c:      draft.Account__c || wo.AccountId || null,
      Jurisdiction__c: draft.Jurisdiction__c || null,
      OwnerId:         draft.OwnerId || wo.OwnerId || null,
      Permit_Type__c:  draft.Permit_Type__c || null,
      Status__c:       draft.Status__c || null,
      Permit_Number__c: draft.Permit_Number__c || null,
      Applied_Date__c: draft.Applied_Date__c || null,
      Date_Scheduled__c: draft.Date_Scheduled__c || null,
      Issued_Date__c:  draft.Issued_Date__c || null,
      Permit_Fee__c:   (draft.Permit_Fee__c !== '' && draft.Permit_Fee__c != null) ? Number(draft.Permit_Fee__c) : null,
      Wait_Time_Days__c: (draft.Wait_Time_Days__c !== '' && draft.Wait_Time_Days__c != null) ? Number(draft.Wait_Time_Days__c) : null,
      Comments__c:     draft.Comments__c || null,
    });
    pushToast({ msg: 'Permit created' + (draft.Permit_Type__c ? ' (' + draft.Permit_Type__c + ')' : ''), kind: 'success' });
    if (onCreated) onCreated(permit.Id);
    onClose();
  };

  const F = (apiName, label, span) => (
    <div className="dg-field" style={span ? { gridColumn: 'span 2' } : undefined}>
      <div className="label">{label}</div>
      <FieldInput sobj="Permit__c" apiName={apiName} value={draft[apiName]}
                  contextRecord={draft} onChange={v => set(apiName, v)} />
    </div>
  );

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ minWidth: 600, maxWidth: 780 }}>
        <div className="modal-head">
          <Icon sobj="Permit__c" size={22} />
          <span className="title">New Permit</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {/* Context copied from the Work Order (pre-filled below, shown here for reference). */}
          <div style={{ padding: '10px 12px', marginBottom: 14, background: '#f3f3f3', border: '1px solid #dddbda', borderRadius: 4, fontSize: 13, color: '#3e3e3c' }}>
            <div><strong>Work Order:</strong> {wo.WorkOrderNumber || wo.Id} — {wo.Subject || ''}</div>
            <div style={{ marginTop: 4 }}>
              <strong>Account:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
              <strong>Jurisdiction:</strong> {juris ? juris.Name : '—'} &nbsp;·&nbsp;
              <strong>Owner:</strong> {owner ? owner.Name : '—'}
            </div>
          </div>

          <div className="dg" style={{ gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {F('Permit_Type__c', 'Permit Type')}
            {F('Status__c', 'Status')}
            {F('Jurisdiction__c', 'Jurisdiction')}
            {F('OwnerId', 'Owner')}
            {F('Account__c', 'Account')}
            {F('Permit_Number__c', 'Permit Number')}
            {F('Permit_Fee__c', 'Permit Fee')}
            {F('Wait_Time_Days__c', 'Wait Time (Days)')}
            {F('Applied_Date__c', 'Applied Date')}
            {F('Date_Scheduled__c', 'Date Scheduled')}
            {F('Issued_Date__c', 'Issued Date')}
            {F('Comments__c', 'Comments', true)}
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit}>Create Permit</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewPermitFromWO', NewPermitFromWO);
