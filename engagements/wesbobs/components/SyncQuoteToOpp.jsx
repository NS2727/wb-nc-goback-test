/**
 * Sync Quote to Opportunity (T8.G).
 *
 * Header action on Quote — replaces the deprecated "Create Revision"
 * button per Bobby (D6).
 *
 * Salesforce-accurate behavior:
 *   - Confirmation dialog shows when the user clicks Sync. The wording
 *     mirrors the standard SF prompt: explains that syncing copies the
 *     Quote's products to the Opportunity, and that the Opportunity is
 *     no longer in sync with any other Quote.
 *   - On confirm:
 *       1. Set Opportunity.SyncedQuoteId = this Quote's Id.
 *       2. Replace the Opportunity's Products: delete existing
 *          OpportunityLineItems, then copy each QuoteLineItem to a
 *          new OpportunityLineItem (one-time copy at sync time).
 *       3. Toast confirming sync.
 *   - On the same Quote when already-synced, the action label flips
 *     to "Stop Sync" — clicking it confirms then clears
 *     Opportunity.SyncedQuoteId. OLIs are left in place (matches SF —
 *     stopping sync doesn't roll back the products).
 *
 * Ongoing-sync caveat: Salesforce's quote sync also propagates QLI
 * edits back to OLIs while the sync is active. This POC implements the
 * one-time copy path that the demo will exercise (sync, see products
 * appear on the Opp). The per-edit propagation is wired into the
 * QuoteLineItem after-update trigger registered alongside this modal.
 */

function SyncQuoteToOpp({quoteId, mode, onClose, onDone}){
  useOrg();
  const q = ORG().get('Quote', quoteId);
  if(!q){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Quote not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">Could not load quote {quoteId}.</div>
        </div>
      </div>
    );
  }
  const opp = q.OpportunityId ? ORG().get('Opportunity', q.OpportunityId) : null;
  if(!opp){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Opportunity not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">This Quote isn't linked to an Opportunity. Sync isn't available.</div>
        </div>
      </div>
    );
  }

  // Determine effective mode. mode prop wins when provided ('sync' /
  // 'stop'); otherwise infer from the current sync state.
  const isSyncedToThis = opp.SyncedQuoteId === q.Id;
  const isSyncedToOther = !!opp.SyncedQuoteId && opp.SyncedQuoteId !== q.Id;
  const effectiveMode = mode || (isSyncedToThis ? 'stop' : 'sync');

  const otherQuote = isSyncedToOther ? ORG().get('Quote', opp.SyncedQuoteId) : null;

  const qlis = ORG().query('QuoteLineItem', {where: l => l.QuoteId === q.Id}) || [];
  const existingOlis = ORG().query('OpportunityLineItem', {where: l => l.OpportunityId === opp.Id}) || [];

  const doSync = () => {
    // 1. Delete existing OLIs (replace, not merge — matches SF)
    for (const oli of existingOlis) {
      org.delete('OpportunityLineItem', oli.Id);
    }
    // 2. Copy each QLI to a new OLI
    let copied = 0;
    for (const qli of qlis) {
      org.create('OpportunityLineItem', {
        OpportunityId: opp.Id,
        Product2Id:    qli.Product2Id || null,
        PricebookEntryId: null,
        Name:          qli.Name || '',
        Description:   qli.Description || null,
        Quantity:      Number(qli.Quantity) || 0,
        UnitPrice:     Number(qli.UnitPrice) || 0,
        Discount:      0,
      });
      copied += 1;
    }
    // 3. Stamp Opp.SyncedQuoteId AND flip the Quote's Status to 'Synced'
    //    (T8.I.I — green pill on the Quote layout shows the live link).
    org.update('Opportunity', opp.Id, { SyncedQuoteId: q.Id });
    org.update('Quote', q.Id, { Status: 'Synced' });
    pushToast({
      msg: `${q.Name || q.QuoteNumber || 'Quote'} synced — ${copied} product${copied === 1 ? '' : 's'} copied to Opportunity.`,
      kind: 'success',
    });
    if (onDone) onDone();
    onClose();
  };

  const doStop = () => {
    org.update('Opportunity', opp.Id, { SyncedQuoteId: null });
    // T8.I.I — revert the Quote to Presented when the user stops syncing.
    org.update('Quote', q.Id, { Status: 'Presented' });
    pushToast({
      msg: `Stopped syncing ${q.Name || q.QuoteNumber || 'this Quote'} to ${opp.Name}. Products on the Opportunity were left in place.`,
      kind: 'info',
    });
    if (onDone) onDone();
    onClose();
  };

  // ---- Render mode-specific dialog ----
  if (effectiveMode === 'stop') {
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()} style={{minWidth: 480, maxWidth: 580}}>
          <div className="modal-head">
            <span className="title">Stop syncing?</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            <p style={{margin: '0 0 12px', fontSize: 14, color: '#16325c'}}>
              Stopping the sync will leave the products on <strong>{opp.Name}</strong> in place,
              but they will no longer update when this Quote changes.
            </p>
            <p style={{margin: 0, fontSize: 13, color: '#706e6b'}}>
              You can sync this or another Quote to the Opportunity again at any time.
            </p>
          </div>
          <div className="modal-foot">
            <button className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={doStop}>Stop Sync</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{minWidth: 540, maxWidth: 640}}>
        <div className="modal-head">
          <span className="title">Sync to Opportunity?</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <p style={{margin: '0 0 12px', fontSize: 14, color: '#16325c'}}>
            Syncing a quote with an opportunity copies the quote's products to the
            opportunity's products. The opportunity is no longer in sync with any
            other quote.
          </p>
          {isSyncedToOther && otherQuote && (
            <div style={{
              padding: '10px 12px',
              border: '1px solid #fcc419',
              background: '#fff9db',
              borderRadius: 4,
              fontSize: 13,
              color: '#5f3dc4',
              marginBottom: 12,
            }}>
              <strong>Note:</strong> {opp.Name} is currently synced with{' '}
              <strong>{otherQuote.Name || otherQuote.QuoteNumber}</strong>. That sync
              will end and these products will replace its products.
            </div>
          )}
          <div style={{
            padding: '10px 12px',
            border: '1px solid #dddbda',
            background: '#f9f9fb',
            borderRadius: 4,
            fontSize: 13,
            color: '#080707',
            marginBottom: 8,
          }}>
            <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: 4}}>
              <span><strong>Quote:</strong> {q.Name || q.QuoteNumber}</span>
              <span style={{color: '#706e6b'}}>{qlis.length} line item{qlis.length === 1 ? '' : 's'}</span>
            </div>
            <div style={{display: 'flex', justifyContent: 'space-between'}}>
              <span><strong>Opportunity:</strong> {opp.Name}</span>
              <span style={{color: '#706e6b'}}>
                {existingOlis.length > 0
                  ? `${existingOlis.length} existing product${existingOlis.length === 1 ? '' : 's'} will be replaced`
                  : 'no existing products'}
              </span>
            </div>
          </div>
          <p style={{margin: 0, fontSize: 12, color: '#706e6b'}}>
            Click OK to sync these line items.
          </p>
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={doSync}>OK</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('SyncQuoteToOpp', SyncQuoteToOpp);

