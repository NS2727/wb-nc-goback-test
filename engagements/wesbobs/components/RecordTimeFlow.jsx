// @salesforce-equivalent: Field Service Mobile Flow (Service_Walkthrough → Record Time)
// @consumes: ServiceAppointment, WorkOrder, ServiceResource, Field_Resource__c
// @writes:   Field_Resource_Appointment__c (Travel / Work / Travel-Home rows per tech)
//
// §2.7 Time Entry — "Record Time" action launched from the FS Mobile Actions
// drawer on a Service Appointment. Scoped per Bobby (2026-06-09):
//   Select Crew → Your time entry (crew lead) → Confirm drive time →
//   one screen per additional crew member (carry forward the lead's travel
//   + job times, editable) → Review & Submit.
// On submit, creates separate typed FRA rows (Travel / Work / Travel-Home)
// for the crew lead and each chosen member. Durations are stamped by the
// FRA_StampDurations automation (Travel_Home doubles Travel_Time).
//
// EXCLUDED per scope: hotel stay, driver, after-pictures, additional-work,
// appointment dispositioning/completion. No SA status change on submit.

(function () {

const SFS_ORANGE = '#c46f0a';
const SFS_TEXT = '#16325c';
const SFS_MUTED = '#706e6b';
const SFS_LINK = '#0070d2';
const SFS_DIVIDER = '#ecebea';
const SFS_BG = '#f3f3f3';
const SFS_OK = '#2e844a';
const SFS_DANGER = '#c23934';

// ---- date+time helpers (rt-prefixed to avoid shared-scope collisions) ----
// FRA Job/Travel Start/End fields are DateTime — each value in this flow is
// a { d: 'YYYY-MM-DD', t: 'HH:MM' } pair, saved as a full ISO datetime with
// the local UTC offset (e.g. 2026-06-12T08:00:00-07:00).
function rtLocalDate(d) {
  const x = d || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}
function rtNowRounded5() {
  const d = new Date();
  d.setMinutes(Math.round(d.getMinutes() / 5) * 5, 0, 0);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
function rtMs(v) {
  if (!v || !v.d || !v.t) return null;
  const ms = new Date(v.d + 'T' + v.t + ':00').getTime();
  return Number.isNaN(ms) ? null : ms;
}
function rtDur(a, b) {
  const x = rtMs(a), y = rtMs(b);
  if (x == null || y == null) return null;
  return Math.round((y - x) / 60000);
}
function rtIso(v) {
  // Full ISO datetime with local offset, e.g. 2026-06-12T08:00:00-07:00.
  const ms = rtMs(v);
  if (ms == null) return null;
  const off = -new Date(ms).getTimezoneOffset();
  const sign = off < 0 ? '-' : '+';
  const abs = Math.abs(off);
  const p = (n) => String(n).padStart(2, '0');
  return `${v.d}T${v.t}:00${sign}${p(Math.floor(abs / 60))}:${p(abs % 60)}`;
}
function rtFmtDur(mins) {
  if (mins == null) return '—';
  const s = mins < 0 ? '-' : '';
  const a = Math.abs(mins), h = Math.floor(a / 60), m = a % 60;
  if (h && m) return `${s}${h}h ${m}m`;
  if (h) return `${s}${h}h`;
  return `${s}${m}m`;
}
function rtFmt12(v) {
  const m = v && v.t ? /^(\d{1,2}):(\d{2})/.exec(String(v.t)) : null;
  if (!m) return '—';
  let h = +m[1];
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12; if (h === 0) h = 12;
  return `${h}:${m[2]} ${ap}`;
}
function rtFmtDate(v) {
  if (!v || !v.d) return '';
  try { return new Date(v.d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  catch (_) { return v.d; }
}

// ---- shared field controls ----
function RtDateTimeField({ label, value, onChange, invalid }) {
  const v = value || { d: '', t: '' };
  const inp = (extra) => ({ padding: '11px 10px', border: '1px solid ' + (invalid ? SFS_DANGER : '#c9c7c5'), borderRadius: 6, fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit', background: '#fff', ...extra });
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: SFS_MUTED, marginBottom: 5 }}>{label}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input type="date" value={v.d || ''} onChange={e => onChange({ ...v, d: e.target.value })} style={inp({ flex: 1.2, minWidth: 0 })} />
        <input type="time" value={v.t || ''} onChange={e => onChange({ ...v, t: e.target.value })} style={inp({ flex: 1, minWidth: 0 })} />
      </div>
    </div>
  );
}
function RtDurPill({ label, mins, warn }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px', borderRadius: 8, background: warn ? 'rgba(196,111,10,0.10)' : SFS_BG, border: '1px solid ' + SFS_DIVIDER, marginTop: 8 }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: SFS_MUTED, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</span>
      <span style={{ fontSize: 14, fontWeight: 700, color: warn ? SFS_ORANGE : SFS_TEXT }}>{rtFmtDur(mins)}</span>
    </div>
  );
}

// ---- crew-lead resolution ----
function rtLeadFieldResource() {
  const uid = PERMS()?.getActiveUserId?.();
  const srs = ORG().query('ServiceResource', {}) || [];
  const sr = srs.find(s => s.RelatedRecordId === uid);
  const frs = ORG().query('Field_Resource__c', {}) || [];
  // Prefer the FR linked to the running user's ServiceResource; else first active.
  return (sr && frs.find(f => f.Service_Resource__c === sr.Id)) || frs.find(f => f.Active__c) || frs[0] || null;
}

function RecordTimeFlow({ saId, woId, onClose }) {
  useOrg();
  const sa = saId ? ORG().get('ServiceAppointment', saId) : null;
  const wo = woId ? ORG().get('WorkOrder', woId) : (sa && sa.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null);
  const lead = rtLeadFieldResource();
  const eligible = (ORG().query('Field_Resource__c', {}) || []).filter(f => f.Active__c && (!lead || f.Id !== lead.Id));

  const [step, setStep] = useState(0);
  const [crew, setCrew] = useState([]);              // Field_Resource__c ids (additional)
  const [crewSearch, setCrewSearch] = useState('');  // crew-list filter
  // Defaults: Travel Start = today 8:00 AM · Job Start = now (rounded to 5
  // min) · Travel End / Job End blank with today's date pre-filled.
  const [leadT, setLeadT] = useState(() => {
    const today = rtLocalDate();
    return {
      travelStart: { d: today, t: '08:00' },
      travelEnd:   { d: today, t: '' },
      jobStart:    { d: today, t: rtNowRounded5() },
      jobEnd:      { d: today, t: '' },
    };
  });
  const [driveHome, setDriveHome] = useState('skip');  // 'enter' | 'skip' — return-home hidden for now; default 'skip' = no home trip [Matt 2026-06-15]
  const [members, setMembers] = useState({});         // frId -> {travelStart,travelEnd,workStart,workEnd,sameAsLead}
  const [done, setDone] = useState(false);

  if (!sa || !lead) {
    return (
      <RtModal onClose={onClose} title="Record Time">
        <div style={{ padding: '40px 24px', textAlign: 'center', color: SFS_MUTED, fontSize: 14 }}>
          {!sa ? 'No Service Appointment in context.' : 'No active Field Resource for the running user. Add a Field Resource linked to this user’s Service Resource.'}
        </div>
      </RtModal>
    );
  }

  // Dynamic step model: 0 crew · 1 lead time · 2 drive confirm · 3..(2+crew.length) members · last review
  const memberSteps = crew.length;
  const REVIEW = 3 + memberSteps;
  const totalSteps = REVIEW + 1;

  const tDur = rtDur(leadT.travelStart, leadT.travelEnd);
  const jDur = rtDur(leadT.jobStart, leadT.jobEnd);

  // ---- per-step validation gating Next ----
  function canAdvance() {
    if (step === 1) return tDur != null && tDur > 0 && jDur != null && jDur > 0;
    if (step === 2) return !!driveHome;
    if (step >= 3 && step < REVIEW) {
      const id = crew[step - 3];
      const m = members[id] || {};
      const mt = rtDur(m.travelStart, m.travelEnd), mw = rtDur(m.workStart, m.workEnd);
      return mt != null && mt > 0 && mw != null && mw > 0;
    }
    return true;
  }

  // Seed a member's times from the lead the first time their screen shows.
  function ensureMember(id) {
    if (!members[id]) {
      setMembers(prev => ({ ...prev, [id]: { travelStart: leadT.travelStart, travelEnd: leadT.travelEnd, workStart: leadT.jobStart, workEnd: leadT.jobEnd, sameAsLead: true } }));
    }
  }

  function next() {
    if (step === REVIEW) { submit(); return; }
    // [Matt 2026-06-15] Skip the "Confirm drive time" screen (step 2). Return-home
    // is hidden for now; driveHome defaults to 'skip' (no home trip). The step's
    // code is retained — just bypassed in navigation for easy reactivation.
    let nextStep = step === 1 ? 3 : step + 1;
    if (nextStep >= 3 && nextStep < REVIEW) ensureMember(crew[nextStep - 3]);
    setStep(nextStep);
  }
  function back() { if (step > 0) setStep(step === 3 ? 1 : step - 1); }

  // ---- write-back: Travel / Work / Travel-Home rows per tech ----
  function submit() {
    const r2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
    // The FRA datetime fields persist as full ISO datetimes. Travel_Time__c /
    // Job_Time__c are formula-equivalents; the legacy Time-based stamping
    // automation can't parse ISO datetimes, so we stamp the hour values here
    // with a follow-up write. That second write touches only the duration
    // fields (not trigger-watched), so it can't re-fire FRA automations.
    const mk = (frId, type, fields, hours) => {
      const rec = ORG().create('Field_Resource_Appointment__c', {
        Field_Resource__c: frId, Service_Appointment__c: sa.Id, Work_Order__c: wo ? wo.Id : null,
        Entry_Type__c: type, ...fields,
      });
      if (rec && rec.Id && hours && Object.keys(hours).length) {
        try { ORG().update('Field_Resource_Appointment__c', rec.Id, hours); }
        catch (e) { console.warn('[RecordTimeFlow] duration stamp failed', rec.Id, e); }
      }
      return rec;
    };
    const people = [
      { id: lead.Id, t: { travelStart: leadT.travelStart, travelEnd: leadT.travelEnd, workStart: leadT.jobStart, workEnd: leadT.jobEnd } },
      ...crew.map(id => ({ id, t: members[id] || {} })),
    ];
    let n = 0;
    people.forEach(p => {
      const travelMins = rtDur(p.t.travelStart, p.t.travelEnd);
      const workMins   = rtDur(p.t.workStart, p.t.workEnd);
      mk(p.id, 'Travel', {
        Travel_Start__c: rtIso(p.t.travelStart), Travel_End__c: rtIso(p.t.travelEnd), Travel_Home__c: false,
      }, { Travel_Time__c: r2(travelMins == null ? null : travelMins / 60) }); n++;
      mk(p.id, 'Work', {
        Job_Start__c: rtIso(p.t.workStart), Job_End__c: rtIso(p.t.workEnd),
      }, { Job_Time__c: r2(workMins == null ? null : workMins / 60) }); n++;
      if (driveHome === 'enter') {
        mk(p.id, 'Travel Home', {
          Travel_Start__c: rtIso(p.t.travelStart), Travel_End__c: rtIso(p.t.travelEnd), Travel_Home__c: true,
        }, { Travel_Time__c: r2(travelMins == null ? null : (travelMins / 60) * 2) }); n++;   // Travel Home doubles
      }
    });
    pushToast({ kind: 'success', msg: `${n} time ${n === 1 ? 'entry' : 'entries'} recorded for ${people.length} crew member${people.length === 1 ? '' : 's'}.` });
    // FSL flows close on Finish/Submit — no confirmation screen [Matt 2026-06-15].
    // To re-enable the confirmation, restore setDone(true) (the `done` screen below is retained).
    onClose();
  }

  // ---- screen body ----
  let bodyTitle, bodySub, body;
  if (done) {
    return (
      <RtModal onClose={onClose} title="Record Time">
        <div style={{ padding: '48px 24px', textAlign: 'center' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'rgba(46,132,74,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 18px' }}>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke={SFS_OK} strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
          </div>
          <div style={{ fontSize: 20, fontWeight: 700, color: SFS_TEXT }}>Time recorded</div>
          <div style={{ fontSize: 14, color: SFS_MUTED, marginTop: 8, lineHeight: 1.5 }}>Field Resource Appointment records were created for {1 + crew.length} crew member{crew.length ? 's' : ''}.</div>
          <button onClick={onClose} style={{ marginTop: 28, padding: '12px 22px', border: 'none', background: SFS_ORANGE, color: '#fff', borderRadius: 6, fontSize: 15, fontWeight: 600, cursor: 'pointer' }}>Done</button>
        </div>
      </RtModal>
    );
  }

  if (step === 0) {
    bodyTitle = 'Select crew';
    const q = crewSearch.trim().toLowerCase();
    const visible = q ? eligible.filter(fr => String(fr.Name || '').toLowerCase().includes(q)) : eligible;
    body = (
      <div style={{ padding: '0 18px 18px' }}>
        <div style={{ padding: '12px 14px', borderRadius: 10, marginBottom: 12, background: 'rgba(196,111,10,0.08)', border: '1px solid ' + SFS_DIVIDER, fontSize: 13, lineHeight: 1.5, color: SFS_TEXT }}>
          You (<strong>{lead.Name}</strong>) are the crew lead. Tap the crew members who were on this job.
        </div>
        <input type="text" value={crewSearch} onChange={e => setCrewSearch(e.target.value)}
          placeholder="Search crew members…"
          style={{ width: '100%', padding: '11px 12px', border: '1px solid #c9c7c5', borderRadius: 8, fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit', marginBottom: 12, background: '#fff' }} />
        {eligible.length === 0 && <div style={{ color: SFS_MUTED, fontSize: 13, textAlign: 'center', padding: 20 }}>No other active Field Resources.</div>}
        {eligible.length > 0 && visible.length === 0 && <div style={{ color: SFS_MUTED, fontSize: 13, textAlign: 'center', padding: 20 }}>No crew members match “{crewSearch}”.</div>}
        <div style={{ display: 'grid', gap: 8 }}>
          {visible.map(fr => {
            const on = crew.includes(fr.Id);
            return (
              <button key={fr.Id} onClick={() => setCrew(on ? crew.filter(x => x !== fr.Id) : [...crew, fr.Id])}
                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 10, border: '1px solid ' + (on ? SFS_ORANGE : '#dddbda'), background: on ? 'rgba(196,111,10,0.06)' : '#fff', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                <span style={{ width: 22, height: 22, borderRadius: 6, border: '2px solid ' + (on ? SFS_ORANGE : '#c8c6c6'), background: on ? SFS_ORANGE : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {on && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3"><polyline points="20 6 9 17 4 12" /></svg>}
                </span>
                <span style={{ fontSize: 15, fontWeight: 500, color: SFS_TEXT }}>{fr.Name}</span>
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 12, color: SFS_MUTED, marginTop: 14, textAlign: 'center' }}>{crew.length + 1} on crew incl. you</div>
      </div>
    );
  } else if (step === 1) {
    bodyTitle = 'Your time entry';
    bodySub = 'Travel and on-job times for the crew lead.';
    const ti = tDur != null && tDur <= 0, ji = jDur != null && jDur <= 0;
    body = (
      <div style={{ padding: '0 18px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: SFS_BG, borderRadius: 8, marginBottom: 16 }}>
          <span style={{ fontSize: 13, color: SFS_MUTED }}>SA scheduled</span>
          <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 600, color: SFS_TEXT }}>{rtSched(sa)}</span>
        </div>
        <div style={{ fontSize: 12, fontWeight: 700, color: SFS_TEXT, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>Travel</div>
        <RtDateTimeField label="Travel start" value={leadT.travelStart} onChange={v => setLeadT({ ...leadT, travelStart: v })} invalid={ti} />
        <RtDateTimeField label="Travel end" value={leadT.travelEnd} onChange={v => setLeadT({ ...leadT, travelEnd: v })} invalid={ti} />
        <RtDurPill label="Travel time" mins={tDur} warn={tDur != null && tDur > 60} />
        {ti && <div style={{ fontSize: 12, color: SFS_DANGER, marginTop: 6 }}>Travel end must be after travel start.</div>}
        <div style={{ fontSize: 12, fontWeight: 700, color: SFS_TEXT, textTransform: 'uppercase', letterSpacing: '0.05em', margin: '18px 0 8px' }}>On the job</div>
        <RtDateTimeField label="Job start" value={leadT.jobStart} onChange={v => setLeadT({ ...leadT, jobStart: v })} invalid={ji} />
        <RtDateTimeField label="Job end" value={leadT.jobEnd} onChange={v => setLeadT({ ...leadT, jobEnd: v })} invalid={ji} />
        <RtDurPill label="Job time" mins={jDur} warn={jDur != null && jDur >= 18 * 60} />
        {ji && <div style={{ fontSize: 12, color: SFS_DANGER, marginTop: 6 }}>Job end must be after job start.</div>}
      </div>
    );
  } else if (step === 2) {
    bodyTitle = 'Confirm drive time';
    bodySub = `Your travel was ${rtFmtDur(tDur)}. Log a drive-time-home entry?`;
    body = (
      <div style={{ padding: '0 18px 18px' }}>
        {[
          { k: 'enter', t: 'Log drive-time home entry', s: 'Creates a Travel Home FRA (Travel Home doubles travel time)' },
          { k: 'skip', t: 'Skip drive-time home entry', s: 'No return-travel record' },
        ].map(o => {
          const sel = driveHome === o.k;
          return (
            <button key={o.k} onClick={() => setDriveHome(o.k)}
              style={{ width: '100%', display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px', borderRadius: 10, border: '1px solid ' + (sel ? SFS_ORANGE : '#dddbda'), background: sel ? 'rgba(196,111,10,0.06)' : '#fff', cursor: 'pointer', textAlign: 'left', marginBottom: 10, fontFamily: 'inherit' }}>
              <span style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid ' + (sel ? SFS_ORANGE : '#c8c6c6'), flexShrink: 0, marginTop: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {sel && <span style={{ width: 10, height: 10, borderRadius: '50%', background: SFS_ORANGE }} />}
              </span>
              <span style={{ flex: 1 }}>
                <span style={{ display: 'block', fontSize: 15, fontWeight: 600, color: SFS_TEXT }}>{o.t}</span>
                <span style={{ display: 'block', fontSize: 12, color: SFS_MUTED, marginTop: 2 }}>{o.s}</span>
              </span>
            </button>
          );
        })}
      </div>
    );
  } else if (step >= 3 && step < REVIEW) {
    const fr = ORG().get('Field_Resource__c', crew[step - 3]);
    const m = members[fr.Id] || {};
    const setM = (patch) => setMembers(prev => ({ ...prev, [fr.Id]: { ...(prev[fr.Id] || {}), ...patch } }));
    const mt = rtDur(m.travelStart, m.travelEnd), mw = rtDur(m.workStart, m.workEnd);
    bodyTitle = fr.Name;
    bodySub = `Crew member ${step - 2} of ${memberSteps} · travel & work time`;
    body = (
      <div style={{ padding: '0 18px 18px' }}>
        <button onClick={() => setM({ travelStart: leadT.travelStart, travelEnd: leadT.travelEnd, workStart: leadT.jobStart, workEnd: leadT.jobEnd, sameAsLead: true })}
          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '11px 14px', borderRadius: 10, border: '1px solid ' + (m.sameAsLead ? SFS_ORANGE : '#dddbda'), background: m.sameAsLead ? 'rgba(196,111,10,0.06)' : '#fff', cursor: 'pointer', marginBottom: 14, fontFamily: 'inherit', textAlign: 'left' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={SFS_ORANGE} strokeWidth="2"><polyline points="20 6 9 17 4 12" /></svg>
          <span style={{ flex: 1 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: SFS_ORANGE }}>{m.sameAsLead ? "Using lead’s times" : "Reset to lead’s times"}</span>
            <span style={{ display: 'block', fontSize: 11, color: SFS_MUTED, marginTop: 1 }}>{lead.Name.split(' ')[0]}: {rtFmt12(leadT.travelStart)} travel · {rtFmt12(leadT.jobStart)}–{rtFmt12(leadT.jobEnd)} job</span>
          </span>
        </button>
        <div style={{ fontSize: 12, fontWeight: 700, color: SFS_TEXT, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>Travel</div>
        <RtDateTimeField label="Travel start" value={m.travelStart} onChange={v => setM({ travelStart: v, sameAsLead: false })} invalid={mt != null && mt <= 0} />
        <RtDateTimeField label="Travel end" value={m.travelEnd} onChange={v => setM({ travelEnd: v, sameAsLead: false })} invalid={mt != null && mt <= 0} />
        <RtDurPill label="Travel" mins={mt} warn={mt != null && mt > 60} />
        <div style={{ fontSize: 12, fontWeight: 700, color: SFS_TEXT, textTransform: 'uppercase', letterSpacing: '0.05em', margin: '18px 0 8px' }}>Work</div>
        <RtDateTimeField label="Work start" value={m.workStart} onChange={v => setM({ workStart: v, sameAsLead: false })} invalid={mw != null && mw <= 0} />
        <RtDateTimeField label="Work end" value={m.workEnd} onChange={v => setM({ workEnd: v, sameAsLead: false })} invalid={mw != null && mw <= 0} />
        <RtDurPill label="Work" mins={mw} />
      </div>
    );
  } else if (step === REVIEW) {
    bodyTitle = 'Review & submit';
    bodySub = 'These Field Resource Appointment rows will be created.';
    const people = [{ id: lead.Id, name: lead.Name, t: { travelStart: leadT.travelStart, travelEnd: leadT.travelEnd, workStart: leadT.jobStart, workEnd: leadT.jobEnd } },
    ...crew.map(id => ({ id, name: ORG().get('Field_Resource__c', id)?.Name, t: members[id] || {} }))];
    body = (
      <div style={{ padding: '0 18px 18px' }}>
        {people.map(p => (
          <div key={p.id} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: SFS_TEXT, marginBottom: 6 }}>{p.name}</div>
            <RtReviewRow type="Travel" detail={`${rtFmtDate(p.t.travelStart)} ${rtFmt12(p.t.travelStart)} – ${rtFmt12(p.t.travelEnd)} (${rtFmtDur(rtDur(p.t.travelStart, p.t.travelEnd))})`} />
            <RtReviewRow type="Work" detail={`${rtFmtDate(p.t.workStart)} ${rtFmt12(p.t.workStart)} – ${rtFmt12(p.t.workEnd)} (${rtFmtDur(rtDur(p.t.workStart, p.t.workEnd))})`} />
            {driveHome === 'enter' && <RtReviewRow type="Travel Home" detail={`round trip · doubled`} />}
          </div>
        ))}
        <div style={{ fontSize: 12, color: SFS_MUTED, textAlign: 'center', marginTop: 6 }}>
          {people.length * (driveHome === 'enter' ? 3 : 2)} FRA rows · SA {sa.AppointmentNumber || ''}
        </div>
      </div>
    );
  }

  const advanceLabel = step === REVIEW ? 'Submit' : 'Next';
  return (
    <RtModal onClose={onClose} title="Record Time" step={step} total={totalSteps} flowName={(wo && wo.Subject) || ''}>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {(bodyTitle || bodySub) && (
          <div style={{ padding: '14px 18px 6px' }}>
            {bodyTitle && <div style={{ fontSize: 21, fontWeight: 700, color: SFS_TEXT, letterSpacing: '-0.01em' }}>{bodyTitle}</div>}
            {bodySub && <div style={{ fontSize: 13, color: SFS_MUTED, marginTop: 4, lineHeight: 1.45 }}>{bodySub}</div>}
          </div>
        )}
        {body}
      </div>
      <div style={{ display: 'flex', gap: 10, padding: '12px 18px', borderTop: '1px solid ' + SFS_DIVIDER, background: '#fff' }}>
        {step > 0 && <button onClick={back} style={{ padding: '12px 18px', border: '1px solid #c9c7c5', background: '#fff', color: SFS_TEXT, borderRadius: 6, fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Back</button>}
        <button onClick={next} disabled={!canAdvance()}
          style={{ flex: 1, padding: '12px 18px', border: 'none', background: canAdvance() ? SFS_ORANGE : '#e0ddd9', color: canAdvance() ? '#fff' : '#a8a8a8', borderRadius: 6, fontSize: 15, fontWeight: 600, cursor: canAdvance() ? 'pointer' : 'default', fontFamily: 'inherit' }}>
          {advanceLabel}
        </button>
      </div>
    </RtModal>
  );
}

function rtSched(sa) {
  try {
    const s = sa.SchedStartTime ? new Date(sa.SchedStartTime).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '—';
    const e = sa.SchedEndTime ? new Date(sa.SchedEndTime).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
    return e ? `${s} – ${e}` : s;
  } catch (_) { return '—'; }
}

function RtReviewRow({ type, detail }) {
  const color = type === 'Work' ? SFS_OK : type === 'Travel Home' ? SFS_ORANGE : SFS_LINK;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', border: '1px solid ' + SFS_DIVIDER, borderRadius: 8, marginBottom: 6, background: '#fff' }}>
      <span style={{ width: 4, height: 26, borderRadius: 2, background: color, flexShrink: 0 }} />
      <span style={{ fontSize: 13, fontWeight: 600, color: SFS_TEXT, width: 96 }}>{type}</span>
      <span style={{ fontSize: 12, color: SFS_MUTED, marginLeft: 'auto' }}>{detail}</span>
    </div>
  );
}

// Full-screen modal shell over the mobile app.
function RtModal({ title, step, total, flowName, onClose, children }) {
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#fff', display: 'flex', flexDirection: 'column', zIndex: 40 }}>
      <div style={{ background: SFS_ORANGE, color: '#fff', padding: '12px 16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', padding: 0, display: 'flex' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, opacity: .85, letterSpacing: '.6px' }}>{(flowName || 'SERVICE WALKTHROUGH').toUpperCase()}</div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>{title}</div>
          </div>
          {total != null && <div style={{ fontSize: 12, fontWeight: 600, opacity: .9 }}>{step + 1}/{total}</div>}
        </div>
        {total != null && (
          <div style={{ height: 3, background: 'rgba(255,255,255,.3)', borderRadius: 2, marginTop: 10, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: ((step + 1) / total * 100) + '%', background: '#fff', transition: 'width .2s' }} />
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

registerComponent('RecordTimeFlow', RecordTimeFlow);

})();
