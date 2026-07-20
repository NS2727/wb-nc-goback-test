/* ============================================================
   BookAppointmentModal — N.6 Time-first scheduler (vertical).

   Launched from the SA record page header "Book Appointment"
   button. Strategy: pick the day/time first, system handwave-
   picks a resource (simulated work-rule engine).

   N.6 layout: true single-column vertical list matching native
   FSL Book Appointment dialog. Each day = a non-interactive gray
   header row. Each slot below = its own full-width row with an
   info icon + time range only. Resource + score reveal in a
   selected-slot preview panel below the list (not inline). No
   side-by-side anything.

   - 5 2-hour blocks per day (8-10, 10-12, 12-14, 14-16, 16-18)
     × 10 business days starting tomorrow.
   - Auto-resource-pick: first active resource with no overlap
     on another SA's scheduled window; tiebroken by deterministic
     score (higher = better). No real work rules.
   - Slots with zero available resources render as disabled.
   - Book commits same as CandidatesModal: Sched + ArrivalWindow,
     AssignedResource, Status None→Scheduled, toast, close.

   Props: {appointmentId, onClose, onBooked?}
   ============================================================ */

function _bookHash(s){
  let h = 2166136261 >>> 0;
  for(let i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function _bookScore(resourceId, slotIso){
  return 65 + (_bookHash(resourceId + '|' + slotIso) % 31);
}
function _bookFmtD(iso){
  return iso ? new Date(iso).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}) : '—';
}
// Full, FSL-style day-header date: "Thursday, April 23rd 2026".
function _bookFmtDayHeader(iso){
  if(!iso) return '—';
  const d = new Date(iso);
  const weekday = d.toLocaleDateString(undefined, {weekday:'long'});
  const month   = d.toLocaleDateString(undefined, {month:'long'});
  const day     = d.getDate();
  const year    = d.getFullYear();
  const suffix =
    (day >= 11 && day <= 13) ? 'th' :
    (day % 10 === 1) ? 'st' :
    (day % 10 === 2) ? 'nd' :
    (day % 10 === 3) ? 'rd' : 'th';
  return weekday + ', ' + month + ' ' + day + suffix + ' ' + year;
}
function _bookFmtT(iso){
  return iso ? new Date(iso).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}) : '—';
}
function _bookNextBusinessDays(n){
  const out = [];
  const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()+1);
  while(out.length < n){
    const dow = d.getDay();
    if(dow !== 0 && dow !== 6) out.push(new Date(d));
    d.setDate(d.getDate()+1);
  }
  return out;
}
function _bookNextArNumber(){
  const existing = org.list('AssignedResource');
  let max = 0;
  for(const a of existing){
    const n = parseInt((a.Name||'').replace(/^AR-/,''),10);
    if(!Number.isNaN(n) && n > max) max = n;
  }
  return 'AR-' + String(max+1).padStart(5,'0');
}

