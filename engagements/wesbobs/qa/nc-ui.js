/* ============================================================
   qa/nc-ui.js — UI-DRIVEN regression for the NC build.

   @poc-only. Companion to nc-regression.js (headless). This suite drives the
   actual rendered UI via the ?qa=1 bridge — navigating, clicking real
   buttons/tabs, setting React-controlled inputs, waiting for re-render — then
   asserts on the DOM AND the resulting records. Slower (real renders) but proves
   the wiring outside the data model. Self-cleans (records + run-opened tabs).

   NC components mostly lack data-testid, so we drive by visible text + DOM shape.

   USAGE (page loaded with ?qa=1):
     await (await fetch('/engagements/wesbobs/qa/nc-ui.js')).text().then(eval);
     await window.__qaNCUI();
   ============================================================ */
window.__qaNCUI = async function (opts) {
  const P = window.__POC__;
  if (!P || !P.org || !P.navigate) return { error: 'QA bridge not ready (need ?qa=1 + window.__POC__.navigate).', results: [] };
  const org = P.org;
  const owner = (P.manifest && P.manifest.defaults && P.manifest.defaults.activeUserId) || '005000000000006';
  const results = [], created = [];
  const t0 = (performance || Date).now();
  const ok = (n, c, d) => results.push({ name: n, pass: !!c, detail: (d == null ? '' : String(d)).slice(0, 160) });
  const track = (s, r) => { if (r && r.Id) created.push([s, r.Id]); return r; };
  const stepDelay = Math.max(0, Number((opts || {}).stepDelay) || 0);
  const cleanup = ((opts || {}).cleanup) !== false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const gap = () => stepDelay ? sleep(stepDelay) : Promise.resolve();
  const waitFor = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { let v; try { v = fn(); } catch (e) {} if (v) return v; await sleep(100); } return null; };
  const $ = s => document.querySelector(s);
  const all = (o) => { try { return org.query(o) || []; } catch (_) { return []; } };
  const visibleByText = (txt, tags) => { for (const t of (tags || ['button', 'a', 'div', 'span', 'li'])) { for (const e of document.querySelectorAll(t)) { if ((e.textContent || '').trim() === txt && e.offsetParent !== null) return e; } } return null; };
  const clickText = async (txt, tags) => { const el = await waitFor(() => visibleByText(txt, tags)); if (el) { el.click(); await gap(); return true; } return false; };
  const setInput = (el, val) => { if (!el) return; const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : (el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const setSelectByText = (el, text) => { if (!el) return; const o = [...el.options].find(o => o.text.trim() === text); if (o) setInput(el, o.value); };
  const nav = async h => { P.navigate(h); await sleep(450); await gap(); };
  const idSet = (o) => new Set(all(o).map(r => r.Id));

  const acc = all('Account').find(a => a.Type === 'Builder') || all('Account')[0];
  const KB_OPP = '006000000000001';     // KB Home — has Floor Plans
  const KB_PROJ = 'a07000000000001';    // KB Home — Enumclaw Estates Lot 14 (Create Work Orders)

  // ===== UI-1: Opportunity Floor Plans tab renders the bid matrix =====
  try {
    await nav('#/o/Opportunity/' + KB_OPP);
    const onTab = await clickText('Floor Plans');
    const rendered = await waitFor(() => /Bid Matrix/i.test(document.body.innerText) && (/1740/.test(document.body.innerText) || /2230/.test(document.body.innerText)));
    ok('UI: Opp "Floor Plans" tab renders the bid matrix (plan rows)', onTab && !!rendered);
  } catch (e) { ok('UI: Floor Plans tab', false, e.message); }

  // ===== UI-2: WO → New Appointment inherits Project + copies Notes→Job Notes (6/29 fix) =====
  try {
    const wo = track('WorkOrder', org.create('WorkOrder', {
      WorkOrderNumber: 'UIWO-' + Date.now(), Subject: 'UI New Appt', Status: 'New',
      Department__c: 'New Construction', AccountId: acc && acc.Id, Brand__c: 'Bobs',
      Project__c: KB_PROJ, OwnerId: owner,
    }));
    await nav('#/o/WorkOrder/' + wo.Id);
    const opened = await clickText('New Appointment');
    const submit = await waitFor(() => visibleByText('Create Appointment', ['button']));
    ok('UI: "New Appointment" opens the Create Appointment modal', opened && !!submit);
    if (submit) {
      const note = 'UI tech note ' + Date.now();
      const ta = await waitFor(() => [...document.querySelectorAll('textarea')].find(t => t.offsetParent !== null));
      setInput(ta, note);
      // PC-6/FIX-6: Earliest Start + Due Date are now required; fill both or the
      // modal blocks creation and the two assertions below fail with no SA.
      const dtl = await waitFor(() => [...document.querySelectorAll('input[type=datetime-local]')].find(e => e.offsetParent !== null));
      setInput(dtl, '2026-08-03T08:00');
      const dt = await waitFor(() => [...document.querySelectorAll('input[type=date]')].find(e => e.offsetParent !== null));
      setInput(dt, '2026-08-10');
      await gap();
      submit.click(); await gap();
      const sa = await waitFor(() => all('ServiceAppointment').find(s => s.WorkOrderId === wo.Id));
      if (sa) track('ServiceAppointment', sa);
      ok('UI: Create Appointment inherits the PMT Project from the WO', !!sa && sa.Project__c === KB_PROJ, sa && ('Project__c=' + sa.Project__c));
      ok('UI: Notes-for-tech copies to SA Job_Notes__c', !!sa && (sa.Job_Notes__c || '').includes(note), sa && sa.Job_Notes__c);
    }
  } catch (e) { ok('UI: New Appointment (Project + Job Notes)', false, e.message); }

  // ===== UI-3: "New Permit" is a visible header action (not buried in the overflow) =====
  try {
    const wo = track('WorkOrder', org.create('WorkOrder', {
      WorkOrderNumber: 'UIWO-P-' + Date.now(), Subject: 'UI Permit', Status: 'New',
      Department__c: 'New Construction', AccountId: acc && acc.Id, Brand__c: 'Bobs', OwnerId: owner,
    }));
    await nav('#/o/WorkOrder/' + wo.Id);
    const permitBtn = await waitFor(() => visibleByText('New Permit', ['button', 'a']));
    ok('UI: "New Permit" is a visible header action (not in the overflow)', !!permitBtn);
    if (permitBtn) {
      permitBtn.click(); await gap();
      const flowOpen = await waitFor(() => /Jurisdiction|Permit Type|Create Permit|New Permit/i.test(document.body.innerText) && !!$('.modal, .slds-modal, [role=dialog]') || [...document.querySelectorAll('select,input')].some(e => /permit/i.test(e.name || '')));
      ok('UI: clicking New Permit opens the permit create flow', !!flowOpen);
      const x = visibleByText('×', ['button', 'span', 'div']); if (x) { x.click(); await gap(); }
    }
  } catch (e) { ok('UI: New Permit placement', false, e.message); }

  // ===== UI-4: Project → Create Work Orders spawns a WO with per-unit asset WOLIs =====
  try {
    const woBefore = idSet('WorkOrder'), woliBefore = idSet('WorkOrderLineItem'),
      accBefore = idSet('Account'), saBefore = idSet('ServiceAppointment'), pcBefore = idSet('ProductConsumed');
    await nav('#/o/PMT_Project__c/' + KB_PROJ);
    const opened = await clickText('Create Work Orders');
    const modalReady = await waitFor(() => [...document.querySelectorAll('select')].length >= 2 && !!visibleByText('Save', ['button']));
    ok('UI: "Create Work Orders" opens the spawn modal (Jurisdiction prefilled)', opened && !!modalReady && /City of Enumclaw/i.test(document.body.innerText));
    if (modalReady) {
      const selects = [...document.querySelectorAll('select')];
      setSelectByText(selects[0], 'East-Woodinville');                 // Territory
      setSelectByText(selects.find(s => [...s.options].some(o => o.text.trim() === '2230')), '2230'); // Floor Plan (2 systems = 8 units)
      const checks = [...document.querySelectorAll('input[type=checkbox]')];
      if (checks[1] && !checks[1].checked) checks[1].click();          // Rough-In
      await gap();
      const dates = [...document.querySelectorAll('input[type=date]')];
      if (dates[0]) setInput(dates[0], '2026-07-06');
      const byPh = ph => [...document.querySelectorAll('input')].find(i => (i.placeholder || '').trim() === ph);
      setInput(byPh('14'), '99'); setInput(byPh('2340 Parkside Dr'), '1 QA St');
      setInput(byPh('Sammamish'), 'Sammamish'); setInput(byPh('King'), 'King');
      setInput(byPh('WA'), 'WA'); setInput(byPh('98075'), '98075');
      await gap();
      const saveBtn = await waitFor(() => { const b = visibleByText('Save', ['button']); return (b && !b.disabled) ? b : null; }, 4000);
      ok('UI: Create Work Orders Save enables once Territory/Plan/address are set', !!saveBtn);
      if (saveBtn) {
        saveBtn.click();
        const newWO = await waitFor(() => all('WorkOrder').find(w => !woBefore.has(w.Id)), 5000);
        const newWOLIs = all('WorkOrderLineItem').filter(w => !woliBefore.has(w.Id));
        ok('UI: Save spawns a Work Order', !!newWO, newWO && newWO.WorkOrderNumber);
        ok('UI: spawned WO gets per-unit asset WOLIs (plan 2230 → multiple qty-1 lines)',
          newWOLIs.length >= 2 && newWOLIs.every(l => Number(l.Quantity) === 1), newWOLIs.length + ' WOLIs');
      }
    }
    // teardown for UI-4: delete everything created since the snapshot (children first)
    all('ProductConsumed').filter(r => !pcBefore.has(r.Id)).forEach(r => created.push(['ProductConsumed', r.Id]));
    all('WorkOrderLineItem').filter(r => !woliBefore.has(r.Id)).forEach(r => created.push(['WorkOrderLineItem', r.Id]));
    all('ServiceAppointment').filter(r => !saBefore.has(r.Id)).forEach(r => created.push(['ServiceAppointment', r.Id]));
    all('WorkOrder').filter(r => !woBefore.has(r.Id)).forEach(r => created.push(['WorkOrder', r.Id]));
    all('Account').filter(r => !accBefore.has(r.Id)).forEach(r => created.push(['Account', r.Id]));
  } catch (e) { ok('UI: Create Work Orders spawn', false, e.message); }

  // ===== teardown =====
  await nav('#/');
  await sleep(250);
  let cleaned = 0;
  if (cleanup) {
    const pri = { Task: 1, ProductConsumed: 1, WorkOrderLineItem: 2, ServiceAppointment: 2, WorkOrder: 3, Opportunity: 4, Account: 5 };
    created.sort((a, b) => (pri[a[0]] || 9) - (pri[b[0]] || 9));
    const seen = new Set();
    for (const [s, id] of created) {
      const k = s + ':' + id; if (seen.has(k)) continue; seen.add(k);
      try { if (org.get(s, id)) { org.delete(s, id); cleaned++; } } catch (_) {}
    }
  }
  return {
    results, ms: Math.round((performance || Date).now() - t0),
    cleaned, left: cleanup ? 0 : created.length,
    passed: results.filter(r => r.pass).length, failed: results.filter(r => !r.pass).length,
  };
};
