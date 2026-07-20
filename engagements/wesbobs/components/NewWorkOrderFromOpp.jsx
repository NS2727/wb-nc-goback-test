/**
 * New Work Order quick-action launched from an Opportunity (T2.8).
 *
 * Per the Field Service accelerator + Bobby's guidance: all fields are
 * optional except auto-populated context. WorkType deliberately not on
 * the WorkOrder itself (per Bobby — Work Order doesn't carry Work Type;
 * Service Appointments do).
 *
 * As of 2026-05-05, this modal absorbs the inline SA creation that the
 * disabled opp-closed-won-wo automation used to do: a "Create
 * Appointment" checkbox at the bottom of the form expands to an
 * "Appointment Work Type" picker, and on submit we spawn the WO and
 * (if checked) a ServiceAppointment under it stamped with the chosen
 * WorkType.
 *
 * T8.D revisions (Bobby round-2):
 *   - Renamed "Appointment Type" → "Appointment Work Type" to match
 *     SF's WorkType vocabulary and align with the Case→WO flow.
 *   - Added "Service Territory" dropdown — required, defaults to a prior
 *     WO's territory on this Account if one exists, else first active.
 *   - Address pre-fill switched from Billing → Shipping (the address
 *     where the work happens, not where the bill is mailed).
 *   - WorkOrder gets RecordTypeId derived from Opp.Type (matching the WO
 *     RecordType.Name 1:1 — Retail/Commercial/Solar/Solutions/NC variants).
 *   - SA inherits ServiceTerritoryId from the WO.
 *
 * Pre-fills:
 *   - AccountId, ContactId, OwnerId from the parent Opportunity
 *   - Brand__c from the Opportunity
 *   - Opportunity_Id__c -> the source Opp (for WO <-> Opp traceability)
 *   - Service Address from the parent Account's Shipping address
 *   - RecordTypeId resolved from Opp.Type via WorkOrder RecordType.Name
 */

