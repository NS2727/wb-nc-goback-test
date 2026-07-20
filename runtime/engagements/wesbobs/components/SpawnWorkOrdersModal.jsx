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
     · ServiceAppointment (Rough-in, Status=null so the presenter
       drives dispatch downstream via N.2 Get Candidates / Book)
     · WorkOrderLineItems — one per Equipment, Strip Heat,
       Thermostat, Fan, and Accessory line on the OFP's source
       Floor Plan. Quantity, Unit Price, and Product2Id are
       copied from the Floor_Plan_Product__c BOM lines.

   Intentional scope for v1:
     · Only Rough-in SA spawned per WO. Line Set / Trim / Gas
       Pipe SAs follow later via manual creation or a sibling
       action — avoids cluttering the repeater with per-phase columns.
     · Trade is hard-coded Bob's / HVAC / New Construction. If a
       build calls for Electrical work orders too, the user can
       add a second row per lot (future: trade selector per row).
     · No ServiceTerritory auto-route. WOs land blank; dispatcher
       picks territory via Get Candidates on the SA.
     · WOLI categories included: Equipment, Strip Heat, Thermostat,
       Fan, Accessory. Labor, Permit, Supplies, Note lines are
       deliberately excluded from the WO line items (they're
       quoted-side concerns, not field-install checklist items).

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
function _nextWoliNumber(){
  const wolis = org.list('WorkOrderLineItem');
  let max = 999;
  for(const w of wolis){
    const n = parseInt((w.LineItemNumber || '').replace(/^WOLI-/, ''), 10);
    if(!Number.isNaN(n) && n > max) max = n;
  }
  return 'WOLI-' + String(max + 1).padStart(4, '0');
}

/* ----- Categories from the OFP Floor Plan BOM to carry onto WOLIs -----
   Labor, Permit, Supplies, Note are quote-side concerns and are excluded. */
const WOLI_CATEGORIES = new Set(['Equipment', 'Strip Heat', 'Thermostat', 'Fan', 'Accessory']);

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

/* ----- OFP display label — FP name (dropdown is already scoped to the
   Project's Opportunity, so we don't need to repeat the Opp name here). ----- */
function _ofpLabel(ofp){
  if(!ofp) return '—';
  const fp = ofp.Floor_Plan__c ? org.get('Floor_Plan__c', ofp.Floor_Plan__c) : null;
  const planName = fp?.Name || '';
  const planNum = ofp.Plan_Number__c || '';
  return planName || planNum || ofp.Name || 'OFP';
}

function _mkRow(){
  return {
    key: 'r' + Math.random().toString(36).slice(2, 9),
    LotNumber: '',
    Street: '',
    OFPId: '',
  };
}

