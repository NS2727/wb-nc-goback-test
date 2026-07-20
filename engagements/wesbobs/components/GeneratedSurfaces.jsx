// @poc-only: LocalStorage-based Generated Surfaces framework. No schema objects.
// C13/SQ-3: non-schema customer-facing artifacts (emails, SMS, maps, invoices) are
// pushed here so they stay re-openable mid-demo. C17 also pushes billing stubs here.
// Registry key: 'wes-generated-surfaces'. Auto-named per pattern:
//   email  → "Reminder Email — KB Homes 1"
//   sms    → "AA SMS — 321 Rutherford Dr"
//   map    → "AA Map — 321 Rutherford Dr"
//   doc    → "Rough-In Invoice — WO-01023"

(function () {

const GS_KEY = 'wes-generated-surfaces';

function gsGetAll() {
  try { return JSON.parse(localStorage.getItem(GS_KEY) || '[]'); } catch(_) { return []; }
}
function gsPush({ type, title, html }) {
  const all = gsGetAll();
  const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2,5), type, title, html, timestamp: new Date().toISOString() };
  all.unshift(entry);
  try { localStorage.setItem(GS_KEY, JSON.stringify(all.slice(0, 20))); } catch(_) {}
  return entry;
}
function gsClear() {
  try { localStorage.removeItem(GS_KEY); } catch(_) {}
}
// Auto-numbered title helper: "Reminder Email — KB Homes" → "Reminder Email — KB Homes 2" etc.
function gsAutoTitle(prefix) {
  const all = gsGetAll();
  const existing = all.filter(s => s.title.startsWith(prefix));
  return existing.length === 0 ? prefix : prefix + ' ' + (existing.length + 1);
}

// Expose globally so C17 + future chunks can push without importing
window.gsPush      = gsPush;
window.gsGetAll    = gsGetAll;
window.gsClear     = gsClear;
window.gsAutoTitle = gsAutoTitle;

