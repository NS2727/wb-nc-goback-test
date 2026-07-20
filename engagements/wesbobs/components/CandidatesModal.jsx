/* ============================================================
   CandidatesModal — N.5 Resource-first scheduler.

   Launched from the SA record page header "Get Candidates"
   button. Strategy: pick the tech first, then pick their time.

   - No territory scoping (removed in N.5 per Matt).
   - All active ServiceResources are listed.
   - Each row expands to show this tech's top 5 time options
     across the next 10 business days (5 2-hour blocks per day).
   - Scores are deterministic per (resourceId, slotIso) hash,
     range 65–95, higher = better, so re-opens look identical.
   - Book commits directly: stamps Sched + ArrivalWindow,
     creates AssignedResource, transitions Status None→Scheduled,
     toast, close. No chain into BookAppointmentModal.

   Props: {appointmentId, onClose, onBooked?}
   ============================================================ */

function _candHash(s){
  let h = 2166136261 >>> 0;
  for(let i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function _candScore(resourceId, slotIso){
  // Deterministic 65..95. Higher = better (matches FSL scoring convention).
  return 65 + (_candHash(resourceId + '|' + slotIso) % 31);
}
function _candFmtD(iso){
  return iso ? new Date(iso).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'}) : '—';
}
function _candFmtT(iso){
  return iso ? new Date(iso).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}) : '—';
}
function _candNextBusinessDays(n){
  const out = [];
  const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()+1); // start tomorrow
  while(out.length < n){
    const dow = d.getDay();
    if(dow !== 0 && dow !== 6) out.push(new Date(d));
    d.setDate(d.getDate()+1);
  }
  return out;
}
function _candSlotUniverse(){
  const days = _candNextBusinessDays(10);
  const blocks = [8, 10, 12, 14, 16]; // 5 2-hour blocks
  const slots = [];
  days.forEach((day, di) => {
    blocks.forEach((h, bi) => {
      const start = new Date(day); start.setHours(h,0,0,0);
      const end   = new Date(day); end.setHours(h+2,0,0,0);
      slots.push({
        key: start.toISOString(),
        dayIndex: di,
        blockIndex: bi,
        startIso: start.toISOString(),
        endIso:   end.toISOString(),
        dayLabel: _candFmtD(start.toISOString()),
        rangeLabel: _candFmtT(start.toISOString()) + ' – ' + _candFmtT(end.toISOString()),
      });
    });
  });
  return slots;
}
function _candNextArNumber(){
  const existing = org.list('AssignedResource');
  let max = 0;
  for(const a of existing){
    const n = parseInt((a.Name||'').replace(/^AR-/,''),10);
    if(!Number.isNaN(n) && n > max) max = n;
  }
  return 'AR-' + String(max+1).padStart(5,'0');
}
function _candCommitBooking(sa, resource, slot){
  // 1. Schedule + arrival window + last-attached resource pointer onto SA.
  //    AssignedResource__c is a quick-view lookup populated last-write-wins
  //    from whichever resource was most recently booked. Layout + related
  //    list still show the full AssignedResource junction below.
  const patch = {
    SchedStartTime:         slot.startIso,
    SchedEndTime:           slot.endIso,
    ArrivalWindowStartTime: slot.startIso,
    ArrivalWindowEndTime:   slot.endIso,
    AssignedResource__c:    resource.Id,
  };
  // 2. Transition "None" → "Scheduled". Leave other statuses alone so
  //    presenter can re-book mid-demo without backing up the path bar.
  if(!sa.Status || sa.Status === 'None') patch.Status = 'Scheduled';
  org.update('ServiceAppointment', sa.Id, patch);
  // 3. Create AssignedResource junction — don't duplicate.
  const dup = org.list('AssignedResource',
    a => a.ServiceAppointmentId === sa.Id && a.ServiceResourceId === resource.Id);
  if(!dup.length){
    org.create('AssignedResource', {
      Name: _candNextArNumber(),
      ServiceAppointmentId: sa.Id,
      ServiceResourceId:    resource.Id,
      EstimatedTravelTime:  null,
      ActualTravelTime:     null,
    });
  }
}

