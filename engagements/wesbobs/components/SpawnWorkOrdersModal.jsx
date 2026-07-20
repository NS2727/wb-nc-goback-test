/* ============================================================
   SpawnWorkOrdersModal — N.3 Lot repeater (rebuild of M.4).

   Launched from PMT_Project__c via the "Create Work Orders"
   header action (internal customAction key: spawnWorkOrders —
   kept for backwards compatibility with the runtime wiring).
   Single-screen repeater: one row per lot/home.
   Each row stamps four sets of records on Submit:
     · Account (Type='Lot', site account for that home)
     · WorkOrder (parented to the Lot Account, tied to the
       Project + the selected Opportunity Floor Plan)
     · ServiceAppointment (Layout, Status=null so the presenter
       drives dispatch downstream via N.2 Get Candidates / Book)
     · WorkOrderLineItems — sourced from the OFP's HVAC systems
       (Opp_FP_System__c), expanded to their component products
       and filtered to Is_Asset__c = true (outdoor units, air
       handlers, coils, furnaces, strip heat, smart thermostats,
       tankless WH). Falls back to the legacy Floor Plan BOM when
       the OFP carries no systems.

   Intentional scope for v1:
     · Only the Layout SA is spawned per WO — supervisors do the
       layout walk first, marking chase routing and equipment
       locations before the rough-in crew arrives. Subsequent
       phases (Rough-in, Line Set, Gas Pipe, Trim, Hook-Up) are
       created later via manual New Appointment on the WO. Avoids
       cluttering the repeater with per-phase columns. (Per CL-01
       feedback from Adam Barhan, 2026-04-28 — was Rough-in.)
     · Trade is hard-coded Bob's / HVAC / New Construction. If a
       build calls for Electrical work orders too, the user can
       add a second row per lot (future: trade selector per row).
     · No ServiceTerritory auto-route. WOs land blank; dispatcher
       picks territory via Get Candidates on the SA.
     · WOLI categories included: Equipment, Strip Heat, Thermostat,
       Fan, Accessory. Labor, Permit, Supplies, Note lines are
       excluded (quote-side concerns, not field-install checklist).

   Props: {projectId, onClose, onDone()}
   ============================================================ */

/* ----- id generators — match seed conventions (5-digit zero-pad) ----- */
function _nextWorkOrderNumber(){
  const wos = org.list('WorkOrder');
  let max = 999;   // first one lands at WO-01000 to match schema.startingNumber
  for(const w of wos){
    const n = parseInt((w.WorkOrderNumber || '').replace(/^WO-/, ''), 10);
    if(!Number.isNaN(n) && n > max) max = n;
  }
  return 'WO-' + String(max + 1).padStart(5, '0');
}
function _nextAppointmentNumber(){
  const sas = org.list('ServiceAppointment');
  let max = 999;
  for(const s of sas){
    const n = parseInt((s.AppointmentNumber || '').replace(/^SA-/, ''), 10);
    if(!Number.isNaN(n) && n > max) max = n;
  }
  return 'SA-' + String(max + 1).padStart(5, '0');
}

/* ----- date helpers — keep WO/SA datetimes consistent with seed format ----- */
const _todayISO = () => new Date().toISOString().slice(0, 10);
function _atTimeIso(dateStr, hour){
  // dateStr expected "YYYY-MM-DD". Return ISO datetime at local hour.
  const d = dateStr ? new Date(dateStr + 'T00:00:00') : new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
function _addDaysIso(dateStr, days){
  const d = dateStr ? new Date(dateStr + 'T00:00:00') : new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}
// Returns the Due_Date_Offset__c value from the given WorkType, defaulting to 7.
function _workTypeDueDateOffset(workTypeId){
  if(!workTypeId) return 7;
  let wt;
  try { wt = org.get('WorkType', workTypeId); } catch(_) { return 7; }
  if(!wt) return 7;
  const v = parseInt(wt.Due_Date_Offset__c, 10);
  return Number.isFinite(v) && v >= 0 ? v : 7;
}

// WO Subject builder — `Subdivision/Plat Lot # - Address/Geolocation`. Address wins;
// geolocation ("lat, long") is the fallback when there's no street. Head = subdivision +
// "Lot #". Kept in sync with the WO_Subject_Stamp automation (which re-stamps on later
// address edits). Uses " - " (hyphen) as the head↔location separator; the SA/Task suffix
// uses " — " (em dash) so the WorkType can be re-parsed off the end without ambiguity.
function _woSubjectFor(subdivision, lotNumber, street, geo){
  const plat = String(subdivision || '').trim();
  const lot  = String(lotNumber || '').trim();
  const head = [plat, lot ? 'Lot ' + lot : ''].filter(Boolean).join(' ');
  let loc = String(street || '').trim();
  if(!loc && geo && geo.latitude != null && geo.longitude != null){
    loc = geo.latitude + ', ' + geo.longitude;
  }
  return [head, loc].filter(Boolean).join(' - ') || (lot ? 'Lot ' + lot : 'Work Order');
}

/* ----- OFP display label — FP name (dropdown is already scoped to the
   Project's Opportunity, so we don't need to repeat the Opp name here). ----- */
function _ofpLabel(ofp){
  if(!ofp) return '—';
  const fp = ofp.Floor_Plan__c ? org.get('Floor_Plan__c', ofp.Floor_Plan__c) : null;
  const planName = fp?.Name || '';
  // Prefer the OFP's own Plan Number — estimators pull a template down to the
  // OFP and may rename the identifier for this deal (e.g. "1740" → "1740-A").
  // That deal-specific value is what the Bid Matrix shows, so the picklist must
  // match it. Fall back to the template name, then the OFP name.
  const planNum = ofp.Plan_Number__c || '';
  return planNum || planName || ofp.Name || 'OFP';
}

/* ----- OFP bid total → WO.Total_Project_Amount__c. Prefer Bid_Total__c (the
   rollup parent = Systems Subtotal + Project Options Subtotal); fall back to its
   Total_Per_Lot__c mirror. Returns a finite number or null. ----- */
function _ofpTotal(ofp){
  if(!ofp) return null;
  const v = (ofp.Bid_Total__c != null && ofp.Bid_Total__c !== '')
    ? ofp.Bid_Total__c
    : ofp.Total_Per_Lot__c;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function _nextWoliNumber(){
  const wolis = org.list('WorkOrderLineItem');
  let max = 999;
  for(const w of wolis){
    const n = parseInt((w.LineItemNumber || '').replace(/^WOLI-/, ''), 10);
    if(!Number.isNaN(n) && n > max) max = n;
  }
  return 'WOLI-' + String(max + 1).padStart(4, '0');
}

/* ----- Categories from the Floor Plan BOM to carry onto WOLIs.
   Labor, Permit, Supplies, Note are quote-side concerns and excluded.
   NOTE: legacy fallback path only — used when an OFP carries no HVAC
   systems. The primary path now sources WOLIs from the OFP's
   Opp_FP_System__c records, expanded to asset-worthy components. ----- */
const WOLI_CATEGORIES = new Set(['Equipment', 'Strip Heat', 'Thermostat', 'Fan', 'Accessory']);

/* ----- Resolve an OFP system to its component Product2 ids for WOLI build.
   Order of precedence:
     1. Explicit per-system component lookups (Outdoor_Unit_Product__c,
        Air_Handler_Product__c, Coil_Product__c, Furnace_Product__c,
        Strip_Heat_Product__c, Thermostat_Product__c, Filter_Product__c) —
        these are authoritative, populated by the Floor Plan Bid LWC when a
        bundle is selected.
     2. If none are set, expand the selected bundle (Equipment_Selection__c)
        through the Bundle_Component__c junction (poor-man's product bundle).
     3. Final fallback: the bundle product itself — covers ductless / VRF
        single-SKU systems that carry no separate components.
   Returns [{ productId, qty, role }]. The Is_Asset__c gate is applied by the
   caller, NOT here, so the resolver stays purely structural. ----- */
function _resolveSystemComponents(sys){
  const out = [];
  const seen = new Set();
  // force=true emits the unit even if its product id was already seen — used for
  // physical slots (indoor heads) where identical SKUs are distinct installed units.
  const push = (productId, qty, role, force) => {
    if(!productId) return;
    if(!force && seen.has(productId)) return;
    seen.add(productId);
    out.push({ productId, qty: Number(qty) || 1, role });
  };
  push(sys.Outdoor_Unit_Product__c, 1, 'Outdoor Unit');
  push(sys.Air_Handler_Product__c,  1, 'Air Handler');
  push(sys.Coil_Product__c,         1, 'Coil');
  push(sys.Furnace_Product__c,      1, 'Furnace');
  push(sys.Strip_Heat_Product__c,   1, 'Strip Heat');
  // T2-14: ductless indoor heads are targeted equipment too — each populated head
  // is its own qty-1 WOLI (so each can carry a serial). force=true so two identical
  // heads (e.g. a pair of 6k cassettes) do NOT collapse via the dedup set — one unit
  // per populated head slot. The Is_Asset gate still applies downstream.
  [1, 2, 3, 4, 5].forEach(n => push(sys['Head_' + n + '_Product__c'], 1, 'Indoor Head', true));
  push(sys.Thermostat_Product__c,   1, 'Thermostat');
  push(sys.Filter_Product__c,       1, 'Filter');
  // Equipment_Selection__c holds the chosen SKU/bundle for this system.
  //   • TRUE BUNDLE (has Bundle_Component__c children): its parts are already
  //     represented by the explicit slots above, so the bundle WRAPPER is excluded
  //     as a unit. Expand the bundle into components only when no slots were set
  //     (covers a bundle that wasn't pre-expanded by the Bid LWC).
  //   • NOT a bundle (e.g. a ductless / VRF multi-head condenser, single-SKU outdoor
  //     unit): it is a real installed unit and must be emitted even when slot fields
  //     (the indoor heads) are already populated. [ductless multi-system fix, Jun-29]
  if(sys.Equipment_Selection__c){
    const components = org.list('Bundle_Component__c', b => b.Bundle_Product__c === sys.Equipment_Selection__c) || [];
    if(components.length){
      if(out.length === 0){
        for(const b of components) push(b.Component_Product__c, b.Quantity__c, b.Component_Role__c);
      }
    } else {
      push(sys.Equipment_Selection__c, 1, 'Outdoor Unit');
    }
  }
  return out;
}

// T2-16 / T2-8 — Unified asset-worthy WOLI collector.
// Walks an Opportunity Floor Plan's system components AND its project-option
// (PLO) lines, keeps ONLY products flagged Product2.Is_Asset__c === true (single
// gate over every source), and emits ONE entry per physical unit (qty 1) so each
// installed unit becomes its own serial-bearing WOLI (READ-D/T2-8). PLO catalog
// lines carry the new Product__c lookup (B4); freehand custom PLO lines have no
// product and are skipped. Supplies/labor/fees never carry Is_Asset, so they fall
// out naturally — no per-source list to maintain.
function _collectAssetUnits(ofpId){
  const units = [];
  const prodOf = (pid) => { if(!pid) return null; try { return org.get('Product2', pid); } catch(_){ return null; } };
  const emit = (pid, role, count) => {
    const p = prodOf(pid);
    if(!p || p.Is_Asset__c !== true) return;       // the one Is_Asset gate
    const n = Math.max(1, Math.floor(Number(count) || 1));
    for(let u = 0; u < n; u++){
      units.push({
        productId:   pid,
        subject:     p.Name || role || 'Equipment',
        description: p.Description || null,
        unitPrice:   Number(p.Unit_Price__c) || 0,
        role:        role || null,
      });
    }
  };
  // (a) system components — each slot is one unit; sysQty multiplies physical units.
  const systems = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === ofpId) || [];
  for(const sys of systems){
    const sysQty = Math.max(1, Number(sys.Qty__c) || 1);
    for(const c of _resolveSystemComponents(sys)){
      emit(c.productId, c.role, (Number(c.qty) || 1) * sysQty);
    }
  }
  // (b) project-option (PLO) lines with a catalog Product__c (B4). Asset-worthy
  //     PLOs (e.g. a tankless water heater add-on) become WOLIs; fee/consumable
  //     PLOs and freehand custom lines (no Product__c) are skipped by the gate.
  const plos = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofpId) || [];
  for(const plo of plos){
    emit(plo.Product__c, plo.Item__c || 'Project Option', Number(plo.Qty__c) || 1);
  }
  return units;
}

