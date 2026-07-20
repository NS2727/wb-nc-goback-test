/* ============================================================
   NewOpportunityModal — Two-screen modal for creating a new
   Opportunity, mirroring real Salesforce's "New Opportunity" flow:

   Screen 1 — Record Type chooser (radio list of every Opportunity
              record type with its description, like the native RT
              selector). Next advances to the detail form.
   Screen 2 — Detail form. Stamps RecordTypeId + the RT's typeBinding
              (Type picklist value) on create. Stage options derive
              from the chosen RT's salesProcess.

   §C3 (Jun 2026): the inline "Floor Plans on this Opportunity"
   repeater has been removed. Plan selection now happens AFTER the
   Opportunity is created, on the Floor Plans tab via the Floor Plan
   LWC (FloorPlanBid). This modal only stamps the Opportunity + its
   RecordType; no Opportunity_Floor_Plan__c rows are created here.

   Builder Account + Contact use the standard LookupCombobox, which
   carries the native "+ New Account…" / "+ New Contact…" affordance
   at the bottom of its result list (allowCreate default) — no
   bespoke Existing/New/None button rows.

   Props: {params, onClose, onCreated(oppId)}
     params.acc / params.defaultAccountId / params.accountId —
       pre-selected Account when launched from a record page
       (Account.json header action passes ?acc={Id}).
   ============================================================ */

// Stage → default probability heuristic (demo-grade; a live org uses
// the Sales Process / Stage metadata percentages).
const _STAGE_PROBABILITY = {
  'New': 10, 'Consultation': 15, 'Appointment Scheduled': 15,
  'Estimating': 25, 'Estimate Sent': 50, 'Builder Review': 65, 'Customer Review': 65,
  'Estimate Revision': 55, 'Follow-Up Needed': 40,
  'Financing Pending': 75, 'Contract Received': 90,
  'Closed Won': 100, 'Closed Lost': 0,
};

function _oppRecordTypeOptions(){
  // Merge the seeded RecordType rows (Ids) with the schema's recordTypes
  // metadata (description / typeBinding / salesProcess).
  const schemaRts = (SCHEMA().Opportunity?.recordTypes) || [];
  const seededRts = org.list('RecordType', r => r.SobjectType === 'Opportunity');
  return seededRts.map(rt => {
    const meta = schemaRts.find(m => m.apiName === rt.DeveloperName) || {};
    return {
      id: rt.Id,
      apiName: rt.DeveloperName,
      label: rt.Name || meta.label || rt.DeveloperName,
      description: meta.description || rt.Description || '',
      typeBinding: meta.typeBinding || null,
      salesProcess: meta.salesProcess || [],
      isNC: String(rt.DeveloperName || '').startsWith('NC_'),
    };
  });
}