function BookAppointmentModal({appointmentId, onClose, onBooked}){
  useOrg();
  const sa = org.get('ServiceAppointment', appointmentId);
  const [selectedKey, setSelectedKey] = React.useState(null);

  if(!sa){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e=>e.stopPropagation()}>
          <div className="modal-head">
            <span className="title">Appointment not found</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            <div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>
              Unable to resolve ServiceAppointment {appointmentId}.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const days   = React.useMemo(() => _bookNextBusinessDays(10), []);
  const blocks = [8, 10, 12, 14, 16];
  const grid = days.map(dayDate => {
    const slots = blocks.map(h => {
      const start = new Date(dayDate); start.setHours(h,0,0,0);
      const end   = new Date(dayDate); end.setHours(h+2,0,0,0);
      return {
        key: start.toISOString(),
        startIso: start.toISOString(),
        endIso:   end.toISOString(),
        rangeLabel: _bookFmtT(start.toISOString()) + ' - ' + _bookFmtT(end.toISOString()),
      };
    });
    return {
      dayIso:    dayDate.toISOString(),
      dayHeader: _bookFmtDayHeader(dayDate.toISOString()),
      dayLabel:  _bookFmtD(dayDate.toISOString()),
      slots,
    };
  });

  const activeResources = org.list('ServiceResource', r => r.IsActive !== false && r.ResourceType !== 'E');

  // Auto-pick: active resources with no conflicting SA in this window,
  // ranked by deterministic score (higher = better).
  const pickResourceFor = (slot) => {
    const sStart = new Date(slot.startIso).getTime();
    const sEnd   = new Date(slot.endIso).getTime();
    const candidates = activeResources.filter(r => {
      const myArs = org.list('AssignedResource', a => a.ServiceResourceId === r.Id);
      for(const a of myArs){
        const otherSA = org.get('ServiceAppointment', a.ServiceAppointmentId);
        if(!otherSA || otherSA.Id === sa.Id) continue;
        const oStart = otherSA.SchedStartTime ? new Date(otherSA.SchedStartTime).getTime() : null;
        const oEnd   = otherSA.SchedEndTime   ? new Date(otherSA.SchedEndTime).getTime()   : null;
        if(oStart !== null && oEnd !== null && oStart < sEnd && oEnd > sStart){
          return false; // overlap → not a candidate
        }
      }
      return true;
    });
    if(!candidates.length) return null;
    candidates.sort((a,b) => _bookScore(b.Id, slot.startIso) - _bookScore(a.Id, slot.startIso));
    return candidates[0];
  };

  // Precompute pick + score per slot so the grid can show availability.
  const slotMeta = {};
  grid.forEach(day => day.slots.forEach(slot => {
    const r = pickResourceFor(slot);
    slotMeta[slot.key] = { resource: r, score: r ? _bookScore(r.Id, slot.startIso) : null };
  }));

  const flatSlots = grid.flatMap(d => d.slots);
  const selectedSlot = flatSlots.find(s => s.key === selectedKey) || null;
  const selectedMeta = selectedKey ? slotMeta[selectedKey] : null;
  const canBook = selectedSlot && selectedMeta && selectedMeta.resource;

  const currentScheduleText = sa.ArrivalWindowStartTime
    ? _bookFmtD(sa.ArrivalWindowStartTime) + ' · ' +
      _bookFmtT(sa.ArrivalWindowStartTime) + ' – ' + _bookFmtT(sa.ArrivalWindowEndTime)
    : null;

  const book = () => {
    if(!canBook) return;
    const patch = {
      SchedStartTime:         selectedSlot.startIso,
      SchedEndTime:           selectedSlot.endIso,
      ArrivalWindowStartTime: selectedSlot.startIso,
      ArrivalWindowEndTime:   selectedSlot.endIso,
      AssignedResource__c:    selectedMeta.resource.Id,
    };
    if(!sa.Status || sa.Status === 'None') patch.Status = 'Scheduled';
    org.update('ServiceAppointment', sa.Id, patch);
    const dup = org.list('AssignedResource',
      a => a.ServiceAppointmentId === sa.Id && a.ServiceResourceId === selectedMeta.resource.Id);
    if(!dup.length){
      org.create('AssignedResource', {
        Name: _bookNextArNumber(),
        ServiceAppointmentId: sa.Id,
        ServiceResourceId:    selectedMeta.resource.Id,
        EstimatedTravelTime:  null,
        ActualTravelTime:     null,
      });
    }
    pushToast({
      kind: 'success',
      msg: selectedMeta.resource.Name + ' booked for ' + _bookFmtD(selectedSlot.startIso) + ' ' + selectedSlot.rangeLabel,
    });
    if(onBooked) onBooked(); else onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <button className="btn" style={{marginRight:10}} onClick={onClose}>‹ Back</button>
          <Icon sobj="ServiceAppointment" size={24}/>
          <div style={{flex:1}}>
            <div className="flow-step">Scheduler · Book Appointment</div>
            <div className="title">{sa.AppointmentNumber}</div>
          </div>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div style={{marginBottom:14,padding:'10px 14px',background:'#f3f3f3',border:'1px solid #dddbda',borderRadius:4}}>
            <div style={{fontSize:11,fontWeight:600,color:'#54698d',textTransform:'uppercase',letterSpacing:0.5,marginBottom:4}}>Current Schedule</div>
            {currentScheduleText
              ? <div style={{fontSize:14,color:'#032d60',fontWeight:600}}>{currentScheduleText}</div>
              : <div style={{fontSize:13,color:'#706e6b',fontStyle:'italic'}}>Service Appointment is not yet scheduled</div>}
          </div>

          {/* True single-column vertical list. Every row is full-width —
              day headers and slots alike. Slot rows show ONLY info icon +
              time range (native FSL pattern). Resource + score surface
              in the selected-slot preview panel below the list. */}
          <div style={{display:'flex',flexDirection:'column',border:'1px solid #dddbda',borderRadius:6,overflow:'hidden',background:'#fff'}}>
            {grid.map((day, di) => (
              <React.Fragment key={day.dayIso}>
                <div style={{
                  padding:'10px 16px',
                  background:'#f3f3f3',
                  borderTop: di === 0 ? 'none' : '1px solid #dddbda',
                  borderBottom:'1px solid #dddbda',
                  fontSize:13,
                  fontWeight:600,
                  color:'#3e3e3c',
                  userSelect:'none',
                  cursor:'default',
                }}>
                  {day.dayHeader}
                </div>
                {day.slots.map(slot => {
                  const meta = slotMeta[slot.key];
                  const available = !!meta.resource;
                  const selected = selectedKey === slot.key;
                  return (
                    <div
                      key={slot.key}
                      onClick={() => available && setSelectedKey(slot.key)}
                      style={{
                        display:'flex',
                        alignItems:'center',
                        gap:12,
                        padding:'12px 16px',
                        borderBottom:'1px solid #f3f3f3',
                        background: selected ? '#eef4fb' : '#fff',
                        cursor: available ? 'pointer' : 'not-allowed',
                        opacity: available ? 1 : 0.5,
                        color: available ? '#181818' : '#b0adab',
                      }}
                    >
                      <span
                        title={available ? 'Click to select this window' : 'No resources available'}
                        aria-hidden="true"
                        style={{
                          display:'inline-flex',
                          alignItems:'center',
                          justifyContent:'center',
                          width:18,
                          height:18,
                          borderRadius:'50%',
                          border:'1.5px solid ' + (available ? '#1589ee' : '#c9c7c5'),
                          color: available ? '#1589ee' : '#c9c7c5',
                          fontSize:11,
                          fontWeight:700,
                          fontStyle:'italic',
                          fontFamily:'Georgia, serif',
                          lineHeight:1,
                          flexShrink:0,
                        }}
                      >i</span>
                      <div style={{fontSize:14,fontWeight:400}}>
                        {slot.rangeLabel}
                      </div>
                    </div>
                  );
                })}
              </React.Fragment>
            ))}
          </div>

          {selectedSlot && selectedMeta && (
            <div style={{marginTop:16,padding:'12px 14px',background:'#f4f9ff',border:'1px solid #1589ee',borderRadius:4}}>
              <div style={{fontSize:11,fontWeight:600,color:'#54698d',textTransform:'uppercase',letterSpacing:0.5,marginBottom:4}}>Selected</div>
              {selectedMeta.resource ? (
                <div style={{display:'flex',alignItems:'center',gap:10}}>
                  <span style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:28,height:28,borderRadius:'50%',background:'#005fb2',color:'#fff',fontSize:11,fontWeight:600,flexShrink:0}}>
                    {(selectedMeta.resource.Name||'').split(/\s+/).map(s=>s[0]).slice(0,2).join('').toUpperCase()}
                  </span>
                  <div style={{flex:1}}>
                    <div style={{fontSize:14,fontWeight:600,color:'#032d60'}}>{selectedMeta.resource.Name}</div>
                    <div style={{fontSize:12,color:'#54698d'}}>{_bookFmtD(selectedSlot.startIso)} · {selectedSlot.rangeLabel}</div>
                  </div>
                  <span style={{fontSize:11,padding:'2px 8px',borderRadius:10,fontWeight:600,letterSpacing:0.3,background:'#04844b',color:'#fff'}}>
                    score {selectedMeta.score}
                  </span>
                </div>
              ) : (
                <div style={{fontSize:13,color:'#ba0517'}}>No resource available for this window.</div>
              )}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!canBook} onClick={book}>Book</button>
        </div>
      </div>
    </div>
  );
}
registerComponent('BookAppointmentModal', BookAppointmentModal);
