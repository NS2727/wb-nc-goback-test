/* ============================================================
   PdfPreviewModal — Quote PDF preview, brand-resolved.
   Rendered as a quick-action modal launched from the Quote record
   page. WiredRecordPage passes {quoteId, onClose}; this component
   resolves the quote, opportunity, and line items internally.

   T8.K.G — PDF content sections (Job Scope, Options, Exclusions,
   Disclaimers) are now driven by Quote schema fields with per-brand
   demo-text fallback. Blank fields render polished brand-specific
   placeholder text so demos can move fast without filling four
   LongTextAreas.

   Source of demo text: engagements/wesbobs/seed-content/pdf-demo-text.json
   (mirrored inline below as DEMO_PDF_TEXT for sync rendering).
   ============================================================ */

// Per-brand fallback text. Mirrors engagements/wesbobs/seed-content/pdf-demo-text.json.
// Inline for sync rendering (no fetch + async dance in the modal). Build-phase
// conversion target: per-brand Custom Metadata Type rows (PDF_Default_Text__mdt).
const DEMO_PDF_TEXT = {
  wes: {
    jobScope: "Washington Electric Services will furnish and install all heating, cooling, and ventilation equipment specified in the line items above. Scope includes equipment delivery to the job site, refrigerant line set installation, electrical connections to the equipment disconnect, condensate routing, thermostat installation and programming, system commissioning and startup, and final walk-through with the homeowner. All work performed by licensed and bonded technicians in accordance with Washington State electrical and mechanical codes.",
    options: "Optional upgrades available at additional cost:\n  • Heat pump water heater upgrade — replace electric tank with hybrid unit, qualifying for SnoPUD/PSE rebate.\n  • Whole-home ERV — Broan or Panasonic, $1,800–$2,400 installed depending on duct routing.\n  • Bath fan upgrade package — ENERGY STAR replacements for existing fans, $250 per fan installed.\n  • Filter upgrade to MERV-13 — improves IAQ, $85/yr replacement cost.\n  • Smart thermostat upgrade — ecobee Premium or Honeywell T10 Pro, $400 installed.",
    exclusions: "This quote does NOT include:\n  • Electrical panel upgrade or service entrance modifications.\n  • Drywall patching or paint touch-up where equipment is removed/relocated.\n  • Permit fees beyond the standard mechanical permit (specialty permits billed separately).\n  • Lead/asbestos abatement on pre-1978 properties (testing recommended; quoted separately if required).\n  • Removal/disposal of homeowner-supplied equipment not part of this installation.\n  • Roof penetration work beyond what's needed for new equipment (re-roofing not covered).",
    disclaimers: "Quote valid for 30 days from the Bid Date listed above. Pricing subject to change based on equipment availability and supplier costs. Installation timeline contingent on equipment delivery and permit issuance. Final invoice may include adjustments for actual job-site conditions discovered during install (concealed wiring, undersized ductwork, etc.). All equipment carries the manufacturer's standard warranty plus Washington Electric Services' 2-year labor warranty. Lien rights apply per Washington RCW 60.04. Customer signature on this quote authorizes Washington Electric Services to schedule and perform the work described.",
  },
  bobs: {
    jobScope: "Bob's Heating & Air Conditioning will furnish and install the heating, cooling, and indoor air quality equipment described in the line items above. Our scope of work includes site protection, equipment delivery and setup, all refrigerant and electrical connections, condensate management, thermostat installation, startup commissioning per ACCA Quality Installation standards, and a complete homeowner walk-through. Every job is performed by NATE-certified technicians and backed by Bob's Comfort Guarantee.",
    options: "Additional comfort upgrades available:\n  • Whole-home humidification — Aprilaire 600, $1,200 installed.\n  • UV light sanitization — RGF REME HALO whole-home unit, $895 installed.\n  • Zoning conversion — 2-zone or 3-zone system with motorized dampers, starting at $2,400.\n  • Indoor air quality bundle — MERV-13 media filter + UV light + smart thermostat package, $1,495.\n  • Extended labor warranty — extend the 2-year labor warranty to 5 or 10 years, see attached pricing sheet.",
    exclusions: "Not included in this quote:\n  • Electrical service panel upgrades or sub-panel installation.\n  • Drywall, paint, flooring, or finish carpentry repairs.\n  • Gas piping beyond the equipment shut-off valve (new gas runs quoted separately).\n  • Asbestos or lead abatement (pre-1980 homes — testing available on request).\n  • Removal of equipment not specified in this quote.\n  • After-hours, weekend, or holiday installation premiums (unless explicitly noted).",
    disclaimers: "This quote is valid for 30 days from the Bid Date listed above. Equipment pricing is subject to manufacturer availability and may be adjusted for verified cost increases. Project schedule is contingent on equipment lead times and permit approval. Bob's Heating & Air Conditioning stands behind every installation with our Comfort Guarantee: if you're not satisfied within the first year, we'll make it right. All equipment carries the manufacturer's parts warranty; Bob's provides a 2-year labor warranty on workmanship. Customer signature below authorizes Bob's Heating & Air Conditioning to perform the scope of work described.",
  },
};

