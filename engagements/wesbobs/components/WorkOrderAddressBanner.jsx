/* ============================================================
   WorkOrderAddressBanner — conditionally-visible warning banner
   under the WO Highlights ribbon when the Work Order's service
   location is incomplete.

   Visibility: shown when the service ADDRESS is incomplete (any of
   Street / City / State / PostalCode empty). Describes the address AND
   geolocation (Latitude / Longitude) state:
     • address + geo all empty → "no service address or geolocation"
     • address empty (geo present/partial) → "no service address" (+ partial geo)
     • address partial → lists the missing address fields (+ geo state)
   Always states an address must be added before scheduling. Purely
   condition-descriptive — no commentary on why the data is missing.

   Slot: layouts/WorkOrder.json customComponents @ aboveTabs.
   ============================================================ */

function WorkOrderAddressBanner({record}){
  useOrg();
  const wo = record;
  if(!wo?.Id) return null;

  const addrDefs = [['Street','street'],['City','city'],['State','state'],['PostalCode','ZIP']];
  const geoDefs  = [['Latitude','latitude'],['Longitude','longitude']];
  const isBlank  = (v) => v == null || String(v).trim() === '';
  const addrMiss = addrDefs.filter(([f]) => isBlank(wo[f])).map(([,l]) => l);
  const geoMiss  = geoDefs.filter(([f]) => isBlank(wo[f])).map(([,l]) => l);

  // Surfaces when the service address is incomplete — an address is required before
  // scheduling. A complete address clears the banner.
  if(addrMiss.length === 0) return null;

  const addrEmpty   = addrMiss.length === addrDefs.length;
  const geoEmpty    = geoMiss.length === geoDefs.length;
  const geoComplete = geoMiss.length === 0;
  const sched = 'An address must be added before the appointments and work order can be scheduled.';

  let headline, detail;
  if(addrEmpty && geoEmpty){
    headline = 'No service address or geolocation on this Work Order.';
    detail   = sched;
  } else if(addrEmpty){
    headline = 'No service address on this Work Order.';
    detail   = (geoComplete ? '' : 'Partial geolocation — missing ' + geoMiss.join(', ') + '. ') + sched;
  } else {
    headline = 'Partial service address on this Work Order.';
    let body = 'Missing ' + addrMiss.join(', ') + '.';
    if(!geoComplete) body += geoEmpty ? ' No geolocation.' : (' Partial geolocation — missing ' + geoMiss.join(', ') + '.');
    detail   = body + ' ' + sched;
  }

  return (
    <div
      role="status"
      style={{
        margin:'0 0 0',
        padding:'10px 14px',
        background:'#fef9e7',           // light warning yellow
        border:'1px solid #f4d35e',
        borderLeft:'3px solid #d9a000',
        borderRadius:4,
        display:'flex',
        gap:10,
        alignItems:'flex-start',
        fontSize:13,
        color:'#5b4500',
      }}
    >
      {/* Inline triangle-warn glyph keeps this dependency-free. */}
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
           style={{flex:'0 0 16px',marginTop:1}}>
        <path d="M8 1.5 L15 14 L1 14 Z"
              fill="#d9a000" stroke="#a37700" strokeLinejoin="round"/>
        <rect x="7.4" y="6" width="1.2" height="4.5" fill="#fff"/>
        <rect x="7.4" y="11.2" width="1.2" height="1.2" fill="#fff"/>
      </svg>
      <div style={{flex:'1 1 auto'}}>
        <div style={{fontWeight:600,marginBottom:2}}>{headline}</div>
        <div style={{fontSize:12,lineHeight:1.45,color:'#6b5a1c'}}>{detail}</div>
      </div>
    </div>
  );
}

registerComponent('WorkOrderAddressBanner', WorkOrderAddressBanner);