/* ----- WorkType used by every spawned WO + Layout SA. Single source of
   truth so the constant + the EstimatedDuration default stay in lockstep. ----- */
const LAYOUT_WORK_TYPE_ID = '08q000000000000';

// C7/SQ-1/Q35 + appt-rework: full appointment-type catalog, in real-life phase
// sequence (top→bottom = ascending AppointmentNumber). Flags:
//   always  — created in the background on every run (starred in the UI helptext);
//             no checkbox, no per-appointment inputs (uses default duration/dates).
//   kind    — 'sa' creates a ServiceAppointment; 'task' creates a reminder Task
//             (Permit Inspections — CSR checks the inspection result).
//   woFlag  — key is a real WorkOrder Appt_*_Needed__c checkbox (original 7 only);
//             those are stamped onto the WO. New types have short synthetic keys and
//             are represented purely by the SA/Task they create.
// workTypeId supplies each SA's default duration (EstimatedDuration); Task types have none.
const APPT_TYPES = [
  { key: 'Appt_Layout_Needed__c',      label: 'Layout',                     subject: 'Layout',                     workTypeId: '08q000000000000', always: true,  kind: 'sa',   woFlag: true },
  { key: 'Appt_RoughIn_Needed__c',     label: 'Rough-In',                   subject: 'Rough-In',                   workTypeId: '08q000000000001', always: true,  kind: 'sa',   woFlag: true },
  { key: 'Appt_Gas_Pipe_Needed__c',    label: 'Gas Pipe',                   subject: 'Gas Pipe',                   workTypeId: '08q000000000003', always: false, kind: 'sa',   woFlag: true },
  { key: 'Appt_PVC_Lineset_Needed__c', label: 'PVC / Lineset',              subject: 'PVC / Line Set',             workTypeId: '08q000000000002', always: false, kind: 'sa',   woFlag: true },
  { key: 'perf_test',                  label: 'Performance Test',           subject: 'Performance Test',           workTypeId: '08q000000000021', always: false, kind: 'sa' },
  { key: 'Appt_Low_Volt_Needed__c',    label: 'Low Volt',                   subject: 'Low Voltage',                workTypeId: '08q000000000014', always: false, kind: 'sa',   woFlag: true },
  { key: 'furnace_fire_off',           label: 'Furnace Fire Off',           subject: 'Furnace Fire Off',           workTypeId: '08q000000000022', always: false, kind: 'sa' },
  { key: 'Appt_Trim_Needed__c',        label: 'Trim',                       subject: 'Trim',                       workTypeId: '08q000000000004', always: true,  kind: 'sa',   woFlag: true },
  { key: 'hwt_install',                label: 'HWT Install',                subject: 'HWT Install',                workTypeId: '08q000000000023', always: false, kind: 'sa' },
  { key: 'od_set',                     label: 'OD Set',                     subject: 'OD Set',                     workTypeId: '08q000000000024', always: false, kind: 'sa' },
  { key: 'mini_split',                 label: 'Mini Split Install',         subject: 'Mini Split Install',         workTypeId: '08q000000000025', always: false, kind: 'sa' },
  { key: 'temp_ah_swap',               label: 'Temp AH Swap',               subject: 'Temp AH Swap',               workTypeId: '08q000000000026', always: false, kind: 'sa' },
  { key: 'Appt_Calibration_Needed__c', label: 'Start Up / Calibration',      subject: 'Start Up / Calibration',      workTypeId: '08q000000000015', always: false, kind: 'sa',   woFlag: true },
  // Permit Inspection tasks are no longer created here. They are now generated by
  // automation (nc-phase-tasks.jsx): Permit Inspection – Rough-In on Rough-In SA
  // completion, and Permit Inspection – Final when every SA on the WO is Completed.
];

// Read WorkType.EstimatedDuration honoring DurationType. Returns hours as a
// number (1 decimal place) or null if the WorkType is missing / has no
// estimate. The Salesforce field is a Number with DurationType picklist:
// Minutes / Hours. We normalize to hours since SA.Duration is hours.
function _workTypeDefaultHours(workTypeId){
  if(!workTypeId) return null;
  let wt;
  try { wt = org.get('WorkType', workTypeId); } catch(_) { return null; }
  if(!wt) return null;
  const raw = parseFloat(wt.EstimatedDuration);
  if(!Number.isFinite(raw) || raw <= 0) return null;
  const unit = (wt.DurationType || 'Hours').toLowerCase();
  const hrs = unit.startsWith('min') ? raw / 60 : raw;
  // Trim to 0.1h precision so the input doesn't show 1.5000000002.
  return Math.round(hrs * 10) / 10;
}

function _mkRow(defaultDuration){
  return {
    key: 'r' + Math.random().toString(36).slice(2, 9),
    LotNumber: '',
    Street: '',
    City: '',
    State: '',
    PostalCode: '',
    OFPId: '',
    // Pre-filled from WorkType.EstimatedDuration on init; user can override.
    Duration: defaultDuration != null ? String(defaultDuration) : '',
    RoughInStart: '',   // C7: Rough-In Start Date (written to WO.Rough_In_Start__c)
    TrimStart: '',      // C7: Trim Start Date (written to WO.Trim_Start__c)
  };
}

// ── Version switch — foundation for Tweaks > Component Versions >
//    Create Work Orders. localStorage 'poc:tweak:createWorkOrders':
//      'v1' = original single-screen lot repeater (kept as backup)
//      'v2' = screen-flow: one lot per screen, persisted values, commit on Finish
//    Default 'v2'. ──
function createWorkOrdersVersion(){
  try { return localStorage.getItem('poc:tweak:createWorkOrders') || 'v2'; } catch(_) { return 'v2'; }
}
function SpawnWorkOrdersModal(props){
  return useTweak('poc:tweak:createWorkOrders', 'v2') === 'v1'
    ? <SpawnWorkOrdersModalV1 {...props} />
    : <SpawnWorkOrdersModalV2 {...props} />;
}

