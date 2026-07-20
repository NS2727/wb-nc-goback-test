/**
 * Case → Work Order screen flow (T1.8, revised T8.D per Bobby).
 *
 * User-launched (not record-triggered) flow that creates a Work Order from
 * a Case. Header action "Create Work Order" on the Case layout opens this
 * modal.
 *
 * T8.D revisions (Bobby round-2):
 *   - Removed "Work Order Type" dropdown — Case-spawned WOs are always
 *     RecordType "Service" (the catalog of WO RTs is now driven off
 *     Opp.Type for sale-spawned WOs; service tickets aren't sales).
 *   - Renamed "First Service Appointment WorkType" → "Appointment Work
 *     Type" (terser, matches the new WO modal phrasing).
 *   - Added "Service Territory" dropdown — required, pre-selected from
 *     the parent Account's existing WO if one exists, else first active
 *     territory.
 *   - Address pre-fill switched from Billing → Shipping (the address
 *     where the work happens, not where the bill is mailed).
 *   - WorkOrder gets RecordTypeId (Service) + ServiceTerritoryId stamped.
 *   - Service Appointment inherits ServiceTerritoryId from the WO.
 */

// Service WO RecordType — Case-spawned WOs are always "Service".
const SERVICE_RT_ID = '012000000000010';