function NewOpportunityModal({params, onClose, onCreated}){
  useOrg();
  const defaultAccountId = params?.acc || params?.defaultAccountId || params?.accountId || '';

  const rtOptions = React.useMemo(() => _oppRecordTypeOptions(), []);

  // ── Screen state: 'recordType' first (real-SF RT chooser), then 'details'.
  const [screen, setScreen] = React.useState('recordType');
  const [rtApiName, setRtApiName] = React.useState(rtOptions[0]?.apiName || 'NC_Production');
  const selectedRt = rtOptions.find(r => r.apiName === rtApiName) || rtOptions[0] || null;
  const isNC = !!selectedRt?.isNC;

  // Stage options come from the chosen RT's sales process (Closed stages
  // are not offered at create time).
  const stageValues = (selectedRt?.salesProcess || [])
    .filter(s => s !== 'Closed Won' && s !== 'Closed Lost');
  const defaultStage = stageValues[0] || 'New';

  const [accId, setAccId] = React.useState(defaultAccountId || '');
  const [contactId, setContactId] = React.useState('');
  const [form, setForm] = React.useState({
    Name: '',
    StageName: defaultStage,
    Brand__c: 'WES',
    Department__c: 'New Construction',
    CloseDate: addDays(todayISO(), 45),
    Description: '',
    Estimated_Lot_Count__c: '',
    Plat__c: '',
    Code_Year__c: '2021',
    SharePoint_URL__c: '',
    Jurisdiction__c: '',   // T2-1: NC permitting authority — cascades Opp → WO → permits
  });

  // Re-anchor the Stage default when the user changes RT (different sales
  // processes have different first stages).
  React.useEffect(() => {
    setForm(f => stageValues.includes(f.StageName) ? f : {...f, StageName: defaultStage});
  }, [rtApiName]); // eslint-disable-line

  // Reset the contact when the account changes — different account, different roster.
  React.useEffect(() => { setContactId(''); }, [accId]);

  // Code Year options are data-driven from the Opportunity.Code_Year__c picklist
  // (schema) so schema-editor additions show up without code changes.
  const codeYearValues = React.useMemo(() => {
    try {
      const vals = (SCHEMA().Opportunity?.fields?.Code_Year__c?.picklistValues || []).map(v => v.fullName);
      return vals.length ? vals : ['2015','2018','2021'];
    } catch(_) { return ['2015','2018','2021']; }
  }, []);
  const codeYearDefault = React.useMemo(() => {
    try {
      const vals = SCHEMA().Opportunity?.fields?.Code_Year__c?.picklistValues || [];
      const def = vals.find(v => v.default);
      return (def && def.fullName) || codeYearValues[codeYearValues.length - 1] || '2021';
    } catch(_) { return '2021'; }
  }, [codeYearValues]);
  // Keep the selected Code Year valid against the live picklist.
  React.useEffect(() => {
    setForm(f => codeYearValues.includes(f.Code_Year__c) ? f : {...f, Code_Year__c: codeYearDefault});
  }, [codeYearValues, codeYearDefault]); // eslint-disable-line

  // NC Opportunity Name is auto-derived (read-only on this screen) as
  // "Builder - Subdivision - Year"; the user renames after the record is created.
  // Non-NC keeps the free-text Name. Empty segments collapse out. [Jun-18]
  const accName = accId ? (org.get('Account', accId)?.Name || '') : '';
  const nameYear = String(new Date().getFullYear());
  const derivedName = [accName, (form.Plat__c || '').trim(), nameYear].filter(Boolean).join(' - ');
  const effectiveName = isNC ? derivedName : form.Name;

  const canSubmit = !!effectiveName && !!accId && !!form.Brand__c && !!form.CloseDate;

  const submit = () => {
    if(!canSubmit) return;
    const oppData = {
      Name: effectiveName,
      StageName: form.StageName,
      // typeBinding is the RT's paired Type picklist value (1:1 in this POC).
      Type: selectedRt?.typeBinding || selectedRt?.label || null,
      Brand__c: form.Brand__c,
      // Department defaults to New Construction (selectable below); propagates
      // to the Project's Department on Closed Won.
      Department__c: form.Department__c || null,
      CloseDate: form.CloseDate,
      Description: form.Description,
      AccountId: accId,
      Amount: 0,
      Probability: _STAGE_PROBABILITY[form.StageName] ?? 30,
      LeadSource: 'Existing Customer',
    };
    // Stamp the RecordTypeId so RT-gated layouts (NC Floor Plans tab, NC
    // sections, Create-Quote split) resolve. Resolved from the seeded
    // RecordType table — conversion-safe (no hardcoded Ids).
    if (selectedRt?.id) oppData.RecordTypeId = selectedRt.id;
    // NC-only detail fields.
    if (isNC) {
      oppData.Builder_Contact__c = contactId || null;
      // Also stamp the standard Primary Contact (ContactId) so it flows
      // Opportunity → Project → Work Order on Closed Won / WO-create.
      oppData.ContactId = contactId || null;
      oppData.SharePoint_URL__c = form.SharePoint_URL__c || '';
      oppData.Code_Year__c = form.Code_Year__c;
      oppData.Plat__c = form.Plat__c;
      oppData.Estimated_Lot_Count__c = Number(form.Estimated_Lot_Count__c) || null;
      // T2-1: stamp jurisdiction at opp creation so it cascades to WOs/permits.
      oppData.Jurisdiction__c = form.Jurisdiction__c || null;
      // R2-16 (redline B15): Apply Builder Discount is auto-checked on NC create, so an
      // in-window builder discount applies by default; the rep unchecks to opt this opp out.
      // The resolver (opp-builder-discount.jsx) only applies when this is explicitly true.
      oppData.Apply_Builder_Discount__c = true;
    } else if (contactId) {
      oppData.ContactId = contactId;
    }
    const opp = org.create('Opportunity', oppData);
    // §C3: Floor plans are added after creation via the Floor Plans tab (Floor Plan LWC).
    pushToast({msg: 'Opportunity created', kind: 'info'});
    onCreated(opp.Id);
  };

  const brandValues = ['WES','Bobs'];
  const inputStyle = {width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13};

  /* ── Screen 1: Record Type chooser (native SF "New Opportunity" pattern) ── */
  if (screen === 'recordType') {
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()} style={{maxWidth:560}}>
          <div className="modal-head">
            <Icon sobj="Opportunity" size={24}/>
            <span className="title">New Opportunity</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            <div style={{fontSize:13,fontWeight:700,color:'#080707',marginBottom:10}}>Select a record type</div>
            <div style={{border:'1px solid #dddbda',borderRadius:6,overflow:'hidden'}}>
              {rtOptions.map((rt, i) => (
                <label key={rt.apiName}
                  style={{display:'flex',alignItems:'flex-start',gap:10,padding:'10px 14px',cursor:'pointer',
                          borderTop: i > 0 ? '1px solid #ecebea' : 'none',
                          background: rtApiName === rt.apiName ? '#eef4ff' : '#fff'}}>
                  <input type="radio" name="oppRecordType" value={rt.apiName}
                    checked={rtApiName === rt.apiName}
                    onChange={() => setRtApiName(rt.apiName)}
                    style={{marginTop:3, accentColor:'#0176d3'}}/>
                  <span style={{minWidth:0}}>
                    <span style={{display:'block',fontSize:13,fontWeight:600,color:'#080707'}}>{rt.label}</span>
                    {rt.description && (
                      <span style={{display:'block',fontSize:11,color:'#706e6b',marginTop:2}}>{rt.description}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="modal-foot">
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={() => setScreen('details')} disabled={!selectedRt}>Next</button>
          </div>
        </div>
      </div>
    );
  }

  /* ── Screen 2: detail form ── */
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Opportunity" size={24}/>
          <span className="title">New Opportunity: {selectedRt?.label || ''}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px 24px',marginBottom:20}}>
            <div><label>Record Type</label>
              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <input value={selectedRt?.label || ''} readOnly
                  style={{...inputStyle, background:'#f3f3f3', color:'#3e3e3c', flex:1}}/>
                <button type="button" className="btn" style={{flexShrink:0}}
                  onClick={() => setScreen('recordType')}>Change</button>
              </div>
              <div className="hint">Type is set automatically to "{selectedRt?.typeBinding || selectedRt?.label}".</div>
            </div>
            <div><label>Opportunity Name <span className="required">*</span></label>
              {isNC ? (
                <>
                  <input value={derivedName} readOnly
                    style={{...inputStyle, background:'#f3f3f3', color:'#3e3e3c'}}/>
                  <div className="hint">Auto-named “Builder - Subdivision - {nameYear}”. Fill the Plat / Subdivision below to complete it; you can rename the Opportunity after it’s created.</div>
                </>
              ) : (
                <input value={form.Name} onChange={e => setForm({...form, Name: e.target.value})}
                  placeholder={'e.g. Thompson — Heat Pump Replacement'}
                  style={inputStyle}/>
              )}
            </div>
            <div><label>{isNC ? 'Builder Account' : 'Account'} <span className="required">*</span></label>
              <LookupCombobox
                value={accId || null}
                onChange={id => setAccId(id || '')}
                targetObj="Account"
                filter={isNC ? (a => a.Type === 'Builder') : undefined}
                placeholder={isNC ? 'Search builder accounts…' : 'Search accounts…'}
              />
            </div>
            <div><label>{isNC ? 'Builder Contact' : 'Contact'}</label>
              <LookupCombobox
                value={contactId || null}
                onChange={id => setContactId(id || '')}
                targetObj="Contact"
                filter={c => !accId || c.AccountId === accId}
                createDefaults={accId ? { AccountId: accId } : undefined}
                placeholder={accId ? 'Search contacts…' : 'Select an account first'}
              />
            </div>
            <div><label>Stage</label>
              <select value={form.StageName} onChange={e => setForm({...form, StageName: e.target.value})} style={inputStyle}>
                {(stageValues.length ? stageValues : ['New']).map(s => (<option key={s} value={s}>{s}</option>))}
              </select>
            </div>
            <div><label>Brand <span className="required">*</span></label>
              <select value={form.Brand__c} onChange={e => setForm({...form, Brand__c: e.target.value})} style={inputStyle}>
                {brandValues.map(s => (<option key={s} value={s}>{s}</option>))}
              </select>
              <div className="hint">Which company is selling this. Drives downstream Acumatica routing.</div>
            </div>
            <div><label>Department</label>
              <select value={form.Department__c} onChange={e => setForm({...form, Department__c: e.target.value})} style={inputStyle}>
                {['New Construction','HVAC','Plumbing','Electrical','Solar','Solutions','Generator','IAQ','Other'].map(s => (<option key={s} value={s}>{s}</option>))}
              </select>
              <div className="hint">Owning division. Defaults to New Construction; propagates to the Project on Closed Won.</div>
            </div>
            <div><label>Close Date <span className="required">*</span></label>
              <input type="date" value={form.CloseDate} onChange={e => setForm({...form, CloseDate: e.target.value})} style={inputStyle}/>
            </div>
            {isNC && (
              <div><label>Code Year</label>
                <select value={form.Code_Year__c} onChange={e => setForm({...form, Code_Year__c: e.target.value})} style={inputStyle}>
                  {codeYearValues.map(s => (<option key={s} value={s}>{s}</option>))}
                </select>
              </div>
            )}
            {isNC && (
              <div><label>Plat / Subdivision</label>
                <input value={form.Plat__c} onChange={e => setForm({...form, Plat__c: e.target.value})} placeholder="e.g. Sumner Ridge Ph 2" style={inputStyle}/>
              </div>
            )}
            {isNC && (
              <div><label>Jurisdiction</label>
                <LookupCombobox
                  value={form.Jurisdiction__c || null}
                  onChange={id => setForm({...form, Jurisdiction__c: id || ''})}
                  targetObj="Jurisdiction__c"
                  placeholder="Search jurisdictions…"
                />
                <div className="hint">Permitting authority. Cascades to Work Orders and drives permit lead times.</div>
              </div>
            )}
            {isNC && (
              <div><label>Lot Count</label>
                <input type="number" value={form.Estimated_Lot_Count__c} onChange={e => setForm({...form, Estimated_Lot_Count__c: e.target.value})} placeholder="42" style={inputStyle}/>
              </div>
            )}
            {isNC && (
              <div><label>SharePoint Folder</label>
                <input type="url" value={form.SharePoint_URL__c} onChange={e => setForm({...form, SharePoint_URL__c: e.target.value})} placeholder="https://…sharepoint.com/…" style={inputStyle}/>
                <div className="hint">Project document folder (plans, permits, bid PDFs).</div>
              </div>
            )}
            <div style={{gridColumn:'1/3'}}><label>Description</label>
              <textarea rows={2} value={form.Description} onChange={e => setForm({...form, Description: e.target.value})} style={{...inputStyle,fontFamily:'inherit',resize:'vertical'}}/>
            </div>
          </div>
          {isNC && (
            <div style={{borderTop:'1px solid #dddbda',paddingTop:14}}>
              <div style={{padding:'10px 12px',background:'#eef4ff',border:'1px solid #c5d9f7',borderRadius:4,fontSize:12,color:'#3e3e3c'}}>
                <strong style={{color:'#0070d2'}}>Floor plans are added after the Opportunity is created.</strong> Save this Opportunity, then open the <strong>Floor Plans</strong> tab to add and configure plans with the Floor Plan component.
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => setScreen('recordType')}>Back</button>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={!canSubmit}>Save Opportunity</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('NewOpportunityModal', NewOpportunityModal);