// ── V1 (BACKUP) — original single-screen lot repeater. Preserved verbatim so
//    the Tweaks switch can flip back to it instantly. ──
function SpawnWorkOrdersModalV1({projectId, onClose, onDone}){
  useOrg();
  const project = org.get('PMT_Project__c', projectId);
  const builder = project?.Account__c ? org.get('Account', project.Account__c) : null;
  const opp     = project?.Opportunity__c ? org.get('Opportunity', project.Opportunity__c) : null;

  // OFP picker universe — filter by the Project's source Opportunity so the
  // dropdown stays scoped to "plans sold on this deal". If the Project has
  // no Opportunity link (manual/legacy projects), fall back to all OFPs.
  const ofps = opp
    ? org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === opp.Id)
    : org.list('Opportunity_Floor_Plan__c');

  // Service Territory options for the per-lot column — all active territories.
  // (Not brand-filtered for now: the seeded territories aren't brand-aligned to
  // every run, and the runtime doesn't enforce the Brand↔Territory rule. Re-add
  // a `t.Brand__c === opp.Brand__c` filter once brand-specific territories exist.)
  const territories = org.list('ServiceTerritory', t => t.IsActive !== false)
    .sort((a, b) => String(a.Name || '').localeCompare(String(b.Name || '')));

  // Layout WorkType drives the default Duration. Read once at modal init
  // (via useMemo so re-renders during typing don't re-fetch) — if the WT or
  // its EstimatedDuration is missing we fall back to 3h. Equivalent to a
  // screen flow's Get Records on entry.
  const defaultDuration = React.useMemo(
    () => _workTypeDefaultHours(LAYOUT_WORK_TYPE_ID) ?? 3,
    []
  );

  const [rows, setRows] = React.useState(() => [_mkRow(defaultDuration)]);
  // Failures surfaced from the last submit attempt: [{rowIndex, lotLabel, msgs[]}].
  // Cleared when the user edits any row so errors don't go stale.
  const [failures, setFailures] = React.useState([]);
  // C7/SQ-1: above-repeater run-wide controls — applied to EVERY row in this run.
  // To segment lots needing different appointments or jurisdictions, re-run this flow.
  const [runAppts, setRunAppts] = React.useState(
    () => Object.fromEntries(APPT_TYPES.map(a => [a.key, a.key === 'Appt_Layout_Needed__c']))
  );
  const [runJurisdiction, setRunJurisdiction] = React.useState(opp?.Jurisdiction__c || '');
  // C7 — run-wide Service Territory (stamped on every WO + Layout SA in the run).
  const [runServiceTerritory, setRunServiceTerritory] = React.useState('');

  // Guards — surface the blocker early instead of at Submit.
  if(!project){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Project not found</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body"><div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>Unable to resolve Project {projectId}.</div></div>
        </div>
      </div>
    );
  }
  if(!builder){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">No Builder Account</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body"><div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>This Project has no Account linked. Lot accounts inherit billing info from the parent Builder — set Project.Account before creating work orders.</div></div>
        </div>
      </div>
    );
  }

  const setRow    = (key, patch) => { setFailures([]); setRows(rs => rs.map(r => r.key === key ? {...r, ...patch} : r)); };
  const addRow    = () => { setFailures([]); setRows(rs => [...rs, _mkRow(defaultDuration)]); };
  const removeRow = (key) => { setFailures([]); setRows(rs => rs.length === 1 ? [_mkRow(defaultDuration)] : rs.filter(r => r.key !== key)); };

  // A row is empty (skipped, not flagged) if the user hasn't touched any
  // identifying field. The pre-filled Duration alone shouldn't make a row
  // count as "started" — otherwise an unused trailing row would error.
  const rowIsEmpty = (r) =>
    !r.LotNumber.trim() && !r.Street.trim() && !r.City.trim()
    && !r.State.trim() && !r.PostalCode.trim() && !r.OFPId;

  // PC-7: Floor Plan AND address/geolocation are BOTH optional. The office can
  // create Work Orders for CAPACITY PLANNING before a plan is assigned or an address
  // is known. Any non-empty row is submittable; a conditional "created for planning —
  // not ready to schedule" banner (WO + SA layouts) flags the missing pieces, and
  // assigning the plan to the WO later fires the WOFP + WOLI stamp (WOFP_ReStamp trigger).
  const rowIsValid = (r) => true;

  // Submit is enabled as long as at least one non-empty row exists. Final
  // validation (per-row) happens in submit() so errors land in the failure
  // list, not as inline column-misaligning hints.
  const canSubmit = rows.some(r => !rowIsEmpty(r));

  // ---- submit: validate every non-empty row, then create Account + WO + SA per row ----
  // Salesforce screen-flow semantics: validation is a halting operation. If
  // ANY non-empty row fails the (Lot # | Street) + Floor Plan check, NOTHING
  // is created — the user fixes all rows and re-submits. Same all-or-nothing
  // contract is upheld for runtime errors during create: any thrown error
  // rolls back every record created in this submission.
  const submit = () => {
    if(!canSubmit) return;

    const nextFailures = [];

    // ---- Phase 1: pre-flight validation. No records created until all
    //              non-empty rows pass. ----
    const rowsToProcess = rows.filter(r => !rowIsEmpty(r));
    rowsToProcess.forEach((r, idx) => {
      if(rowIsValid(r)) return;
      const missing = [];
      if(!r.Street.trim()) missing.push('Street address');
      if(!r.OFPId)         missing.push('Floor Plan');
      const lotLabel = r.LotNumber.trim()
        ? 'Lot ' + r.LotNumber.trim()
        : (r.Street.trim() || 'Row ' + (idx + 1));
      nextFailures.push({
        rowIndex: idx + 1,
        lotLabel,
        msgs: ['Missing required: ' + missing.join(' + ') + '.'],
      });
    });

    if(nextFailures.length > 0){
      // Halt — surface the failures and bail before touching the org.
      setFailures(nextFailures);
      pushToast({
        kind: 'error',
        msg: nextFailures.length + ' row' + (nextFailures.length === 1 ? '' : 's')
           + ' incomplete \u2014 nothing was created.',
      });
      return;
    }

    // ---- Phase 2: every row passed validation. Create records,
    //              treating the whole submission as one transaction. ----
    let nAcc = 0, nWO = 0, nSA = 0, nTask = 0, nWOLI = 0;
    // Tracks every record created across all rows in this submission so we
    // can roll back the entire batch if any row throws.
    const createdInBatch = []; // [{sobj, id}]
    const rollbackBatch = () => {
      for(let i = createdInBatch.length - 1; i >= 0; i--){
        try { org.delete(createdInBatch[i].sobj, createdInBatch[i].id); } catch(_){}
      }
    };

    // EarliestStartTime = today (start of day); DueDate = today + WorkType offset.
    const today = _todayISO();
    const dueDateOffset = _workTypeDueDateOffset(LAYOUT_WORK_TYPE_ID);
    const dueDateISO = _addDaysIso(today, dueDateOffset);

    // Pass 3 — run-wide inherited values:
    //  · Brand inherits from the source Opportunity ('Bobs' only as fallback
    //    when the Opp has no brand or no Opp is linked).
    //  · SharePoint folder carries from Opp → every spawned WO.
    //  · Billing % defaults come from the BUILDER account's Default_*_Billing_Pct__c
    //    fields when present; 35 / 65 / 0 stay as the engagement fallback.
    const runBrand = opp?.Brand__c || 'Bobs';
    const runSharePointUrl = opp?.SharePoint_URL__c || null;
    const _pctOr = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== undefined && v !== '')
      ? Number(v) : fallback;
    // CC-2: billing % now originate from the source Opportunity (editable per job),
    // falling back to the builder account default, then the engagement standard.
    const roughInPct   = _pctOr(opp?.Rough_In_Billing_Pct__c,  _pctOr(builder.Default_Rough_In_Billing_Pct__c, 35));
    const trimPct      = _pctOr(opp?.Trim_Billing_Pct__c,      _pctOr(builder.Default_Trim_Billing_Pct__c, 65));
    const retentionPct = _pctOr(opp?.Retention_Billing_Pct__c, _pctOr(builder.Default_Retention_Billing_Pct__c, 0));

    try {
      rowsToProcess.forEach((r, idx) => {
      const ofp = org.get('Opportunity_Floor_Plan__c', r.OFPId);
      const fp  = ofp?.Floor_Plan__c ? org.get('Floor_Plan__c', ofp.Floor_Plan__c) : null;
      const fpLabel = fp?.Name || ofp?.Plan_Number__c || 'Plan';
      // Don't invent "Lot 1" (idx+1) when Lot # is blank — fall back to street then
      // plan name; leave Lot_Number__c blank. [lot-blank fix]
      const lotLabel = r.LotNumber.trim()
        ? 'Lot ' + r.LotNumber.trim()
        : (r.Street.trim() || fpLabel);   // PC-7: planning rows may have no lot #/address
      const lotSubj  = lotLabel === fpLabel ? fpLabel : lotLabel + ' — ' + fpLabel;

      // recordRow tracks IDs into the batch list as we go. Rollback is
      // batch-level (every record from every row), but stamping per-row lets
      // an inner failure's error message reference which step in which row.
      const recordRow = (sobj, id) => createdInBatch.push({sobj, id});

      try {
        // 1. Lot Account — site account for this home.
        //    ParentId = builder account so the lot rolls up under the builder.
        //    Address is the LOT's address, not the builder's HQ.
        const lotAcc = org.create('Account', {
          Name: builder.Name + ' — ' + lotLabel,
          Type: 'Lot',
          ParentId: builder.Id,
          Phone: builder.Phone || null,
          BillingStreet:     r.Street.trim()     || null,
          BillingCity:       r.City.trim()       || null,
          BillingState:      r.State.trim()      || null,
          BillingPostalCode: r.PostalCode.trim() || null,
          // #22 — populate the Shipping address compound too (site = billing
          // for a lot), so both BillingAddress and ShippingAddress render.
          ShippingStreet:     r.Street.trim()     || null,
          ShippingCity:       r.City.trim()       || null,
          ShippingState:      r.State.trim()      || null,
          ShippingPostalCode: r.PostalCode.trim() || null,
          Lot_Number__c: r.LotNumber.trim() || null,
          Industry: builder.Industry || null,
          Jurisdiction__c: runJurisdiction || null,  // C7/Q35
          PMT_Project__c: projectId,                 // Pass 3 — lot rolls up on the Project's Accounts related list
          Subdivision__c: project.Subdivision__c || null,   // pull subdivision down to the lot (→ FSL cover sheet)
        });
        recordRow('Account', lotAcc.Id);

        // 2. WorkOrder — site address copied from the lot account so the
        //    dispatcher sees the right delivery point without a join.
        //    StartDate / EndDate intentionally not pre-populated — dispatcher
        //    schedules via Get Candidates / Book on the SA.
        const newWO = org.create('WorkOrder', {
          WorkOrderNumber: _nextWorkOrderNumber(),
          Subject: 'Install — ' + lotSubj,
          AccountId: lotAcc.Id,
          // Contact comes down from the Project (which inherited it from the
          // Opportunity on Closed Won). Lot accounts are sites, not people, so
          // the WO Contact is the deal's primary contact, not a lot contact.
          ContactId: project.Contact__c || null,
          Project__c: projectId,
          Opportunity_Id__c: project.Opportunity__c || null,   // #45 — Related Opportunity (the deal that spawned the Project)
          Opportunity_Floor_Plan__c: r.OFPId,
          Floor_Plan__c: fp?.Id || null,
          Notes__c: ofp?.Copy_Notes__c || null,   // Jun 2026: carry OFP layout/access notes to the WO so layout/rough-in crews see them
          WorkTypeId: LAYOUT_WORK_TYPE_ID,  // Layout — supervisor walk before rough-in (CL-01)
          ServiceTerritoryId: runServiceTerritory || null,  // run-wide territory
          Status: 'New',
          Priority: 'Medium',
          // Pass 3 — Brand inherits from the source Opportunity ('Bobs' is only
          // the fallback when the Opp has no brand).
          Brand__c: runBrand,
          SharePoint_URL__c: runSharePointUrl,
          // Pass 3 — billing % seeded from the builder account defaults
          // (Default_Rough_In/Trim/Retention_Billing_Pct__c), falling back to
          // the engagement's standard 35 / 65 / 0 split.
          Rough_In_Billing_Pct__c: roughInPct,
          Trim_Billing_Pct__c: trimPct,
          Retention_Billing_Pct__c: retentionPct,
          Duration:  24,  // 3 days × 8h; dispatcher can adjust
          Lot_Number__c: r.LotNumber.trim() || null,
          Square_Footage__c: fp?.Square_Footage__c || null,
          Street:     lotAcc.BillingStreet,
          City:       lotAcc.BillingCity,
          State:      lotAcc.BillingState,
          PostalCode: lotAcc.BillingPostalCode,
          // C7: run-wide fields stamped on every WO in this run
          Department__c: 'New Construction',
          // Jun-12 review — NC Job Type/Subtype default to the NC "Rough In"
          // path on the initial Layout appointment (Layout is part of rough-in).
          // Value MUST match the dependent picklist fullName "Rough In" (no
          // hyphen) or it renders off-list. [Jun-13 regression fix]
          Job_Type__c: 'Rough In',
          Job_Subtype__c: 'Rough In',
          Job_Number__c: ofp?.Job_Number__c || null,   // copy Job # from the Opportunity Floor Plan down to the WO [Jun-29]
          Jurisdiction__c: runJurisdiction || null,
          Subdivision__c: project.Subdivision__c || null,   // T2-2: cascade subdivision Opp → Project → WO (→ cover sheet / WO record page)
          // Jun-12 review (Bobby): stamp the jurisdiction's tax rate onto the WO.
          Tax_Rate__c: runJurisdiction ? (org.get('Jurisdiction__c', runJurisdiction)?.Tax_Rate__c ?? null) : null,
          // Project Total — inherited from the selected Opportunity Floor Plan's
          // bid total at Create-Work-Orders time (QB-1). Basis for billing math.
          Total_Project_Amount__c: _ofpTotal(ofp),
          Rough_In_Start__c: r.RoughInStart || null,
          Trim_Start__c: r.TrimStart || null,
          // Appointment flags for C16 automations
          ...Object.fromEntries(APPT_TYPES.map(a => [a.key, !!runAppts[a.key]])),
        });
        recordRow('WorkOrder', newWO.Id);

        // 3. Layout ServiceAppointment.
        //    - EarliestStartTime = today (start of day) — NOT SchedStartTime.
        //    - DueDate = today + WorkType.Due_Date_Offset__c (default 7 days).
        //    - SchedStartTime / SchedEndTime intentionally NOT pre-populated;
        //      dispatcher sets those via Get Candidates / Book flow.
        //    - Status deliberately 'None' (presenter advances via N.2).
        //    - Address copied from the Lot Account.
        //    Duration: row override if entered, else WorkType default (3h).
        const durHours = (() => {
          const n = parseFloat(r.Duration);
          return Number.isFinite(n) && n > 0 ? n : 3;
        })();
        const newSA = org.create('ServiceAppointment', {
          AppointmentNumber: _nextAppointmentNumber(),
          Subject: 'Layout — ' + lotSubj,
          WorkOrderId: newWO.Id,
          AccountId:   lotAcc.Id,
          Project__c:  projectId,       // Pass 3 — SA rolls up on the Project's Appointments related list
          Status:      'None',          // <-- renders as "--None--"; presenter advances via N.2
          Company__c:  "Bob's",
          Department__c: 'New Construction',
          Job_Type__c: 'Rough In',       // [Jun-13] match dependent picklist fullName (no hyphen)
          Job_Subtype__c: 'Rough In',
          // Pass 3 — Brand matches the spawned WO: inherited from the Opp,
          // 'Bobs' fallback only.
          Brand__c:    runBrand,
          WorkTypeId:  LAYOUT_WORK_TYPE_ID,
          ServiceTerritoryId: runServiceTerritory || null,  // run-wide territory
          RevenueType__c: 'Revenue',
          EarliestStartTime: _atTimeIso(today, 0),
          DueDate:           _atTimeIso(dueDateISO, 23),
          Duration:          durHours,
          Street:    lotAcc.BillingStreet,
          City:      lotAcc.BillingCity,
          State:     lotAcc.BillingState,
          PostalCode: lotAcc.BillingPostalCode,
        });
        recordRow('ServiceAppointment', newSA.Id);

        // Appt_*_Needed__c flags are stamped on the WO (below) for dispatcher reference.
        // Appointments are NOT created early — that clutters the dispatch console.
        // Dispatchers create phase appointments when they are ready to schedule them.

        // 4. Work Order Line Items.
        //    PRIMARY PATH (Option B — OFP→WOLI): source from the OFP's HVAC
        //    systems (Opp_FP_System__c), expanding each system to its component
        //    products and keeping ONLY those with Product2.Is_Asset__c = true.
        //    Asset-worthy = the field-installed, serial/warranty-tracked
        //    equipment a technician hangs: outdoor units, air handlers, coils,
        //    furnaces, strip-heat modules, smart thermostats, tankless water
        //    heaters. Copper, grout, lineset, supplies, labor, permits, filters
        //    and bath fans are NOT assets and stay quote-side. The component set
        //    comes from the per-system component lookups (set by the Bid LWC),
        //    or from the selected bundle expanded through Bundle_Component__c.
        // WOFP-4: WOLIs are no longer created here. The WOFP pipeline
        // (automations/wofp-pipeline.jsx) fires on the WorkOrder afterInsert above —
        // it deep-copies the assigned OFP into a per-WO Work Order Floor Plan (WOFP)
        // snapshot and generates the asset WOLIs FROM that snapshot (same per-unit
        // qty-1, Is_Asset-gated rules, plus the Floor-Plan-BOM fallback, now centralized
        // in the trigger). The WO keeps Opportunity_Floor_Plan__c (set above) as the
        // trigger source. Because the trigger runs synchronously inside org.create, the
        // WOFP + WOLIs already exist here — adopt them into this batch's rollback set +
        // running counts so Undo and the summary stay accurate.
        for(const w of (org.list('WorkOrder_Floor_Plan__c', x => x.Work_Order__c === newWO.Id) || [])){
          recordRow('WorkOrder_Floor_Plan__c', w.Id);
          for(const s of (org.list('WO_FP_System__c', x => x.WorkOrder_Floor_Plan__c === w.Id) || [])){
            recordRow('WO_FP_System__c', s.Id);
            for(const so of (org.list('WO_FP_System_Option__c', y => y.WO_FP_System__c === s.Id) || [])) recordRow('WO_FP_System_Option__c', so.Id);
          }
          for(const po of (org.list('WO_FP_Project_Option__c', x => x.WorkOrder_Floor_Plan__c === w.Id) || [])) recordRow('WO_FP_Project_Option__c', po.Id);
        }
        for(const li of (org.list('WorkOrderLineItem', x => x.WorkOrderId === newWO.Id) || [])){
          recordRow('WorkOrderLineItem', li.Id);
          nWOLI++;
        }

        // Row committed.
        nAcc++; nWO++; nSA++;
      } catch (err) {
        // Re-throw with row context so the outer batch catch can roll back
        // every record from every row in this submission, screen-flow style.
        const msgs = (err && err.details && err.details.length)
          ? err.details
          : [String(err && err.message ? err.message : err)];
        const wrapped = new Error(
          'Row ' + (idx + 1) + ' (' + (lotLabel || 'Row ' + (idx + 1)) + '): ' + msgs.join('; ')
        );
        wrapped.rowFailure = { rowIndex: idx + 1, lotLabel: lotLabel || 'Row ' + (idx + 1), msgs };
        throw wrapped;
      }
      });
    } catch (batchErr) {
      // Halting failure: roll back everything created in this submission and
      // surface the offending row in the failure list.
      rollbackBatch();
      const failure = batchErr.rowFailure || {
        rowIndex: 0,
        lotLabel: 'Submission',
        msgs: [String(batchErr && batchErr.message ? batchErr.message : batchErr)],
      };
      setFailures([failure]);
      pushToast({
        kind: 'error',
        msg: 'Create Work Orders failed \u2014 nothing was saved. See details above.',
      });
      return;
    }

    // ---- Phase 3: success. Clear failures, toast, close. ----
    setFailures([]);
    pushToast({
      kind: 'success',
      msg: nWO + ' Work Order' + (nWO === 1 ? '' : 's') + ' created \u00b7 '
         + nAcc + ' lot account' + (nAcc === 1 ? '' : 's') + ' \u00b7 '
         + nSA + ' layout SA' + (nSA === 1 ? '' : 's') + ' \u00b7 '
         + nWOLI + ' line item' + (nWOLI === 1 ? '' : 's'),
    });
    onDone && onDone();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="WorkOrder" size={24}/>
          <div style={{flex:1}}>
            <div className="flow-step">Project · Create Work Orders</div>
            <div className="title">Create Work Orders — {project.Name}</div>
          </div>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {failures.length > 0 && (
            <div
              className="flow-note"
              role="alert"
              style={{marginBottom:14, background:'#fef0ed', borderColor:'#ea001e', color:'#ba0517'}}
            >
              <div style={{fontWeight:600, marginBottom:4}}>
                {failures.length} row{failures.length === 1 ? '' : 's'} failed — nothing was created for these. Fix the issue and re-click Create.
              </div>
              <ul style={{margin:'4px 0 0 18px', padding:0}}>
                {failures.map(f => (
                  <li key={f.rowIndex} style={{marginBottom:2}}>
                    <strong>Row {f.rowIndex} ({f.lotLabel}):</strong>{' '}
                    {f.msgs.join('; ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flow-note" style={{marginBottom:14}}>
            <strong>Builder:</strong> {builder.Name} &middot;{' '}
            <strong>Opportunity:</strong> {opp?.Name || <em style={{color:'#ba0517'}}>none linked</em>} &middot;{' '}
            <strong>Plans on this deal:</strong> {ofps.length}
          </div>
          <div style={{fontSize:12,color:'#54698d',marginBottom:10}}>
            Add one row per lot. Each row creates a site <strong>Account</strong>, a scheduled <strong>Work Order</strong>,
            a Layout <strong>Service Appointment</strong> (Status blank — dispatcher books it via <em>Get Candidates</em>),
            and <strong>Work Order Line Items</strong> for every Equipment, Strip Heat, Thermostat, Fan, and Accessory
            product on the selected floor plan's BOM.
            Subsequent phases (Rough-in, Line Set, Trim, Gas Pipe, Hook-Up) are added per-WO later.
          </div>

          {/* C7/SQ-1/Q35: Above-repeater run-wide controls. Set once; apply to all lots in this run.
              To mix appt sets or jurisdictions, finish this run then re-open the modal. */}
          <div style={{ border: '1px solid #dddbda', borderRadius: 6, background: '#fafaf9', padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#032d60', marginBottom: 10, textTransform: 'uppercase', letterSpacing: .4 }}>
              Run-Wide Settings — applied to every lot in this run
            </div>
            <div style={{ display: 'flex', gap: 32, flexWrap: 'wrap', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#3e3e3c', marginBottom: 5 }}>Jurisdiction</div>
                <LookupCombobox
                  value={runJurisdiction || null}
                  onChange={id => setRunJurisdiction(id || '')}
                  targetObj="Jurisdiction__c"
                  placeholder="Search jurisdictions…"
                />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#3e3e3c', marginBottom: 5 }}>Service Territory</div>
                <select
                  value={runServiceTerritory}
                  onChange={e => setRunServiceTerritory(e.target.value)}
                  title="Service Territory — stamped on every Work Order and Layout appointment in this run"
                  style={{ padding: '6px 8px', border: '1px solid #c9c7c5', borderRadius: 4, fontSize: 13, background: '#fff', minWidth: 200 }}
                >
                  <option value="">— Select territory —</option>
                  {territories.map(t => (
                    <option key={t.Id} value={t.Id}>{t.Name}</option>
                  ))}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#3e3e3c', marginBottom: 5 }}>Appointments Required</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 14px' }}>
                  {APPT_TYPES.map(a => (
                    <label key={a.key} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, cursor: 'pointer', margin: 0 }}>
                      <input type="checkbox" checked={!!runAppts[a.key]} onChange={e => setRunAppts(p => ({ ...p, [a.key]: e.target.checked }))} />
                      {a.label}
                    </label>
                  ))}
                </div>
                <div style={{ fontSize: 10, color: '#706e6b', marginTop: 3 }}>Checked phases are recorded on each Work Order. Appointments are <strong>not</strong> created now — dispatchers schedule them when ready.</div>
              </div>
            </div>
          </div>

          {/* Column layout per CL-08 (2026-04-29):
              Lot | Street | City | State | Zip | Floor Plan | Duration | × */}
          {/* N.x (2026-06-15) — Flow-Repeater-style lot blocks. Each lot is a
              stacked card of regular fields laid out on a 12-column grid (no
              table / no header row). Add / remove blocks below; run-wide
              settings live above. Mirrors the Salesforce Screen-Flow Repeater. */}
          <div className="wo-rep">
            {rows.map((row, idx) => {
              const inputStyle = {width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,boxSizing:'border-box'};
              const cell = (span, label, node) => (
                <div style={{gridColumn:'span ' + span, display:'flex', flexDirection:'column', gap:4, minWidth:0}}>
                  <label style={{fontSize:11, fontWeight:700, color:'#3e3e3c', letterSpacing:.2}}>{label}</label>
                  {node}
                </div>
              );
              return (
                <div key={row.key} className="wo-rep-block">
                  <div className="wo-rep-block-head">
                    <span className="wo-rep-block-title">
                      Lot {idx + 1}{row.LotNumber ? ' — #' + row.LotNumber : ''}{row.Street ? ' · ' + row.Street : ''}
                    </span>
                    <button type="button" className="repeater-remove" onClick={() => removeRow(row.key)} title="Remove lot" aria-label="Remove lot">×</button>
                  </div>
                  <div className="wo-rep-grid">
                    {cell(2, 'Lot #',
                      <input value={row.LotNumber} onChange={e => setRow(row.key, {LotNumber: e.target.value})} placeholder="14" style={inputStyle} />)}
                    {cell(10, <span>Street <span style={{color:'#ba0517'}}>*</span></span>,
                      <input value={row.Street} onChange={e => setRow(row.key, {Street: e.target.value})} placeholder="2340 Parkside Dr" style={inputStyle} />)}
                    {cell(5, 'City',
                      <input value={row.City} onChange={e => setRow(row.key, {City: e.target.value})} placeholder="Sammamish" style={inputStyle} />)}
                    {cell(2, 'State',
                      <input value={row.State} onChange={e => setRow(row.key, {State: e.target.value.toUpperCase().slice(0,2)})} placeholder="WA" maxLength={2} style={{...inputStyle, textTransform:'uppercase'}} />)}
                    {cell(2, 'Zip',
                      <input value={row.PostalCode} onChange={e => setRow(row.key, {PostalCode: e.target.value})} placeholder="98075" inputMode="numeric" style={inputStyle} />)}
                    {cell(3, 'Floor Plan',
                      <select value={row.OFPId} onChange={e => setRow(row.key, {OFPId: e.target.value})} style={{...inputStyle, background:'#fff'}}>
                        <option value="">— Select plan —</option>
                        {ofps.map(o => (<option key={o.Id} value={o.Id}>{_ofpLabel(o)}</option>))}
                      </select>)}
                    {cell(4, 'Duration (hrs)',
                      <input value={row.Duration} onChange={e => setRow(row.key, {Duration: e.target.value})} placeholder="3" inputMode="decimal" title="Hours — written to the Layout SA's Duration field" style={{...inputStyle, textAlign:'right'}} />)}
                    {cell(4, 'Rough-In Start',
                      <input type="date" value={row.RoughInStart || ''} onChange={e => setRow(row.key, {RoughInStart: e.target.value})} title="Rough-In Start Date — written to WO.Rough_In_Start__c" style={inputStyle} />)}
                    {cell(4, 'Trim Start',
                      <input type="date" value={row.TrimStart || ''} onChange={e => setRow(row.key, {TrimStart: e.target.value})} title="Trim Start Date — written to WO.Trim_Start__c" style={inputStyle} />)}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{marginTop:10}}>
            <button
              type="button"
              onClick={addRow}
              className="btn"
              style={{display:'inline-flex',alignItems:'center',gap:6}}
            >
              + Add Lot
            </button>
          </div>

          {ofps.length === 0 && (
            <div className="flow-note" style={{marginTop:14,background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>
              No Opportunity Floor Plans found{opp ? ' on this Opportunity' : ''}. Add plans to the Opportunity before creating work orders.
            </div>
          )}

          <div className="flow-note" style={{marginTop:14}}>
            <strong>{rows.length}</strong> row{rows.length === 1 ? '' : 's'} on the form.
            Each valid row creates: <strong>1 Account</strong> (Lot, parented to {builder.Name}) · <strong>1 Work Order</strong> · <strong>1 Layout SA</strong> (EarliestStart = today, Due = today + {_workTypeDueDateOffset(LAYOUT_WORK_TYPE_ID)}d) · <strong>WOLIs</strong> from OFP BOM (Equipment, Strip Heat, Thermostat, Fan, Accessory).
          </div>
          <div className="flow-note" style={{marginTop:8,background:'#f3f3f3',borderColor:'#dddbda',color:'#3e3e3c',fontSize:11}}>
            <strong>Out of scope v1:</strong> Rough-in / Line Set / Trim / Gas Pipe / Hook-Up SAs (created manually post-Layout), trade = Electrical. Service Territory is now selectable per lot (stamped on the WO + Layout SA). Labor, Permit, and Supplies BOM lines excluded from WOLIs (quote-side only). All defaulted to Bob's · HVAC · New Construction.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn primary"
            onClick={submit}
            disabled={!canSubmit}
          >
            Create Work Orders
          </button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   SpawnWorkOrdersModalV2 — screen-flow rebuild (Jun-16 review w/ Bobby).

   Repeaters can't host sections / control field placement, so per the
   call we model the actual Salesforce screen-flow pattern instead:
   ONE lot per screen. The user fills a lot, clicks Next (the lot is
   pushed to an in-memory collection and the form resets, carrying
   forward the values that don't change lot-to-lot), and repeats. Finish
   commits the whole collection (plus the lot on screen, if valid) in one
   all-or-nothing batch — same record graph + rollback contract as V1.

     Apply to All (run-wide):  Territory, Jurisdiction
     Per lot:  Lot #, Floor Plan, Rough-In Start, Latitude
               Duration (hrs),      Trim Start,   Longitude
               Street
               City, State, Zip, County
     Persisted on Next:  Duration, City, State, Zip, County, Lat, Lon
                         (+ Territory/Jurisdiction are run-wide)
     Reset on Next:      Lot #, Floor Plan, Street, Rough-In, Trim
     Next enabled when:  Floor Plan set AND (Street OR lat+lon)
   Appointment-required checkboxes dropped per review; Layout is the
   only phase flagged on the spawned WO (Appt_Layout_Needed__c = true).
   ============================================================ */
function SpawnWorkOrdersModalV2({projectId, onClose, onDone}){
  useOrg();
  const project = org.get('PMT_Project__c', projectId);
  const builder = project?.Account__c ? org.get('Account', project.Account__c) : null;
  const opp     = project?.Opportunity__c ? org.get('Opportunity', project.Opportunity__c) : null;

  const ofps = opp
    ? org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === opp.Id)
    : org.list('Opportunity_Floor_Plan__c');

  const territories = org.list('ServiceTerritory', t => t.IsActive !== false)
    .sort((a, b) => String(a.Name || '').localeCompare(String(b.Name || '')));

  const defaultDuration = React.useMemo(
    () => _workTypeDefaultHours(LAYOUT_WORK_TYPE_ID) ?? 3,
    []
  );

  // Fresh lot — `carry` seeds the fields that persist screen-to-screen.
  const blankLot = (carry) => ({
    LotNumber: '', OFPId: '', Street: '', RoughInStart: '', TrimStart: '',
    BuilderRequestDate: '', Description: '', Subject: '',
    City:       (carry && carry.City)       || '',
    State:      (carry && carry.State)      || '',
    PostalCode: (carry && carry.PostalCode) || '',
    County:     (carry && carry.County)     || '',
    Latitude:   (carry && carry.Latitude)   || '',
    Longitude:  (carry && carry.Longitude)  || '',
  });

  const [applyOpen, setApplyOpen]     = React.useState(true);
  const [runJurisdiction, setRunJur]  = React.useState(opp?.Jurisdiction__c || '');
  const [runTerritory, setRunTerr]    = React.useState('');
  // Optional appointment selection — starred/always types have no toggle (created in bg).
  const [apptSel, setApptSel]         = React.useState(() => Object.fromEntries(APPT_TYPES.filter(a => !a.always).map(a => [a.key, false])));
  // Per-appointment config keyed by type: Duration (WorkType default hrs), Earliest Start
  // (today), Due Date (+30d). Starred types read their defaults from here too.
  const [apptCfg, setApptCfg]         = React.useState(() => Object.fromEntries(APPT_TYPES.map(a => [a.key, {
    duration: _workTypeDefaultHours(a.workTypeId) ?? 3,
    earliestStart: _todayISO(),
    dueDate: _addDaysIso(_todayISO(), 30),
  }])));
  const [lot, setLot]                 = React.useState(() => blankLot());
  const [addrMode, setAddrMode]       = React.useState('address');  // 'address' | 'geo' — which location set is shown (the other is hidden, not destroyed)
  const [created, setCreated]         = React.useState([]);  // committed WO summary rows
  const [view, setView]               = React.useState('wo');  // 'wo' | 'appts' | 'summary' | 'done'
  const [err, setErr]                 = React.useState(null);

  if(!project){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Project not found</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body"><div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>Unable to resolve Project {projectId}.</div></div>
        </div>
      </div>
    );
  }
  if(!builder){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">No Builder Account</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body"><div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>This Project has no Account linked. Lot accounts inherit billing info from the parent Builder — set Project.Account before creating work orders.</div></div>
        </div>
      </div>
    );
  }

  const sf = (patch) => {
    setErr(null);
    setLot(l => {
      const next = {...l, ...patch};
      // Keep the WO Subject prefilled in the standard format as the naming inputs change
      // (unless the user is editing the Subject field itself). Consistent prefill for the
      // end user; downstream custom-edit / re-stamp handling is deferred.
      if(!('Subject' in patch) && ('LotNumber' in patch || 'Street' in patch || 'Latitude' in patch || 'Longitude' in patch)){
        next.Subject = _woSubjectFor(project.Subdivision__c, next.LotNumber, next.Street, latlonOk(next) ? {latitude: next.Latitude, longitude: next.Longitude} : null);
      }
      return next;
    });
  };

  const latlonOk = (r) => {
    const a = parseFloat(r.Latitude), b = parseFloat(r.Longitude);
    return Number.isFinite(a) && Number.isFinite(b);
  };
  // PC-7/FIX-3: Floor Plan AND address/geo are BOTH optional — the office can create
  // Work Orders for capacity planning before a plan is assigned or an address is known.
  // Assigning the plan to the WO later stamps the WOFP + generates the WOLIs (pipeline
  // trigger); a conditional banner flags the missing address until it's added.
  const lotValid = (r) => true;
  const currentValid = lotValid(lot);

  const carryForward = () => blankLot({
    City: lot.City, State: lot.State, PostalCode: lot.PostalCode, County: lot.County,
    Latitude: lot.Latitude, Longitude: lot.Longitude, Duration: lot.Duration,
  });

  // Save COMMITS the on-screen lot immediately (one transaction per lot — a later
  // failure never discards earlier work), records it in the summary, resets the
  // form with carry-forward values, and shows the summary screen.
  // Wizard nav: WO Setup → Appointment Setup → Summary (review) → Create (commit) → Repeat/Exit.
  const goToAppts   = () => { if(!currentValid) return; setErr(null); setView('appts'); };
  const goToSummary = () => { setErr(null); setView('summary'); };
  const backToWo    = () => { setErr(null); setView('wo'); };
  const backToAppts = () => { setErr(null); setView('appts'); };
  const doCreate = () => {
    const res = commit([lot]);
    if(!res || !res.ok) return;            // commit surfaced the error + rolled back
    setCreated(c => [...c, ...res.rows]);
    setErr(null);
    setView('done');
  };

  // ---- commit: build Account + WO + Layout SA + WOLIs for every queued lot,
  //      all-or-nothing (any throw rolls the whole batch back). ----
  const commit = (lots) => {
    let nAcc = 0, nWO = 0, nSA = 0, nTask = 0, nWOLI = 0;
    const rows = [];   // summary rows for the read-only datatable
    const createdInBatch = [];
    const rollbackBatch = () => {
      for(let i = createdInBatch.length - 1; i >= 0; i--){
        try { org.delete(createdInBatch[i].sobj, createdInBatch[i].id); } catch(_){}
      }
    };
    const today = _todayISO();
    const dueDateOffset = _workTypeDueDateOffset(LAYOUT_WORK_TYPE_ID);
    const dueDateISO = _addDaysIso(today, dueDateOffset);
    const runBrand = opp?.Brand__c || 'Bobs';
    const runSharePointUrl = opp?.SharePoint_URL__c || null;
    const _pctOr = (v, fb) => (Number.isFinite(Number(v)) && v !== null && v !== undefined && v !== '') ? Number(v) : fb;
    // CC-2: billing % originate from the source Opportunity (editable per job),
    // falling back to the builder account default, then the engagement standard.
    const roughInPct   = _pctOr(opp?.Rough_In_Billing_Pct__c,  _pctOr(builder.Default_Rough_In_Billing_Pct__c, 35));
    const trimPct      = _pctOr(opp?.Trim_Billing_Pct__c,      _pctOr(builder.Default_Trim_Billing_Pct__c, 65));
    const retentionPct = _pctOr(opp?.Retention_Billing_Pct__c, _pctOr(builder.Default_Retention_Billing_Pct__c, 0));
    const taxRate = runJurisdiction ? (org.get('Jurisdiction__c', runJurisdiction)?.Tax_Rate__c ?? null) : null;

    try {
      lots.forEach((r, idx) => {
        const ofp = org.get('Opportunity_Floor_Plan__c', r.OFPId);
        const fp  = ofp?.Floor_Plan__c ? org.get('Floor_Plan__c', ofp.Floor_Plan__c) : null;
        const fpLabel = fp?.Name || ofp?.Plan_Number__c || 'Plan';
        // Lot label for record naming. If Lot # is left blank, DON'T invent "Lot 1"
        // (idx+1) — that stamps a false lot number onto every unnumbered record. Fall
        // back to the street, then the plan name; leave the actual Lot_Number__c blank.
        const lotLabel = r.LotNumber.trim() ? 'Lot ' + r.LotNumber.trim() : (r.Street.trim() || fpLabel);
        const lotSubj  = lotLabel === fpLabel ? fpLabel : lotLabel + ' — ' + fpLabel;
        const recordRow = (sobj, id) => createdInBatch.push({sobj, id});
        const geo = latlonOk(r) ? { latitude: parseFloat(r.Latitude), longitude: parseFloat(r.Longitude) } : null;
        // WO Subject — Subdivision/Plat Lot # - Address/Geolocation (address wins, geo fallback).
        const woSubject = (r.Subject && r.Subject.trim()) ? r.Subject.trim() : _woSubjectFor(project.Subdivision__c, r.LotNumber, r.Street, geo);
        // Appointment plan: every always-on type + each selected optional type, in phase
        // order. Each carries its per-appointment Duration / Earliest Start / Due Date
        // (starred types use the defaults; optional types use the Appointment Setup inputs).
        const _plan = APPT_TYPES
          .filter(a => a.always || !!apptSel[a.key])
          .map(a => {
            const cfg = apptCfg[a.key] || {};
            const durNum = parseFloat(cfg.duration);
            return {
              type: a,
              duration: Number.isFinite(durNum) && durNum > 0 ? durNum : (_workTypeDefaultHours(a.workTypeId) ?? 3),
              earliestStart: cfg.earliestStart || today,
              dueDate: cfg.dueDate || _addDaysIso(today, 30),
            };
          });
        // WO.Duration = total of the SA appointment hours (Task types carry no duration).
        const _woDuration = _plan.filter(p => p.type.kind === 'sa').reduce((h, p) => h + (Number(p.duration) || 0), 0);

        try {
          const lotAcc = org.create('Account', {
            Name: builder.Name + ' — ' + lotLabel,
            Type: 'Lot',
            ParentId: builder.Id,
            Phone: builder.Phone || null,
            BillingStreet:     r.Street.trim()     || null,
            BillingCity:       r.City.trim()       || null,
            BillingState:      r.State.trim()      || null,
            BillingPostalCode: r.PostalCode.trim() || null,
            ShippingStreet:     r.Street.trim()     || null,
            ShippingCity:       r.City.trim()       || null,
            ShippingState:      r.State.trim()      || null,
            ShippingPostalCode: r.PostalCode.trim() || null,
            County__c:     r.County.trim() || null,
            Geolocation__c: geo,
            Lot_Number__c: r.LotNumber.trim() || null,
            Industry: builder.Industry || null,
            Jurisdiction__c: runJurisdiction || null,
            PMT_Project__c: projectId,
            Subdivision__c: project.Subdivision__c || null,   // pull subdivision down to the lot (→ FSL cover sheet)
          });
          recordRow('Account', lotAcc.Id);

          const newWO = org.create('WorkOrder', {
            WorkOrderNumber: _nextWorkOrderNumber(),
            Subject: woSubject,
            Description: (r.Description && r.Description.trim()) || null,
            AccountId: lotAcc.Id,
            ContactId: project.Contact__c || null,
            Project__c: projectId,
            Opportunity_Id__c: project.Opportunity__c || null,   // #45 — Related Opportunity (the deal that spawned the Project)
            Opportunity_Floor_Plan__c: r.OFPId,
            Floor_Plan__c: fp?.Id || null,
            Notes__c: ofp?.Copy_Notes__c || null,   // Jun 2026: carry OFP layout/access notes to the WO so layout/rough-in crews see them
            WorkTypeId: LAYOUT_WORK_TYPE_ID,
            ServiceTerritoryId: runTerritory || null,
            Status: 'New',
            Priority: 'Medium',
            Brand__c: runBrand,
            SharePoint_URL__c: runSharePointUrl,
            Rough_In_Billing_Pct__c: roughInPct,
            Trim_Billing_Pct__c: trimPct,
            Retention_Billing_Pct__c: retentionPct,
            Duration:  _woDuration > 0 ? _woDuration : 24,
            Lot_Number__c: r.LotNumber.trim() || null,
            Square_Footage__c: fp?.Square_Footage__c || null,
            Street:     lotAcc.BillingStreet,
            City:       lotAcc.BillingCity,
            State:      lotAcc.BillingState,
            PostalCode: lotAcc.BillingPostalCode,
            County__c:  r.County.trim() || null,
            Geolocation__c: geo,   // [Jun-29] carry the lot geolocation onto the WO so the cover-sheet Address block shows it (desktop + mobile)
            Department__c: 'New Construction',
            Job_Type__c: 'Rough In',
            Job_Subtype__c: 'Rough In',
            Job_Number__c: ofp?.Job_Number__c || null,   // copy Job # from the Opportunity Floor Plan down to the WO [Jun-29]
            Jurisdiction__c: runJurisdiction || null,
            Subdivision__c: project.Subdivision__c || null,   // T2-2: cascade subdivision Opp → Project → WO (→ cover sheet / WO record page)
            Tax_Rate__c: taxRate,
            // Project Total — inherited from the selected Opportunity Floor Plan's
            // bid total at Create-Work-Orders time (QB-1). Basis for billing math.
            Total_Project_Amount__c: _ofpTotal(ofp),
            Rough_In_Start__c: r.RoughInStart || null,
            Trim_Start__c: r.TrimStart || null,
            Builder_Request_Date__c: r.BuilderRequestDate || null,
            ...Object.fromEntries(APPT_TYPES.filter(a => a.woFlag).map(a => [a.key, a.always || !!apptSel[a.key]])),
          });
          recordRow('WorkOrder', newWO.Id);

          // Create the appointments in phase order (AppointmentNumber ascends with the
          // sequence). SA types → one UNSCHEDULED ServiceAppointment (Status 'None') each,
          // carrying its per-appointment Duration + Earliest Start + Due Date. Task types
          // (Permit Inspections) → a reminder Task for the CSR to check the inspection
          // result. Subject = WO Subject + " — " + type label (mirrors the WO name).
          for (const p of _plan) {
            const a = p.type;
            const apptSubject = woSubject + ' — ' + a.label;
            if (a.kind === 'task') {
              const newTask = org.create('Task', {
                Subject: apptSubject,
                WhatId: newWO.Id,
                WhatType__c: 'WorkOrder',
                Status: 'Not Started',
                Priority: 'Normal',
                ActivityDate: p.dueDate,
                Description: 'Reminder: schedule the permit inspection, then confirm the result. If not approved, write up corrections on a service order and reschedule once repaired.',
              });
              recordRow('Task', newTask.Id);
              nTask++;
            } else {
              const newSA = org.create('ServiceAppointment', {
                AppointmentNumber: _nextAppointmentNumber(),
                Subject: apptSubject,
                WorkOrderId: newWO.Id,
                AccountId:   lotAcc.Id,
                Project__c:  projectId,
                Status:      'None',
                Company__c:  "Bob's",
                Department__c: 'New Construction',
                Job_Type__c: 'Rough In',
                Job_Subtype__c: 'Rough In',
                Brand__c:    runBrand,
                WorkTypeId:  a.workTypeId,
                ServiceTerritoryId: runTerritory || null,
                RevenueType__c: 'Revenue',
                EarliestStartTime: _atTimeIso(p.earliestStart, 0),
                DueDate:           _atTimeIso(p.dueDate, 23),
                Duration:          p.duration,
                Street:    lotAcc.BillingStreet,
                City:      lotAcc.BillingCity,
                State:     lotAcc.BillingState,
                PostalCode: lotAcc.BillingPostalCode,
                FSL__InternalSLRGeolocation__c: geo,
              });
              recordRow('ServiceAppointment', newSA.Id);
              nSA++;
            }
          }

          // WOFP-4: WOLIs are generated by the WOFP pipeline on the WorkOrder
          // afterInsert above (deep-copies the OFP → a per-WO WOFP snapshot, then
          // generates the asset WOLIs from it). Adopt the trigger-created records into
          // this batch's rollback set + counts (they already exist — trigger is sync).
          for(const w of (org.list('WorkOrder_Floor_Plan__c', x => x.Work_Order__c === newWO.Id) || [])){
            recordRow('WorkOrder_Floor_Plan__c', w.Id);
            for(const s of (org.list('WO_FP_System__c', x => x.WorkOrder_Floor_Plan__c === w.Id) || [])){
              recordRow('WO_FP_System__c', s.Id);
              for(const so of (org.list('WO_FP_System_Option__c', y => y.WO_FP_System__c === s.Id) || [])) recordRow('WO_FP_System_Option__c', so.Id);
            }
            for(const po of (org.list('WO_FP_Project_Option__c', x => x.WorkOrder_Floor_Plan__c === w.Id) || [])) recordRow('WO_FP_Project_Option__c', po.Id);
          }
          for(const li of (org.list('WorkOrderLineItem', x => x.WorkOrderId === newWO.Id) || [])){
            recordRow('WorkOrderLineItem', li.Id);
            nWOLI++;
          }

          nAcc++; nWO++;
          rows.push({
            lotNumber: r.LotNumber.trim() || '—',
            woNumber:  newWO.WorkOrderNumber,
            subject:   woSubject,
            address:   [r.Street.trim(), [r.City.trim(), r.State.trim()].filter(Boolean).join(', '), r.PostalCode.trim()].filter(Boolean).join(' · ') || '—',
            geo:       latlonOk(r) ? (r.Latitude + ', ' + r.Longitude) : '—',
            plan:      _ofpLabel(ofp),   // OFP identifier (Plan_Number__c first), matching the Floor Plan dropdown — not the source template name
            appts:     _plan.map(p => ({ label: p.type.label, kind: p.type.kind, duration: p.duration, earliest: p.earliestStart, due: p.dueDate })),
          });
        } catch (e) {
          const msgs = (e && e.details && e.details.length) ? e.details : [String(e && e.message ? e.message : e)];
          const wrapped = new Error('Lot ' + (idx + 1) + ' (' + lotLabel + '): ' + msgs.join('; '));
          throw wrapped;
        }
      });
    } catch (batchErr) {
      rollbackBatch();
      setErr(String(batchErr && batchErr.message ? batchErr.message : batchErr) + ' — nothing was saved.');
      pushToast({ kind: 'error', msg: 'Create Work Orders failed — nothing was saved.' });
      return { ok: false };
    }

    pushToast({
      kind: 'success',
      msg: nWO + ' Work Order' + (nWO === 1 ? '' : 's') + ' created · '
         + nAcc + ' lot account' + (nAcc === 1 ? '' : 's') + ' · '
         + nSA + ' appointment' + (nSA === 1 ? '' : 's')
         + (nTask ? ' · ' + nTask + ' task' + (nTask === 1 ? '' : 's') : '') + ' · '
         + nWOLI + ' line item' + (nWOLI === 1 ? '' : 's'),
    });
    return { ok: true, rows };
  };

  // Finish — every lot is already committed (Save writes each one). Just close;
  // onDone refreshes the parent if provided.
  const onFinish = () => { (onDone || onClose)(); };
  const addAnother = () => {
    setErr(null);
    setLot(carryForward());
    setApptSel(Object.fromEntries(APPT_TYPES.filter(a => !a.always).map(a => [a.key, false])));
    setView('wo');
  };

  // ---- styles ----
  const inputStyle = {width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,boxSizing:'border-box'};
  const lblStyle   = {fontSize:11, fontWeight:700, color:'#3e3e3c', letterSpacing:.2};
  const sumTh = {padding:'8px 12px', fontSize:11, fontWeight:700, color:'#3e3e3c', letterSpacing:.3, textTransform:'uppercase', textAlign:'left'};
  const sumTd = {padding:'8px 12px', color:'#080707', verticalAlign:'top'};
  const cell = (span, label, node) => (
    <div style={{gridColumn:'span ' + span, display:'flex', flexDirection:'column', gap:4, minWidth:0}}>
      {label != null && <label style={lblStyle}>{label}</label>}
      {node}
    </div>
  );

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" style={{width:'min(780px, 95vw)'}} onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj="WorkOrder" size={24}/>
          <div style={{flex:1}}>
            <div className="flow-step">Project · Create Work Orders</div>
            <div className="title">Create Work Orders — {project.Name}</div>
          </div>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {/* Wizard step indicator: Work Order → Appointments → Summary → Done */}
          <div style={{display:'flex', gap:6, marginBottom:16, fontSize:11, fontWeight:700, letterSpacing:.3, textTransform:'uppercase', flexWrap:'wrap'}}>
            {[['wo','1 · Work Order'],['appts','2 · Appointments'],['summary','3 · Summary'],['done','4 · Done']].map(([k,lbl]) => {
              const order = ['wo','appts','summary','done'];
              const cur = order.indexOf(view), me = order.indexOf(k);
              const active = me === cur, past = me < cur;
              return (<span key={k} style={{padding:'4px 10px', borderRadius:999, background: active ? '#0176d3' : (past ? '#d3f2de' : '#f3f2f2'), color: active ? '#fff' : (past ? '#1c5b2e' : '#706e6b')}}>{lbl}</span>);
            })}
          </div>

          {view === 'wo' && (<>
          {/* Apply to All — run-wide values (collapsible) */}
          <div style={{border:'1px solid #dddbda', borderRadius:6, marginBottom:18, overflow:'hidden'}}>
            <button
              type="button"
              onClick={() => setApplyOpen(o => !o)}
              style={{display:'flex', alignItems:'center', gap:8, width:'100%', textAlign:'left',
                      background:'#f3f2f2', border:'none', cursor:'pointer',
                      padding:'10px 14px', fontSize:14, fontWeight:600, color:'#080707'}}
            >
              <span style={{fontSize:11, color:'#706e6b'}}>{applyOpen ? '▾' : '▸'}</span>
              Apply to All
            </button>
            {applyOpen && (<>
              <div style={{display:'grid', gridTemplateColumns:'1fr 1fr', gap:'12px 16px', padding:'14px'}}>
                <div style={{display:'flex', flexDirection:'column', gap:4}}>
                  <label style={lblStyle}>Territory</label>
                  <select value={runTerritory} onChange={e => { setErr(null); setRunTerr(e.target.value); }}
                    style={{...inputStyle, background:'#fff'}}>
                    <option value="">— Select territory —</option>
                    {territories.map(t => (<option key={t.Id} value={t.Id}>{t.Name}</option>))}
                  </select>
                </div>
                <div style={{display:'flex', flexDirection:'column', gap:4}}>
                  <label style={lblStyle}>Jurisdiction</label>
                  <LookupCombobox
                    value={runJurisdiction || null}
                    onChange={id => { setErr(null); setRunJur(id || ''); }}
                    targetObj="Jurisdiction__c"
                    placeholder="Search jurisdictions…"
                  />
                </div>
              </div>
            </>)}
          </div>

          {/* Subject + Description — full width, ABOVE the address. Subject is auto-generated
              (Subdivision/Plat Lot # - Address/Geolocation) and re-stamped by the
              WO_Subject_Stamp automation if the address is filled in later. */}
          <div style={{display:'grid', gridTemplateColumns:'1fr', gap:12, marginBottom:14}}>
            {cell(12, 'WO Subject',
              <input
                value={lot.Subject !== '' ? lot.Subject : _woSubjectFor(project.Subdivision__c, lot.LotNumber, lot.Street, latlonOk(lot) ? {latitude: lot.Latitude, longitude: lot.Longitude} : null)}
                onChange={e => sf({Subject: e.target.value})}
                title="Prefilled: Subdivision/Plat Lot # - Address/Geolocation. Editable — the value you set is saved as-is (the naming automation won't overwrite it)."
                style={inputStyle} />)}
            {cell(12, 'Description',
              <textarea value={lot.Description} onChange={e => sf({Description: e.target.value})} placeholder="Optional work order description…" rows={2} style={{...inputStyle, resize:'vertical', fontFamily:'inherit'}} />)}
          </div>

          {/* Per-lot fields — Duration moved to per-appointment on the Appointment step. */}
          <div style={{display:'grid', gridTemplateColumns:'repeat(12, 1fr)', gap:'14px 14px'}}>
            {cell(3, 'Lot #',
              <input value={lot.LotNumber} onChange={e => sf({LotNumber: e.target.value})} placeholder="14" style={inputStyle} />)}
            {cell(3, 'Floor Plan',
              <select value={lot.OFPId} onChange={e => sf({OFPId: e.target.value})} style={{...inputStyle, background:'#fff'}}>
                <option value="">— Select plan —</option>
                {ofps.map(o => (<option key={o.Id} value={o.Id}>{_ofpLabel(o)}</option>))}
              </select>)}
            {cell(2, 'Rough-In Start',
              <input type="date" value={lot.RoughInStart} onChange={e => sf({RoughInStart: e.target.value})} title="Written to WO.Rough_In_Start__c" style={inputStyle} />)}
            {cell(2, 'Trim Start',
              <input type="date" value={lot.TrimStart} onChange={e => sf({TrimStart: e.target.value})} title="Written to WO.Trim_Start__c" style={inputStyle} />)}
            {cell(2, 'Builder Request',
              <input type="date" value={lot.BuilderRequestDate} onChange={e => sf({BuilderRequestDate: e.target.value})} title="Written to WO.Builder_Request_Date__c" style={inputStyle} />)}
          </div>

          {/* Location — Address / Geolocation toggle. The inactive set is HIDDEN
              (display:none), not unmounted, so values typed in either remain when
              toggling back. Next gate still requires Street OR lat+lon. */}
          <div style={{marginTop:18}}>
            <div style={{display:'inline-flex', border:'1px solid #c9c7c5', borderRadius:999, overflow:'hidden', marginBottom:12}}>
              {[{k:'address', label:'Address'}, {k:'geo', label:'Geolocation'}].map(opt => {
                const on = addrMode === opt.k;
                return (
                  <button key={opt.k} type="button" onClick={() => { setErr(null); setAddrMode(opt.k); }}
                    style={{border:'none', cursor:'pointer', padding:'6px 20px', fontSize:13, fontWeight:600,
                            background: on ? '#0176d3' : '#fff', color: on ? '#fff' : '#3e3e3c'}}>
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Address set */}
            <div style={{display: addrMode === 'address' ? 'grid' : 'none', gridTemplateColumns:'repeat(12, 1fr)', gap:'14px 14px'}}>
              {cell(12, 'Street',
                <input value={lot.Street} onChange={e => sf({Street: e.target.value})} placeholder="2340 Parkside Dr" style={inputStyle} />)}
              {cell(4, 'City',
                <input value={lot.City} onChange={e => sf({City: e.target.value})} placeholder="Sammamish" style={inputStyle} />)}
              {cell(3, 'County',
                <input value={lot.County} onChange={e => sf({County: e.target.value})} placeholder="King" style={inputStyle} />)}
              {cell(2, 'State',
                <input value={lot.State} onChange={e => sf({State: e.target.value.toUpperCase().slice(0,2)})} placeholder="WA" maxLength={2} style={{...inputStyle, textTransform:'uppercase'}} />)}
              {cell(3, 'Zip',
                <input value={lot.PostalCode} onChange={e => sf({PostalCode: e.target.value})} placeholder="98075" inputMode="numeric" style={inputStyle} />)}
            </div>

            {/* Geolocation set */}
            <div style={{display: addrMode === 'geo' ? 'grid' : 'none', gridTemplateColumns:'repeat(12, 1fr)', gap:'14px 14px'}}>
              {cell(6, 'Latitude',
                <input value={lot.Latitude} onChange={e => sf({Latitude: e.target.value})} placeholder="47.6101" inputMode="decimal" style={inputStyle} />)}
              {cell(6, 'Longitude',
                <input value={lot.Longitude} onChange={e => sf({Longitude: e.target.value})} placeholder="-122.0326" inputMode="decimal" style={inputStyle} />)}
            </div>
          </div>

          {err && (
            <div className="flow-note" role="alert" style={{marginTop:16, background:'#fef0ed', borderColor:'#ea001e', color:'#ba0517'}}>
              {err}
            </div>
          )}
          {ofps.length === 0 && (
            <div className="flow-note" style={{marginTop:16, background:'#fef0ed', borderColor:'#ea001e', color:'#ba0517'}}>
              No Opportunity Floor Plans found{opp ? ' on this Opportunity' : ''}. Add plans to the Opportunity before creating work orders.
            </div>
          )}

          </>)}

          {/* ---- Screen 2: Appointment Setup ---- */}
          {view === 'appts' && (
            <div>
              <div className="flow-note" style={{marginBottom:14, background:'#eef4ff', borderColor:'#0176d3', color:'#032d60'}}>
                <strong>Always created:</strong> {APPT_TYPES.filter(a => a.always).map(a => a.label).join(', ')}. These run automatically with the work-type default duration, an earliest start of today, and a 30-day due date. Check any additional appointments below to include them and set their timing.
              </div>
              {/* Optional appointment types — fixed-column grid, wraps to the next row. */}
              <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(180px, 1fr))', gap:'8px 14px', marginBottom:16}}>
                {APPT_TYPES.filter(a => !a.always).map(a => (
                  <label key={a.key} style={{display:'flex', alignItems:'center', gap:6, fontSize:13, cursor:'pointer', margin:0}}>
                    <input type="checkbox" checked={!!apptSel[a.key]}
                           onChange={e => { setErr(null); setApptSel(p => ({...p, [a.key]: e.target.checked})); }} />
                    {a.label}
                  </label>
                ))}
              </div>
              {/* Conditional config line per checked optional type. */}
              {APPT_TYPES.filter(a => !a.always && !!apptSel[a.key]).map(a => {
                const cfg = apptCfg[a.key] || {};
                const setCfg = (patch) => setApptCfg(p => ({...p, [a.key]: {...p[a.key], ...patch}}));
                return (
                  <div key={a.key} style={{display:'grid', gridTemplateColumns:'repeat(12,1fr)', gap:'8px 14px', padding:'10px 12px', border:'1px solid #dddbda', borderRadius:6, marginBottom:8, alignItems:'end'}}>
                    <div style={{gridColumn:'span 3', fontSize:13, fontWeight:600, color:'#080707', alignSelf:'center'}}>{a.label}</div>
                    {cell(3, 'Duration (hrs)',
                      <input value={cfg.duration} onChange={e => setCfg({duration: e.target.value})} inputMode="decimal" style={{...inputStyle, textAlign:'right'}} />)}
                    {cell(3, 'Earliest Start',
                      <input type="date" value={cfg.earliestStart} onChange={e => setCfg({earliestStart: e.target.value})} style={inputStyle} />)}
                    {cell(3, 'Due Date',
                      <input type="date" value={cfg.dueDate} onChange={e => setCfg({dueDate: e.target.value})} style={inputStyle} />)}
                  </div>
                );
              })}
              {err && (<div className="flow-note" role="alert" style={{marginTop:16, background:'#fef0ed', borderColor:'#ea001e', color:'#ba0517'}}>{err}</div>)}
            </div>
          )}

          {/* ---- Screen 3: Summary (review before commit) ---- */}
          {view === 'summary' && (() => {
            const geoPrev = latlonOk(lot) ? {latitude: lot.Latitude, longitude: lot.Longitude} : null;
            const subjPrev = (lot.Subject && lot.Subject.trim()) ? lot.Subject.trim() : _woSubjectFor(project.Subdivision__c, lot.LotNumber, lot.Street, geoPrev);
            const planPrev = APPT_TYPES.filter(a => a.always || !!apptSel[a.key]);
            const ofpPrev = lot.OFPId ? org.get('Opportunity_Floor_Plan__c', lot.OFPId) : null;
            return (
              <div>
                <div className="flow-note" style={{marginBottom:14, background:'#f3f2f2', borderColor:'#c9c7c5', color:'#3e3e3c'}}>
                  Review this Work Order and its appointments, then <strong>Create Work Order</strong>.
                </div>
                <div style={{marginBottom:12, fontSize:13, lineHeight:1.6}}>
                  <div><strong>Subject:</strong> {subjPrev}</div>
                  <div><strong>Floor Plan:</strong> {ofpPrev ? _ofpLabel(ofpPrev) : '—'}</div>
                  {lot.Description ? <div><strong>Description:</strong> {lot.Description}</div> : null}
                </div>
                <div style={{border:'1px solid #dddbda', borderRadius:6, overflow:'hidden'}}>
                  <table style={{width:'100%', borderCollapse:'collapse', fontSize:13}}>
                    <thead>
                      <tr style={{background:'#f3f2f2'}}>
                        <th style={sumTh}>#</th><th style={sumTh}>Appointment</th><th style={sumTh}>Type</th>
                        <th style={sumTh}>Duration</th><th style={sumTh}>Earliest</th><th style={sumTh}>Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {planPrev.map((a, i) => {
                        const cfg = apptCfg[a.key] || {};
                        return (
                          <tr key={a.key} style={{borderTop:'1px solid #e5e5e5'}}>
                            <td style={sumTd}>{i + 1}</td>
                            <td style={sumTd}>{a.label}{a.always ? ' ★' : ''}</td>
                            <td style={sumTd}>{a.kind === 'task' ? 'Task' : 'Appt'}</td>
                            <td style={sumTd}>{a.kind === 'task' ? '—' : (cfg.duration + 'h')}</td>
                            <td style={sumTd}>{a.kind === 'task' ? '—' : cfg.earliestStart}</td>
                            <td style={sumTd}>{cfg.dueDate}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div style={{marginTop:8, fontSize:11, color:'#706e6b'}}>★ always-created. Tasks are CSR reminders (Permit Inspections) and carry no duration.</div>
                {err && (<div className="flow-note" role="alert" style={{marginTop:16, background:'#fef0ed', borderColor:'#ea001e', color:'#ba0517'}}>{err}</div>)}
              </div>
            );
          })()}

          {/* ---- Screen 4: Repeat / Exit ---- */}
          {view === 'done' && (
            <div>
              <div className="flow-note" style={{marginBottom:14, background:'#edf6ec', borderColor:'#2e844a', color:'#1c5b2e'}}>
                <strong>{created.length}</strong> Work Order{created.length === 1 ? '' : 's'} created. Add another lot, or finish.
              </div>
              <div style={{border:'1px solid #dddbda', borderRadius:6, overflow:'hidden'}}>
                <table style={{width:'100%', borderCollapse:'collapse', fontSize:13}}>
                  <thead>
                    <tr style={{background:'#f3f2f2'}}>
                      <th style={sumTh}>Lot #</th><th style={sumTh}>Work Order</th><th style={sumTh}>Subject</th><th style={sumTh}>Appts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {created.map((r, i) => (
                      <tr key={i} style={{borderTop:'1px solid #e5e5e5'}}>
                        <td style={sumTd}>{r.lotNumber}</td>
                        <td style={sumTd}>{r.woNumber}</td>
                        <td style={sumTd}>{r.subject}</td>
                        <td style={sumTd}>{(r.appts || []).length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          {view === 'wo' && (<>
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={goToAppts} disabled={!currentValid}>Next: Appointments →</button>
          </>)}
          {view === 'appts' && (<>
            <button className="btn" onClick={backToWo}>← Back</button>
            <button className="btn primary" onClick={goToSummary}>Next: Summary →</button>
          </>)}
          {view === 'summary' && (<>
            <button className="btn" onClick={backToAppts}>← Back</button>
            <button className="btn primary" onClick={doCreate}>Create Work Order</button>
          </>)}
          {view === 'done' && (<>
            <button className="btn" onClick={addAnother}>Add Another Lot</button>
            <button className="btn primary" onClick={onFinish}>Finish</button>
          </>)}
        </div>
      </div>
    </div>
  );
}

registerComponent('SpawnWorkOrdersModal', SpawnWorkOrdersModal);