// ── En Route surface generator (C13/Q21) ─────────────────────────────────────
// @poc-only: faked customer email/SMS/map. Production = real template engine.
function generateEnRouteSurfaces(sa, wo) {
  const org = ORG ? ORG() : null;
  if (!org) return;
  const acct   = wo?.AccountId ? org.get('Account', wo.AccountId) : null;
  const contact = wo?.ContactId ? org.get('Contact', wo.ContactId) : null;
  const addressParts = [sa?.Street || acct?.BillingStreet, sa?.City || acct?.BillingCity, sa?.State || acct?.BillingState].filter(Boolean);
  const address   = addressParts.join(', ') || 'your location';
  const addrShort = sa?.Street || acct?.BillingCity || 'Site';
  const custName  = contact ? ((contact.FirstName || '') + ' ' + (contact.LastName || '')).trim() || 'there' : 'there';
  const eta       = sa?.SchedStartTime ? new Date(sa.SchedStartTime).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) : 'shortly';
  const now       = new Date();
  const dateStr   = now.toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'});
  const timeStr   = now.toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});

  // ── Email: rendered inside a generic mail-reader chrome (toolbar, sender
  //    row with avatar + "to me", subject, branded letterhead body, reply bar).
  const emailHtml = `<div style="background:#f1f3f4;min-height:100%;font-family:'Helvetica Neue',Arial,sans-serif;color:#202124">
    <div style="background:#fff;border-bottom:1px solid #e3e3e3;padding:11px 16px;display:flex;align-items:center;gap:18px;color:#5f6368;font-size:16px">
      <span>&#8592;</span><span>&#128229;</span><span>&#128450;</span><span>&#9888;</span>
      <span style="margin-left:auto;font-size:13px">1 of 24</span>
    </div>
    <div style="max-width:680px;margin:0 auto;background:#fff">
      <div style="padding:20px 20px 0">
        <div style="font-size:20px;font-weight:500;color:#202124;margin-bottom:16px">Your Bob&#8217;s technician is on the way</div>
        <div style="display:flex;align-items:center;gap:12px">
          <div style="width:40px;height:40px;border-radius:50%;background:#032d60;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:17px;flex-shrink:0">B</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:14px;color:#202124"><strong>Bob&#8217;s Heating &amp; Air Conditioning</strong> <span style="color:#5f6368">&lt;dispatch@bobshvac.com&gt;</span></div>
            <div style="font-size:12px;color:#5f6368">to me &#9662;</div>
          </div>
          <div style="font-size:12px;color:#5f6368;white-space:nowrap">${dateStr}</div>
        </div>
      </div>
      <div style="padding:20px">
        <div style="border:1px solid #e3e3e3;border-radius:8px;overflow:hidden">
          <div style="background:#032d60;color:#fff;padding:18px 24px">
            <div style="font-size:20px;font-weight:700;color:#fff">Bob&#8217;s Heating &amp; Air Conditioning</div>
            <div style="font-size:13px;color:#c2d2e8;margin-top:2px">New Construction Services</div>
          </div>
          <div style="padding:24px;color:#202124;font-size:14px;line-height:1.6">
            <p style="margin:0 0 14px;font-size:16px;color:#202124">Hi ${custName},</p>
            <p style="margin:0 0 14px;color:#202124">Your Bob&#8217;s technician is currently <strong>en route</strong> to:</p>
            <p style="margin:0 0 14px;background:#f1f3f4;padding:12px 14px;border-radius:6px;font-size:15px;color:#202124"><strong>${address}</strong></p>
            <p style="margin:0 0 14px;color:#202124">Estimated arrival: <strong style="color:#c46f0a">${eta}</strong></p>
            <p style="margin:0;color:#202124">If you have questions, reply to this email or call <strong>(555) 555-1234</strong>.</p>
            <hr style="border:none;border-top:1px solid #ecebea;margin:20px 0"/>
            <p style="margin:0;font-size:11px;color:#5f6368;line-height:1.5">&#169; 2026 Bob&#8217;s Heating &amp; Air Conditioning &#183; 14241 NE Woodinville-Duvall Rd, Woodinville, WA &#183; (555) 555-1234<br/>You are receiving this notification because you have a scheduled service appointment.</p>
          </div>
        </div>
      </div>
      <div style="padding:0 20px 28px;display:flex;gap:10px">
        <div style="border:1px solid #d2d5da;border-radius:18px;padding:8px 18px;font-size:14px;color:#202124">&#8617; Reply</div>
        <div style="border:1px solid #d2d5da;border-radius:18px;padding:8px 18px;font-size:14px;color:#202124">&#8618; Forward</div>
      </div>
    </div>
  </div>`;

  // ── SMS: rendered inside messaging-app chrome (contact header, conversation
  //    with an incoming bubble, and a disabled compose bar) so it reads as a
  //    real messages screen rather than a floating bubble.
  const smsText = `Bob's H&AC: Your technician is on the way! ETA ${eta} at ${addrShort}. Questions? Call (555) 555-1234. Reply STOP to opt out.`;
  const smsHtml = `<div style="background:#f5f5f7;min-height:100%;display:flex;flex-direction:column;font-family:'Helvetica Neue',Arial,sans-serif;color:#1a1a1a">
    <div style="background:#f7f7f8;border-bottom:1px solid #d6d6db;padding:10px 14px;display:flex;align-items:center;gap:10px">
      <span style="font-size:24px;color:#0a84ff;line-height:1">&#8249;</span>
      <div style="width:34px;height:34px;border-radius:50%;background:#032d60;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:14px;flex-shrink:0">B</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:14px;font-weight:600;color:#1a1a1a">Bob&#8217;s Heating &amp; Air Conditioning</div>
        <div style="font-size:11px;color:#8a8a8e">(555) 555-1234</div>
      </div>
      <span style="font-size:18px;color:#0a84ff">&#9432;</span>
    </div>
    <div style="flex:1;padding:18px 14px;display:flex;flex-direction:column;gap:6px;min-height:360px">
      <div style="text-align:center;font-size:11px;color:#8a8a8e;margin-bottom:8px">Text Message &#183; ${timeStr}</div>
      <div style="align-self:flex-start;max-width:78%;background:#e9e9eb;color:#1a1a1a;padding:10px 14px;border-radius:18px;border-bottom-left-radius:5px;font-size:15px;line-height:1.45">${smsText}</div>
      <div style="align-self:flex-start;font-size:10px;color:#8a8a8e;margin:2px 0 0 8px">Delivered</div>
    </div>
    <div style="border-top:1px solid #d6d6db;background:#f7f7f8;padding:9px 12px;display:flex;align-items:center;gap:8px">
      <div style="flex:1;border:1px solid #c9c9ce;border-radius:18px;padding:8px 14px;font-size:14px;color:#8a8a8e;background:#fff">Text Message</div>
      <div style="width:32px;height:32px;border-radius:50%;background:#0a84ff;color:#fff;display:flex;align-items:center;justify-content:center;font-size:17px;flex-shrink:0">&#8593;</div>
    </div>
  </div>`;

  // ── Map / ETA: Appointment-Assistant style tracking screen.
  const mapHtml = `<div style="background:#fff;min-height:100%;font-family:'Helvetica Neue',Arial,sans-serif;color:#202124">
    <div style="background:#032d60;color:#fff;padding:14px 18px;display:flex;align-items:center;gap:10px">
      <span style="font-size:18px">&#128205;</span>
      <div style="font-size:16px;font-weight:600;color:#fff">Appointment Assistant</div>
    </div>
    <div style="padding:18px;max-width:560px;margin:0 auto">
      <div style="font-size:13px;color:#5f6368;margin-bottom:4px">Destination</div>
      <div style="font-size:15px;font-weight:600;color:#202124;margin-bottom:14px">${address}</div>
      <div style="background:linear-gradient(135deg,#cfe2ff,#d4edda);height:220px;display:flex;align-items:center;justify-content:center;border-radius:10px;color:#032d60;font-size:14px;border:1px solid #c9c7c5">&#128205; Live route map</div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-top:16px">
        <div>
          <div style="font-size:13px;color:#5f6368">Estimated arrival</div>
          <div style="font-size:22px;font-weight:700;color:#c46f0a">${eta}</div>
        </div>
        <div style="border:1px solid #d2d5da;border-radius:18px;padding:9px 18px;font-size:14px;color:#202124">Track technician</div>
      </div>
    </div>
  </div>`;

  gsPush({ type: 'email', title: gsAutoTitle('Reminder Email \u2014 ' + (acct?.Name || addrShort)), html: emailHtml });
  gsPush({ type: 'sms',   title: gsAutoTitle('AA SMS \u2014 '          + addrShort),                  html: smsHtml });
  gsPush({ type: 'map',   title: gsAutoTitle('AA Map \u2014 '           + addrShort),                  html: mapHtml });
}
window.generateEnRouteSurfaces = generateEnRouteSurfaces;