function SpawnWorkOrdersModal({projectId, onClose, onDone}){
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

  const [rows, setRows] = React.useState(() => [_mkRow()]);
  // Failures surfaced from the last submit attempt: [{rowIndex, lotLabel, msgs[]}].
  // Cleared when the user edits any row so errors don't go stale.
  const [failures, setFailures] = React.useState([]);

  // Guards — surface the blocker early instead of at Submit.
  if(!project){
    return (
      <div className="modal-back" onClick={onClose}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Project not found</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body"><div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>Unable to resolve Project {projectId}.</div></div>
        </div>
      </div>
    );
  }
  if(!builder){
    return (
      <div className="modal-back" onClick={onClose}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">No Builder Account</span><button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body"><div className="flow-note" style={{background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>This Project has no Account linked. Lot accounts inherit billing info from the parent Builder — set Project.Account before creating records.</div></div>
        </div>
      </div>
    );
  }

  const setRow    = (key, patch) => { setFailures([]); setRows(rs => rs.map(r => r.key === key ? {...r, ...patch} : r)); };
  const addRow    = () => { setFailures([]); setRows(rs => [...rs, _mkRow()]); };
  const removeRow = (key) => { setFailures([]); setRows(rs => rs.length === 1 ? [_mkRow()] : rs.filter(r => r.key !== key)); };

  // A row is "valid" (will be spawned) if it has an OFP pick AND at least
  // one of Lot # / Street — so the user can describe the lot somehow.
  const rowIsValid = (r) => !!r.OFPId && (!!r.LotNumber.trim() || !!r.Street.trim());
  const validRows = rows.filter(rowIsValid);
  const canSubmit = validRows.length > 0;

  // ---- submit: create Account + WO + SA + WOLIs per valid row ----
  // Each row is atomic: all records land or none do. If any create() throws,
  // we roll back the records already created *in that row only*, then record
  // a failure and move to the next row. Surviving rows persist. Modal stays
  // open until user either retries or cancels.
  const submit = () => {
    if(!canSubmit) return;

    const baseDate = project.Initial_Start_Date__c || _todayISO();
    const roughEnd = _addDaysIso(baseDate, 3); // 3 working days for a rough-in
    let nAcc = 0, nWO = 0, nSA = 0, nWOLI = 0;
    const nextFailures = [];

    validRows.forEach((r, idx) => {
      const ofp = org.get('Opportunity_Floor_Plan__c', r.OFPId);
      const fp  = ofp?.Floor_Plan__c ? org.get('Floor_Plan__c', ofp.Floor_Plan__c) : null;
      const fpLabel = fp?.Name || ofp?.Plan_Number__c || 'Plan';
      const lotLabel = r.LotNumber.trim()
        ? 'Lot ' + r.LotNumber.trim()
        : r.Street.trim();

      // Pull the BOM lines for this Floor Plan, filtered to the WOLI categories.
      const bomLines = fp
        ? org.list('Floor_Plan_Product__c', fpp =>
            fpp.Floor_Plan__c === fp.Id && WOLI_CATEGORIES.has(fpp.Category__c)
          )
        : [];

      // Track IDs created this row so we can roll back cleanly on failure.
      const createdThisRow = []; // [{sobj, id}]
      const rollback = () => {
        // Undo in reverse order; ignore secondary errors — the user already
        // has one error to act on.
        for(let i = createdThisRow.length - 1; i >= 0; i--){
          try { org.delete(createdThisRow[i].sobj, createdThisRow[i].id); } catch(_){}
        }
      };

      try {
        // 1. Lot Account — inherits city/state/postal from builder.
        const lotAcc = org.create('Account', {
          Name: builder.Name + ' — ' + lotLabel,
          Type: 'Lot',
          Phone: builder.Phone || null,
          BillingStreet:     r.Street.trim() || builder.BillingStreet || null,
          BillingCity:       builder.BillingCity || null,
          BillingState:      builder.BillingState || null,
          BillingPostalCode: builder.BillingPostalCode || null,
          Industry: builder.Industry || null,
        });
        createdThisRow.push({sobj: 'Account', id: lotAcc.Id});

        // 2. WorkOrder — site address copied from the lot account so the
        //    dispatcher sees the right delivery point without a join.
        const newWO = org.create('WorkOrder', {
          WorkOrderNumber: _nextWorkOrderNumber(),
          Subject: 'Install — ' + lotLabel + ' — ' + fpLabel,
          AccountId: lotAcc.Id,
          Project__c: projectId,
          Opportunity_Floor_Plan__c: r.OFPId,
          Floor_Plan__c: fp?.Id || null,
          WorkTypeId: '08q000000000001',  // Rough-in — default for bulk-spawn NC WOs
          Status: 'Scheduled',
          Priority: 'Medium',
          StartDate: _atTimeIso(baseDate, 8),
          EndDate:   _atTimeIso(roughEnd, 17),
          Duration:  24,  // 3 days × 8h; dispatcher can adjust
          Street:     lotAcc.BillingStreet,
          City:       lotAcc.BillingCity,
          State:      lotAcc.BillingState,
          PostalCode: lotAcc.BillingPostalCode,
        });
        createdThisRow.push({sobj: 'WorkOrder', id: newWO.Id});

        // 3. Rough-in ServiceAppointment — Status deliberately null (presenter
        //    advances via N.2 Get Candidates / Book flow).
        const newSA = org.create('ServiceAppointment', {
          AppointmentNumber: _nextAppointmentNumber(),
          Subject: 'Rough-in — ' + lotLabel + ' — ' + fpLabel,
          WorkOrderId: newWO.Id,
          AccountId:   lotAcc.Id,
          Status:      'None',          // <-- renders as "--None--"; presenter advances via N.2
          Company__c:  "Bob's",
          Department__c: 'New Construction',
          WorkTypeId:  '08q000000000001',  // Rough-in
          RevenueType__c: 'Revenue',
          SchedStartTime: _atTimeIso(baseDate, 8),
          SchedEndTime:   _atTimeIso(baseDate, 16),
          Duration:       8,
        });
        createdThisRow.push({sobj: 'ServiceAppointment', id: newSA.Id});

        // 4. Work Order Line Items — one per Equipment/Strip Heat/Thermostat/Fan/Accessory
        //    BOM line on the source Floor Plan. Quantity and Unit Price are copied
        //    directly; Product2Id links back to the Product record.
        for(const bom of bomLines){
          const prod = bom.Product__c
            ? org.get('Product2', bom.Product__c)
            : null;
          const newWOLI = org.create('WorkOrderLineItem', {
            LineItemNumber: _nextWoliNumber(),
            Subject: bom.Name,
            WorkOrderId: newWO.Id,
            Product2Id: bom.Product__c || null,
            Description: prod?.Description || null,
            Status: 'New',
            Quantity: bom.Quantity__c || 1,
            UnitPrice: bom.Unit_Price__c || 0,
            Discount: 0,
          });
          createdThisRow.push({sobj: 'WorkOrderLineItem', id: newWOLI.Id});
          nWOLI++;
        }

        // Row committed.
        nAcc++; nWO++; nSA++;
      } catch (err) {
        rollback();
        const msgs = (err && err.details && err.details.length)
          ? err.details
          : [String(err && err.message ? err.message : err)];
        nextFailures.push({ rowIndex: idx + 1, lotLabel: lotLabel || 'Row ' + (idx + 1), msgs });
      }
    });

    setFailures(nextFailures);

    if(nextFailures.length === 0){
      pushToast({
        kind: 'success',
        msg: nWO + ' Work Order' + (nWO === 1 ? '' : 's') + ' created · '
           + nAcc + ' lot account' + (nAcc === 1 ? '' : 's') + ' · '
           + nSA + ' rough-in SA' + (nSA === 1 ? '' : 's') + ' · '
           + nWOLI + ' line item' + (nWOLI === 1 ? '' : 's'),
      });
      onDone && onDone();
    } else if(nWO > 0){
      // Partial success — keep modal open so user can see the failures inline.
      pushToast({
        kind: 'warning',
        msg: nWO + ' of ' + validRows.length + ' row' + (validRows.length === 1 ? '' : 's')
           + ' created · ' + nextFailures.length + ' failed — see details above.',
      });
    } else {
      // Everything failed.
      pushToast({
        kind: 'error',
        msg: 'Could not create Work Orders — see details above.',
      });
    }
  };

  return (
    <div className="modal-back" onClick={onClose}>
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
            a Rough-in <strong>Service Appointment</strong> (Status blank — dispatcher books it via <em>Get Candidates</em>),
            and <strong>Work Order Line Items</strong> for every Equipment, Strip Heat, Thermostat, Fan, and Accessory
            product on the selected floor plan's BOM.
          </div>

          <div className="repeater">
            <div className="repeater-head">
              <div style={{flex:'0 0 110px'}}>Lot #</div>
              <div style={{flex:'1 1 260px',minWidth:220}}>Street Address</div>
              <div style={{flex:'1 1 260px',minWidth:220}}>Opportunity Floor Plan</div>
              <div style={{flex:'0 0 36px'}}></div>
            </div>
            {rows.map(row => {
              const valid = rowIsValid(row);
              return (
                <div key={row.key} className="repeater-row">
                  <div style={{flex:'0 0 110px'}}>
                    <input
                      value={row.LotNumber}
                      onChange={e => setRow(row.key, {LotNumber: e.target.value})}
                      placeholder="e.g. 14"
                      style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}
                    />
                  </div>
                  <div style={{flex:'1 1 260px',minWidth:220}}>
                    <input
                      value={row.Street}
                      onChange={e => setRow(row.key, {Street: e.target.value})}
                      placeholder="e.g. 2340 Parkside Dr"
                      style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13}}
                    />
                  </div>
                  <div style={{flex:'1 1 260px',minWidth:220}}>
                    <select
                      value={row.OFPId}
                      onChange={e => setRow(row.key, {OFPId: e.target.value})}
                      style={{width:'100%',padding:'6px 8px',border:'1px solid #c9c7c5',borderRadius:4,fontSize:13,background:'#fff'}}
                    >
                      <option value="">— Select plan —</option>
                      {ofps.map(o => (
                        <option key={o.Id} value={o.Id}>{_ofpLabel(o)}</option>
                      ))}
                    </select>
                  </div>
                  <div style={{flex:'0 0 36px',display:'flex',alignItems:'center',justifyContent:'center'}}>
                    <button
                      type="button"
                      onClick={() => removeRow(row.key)}
                      title="Remove row"
                      style={{
                        width:28,height:28,border:'1px solid #dddbda',borderRadius:4,background:'#fff',
                        color:'#54698d',cursor:'pointer',fontSize:16,lineHeight:1,
                      }}
                    >×</button>
                  </div>
                  {!valid && (row.LotNumber || row.Street || row.OFPId) && (
                    <div style={{flex:'1 1 100%',fontSize:11,color:'#b67d11',paddingLeft:2,paddingTop:2}}>
                      Row needs a Lot # or Address, and an OFP.
                    </div>
                  )}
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
              + Add Row
            </button>
          </div>

          {ofps.length === 0 && (
            <div className="flow-note" style={{marginTop:14,background:'#fef0ed',borderColor:'#ea001e',color:'#ba0517'}}>
              No Opportunity Floor Plans found{opp ? ' on this Opportunity' : ''}. Add plans to the Opportunity before creating work orders.
            </div>
          )}

          <div className="flow-note" style={{marginTop:14}}>
            <strong>{validRows.length} of {rows.length}</strong> row{rows.length === 1 ? '' : 's'} ready to create.
            Each creates: <strong>1 Account</strong> (Lot) · <strong>1 Work Order</strong> · <strong>1 Rough-in SA</strong> · <strong>WOLIs</strong> from OFP BOM (Equipment, Strip Heat, Thermostat, Fan, Accessory).
            Dates keyed off Project Initial Start ({project.Initial_Start_Date__c || '—'}).
          </div>
          <div className="flow-note" style={{marginTop:8,background:'#f3f3f3',borderColor:'#dddbda',color:'#3e3e3c',fontSize:11}}>
            <strong>Out of scope v1:</strong> Line Set / Trim / Gas Pipe SAs, trade = Electrical, ServiceTerritory routing. Labor, Permit, and Supplies BOM lines are excluded from WOLIs (quote-side only). All defaulted to Bob's · HVAC · New Construction.
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn primary"
            onClick={submit}
            disabled={!canSubmit}
          >
            Create {validRows.length} Work Order{validRows.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}

registerComponent('SpawnWorkOrdersModal', SpawnWorkOrdersModal);
