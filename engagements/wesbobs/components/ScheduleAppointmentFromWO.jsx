/**
 * Schedule Appointment quick-action launched from a WorkOrder (T2.9).
 *
 * Per the Field Service accelerator: this IS the spot where a Work Type
 * is picked (unlike the Work Order itself, which doesn't carry one).
 *
 * Pre-fills:
 *   - WorkOrderId, AccountId, ContactId, Brand__c from the parent WO
 *   - Service Address copied from WO
 *   - Duration defaulted from the chosen WorkType.EstimatedDuration
 */

function ScheduleAppointmentFromWO({workOrderId, onClose, onCreated}){
  useOrg();
  const wo = ORG().get('WorkOrder', workOrderId);
  if(!wo){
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
  const workTypes = ORG().query('WorkType', {});

  // T8.I.M — Service Territory is read-only at this step (copied from
  // the parent WO). Status is fixed to 'None' (no longer editable in
  // the modal). Scheduled Start/End are replaced by Earliest Start /
  // Due Date — the dispatcher slots the actual schedule from the
  // dispatch console after creation.
  const territoryName = wo.ServiceTerritoryId
    ? (ORG().get('ServiceTerritory', wo.ServiceTerritoryId)?.Name || wo.ServiceTerritoryId)
    : '—';

  const [draft, setDraft] = React.useState({
    Subject: wo.Subject || '',
    WorkTypeId: '',
    // Brand inherited from the WO (read-only) — drives the dependent picklists.
    // Department inherited too; Job Type/Subtype start blank (--None--) so the
    // user picks the phase explicitly (we're creating, not assuming Rough In).
    Brand__c: wo.Brand__c || '',
    Department__c: wo.Department__c || '',
    Job_Type__c: '',
    Job_Subtype__c: '',
    EarliestStartTime: '',
    DueDate: '',
    Duration: 90,
    DurationType: 'Minutes',
    Description: wo.Description || '',
  });

  const [err, setErr] = React.useState('');   // PC-6/FIX-6: required-field validation

  const onChange = (k, v) => setDraft(d => ({...d, [k]: v}));

  // When WorkType changes, default duration from its EstimatedDuration.
  // We normalize to hours regardless of the WorkType's DurationType so
  // SA.Duration (labeled "Duration (Hours)") doesn't end up holding a
  // minutes value.
  const onWorkTypeChange = (id) => {
    const wt = id ? ORG().get('WorkType', id) : null;
    let nextDuration = d => d.Duration;
    let nextDurationType = d => d.DurationType;
    if (wt && wt.EstimatedDuration) {
      const isMinutes = String(wt.DurationType || 'Minutes').toLowerCase() === 'minutes';
      const hours = isMinutes ? Number(wt.EstimatedDuration) / 60 : Number(wt.EstimatedDuration);
      nextDuration = () => Math.round(hours * 100) / 100;
      nextDurationType = () => 'Hours';
    }
    setDraft(d => ({
      ...d,
      WorkTypeId: id,
      Duration: nextDuration(d),
      DurationType: nextDurationType(d),
      Subject: wt && !d.Subject?.trim()
        ? `${wt.Name}${acc ? ' — ' + acc.Name : ''}`
        : d.Subject,
    }));
  };

  const submit = () => {
    // PC-6/FIX-6: Earliest Start + Due Date are required before an appointment is created.
    const missing = [];
    if(!draft.EarliestStartTime) missing.push('Earliest Start');
    if(!draft.DueDate)           missing.push('Due Date');
    if(missing.length){ setErr(missing.join(' and ') + (missing.length > 1 ? ' are' : ' is') + ' required.'); return; }
    setErr('');
    const sa = org.create('ServiceAppointment', {
      Subject: draft.Subject || `Service Appointment — ${wo.Subject || acc?.Name || ''}`,
      WorkOrderId: wo.Id,
      AccountId:   wo.AccountId,
      ContactId:   wo.ContactId,
      OwnerId:     wo.OwnerId,
      Project__c:  wo.Project__c || null,         // [Jun-29] inherit the PMT Project from the WO (was missing → SA had no Project)
      Brand__c:    wo.Brand__c,
      Status:      'None',                        // T8.I.M — always created in 'None' status
      WorkTypeId:  draft.WorkTypeId || null,
      Department__c:  draft.Department__c || null,
      Job_Type__c:    draft.Job_Type__c || null,
      Job_Subtype__c: draft.Job_Subtype__c || null,
      ServiceTerritoryId: wo.ServiceTerritoryId || null,  // T8.I.M — copied from WO, not editable
      EarliestStartTime: draft.EarliestStartTime || null,
      DueDate:           draft.DueDate || null,
      Duration:    draft.Duration ? Number(draft.Duration) : null,
      DurationType: draft.DurationType,
      Description: draft.Description,
      Job_Notes__c: draft.Description || null,    // [Jun-29] "Description / Notes for tech" → SA Job Notes (rolls up to the WO cover-sheet Crew Notes)
      Address:     [wo.Street, wo.City, wo.State, wo.PostalCode].filter(Boolean).join(', '),
    });

    pushToast({msg: 'Service Appointment created (Status: None) — schedule from the dispatch console', kind: 'success'});
    if(onCreated) onCreated(sa.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 580, maxWidth: 760}}>
        <div className="modal-head">
          <span className="title">Create Appointment</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {err && (
            <div role="alert" style={{marginBottom:12, padding:'10px 14px', background:'#fef1ee', border:'1px solid #c23934', borderRadius:6, display:'flex', gap:8, alignItems:'center', fontSize:12.5, color:'#3e3e3c'}}>
              <span style={{color:'#c23934', fontWeight:800}}>⚠</span>
              <span><strong style={{color:'#c23934'}}>Required:</strong> {err}</span>
            </div>
          )}
          {/* T8.I.M — fixed-info header zone. Account / Brand / Service
              Territory all copied from the parent WO and read-only here. */}
          <div style={{padding:'10px 12px', marginBottom:14, background:'#f3f3f3', border:'1px solid #dddbda', borderRadius:4, fontSize:13, color:'#3e3e3c'}}>
            <div><strong>Work Order:</strong> {wo.WorkOrderNumber || wo.Id} — {wo.Subject || ''}</div>
            <div style={{marginTop:4}}>
              <strong>Account:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
              <strong>Brand:</strong> {wo.Brand__c || '—'} &nbsp;·&nbsp;
              <strong>Service Territory:</strong> {territoryName}
            </div>
          </div>

          <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:12}}>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Subject</div>
              <input className="ap-input" type="text" value={draft.Subject}
                     onChange={e => onChange('Subject', e.target.value)}
                     placeholder="(blank → auto-named from Work Type + Account)"/>
            </div>
            {/* T2-6: two vertical clusters so dependent picklists read top-down.
                LEFT = Work Type → Department → Job Type → Job Subtype (Dept→Type→Subtype
                are composite-dependent: Brand+Department → Job Type, +Job Type → Subtype;
                Brand inherited from the WO; changing a parent clears its dependents). */}
            <div className="dg-field" style={{display:'flex', flexDirection:'column', gap:10}}>
              <div>
                <div className="label">Work Type</div>
                <select className="ap-input" value={draft.WorkTypeId}
                        onChange={e => onWorkTypeChange(e.target.value)}>
                  <option value="">— None —</option>
                  {workTypes.map(wt => (
                    <option key={wt.Id} value={wt.Id}>{wt.Name}</option>
                  ))}
                </select>
              </div>
              <div>
                <div className="label">Department</div>
                <FieldInput sobj="ServiceAppointment" apiName="Department__c" value={draft.Department__c}
                            contextRecord={draft}
                            onChange={v => setDraft(d => ({...d, Department__c: v, Job_Type__c: '', Job_Subtype__c: ''}))}/>
              </div>
              <div>
                <div className="label">Job Type</div>
                <FieldInput sobj="ServiceAppointment" apiName="Job_Type__c" value={draft.Job_Type__c}
                            contextRecord={draft}
                            onChange={v => setDraft(d => ({...d, Job_Type__c: v, Job_Subtype__c: ''}))}/>
              </div>
              <div>
                <div className="label">Job Subtype</div>
                <FieldInput sobj="ServiceAppointment" apiName="Job_Subtype__c" value={draft.Job_Subtype__c}
                            contextRecord={draft}
                            onChange={v => setDraft(d => ({...d, Job_Subtype__c: v}))}/>
              </div>
            </div>
            {/* RIGHT = Earliest Start → Due Date → Duration → Duration Type */}
            <div className="dg-field" style={{display:'flex', flexDirection:'column', gap:10}}>
              <div>
                <div className="label">Earliest Start</div>
                <input className="ap-input" type="datetime-local"
                       value={draft.EarliestStartTime}
                       onChange={e => onChange('EarliestStartTime', e.target.value)}/>
              </div>
              <div>
                <div className="label">Due Date</div>
                <input className="ap-input" type="date"
                       value={draft.DueDate}
                       onChange={e => onChange('DueDate', e.target.value)}/>
              </div>
              <div>
                <div className="label">Duration</div>
                <input className="ap-input" type="number" min="0" step="15"
                       value={draft.Duration}
                       onChange={e => onChange('Duration', e.target.value)}/>
              </div>
              <div>
                <div className="label">Duration Type</div>
                <select className="ap-input" value={draft.DurationType}
                        onChange={e => onChange('DurationType', e.target.value)}>
                  <option>Minutes</option><option>Hours</option>
                </select>
              </div>
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Description / Notes for tech</div>
              <textarea className="ap-input" rows={4} value={draft.Description}
                        onChange={e => onChange('Description', e.target.value)}/>
            </div>
          </div>

          <div style={{padding:'12px 0 0 0', fontSize:12, color:'#706e6b'}}>
            Created with Status <em>None</em> — the dispatcher schedules the actual start time from the dispatch console.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}>Create Appointment</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('ScheduleAppointmentFromWO', ScheduleAppointmentFromWO);
