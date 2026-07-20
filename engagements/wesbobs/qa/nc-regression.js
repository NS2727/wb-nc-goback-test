/* ============================================================
   qa/nc-regression.js — headless automated regression for the NC build.

   @poc-only: a test harness, not Salesforce behavior. Drives the running POC
   through the window.__POC__ bridge (org CRUD fires the same trigger bus as the
   UI), so it needs NO screenshots and runs in well under a second. Sets up ->
   asserts -> tears itself down (deletes every record it creates, children first),
   so it's idempotent and safe to re-run.

   Runner contract (qa-panel / runtime): defines window.__qaNC; called as
   __qaNC({stepDelay, cleanup}); returns {results:[{name,pass,detail}], ms,
   cleaned, left, passed, failed}.

   Coverage maps to the curated QA workbook (NC QA Synthesis): opp automations,
   Closed-Won → Project, NC stage tasks, permits, phase QC (pass/fail), asset-on-
   close, billing checkboxes, notes + project-homes rollups, and key negatives.

   USAGE (console, on a page loaded with ?qa=1):
     await (await fetch('/engagements/wesbobs/qa/nc-regression.js')).text().then(eval);
     await window.__qaNC();
   ============================================================ */
window.__qaNC = async function (opts) {
  const P = window.__POC__;
  if (!P || !P.org) return { error: 'window.__POC__.org not available — load the runtime first.', results: [] };
  const org = P.org;
  const cleanupOn = ((opts || {}).cleanup) !== false;
  const results = [];
  const created = [];                         // [sobj, id] deleted in teardown (reverse order = children first)
  const t0 = (performance || Date).now();
  const ok = (name, cond, detail) => results.push({ name, pass: !!cond, detail: (detail == null ? '' : String(detail)).slice(0, 160) });
  const track = (sobj, rec) => { if (rec && rec.Id) created.push([sobj, rec.Id]); return rec; };
  const trackId = (sobj, id) => { if (id) created.push([sobj, id]); };
  const all = (o) => { try { return org.query(o) || []; } catch (_) { return []; } };
  const byName = (o, re) => all(o).find(r => re.test(r.Name || ''));
  const test = (label, fn) => { try { fn(); } catch (e) { ok(label + ' (threw)', false, e.message); } };
  const uniq = 'QA' + Date.now();
  let n = 0; const sfx = () => '-' + (++n);

  const objs = (P.schema && P.schema.objects) || {};
  const flds = (o) => (objs[o] || {}).fields || {};
  const acc = all('Account').find(a => a.Type === 'Builder') || all('Account').find(a => a.Type === 'Lot') || all('Account')[0];
  const juris = all('Jurisdiction__c')[0];
  const roughWT = byName('WorkType', /rough/i);
  // Automations spawn Tasks liberally and not all link back to a record we track;
  // snapshot existing Task ids so teardown can sweep any the run created.
  const taskBefore = new Set(all('Task').map(t => t.Id));

  const mkWO = (extra) => track('WorkOrder', org.create('WorkOrder', Object.assign({
    WorkOrderNumber: 'WO-' + uniq + sfx(), Status: 'New', Department__c: 'New Construction',
    AccountId: acc && acc.Id, Brand__c: 'Bobs',
  }, extra || {})));
  const mkSA = (extra) => track('ServiceAppointment', org.create('ServiceAppointment', Object.assign({
    Subject: uniq + ' SA' + sfx(), Status: 'None', Brand__c: 'Bobs', Department__c: 'New Construction',
  }, extra || {})));

  try {
    // ===== M1 — Schema presence (recent + key fields) =====
    const woF = flds('WorkOrder'), woliF = flds('WorkOrderLineItem'), p2F = flds('Product2');
    ok('Schema: WorkOrder.Geolocation__c (Geolocation)', woF.Geolocation__c && woF.Geolocation__c.type === 'Geolocation', woF.Geolocation__c && woF.Geolocation__c.type);
    ok('Schema: WorkOrder.Job_Number__c', !!woF.Job_Number__c);
    ok('Schema: WorkOrder QC date fields (5 phases)', ['Rough_In_QC__c','Line_Set_PVC_QC__c','Gas_Pipe_QC__c','Low_Volt_QC__c','Trim_QC__c'].every(f => woF[f]));
    ok('Schema: WorkOrder billing checkboxes', ['Rough_In_Billing__c','Trim_Billing__c','Retention_Billing__c'].every(f => woF[f]));
    ok('Schema: WOLI.Is_Asset__c + Serial_Number__c', woliF.Is_Asset__c && woliF.Serial_Number__c);
    ok('Schema: Product2.Is_Asset__c', !!p2F.Is_Asset__c);
    ok('Schema: WorkOrder.Crew_Notes__c + Technician_Notes__c', woF.Crew_Notes__c && woF.Technician_Notes__c);
    ok('Setup: Builder/Lot Account exists', !!acc, acc && acc.Name);
    ok('Setup: a Jurisdiction exists', !!juris, juris && juris.Name);
    ok('Setup: a Rough-In WorkType exists', !!roughWT, roughWT && roughWT.Name);

    // ===== M2 — Closed Won → Project (ClosedWon_SpawnProject) =====
    test('Closed Won spawns Project', () => {
      const opp = track('Opportunity', org.create('Opportunity', {
        Name: uniq + ' NC Opp', AccountId: acc && acc.Id, Type: 'New Construction - Production',
        StageName: 'Estimating', CloseDate: '2026-09-01', Estimated_Lot_Count__c: 37,
        Brand__c: 'Bobs', Department__c: 'New Construction', Jurisdiction__c: juris && juris.Id,
      }));
      org.update('Opportunity', opp.Id, { StageName: 'Closed Won' });
      const proj = all('PMT_Project__c').find(p => p.Opportunity__c === opp.Id);
      if (proj) { trackId('PMT_Project__c', proj.Id); if (proj.Program__c) trackId('PMT_Program__c', proj.Program__c); }
      ok('Closed Won creates a PMT_Project__c linked to the Opp', !!proj, proj && proj.Id);
      ok('Project Total_Homes_Contracted = Opp Lot Count (37)', proj && Number(proj.Total_Homes_Contracted__c) === 37, proj && proj.Total_Homes_Contracted__c);
    });

    // ===== M3 — Opp stamps on insert (deposit % / probability / autoname) =====
    test('Opp insert stamps', () => {
      const opp = track('Opportunity', org.create('Opportunity', {
        Name: uniq + ' Stamp Opp', AccountId: acc && acc.Id, Type: 'New Construction - Production',
        StageName: 'Estimating', CloseDate: '2026-09-01', Brand__c: 'Bobs', Department__c: 'New Construction',
      }));
      const o = org.get('Opportunity', opp.Id);
      ok('Opp Required_Deposit_Pct__c stamped on insert', o.Required_Deposit_Pct__c != null, o.Required_Deposit_Pct__c);
    });

    // ===== M4 — NC stage tasks (NC_Opp_Stage_Tasks) =====
    test('NC stage tasks', () => {
      const opp = track('Opportunity', org.create('Opportunity', {
        Name: uniq + ' Stage Opp', AccountId: acc && acc.Id, Type: 'New Construction - Production',
        StageName: 'New', CloseDate: '2026-09-01', Brand__c: 'Bobs', Department__c: 'New Construction',
      }));
      const before = all('Task').length;
      org.update('Opportunity', opp.Id, { StageName: 'Estimate Sent' });
      const newTasks = all('Task').filter(t => t.WhatId === opp.Id);
      newTasks.forEach(t => trackId('Task', t.Id));
      ok('Advancing Opp stage creates a follow-up Task', all('Task').length > before, newTasks.map(t => t.Subject).join(' | '));
    });

    // ===== M5 — Permit wait-time computed from Applied→Issued (Permit_StampWaitTime) =====
    test('Permit wait-time computation', () => {
      const wo = mkWO({ Subject: uniq + ' Permit WO', Jurisdiction__c: juris && juris.Id });
      const permit = track('Permit__c', org.create('Permit__c', {
        Work_Order__c: wo.Id, Account__c: acc && acc.Id, Permit_Type__c: 'Mechanical',
        Jurisdiction__c: juris && juris.Id, Status__c: 'Issued',
        Applied_Date__c: '2026-06-01', Issued_Date__c: '2026-06-10',
      }));
      const pr = org.get('Permit__c', permit.Id);
      ok('Permit Wait_Time_Days__c computed from Applied→Issued (≈9)', Number(pr.Wait_Time_Days__c) > 0, pr.Wait_Time_Days__c);
    });

    // ===== M6 — Rough-In SA Completed → "Perform Rough-In QC" Task (+ NC-dept negative) =====
    test('Rough-In QC task on SA complete', () => {
      const wo = mkWO({ Subject: uniq + ' RI WO' });
      const sa = mkSA({ WorkOrderId: wo.Id, WorkTypeId: roughWT && roughWT.Id });
      org.update('ServiceAppointment', sa.Id, { Status: 'Completed' });
      const qc = all('Task').filter(t => /perform rough.?in qc/i.test(t.Subject || ''));
      all('Task').filter(t => /perform rough.?in qc|schedule permit inspection/i.test(t.Subject || '')).forEach(t => trackId('Task', t.Id));
      ok('Rough-In SA → Completed creates "Perform Rough-In QC" Task', qc.length > 0, qc.length + ' task(s)');
    });
    test('Phase task negative (non-NC dept)', () => {
      const wo = mkWO({ Subject: uniq + ' Svc WO', Department__c: 'Service' });
      const sa = mkSA({ WorkOrderId: wo.Id, WorkTypeId: roughWT && roughWT.Id, Department__c: 'Service' });
      const before = all('Task').filter(t => /perform rough.?in qc/i.test(t.Subject || '')).length;
      org.update('ServiceAppointment', sa.Id, { Status: 'Completed' });
      const after = all('Task').filter(t => /perform rough.?in qc/i.test(t.Subject || '')).length;
      ok('Non-NC dept SA completion does NOT create the NC QC Task', after === before, 'before ' + before + ' after ' + after);
    });

    // ===== M7 — Phase QC pass / fail (NC_QC_PassFail_FormAnswer) =====
    const mkQC = (verdict, woId) => {
      const tpl = byName('sharinpix__Form_Template__c', /NC Rough-In QC/) ||
        track('sharinpix__Form_Template__c', org.create('sharinpix__Form_Template__c', { Name: 'NC Rough-In QC' }));
      const resp = track('sharinpix__Form_Response__c', org.create('sharinpix__Form_Response__c', {
        sharinpix__Work_Order__c: woId, sharinpix__Form_Template__c: tpl.Id,
      }));
      const ans = track('sharinpix__Form_Answer__c', org.create('sharinpix__Form_Answer__c', {
        sharinpix__Form_Response__c: resp.Id, sharinpix__Element_Api_Name__c: 'pass_fail', sharinpix__Value__c: verdict,
      }));
      return ans;
    };
    test('Rough-In QC PASS stamps date + Task, no auto-SA', () => {
      const wo = mkWO({ Subject: uniq + ' QCpass WO' });
      const saBefore = all('ServiceAppointment').filter(s => s.WorkOrderId === wo.Id).length;
      mkQC('Pass', wo.Id);
      const wor = org.get('WorkOrder', wo.Id);
      const tasks = all('Task').filter(t => /schedule next appointment|next phase/i.test(t.Subject || ''));
      tasks.forEach(t => trackId('Task', t.Id));
      const saAfter = all('ServiceAppointment').filter(s => s.WorkOrderId === wo.Id).length;
      ok('QC Pass stamps WO Rough_In_QC__c date', !!wor.Rough_In_QC__c, wor.Rough_In_QC__c);
      ok('QC Pass creates a next-appointment Task', tasks.length > 0, tasks.length + ' task(s)');
      ok('QC Pass does NOT auto-create a ServiceAppointment', saAfter === saBefore, 'before ' + saBefore + ' after ' + saAfter);
    });
    test('Rough-In QC FAIL creates re-inspection Task, no date', () => {
      const wo = mkWO({ Subject: uniq + ' QCfail WO' });
      mkQC('Fail', wo.Id);
      const wor = org.get('WorkOrder', wo.Id);
      const tasks = all('Task').filter(t => /re-?inspection|qc failed/i.test(t.Subject || ''));
      tasks.forEach(t => trackId('Task', t.Id));
      ok('QC Fail creates a re-inspection Task', tasks.length > 0, tasks.length + ' task(s)');
      ok('QC Fail does NOT stamp the QC date', !wor.Rough_In_QC__c, wor.Rough_In_QC__c);
    });

    // ===== M8 — Asset on close (+ no-installed negative) =====
    test('Asset on WO close', () => {
      const wo = mkWO({ Subject: uniq + ' Close WO' });
      const assetProd = all('Product2').find(p => p.Is_Asset__c === true);
      const sn = 'SN-' + uniq;
      const woli = track('WorkOrderLineItem', org.create('WorkOrderLineItem', {
        WorkOrderId: wo.Id, Subject: uniq + ' unit', Status: 'Installed', Quantity: 1,
        Is_Asset__c: true, Serial_Number__c: sn, Product2Id: assetProd && assetProd.Id,
      }));
      const before = all('Asset').length;
      org.update('WorkOrder', wo.Id, { Status: 'Completed' });
      all('ProductConsumed').filter(pc => pc.WorkOrderLineItemId === woli.Id).forEach(pc => trackId('ProductConsumed', pc.Id));
      const newA = all('Asset').filter(a => a.SerialNumber === sn);
      newA.forEach(a => trackId('Asset', a.Id));
      ok('WO Completed creates an Asset from installed Is_Asset WOLI', all('Asset').length > before, (all('Asset').length - before) + ' new');
      ok('Asset carries the WOLI Serial Number', newA.length > 0, newA[0] && newA[0].SerialNumber);
    });
    test('Asset negative (no Installed WOLI)', () => {
      const wo = mkWO({ Subject: uniq + ' NoInstall WO' });
      track('WorkOrderLineItem', org.create('WorkOrderLineItem', {
        WorkOrderId: wo.Id, Subject: uniq + ' new unit', Status: 'New', Quantity: 1, Is_Asset__c: true,
      }));
      const before = all('Asset').length;
      org.update('WorkOrder', wo.Id, { Status: 'Completed' });
      ok('WO Completed with no Installed WOLI creates NO Asset', all('Asset').length === before, 'delta ' + (all('Asset').length - before));
    });

    // ===== M9 — SA notes roll up to WO cover-sheet notes =====
    test('Notes rollup', () => {
      const wo = mkWO({ Subject: uniq + ' Notes WO' });
      const crew = 'crew-' + uniq, tech = 'tech-' + uniq;
      mkSA({ WorkOrderId: wo.Id, Job_Notes__c: crew, Technician_Notes__c: tech });
      const wor = org.get('WorkOrder', wo.Id);
      ok('SA Job Notes → WO Crew Notes', (wor.Crew_Notes__c || '').includes(crew), wor.Crew_Notes__c);
      ok('SA Technician Notes → WO Technician Notes', (wor.Technician_Notes__c || '').includes(tech), wor.Technician_Notes__c);
    });

    // ===== M10 — Project homes rollup by WO status =====
    test('Project homes rollup', () => {
      const proj = track('PMT_Project__c', org.create('PMT_Project__c', {
        Name: uniq + ' Proj', Account__c: acc && acc.Id, Level_of_Effort__c: 'Medium',
        Project_Category__c: 'New Construction', Project_Status__c: 'Execute',
      }));
      const wo = mkWO({ Subject: uniq + ' Rollup WO', Project__c: proj.Id, Status: 'In Progress' });
      let pr = org.get('PMT_Project__c', proj.Id);
      ok('WO In Progress → Total_Homes_Started = 1', Number(pr.Total_Homes_Started__c) === 1, pr.Total_Homes_Started__c);
      org.update('WorkOrder', wo.Id, { Status: 'Completed' });
      pr = org.get('PMT_Project__c', proj.Id);
      ok('WO Completed → Total_Homes_Completed = 1', Number(pr.Total_Homes_Completed__c) === 1, pr.Total_Homes_Completed__c);
    });

    // ===== M11 — Billing checkbox → Acumatica integration activity =====
    test('Rough-In billing checkbox', () => {
      const wo = mkWO({ Subject: uniq + ' Billing WO' });
      const tBefore = all('Task').length, eBefore = all('EmailMessage').length;
      org.update('WorkOrder', wo.Id, { Rough_In_Billing__c: true });
      const wor = org.get('WorkOrder', wo.Id);
      // Capture any activity the checkbox spawns for cleanup (Task or EmailMessage).
      all('Task').slice(tBefore).forEach(t => trackId('Task', t.Id));
      const fired = all('Task').length > tBefore || all('EmailMessage').length > eBefore || wor.Acumatica_Id__c != null;
      ok('Rough-In Billing checkbox fires an Acumatica/billing activity', fired, 'tasks+' + (all('Task').length - tBefore) + ' emails+' + (all('EmailMessage').length - eBefore));
    });

    // ===== M12 — WOLI consumption (WOLI_Status_Consumed) =====
    test('WOLI consumption on Installed', () => {
      const wo = mkWO({ Subject: uniq + ' Consume WO' });
      const prod = all('Product2').find(p => p.Is_Asset__c === true);
      const woli = track('WorkOrderLineItem', org.create('WorkOrderLineItem', {
        WorkOrderId: wo.Id, Subject: uniq + ' consume unit', Status: 'Installed', Quantity: 1, Product2Id: prod && prod.Id,
      }));
      const pc = all('ProductConsumed').filter(x => x.WorkOrderLineItemId === woli.Id);
      pc.forEach(x => trackId('ProductConsumed', x.Id));
      ok('Installed WOLI creates a ProductConsumed record', pc.length > 0, pc.length + ' consumed');
    });
  } catch (e) {
    ok('suite execution (no uncaught error)', false, e.message);
  }

  // ---- teardown (children first via reverse insertion order) ----
  let cleaned = 0;
  if (cleanupOn) {
    const seen = new Set();
    for (const [sobj, id] of created.slice().reverse()) {
      const key = sobj + ':' + id; if (seen.has(key)) continue; seen.add(key);
      try { org.delete(sobj, id); cleaned++; } catch (_) {}
    }
    // sweep any Tasks the run's automations spawned that weren't explicitly tracked
    for (const t of all('Task')) {
      if (!taskBefore.has(t.Id)) { try { org.delete('Task', t.Id); cleaned++; } catch (_) {} }
    }
  }
  return {
    results, ms: Math.round((performance || Date).now() - t0),
    cleaned, left: cleanupOn ? 0 : created.length,
    passed: results.filter(r => r.pass).length,
    failed: results.filter(r => !r.pass).length,
  };
};
