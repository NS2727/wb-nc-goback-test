/* ============================================================
   CSRHomePage — Home page for Customer Service Reps, Standard
   Users, and System Administrators.

   Layout matches a Service Console "End-to-end Sales, Service &
   Install" home: greeting banner, four KPI tiles (Open Cases,
   Pipeline, Today's Appointments, Active Work Orders), a "Cases
   needing attention" table, and an "Open Opportunities" table.
   The right rail (Activities/Feed/Schedule) is rendered by
   ActivitiesPanel in app.jsx as standard chrome — this component
   only owns the 2/3 main-content column.

   Salesforce equivalent: a Lightning App Builder Home Page with
   custom LWCs in each region.
   ============================================================ */

function CSRHomePage(){
  useOrg();
  const m = MANIFEST() || {};
  const me = ORG().get('User', m.defaults?.activeUserId) || {};
  const today = new Date();
  const todayKey = today.toISOString().slice(0,10);

  // --- KPI: Open Cases ---
  const allCases = ORG().query('Case', {}) || [];
  const openCases = allCases.filter(c => c.Status !== 'Closed');
  // Cases needing attention: High/Critical priority OR Escalated, not closed
  const attentionCases = openCases
    .filter(c => c.Priority === 'High' || c.Priority === 'Critical' || c.Status === 'Escalated')
    .sort((a,b) => {
      const order = {'Critical':0,'High':1,'Medium':2,'Low':3};
      const pa = order[a.Priority] ?? 9;
      const pb = order[b.Priority] ?? 9;
      if(pa !== pb) return pa - pb;
      return (b.LastModifiedDate||'').localeCompare(a.LastModifiedDate||'');
    });

  // --- KPI: Pipeline ($) ---
  const allOpps = ORG().query('Opportunity', {}) || [];
  const openOpps = allOpps.filter(o => !['Closed Won','Closed Lost'].includes(o.StageName));
  const pipelineSum = openOpps.reduce((s,o) => s + (Number(o.Amount)||0), 0);

  // --- KPI: Today's Appointments ---
  const allAppts = ORG().query('ServiceAppointment', {}) || [];
  const todaysAppts = allAppts.filter(sa => (sa.SchedStartTime||sa.EarliestStartTime||'').slice(0,10) === todayKey);

  // --- KPI: Active Work Orders ---
  const allWOs = ORG().query('WorkOrder', {}) || [];
  const activeWOs = allWOs.filter(w => !['Closed','Canceled','Completed','Cannot Complete'].includes(w.Status));

  return (
    <div style={{padding:16}}>
      {/* Greeting banner */}
      <div className="tile" style={{padding:'14px 18px', marginBottom:12, display:'flex', alignItems:'center', gap:14}}>
        <div className="oi oi-User" style={{width:42, height:42, fontSize:16, background:'#5867e8', borderRadius:6}}>
          {(me.FirstName||'').slice(0,1).toUpperCase() || 'U'}
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:11, color:'#706e6b', fontWeight:600, textTransform:'uppercase', letterSpacing:'.3px'}}>Service Console</div>
          <div style={{fontSize:22, fontWeight:700, color:'#16325c'}}>Good {greeting()}, {me.FirstName || 'there'}</div>
          <div style={{fontSize:12, color:'#706e6b', marginTop:2}}>{fmtFullDate(today)} · Service Console — End-to-end Sales, Service &amp; Install</div>
        </div>
        <button className="btn-primary" style={{padding:'8px 14px', fontWeight:600}}
                onClick={()=>{
                  if (window.__POC__ && window.__POC__.openCustomerIntake) {
                    window.__POC__.openCustomerIntake();
                  } else {
                    pushToast({msg:'Customer Intake not available on this surface', kind:'info'});
                  }
                }}>
          + Customer Intake
        </button>
      </div>

      {/* KPI tiles */}
      <div style={{display:'grid', gridTemplateColumns:'repeat(4, 1fr)', gap:12, marginBottom:12}}>
        <KpiTile sobj="Case" label="Open Cases" value={openCases.length}
                 sub={`across HVAC / Plumbing / Electrical`}
                 onClick={()=>navigate('#/l/Case/open_cases')}/>
        <KpiTile sobj="Opportunity" label="Pipeline (Open)" value={USD(pipelineSum)}
                 sub={`${openOpps.length} opportunit${openOpps.length===1?'y':'ies'}`}
                 onClick={()=>navigate('#/l/Opportunity/recent')}/>
        <KpiTile sobj="ServiceAppointment" label="Today's Appointments" value={todaysAppts.length}
                 sub={'scheduled jobs'}
                 onClick={()=>navigate('#/l/ServiceAppointment/recent')}/>
        <KpiTile sobj="WorkOrder" label="Active Work Orders" value={activeWOs.length}
                 sub={'in dispatch + field'}
                 onClick={()=>navigate('#/l/WorkOrder/recent')}/>
      </div>

      {/* Cases needing attention */}
      <div className="tile">
        <div className="tile-header">
          <Icon sobj="Case" size={20}/>
          <span className="title">Cases needing attention</span>
          <span className="count">({attentionCases.length})</span>
          <a className="link" style={{marginLeft:'auto', fontSize:12}}
             onClick={()=>navigate('#/l/Case/escalated')}>View All</a>
        </div>
        <div className="tile-body flush">
          {attentionCases.length === 0 ? (
            <div className="rl-empty">No high-priority or escalated cases — nice.</div>
          ) : (
            <table className="rl-table">
              <thead><tr>
                <th>Case #</th><th>Subject</th><th>Priority</th><th>Status</th><th>Account</th>
              </tr></thead>
              <tbody>
                {attentionCases.slice(0,5).map(c => {
                  const acc = c.AccountId ? ORG().get('Account', c.AccountId) : null;
                  return (
                    <tr key={c.Id}>
                      <td><a className="link" onClick={()=>navigate('#/o/Case/'+c.Id)}>{c.Name}</a></td>
                      <td>{c.Subject}</td>
                      <td><PriorityChip value={c.Priority}/></td>
                      <td><StatusChip value={c.Status}/></td>
                      <td>{acc ? <a className="link" onClick={()=>navigate('#/o/Account/'+acc.Id)}>{acc.Name}</a> : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Open Opportunities */}
      <div className="tile">
        <div className="tile-header">
          <Icon sobj="Opportunity" size={20}/>
          <span className="title">Open Opportunities</span>
          <span className="count">({openOpps.length})</span>
          <a className="link" style={{marginLeft:'auto', fontSize:12}}
             onClick={()=>navigate('#/l/Opportunity/recent')}>View All</a>
        </div>
        <div className="tile-body flush">
          {openOpps.length === 0 ? (
            <div className="rl-empty">No open opportunities.</div>
          ) : (
            <table className="rl-table">
              <thead><tr>
                <th>Name</th><th>Account</th><th>Stage</th><th style={{textAlign:'right'}}>Amount</th><th>Close</th>
              </tr></thead>
              <tbody>
                {openOpps.slice(0,6).map(o => {
                  const acc = o.AccountId ? ORG().get('Account', o.AccountId) : null;
                  return (
                    <tr key={o.Id}>
                      <td><a className="link" onClick={()=>navigate('#/o/Opportunity/'+o.Id)}>{o.Name}</a></td>
                      <td>{acc ? <a className="link" onClick={()=>navigate('#/o/Account/'+acc.Id)}>{acc.Name}</a> : '—'}</td>
                      <td>{renderPicklistValue(SCHEMA().Opportunity.fields.StageName, o.StageName)}</td>
                      <td style={{textAlign:'right'}}>{USD(o.Amount)}</td>
                      <td>{fmtDate(o.CloseDate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}


/* helpers used by the home page only --- */

function KpiTile({sobj, label, value, sub, onClick}){
  return (
    <div className="tile" style={{padding:'14px 16px', cursor:'pointer'}} onClick={onClick}>
      <div style={{display:'flex', alignItems:'center', gap:10}}>
        <Icon sobj={sobj} size={28}/>
        <div style={{flex:1}}>
          <div style={{fontSize:11, color:'#706e6b', fontWeight:600, textTransform:'uppercase', letterSpacing:'.3px'}}>{label}</div>
          <div style={{fontSize:22, fontWeight:700, color:'#032d60', lineHeight:1.1}}>{value}</div>
          {sub && <div style={{fontSize:11, color:'#706e6b', marginTop:2}}>{sub}</div>}
        </div>
      </div>
    </div>
  );
}

function PriorityChip({value}){
  const colors = {
    'Critical': {bg:'#fde7e9', fg:'#c23934', dot:'#c23934'},
    'High':     {bg:'#fef3e6', fg:'#a35e00', dot:'#fe9339'},
    'Medium':   {bg:'#eef4ff', fg:'#16325c', dot:'#5867e8'},
    'Low':      {bg:'#eef9ec', fg:'#04844b', dot:'#04844b'},
  };
  const c = colors[value] || colors.Medium;
  return (
    <span style={{display:'inline-flex', alignItems:'center', gap:6, fontSize:12,
                  background:c.bg, color:c.fg, padding:'2px 10px', borderRadius:12, fontWeight:500}}>
      <span style={{width:6, height:6, borderRadius:'50%', background:c.dot}}/>
      {value || 'Medium'}
    </span>
  );
}

function StatusChip({value}){
  const styles = {
    'New':              {bg:'#f3f3f3', fg:'#16325c'},
    'Working':          {bg:'#eef4ff', fg:'#16325c'},
    'Escalated':        {bg:'#fde7e9', fg:'#c23934'},
    'Pending Customer': {bg:'#fef3e6', fg:'#a35e00'},
    'Closed':           {bg:'#eef9ec', fg:'#04844b'},
  };
  const s = styles[value] || styles.New;
  return (
    <span style={{fontSize:12, background:s.bg, color:s.fg, padding:'2px 10px',
                  borderRadius:6, fontWeight:600}}>
      {value || 'New'}
    </span>
  );
}

function greeting(){
  const h = new Date().getHours();
  if(h < 12) return 'morning';
  if(h < 18) return 'afternoon';
  return 'evening';
}

function fmtFullDate(d){
  return d.toLocaleDateString('en-US', {weekday:'long', year:'numeric', month:'long', day:'numeric'});
}


registerComponent('CSRHomePage', CSRHomePage);
