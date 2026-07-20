/* ============================================================
   RevisionModal — Clone a Quote into a new version.
   Launched from the Quote record page "Revise" action.

   Behavior:
     1. Supersede the source quote (status → Superseded)
     2. Clone the quote with version + 1, status = Draft
     3. Clone all QuoteLineItems onto the new quote
     4. Sync Opportunity.SyncedQuoteId to the new quote

   Props: {sourceQuoteId, onClose, onDone(newQuoteId)}
   ============================================================ */

function RevisionModal({sourceQuoteId, onClose, onDone}){
  useOrg();
  const src = org.get('Quote', sourceQuoteId);
  const opp = src ? org.get('Opportunity', src.OpportunityId) : null;
  const [notes, setNotes] = React.useState('Revision based on client feedback.');
  if(!src) return null;

  const srcVersion = src.Version__c || 1;
  const nextVersion = srcVersion + 1;

  const submit = () => {
    const nextV = (Math.max(0, ...org.list('Quote', q => q.OpportunityId === src.OpportunityId).map(q => q.Version__c || 0)) || 0) + 1;
    org.update('Quote', sourceQuoteId, {Status: 'Superseded'});
    const newQ = org.create('Quote', {
      Name: src.Name.replace(/v\d+/, 'v' + nextV).replace(/\s*\(Current\)/, ''),
      QuoteNumber: src.QuoteNumber,
      OpportunityId: src.OpportunityId,
      Status: 'Draft',
      Version__c: nextV,
      Quote_Type__c: src.Quote_Type__c,
      // T8.M — Brand__c is required on Quote. Inherit from the source quote
      // so revisions stay branded the same way.
      Brand__c: src.Brand__c,
      Markup_Percent__c: src.Markup_Percent__c,
      ExpirationDate: addDays(todayISO(), 30),
      Subtotal: src.Subtotal,
      Tax: src.Tax,
      GrandTotal: src.GrandTotal,
      Description: notes,
    });
    // Clone line items
    org.list('QuoteLineItem', l => l.QuoteId === sourceQuoteId).forEach(l => {
      org.create('QuoteLineItem', {...l, Id: undefined, QuoteId: newQ.Id, Name: l.Name});
    });
    org.update('Opportunity', src.OpportunityId, {SyncedQuoteId: newQ.Id});
    pushToast({msg: 'Revision v' + nextV + ' created. Edit line items to finalize.', kind: 'info'});
    onDone(newQ.Id);
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="Quote" size={24}/>
          <span className="title">Revise Quote — {src.Name}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{padding:10,background:'#f3f9ff',borderRadius:4,fontSize:13,marginBottom:14}}>
            This will clone the current quote into a new version, leave the original marked <span className="badge grey">Superseded</span>, and sync the Opportunity to the new version.
          </div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px 16px',marginBottom:14,fontSize:13}}>
            <div><div className="hl-fl">Source Version</div><div>v{srcVersion}</div></div>
            <div><div className="hl-fl">New Version</div><div>v{nextVersion}</div></div>
            <div><div className="hl-fl">Opportunity</div><div>{opp?.Name}</div></div>
            <div><div className="hl-fl">Grand Total (cloned)</div><div>{USD(src.GrandTotal)}</div></div>
          </div>
          <label>Revision Notes</label>
          <textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,fontFamily:'inherit'}} placeholder="What changed?"/>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit}>Create Revision</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('RevisionModal', RevisionModal);
