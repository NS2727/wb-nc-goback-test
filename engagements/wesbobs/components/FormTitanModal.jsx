// @salesforce-equivalent: FormTitan FT-Doc-Gen LWC button + Document Selector modal
// @poc-only: templates are config objects, not schema (DEF-12). FormTitan managed-package
//            can't run in the POC. This is a 1:1 visual recreation per the screenshot
//            provided in subsume/NC POC Pass 2/FormTitan Document Selector screenshot.png.
// C17/SQ-7: Always visible on the WO header — NOT gated behind billing checkboxes.
//           On Generate → creates invoice stub pushed to Generated Surfaces registry (C13).
//           On Send → also updates WO.Paid_Amount__c (faked-inbound from Acumatica, Q29).
(function () {

// ── FormTitan colour token (coral from screenshot) ────────────────────────────
const FT_CORAL  = '#e35f49';
const FT_LIGHT  = '#fdf4f3';
const FT_BORDER = '#e5e5e5';
const FT_TEXT   = '#333333';
const FT_MUTED  = '#5f6368';

// ── Template config (DEF-12: not schema) ─────────────────────────────────────
// @poc-only: in production these come from FormTitan's own template library.
const FT_TEMPLATES = [
  { id: 'rough-in-invoice',   name: 'Rough-In Invoice',   billingField: 'Rough_In_Billing_Amount__c',   pctField: 'Rough_In_Billing_Pct__c'   },
  { id: 'trim-invoice',       name: 'Trim Invoice',       billingField: 'Trim_Billing_Amount__c',       pctField: 'Trim_Billing_Pct__c'       },
  { id: 'retention-invoice',  name: 'Retention Invoice',  billingField: 'Retention_Billing_Amount__c',  pctField: 'Retention_Billing_Pct__c'  },
  { id: 'customer-bid',       name: 'Customer Bid',       billingField: null },
  { id: 'builder-bid',        name: 'Builder Bid',        billingField: null },
];

function usd(v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// ── Main modal component ──────────────────────────────────────────────────────
function FormTitanModal({ record, sobj, id, mode, onClose }) {
  useOrg();
  const wo    = id ? ORG().get('WorkOrder', id) : record;
  const acct  = wo?.AccountId ? ORG().get('Account', wo.AccountId) : null;

  const [checked, setChecked]   = React.useState({});
  const [previewing, setPrev]   = React.useState(null);  // template id being previewed
  const [generated, setGenerated] = React.useState({});  // tplId → true after generate

  // ── WI6: Go-Back preliminary invoice ────────────────────────────────────────
  // Launched from a chargeable go-back WO (mode 'goBackInvoice'). Renders the
  // Garrette / 13704 Peacock Ave builder invoice directly on Bob's letterhead —
  // Builder = Account, Invoice No. = jobsite address, one lump-sum line (the WO
  // Description), Subtotal / Tax (from the WO Jurisdiction rate) / Grand Total —
  // instead of the retail FormTitan template table. Same template also serves
  // the 50% deposit invoice. This is a SEPARATE code path from the retail
  // billing-template flow (which stays untouched below).
  if (mode === 'goBackInvoice') {
    const subtotal = Number(wo?.Subtotal || 0);
    // Drive the tax amount, the grand total and the displayed rate from ONE
    // persisted basis so they can never disagree. Trust the rollup's
    // GoBack_Tax__c (unstamped => 0) rather than recomputing at a hardcoded
    // rate, and derive the label percent from tax/subtotal — so a jurisdiction
    // with no seeded Tax_Rate__c prints "Tax (0%) $0.00" with a footing Grand
    // Total, instead of a phantom 8.1% the total excludes. Clark County (8.1%)
    // still renders 8.1% / $31.10 / $415.10.
    const tax      = Number(wo?.GoBack_Tax__c || 0);
    const grand    = (wo?.GrandTotal != null) ? Number(wo.GrandTotal) : (subtotal + tax);
    const taxRate  = subtotal > 0 ? Math.round((tax / subtotal) * 1000) / 10 : 0;
    // Escape user-controlled strings before interpolating into invoice HTML
    // (rendered via dangerouslySetInnerHTML + document.write, both bypass React).
    const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const woNum    = wo?.WorkOrderNumber || (id || '').slice(-8);
    const builder  = acct?.Name || 'Builder';
    const billTo   = acct ? [acct.BillingStreet, [acct.BillingCity, acct.BillingState].filter(Boolean).join(', '), acct.BillingPostalCode].filter(Boolean).join('  ') : '';
    const invoiceNo = [wo?.Street, [wo?.City, wo?.State].filter(Boolean).join(', '), wo?.PostalCode].filter(Boolean).join(' ');
    const today    = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    const desc     = wo?.Description || 'Chargeable go-back / pickup repair.';

    const invoiceHtml = `<div style="font-family:'Helvetica Neue',Arial,sans-serif;max-width:720px;margin:0 auto;color:#1f2933;background:#fff">
      <div style="border-top:6px solid #b3141c;padding:22px 28px 16px;display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <div style="font-size:22px;font-weight:800;color:#b3141c;letter-spacing:-.3px">Bob's Heating &amp; Air Conditioning</div>
          <div style="font-size:12px;color:#5f6368;margin-top:4px;line-height:1.5">
            1200 W James St, Kent, WA 98032<br/>(253) 448-4004 &nbsp;·&nbsp; bobsheating.com &nbsp;·&nbsp; WA Lic. BOBSHAC12345
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:26px;font-weight:800;color:#1f2933;letter-spacing:1px">INVOICE</div>
          <div style="font-size:12px;color:#5f6368;margin-top:6px">Date: ${today}</div>
          <div style="font-size:12px;color:#5f6368">Work Order: ${woNum}</div>
        </div>
      </div>
      <div style="padding:0 28px 8px;display:flex;justify-content:space-between;gap:24px">
        <div style="flex:1">
          <div style="font-size:10px;font-weight:700;letter-spacing:.8px;color:#8a8f98;text-transform:uppercase;margin-bottom:4px">Bill To</div>
          <div style="font-size:13px;font-weight:700;color:#1f2933">${esc(builder)}</div>
          <div style="font-size:12px;color:#5f6368;line-height:1.5">${esc(billTo)}</div>
        </div>
        <div style="flex:1;text-align:right">
          <div style="font-size:10px;font-weight:700;letter-spacing:.8px;color:#8a8f98;text-transform:uppercase;margin-bottom:4px">Invoice No. (Jobsite)</div>
          <div style="font-size:13px;font-weight:700;color:#1f2933">${esc(invoiceNo)}</div>
        </div>
      </div>
      <div style="padding:16px 28px 4px">
        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <thead>
            <tr style="background:#b3141c;color:#fff">
              <th style="text-align:left;padding:9px 12px;font-weight:600">Description</th>
              <th style="text-align:right;padding:9px 12px;font-weight:600;width:130px">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr style="border-bottom:1px solid #e5e7eb">
              <td style="padding:12px;color:#1f2933;line-height:1.5">${esc(desc)}</td>
              <td style="padding:12px;text-align:right;color:#1f2933">${usd(subtotal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style="padding:4px 28px 24px;display:flex;justify-content:flex-end">
        <table style="width:280px;border-collapse:collapse;font-size:13px">
          <tr><td style="padding:6px 12px;color:#5f6368">Subtotal</td><td style="padding:6px 12px;text-align:right;color:#1f2933">${usd(subtotal)}</td></tr>
          <tr><td style="padding:6px 12px;color:#5f6368">Tax (${taxRate}%)</td><td style="padding:6px 12px;text-align:right;color:#1f2933">${usd(tax)}</td></tr>
          <tr style="border-top:2px solid #1f2933"><td style="padding:9px 12px;font-weight:800;color:#1f2933">Grand Total</td><td style="padding:9px 12px;text-align:right;font-weight:800;font-size:16px;color:#b3141c">${usd(grand)}</td></tr>
        </table>
      </div>
      <div style="padding:14px 28px;background:#f7f8fa;border-top:1px solid #e5e7eb;font-size:11px;color:#8a8f98;line-height:1.6">
        Preliminary invoice — chargeable go-back on active new construction. Remit per builder PO terms. Questions: (253) 448-4004.
      </div>
    </div>`;

    const saveInvoice = () => {
      if (typeof window.gsPush === 'function') {
        window.gsPush({ type: 'doc', title: `Go-Back Invoice — ${invoiceNo || woNum}`, html: invoiceHtml });
      }
      pushToast({ msg: 'Invoice generated — saved to Generated Surfaces (⋯ More).', kind: 'success' });
    };
    const printInvoice = () => {
      try {
        const w = window.open('', '_blank');
        if (w) { w.document.write(invoiceHtml); w.document.close(); w.focus(); w.print(); }
      } catch (_) { /* popup blocked — the on-screen preview is the deliverable */ }
    };

    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
           onMouseDown={e => { if (e.target === e.currentTarget) onClose && onClose(); }}>
        <div style={{ width: 'min(780px,96vw)', maxHeight: '92vh', background: '#fff', borderRadius: 10, overflow: 'hidden', boxShadow: '0 8px 32px rgba(0,0,0,.18)', display: 'flex', flexDirection: 'column' }}>
          <div style={{ background: '#b3141c', color: '#fff', padding: '14px 22px', display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 15, fontWeight: 700 }}>Go-Back Invoice</span>
            <span style={{ fontSize: 12, opacity: .85 }}>{woNum}</span>
            <button onClick={() => onClose && onClose()} style={{ marginLeft: 'auto', background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', fontSize: 22, lineHeight: 1 }}>&times;</button>
          </div>
          <div style={{ padding: 20, overflowY: 'auto', background: '#eef0f3' }}>
            <div style={{ background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,.12)' }} dangerouslySetInnerHTML={{ __html: invoiceHtml }} />
          </div>
          <div style={{ display: 'flex', gap: 10, padding: '12px 20px', borderTop: '1px solid #e5e7eb', background: '#fff', justifyContent: 'flex-end' }}>
            <button className="btn-secondary" onClick={() => onClose && onClose()}>Close</button>
            <button className="btn-secondary" onClick={printInvoice}>Print</button>
            <button className="btn-primary" onClick={saveInvoice}>Save to Generated Surfaces</button>
          </div>
        </div>
      </div>
    );
  }

  function toggleCheck(tplId) {
    setChecked(c => ({ ...c, [tplId]: !c[tplId] }));
  }

  function billingAmount(tpl) {
    if (!wo || !tpl.billingField) return null;
    return Number(wo[tpl.billingField] || 0);
  }

  function generate(tpl) {
    const amt = billingAmount(tpl);
    const woNum = wo?.WorkOrderNumber || (id || '').slice(-8);
    const builder = acct?.Name || 'Builder';
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const fakePayLink = `https://acumatica.bobbsheating.com/pay/${woNum}-${tpl.id}?token=poc${Date.now().toString(36)}`;

    const html = `<div style="font-family:Arial,sans-serif;max-width:700px;margin:0 auto;padding:24px">
      <div style="background:#e35f49;color:#fff;padding:16px 20px;border-radius:6px 6px 0 0;display:flex;align-items:center;gap:12px">
        <span style="font-size:18px;font-weight:700">&lt;&gt;</span>
        <span style="font-size:16px;font-weight:600">TITAN | Document Generation</span>
      </div>
      <div style="border:1px solid #e5e5e5;border-top:none;padding:24px;background:#fff;border-radius:0 0 6px 6px">
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr style="background:#f8f8f8">
            <td style="padding:10px 14px;font-weight:700;color:#333">Invoice Type</td>
            <td style="padding:10px 14px;font-weight:700;color:#333">${tpl.name}</td>
          </tr>
          <tr><td style="padding:8px 14px;color:#5f6368">Work Order</td><td style="padding:8px 14px">${woNum}</td></tr>
          <tr><td style="padding:8px 14px;color:#5f6368">Builder</td><td style="padding:8px 14px">${builder}</td></tr>
          <tr><td style="padding:8px 14px;color:#5f6368">Date</td><td style="padding:8px 14px">${today}</td></tr>
          ${amt != null ? `<tr><td style="padding:8px 14px;color:#5f6368">Invoice Amount</td>
            <td style="padding:8px 14px;font-size:18px;font-weight:700;color:#1a6e3c">${usd(amt)}</td></tr>` : ''}
        </table>
        ${amt != null ? `<div style="margin-top:20px;padding:14px;background:#f4f9f6;border:1px solid #b9e0a4;border-radius:6px">
          <div style="font-size:13px;color:#5f6368;margin-bottom:6px">Acumatica Pay Link</div>
          <a href="${fakePayLink}" style="color:#1a6e3c;font-size:13px;word-break:break-all">${fakePayLink}</a>
        </div>` : ''}
      </div>
    </div>`;

    // Push to Generated Surfaces (C13)
    if (typeof window.gsPush === 'function') {
      const title = `${tpl.name} \u2014 ${woNum}`;
      window.gsPush({ type: 'doc', title, html });
    }

    setGenerated(g => ({ ...g, [tpl.id]: true }));
    pushToast({ msg: `${tpl.name} generated \u2014 view in \u22ef More.`, kind: 'success' });
    return { html, fakePayLink, amt };
  }

  function send(tpl) {
    const { amt } = generate(tpl);
    // C17/Q29: faked-inbound Paid_Amount__c update from "Acumatica payment confirmation"
    if (wo && amt != null && amt > 0) {
      const currentPaid = Number(wo.Paid_Amount__c || 0);
      try { ORG().update('WorkOrder', id || wo.Id, { Paid_Amount__c: Math.round((currentPaid + amt) * 100) / 100 }); }
      catch(_) {}
    }
    pushToast({ msg: `${tpl.name} sent. Payment recorded on the Work Order.`, kind: 'success' });
  }

  if (previewing) {
    const tpl = FT_TEMPLATES.find(t => t.id === previewing);
    const amt = billingAmount(tpl);
    return (
      <div style={{position:'fixed',inset:0,zIndex:9500,background:'rgba(0,0,0,.45)',display:'flex',alignItems:'center',justifyContent:'center'}}
           onMouseDown={e=>{ if(e.target===e.currentTarget) setPrev(null); }}>
        <div style={{width:'min(680px,94vw)',maxHeight:'88vh',background:'#fff',borderRadius:10,overflow:'auto'}}>
          <div style={{background:FT_CORAL,color:'#fff',padding:'14px 20px',display:'flex',alignItems:'center',gap:10,borderRadius:'10px 10px 0 0'}}>
            <span style={{fontSize:18,fontWeight:700}}>&lt;&gt;</span>
            <span style={{fontWeight:600}}>Preview \u2014 {tpl?.name}</span>
            <button onClick={()=>setPrev(null)} style={{marginLeft:'auto',background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:20}}>&times;</button>
          </div>
          <div style={{padding:20}}>
            <div dangerouslySetInnerHTML={{__html: `<div style="font-family:Arial,sans-serif">
              <h3>${tpl?.name} Preview</h3>
              <p>Work Order: ${wo?.WorkOrderNumber || id?.slice(-8)}</p>
              <p>Builder: ${acct?.Name || '\u2014'}</p>
              ${amt != null ? `<p style="font-size:20px;font-weight:700;color:#1a6e3c">Amount: ${usd(amt)}</p>` : ''}
              <p style="color:#a0a0a0;font-size:11px">Preview — generated document.</p>
            </div>`}} />
            <div style={{display:'flex',gap:10,marginTop:16}}>
              <button className="btn" onClick={()=>setPrev(null)}>Close</button>
              <button className="btn primary" style={{background:FT_CORAL,borderColor:FT_CORAL}} onClick={()=>{ send(tpl); setPrev(null); }}>Send</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{position:'fixed',inset:0,zIndex:9500,background:'rgba(0,0,0,.45)',display:'flex',alignItems:'center',justifyContent:'center'}}
         onMouseDown={e=>{ if(e.target===e.currentTarget) onClose && onClose(); }}>
      <div style={{width:'min(700px,96vw)',background:'#fff',borderRadius:10,overflow:'hidden',boxShadow:'0 8px 32px rgba(0,0,0,.18)'}}>
        {/* Coral header — matches screenshot exactly */}
        <div style={{background:FT_CORAL,color:'#fff',padding:'16px 22px',display:'flex',alignItems:'center',gap:12}}>
          <span style={{fontSize:22,fontWeight:800,letterSpacing:'-1px'}}>&lt;&gt;</span>
          <span style={{borderLeft:'1px solid rgba(255,255,255,.4)',paddingLeft:12,fontSize:16,fontWeight:600,letterSpacing:'.01em'}}>
            TITAN &nbsp;|&nbsp; Document Generation
          </span>
          <button onClick={()=>onClose&&onClose()} style={{marginLeft:'auto',background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:22,lineHeight:1}}>&times;</button>
        </div>

        {/* Body */}
        <div style={{padding:'16px 22px 22px',background:'#fff'}}>
          {/* Subtitle + Help */}
          <div style={{display:'flex',alignItems:'baseline',justifyContent:'space-between',marginBottom:14}}>
            <span style={{fontSize:13,color:FT_MUTED}}>Choose a template or select a few to perform a bulk operation.</span>
            <a style={{fontSize:13,color:FT_CORAL,cursor:'pointer',textDecoration:'none',fontWeight:600}} onClick={()=>pushToast({msg:'FormTitan Help — opens app.titandxp.com in production.',kind:'info'})}>Help</a>
          </div>

          {/* Template table */}
          <table style={{width:'100%',borderCollapse:'collapse',border:'1px solid '+FT_BORDER,borderRadius:6,overflow:'hidden',fontSize:13}}>
            <thead>
              <tr style={{background:'#fafafa',borderBottom:'1px solid '+FT_BORDER}}>
                <th style={{width:38,padding:'9px 12px',textAlign:'center'}}></th>
                <th style={{padding:'9px 12px',textAlign:'left',fontWeight:600,color:FT_TEXT}}>Template name</th>
                <th style={{width:120,padding:'9px 12px'}}></th>
              </tr>
            </thead>
            <tbody>
              {FT_TEMPLATES.map((tpl, i) => {
                const amt = billingAmount(tpl);
                const isChecked = !!checked[tpl.id];
                const isDone = !!generated[tpl.id];
                return (
                  <tr key={tpl.id} style={{borderBottom: i < FT_TEMPLATES.length-1 ? '1px solid '+FT_BORDER : 'none',
                    background: isChecked ? FT_LIGHT : '#fff'}}>
                    <td style={{padding:'10px 12px',textAlign:'center'}}>
                      <input type="checkbox" checked={isChecked} onChange={()=>toggleCheck(tpl.id)} style={{width:16,height:16,cursor:'pointer'}} />
                    </td>
                    <td style={{padding:'10px 12px',color:FT_TEXT}}>
                      <div style={{fontWeight: isChecked?600:400}}>{tpl.name}</div>
                      {amt != null && <div style={{fontSize:11,color:FT_MUTED,marginTop:2}}>Amount: {usd(amt)}</div>}
                      {isDone && <span style={{fontSize:10,fontWeight:700,color:'#1a6e3c',marginLeft:4}}>\u2713 Generated</span>}
                    </td>
                    <td style={{padding:'10px 12px'}}>
                      <div style={{display:'flex',alignItems:'center',justifyContent:'flex-end',gap:10}}>
                        {/* Preview icon */}
                        <button onClick={()=>setPrev(tpl.id)} title="Preview"
                          style={{background:'transparent',border:'none',cursor:'pointer',color:FT_MUTED,padding:'2px 4px',borderRadius:4,display:'flex',alignItems:'center'}}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                        </button>
                        {/* Edit icon */}
                        <button title="Edit" onClick={()=>pushToast({msg:'Edit template — opens FormTitan editor in production. @poc-only stub.',kind:'info'})}
                          style={{background:'transparent',border:'none',cursor:'pointer',color:FT_MUTED,padding:'2px 4px',borderRadius:4,display:'flex',alignItems:'center'}}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                        </button>
                        {/* Send icon */}
                        <button title="Generate & Send" onClick={()=>send(tpl)}
                          style={{background:'transparent',border:'none',cursor:'pointer',color:FT_CORAL,padding:'2px 4px',borderRadius:4,display:'flex',alignItems:'center'}}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                        </button>
                        {/* Overflow icon */}
                        <button title="More" onClick={()=>pushToast({msg:'More options — available in production FormTitan.',kind:'info'})}
                          style={{background:'transparent',border:'none',cursor:'pointer',color:FT_MUTED,padding:'2px 4px',borderRadius:4,fontSize:18,lineHeight:1,fontWeight:700}}>
                          \u22ee
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Bulk action row */}
          {Object.values(checked).some(Boolean) && (
            <div style={{marginTop:12,display:'flex',gap:8,alignItems:'center'}}>
              <span style={{fontSize:12,color:FT_MUTED}}>{Object.values(checked).filter(Boolean).length} selected</span>
              <button className="btn btn-sm" style={{background:FT_CORAL,borderColor:FT_CORAL,color:'#fff'}}
                onClick={()=>{
                  FT_TEMPLATES.filter(t=>checked[t.id]).forEach(t=>send(t));
                  setChecked({});
                }}>
                Generate &amp; Send Selected
              </button>
            </div>
          )}

          <div style={{marginTop:14,fontSize:11,color:'#b0b0b0',fontStyle:'italic'}}>
            Generated documents are saved and re-openable from ⋯ More.
          </div>
        </div>
      </div>
    </div>
  );
}

registerComponent('FormTitanModal', FormTitanModal);

})();