function CandidatesModal({appointmentId, onClose, onBooked}){
  useOrg();
  const sa = org.get('ServiceAppointment', appointmentId);
  const [expandedId, setExpandedId] = React.useState(null);
  const [pickedByResource, setPickedByResource] = React.useState({}); // {resourceId: slotKey}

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

  const resources = org.list('ServiceResource', r => r.IsActive !== false && r.ResourceType !== 'E');
  const allSlots  = React.useMemo(() => _candSlotUniverse(), []);

  // Per resource: score every slot, sort desc by score, keep top 5,
  // then re-order top 5 chronologically so the expander reads naturally.
  const rows = resources.map(r => {
    const scored = allSlots.map(slot => ({slot, score: _candScore(r.Id, slot.startIso)}));
    scored.sort((a,b) => b.score - a.score);
    const top = scored.slice(0, 5);
    const topChrono = [...top].sort((a,b) => {
      if(a.slot.dayIndex !== b.slot.dayIndex) return a.slot.dayIndex - b.slot.dayIndex;
      return a.slot.blockIndex - b.slot.blockIndex;
    });
    const alreadyAssigned = org.list('AssignedResource',
      a => a.ServiceAppointmentId === sa.Id && a.ServiceResourceId === r.Id).length > 0;
    return {
      resource: r,
      topOptions: topChrono,
      bestScore: scored[0]?.score || 0,
      firstSlot: topChrono[0]?.slot,
      alreadyAssigned,
    };
  });
  // Best-of-best score first. Already-assigned techs sink to the bottom.
  rows.sort((a,b) => {
    if(a.alreadyAssigned !== b.alreadyAssigned) return a.alreadyAssigned ? 1 : -1;
    return b.bestScore - a.bestScore;
  });

  const currentScheduleText = sa.ArrivalWindowStartTime
    ? _candFmtD(sa.ArrivalWindowStartTime) + ' · ' +
      _candFmtT(sa.ArrivalWindowStartTime) + ' – ' + _candFmtT(sa.ArrivalWindowEndTime)
    : null;

  const book = (row) => {
    const slotKey = pickedByResource[row.resource.Id];
    if(!slotKey) return;
    const choice = row.topOptions.find(o => o.slot.key === slotKey);
    if(!choice) return;
    _candCommitBooking(sa, row.resource, choice.slot);
    pushToast({
      kind: 'success',
      msg: row.resource.Name + ' booked for ' + _candFmtD(choice.slot.startIso) + ' ' + choice.slot.rangeLabel,
    });
    if(onBooked) onBooked(); else onClose();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <button className="btn" style={{marginRight:10}} onClick={onClose}>‹ Back</button>
          <Icon sobj="ServiceResource" size={24}/>
          <div style={{flex:1}}>
            <div className="flow-step">Scheduler · Get Candidates</div>
            <div className="title">Schedule {sa.AppointmentNumber}</div>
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

          {rows.length === 0 ? (
            <div style={{padding:24,textAlign:'center',color:'#54698d',fontStyle:'italic'}}>
              No active service resources found.
            </div>
          ) : (
            <div style={{display:'flex',flexDirection:'column',gap:8}}>
              {rows.map(row => {
                const r = row.resource;
                const expanded = expandedId === r.Id;
                const selectedSlotKey = pickedByResource[r.Id];
                const loc = [r.Location_City__c, r.Location_State__c].filter(Boolean).join(', ');
                const first = row.firstSlot;
                return (
                  <div key={r.Id} style={{border:'1px solid #dddbda',borderRadius:6,background:'#fff',overflow:'hidden'}}>
                    <div
                      style={{display:'flex',alignItems:'center',gap:12,padding:'12px 14px',cursor:'pointer',background: expanded ? '#f4f9ff' : '#fff'}}
                      onClick={() => setExpandedId(expanded ? null : r.Id)}
                    >
                      <span style={{display:'inline-flex',alignItems:'center',justifyContent:'center',width:36,height:36,borderRadius:'50%',background:'#005fb2',color:'#fff',fontSize:13,fontWeight:600,flexShrink:0}}>
                        {(r.Name||'').split(/\s+/).map(s=>s[0]).slice(0,2).join('').toUpperCase()}
                      </span>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:14,fontWeight:600,color:'#032d60'}}>{r.Name}</div>
                        <div style={{fontSize:12,color:'#54698d'}}>
                          {loc ? (loc + ' · ') : ''}
                          {row.topOptions.length} options, starting {first ? (first.dayLabel + ' ' + first.rangeLabel) : '—'}
                        </div>
                      </div>
                      <span style={{fontSize:11,padding:'2px 8px',borderRadius:10,fontWeight:600,letterSpacing:0.3,background:'#04844b',color:'#fff'}}>
                        best {row.bestScore}
                      </span>
                      {row.alreadyAssigned && (
                        <span style={{fontSize:10,padding:'2px 8px',background:'#706e6b',color:'#fff',borderRadius:10,fontWeight:600,letterSpacing:0.3}}>ASSIGNED</span>
                      )}
                      <span style={{fontSize:11,color:'#54698d'}}>{expanded ? '▲' : '▼'}</span>
                    </div>

                    {expanded && (
                      <div style={{borderTop:'1px solid #e5e5e5',padding:'12px 14px',background:'#fff'}}>
                        <div style={{display:'flex',flexDirection:'column',gap:6,marginBottom:12}}>
                          {row.topOptions.map(opt => {
                            const checked = selectedSlotKey === opt.slot.key;
                            const tone = opt.score >= 90 ? '#04844b' : opt.score >= 80 ? '#5e99e6' : '#b67d11';
                            return (
                              <label
                                key={opt.slot.key}
                                style={{
                                  display:'flex',alignItems:'center',gap:10,
                                  padding:'8px 10px',
                                  border:'1px solid ' + (checked ? '#1589ee' : '#dddbda'),
                                  background: checked ? '#f4f9ff' : '#fff',
                                  borderRadius:4,cursor:'pointer',
                                }}
                              >
                                <input
                                  type="radio"
                                  name={'slot-' + r.Id}
                                  checked={checked}
                                  onChange={() => setPickedByResource(prev => ({...prev, [r.Id]: opt.slot.key}))}
                                />
                                <div style={{flex:1,display:'flex',alignItems:'center',gap:10,fontSize:13}}>
                                  <span style={{fontWeight:600,color:'#032d60',minWidth:110}}>{opt.slot.dayLabel}</span>
                                  <span style={{color:'#3e3e3c',minWidth:140}}>{opt.slot.rangeLabel}</span>
                                </div>
                                <span style={{fontSize:11,padding:'2px 8px',borderRadius:10,fontWeight:600,letterSpacing:0.3,background:tone,color:'#fff'}}>
                                  {opt.score}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        <div style={{display:'flex',justifyContent:'flex-end',gap:8}}>
                          <button
                            className="btn primary"
                            disabled={!selectedSlotKey}
                            onClick={() => book(row)}
                          >
                            Book
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
registerComponent('CandidatesModal', CandidatesModal);
