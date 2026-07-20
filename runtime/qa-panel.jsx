/* ============================================================
   qa-panel.jsx — RUNTIME-LEVEL QA test runner (promoted from the engagement).

   @poc-only. Part of the engagement-AGNOSTIC engine: this generic runner lives
   in runtime/ so every engagement inherits it for free. Only the suites it runs
   are engagement-specific (engagements/<slug>/qa/suites.json + suite files).

   Launched from Demo Controls → "Run QA Tests". Reads the active engagement's
   qa/suites.json registry, runs one suite or all, shows a pass/fail summary.

   KEY BEHAVIOR: while a suite runs, the modal HIDES itself — it renders only a
   small, non-interactive corner badge — so UI-driven tests can click through the
   real page unobstructed. When the run finishes it re-opens with the results.

   Requires the QA bridge (load the app with ?qa=1) for navigate + instant flow
   loaders; suites drive window.__POC__.org either way. salesforceEquivalent: none.

   Loaded by runtime/index.html as a runtime script (renderers → mobile-shell →
   qa-panel → components → automations → app), so registerComponent (defined in
   renderers) is available and 'QATestPanel' is registered before the app renders.
   ============================================================ */

function QATestPanel({ onClose }) {
  const slug = (MANIFEST() || {}).slug || new URLSearchParams(location.search).get('engagement') || '';
  // Engagement base path — prefer the boot-computed relative base (works under any
  // serving root, e.g. /WB_POC - NC/runtime/); fall back to the absolute path.
  const engBase = (window.__POC__ && window.__POC__.engBase) || ('/engagements/' + slug);
  const qaOn = !!(window.__POC__ && window.__POC__.qa);
  const [suites, setSuites] = React.useState(null);   // null=loading, []=none
  const [view, setView] = React.useState('menu');     // 'menu' | 'running' | 'results'
  const [runningLabel, setRunningLabel] = React.useState('');
  const [report, setReport] = React.useState(null);   // [{label, res}]
  const [stepDelay, setStepDelay] = React.useState(() => { try { return Number(localStorage.getItem('poc:qa:stepDelay')) || 0; } catch (e) { return 0; } });
  const [cleanup, setCleanup] = React.useState(() => { try { return localStorage.getItem('poc:qa:cleanup') !== 'false'; } catch (e) { return true; } });
  const enableTestingMode = () => { try { const u = new URL(location.href); u.searchParams.set('qa', '1'); u.searchParams.set('r', String(Date.now())); location.href = u.toString(); } catch (e) {} };

  React.useEffect(() => {
    fetch(`${engBase}/qa/suites.json?t=${Date.now()}`)
      .then(r => r.ok ? r.json() : [])
      .then(setSuites)
      .catch(() => setSuites([]));
  }, []);

  const runOne = async (suite) => {
    setRunningLabel(suite.label);
    let res;
    try {
      const src = await fetch(`${engBase}/${suite.file}?t=${Date.now()}`).then(r => r.text());
      (0, eval)(src);                       // indirect eval -> defines window[suite.fn] globally
      const fn = window[suite.fn];
      res = (typeof fn === 'function') ? await fn({ stepDelay, cleanup }) : { error: `Suite fn ${suite.fn} not found`, results: [] };
    } catch (e) { res = { error: e.message, results: [] }; }
    return { label: suite.label, res };
  };

  const run = async (list) => {
    setView('running');
    const out = [];
    for (const s of list) { out.push(await runOne(s)); }
    setRunningLabel('');
    setReport(out);
    setView('results');
  };

  // ---- while running: non-blocking corner badge, NO modal overlay ----
  if (view === 'running') {
    return (
      <div style={{ position: 'fixed', bottom: 18, right: 18, zIndex: 99999, pointerEvents: 'none',
        background: '#032d60', color: '#fff', padding: '12px 16px', borderRadius: 8, fontSize: 13,
        boxShadow: '0 4px 14px rgba(0,0,0,.35)', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ width: 12, height: 12, border: '2px solid #fff', borderTopColor: 'transparent', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.7s linear infinite' }} />
        <span>Running QA — {runningLabel}…</span>
        <style>{'@keyframes spin{to{transform:rotate(360deg)}}'}</style>
      </div>
    );
  }

  const back = (body) => (
    <div className="modal-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose && onClose(); }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 640, maxHeight: '82vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-head"><span className="title">QA Test Runner</span>
          <button className="modal-close" onClick={onClose}>×</button></div>
        {body}
      </div>
    </div>
  );

  // ---- results summary ----
  if (view === 'results' && report) {
    const totals = report.reduce((a, r) => {
      const rs = (r.res && r.res.results) || [];
      a.pass += rs.filter(x => x.pass).length; a.total += rs.length;
      a.ms += (r.res && r.res.ms) || 0; a.cleaned += (r.res && r.res.cleaned) || 0; a.left += (r.res && r.res.left) || 0;
      if (r.res && r.res.error) a.errors.push(r.label + ': ' + r.res.error);
      return a;
    }, { pass: 0, total: 0, ms: 0, cleaned: 0, left: 0, errors: [] });
    const allPass = totals.errors.length === 0 && totals.pass === totals.total && totals.total > 0;
    return back(
      <div className="modal-body" style={{ padding: 16, overflowY: 'auto' }}>
        <div style={{ padding: '10px 14px', borderRadius: 6, marginBottom: 12, fontWeight: 700,
          background: allPass ? '#eafaef' : '#fdecea', color: allPass ? '#2e844a' : '#c23934' }}>
          {allPass ? '✅' : '❌'} {totals.pass}/{totals.total} assertions passed
          <span style={{ fontWeight: 400, marginLeft: 8, color: '#54698d' }}>· {totals.ms}ms · {totals.left > 0 ? totals.left + ' records + tabs LEFT for inspection' : totals.cleaned + ' records cleaned up'}</span>
        </div>
        {totals.errors.map((e, i) => <div key={i} style={{ color: '#c23934', fontSize: 12, marginBottom: 6 }}>⚠ {e}</div>)}
        {report.map((r, i) => (
          <div key={i} style={{ marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{r.label}</div>
            {((r.res && r.res.results) || []).map((x, j) => (
              <div key={j} style={{ fontSize: 12, padding: '3px 0', display: 'flex', gap: 8 }}>
                <span>{x.pass ? '✅' : '❌'}</span>
                <span style={{ flex: 1, color: x.pass ? '#3e3e3c' : '#c23934' }}>{x.name}{x.detail ? ` — ${x.detail}` : ''}</span>
              </div>
            ))}
          </div>
        ))}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 8, borderTop: '1px solid #e5e5e5' }}>
          <button className="btn" onClick={() => setView('menu')}>Back</button>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    );
  }

  // ---- menu ----
  return back(
    <div className="modal-body" style={{ padding: 16, overflowY: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 12, flexWrap: 'wrap' }}>
        {qaOn
          ? <span style={{ background: '#eafaef', color: '#2e844a', border: '1px solid #b7e3c4', borderRadius: 12, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>● Testing Mode: ON</span>
          : <button onClick={enableTestingMode} title="Reloads the page with ?qa=1 for the full QA bridge (instant flows + navigation)"
              style={{ background: '#0176d3', color: '#fff', border: 'none', borderRadius: 4, padding: '6px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Enable Testing Mode (reloads)</button>}
        <label style={{ fontSize: 12, color: '#54698d', display: 'flex', alignItems: 'center', gap: 6 }} title="Pause between UI actions so a human can watch the walkthrough. 0 = full speed. Applies to UI suites only.">
          UI step delay
          <input type="number" min="0" step="100" value={stepDelay}
            onChange={e => { const v = Math.max(0, Number(e.target.value) || 0); setStepDelay(v); try { localStorage.setItem('poc:qa:stepDelay', String(v)); } catch (_) {} }}
            style={{ width: 80, padding: '4px 6px', border: '1px solid #c9c7c5', borderRadius: 4 }} /> ms
        </label>
        <label style={{ fontSize: 12, color: '#54698d', display: 'flex', alignItems: 'center', gap: 6 }} title="On (default): delete the records and close the tabs each run creates. Off: leave them in place so you can inspect what was created (a manual double-check against regressions).">
          <input type="checkbox" checked={cleanup} onChange={e => { setCleanup(e.target.checked); try { localStorage.setItem('poc:qa:cleanup', String(e.target.checked)); } catch (_) {} }} /> Clean up after run
        </label>
      </div>
      {suites === null && <div style={{ color: '#706e6b' }}>Loading suites…</div>}
      {suites && suites.length === 0 && <div style={{ color: '#706e6b' }}>No QA suites registered for this engagement (expected <code>engagements/{slug}/qa/suites.json</code>).</div>}
      {suites && suites.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: '#54698d', marginBottom: 10 }}>Each suite sets up its own data, asserts, and cleans up after itself. The panel hides while a suite runs so UI tests can drive the page.</div>
          {suites.map(s => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid #f0f0f0' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{s.label}</div>
                {s.description && <div style={{ fontSize: 11, color: '#706e6b' }}>{s.description}</div>}
              </div>
              <span style={{ fontSize: 11, color: '#706e6b' }}>{s.tier === 2 ? 'UI' : 'data'}</span>
              <button className="btn btn-primary" style={{ background: '#0176d3', color: '#fff', border: 'none', borderRadius: 4, padding: '6px 14px', cursor: 'pointer' }} onClick={() => run([s])}>Run</button>
            </div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 12 }}>
            <button className="btn" onClick={() => run(suites)} style={{ background: '#032d60', color: '#fff', border: 'none', borderRadius: 4, padding: '8px 16px', fontWeight: 700, cursor: 'pointer' }}>Run All</button>
          </div>
        </>
      )}
    </div>
  );
}

registerComponent('QATestPanel', QATestPanel);