/**
 * QuoteLineItem afterUpdate — propagates QLI edits to the matching OLI
 * while the parent Quote is still synced. This is the "ongoing sync"
 * half of SF's quote-sync behavior. We match QLIs to OLIs by Name +
 * Product2Id within the synced Opportunity (since the POC doesn't
 * carry an OLI ↔ QLI back-pointer field).
 */
registerTrigger({
  name: 'Quote_Sync_Propagate_QLI_Edits',
  object: 'QuoteLineItem',
  when: 'afterUpdate',
  fields: ['Quantity', 'UnitPrice', 'Description'],
  description: 'When a QuoteLineItem on a synced Quote is edited (Quantity / UnitPrice / Description), updates the matching OpportunityLineItem on the Opportunity that\'s currently synced to that Quote. Matches OLIs by Name + Product2Id within the synced Opportunity.',
  triggers: 'QuoteLineItem.Quantity / UnitPrice / Description changes on a Quote whose parent Opportunity has SyncedQuoteId pointing back to it.',
  handler: ({ org, ev }) => {
    const qli = ev.record || {};
    if (!qli.QuoteId) return;
    const quote = org.get ? org.get('Quote', qli.QuoteId) : null;
    if (!quote || !quote.OpportunityId) return;
    const opp = org.get('Opportunity', quote.OpportunityId);
    if (!opp || opp.SyncedQuoteId !== quote.Id) return;
    // Find matching OLI on the synced Opp by Name + Product2Id
    const olis = org.query('OpportunityLineItem', {
      where: l => l.OpportunityId === opp.Id
        && (l.Product2Id ? l.Product2Id === qli.Product2Id : l.Name === qli.Name),
    }) || [];
    if (!olis.length) return;
    for (const oli of olis) {
      org.update('OpportunityLineItem', oli.Id, {
        Quantity:    Number(qli.Quantity) || 0,
        UnitPrice:   Number(qli.UnitPrice) || 0,
        Description: qli.Description || null,
      });
    }
  },
});

/**
 * (T8.H — REMOVED) Quote_Markup_Reprice was repricing every QLI when the
 * Markup % changed. Bobby corrected the design: Markup % is supposed to
 * affect ONLY the Quote's GrandTotal (presented price) — the line item
 * UnitPrices stay at the underlying internal/cost figure. The
 * Quote.GrandTotal formula is now `Subtotal * (1 + Markup_Percent__c/100) + Tax`,
 * which the runtime formula engine recomputes on its own when Subtotal
 * or Markup % changes. No imperative trigger needed.
 *
 * Keeping the registration stub commented out below for traceability.
 */
/*
registerTrigger({
  name: 'Quote_Markup_Reprice',
  object: 'Quote',
  when: 'afterUpdate',
  fields: ['Markup_Percent__c'],
  handler: () => {},
});
*/
