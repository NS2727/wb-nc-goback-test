// @salesforce-equivalent: LWC (mobile-create-quote-flow) + Screen Flow
// @apex-equivalent: QuoteAcceptanceService.captureSignatureAndAccept(Id quoteId, String signatureBase64)
// @consumes: WorkOrder, Account, Contact, ServiceResource, Pricebook2,
//            Product2, PricebookEntry, Quote, QuoteLineItem
// @writes:   Quote (create + Customer_Signature_Image__c + Signature_Captured_At__c +
//            Signature_Captured_By__c + Status='Accepted'),
//            QuoteLineItem (create per line),
//            Quote.Work_Order__c (links back to originating WO)
//
// T8.N Item G+H+I — Field Service Mobile Quoting flow.
//
// Six screens, opened from the FieldServiceMobileApp ActionsDrawer when the
// tech taps "Create a Quote" on a Work Order. Mirrors the canonical SFDC FSL
// Mobile Quoting setup pattern (help.salesforce.com/.../service.mfs_quoting.htm):
//
//   1. Header        — pre-filled Account/Contact/WO, editable Quote Name + Expiration
//   2. ProductPicker — pricebook-scoped search w/ Family grouping
//   3. LineItems     — running list, inline qty/price edit, swipe-to-delete
//   4. Totals        — subtotal, grand total (tax handled by Acumatica/Avatax)
//   5. Signature     — full-screen canvas, "Sign & Accept Quote" CTA
//   6. Confirmation  — quote number, thumbnail, done
//
// Pricebook resolution (T8.N Item F):
//   activeServiceResource().Default_Pricebook__c
//   || (WO.Brand__c === 'Bobs' ? '01s000000000011' : '01s000000000014')
//
// On signature submit, in one user-initiated transaction:
//   - creates Quote with Quote_Type__c='Mobile - Field Service' + signature fields
//   - creates QuoteLineItem rows
//   - sets Quote.Status='Accepted'
// Faithful to OOTB SFDC FSL — real Salesforce builds this as a Screen Flow
// invoked from a Quick Action on the WO mobile layout.