function NewWorkOrderFromOpp({oppId, onClose, onCreated}){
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

  const acc = opp.AccountId ? ORG().get('Account', opp.AccountId) : null;

  // Surface the customer's existing assets so the user can preselect
  // which equipment this WO concerns.
  const assets = opp.AccountId
    ? ORG().query('Asset', {where: a => a.AccountId === opp.AccountId})
    : [];

  // Status picklist values from schema (with sensible default)
  const statusValues = SCHEMA().WorkOrder?.fields?.Status?.picklistValues || [];

  // WorkType catalog for the Appointment Work Type dropdown. Active
  // WorkTypes only — sorted by Name. Drives both SA.WorkTypeId and
  // SA.Duration.
  const workTypes = React.useMemo(() => {
    const all = ORG().query('WorkType', {}) || [];
    return all
      .filter(wt => wt.IsActive !== false)
      .sort((a, b) => (a.Name || '').localeCompare(b.Name || ''));
  }, []);

  // Active service territories — sorted by Name. Default to whichever
  // territory the most recent WO under this Account used; fall back to
  // first active if there are no prior WOs.
  const territories = React.useMemo(() => {
    return (ORG().query('ServiceTerritory', {}) || [])
      .filter(t => t.IsActive !== false)
      .sort((a, b) => (a.Name || '').localeCompare(b.Name || ''));
  }, []);
  const defaultTerritoryId = React.useMemo(() => {
    if (!opp.AccountId) return territories[0]?.Id || '';
    const prior = (ORG().query('WorkOrder', {where: w => w.AccountId === opp.AccountId && !!w.ServiceTerritoryId}) || [])[0];
    return prior?.ServiceTerritoryId || territories[0]?.Id || '';
  }, [opp.AccountId, territories]);

  // Resolve WO RecordTypeId from Opp.Type. WO RT.Name matches Opp.Type
  // 1:1 (Retail / Commercial / Solar / Solutions / New Construction -
  // Production / New Construction - Custom). Service is the catch-all
  // when there's no Opp.Type or no match.
  const woRecordTypeId = React.useMemo(() => {
    const rts = ORG().query('RecordType', {where: r => r.SobjectType === 'WorkOrder' && r.IsActive !== false}) || [];
    const byName = rts.find(r => r.Name === opp.Type);
    return byName?.Id || rts.find(r => r.DeveloperName === 'Service')?.Id || null;
  }, [opp.Type]);
  const woRecordTypeLabel = React.useMemo(() => {
    if (!woRecordTypeId) return null;
    return ORG().get('RecordType', woRecordTypeId)?.Name || null;
  }, [woRecordTypeId]);

  // Source OLIs from the parent Opportunity. Drives the "Copy Products"
  // option — if there are no OLIs, the option is disabled and unchecked.
  // If OLIs exist (typical of a Closed-Won install opp), default to
  // checked so the WOLIs come across automatically.
  const oppLineItems = React.useMemo(() => {
    return ORG().query('OpportunityLineItem', {where: o => o.OpportunityId === opp.Id}) || [];
  }, [opp.Id]);

  const [draft, setDraft] = React.useState({
    // T8.K.K — Status removed from the modal (always "New" / picklist default
    // server-side). Earliest Start + Due Date replace Scheduled Start/End
    // (regression fix per Lola/Bobby). Job Notes added on the appointment
    // section; pushes down to ServiceAppointment.Job_Notes__c at create.
    Subject: opp.Name || '',
    Description: opp.Description || '',
    Priority: 'Medium',
    AssetId: '',
    EarliestStart: '',
    DueDate: '',
    Brand__c: opp.Brand__c || 'WES',
    ServiceTerritoryId: defaultTerritoryId,
    CreateAppointment: false,
    AppointmentTypeId: '',
    JobNotes: '',
    /* T8.I.J — CopyProducts removed; always-on now. */
  });

  const onChange = (k, v) => setDraft(d => ({...d, [k]: v}));

  const submit = () => {
    if (!draft.ServiceTerritoryId) {
      pushToast({msg: 'Service Territory is required', kind: 'warn'});
      return;
    }
    const wo = org.create('WorkOrder', {
      Subject:    draft.Subject || `Work Order — ${opp.Name}`,
      Description: draft.Description,
      // T8.K.K — Status removed from modal; let the WorkOrder default
      // ('New' picklist default) take effect server-side.
      Priority:    draft.Priority,
      AccountId:   opp.AccountId,
      ContactId:   opp.ContactId,
      AssetId:     draft.AssetId || null,
      OwnerId:     opp.OwnerId,
      Brand__c:    draft.Brand__c,
      Pricebook2Id: opp.Pricebook2Id || null,
      Opportunity_Id__c: opp.Id,
      RecordTypeId: woRecordTypeId,
      ServiceTerritoryId: draft.ServiceTerritoryId,
      // T8.K.K — Earliest Start / Due Date drive both the WO time window
      // (StartDate/EndDate on the WO record) and the spawned SA's
      // EarliestStartTime/DueDate. Dispatcher Console refines the actual
      // ScheduledStart/ScheduledEnd at booking time.
      StartDate:   draft.EarliestStart || null,
      EndDate:     draft.DueDate || null,
      Street:      acc?.ShippingStreet || acc?.BillingStreet || '',
      City:        acc?.ShippingCity || acc?.BillingCity || '',
      State:       acc?.ShippingState || acc?.BillingState || '',
      PostalCode:  acc?.ShippingPostalCode || acc?.BillingPostalCode || '',
    });

    // Optional: copy OpportunityLineItems to WorkOrderLineItems. Useful
    // when the WO is the install side of a Closed-Won sale (CSR ticks
    // the box and the BOM rolls forward); skip when the WO is just a
    // container for an Estimate Visit appointment with no products yet.
    let woliCount = 0;
    // T8.I.J — always copy products (per Bobby: this is the field-service
    // accelerator's intended behavior; opt-in checkbox was removed).
    if (oppLineItems.length > 0) {
      for (const oli of oppLineItems) {
        org.create('WorkOrderLineItem', {
          Subject:     oli.Name || '',
          WorkOrderId: wo.Id,
          Product2Id:  oli.Product2Id || null,
          Description: oli.Description || null,
          Status:      'New',
          Quantity:    Number(oli.Quantity) || 1,
          UnitPrice:   Number(oli.UnitPrice) || 0,
          Discount:    Number(oli.Discount) || 0,
          OwnerId:     opp.OwnerId,
          // T2-9: inherit asset-worthiness from the product.
          Is_Asset__c: (() => { try { return oli.Product2Id ? org.get('Product2', oli.Product2Id)?.Is_Asset__c === true : false; } catch(_) { return false; } })(),
        });
        woliCount += 1;
      }
    }

    // Optional: spawn a ServiceAppointment under the new WO with the
    // chosen WorkType. Mirrors the FSL "WO with WorkType auto-creates
    // primary SA" behavior the user has historically expected.
    let saCreated = false;
    if (draft.CreateAppointment && draft.AppointmentTypeId) {
      const wt = ORG().get('WorkType', draft.AppointmentTypeId);
      const wtLabel = wt ? wt.Name : 'Appointment';
      // SA.Duration is stored in hours per the schema label; WorkType
      // EstimatedDuration honors its DurationType companion (typically
      // Minutes). Convert so the SA shows e.g. "8" for an Install
      // (480 minute) WorkType, not "480".
      const rawDuration = Number(wt?.EstimatedDuration);
      const isMinutes = String(wt?.DurationType || 'Minutes').toLowerCase() === 'minutes';
      const durationHours = !rawDuration
        ? 2
        : (isMinutes ? rawDuration / 60 : rawDuration);
      org.create('ServiceAppointment', {
        Subject:     `${wtLabel} — ${acc ? acc.Name : opp.Name}`,
        WorkOrderId: wo.Id,
        AccountId:   opp.AccountId,
        ContactId:   opp.ContactId,
        OwnerId:     opp.OwnerId,
        Brand__c:    draft.Brand__c,
        Status:      'None',
        WorkTypeId:  draft.AppointmentTypeId,
        Duration:    Math.round(durationHours * 100) / 100,
        DurationType: 'Hours',
        ServiceTerritoryId: draft.ServiceTerritoryId,
        // T8.K.K — Earliest Start + Due Date pushed down from the WO modal.
        // Bobby/Lola: these are the SA's customer-visible time-window
        // fields; ScheduledStart/ScheduledEnd are set later by the
        // dispatcher console at booking time.
        EarliestStartTime: draft.EarliestStart || null,
        DueDate:           draft.DueDate || null,
        // T8.K.K — Job Notes from the modal's appointment section flow
        // verbatim into Job_Notes__c on the spawned SA.
        Job_Notes__c: draft.JobNotes || null,
        Street:      acc?.ShippingStreet || acc?.BillingStreet || '',
        City:        acc?.ShippingCity || acc?.BillingCity || '',
        State:       acc?.ShippingState || acc?.BillingState || '',
        PostalCode:  acc?.ShippingPostalCode || acc?.BillingPostalCode || '',
      });
      saCreated = true;
    }

    const parts = ['Work Order'];
    if (woliCount > 0) parts.push(`${woliCount} line item${woliCount === 1 ? '' : 's'}`);
    if (saCreated) parts.push('Service Appointment');
    pushToast({
      msg: parts.length === 1
        ? 'Work Order created from Opportunity'
        : parts.join(' + ') + ' created from Opportunity',
      kind: 'success',
    });
    if(onCreated) onCreated(wo.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 580, maxWidth: 760}}>
        <div className="modal-head">
          <span className="title">New Work Order</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding:'0 0 12px 0', color:'#706e6b', fontSize:13}}>
            <strong>From Opportunity:</strong> {opp.Name}<br/>
            <strong>Account:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
            <strong>Brand:</strong> {opp.Brand__c || '—'}
            {woRecordTypeLabel && (
              <> &nbsp;·&nbsp; <strong>Record Type:</strong> {woRecordTypeLabel}</>
            )}
          </div>

          <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:12}}>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Subject</div>
              <input className="ap-input" type="text" value={draft.Subject}
                     onChange={e => onChange('Subject', e.target.value)}
                     placeholder={`(blank → "Work Order — ${opp.Name}")`}/>
            </div>
            {/* T8.K.K — Status removed; the WorkOrder takes its schema default
                ('New') on insert. Removing the modal field keeps the create
                flow uncluttered and matches the T8.I.M ScheduleAppointment
                modal cleanup. */}
            <div className="dg-field">
              <div className="label">Priority</div>
              <select className="ap-input" value={draft.Priority}
                      onChange={e => onChange('Priority', e.target.value)}>
                <option>Low</option><option>Medium</option><option>High</option><option>Critical</option>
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
              <div className="label">Account</div>
              <input className="ap-input" type="text" readOnly
                     value={acc ? acc.Name : '—'}/>
            </div>
            <div className="dg-field">
              <div className="label">Contact</div>
              <input className="ap-input" type="text" readOnly
                     value={opp.ContactId ? (ORG().get('Contact', opp.ContactId)?.Name || opp.ContactId) : '—'}/>
            </div>
            {assets.length > 0 ? (
              <div className="dg-field">
                <div className="label">Asset</div>
                <select className="ap-input" value={draft.AssetId}
                        onChange={e => onChange('AssetId', e.target.value)}>
                  <option value="">— None —</option>
                  {assets.map(a => (
                    <option key={a.Id} value={a.Id}>
                      {a.Name}{a.SerialNumber ? ' · ' + a.SerialNumber : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="dg-field">
                <div className="label">Asset</div>
                <input className="ap-input" type="text" readOnly disabled
                       value="(no assets on this account)"/>
              </div>
            )}
            <div className="dg-field">
              <div className="label">Brand</div>
              <select className="ap-input" value={draft.Brand__c}
                      onChange={e => onChange('Brand__c', e.target.value)}>
                <option value="WES">WES</option>
                <option value="Bobs">Bobs</option>
              </select>
            </div>
            {/* T8.K.K — Renamed Start/End Date → Earliest Start / Due Date
                (Lola/Bobby regression fix). Values flow to both the WO
                (StartDate/EndDate) and any spawned SA (EarliestStartTime/
                DueDate). Dispatcher Console sets actual ScheduledStart/End. */}
            <div className="dg-field">
              <div className="label">Earliest Start</div>
              <input className="ap-input" type="date" value={draft.EarliestStart}
                     onChange={e => onChange('EarliestStart', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Due Date</div>
              <input className="ap-input" type="date" value={draft.DueDate}
                     onChange={e => onChange('DueDate', e.target.value)}/>
            </div>
            <div className="dg-field" style={{gridColumn:'span 2'}}>
              <div className="label">Description</div>
              <textarea className="ap-input" rows={4} value={draft.Description}
                        onChange={e => onChange('Description', e.target.value)}/>
            </div>
          </div>

          {/* T8.I.J — Copy Products checkbox removed (always-on). The
              field-service accelerator pattern always rolls OLIs forward
              to WOLIs; the opt-in was unnecessary friction. */}
          {oppLineItems.length > 0 && (
            <div style={{
                  marginTop: 16,
                  padding: '8px 12px',
                  background: '#f9f9fb',
                  border: '1px solid #dddbda',
                  borderRadius: 4,
                  fontSize: 12,
                  color: '#16325c',
                }}>
              <strong>{oppLineItems.length} product{oppLineItems.length === 1 ? '' : 's'}</strong> from this Opportunity will be copied to the Work Order as line items.
            </div>
          )}

          {/* Inline Service Appointment creator. Off by default;
              when checked, expands to an Appointment Work Type picker
              that drives WorkType + default Duration on the new SA. */}
          <div style={{
                 marginTop: 16,
                 padding: '12px 14px',
                 background: '#f9f9fb',
                 border: '1px solid #dddbda',
                 borderRadius: 4,
               }}>
            <label style={{display:'flex', alignItems:'center', gap:8, fontSize:13, fontWeight:600, color:'#16325c', cursor:'pointer'}}>
              <input type="checkbox"
                     checked={draft.CreateAppointment}
                     onChange={e => onChange('CreateAppointment', e.target.checked)}
                     style={{width:14, height:14}}/>
              Create Appointment
            </label>
            {draft.CreateAppointment && (
              <div style={{marginTop: 12}}>
                <div className="dg-field">
                  <div className="label">Appointment Work Type</div>
                  <select className="ap-input" value={draft.AppointmentTypeId}
                          onChange={e => onChange('AppointmentTypeId', e.target.value)}>
                    <option value="">— Select an appointment work type —</option>
                    {workTypes.map(wt => (
                      <option key={wt.Id} value={wt.Id}>{wt.Name}</option>
                    ))}
                  </select>
                </div>
                {!draft.AppointmentTypeId && (
                  <div style={{fontSize:11, color:'#ba0517', marginTop:6}}>
                    Pick an appointment work type to create the Service Appointment.
                  </div>
                )}
                {/* T8.K.K — Job Notes — appointment-level "watch out for this"
                    text from CSR / field manager. Flows verbatim onto the
                    spawned ServiceAppointment.Job_Notes__c so the tech sees
                    it on FSL Mobile / dispatch console. Distinct from
                    WO.Internal_Notes__c (work-order-level context). */}
                <div className="dg-field" style={{marginTop: 10}}>
                  <div className="label">Job Notes <span style={{fontWeight:400, color:'#706e6b'}}>(appointment-level — pushed to the tech)</span></div>
                  <textarea className="ap-input" rows={3}
                            value={draft.JobNotes}
                            placeholder="e.g., gate code 1234; dog is friendly; access via side door."
                            onChange={e => onChange('JobNotes', e.target.value)}/>
                </div>
              </div>
            )}
          </div>

          <div style={{padding:'12px 0 0 0', fontSize:12, color:'#706e6b'}}>
            All Work Order fields optional. Service address pulls from {acc ? `${acc.Name}'s` : 'the account’s'} Shipping address.
            {draft.CreateAppointment
              ? ' Service Appointment will be created with status "None" — schedule it from the WO layout.'
              : ' Tick "Create Appointment" to also spawn the initial Service Appointment in one shot.'}
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}
                  disabled={draft.CreateAppointment && !draft.AppointmentTypeId}>
            Create Work Order{draft.CreateAppointment && draft.AppointmentTypeId ? ' + Appointment' : ''}
          </button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewWorkOrderFromOpp', NewWorkOrderFromOpp);