function CaseToWorkOrderFlow({caseId, onClose, onCreated}){
  useOrg();
  const c = ORG().get('Case', caseId);
  if(!c){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Case not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load case {caseId}.</div>
        </div>
      </div>
    );
  }

  // Default WorkType derivation from Case.Reason (T8.I.E — picklist remap).
  // Reason values are now: Warranty / Repair / Replacement / Other.
  const inferWorkType = (reason) => {
    if(!reason) return 'Service';
    const map = {
      'Warranty':    'Warranty Service',
      'Repair':      'Service',
      'Replacement': 'Service',  // replacements still spawn a Service-type WO
      'Other':       'Service',
    };
    return map[reason] || 'Service';
  };

  const workTypes = ORG().query('WorkType', {});
  const acc = c.AccountId ? ORG().get('Account', c.AccountId) : null;

  // Active service territories — sorted by Name. If we can find an
  // existing WO under this Account, use its territory as the default.
  const territories = React.useMemo(() => {
    return (ORG().query('ServiceTerritory', {}) || [])
      .filter(t => t.IsActive !== false)
      .sort((a, b) => (a.Name || '').localeCompare(b.Name || ''));
  }, []);

  const defaultTerritoryId = React.useMemo(() => {
    if (!c.AccountId) return territories[0]?.Id || '';
    const prior = (ORG().query('WorkOrder', {where: w => w.AccountId === c.AccountId && !!w.ServiceTerritoryId}) || [])[0];
    return prior?.ServiceTerritoryId || territories[0]?.Id || '';
  }, [c.AccountId, territories]);

  const [draft, setDraft] = React.useState(() => ({
    WorkTypeId: (workTypes.find(w => w.Name === inferWorkType(c.Reason)) || workTypes[0] || {}).Id,
    ServiceTerritoryId: defaultTerritoryId,
    Subject: c.Subject || '',
    Description: c.Description || '',
    Priority: c.Priority || 'Medium',
    Brand__c: c.Brand__c || 'WES',
  }));

  const onChange = (k, v) => setDraft(d => ({...d, [k]: v}));

  const submit = () => {
    if(!draft.Subject?.trim()){
      pushToast({msg: 'Subject is required', kind: 'warn'});
      return;
    }
    if(!draft.ServiceTerritoryId){
      pushToast({msg: 'Service Territory is required', kind: 'warn'});
      return;
    }
    const wt = draft.WorkTypeId ? ORG().get('WorkType', draft.WorkTypeId) : null;

    const wo = org.create('WorkOrder', {
      Subject: draft.Subject,
      Description: draft.Description,
      AccountId: c.AccountId,
      ContactId: c.ContactId,
      AssetId: c.AssetId || null,
      Brand__c: draft.Brand__c,
      Status: 'New',
      Priority: draft.Priority,
      WorkTypeId: draft.WorkTypeId || null,
      OwnerId: c.OwnerId,
      CaseId: c.Id,
      RecordTypeId: SERVICE_RT_ID,
      ServiceTerritoryId: draft.ServiceTerritoryId,
      Street:     acc?.ShippingStreet || acc?.BillingStreet || '',
      City:       acc?.ShippingCity || acc?.BillingCity || '',
      State:      acc?.ShippingState || acc?.BillingState || '',
      PostalCode: acc?.ShippingPostalCode || acc?.BillingPostalCode || '',
    });

    // Auto-spawn the primary ServiceAppointment from the chosen WorkType.
    // Normalize WorkType.EstimatedDuration (Minutes per seed) to hours
    // so SA.Duration (labeled "Duration (Hours)") is consistent.
    if(wt){
      const rawDur = Number(wt.EstimatedDuration);
      const isMinutes = String(wt.DurationType || 'Minutes').toLowerCase() === 'minutes';
      const hours = !rawDur ? 1.5 : (isMinutes ? rawDur / 60 : rawDur);
      org.create('ServiceAppointment', {
        Subject: `${wt.Name} — ${acc ? acc.Name : c.Subject}`,
        WorkOrderId: wo.Id,
        AccountId:   c.AccountId,
        ContactId:   c.ContactId,
        OwnerId:     c.OwnerId,
        Brand__c:    draft.Brand__c,
        Status:      'None',
        WorkTypeId:  wt.Id,
        Duration:    Math.round(hours * 100) / 100,
        DurationType: 'Hours',
        ServiceTerritoryId: draft.ServiceTerritoryId,
      });
    }

    // Flip Case Status to Working if it was New
    if(c.Status === 'New'){
      org.update('Case', c.Id, { Status: 'Working' });
    }

    pushToast({
      msg: `Work Order created${wt ? ` (WorkType: ${wt.Name})` : ''}`,
      kind: 'success',
    });
    if(onCreated) onCreated(wo.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 560, maxWidth: 720}}>
        <div className="modal-head">
          <span className="title">Create Work Order from Case</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding: '0 0 12px 0', color: '#706e6b', fontSize: 13}}>
            <strong>Case:</strong> {c.Name} — {c.Subject || '(no subject)'}<br/>
            <strong>Account:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
            <strong>Brand:</strong> {c.Brand__c || '—'} &nbsp;·&nbsp;
            <strong>Asset:</strong> {c.AssetId ? (ORG().get('Asset', c.AssetId)?.Name || c.AssetId) : '—'}
          </div>

          <div className="dg" style={{gridTemplateColumns: '1fr 1fr', gap: 12}}>
            <div className="dg-field">
              <div className="label">Appointment Work Type</div>
              <select className="ap-input" value={draft.WorkTypeId || ''}
                      onChange={e => onChange('WorkTypeId', e.target.value)}>
                <option value="">— None —</option>
                {workTypes.map(w => (
                  <option key={w.Id} value={w.Id}>{w.Name}</option>
                ))}
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Service Territory</div>
              <select className="ap-input" value={draft.ServiceTerritoryId || ''}
                      onChange={e => onChange('ServiceTerritoryId', e.target.value)}>
                <option value="">— Select a territory —</option>
                {territories.map(t => (
                  <option key={t.Id} value={t.Id}>{t.Name}</option>
                ))}
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Priority</div>
              <select className="ap-input" value={draft.Priority || 'Medium'}
                      onChange={e => onChange('Priority', e.target.value)}>
                <option>Low</option>
                <option>Medium</option>
                <option>High</option>
                <option>Critical</option>
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Brand</div>
              <select className="ap-input" value={draft.Brand__c}
                      onChange={e => onChange('Brand__c', e.target.value)}>
                <option value="WES">WES</option>
                <option value="Bobs">Bobs</option>
              </select>
            </div>
          </div>

          {/* Subject */}
          <div className="dg-field" style={{marginTop: 12}}>
            <div className="label">Subject</div>
            <input className="ap-input" type="text" value={draft.Subject}
                   onChange={e => onChange('Subject', e.target.value)}/>
          </div>

          {/* Description */}
          <div className="dg-field" style={{marginTop: 12}}>
            <div className="label">Description (pre-filled from Case)</div>
            <textarea className="ap-input" rows={5} value={draft.Description}
                      onChange={e => onChange('Description', e.target.value)}/>
          </div>

          {/* T8.H — Surface the pre-filled service address visually so the
              CSR can confirm before submitting. Read-only at this step;
              it pulls from Account.Shipping (falling back to Billing).
              The user can edit it after creation on the WO record page. */}
          {(() => {
            const sStreet = acc?.ShippingStreet || acc?.BillingStreet || '';
            const sCity   = acc?.ShippingCity   || acc?.BillingCity   || '';
            const sState  = acc?.ShippingState  || acc?.BillingState  || '';
            const sZip    = acc?.ShippingPostalCode || acc?.BillingPostalCode || '';
            const cityLine = [sCity, sState, sZip].filter(Boolean).join(', ').replace(', ,', ',');
            const haveAny = sStreet || cityLine;
            return (
              <div style={{
                marginTop: 14,
                padding: '10px 12px',
                background: '#f3f3f3',
                border: '1px solid #dddbda',
                borderRadius: 4,
                fontSize: 13,
              }}>
                <div style={{fontWeight: 600, color: '#16325c', marginBottom: 4, fontSize: 12}}>
                  Service Address (from {acc ? `${acc.Name}` : 'Account'} Shipping)
                </div>
                {haveAny ? (
                  <div style={{color: '#080707', lineHeight: 1.45}}>
                    {sStreet && <div>{sStreet}</div>}
                    {cityLine && <div>{cityLine}</div>}
                  </div>
                ) : (
                  <div style={{color: '#ba0517', fontSize: 12}}>
                    No address on Account. Add a Shipping address to {acc ? acc.Name : 'this Account'} before creating the Work Order.
                  </div>
                )}
              </div>
            );
          })()}

          <div style={{padding: '12px 0 0 0', fontSize: 12, color: '#706e6b'}}>
            On submit, a Work Order will be created (Record Type: <em>Service</em>) and a primary Service Appointment
            will be auto-spawned with the chosen Work Type. The Case will be linked
            to the new Work Order and its Status flipped to <em>Working</em>.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}>Create Work Order</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('CaseToWorkOrderFlow', CaseToWorkOrderFlow);
