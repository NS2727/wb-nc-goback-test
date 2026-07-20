// @salesforce-equivalent: SharinPix managed-package LWCs (Form Launcher, Form In Progress, PDF Form Launcher) + Form Response viewer
// @consumes: sharinpix__Form_Template__c, sharinpix__Form_Element__c, sharinpix__Form_In_Progress__c, sharinpix__Form_Response__c, sharinpix__Form_Answer__c
// §2.9 SharinPix Forms. The managed package can't run in the POC, so these are
// faithful stand-ins: real object/relationship model + a working in-POC fill UI
// that materializes Form Response + Form Answer records on submit.

(function () {
const SPX = '#1b5e9b';      // SharinPix-ish blue
const SPX_DK = '#16456f';
const TXT = '#16325c';
const MUTED = '#706e6b';
const DIV = '#e5e5e5';
const OK = '#2e844a';

// ---------- helpers ----------
function spxTemplatesFor(sobj) {
  return ORG().query('sharinpix__Form_Template__c', {})
    .filter(t => t.sharinpix__Active__c && (!t.sharinpix__Scoped_Object__c || t.sharinpix__Scoped_Object__c === sobj));
}
function spxElements(tplId) {
  return ORG().query('sharinpix__Form_Element__c', {})
    .filter(e => e.sharinpix__Form_Template__c === tplId)
    .sort((a, b) => (a.sharinpix__Order__c || 0) - (b.sharinpix__Order__c || 0));
}
function spxParentField(sobj) {
  return sobj === 'ServiceAppointment' ? 'sharinpix__Service_Appointment__c'
    : sobj === 'Permit__c' ? 'sharinpix__Permit__c'
    : 'sharinpix__Work_Order__c';
}
function spxParseOptions(raw) {
  if (!raw) return [];
  return String(raw).split(';').map(s => s.trim()).filter(Boolean).map(tok => {
    const i = tok.indexOf(':');
    return i > -1 ? { label: tok.slice(0, i), value: tok.slice(i + 1) } : { label: tok, value: tok };
  });
}

// C15/C12-comment: resolve crew lead name for "Technician Name above Signature"
function spxCrewLeadName(parentId, sobj) {
  try {
    const saId = sobj === 'ServiceAppointment' ? parentId : null;
    if (saId) {
      const ars = (ORG().query('AssignedResource', {}) || []).filter(ar => ar.ServiceAppointmentId === saId);
      for (const ar of ars) {
        // Prefer crew leader from ServiceCrewMember
        if (ar.ServiceCrewId) {
          const scm = (ORG().query('ServiceCrewMember', {}) || []).find(m => m.ServiceCrewId === ar.ServiceCrewId && m.IsLeader);
          if (scm?.TechnicianId) {
            const sr = ORG().get('ServiceResource', scm.TechnicianId);
            if (sr?.Name) return sr.Name;
          }
        }
        // Fallback: first assigned SR
        if (ar.ServiceResourceId) {
          const sr = ORG().get('ServiceResource', ar.ServiceResourceId);
          if (sr?.Name) return sr.Name;
        }
      }
    }
    // Last-resort: active user's ServiceResource
    const uid = PERMS()?.getActiveUserId?.();
    const sr = uid && ((ORG().query('ServiceResource', {}) || []).find(s => s.RelatedRecordId === uid));
    return sr?.Name || '';
  } catch(_) { return ''; }
}

// §2.9 / #3 — SharinPix Forms "Default or Prefill Values" (native feature).
// Builds a { elementApiName: value } map seeded from the launch context so the
// crew doesn't re-type known facts. Maps:
//   · Builder        → Work Order's Account (the builder; for a Lot account we
//                      climb to the parent builder account)
//   · Job / WO #     → WorkOrder.WorkOrderNumber
//   · Done-by / tech → resolved crew-lead name
//   · Date           → today
// Recognized by api-name pattern, so it works across the Layout Checklist
// (builder / job_number / layout_done_by / layout_date) and sibling forms
// (rough_in_done_by, trim_date, technician, etc.). Selects, signatures,
// photos and actions are never prefilled.
function spxPrefill(elements, parentId, sobj, techName) {
  const out = {};
  try {
    const woId = sobj === 'ServiceAppointment'
      ? (parentId && ORG().get('ServiceAppointment', parentId))?.WorkOrderId
      : (sobj === 'WorkOrder' ? parentId : null);
    const wo = woId ? ORG().get('WorkOrder', woId) : null;
    const acctId = sobj === 'ServiceAppointment'
      ? ((parentId && ORG().get('ServiceAppointment', parentId))?.AccountId || wo?.AccountId)
      : wo?.AccountId;
    let acct = acctId ? ORG().get('Account', acctId) : null;
    // Builder = the WO Account; if that account is a Lot, climb to the builder.
    let builderName = acct?.Name || '';
    if (acct && acct.Type === 'Lot' && acct.ParentId) {
      const parent = ORG().get('Account', acct.ParentId);
      if (parent?.Name) builderName = parent.Name;
    }
    const jobNo = wo?.WorkOrderNumber || '';
    const today = new Date().toISOString().slice(0, 10);
    // Plan # + Furnace/Air-Handler location from the WO's linked OFP (and its
    // primary system) — for the Material List take-off header. Best-effort.
    const ofp = wo && wo.Opportunity_Floor_Plan__c ? ORG().get('Opportunity_Floor_Plan__c', wo.Opportunity_Floor_Plan__c) : null;
    const planNo = (ofp && ofp.Plan_Number__c) || wo?.Plan_Number__c || '';
    let furnaceIn = '';
    if (ofp) {
      const systems = ORG().query('Opp_FP_System__c', {})
        .filter(s => s.Opportunity_Floor_Plan__c === ofp.Id)
        .sort((a, b) => (a.System_Number__c || 0) - (b.System_Number__c || 0));
      furnaceIn = (systems[0] && systems[0].Air_Handler_Location__c) || '';
    }

    const SKIP_TYPES = new Set(['Signature', 'Photo', 'Image', 'action', 'decoration']);
    for (const e of (elements || [])) {
      if (SKIP_TYPES.has(e.sharinpix__Element_Type__c)) continue;
      const api = String(e.sharinpix__Element_Api_Name__c || '').toLowerCase();
      if (!api) continue;
      let val = null;
      if (/builder/.test(api)) val = builderName;
      else if (api === 'plan') val = planNo;
      else if (api === 'furnace_in') val = furnaceIn;
      else if (/(job_?(number|no|#)?|work_?order|wo_?(number|no|#))/.test(api) && /job|wo|work/.test(api)) val = jobNo;
      else if (/(done_by|completed_by|performed_by|technician|tech_name|\btech\b|installer|inspector|signed_by|name)/.test(api)) val = techName || '';
      else if (/date/.test(api) && !/due|update|expir/.test(api)) val = today;
      if (val) out[e.sharinpix__Element_Api_Name__c] = val;
    }
  } catch (_) { /* prefill is best-effort */ }
  return out;
}

// ---------- Form Launcher LWC (desktop, on the parent record page) ----------
function SharinPixFormLauncher({ record, sobj, id }) {
  useOrg();
  const [fill, setFill] = useState(null);      // {tplId, draftId?}
  const templates = spxTemplatesFor(sobj);
  const parentField = spxParentField(sobj);
  const token = record && record.sharinpix__Form_Token__c;
  const responses = ORG().query('sharinpix__Form_Response__c', {}).filter(r => r[parentField] === id);
  const drafts = ORG().query('sharinpix__Form_In_Progress__c', {}).filter(r => r[parentField] === id && r.sharinpix__Status__c === 'In Progress');

  return (
    <div className="tile">
      <div className="tile-head" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid ' + DIV }}>
        <span style={{ width: 22, height: 22, borderRadius: 5, background: SPX, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700 }}>S</span>
        <span style={{ fontWeight: 700, color: TXT, fontSize: 14 }}>SharinPix Forms</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: MUTED }}>{token ? 'token: ' + token : 'no token'}</span>
      </div>
      <div style={{ padding: 14 }}>
        {templates.length === 0 && <div style={{ color: MUTED, fontSize: 13 }}>No active form templates scoped to {sobj}.</div>}
        <div style={{ display: 'grid', gap: 8 }}>
          {templates.map(t => {
            const draft = drafts.find(d => d.sharinpix__Form_Template__c === t.Id);
            return (
              <div key={t.Id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid ' + DIV, borderRadius: 8 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: TXT }}>{t.Name}</div>
                  <div style={{ fontSize: 12, color: MUTED }}>{(t.sharinpix__Element_Count__c || spxElements(t.Id).length)} elements{draft ? ' · draft in progress' : ''}</div>
                </div>
                {draft && <button className="btn btn-sm" onClick={() => setFill({ tplId: t.Id, draftId: draft.Id })}>Continue</button>}
                <button className="btn btn-sm primary" style={{ background: SPX, borderColor: SPX }} onClick={() => setFill({ tplId: t.Id })}>Fill Form</button>
              </div>
            );
          })}
        </div>
        {responses.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: MUTED, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 }}>Submitted Responses</div>
            <div style={{ display: 'grid', gap: 6 }}>
              {responses.map(r => (
                <a key={r.Id} className="link" style={{ display: 'flex', gap: 10, fontSize: 13, padding: '6px 0' }} onClick={() => navigate('#/o/sharinpix__Form_Response__c/' + r.Id)}>
                  <span style={{ fontWeight: 600 }}>{r.Name}</span>
                  <span style={{ color: MUTED }}>{r.sharinpix__Submitted_Date__c ? new Date(r.sharinpix__Submitted_Date__c).toLocaleDateString() : ''}</span>
                  <span style={{ marginLeft: 'auto', color: MUTED }}>{r.sharinpix__Answer_Count__c || 0} answers</span>
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
      {fill && <SharinPixFormFill tplId={fill.tplId} draftId={fill.draftId} sobj={sobj} parentId={id} onClose={() => setFill(null)} />}
    </div>
  );
}

// ---------- The working fill UI ----------
function SharinPixFormFill({ tplId, draftId, sobj, parentId, onClose, mobile }) {
  useOrg();
  const tpl = ORG().get('sharinpix__Form_Template__c', tplId);
  const elements = useMemo(() => spxElements(tplId), [tplId]);
  // Item 3a — collapsible sections for the 199-element Material Request template.
  // Group everything after the title decoration into sections at each subsequent
  // decoration boundary. Fields between the title and the first section header stay
  // always-visible "intro" fields (Builder, Plan, Furnace In, … — job-identifying
  // context, not a duct category). Scoped to this one template by id.
  const MATERIALS_TPL_ID = 'a14000000000020';
  const sections = useMemo(() => {
    if (tplId !== MATERIALS_TPL_ID) return null;
    const intro = []; const groups = []; let current = null;
    elements.forEach(e => {
      if (e.sharinpix__Element_Type__c === 'decoration' && e.sharinpix__Element_Api_Name__c !== 'title') {
        current = { header: e, items: [] }; groups.push(current);
      } else if (current) current.items.push(e);
      else intro.push(e);
    });
    return { intro, groups };
  }, [tplId, elements]);
  const [openSections, setOpenSections] = useState({});   // everything collapsed by default
  const draft = draftId ? ORG().get('sharinpix__Form_In_Progress__c', draftId) : null;
  // C15/C12-comment: crew lead name shown above signature + used by prefill.
  const techNameInit = spxCrewLeadName(parentId, sobj);
  const [answers, setAnswers] = useState(() => {
    // #3 — seed native "Default or Prefill Values" from the launch context.
    const prefill = spxPrefill(elements, parentId, sobj, techNameInit);
    if (draft && draft.sharinpix__Draft_Answers__c) {
      try {
        const saved = JSON.parse(draft.sharinpix__Draft_Answers__c);
        // Saved draft answers win; prefill only backfills untouched fields.
        return { ...prefill, ...saved };
      } catch (e) {}
    }
    return prefill;
  });
  const [done, setDone] = useState(null);     // created response Id
  // Round-9/Hannah: a form already submitted for this SA/WO re-opens READ-ONLY
  // (with a "Start New Response" affordance) instead of prompting a re-fill.
  const [startNew, setStartNew] = useState(false);
  // Tablet form factor → two-column element grid (mobile shell only).
  const [ff, setFf] = useState(() => (window.POC_FORM_FACTOR ? window.POC_FORM_FACTOR.get() : 'phone'));
  useEffect(() => (window.POC_FORM_FACTOR ? window.POC_FORM_FACTOR.subscribe(setFf) : undefined), []);
  const parentField = spxParentField(sobj);
  const setA = (api, v) => setAnswers(p => ({ ...p, [api]: v }));
  // C15/C12-comment: crew lead name shown above signature
  const techName = React.useMemo(() => spxCrewLeadName(parentId, sobj), [parentId, sobj]);

  // Resolve the WO behind the launch context once — used for response linkage
  // and for matching prior submissions launched from either the SA or the WO.
  const woIdCtx = sobj === 'ServiceAppointment'
    ? ((parentId && ORG().get('ServiceAppointment', parentId))?.WorkOrderId || null)
    : (sobj === 'WorkOrder' ? parentId : null);
  const prior = (() => {
    if (draftId || done) return null;   // continuing a draft / just submitted — not a re-open
    const rows = (ORG().query('sharinpix__Form_Response__c', {}) || [])
      .filter(r => r.sharinpix__Form_Template__c === tplId && (
        (parentId && r[parentField] === parentId) ||
        (woIdCtx && r.sharinpix__Work_Order__c === woIdCtx)
      ))
      .sort((a, b) => String(b.sharinpix__Submitted_Date__c || '').localeCompare(String(a.sharinpix__Submitted_Date__c || '')));
    return rows[0] || null;
  })();

  const questions = elements.filter(e => e.sharinpix__Element_Type__c !== 'decoration');
  const missing = questions.filter(e => e.sharinpix__Required__c && !answers[e.sharinpix__Element_Api_Name__c]);

  function saveDraft() {
    const payload = JSON.stringify(answers);
    if (draftId) ORG().update('sharinpix__Form_In_Progress__c', draftId, { sharinpix__Draft_Answers__c: payload });
    else {
      ORG().create('sharinpix__Form_In_Progress__c', {
        sharinpix__Form_Template__c: tplId, [parentField]: parentId,
        sharinpix__Parent_Type__c: sobj, sharinpix__Status__c: 'In Progress', sharinpix__Draft_Answers__c: payload,
      });
    }
    pushToast({ kind: 'success', msg: 'Draft saved (Form In Progress).' });
    onClose();
  }

  function submit() {
    if (missing.length) { pushToast({ kind: 'warn', msg: missing.length + ' required answer(s) missing.' }); return; }
    const uid = PERMS()?.getActiveUserId?.();
    // C15/C35: PDF stays in the POC — no redirect to app.sharinpix.com
    const _pdfStub = '#/o/sharinpix__Form_Response__c/pending';
    // Round-9: the response carries BOTH the launch parent (SA the tech
    // launched from, or the WO) AND the Work Order, so it lands on the WO
    // record as well as the appointment.
    const resp = ORG().create('sharinpix__Form_Response__c', {
      sharinpix__Form_Template__c: tplId, [parentField]: parentId, sharinpix__Parent_Type__c: sobj,
      sharinpix__Submitted_Date__c: new Date().toISOString(), sharinpix__Submitted_By__c: uid,
      sharinpix__Pdf_Url__c: _pdfStub,
      ...(woIdCtx ? { sharinpix__Work_Order__c: woIdCtx } : {}),
    });
    let ord = 0;
    questions.forEach(e => {
      const api = e.sharinpix__Element_Api_Name__c;
      const val = answers[api];
      if (val == null || val === '') return;            // only answered questions materialize
      ord++;
      const isAction = e.sharinpix__Element_Type__c === 'action';
      // Item 3b — real photo capture stores a `data:image/...;base64,...` string as the
      // answer value. Persist it into Media_Url (the field the response viewer + the
      // generic Url renderer thumbnail off of); keep the human-readable Value short so
      // related-list cells don't dump a wall of base64.
      const isRealCapture = isAction && typeof val === 'string' && val.indexOf('data:image') === 0;
      ORG().create('sharinpix__Form_Answer__c', {
        sharinpix__Form_Response__c: resp.Id, sharinpix__Element_Api_Name__c: api,
        sharinpix__Question__c: e.Name, sharinpix__Question_Type__c: isAction ? (e.sharinpix__Action_Type__c || 'Action') : (e.sharinpix__Question_Type__c || 'Text'),
        sharinpix__Value__c: isRealCapture ? 'Photo attached' : (Array.isArray(val) ? val.join('; ') : String(val)),
        sharinpix__Media_Url__c: isRealCapture ? val : (isAction ? ('https://app.sharinpix.com/img/' + resp.Name + '-' + api + (e.sharinpix__Action_Type__c === 'Signature' ? '.png' : '.jpg')) : null),
        sharinpix__Order__c: ord,
      });
    });
    if (draftId) ORG().update('sharinpix__Form_In_Progress__c', draftId, { sharinpix__Status__c: 'Submitted', sharinpix__Form_Response__c: resp.Id });
    // C15/Q26 → round-9: pass/fail handling (QC date stamping + Task creation)
    // is driven off the sharinpix__Form_Answer__c insert through the runtime
    // automation bus (automations/nc-phase-tasks.jsx — NC_QC_PassFail_FormAnswer).
    // The fragile 'spx:passfail' DOM CustomEvent hand-off was removed.
    pushToast({ kind: 'success', msg: 'Form submitted — ' + resp.Name + ' (' + ord + ' answers).' });
    setDone(resp.Id);
  }

  const shell = mobile
    ? { position: 'absolute', inset: 0, zIndex: 50, background: '#fff', display: 'flex', flexDirection: 'column' }
    : { position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' };
  const panel = mobile
    ? { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }
    : { width: 'min(680px, 94vw)', maxHeight: '92vh', background: '#fff', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden' };

  // Item 3a — two columns when there's room: desktop admin surface (!mobile) OR the
  // tablet form factor. The old `mobile && ff === 'tablet'` only ever fired inside a
  // simulated mobile-tablet shell and left the wide desktop modal stuck at one column.
  const spxGridCols = (!mobile || ff === 'tablet') ? '1fr 1fr' : '1fr';
  // Render one element into the grid; wide elements (titles, guidance, long text,
  // signature) span the full row.
  const renderSpxEl = (e) => {
    const t = e.sharinpix__Element_Type__c;
    const wide = t === 'decoration'
      || (t === 'action' && e.sharinpix__Action_Type__c === 'Signature')
      || e.sharinpix__Question_Type__c === 'Long Text';
    return (
      <div key={e.Id} style={{ gridColumn: wide ? '1 / -1' : 'auto', minWidth: 0 }}>
        <SpxElement el={e} value={answers[e.sharinpix__Element_Api_Name__c]} onChange={(v) => setA(e.sharinpix__Element_Api_Name__c, v)} techName={techName} />
      </div>
    );
  };

  return (
    <div style={shell} onMouseDown={mobile ? undefined : (e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={panel}>
        <div style={{ background: SPX, color: '#fff', padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', padding: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, opacity: .85, letterSpacing: '.5px' }}>SHARINPIX FORM</div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{tpl ? tpl.Name : 'Form'}</div>
          </div>
        </div>

        {done ? (
          <div style={{ padding: '48px 24px', textAlign: 'center' }}>
            <div style={{ width: 60, height: 60, borderRadius: '50%', background: 'rgba(46,132,74,.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke={OK} strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
            </div>
            <div style={{ fontSize: 19, fontWeight: 700, color: TXT }}>Form submitted</div>
            <div style={{ fontSize: 13, color: MUTED, marginTop: 6 }}>A Form Response and its Answers were created.</div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 24 }}>
              <button className="btn" onClick={onClose}>Close</button>
              <button className="btn primary" style={{ background: SPX, borderColor: SPX }} onClick={() => { onClose(); navigate('#/o/sharinpix__Form_Response__c/' + done); }}>View Response</button>
            </div>
          </div>
        ) : (prior && !startNew) ? (
          // Read-only re-open: this template already has a submitted response
          // for this SA/WO — show the completed answers, PDF-style.
          <SpxCompletedSheet resp={prior} tpl={tpl} onClose={onClose} onStartNew={() => setStartNew(true)} />
        ) : (
          <>
            <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px', background: '#fafafa' }}>
              {sections ? (
                // Item 3a — intro fields always visible, then one collapsible card per section.
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: spxGridCols, columnGap: 14, alignContent: 'start' }}>
                    {sections.intro.map(renderSpxEl)}
                  </div>
                  {sections.groups.map(g => {
                    const isOpen = !!openSections[g.header.Id];
                    const answered = g.items.filter(it => {
                      const v = answers[it.sharinpix__Element_Api_Name__c];
                      return v != null && v !== '' && !(Array.isArray(v) && v.length === 0);
                    }).length;
                    return (
                      <div key={g.header.Id} style={{ border: '1px solid ' + DIV, borderRadius: 10, marginTop: 10, background: '#fff', overflow: 'hidden' }}>
                        <button onClick={() => setOpenSections(o => ({ ...o, [g.header.Id]: !o[g.header.Id] }))}
                          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', background: '#f5f8fb', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                          <span style={{ fontSize: 12, color: SPX, width: 12 }}>{isOpen ? '▼' : '▶'}</span>
                          <span style={{ flex: 1, fontSize: 14, fontWeight: 700, color: TXT }}>{g.header.Name}</span>
                          {answered > 0 && <span style={{ fontSize: 11, fontWeight: 700, color: OK, background: 'rgba(46,132,74,.12)', borderRadius: 10, padding: '1px 9px' }}>{answered} added</span>}
                        </button>
                        {isOpen && (
                          <div style={{ padding: '12px 14px', display: 'grid', gridTemplateColumns: spxGridCols, columnGap: 14, alignContent: 'start' }}>
                            {g.items.map(renderSpxEl)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: spxGridCols, columnGap: 14, alignContent: 'start' }}>
                  {elements.map(renderSpxEl)}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 10, padding: '12px 18px', borderTop: '1px solid ' + DIV, background: '#fff' }}>
              <button className="btn" onClick={saveDraft}>Save draft</button>
              <span style={{ flex: 1 }} />
              {missing.length > 0 && <span style={{ alignSelf: 'center', fontSize: 12, color: MUTED }}>{missing.length} required left</span>}
              <button className="btn primary" style={{ background: missing.length ? '#b9c6d4' : SPX, borderColor: missing.length ? '#b9c6d4' : SPX }} onClick={submit}>Submit</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- completed-response read-only sheet (re-open behavior) ----------
// Renders inside the SharinPixFormFill panel when the launched template was
// already submitted for this SA/WO. Clean "PDF-style" sheet with a header +
// answer rows, plus a "Start New Response" affordance.
function SpxCompletedSheet({ resp, tpl, onClose, onStartNew }) {
  useOrg();
  const answers = (ORG().query('sharinpix__Form_Answer__c', {}) || [])
    .filter(a => a.sharinpix__Form_Response__c === resp.Id)
    .sort((a, b) => (a.sharinpix__Order__c || 0) - (b.sharinpix__Order__c || 0));
  const by = resp.sharinpix__Submitted_By__c ? ORG().get('User', resp.sharinpix__Submitted_By__c) : null;
  const when = resp.sharinpix__Submitted_Date__c ? new Date(resp.sharinpix__Submitted_Date__c).toLocaleString() : '';
  return (
    <>
      <div style={{ flex: 1, overflowY: 'auto', padding: '16px 18px', background: '#e9edf1' }}>
        <div style={{ background: '#fff', borderRadius: 8, boxShadow: '0 1px 4px rgba(0,0,0,.12)', overflow: 'hidden' }}>
          <div style={{ padding: '16px 18px', borderBottom: '2px solid ' + SPX }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: SPX, letterSpacing: '.06em', textTransform: 'uppercase' }}>Completed Form Response</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: TXT, marginTop: 4 }}>{tpl ? tpl.Name : 'Form'}</div>
            <div style={{ fontSize: 12, color: MUTED, marginTop: 6, lineHeight: 1.5 }}>
              {resp.Name}{when ? ' · Submitted ' + when : ''}{by ? ' · ' + by.Name : ''}
            </div>
          </div>
          <div style={{ padding: '6px 18px 12px' }}>
            {answers.length === 0 && <div style={{ color: MUTED, fontSize: 13, padding: '12px 0' }}>No answers recorded.</div>}
            {answers.map(a => (
              <div key={a.Id} style={{ display: 'flex', gap: 14, padding: '10px 0', borderBottom: '1px solid #f0f0f0' }}>
                <div style={{ flex: 1, fontSize: 13, color: TXT, fontWeight: 600 }}>{a.sharinpix__Question__c}
                  <span style={{ display: 'block', fontSize: 10, color: MUTED, fontWeight: 400 }}>{a.sharinpix__Question_Type__c}</span>
                </div>
                <div style={{ flex: 1, fontSize: 13, color: '#444' }}>
                  {a.sharinpix__Media_Url__c
                    ? <span style={{ color: SPX }}>📎 {a.sharinpix__Value__c}</span>
                    : (a.sharinpix__Value__c || '—')}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ fontSize: 11, color: MUTED, textAlign: 'center', marginTop: 10, lineHeight: 1.4 }}>
          This form was already submitted for this record — answers are read-only.
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, padding: '12px 18px', borderTop: '1px solid ' + DIV, background: '#fff' }}>
        <button className="btn" onClick={onClose}>Close</button>
        <span style={{ flex: 1 }} />
        <button className="btn primary" style={{ background: SPX, borderColor: SPX }} onClick={onStartNew}>Start New Response</button>
      </div>
    </>
  );
}

// ---------- one element renderer ----------
function SpxElement({ el, value, onChange, techName }) {
  // Defensive normalization — seed reworks may use lowercase type tokens
  // (photo / signature / picklist / yn / longtext …). Map them onto the
  // canonical decoration / question / action model so nothing crashes.
  let type = el.sharinpix__Element_Type__c;
  let actionType = el.sharinpix__Action_Type__c;
  const rawType = String(type || 'question').toLowerCase();
  if (rawType === 'photo' || rawType === 'sketch' || rawType === 'scan') {
    type = 'action'; actionType = actionType || (rawType.charAt(0).toUpperCase() + rawType.slice(1));
  } else if (rawType === 'signature') {
    type = 'action'; actionType = actionType || 'Signature';
  } else if (rawType === 'decoration' || rawType === 'action') {
    type = rawType;
  } else {
    type = 'question';
  }
  const TXTc = '#16325c', M = '#706e6b';
  if (type === 'decoration') {
    const isTitle = (el.sharinpix__Element_Api_Name__c === 'title');
    return isTitle
      ? <div style={{ fontSize: 18, fontWeight: 700, color: TXTc, margin: '4px 0 10px' }}>{el.Name}</div>
      : <div style={{ fontSize: 13, color: M, lineHeight: 1.5, margin: '0 0 14px', padding: '8px 12px', background: '#eef4f9', borderRadius: 8 }}>{el.Name}</div>;
  }
  const label = (
    <div style={{ fontSize: 13, fontWeight: 600, color: TXTc, marginBottom: 6 }}>
      {el.Name}{el.sharinpix__Required__c && <span style={{ color: '#c23934' }}> *</span>}
      {el.sharinpix__Guidance__c && <span style={{ display: 'block', fontSize: 11, color: M, fontWeight: 400, marginTop: 2 }}>{el.sharinpix__Guidance__c}</span>}
    </div>
  );
  const inp = { width: '100%', padding: '9px 11px', border: '1px solid #c9c7c5', borderRadius: 6, fontSize: 14, boxSizing: 'border-box', fontFamily: 'inherit', background: '#fff' };
  let control = null;
  if (type === 'action') {
    const at = actionType;
    if (at === 'Signature') control = <SpxSignature value={value} onChange={onChange} techName={techName} />;
    else {
      // Item 3b (Vern) — real photo/sketch capture, not a fake toggle.
      const verb = at === 'Photo' ? 'Take / Upload Photo' : at === 'Sketch' ? 'Sketch / Photo' : at === 'Scan' ? 'Scan Document' : 'Capture';
      control = <SpxPhotoCapture value={value} onChange={onChange} verb={verb} inp={inp} />;
    }
  } else {
    // Normalize the question type so picklist / checkbox-group / yn /
    // longtext-style tokens render correctly; anything unrecognized falls
    // back to a text input rather than crashing.
    const qtKey = String(el.sharinpix__Question_Type__c || 'Text').toLowerCase().replace(/[\s_\/-]+/g, '');
    const qt = qtKey === 'longtext' ? 'Long Text'
      : (qtKey === 'number' || qtKey === 'decimal' || qtKey === 'integer') ? 'Number'
      : qtKey === 'date' ? 'Date'
      : (qtKey === 'checkbox' || qtKey === 'boolean') ? 'Checkbox'
      : (qtKey === 'yn' || qtKey === 'yesno') ? 'YesNo'
      : (qtKey === 'singleselect' || qtKey === 'picklist' || qtKey === 'select' || qtKey === 'dropdown' || qtKey === 'radio') ? 'Single Select'
      : (qtKey === 'multiselect' || qtKey === 'checkboxgroup') ? 'Multi Select'
      : qtKey === 'rating' ? 'Rating'
      : 'Text';
    if (qt === 'Long Text') control = <textarea rows={3} value={value || ''} onChange={e => onChange(e.target.value)} style={{ ...inp, resize: 'vertical' }} />;
    else if (qt === 'Number') control = <input type="number" value={value || ''} onChange={e => onChange(e.target.value)} style={inp} />;
    else if (qt === 'Date') control = <input type="date" value={value || ''} onChange={e => onChange(e.target.value)} style={inp} />;
    else if (qt === 'Checkbox') control = <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, color: TXTc }}><input type="checkbox" checked={value === 'true' || value === true} onChange={e => onChange(e.target.checked ? 'true' : '')} /> Yes</label>;
    else if (qt === 'YesNo') {
      control = (
        <div style={{ display: 'flex', gap: 8 }}>
          {['Yes', 'No'].map(o => {
            const sel = value === o;
            return <button key={o} onClick={() => onChange(o)} style={{ padding: '8px 22px', borderRadius: 20, border: '1px solid ' + (sel ? '#1b5e9b' : '#c9c7c5'), background: sel ? '#1b5e9b' : '#fff', color: sel ? '#fff' : TXTc, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>{o}</button>;
          })}
        </div>
      );
    }
    else if (qt === 'Single Select' && el.sharinpix__Element_Api_Name__c === 'pass_fail') {
      // C15/Q26: Pass/Fail rendered as large distinct buttons
      control = (
        <div style={{ display: 'flex', gap: 10 }}>
          {['Pass','Fail'].map(opt => {
            const sel = value === opt;
            const isPass = opt === 'Pass';
            return (
              <button key={opt} onClick={() => onChange(opt)}
                style={{ flex:1, padding:'14px 10px', fontSize:15, fontWeight:700, borderRadius:8, cursor:'pointer',
                  border: sel ? 'none' : '2px solid ' + (isPass ? '#b9e0a4' : '#ea9b94'),
                  background: sel ? (isPass ? '#2e844a' : '#c23934') : '#fff',
                  color: sel ? '#fff' : (isPass ? '#2e844a' : '#c23934') }}>
                {isPass ? '✓ Pass' : '✗ Fail'}
              </button>
            );
          })}
        </div>
      );
    } else if (qt === 'Single Select') {
      const opts = spxParseOptions(el.sharinpix__Options__c);
      // No options authored → free-text fallback so the question never dead-ends.
      if (!opts.length) control = <input type="text" value={value || ''} onChange={e => onChange(e.target.value)} style={inp} />;
      else control = (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {opts.map(o => {
            const sel = value === o.value;
            return <button key={o.value} onClick={() => onChange(o.value)} style={{ padding: '8px 16px', borderRadius: 20, border: '1px solid ' + (sel ? '#1b5e9b' : '#c9c7c5'), background: sel ? '#1b5e9b' : '#fff', color: sel ? '#fff' : TXTc, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>{o.label}</button>;
          })}
        </div>
      );
    } else if (qt === 'Multi Select') {
      const opts = spxParseOptions(el.sharinpix__Options__c);
      const arr = Array.isArray(value) ? value : (value ? String(value).split('; ') : []);
      if (!opts.length) control = <input type="text" value={value || ''} onChange={e => onChange(e.target.value)} style={inp} />;
      else control = (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {opts.map(o => {
            const sel = arr.includes(o.value);
            return <button key={o.value} onClick={() => onChange(sel ? arr.filter(x => x !== o.value) : [...arr, o.value])} style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid ' + (sel ? '#1b5e9b' : '#c9c7c5'), background: sel ? '#eef4f9' : '#fff', color: TXTc, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>{sel ? '✓ ' : ''}{o.label}</button>;
          })}
        </div>
      );
    } else if (qt === 'Rating') {
      const n = Number(value) || 0;
      control = <div style={{ display: 'flex', gap: 4 }}>{[1, 2, 3, 4, 5].map(i => <span key={i} onClick={() => onChange(String(i))} style={{ fontSize: 26, cursor: 'pointer', color: i <= n ? '#f5a623' : '#d8d8d8' }}>★</span>)}</div>;
    } else control = <input type="text" value={value || ''} onChange={e => onChange(e.target.value)} style={inp} />;
  }
  return <div style={{ marginBottom: 16, padding: '12px 14px', background: '#fff', border: '1px solid #ececec', borderRadius: 10 }}>{label}{control}</div>;
}

// ---------- signature pad ----------
function SpxSignature({ value, onChange, techName }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  useEffect(() => { const c = ref.current; if (c) { const ctx = c.getContext('2d'); ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.strokeStyle = '#16325c'; } }, []);
  // C4/C34: canvas cursor-offset fix. The canvas has a fixed internal width (400 px) but
  // displays at width:100%, so clientX - rect.left must be scaled by (canvas.width / rect.width).
  // Without scaling, pointer position drifts increasingly rightward as canvas display width grows.
  const pos = (e) => { const c = ref.current; const r = c.getBoundingClientRect(); const t = e.touches ? e.touches[0] : e; const sx = c.width / (r.width || 1); const sy = c.height / (r.height || 1); return { x: (t.clientX - r.left) * sx, y: (t.clientY - r.top) * sy }; };
  const start = (e) => { drawing.current = true; const ctx = ref.current.getContext('2d'); const p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); e.preventDefault(); };
  const move = (e) => { if (!drawing.current) return; const ctx = ref.current.getContext('2d'); const p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); e.preventDefault(); };
  const end = () => { if (drawing.current) { drawing.current = false; onChange('Signed'); } };
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); onChange(''); };
  return (
    <div>
      <canvas ref={ref} width={400} height={120} style={{ width: '100%', height: 120, border: '1px dashed #b9c6d4', borderRadius: 8, background: '#fff', touchAction: 'none' }}
        onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end} onTouchStart={start} onTouchMove={move} onTouchEnd={end} />
      {/* C15/C12-comment: Technician Name above Technician Signature */}
      {techName && (
        <div style={{ marginBottom:4, fontSize:12, color:'#16325c', fontWeight:600 }}>
          Technician: {techName}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
        <span style={{ fontSize: 11, color: value ? '#2e844a' : '#706e6b' }}>{value ? '✓ Signature captured' : 'Sign above (sign AFTER capturing photos)'}</span>
        <button className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={clear}>Clear</button>
      </div>
    </div>
  );
}

// ---------- real photo / sketch capture (Item 3b, Vern) ----------
// Replaces the old stub toggle ("these guys draw it on paper and take a picture...
// if we had a box you could click to upload a photo"). An actual
// <input type="file" accept="image/*" capture>, downscaled via canvas (localStorage /
// seed budget — never store multi-MB originals), stored as a `data:image/jpeg;base64,...`
// string as the answer value. The response viewer + the generic Url renderer detect
// that prefix and render a thumbnail instead of a wall of base64.
function SpxPhotoCapture({ value, onChange, verb, inp }) {
  const inputRef = useRef(null);
  const has = typeof value === 'string' && value.indexOf('data:image') === 0;
  const onFile = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) { return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1024;
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) { const s = maxDim / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        try {
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          onChange(canvas.toDataURL('image/jpeg', 0.7));
        } catch (_) { onChange(reader.result); }   // fallback: store original data URI
      };
      img.onerror = () => onChange('');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';   // allow re-picking the same file
  };
  return (
    <div>
      <input ref={inputRef} type="file" accept="image/*" capture style={{ display: 'none' }} onChange={onFile} />
      {has ? (
        <div>
          <img src={value} alt="Captured" style={{ maxWidth: '100%', maxHeight: 220, borderRadius: 8, border: '1px solid #ececec', display: 'block' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button className="btn btn-sm" onClick={() => inputRef.current && inputRef.current.click()}>Replace</button>
            <button className="btn btn-sm" onClick={() => onChange('')}>Remove</button>
          </div>
        </div>
      ) : (
        <button onClick={() => inputRef.current && inputRef.current.click()}
          style={{ ...inp, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', textAlign: 'left', color: '#1b5e9b', fontWeight: 600 }}>
          <span style={{ fontSize: 16 }}>📷</span> {verb}
        </button>
      )}
    </div>
  );
}

// ---------- Mobile PDF Form Launcher LWC (config-driven button) ----------
function SharinPixPdfFormLauncher({ record, sobj, id, config }) {
  useOrg();
  const cfg = Object.assign({ buttonLabel: 'Fill PDF Form', albumId: id, autoTags: 'qc|rough-in', universalLink: true }, config || {});
  const token = record && record.sharinpix__Form_Token__c;
  const url = (cfg.universalLink ? 'https://app.sharinpix.com/native_app/form?token=' : 'sharinpix://form?token=') + (token || cfg.albumId);
  return (
    <div className="tile" style={{ padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{ width: 20, height: 20, borderRadius: 5, background: SPX, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700 }}>S</span>
        <span style={{ fontWeight: 700, color: TXT, fontSize: 14 }}>Mobile PDF Form Launcher</span>
      </div>
      <button className="btn primary" style={{ background: SPX, borderColor: SPX }} onClick={() => pushToast({ kind: 'info', msg: 'Opens SharinPix mobile app: ' + url })}>{cfg.buttonLabel}</button>
      <div style={{ marginTop: 10, fontSize: 11, color: MUTED, lineHeight: 1.6 }}>
        <div><strong>Album ID</strong> {cfg.albumId}</div>
        <div><strong>Auto tags</strong> {cfg.autoTags}</div>
        <div><strong>Link</strong> {cfg.universalLink ? 'Universal' : 'Deep'} · <span style={{ fontFamily: 'monospace' }}>{url}</span></div>
        <div style={{ marginTop: 4, fontStyle: 'italic' }}>Sign AFTER capturing photos — signing first then adding photos loses the signature.</div>
      </div>
    </div>
  );
}

// ---------- Form Response read-only viewer (on the response record page) ----------
function SharinPixResponseView({ record, id }) {
  useOrg();
  const resp = record || ORG().get('sharinpix__Form_Response__c', id);
  if (!resp) return null;
  const answers = ORG().query('sharinpix__Form_Answer__c', {}).filter(a => a.sharinpix__Form_Response__c === resp.Id)
    .sort((a, b) => (a.sharinpix__Order__c || 0) - (b.sharinpix__Order__c || 0));
  const tpl = resp.sharinpix__Form_Template__c && ORG().get('sharinpix__Form_Template__c', resp.sharinpix__Form_Template__c);
  return (
    <div style={{ border: '1px solid ' + DIV, borderRadius: 10, overflow: 'hidden', marginBottom: 14 }}>
      <div style={{ background: SPX, color: '#fff', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontWeight: 700 }}>{tpl ? tpl.Name : 'Form Response'}</span>
        <span style={{ marginLeft: 'auto', fontSize: 12, opacity: .9 }}>{resp.sharinpix__Submitted_Date__c ? new Date(resp.sharinpix__Submitted_Date__c).toLocaleString() : ''}</span>
        {/* C15/C35: PDF stays in POC — no redirect to app.sharinpix.com */}
        <span style={{ fontSize: 12, color: 'rgba(255,255,255,.7)', fontStyle:'italic' }}>PDF (in-POC)</span>
      </div>
      <div style={{ padding: '8px 16px' }}>
        {answers.length === 0 && <div style={{ color: MUTED, fontSize: 13, padding: '10px 0' }}>No answers.</div>}
        {answers.map(a => (
          <div key={a.Id} style={{ display: 'flex', gap: 14, padding: '9px 0', borderBottom: '1px solid #f0f0f0' }}>
            <div style={{ flex: 1, fontSize: 13, color: TXT, fontWeight: 600 }}>{a.sharinpix__Question__c}
              <span style={{ display: 'block', fontSize: 10, color: MUTED, fontWeight: 400 }}>{a.sharinpix__Question_Type__c}</span>
            </div>
            <div style={{ flex: 1, fontSize: 13, color: '#444' }}>
              {a.sharinpix__Media_Url__c
                ? <span style={{ color: SPX }}>📎 {a.sharinpix__Value__c} <span style={{ fontFamily: 'monospace', fontSize: 10, color: MUTED }}>({a.sharinpix__Media_Url__c.split('/').pop()})</span></span>
                : (a.sharinpix__Value__c || '—')}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

registerComponent('SharinPixFormLauncher', SharinPixFormLauncher);
registerComponent('SharinPixFormFill', SharinPixFormFill);

// ---------- Mobile form picker (one "Fill SharinPix Form" action → list → launch) ----------
function SharinPixFormPicker({ sobj, parentId, onClose }) {
  useOrg();
  const [tplId, setTplId] = useState(null);
  const templates = (ORG().query('sharinpix__Form_Template__c', {}) || [])
    .filter(t => t.sharinpix__Active__c)
    .sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
  // Which templates already have a submitted response for this SA/WO?
  const parentField = spxParentField(sobj);
  const woIdCtx = sobj === 'ServiceAppointment'
    ? ((parentId && ORG().get('ServiceAppointment', parentId))?.WorkOrderId || null)
    : (sobj === 'WorkOrder' ? parentId : null);
  const completedTplIds = new Set(
    (ORG().query('sharinpix__Form_Response__c', {}) || [])
      .filter(r => (parentId && r[parentField] === parentId) || (woIdCtx && r.sharinpix__Work_Order__c === woIdCtx))
      .map(r => r.sharinpix__Form_Template__c)
  );
  if (tplId) {
    return <SharinPixFormFill tplId={tplId} sobj={sobj} parentId={parentId} mobile={true} onClose={() => setTplId(null)} />;
  }
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 50, background: '#fff', display: 'flex', flexDirection: 'column' }}>
      <div style={{ background: SPX, color: '#fff', padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', padding: 0 }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
        </button>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, opacity: .85, letterSpacing: '.5px' }}>SHARINPIX</div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>Fill a Form</div>
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', background: '#fafafa' }}>
        <div style={{ padding: '12px 18px 4px', fontSize: 12, color: MUTED }}>{templates.length} available form{templates.length === 1 ? '' : 's'}</div>
        {templates.map(t => (
          <button key={t.Id} onClick={() => setTplId(t.Id)}
            style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '14px 18px', background: '#fff', border: 'none', borderBottom: '1px solid ' + DIV, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
            <span style={{ width: 30, height: 30, borderRadius: 7, background: 'rgba(27,94,155,.1)', color: SPX, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, flexShrink: 0 }}>📋</span>
            <span style={{ flex: 1 }}>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 600, color: TXT }}>{t.Name}</span>
              <span style={{ display: 'block', fontSize: 12, color: MUTED, marginTop: 1 }}>{(t.sharinpix__Element_Count__c || 0)} elements</span>
            </span>
            {completedTplIds.has(t.Id) && (
              <span style={{ fontSize: 11, fontWeight: 700, color: OK, background: 'rgba(46,132,74,.1)', padding: '3px 8px', borderRadius: 10, flexShrink: 0 }}>✓ Completed</span>
            )}
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#b9c0c8" strokeWidth="2.4"><polyline points="9 18 15 12 9 6" /></svg>
          </button>
        ))}
        {templates.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: MUTED, fontSize: 13 }}>No active forms.</div>}
      </div>
    </div>
  );
}

registerComponent('SharinPixFormPicker', SharinPixFormPicker);
registerComponent('SharinPixPdfFormLauncher', SharinPixPdfFormLauncher);
registerComponent('SharinPixResponseView', SharinPixResponseView);
window.SharinPixFormFill = SharinPixFormFill;     // mobile App Extension reuses the fill UI

})();