// ── Generated Surfaces Panel UI ───────────────────────────────────────────────
const TYPE_LABELS = { email: 'Customer Emails', sms: 'Customer SMS', map: 'Appointment-Assistant Map', doc: 'Generated Documents' };
const SFS_ORANGE = '#c46f0a';
const SFS_TEXT   = '#16325c';
const SFS_MUTED  = '#706e6b';
const SFS_DIV    = '#ecebea';

function GeneratedSurfacesPanel({ onClose }) {
  const [surfaces, setSurfaces] = useState(() => gsGetAll());
  const [viewing, setViewing]   = useState(null);

  function refresh() { setSurfaces(gsGetAll()); }

  // Full-screen HTML viewer
  if (viewing) {
    return (
      <div style={{position:'fixed',inset:0,background:'#fff',zIndex:100,display:'flex',flexDirection:'column'}}>
        <div style={{background:SFS_TEXT,color:'#fff',padding:'12px 16px',display:'flex',alignItems:'center',gap:10}}>
          <button onClick={()=>setViewing(null)} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:18}}>&#8592;</button>
          <div style={{flex:1,fontSize:14,fontWeight:500,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{viewing.title}</div>
          <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:18}}>&#10005;</button>
        </div>
        <div style={{flex:1,overflowY:'auto',background:'#f1f3f4'}} dangerouslySetInnerHTML={{__html: viewing.html}} />
        <div style={{padding:'10px 16px',borderTop:'1px solid '+SFS_DIV,fontSize:11,color:SFS_MUTED,textAlign:'center'}}>
          Generated {new Date(viewing.timestamp).toLocaleString()}
        </div>
      </div>
    );
  }

  const sections = [...new Set(surfaces.map(s => s.type))];

  return (
    <div style={{position:'fixed',inset:0,background:'#f3f3f3',zIndex:50,display:'flex',flexDirection:'column'}}>
      {/* Header */}
      <div style={{background:SFS_TEXT,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:10}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:18}}>&#10005;</button>
        <div style={{flex:1,fontSize:16,fontWeight:600}}>⋯ More — Generated Surfaces</div>
        <button onClick={()=>{gsClear();refresh();}} style={{background:'transparent',border:'none',color:'rgba(255,255,255,.6)',cursor:'pointer',fontSize:11}}>Clear</button>
      </div>

      {/* Misc surfaces list (Customer Emails, SMS, Map) */}
      <div style={{flex:1,overflowY:'auto'}}>
        {['email','sms','map'].map(type => {
          const items = surfaces.filter(s => s.type === type);
          return (
            <div key={type} style={{marginBottom:2}}>
              <div style={{padding:'8px 16px',background:'#e0e0e0',fontSize:11,fontWeight:700,color:SFS_TEXT,letterSpacing:'.5px'}}>
                {TYPE_LABELS[type] || type.toUpperCase()}
              </div>
              {items.length === 0 ? (
                <div style={{padding:'12px 16px',fontSize:12,color:SFS_MUTED}}>None generated yet.</div>
              ) : items.map(s => (
                <div key={s.id} style={{display:'flex',alignItems:'center',gap:10,padding:'12px 16px',background:'#fff',borderBottom:'1px solid '+SFS_DIV}}>
                  <div style={{flex:1}}>
                    <div style={{fontSize:13,fontWeight:600,color:SFS_TEXT}}>{s.title}</div>
                    <div style={{fontSize:11,color:SFS_MUTED,marginTop:2}}>{new Date(s.timestamp).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</div>
                  </div>
                  <button onClick={()=>setViewing(s)}
                    style={{padding:'7px 14px',background:SFS_TEXT,color:'#fff',border:'none',borderRadius:4,cursor:'pointer',fontSize:12,fontFamily:'inherit'}}>
                    View
                  </button>
                </div>
              ))}
            </div>
          );
        })}

        {/* All other types (docs from C17 etc.) */}
        {surfaces.filter(s => !['email','sms','map'].includes(s.type)).length > 0 && (
          <div>
            <div style={{padding:'8px 16px',background:'#e0e0e0',fontSize:11,fontWeight:700,color:SFS_TEXT,letterSpacing:'.5px'}}>GENERATED DOCUMENTS</div>
            {surfaces.filter(s => !['email','sms','map'].includes(s.type)).map(s => (
              <div key={s.id} style={{display:'flex',alignItems:'center',gap:10,padding:'12px 16px',background:'#fff',borderBottom:'1px solid '+SFS_DIV}}>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:600,color:SFS_TEXT}}>{s.title}</div>
                  <div style={{fontSize:11,color:SFS_MUTED,marginTop:2}}>{new Date(s.timestamp).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</div>
                </div>
                <button onClick={()=>setViewing(s)}
                  style={{padding:'7px 14px',background:SFS_TEXT,color:'#fff',border:'none',borderRadius:4,cursor:'pointer',fontSize:12,fontFamily:'inherit'}}>
                  View
                </button>
              </div>
            ))}
          </div>
        )}

        {surfaces.length === 0 && (
          <div style={{padding:'48px 24px',textAlign:'center',color:SFS_MUTED}}>
            <div style={{fontSize:32,marginBottom:12}}>🗂️</div>
            <div style={{fontSize:14,fontWeight:600,marginBottom:6}}>No generated surfaces yet</div>
            <div style={{fontSize:12,lineHeight:1.5}}>Use <strong>En Route</strong> to generate customer email, SMS and a map. Use the <strong>Form Titan</strong> button on a Work Order to generate invoices. All will appear here for re-opening.</div>
          </div>
        )}
      </div>
    </div>
  );
}

registerComponent('GeneratedSurfacesPanel', GeneratedSurfacesPanel);

})();