(function () {

const { useState, useMemo, useEffect, useRef, useCallback } = React;

// FSL palette (matches FieldServiceMobileApp.jsx)
const SFS_ORANGE  = '#c46f0a';
const SFS_DEEP    = '#a85c00';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_BG_SOFT = '#f3f3f3';
const SFS_DIVIDER = '#ecebea';

// Brand → Field Service Pricebook fallback
const FS_BOOK_BY_BRAND = {
  'Bobs': '01s000000000011',
  'WES':  '01s000000000014',
};

function USD(n){
  if(n == null || isNaN(n)) return '$0.00';
  return '$' + Number(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
}

function todayPlusDays(n){
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0,10);
}

// Resolve the active tech's ServiceResource, copied pattern from FieldServiceMobileApp.
function activeServiceResource(){
  const uid = PERMS && PERMS()?.getActiveUserId && PERMS().getActiveUserId();
  if(!uid) return null;
  const all = ORG().query('ServiceResource', {});
  return (all || []).find(sr => sr.RelatedRecordId === uid) || null;
}

// ─────────────────────────────────────────────────────────────────────
// Main flow component
// ─────────────────────────────────────────────────────────────────────
function MobileCreateQuoteFlow({ woId, onClose }){
  useOrg();

  const wo = woId ? ORG().get('WorkOrder', woId) : null;
  const account = wo?.AccountId ? ORG().get('Account', wo.AccountId) : null;
  const contact = wo?.ContactId ? ORG().get('Contact', wo.ContactId) : null;
  const opportunity = wo?.Opportunity__c ? ORG().get('Opportunity', wo.Opportunity__c) : null;

  // Pricebook resolution
  const pricebookId = useMemo(() => {
    const sr = activeServiceResource();
    if (sr?.Default_Pricebook__c) return sr.Default_Pricebook__c;
    const brand = wo?.Brand__c;
    return FS_BOOK_BY_BRAND[brand] || '01s000000000011';
  }, [wo?.Id]);
  const pricebook = pricebookId ? ORG().get('Pricebook2', pricebookId) : null;

  // Quote header state
  const defaultName = `Q-${String((ORG().query('Quote') || []).length + 1).padStart(4, '0')} • ${wo?.WorkOrderNumber || wo?.Id?.slice(-6) || ''}`;
  const [step, setStep] = useState(1);          // 1=Header 2=Picker 3=Lines 4=Totals 5=Sig 6=Confirm
  const [quoteName, setQuoteName] = useState(defaultName);
  const [expirationDate, setExpirationDate] = useState(todayPlusDays(14));
  const [lines, setLines] = useState([]);       // [{tmpId, productId, productName, productCode, family, quantity, unitPrice}]
  // §2.10 — tax removed from the mobile quote totals (handled downstream by Acumatica / Avatax, confirmed May 13).
  const [signatureDataUrl, setSignatureDataUrl] = useState(null);
  const [createdQuoteId, setCreatedQuoteId] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  function next(){ setStep(s => Math.min(6, s+1)); }
  function back(){ setStep(s => Math.max(1, s-1)); }

  function addProduct(prod, qty){
    const tmpId = 'tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2,6);
    const pbeRows = ORG().query('PricebookEntry', e => e.Product2Id === prod.Id && e.Pricebook2Id === pricebookId) || [];
    const unit = pbeRows[0]?.UnitPrice ?? prod.Unit_Price__c ?? 0;
    setLines(prev => [...prev, {
      tmpId,
      productId: prod.Id,
      productName: prod.Name,
      productCode: prod.ProductCode,
      family: prod.Family,
      quantity: qty || 1,
      unitPrice: unit,
    }]);
  }
  function removeLine(tmpId){ setLines(prev => prev.filter(l => l.tmpId !== tmpId)); }
  function updateLine(tmpId, patch){
    setLines(prev => prev.map(l => l.tmpId === tmpId ? {...l, ...patch} : l));
  }

  const subtotal = useMemo(() => lines.reduce((s, l) => s + (Number(l.quantity)||0) * (Number(l.unitPrice)||0), 0), [lines]);
  // §2.10 — no tax line; grand total = subtotal. Tax is computed by Acumatica/Avatax after sync.
  const grand    = subtotal;

  // Persist the new field-tech Opportunity + Quote + lines + signature.
  //
  // Per the Lucid retail diagram node "Tech creates Opportunity & Quote": when
  // a tech captures a quote on-site, that quote represents an UPSELL — a
  // separate sale from whatever Opportunity originally spawned the Work Order.
  // So this flow ALWAYS creates a new Field-Service Opportunity (it does NOT
  // reuse WO.Opportunity__c, which holds the original selling Opp and must not
  // be touched). The new Opp's `Work_Order__c` lookup points BACK to the WO so
  // the WO's Related Opportunities list surfaces the upsell alongside the
  // original selling Opp and any Change Order Opps from T8.M. Same lookup
  // field, same relationship semantics — "Opportunity spawned by a WO event."
  function commit(){
    if (submitting) return;
    setSubmitting(true);

    // ── Always create a new Field-Service Opportunity for the on-site upsell ─
    const accountId = wo?.AccountId;
    const acct = accountId ? ORG().get('Account', accountId) : null;
    const today = new Date().toISOString().slice(0, 10);
    const newOppName = `${acct?.Name || 'Mobile'} — ${wo?.WorkOrderNumber || 'WO'} Field Service Quote`;
    // Retail RecordType (Opportunity) is seeded at 012000000000003.
    const fieldServiceOpp = ORG().create('Opportunity', {
      Name: newOppName,
      AccountId: accountId,
      ContactId: contact?.Id || null,
      StageName: 'Negotiation/Review',
      CloseDate: expirationDate || today,
      RecordTypeId: '012000000000003',
      Brand__c: wo?.Brand__c || pricebook?.Brand__c || 'Bobs',
      Type: 'Retail',
      LeadSource: 'Field Service',
      Work_Order__c: wo?.Id || null,
      Description:
        `Auto-created by the FS Mobile App Create Quote action on ${wo?.WorkOrderNumber || wo?.Id}. ` +
        `This is the field-tech upsell Opportunity — distinct from the WO's originating Opportunity. ` +
        `Surfaces in the WO's Related Opportunities list via Opportunity.Work_Order__c. [T8.N]`,
      OwnerId: PERMS()?.getActiveUserId(),
    });
    const oppId = fieldServiceOpp?.Id;
    // Important: we deliberately do NOT update WorkOrder.Opportunity__c here —
    // that field holds the original selling Opportunity and is owned by upstream
    // automation, not by this mobile flow.

    // ── Create Quote ──────────────────────────────────────────────────────
    const quoteId = ORG().create('Quote', {
      Name: quoteName,
      OpportunityId: oppId,
      Status: 'Accepted',
      ExpirationDate: expirationDate,
      Tax: 0,
      Description:
        `Mobile-captured upsell quote from ${wo?.WorkOrderNumber || wo?.Id}. ` +
        `Pricebook: ${pricebook?.Name || pricebookId}. ` +
        `Linked to a freshly-created Field-Service Opportunity (separate from the WO's original Opportunity).`,
      Quote_Type__c: 'Mobile - Field Service',
      Brand__c: wo?.Brand__c || pricebook?.Brand__c || 'Bobs',
      Pricebook2Id: pricebookId,
      Work_Order__c: wo?.Id || null,
      Customer_Signature_Image__c: signatureDataUrl || null,
      Signature_Captured_At__c: new Date().toISOString(),
      Signature_Captured_By__c: contact?.Id || null,
      OwnerId: PERMS()?.getActiveUserId(),
    }).Id;

    // ── Create QuoteLineItems ─────────────────────────────────────────────
    lines.forEach((l, idx) => {
      ORG().create('QuoteLineItem', {
        QuoteId: quoteId,
        Product2Id: l.productId,
        Description: l.productName,
        Quantity: Number(l.quantity) || 1,
        UnitPrice: Number(l.unitPrice) || 0,
        Event_Number__c: idx + 1,
      });
    });

    setCreatedQuoteId(quoteId);
    setSubmitting(false);
    // FSL flows close on Finish — no confirmation screen [Matt 2026-06-15].
    // (step 6 ConfirmationScreen retained for easy reactivation.)
    pushToast({ msg: 'Quote created.', kind: 'success' });
    onClose();
  }

  // Render dispatcher
  let body;
  if (step === 1) body = <HeaderScreen
    wo={wo} account={account} contact={contact} pricebook={pricebook}
    opportunity={opportunity}
    quoteName={quoteName} setQuoteName={setQuoteName}
    expirationDate={expirationDate} setExpirationDate={setExpirationDate}
    onNext={next} onClose={onClose} />;
  else if (step === 2) body = <ProductPicker
    pricebookId={pricebookId} pricebook={pricebook}
    onAdd={addProduct} onDone={() => setStep(3)}
    lineCount={lines.length} onBack={back} />;
  else if (step === 3) body = <LineItemsScreen
    lines={lines} onUpdate={updateLine} onRemove={removeLine}
    pricebook={pricebook}
    onAddAnother={() => setStep(2)} onNext={next} onBack={back} />;
  else if (step === 4) body = <TotalsScreen
    lines={lines} subtotal={subtotal}
    grand={grand}
    onNext={next} onBack={back} />;
  else if (step === 5) body = <SignatureScreen
    contact={contact} grand={grand} submitting={submitting}
    onSign={(dataUrl) => { setSignatureDataUrl(dataUrl); /* triggered after canvas commits */ }}
    onCommit={(dataUrl) => { setSignatureDataUrl(dataUrl); commit(); }}
    onBack={back} />;
  else if (step === 6) body = <ConfirmationScreen
    quoteId={createdQuoteId} signatureDataUrl={signatureDataUrl}
    grand={grand} lineCount={lines.length}
    onDone={onClose} />;

  return (
    <div style={{position:'absolute', inset:0, background:'#fff', display:'flex', flexDirection:'column', zIndex:40}}>
      {body}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Screen 1 — Header
// ─────────────────────────────────────────────────────────────────────
function HeaderScreen({wo, account, contact, pricebook, opportunity, quoteName, setQuoteName, expirationDate, setExpirationDate, onNext, onClose}){
  return (
    <>
      <OrangeHeader title="New Quote" subtitle={wo?.WorkOrderNumber ? ('WO • ' + wo.WorkOrderNumber) : ''} onClose={onClose}/>
      <div style={{flex:1, overflowY:'auto', padding:'14px 16px 80px'}}>
        <SectionLabel>Account & Context</SectionLabel>
        <FieldRow label="Account">{account?.Name || '—'}</FieldRow>
        <FieldRow label="Contact">{contact?.Name || '—'}</FieldRow>
        <FieldRow label="Work Order">{wo?.WorkOrderNumber || wo?.Id?.slice(-8) || '—'}</FieldRow>
        <FieldRow label="Originating Opportunity"
                  hint={opportunity ? "The original selling Opportunity that spawned this Work Order. Unchanged by this flow." : "No selling Opportunity linked to this Work Order."}>
          {opportunity?.Name || '—'}
        </FieldRow>
        <FieldRow label="New Field-Service Opportunity"
                  hint="Mobile-captured upsell quotes always create a new Opportunity, separate from the WO's original Opportunity. The new Opp links back to this WO via its Work Order lookup.">
          <em style={{color:SFS_LINK}}>Will be created on accept</em>
        </FieldRow>
        <FieldRow label="Pricebook" hint="From your Service Resource Default Pricebook">
          {pricebook?.Name || '—'}
        </FieldRow>

        <SectionLabel style={{marginTop:18}}>Quote Details</SectionLabel>
        <FieldEdit label="Quote Name" value={quoteName} onChange={setQuoteName}/>
        <FieldEdit label="Expiration Date" value={expirationDate} onChange={setExpirationDate} type="date"/>
      </div>
      <StickyFooter>
        <PrimaryButton onClick={onNext}>Continue → Add Products</PrimaryButton>
      </StickyFooter>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Screen 2 — Product Picker (full-screen)
// ─────────────────────────────────────────────────────────────────────
function ProductPicker({pricebookId, pricebook, onAdd, onDone, lineCount, onBack}){
  const [search, setSearch] = useState('');
  const [openFamily, setOpenFamily] = useState(null); // currently expanded section

  // Pull all PricebookEntry rows for this pricebook + their Product2
  const products = useMemo(() => {
    const pbeRows = ORG().query('PricebookEntry', e => e.Pricebook2Id === pricebookId && e.IsActive) || [];
    const productsById = new Map();
    pbeRows.forEach(e => {
      const p = ORG().get('Product2', e.Product2Id);
      if (p && p.IsActive !== false) {
        productsById.set(p.Id, { ...p, _entryPrice: e.UnitPrice });
      }
    });
    const arr = Array.from(productsById.values());
    if (search.trim()) {
      const s = search.toLowerCase();
      return arr.filter(p =>
        (p.Name||'').toLowerCase().includes(s) ||
        (p.ProductCode||'').toLowerCase().includes(s) ||
        (p.Manufacturer__c||'').toLowerCase().includes(s) ||
        (p.Family||'').toLowerCase().includes(s)
      );
    }
    return arr;
  }, [pricebookId, search]);

  // Group by Family
  const byFamily = useMemo(() => {
    const m = new Map();
    products.forEach(p => {
      const f = p.Family || 'Other';
      if (!m.has(f)) m.set(f, []);
      m.get(f).push(p);
    });
    return Array.from(m.entries()).sort((a,b) => a[0].localeCompare(b[0]));
  }, [products]);

  return (
    <>
      <OrangeHeader title="Add Products" subtitle={pricebook?.Name || ''} onBack={onBack}/>
      <div style={{padding:'10px 14px', background:'#fff', borderBottom:'1px solid '+SFS_DIVIDER}}>
        <input
          type="search"
          placeholder="Search by name, code, or family…"
          value={search}
          onChange={(e)=>setSearch(e.target.value)}
          style={{width:'100%', padding:'10px 12px', fontSize:14, border:'1px solid #c9c7c5', borderRadius:6, boxSizing:'border-box'}}/>
      </div>
      <div style={{flex:1, overflowY:'auto', padding:'4px 0 80px', background:SFS_BG_SOFT}}>
        {byFamily.length === 0 && (
          <div style={{padding:'40px 20px', textAlign:'center', color:SFS_MUTED, fontSize:13}}>
            No products match this search.
          </div>
        )}
        {byFamily.map(([family, plist]) => {
          const expanded = search.trim() ? true : (openFamily === family);
          return (
            <div key={family} style={{background:'#fff', marginBottom:6}}>
              <button
                onClick={() => setOpenFamily(o => o === family ? null : family)}
                style={{display:'flex', alignItems:'center', justifyContent:'space-between', width:'100%', padding:'12px 16px', background:'#fff', border:'none', borderBottom:'1px solid '+SFS_DIVIDER, fontSize:14, fontWeight:600, color:SFS_TEXT, cursor:'pointer'}}>
                <span>{family}</span>
                <span style={{fontSize:11, color:SFS_MUTED, fontWeight:400}}>{plist.length} • {expanded ? '−' : '+'}</span>
              </button>
              {expanded && plist.map(p => (
                <ProductRow key={p.Id} product={p} onAdd={() => onAdd(p, 1)}/>
              ))}
            </div>
          );
        })}
      </div>
      <StickyFooter>
        <PrimaryButton onClick={onDone}>
          Done ({lineCount} {lineCount === 1 ? 'item' : 'items'} added)
        </PrimaryButton>
      </StickyFooter>
    </>
  );
}

function ProductRow({product, onAdd}){
  return (
    <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 16px', borderBottom:'1px solid '+SFS_DIVIDER, cursor:'pointer'}}
         onClick={onAdd}>
      <div style={{flex:1, minWidth:0, paddingRight:10}}>
        <div style={{fontSize:13, fontWeight:500, color:SFS_TEXT, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{product.Name}</div>
        <div style={{fontSize:11, color:SFS_MUTED, marginTop:2}}>
          {product.ProductCode || '—'} • {product.Manufacturer__c || '—'}
        </div>
      </div>
      <div style={{textAlign:'right'}}>
        <div style={{fontSize:13, fontWeight:600, color:SFS_TEXT}}>{USD(product._entryPrice)}</div>
        <div style={{fontSize:11, color:SFS_LINK, marginTop:2}}>+ Add</div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Screen 3 — Line Items list
// ─────────────────────────────────────────────────────────────────────
function LineItemsScreen({lines, onUpdate, onRemove, pricebook, onAddAnother, onNext, onBack}){
  return (
    <>
      <OrangeHeader title="Quote Lines" subtitle={pricebook?.Name || ''} onBack={onBack}/>
      <div style={{flex:1, overflowY:'auto', padding:'8px 0 80px', background:SFS_BG_SOFT}}>
        {lines.length === 0 ? (
          <div style={{padding:'40px 20px', textAlign:'center', color:SFS_MUTED, fontSize:13}}>
            No line items yet. Tap “Add another product” to start.
          </div>
        ) : lines.map(l => (
          <LineItemCard key={l.tmpId} line={l} onUpdate={onUpdate} onRemove={onRemove}/>
        ))}
        <div style={{padding:'10px 16px'}}>
          <button onClick={onAddAnother}
            style={{width:'100%', padding:'12px', background:'#fff', border:'1px dashed '+SFS_LINK, borderRadius:6, color:SFS_LINK, fontSize:13, fontWeight:500, cursor:'pointer'}}>
            + Add another product
          </button>
        </div>
      </div>
      <StickyFooter>
        <PrimaryButton onClick={onNext} disabled={lines.length === 0}>
          Continue → Review Totals
        </PrimaryButton>
      </StickyFooter>
    </>
  );
}

function LineItemCard({line, onUpdate, onRemove}){
  const lineTotal = (Number(line.quantity)||0) * (Number(line.unitPrice)||0);
  return (
    <div style={{background:'#fff', margin:'6px 12px', padding:'12px', borderRadius:8, boxShadow:'0 1px 2px rgba(0,0,0,.05)'}}>
      <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:8}}>
        <div style={{flex:1, paddingRight:8}}>
          <div style={{fontSize:13, fontWeight:600, color:SFS_TEXT}}>{line.productName}</div>
          <div style={{fontSize:11, color:SFS_MUTED, marginTop:2}}>{line.productCode || '—'} • {line.family}</div>
        </div>
        <button onClick={() => onRemove(line.tmpId)}
          style={{background:'transparent', border:'none', color:'#c44d22', fontSize:18, cursor:'pointer', padding:'0 4px'}}>×</button>
      </div>
      <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:8}}>
        <div>
          <div style={{fontSize:10, color:SFS_MUTED, marginBottom:2}}>Qty</div>
          <input type="number" min="1" value={line.quantity}
            onChange={(e)=>onUpdate(line.tmpId, {quantity: parseFloat(e.target.value) || 0})}
            style={{width:'100%', padding:'6px 8px', fontSize:13, border:'1px solid #c9c7c5', borderRadius:4, boxSizing:'border-box'}}/>
        </div>
        <div>
          <div style={{fontSize:10, color:SFS_MUTED, marginBottom:2}}>Unit Price</div>
          <input type="number" min="0" step="0.01" value={line.unitPrice}
            onChange={(e)=>onUpdate(line.tmpId, {unitPrice: parseFloat(e.target.value) || 0})}
            style={{width:'100%', padding:'6px 8px', fontSize:13, border:'1px solid #c9c7c5', borderRadius:4, boxSizing:'border-box'}}/>
        </div>
      </div>
      <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginTop:10, paddingTop:8, borderTop:'1px solid '+SFS_DIVIDER}}>
        <span style={{fontSize:11, color:SFS_MUTED}}>Line Total</span>
        <span style={{fontSize:14, fontWeight:600, color:SFS_TEXT}}>{USD(lineTotal)}</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Screen 4 — Totals
// ─────────────────────────────────────────────────────────────────────
function TotalsScreen({lines, subtotal, grand, onNext, onBack}){
  return (
    <>
      <OrangeHeader title="Review Totals" onBack={onBack}/>
      <div style={{flex:1, overflowY:'auto', padding:'14px 16px 80px', background:SFS_BG_SOFT}}>
        <div style={{background:'#fff', borderRadius:8, padding:'14px 16px', marginBottom:14}}>
          <div style={{display:'flex', justifyContent:'space-between', padding:'6px 0', fontSize:13, color:SFS_TEXT}}>
            <span>Subtotal</span><span style={{fontWeight:500}}>{USD(subtotal)}</span>
          </div>
          <div style={{display:'flex', justifyContent:'space-between', padding:'10px 0 4px', fontSize:16, color:SFS_TEXT, borderTop:'2px solid '+SFS_TEXT, marginTop:6}}>
            <span style={{fontWeight:600}}>Grand Total</span>
            <span style={{fontWeight:700}}>{USD(grand)}</span>
          </div>
          <div style={{fontSize:11, color:SFS_MUTED, marginTop:8, lineHeight:1.4}}>Tax is calculated downstream by Acumatica / Avatax after the quote syncs — not shown here.</div>
        </div>
        <div style={{background:'#fff', borderRadius:8, padding:'12px 16px'}}>
          <div style={{fontSize:11, fontWeight:600, color:SFS_MUTED, textTransform:'uppercase', letterSpacing:0.5, marginBottom:8}}>Lines ({lines.length})</div>
          {lines.map(l => (
            <div key={l.tmpId} style={{display:'flex', justifyContent:'space-between', alignItems:'center', padding:'6px 0', borderBottom:'1px solid '+SFS_DIVIDER, fontSize:12}}>
              <span style={{flex:1, color:SFS_TEXT, paddingRight:8, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{l.quantity}× {l.productName}</span>
              <span style={{fontWeight:500, color:SFS_TEXT}}>{USD(l.quantity * l.unitPrice)}</span>
            </div>
          ))}
        </div>
      </div>
      <StickyFooter>
        <PrimaryButton onClick={onNext}>Continue → Customer Signature</PrimaryButton>
      </StickyFooter>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Screen 5 — Signature
// ─────────────────────────────────────────────────────────────────────
function SignatureScreen({contact, grand, submitting, onCommit, onBack}){
  const canvasRef = useRef(null);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [error, setError] = useState(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef(null);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    // Set canvas size to match displayed size, with 2x dpr for crispness
    const dpr = window.devicePixelRatio || 1;
    c.width = rect.width * dpr;
    c.height = rect.height * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1a1a2e';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, rect.width, rect.height);
  }, []);

  function getPt(e){
    const c = canvasRef.current;
    const rect = c.getBoundingClientRect();
    const x = (e.clientX ?? e.touches?.[0]?.clientX ?? 0) - rect.left;
    const y = (e.clientY ?? e.touches?.[0]?.clientY ?? 0) - rect.top;
    return {x, y};
  }
  function start(e){
    e.preventDefault();
    drawingRef.current = true;
    lastPtRef.current = getPt(e);
  }
  function move(e){
    if (!drawingRef.current) return;
    e.preventDefault();
    const pt = getPt(e);
    const ctx = canvasRef.current.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
    if (!hasStrokes) setHasStrokes(true);
  }
  function end(e){ drawingRef.current = false; }

  function clearSig(){
    const c = canvasRef.current;
    const rect = c.getBoundingClientRect();
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, rect.width, rect.height);
    setHasStrokes(false);
    setError(null);
  }

  function commit(){
    if (!hasStrokes) {
      setError('Signature required to accept the quote.');
      return;
    }
    setError(null);
    const dataUrl = canvasRef.current.toDataURL('image/png');
    onCommit(dataUrl);
  }

  return (
    <>
      <OrangeHeader title="Customer Signature" subtitle={`Total ${USD(grand)}`} onBack={onBack}/>
      <div style={{flex:1, padding:'16px', display:'flex', flexDirection:'column', background:SFS_BG_SOFT}}>
        <div style={{fontSize:12, color:SFS_TEXT, marginBottom:8}}>
          By signing below, <strong>{contact?.Name || 'the customer'}</strong> accepts the quote at <strong>{USD(grand)}</strong>.
        </div>
        <div style={{position:'relative', flex:1, minHeight:280, background:'#fff', border:'1px solid #c9c7c5', borderRadius:6, overflow:'hidden'}}>
          <canvas
            ref={canvasRef}
            style={{width:'100%', height:'100%', display:'block', touchAction:'none', cursor:'crosshair'}}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerLeave={end}
            onPointerCancel={end}/>
          {!hasStrokes && (
            <div style={{position:'absolute', inset:0, display:'flex', alignItems:'center', justifyContent:'center', pointerEvents:'none', color:'#c9c7c5', fontSize:14, fontStyle:'italic'}}>
              Sign here
            </div>
          )}
        </div>
        {error && (
          <div style={{padding:'8px 0', color:'#c44d22', fontSize:12}}>{error}</div>
        )}
        <div style={{display:'flex', gap:10, marginTop:10}}>
          <button onClick={clearSig}
            style={{flex:1, padding:'10px', background:'#fff', border:'1px solid #c9c7c5', borderRadius:6, color:SFS_TEXT, fontSize:13, cursor:'pointer'}}>
            Clear
          </button>
        </div>
      </div>
      <StickyFooter>
        <PrimaryButton onClick={commit} disabled={submitting}>
          {submitting ? 'Saving…' : 'Sign & Accept Quote'}
        </PrimaryButton>
      </StickyFooter>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Screen 6 — Confirmation
// ─────────────────────────────────────────────────────────────────────
function ConfirmationScreen({quoteId, signatureDataUrl, grand, lineCount, onDone}){
  const quote = quoteId ? ORG().get('Quote', quoteId) : null;
  return (
    <>
      <OrangeHeader title="Quote Accepted" hideClose/>
      <div style={{flex:1, overflowY:'auto', padding:'20px 16px 80px', textAlign:'center', background:SFS_BG_SOFT}}>
        <div style={{width:68, height:68, margin:'12px auto 20px', borderRadius:'50%', background:'#5cb85c', display:'flex', alignItems:'center', justifyContent:'center', color:'#fff', fontSize:34, fontWeight:700}}>✓</div>
        <div style={{fontSize:18, fontWeight:600, color:SFS_TEXT, marginBottom:6}}>
          {quote?.QuoteNumber || quote?.Name || 'Quote created'}
        </div>
        <div style={{fontSize:12, color:SFS_MUTED, marginBottom:18}}>
          {lineCount} line {lineCount === 1 ? 'item' : 'items'} • {USD(grand)} • Accepted
        </div>
        {signatureDataUrl && (
          <div style={{background:'#fff', padding:14, borderRadius:8, marginBottom:16, textAlign:'left'}}>
            <div style={{fontSize:11, color:SFS_MUTED, textTransform:'uppercase', letterSpacing:0.5, marginBottom:6}}>Customer Signature</div>
            <img src={signatureDataUrl} alt="Customer signature" style={{width:'100%', maxHeight:160, objectFit:'contain', background:'#fafaf9', borderRadius:4}}/>
            <div style={{fontSize:11, color:SFS_MUTED, marginTop:6}}>Captured {new Date().toLocaleString()}</div>
          </div>
        )}
        <div style={{background:'#fff', padding:14, borderRadius:8, textAlign:'left', fontSize:12, color:SFS_TEXT}}>
          The quote is now linked to the Opportunity and the originating Work Order. The CSR/sales team will see it in the desktop view.
        </div>
      </div>
      <StickyFooter>
        <PrimaryButton onClick={onDone}>Done</PrimaryButton>
      </StickyFooter>
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Shared sub-components
// ─────────────────────────────────────────────────────────────────────
function OrangeHeader({title, subtitle, onBack, onClose, hideClose}){
  return (
    <div style={{background: SFS_ORANGE, color:'#fff', padding:'14px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', minHeight:48}}>
      <div style={{display:'flex', alignItems:'center', gap:10, flex:1, minWidth:0}}>
        {onBack && (
          <button onClick={onBack} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', fontSize:22, padding:0, lineHeight:1}}>‹</button>
        )}
        <div style={{minWidth:0}}>
          <div style={{fontSize:16, fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{title}</div>
          {subtitle && <div style={{fontSize:11, opacity:0.92, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{subtitle}</div>}
        </div>
      </div>
      {!hideClose && onClose && (
        <button onClick={onClose} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', fontSize:18, padding:'0 4px', lineHeight:1}}>×</button>
      )}
    </div>
  );
}

function SectionLabel({children, style}){
  return <div style={{fontSize:10, fontWeight:700, color:SFS_MUTED, textTransform:'uppercase', letterSpacing:0.6, marginTop:4, marginBottom:6, ...(style||{})}}>{children}</div>;
}

function FieldRow({label, children, hint}){
  return (
    <div style={{padding:'8px 0', borderBottom:'1px solid '+SFS_DIVIDER}}>
      <div style={{fontSize:10, color:SFS_MUTED, marginBottom:2}}>{label}</div>
      <div style={{fontSize:13, color:SFS_TEXT}}>{children}</div>
      {hint && <div style={{fontSize:10, color:SFS_MUTED, marginTop:2, fontStyle:'italic'}}>{hint}</div>}
    </div>
  );
}

function FieldEdit({label, value, onChange, type='text'}){
  return (
    <div style={{padding:'8px 0', borderBottom:'1px solid '+SFS_DIVIDER}}>
      <div style={{fontSize:10, color:SFS_MUTED, marginBottom:4}}>{label}</div>
      <input
        type={type}
        value={value}
        onChange={(e)=>onChange(e.target.value)}
        style={{width:'100%', padding:'7px 10px', fontSize:14, color:SFS_TEXT, border:'1px solid #c9c7c5', borderRadius:4, boxSizing:'border-box'}}/>
    </div>
  );
}

function StickyFooter({children}){
  return (
    <div style={{position:'absolute', bottom:0, left:0, right:0, padding:'10px 14px 14px', background:'#fff', borderTop:'1px solid '+SFS_DIVIDER}}>
      {children}
    </div>
  );
}

function PrimaryButton({onClick, disabled, children}){
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        width:'100%', padding:'12px', fontSize:14, fontWeight:600,
        background: disabled ? '#c9c7c5' : SFS_ORANGE,
        color:'#fff', border:'none', borderRadius:6,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.85 : 1,
      }}>
      {children}
    </button>
  );
}

// Register
registerComponent('MobileCreateQuoteFlow', MobileCreateQuoteFlow);

})();