function PdfPreviewModal({quoteId, onClose}){
  useOrg();
  const quote = org.get('Quote', quoteId);
  if(!quote) return null;
  const opp   = quote.OpportunityId ? org.get('Opportunity', quote.OpportunityId) : null;
  const lines = org.list('QuoteLineItem', l => l.QuoteId === quoteId);
  const acc   = opp?.AccountId ? org.get('Account', opp.AccountId) : null;
  const isProduction = (quote.Quote_Type__c || '').startsWith('Production');

  // T8.K.G — Brand resolution + per-field demo-text fallback.
  // Quote.Brand__c drives template/letterhead selection; per-field
  // fallback kicks in when the LongTextArea is blank.
  const brandKey = (quote.Brand__c === 'WES') ? 'wes' : 'bobs';
  const resolveContent = (fieldValue, demoKey) => {
    const v = (fieldValue == null) ? '' : String(fieldValue).trim();
    if (v) return v;
    return DEMO_PDF_TEXT[brandKey]?.[demoKey] || '';
  };
  const pdfJobScope   = resolveContent(quote.Job_Scope_Details__c, 'jobScope');
  const pdfOptions    = resolveContent(quote.Options_Available__c, 'options');
  const pdfExclusions = resolveContent(quote.Exclusions__c,        'exclusions');
  const pdfDisclaimers= resolveContent(quote.Disclaimers__c,       'disclaimers');

  // T8.K.G — Brand letterhead. Real TitanDocs ships separate templates per
  // brand; this is the POC representation.
  const brandHeader = (brandKey === 'wes')
    ? {
        company:  'Washington Electric Services',
        tagline:  'Heating · Cooling · Electrical — Serving Washington since 1972',
        addr1:    '8316 122nd Avenue NE',
        addr2:    'Kirkland, WA 98033',
        phoneLine:'(425) 821-1900 · wes-inc.com',
        license:  'WA Lic# WASHIEC141RM',
        primary:  '#0b4ea6',
        primaryDark: '#073a7d',
        templateLabel: 'wes_bid_template_v1',
        logo: '../assets/WES_WhiteBg_FullNameAndLogo_Widescreen.png',
      }
    : {
        company:  "Bob's Heating & Air Conditioning",
        tagline:  "A Bob's Heating Company — Serving the Puget Sound since 1946",
        addr1:    '18030 67th Avenue NE',
        addr2:    'Kenmore, WA 98028',
        phoneLine:'(425) 483-2251 · bobsheating.com',
        license:  'WA Lic# BOBSHHC945RM',
        primary:  '#c00',
        primaryDark: '#800',
        templateLabel: 'bobs_bid_template_v1',
        logo: '../assets/BobsLogo-White.webp',
      };

  // For Production quotes, each QLI maps 1:1 to an OFP via Source_OFP__c.
  // For Custom/Retrofit there is no OFP — render a single-row "Custom Scope" matrix.
  const matrixRows = (() => {
    if(!isProduction) return [];
    const ofpIds = Array.from(new Set(lines.map(l => l.Source_OFP__c).filter(Boolean)));
    return ofpIds.map(id => {
      const ofp = org.get('Opportunity_Floor_Plan__c', id);
      const row = resolveOfpMatrixRow(ofp);
      const qli = lines.find(l => l.Source_OFP__c === id);
      return {ofp, row, qli};
    });
  })();

  const today = new Date(opp?.CloseDate || Date.now());
  const todayLabel = today.toLocaleDateString('en-US', {year:'numeric', month:'long', day:'numeric'});
  const accName = acc?.Name || 'Builder';
  const contactName = (() => {
    if(!acc) return 'Doug Quinn';
    const contacts = org.list('Contact', c => c.AccountId === acc.Id);
    return contacts[0]?.Name || 'Doug Quinn';
  })();
  const contactTitle = 'VP of Purchasing';
  const projectName = opp?.Name || 'New Construction';
  const projectPlat = opp?.Plat__c || 'TBD';
  const codeYear = opp?.Code_Year__c || '2021';
  const version = quote.Version__c || 1;

  const bidsInclude = [
    'All equipment sized and priced per plan per 2021 Washington State Energy Code.',
    'Bryant heat pumps and air handlers with factory 10-year parts warranty.',
    'Rinnai tankless gas water heater, 12-year heat exchanger warranty.',
    'Electric strip heat as supplemental per plan.',
    'High-efficiency ECM blower motor on all air handlers.',
    'Honeywell T6 Pro 7-day programmable thermostat (Wi-Fi model available — see Options).',
    'Sheet metal supply and return trunk lines, fabricated in Bothell shop, plans-reviewed.',
    'Flexible supply runs sized to room CFM; all boots sealed with mastic per Section 403.3.2.',
    'Return air pathways — transfer grilles or jumper ducts per plan (see matrix).',
    'Refrigerant line sets, condensate drain piping with primary + safety float switch.',
    'Electrical whip/disconnect at outdoor unit (240V 30A or 40A per model).',
    'Manual J load calculation and Manual D duct design on file.',
    'Third-party duct leakage test ≤4 CFM25 per 100 sq ft conditioned floor area.',
    'WA L&I mechanical permit and King/Snohomish County inspection coordination.',
    'Start-up, charge verification, airflow measurement, commissioning report.',
    'Homeowner walk-through at final, operation and filter-change orientation.',
    'Bob\'s 2-year workmanship and labor warranty on all installed components.',
    '1-year post-close BNC (Builder New Construction) service response commitment.',
  ];
  const notes = [
    'Pricing is per-lot, firm through the quote expiration date below. Multiply by PO lot count at release.',
    'Equipment allocation assumes plan mix matches the lot schedule shared with Cirrius/WES on the kickoff call.',
    'Installation schedule is keyed off builder\'s framing/drywall milestones. 48-hour trim notice requested.',
    'Any plan revision after PO release will be re-priced as a change order against this baseline.',
    'Homeowner upgrades (HEPA, UV, zoning) are billed to the homeowner directly at current retail.',
    'Energy code variance: any change to Section R403 adopted by the jurisdiction may adjust equipment scope.',
    'Rebate filings (PSE, Snohomish PUD) are prepared by WES at no cost when invoice remains on the project.',
  ];
  const options = [
    {label:'Upgrade to Honeywell T10 Pro Wi-Fi thermostat (replaces base T6)', price:185},
    {label:'Sealed-combustion direct-vent fireplace rough-in and termination', price:640},
    {label:'iWave-R whole-home air purifier (needlepoint bipolar ionization)', price:395},
    {label:'ERV (energy recovery ventilator) per IMC Section 403 — ducted', price:1850},
    {label:'Two-zone damper system with panel and stat on second floor', price:1495},
    {label:'EV charger circuit rough-in to garage (60A 240V feeder, no receptacle)', price:320},
  ];
  const exclusions = [
    'Gas service from meter to appliance (coordinate with builder\'s plumber/gas fitter).',
    'Electrical service, panel work, and circuit runs other than HVAC equipment whips.',
    'Insulation, drywall patching, painting, or finish carpentry around ductwork.',
    'Roof penetrations, flashings, and roofing warranty reinstatement (by roofer).',
    'Commissioning of third-party smart-home platforms; ductless mini-split retrofits.',
  ];
  const matrixTotal = matrixRows.reduce((s, r) => s + (r.qli?.TotalPrice || r.ofp?.Total_Per_Lot__c || 0), 0);

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()} style={{maxWidth:960}}>
        <div className="modal-head">
          <div style={{width:24,height:24,background:'#ba0517',color:'#fff',borderRadius:4,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,fontWeight:700}}>PDF</div>
          <span className="title">Quote PDF Preview — {quote.QuoteNumber} v{version}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body" style={{background:'#ecebea',padding:20}}>
          <div style={{background:'#fff',maxWidth:850,margin:'0 auto',padding:'36px 44px',boxShadow:'0 2px 8px rgba(0,0,0,.15)',fontFamily:'Georgia, "Times New Roman", serif',color:'#1a1a1a',fontSize:11.5,lineHeight:1.45}}>
            {/* ============ Letterhead (brand-resolved per Brand__c) ============ */}
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',borderBottom:`2px solid ${brandHeader.primary}`,paddingBottom:14,marginBottom:18}}>
              <div>
                {brandHeader.logo && <img src={brandHeader.logo} alt={brandHeader.company} style={{height:48,display:'block',marginBottom:6}} />}
                <div style={{fontSize:26,fontWeight:700,color:brandHeader.primary,letterSpacing:0.5,fontFamily:'Georgia,serif'}}>{brandHeader.company}</div>
                <div style={{fontSize:11,color:'#333',marginTop:2,fontStyle:'italic'}}>{brandHeader.tagline}</div>
              </div>
              <div style={{textAlign:'right',fontSize:10,color:'#333',lineHeight:1.55}}>
                <div>{brandHeader.addr1}</div>
                <div>{brandHeader.addr2}</div>
                <div>{brandHeader.phoneLine}</div>
                <div>{brandHeader.license}</div>
                <div style={{marginTop:4,fontSize:9,color:'#888'}}>Template: {brandHeader.templateLabel}</div>
              </div>
            </div>

            {/* ============ Date + Address block ============ */}
            <div style={{marginBottom:14}}>
              <div>{todayLabel}</div>
            </div>
            <div style={{marginBottom:14,lineHeight:1.4}}>
              <div>{contactName}, {contactTitle}</div>
              <div>{accName}</div>
              {acc?.BillingStreet && <div>{acc.BillingStreet}</div>}
              <div>{[acc?.BillingCity, acc?.BillingState, acc?.BillingPostalCode].filter(Boolean).join(', ')}</div>
            </div>
            <div style={{marginBottom:14}}>
              <strong>Re:</strong> {projectName} — Plat {projectPlat} — Heating &amp; Air Conditioning Bid ({codeYear} WSEC)
              <div style={{fontSize:10,color:'#666'}}>Bid # {quote.QuoteNumber} · Revision {version} · Expires {fmtDate(quote.ExpirationDate)}</div>
            </div>

            {/* ============ Salutation + Intro ============ */}
            <div style={{marginBottom:10}}>Dear {contactName.split(' ')[0]},</div>
            <div style={{marginBottom:14,textAlign:'justify'}}>
              Thank you for the opportunity to bid the heating and cooling systems for your {projectName} project.
              Based on the plan set you provided, our Manual J / Manual D calculations on file, and the {codeYear}
              Washington State Energy Code, the pricing below represents our turnkey installed cost per floor plan,
              inclusive of equipment, sheet-metal, refrigerant, electrical rough-in at the outdoor unit, commissioning,
              and Bob's 2-year labor warranty. Multiply the per-lot price by your released lot count at PO. Pricing is
              firm through the expiration date shown above.
            </div>

            {/* ============ Matrix ============ */}
            {isProduction && matrixRows.length > 0 && (<>
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13}}>Equipment Schedule by Floor Plan</div>
              <table style={{width:'100%',borderCollapse:'collapse',fontSize:10.5,marginBottom:14,border:'1px solid #333'}}>
                <thead>
                  <tr style={{background:'#c00',color:'#fff'}}>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Plan</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Revised</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Outdoor Unit</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Coil</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Air-Handler</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Furnace</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Strip-Heat</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Indoor Heads</th>
                    <th style={{textAlign:'center',padding:'5px 6px',border:'1px solid #800'}}>Sup/Ret</th>
                    <th style={{textAlign:'center',padding:'5px 6px',border:'1px solid #800'}}>RVSX50</th>
                    <th style={{textAlign:'center',padding:'5px 6px',border:'1px solid #800'}}>Jumper</th>
                    <th style={{textAlign:'right',padding:'5px 6px',border:'1px solid #800'}}>Price / Lot</th>
                  </tr>
                </thead>
                <tbody>
                  {matrixRows.map(({ofp, row, qli}, i) => (
                    <tr key={i} style={{background: i % 2 ? '#fafafa' : '#fff'}}>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontWeight:600}}>{ofp?.Plan_Number__c || ofp?.Name || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc'}}>{ofp?.LastModifiedDate ? String(ofp.LastModifiedDate).slice(0,10) : '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontFamily:'monospace',fontSize:10}}>{row?.outdoor?.ProductCode || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontFamily:'monospace',fontSize:10}}>{row?.coil?.ProductCode || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontFamily:'monospace',fontSize:10}}>{row?.airHandler?.ProductCode || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontFamily:'monospace',fontSize:10}}>{row?.furnace?.ProductCode || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontFamily:'monospace',fontSize:10}}>{row?.stripHeat?.ProductCode || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',fontFamily:'monospace',fontSize:10}}>{row?.heads && row.heads.length ? row.heads.map(h=>h.ProductCode).join(' · ') : '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',textAlign:'center'}}>{ofp?.Supply_Return_Ratio__c || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',textAlign:'center'}}>{ofp?.RVSX50_Count__c || 0}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',textAlign:'center'}}>{ofp?.Jumper_Duct_Count__c || 0}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',textAlign:'right',fontWeight:600}}>{USD(qli?.TotalPrice || ofp?.Total_Per_Lot__c || 0)}</td>
                    </tr>
                  ))}
                  <tr style={{background:'#f3f3f3'}}>
                    <td colSpan={11} style={{padding:'6px',border:'1px solid #333',textAlign:'right',fontWeight:700}}>Weighted Average Per Lot</td>
                    <td style={{padding:'6px',border:'1px solid #333',textAlign:'right',fontWeight:700,color:'#c00'}}>{USD(matrixRows.length ? matrixTotal / matrixRows.length : quote.GrandTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </>)}

            {/* ============ Custom scope table (for Custom/Retrofit) ============ */}
            {!isProduction && (<>
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13}}>Scope of Work</div>
              <table style={{width:'100%',borderCollapse:'collapse',fontSize:10.5,marginBottom:14,border:'1px solid #333'}}>
                <thead>
                  <tr style={{background:'#c00',color:'#fff'}}>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Product / Service</th>
                    <th style={{textAlign:'left',padding:'5px 6px',border:'1px solid #800'}}>Description</th>
                    <th style={{textAlign:'right',padding:'5px 6px',border:'1px solid #800',width:60}}>Qty</th>
                    <th style={{textAlign:'right',padding:'5px 6px',border:'1px solid #800',width:90}}>Extended</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={l.Id} style={{background: i % 2 ? '#fafafa' : '#fff'}}>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc'}}>{l.Name}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc'}}>{l.Description || '—'}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',textAlign:'right'}}>{l.Quantity}</td>
                      <td style={{padding:'5px 6px',border:'1px solid #ccc',textAlign:'right',fontWeight:600}}>{USD(l.TotalPrice)}</td>
                    </tr>
                  ))}
                  <tr style={{background:'#f3f3f3'}}>
                    <td colSpan={3} style={{padding:'6px',border:'1px solid #333',textAlign:'right',fontWeight:700}}>Grand Total</td>
                    <td style={{padding:'6px',border:'1px solid #333',textAlign:'right',fontWeight:700,color:'#c00'}}>{USD(quote.GrandTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </>)}

            {/* T8.K.G — NC-Production quotes keep the legacy hardcoded
                content (the deep matrix-style demo Bobby is used to).
                Non-Production quotes render Quote-field-driven content
                with per-brand demo-text fallback. */}
            {isProduction && (<>
              {/* ============ Bids Include (NC-Production legacy) ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:16}}>Bid Includes</div>
              <ol style={{margin:'0 0 12px 22px',padding:0,fontSize:11,lineHeight:1.5}}>
                {bidsInclude.map((t, i) => (<li key={i} style={{marginBottom:2}}>{t}</li>))}
              </ol>

              {/* ============ Notes (NC-Production legacy) ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:14}}>Notes</div>
              <ol style={{margin:'0 0 12px 22px',padding:0,fontSize:11,lineHeight:1.5}}>
                {notes.map((t, i) => (<li key={i} style={{marginBottom:2}}>{t}</li>))}
              </ol>

              {/* ============ Options (NC-Production legacy) ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:14}}>Options Available (priced per lot, add to base)</div>
              <table style={{width:'100%',borderCollapse:'collapse',fontSize:11,marginBottom:12,border:'1px solid #ccc'}}>
                <tbody>
                  {options.map((o, i) => (
                    <tr key={i} style={{background: i % 2 ? '#fafafa' : '#fff'}}>
                      <td style={{padding:'4px 8px',border:'1px solid #e5e5e5'}}>{o.label}</td>
                      <td style={{padding:'4px 8px',border:'1px solid #e5e5e5',textAlign:'right',width:100,fontWeight:600}}>{USD(o.price)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* ============ Exclusions (NC-Production legacy) ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:12}}>Exclusions</div>
              <ol style={{margin:'0 0 14px 22px',padding:0,fontSize:11,lineHeight:1.5}}>
                {exclusions.map((t, i) => (<li key={i} style={{marginBottom:2}}>{t}</li>))}
              </ol>
            </>)}

            {!isProduction && (<>
              {/* T8.K.G — Field-driven content with per-brand demo-text fallback. */}
              {/* ============ Scope of Work ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:16}}>Scope of Work</div>
              <div style={{margin:'0 0 12px 0',fontSize:11,lineHeight:1.55,whiteSpace:'pre-wrap',textAlign:'justify'}}>
                {pdfJobScope}
              </div>

              {/* ============ Options Available ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:14}}>Options Available</div>
              <div style={{margin:'0 0 12px 0',fontSize:11,lineHeight:1.55,whiteSpace:'pre-wrap'}}>
                {pdfOptions}
              </div>

              {/* ============ Exclusions ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:14}}>Exclusions</div>
              <div style={{margin:'0 0 12px 0',fontSize:11,lineHeight:1.55,whiteSpace:'pre-wrap'}}>
                {pdfExclusions}
              </div>

              {/* ============ Disclaimers ============ */}
              <div style={{fontWeight:700,color:'#c00',marginBottom:6,fontSize:13,marginTop:14}}>Disclaimers</div>
              <div style={{margin:'0 0 14px 0',fontSize:10.5,lineHeight:1.5,whiteSpace:'pre-wrap',color:'#333',textAlign:'justify'}}>
                {pdfDisclaimers}
              </div>
            </>)}

            {/* ============ Sign-off ============ */}
            <div style={{marginTop:22,fontSize:11,lineHeight:1.5}}>
              We appreciate the continued partnership and look forward to another strong year of production together.
              Please call or email with any questions on plan-specific scope, lot-release timing, or change orders.
            </div>
            <div style={{marginTop:18,fontSize:11,lineHeight:1.4}}>
              <div>Sincerely,</div>
              <div style={{marginTop:26,fontFamily:'"Brush Script MT","Segoe Script",cursive',fontSize:22,color:'#0b356b'}}>Bobby Hollingsworth</div>
              <div>Bobby Hollingsworth</div>
              <div>New Construction Estimating</div>
              <div>Bob's Heating &amp; Air Conditioning</div>
              <div>bobby.h@bobsheating.com · (425) 483-2251 x116</div>
            </div>
            <div style={{marginTop:20,borderTop:'1px solid #ccc',paddingTop:8,fontSize:9.5,color:'#666',textAlign:'center'}}>
              {brandHeader.company} · {brandHeader.license} · © {brandKey === 'wes' ? '1972' : '1946'}–2026
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn" onClick={() => { pushToast({msg:'PDF saved to Files (stub)', kind:'info'}); }}>Download PDF</button>
          <button className="btn primary" onClick={() => { pushToast({msg:'Quote PDF emailed to ' + contactName, kind:'info'}); onClose(); }}>Email to Builder</button>
        </div>
      </div>
    </div>
  );
}

registerComponent('PdfPreviewModal', PdfPreviewModal);
