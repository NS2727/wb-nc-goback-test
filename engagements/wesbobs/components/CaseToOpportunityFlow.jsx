/**
 * Case → Opportunity quick-action (T2.12).
 *
 * Header action "Create Opportunity" on the Case layout. Pre-fills the
 * Opportunity from the parent Case (Account, Contact, Asset, Brand,
 * Description) and lets the user pick the Type/RecordType, name, close
 * date, and amount.
 *
 * On submit:
 *  - Creates the Opportunity (RecordType derived from Type).
 *  - Sets Case.Opportunity_Id__c on the source Case.
 *  - Toasts and navigates to the new Opportunity.
 *
 * Salesforce equivalent: a quick action with a screen flow that copies
 * the Case context into a new Opportunity record.
 */

function CaseToOpportunityFlow({caseId, onClose, onCreated}){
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

  const acc   = c.AccountId ? ORG().get('Account', c.AccountId) : null;
  const asset = c.AssetId   ? ORG().get('Asset',   c.AssetId)   : null;

  const oppMeta = SCHEMA().Opportunity;
  const recordTypes = oppMeta.recordTypes || [];

  // Default to Retail RT for service-originated Opportunities
  const defaultRT = recordTypes.find(rt => rt.apiName === 'Retail') || recordTypes[0];

  const [draft, setDraft] = React.useState(() => {
    const baseName = acc
      ? `${acc.Name} — ${asset ? asset.Name : 'Replacement'}`
      : (c.Subject || 'New Opportunity');
    return {
      Name: baseName.slice(0, 120),
      Type: defaultRT?.typeBinding || 'Retail',
      RecordTypeId: defaultRT?.apiName ? rtIdByApiName(defaultRT.apiName) : null,
      StageName: defaultRT?.salesProcess?.[0] || 'New',
      Amount: '',
      CloseDate: futureDateIso(30),
      Description: c.Description ? `From Case ${c.Name}: ${c.Description}` : `From Case ${c.Name}.`,
      Brand__c: c.Brand__c || 'WES',
      Install_Complexity__c: 'Medium',
      Bid_Hours__c: '',
    };
  });

  const onChange = (k, v) => setDraft(d => ({...d, [k]: v}));

  // When Type changes, refresh the RecordType + first allowed Stage.
  const onTypeChange = (newType) => {
    const rt = recordTypes.find(r => r.typeBinding === newType);
    setDraft(d => ({
      ...d,
      Type: newType,
      RecordTypeId: rt ? rtIdByApiName(rt.apiName) : null,
      StageName: rt?.salesProcess?.[0] || d.StageName,
    }));
  };

  const submit = () => {
    if(!draft.Name?.trim()){
      pushToast({msg:'Opportunity Name is required', kind:'warn'});
      return;
    }

    const opp = org.create('Opportunity', {
      Name: draft.Name,
      AccountId: c.AccountId,
      ContactId: c.ContactId,
      Type: draft.Type,
      RecordTypeId: draft.RecordTypeId,
      StageName: draft.StageName,
      Amount: draft.Amount ? Number(draft.Amount) : null,
      CloseDate: draft.CloseDate,
      Brand__c: draft.Brand__c,
      Install_Complexity__c: draft.Install_Complexity__c,
      Bid_Hours__c: draft.Bid_Hours__c ? Number(draft.Bid_Hours__c) : null,
      Description: draft.Description,
      OwnerId: c.OwnerId,
    });

    org.update('Case', c.Id, { Opportunity_Id__c: opp.Id });
    pushToast({msg:'Opportunity created and linked to Case', kind:'success'});
    if(onCreated) onCreated(opp.Id);
    onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 560, maxWidth: 720}}>
        <div className="modal-head">
          <span className="title">Create Opportunity from Case</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding:'0 0 12px 0', color:'#706e6b', fontSize:13}}>
            <strong>Case:</strong> {c.Name} — {c.Subject}<br/>
            <strong>Account:</strong> {acc ? acc.Name : '—'} &nbsp;·&nbsp;
            <strong>Asset:</strong> {asset ? asset.Name : '—'}
          </div>

          <div className="dg" style={{gridTemplateColumns:'1fr 1fr', gap:12}}>
            <div className="dg-field">
              <div className="label">Opportunity Name</div>
              <input className="ap-input" type="text" value={draft.Name}
                     onChange={e => onChange('Name', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Type</div>
              <select className="ap-input" value={draft.Type}
                      onChange={e => onTypeChange(e.target.value)}>
                {recordTypes.map(rt => (
                  <option key={rt.apiName} value={rt.typeBinding}>{rt.label}</option>
                ))}
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Stage</div>
              <select className="ap-input" value={draft.StageName}
                      onChange={e => onChange('StageName', e.target.value)}>
                {(recordTypes.find(r => r.typeBinding === draft.Type)?.salesProcess || []).map(s =>
                  <option key={s} value={s}>{s}</option>
                )}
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
            <div className="dg-field">
              <div className="label">Amount</div>
              <input className="ap-input" type="number" min="0" step="100"
                     value={draft.Amount}
                     onChange={e => onChange('Amount', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Close Date</div>
              <input className="ap-input" type="date" value={draft.CloseDate}
                     onChange={e => onChange('CloseDate', e.target.value)}/>
            </div>
            <div className="dg-field">
              <div className="label">Install Complexity</div>
              <select className="ap-input" value={draft.Install_Complexity__c}
                      onChange={e => onChange('Install_Complexity__c', e.target.value)}>
                <option>Low</option><option>Medium</option><option>High</option>
              </select>
            </div>
            <div className="dg-field">
              <div className="label">Bid Hours</div>
              <input className="ap-input" type="number" min="0" step="0.25"
                     value={draft.Bid_Hours__c}
                     onChange={e => onChange('Bid_Hours__c', e.target.value)}/>
            </div>
          </div>

          <div className="dg-field" style={{marginTop:12}}>
            <div className="label">Description (pre-filled)</div>
            <textarea className="ap-input" rows={4} value={draft.Description}
                      onChange={e => onChange('Description', e.target.value)}/>
          </div>

          <div style={{padding:'12px 0 0 0', fontSize:12, color:'#706e6b'}}>
            On submit: creates the Opportunity with the Case's Account / Contact / Asset
            context, then links the source Case via Case.Opportunity_Id__c.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={submit}
                  disabled={!draft.Name?.trim()}>Create Opportunity</button>
        </div>
      </div>
    </div>
  );
}

// Resolve RecordType.Id by DeveloperName / apiName.
function rtIdByApiName(apiName){
  const rt = ORG().query('RecordType', {where: r => r.DeveloperName === apiName})[0];
  return rt ? rt.Id : null;
}

function futureDateIso(daysFromNow){
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

registerComponent('CaseToOpportunityFlow', CaseToOpportunityFlow);
