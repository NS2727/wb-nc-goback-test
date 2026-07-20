/* ============================================================
   FallbackHomePage — Default home page for any persona not
   explicitly mapped in manifest.homePages. Functionally a copy
   of the original SalesHomePage that lived in app.jsx, with
   identical KPI tiles and tables.

   Routed to from manifest.homePages._default and from the
   Field Tech profile.

   Salesforce equivalent: a Lightning App Builder Home Page
   assigned as the org default.
   ============================================================ */

function FallbackHomePage(){
  useOrg();
  const opps = ORG().query('Opportunity', {}).sort((a,b)=> (b.CloseDate||'').localeCompare(a.CloseDate||''));
  const openOpps = opps.filter(o => !['Closed Won','Closed Lost'].includes(o.StageName));
  const sumAmt = openOpps.reduce((s,o)=> s+(Number(o.Amount)||0), 0);
  const quotes = ORG().query('Quote', {}).slice(-6);
  const accs = ORG().query('Account', {where: r => r.Type === 'Builder'});
  return (
    <div style={{padding:16}}>
      <div style={{display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:12, marginBottom:12}}>
        <div className="tile" style={{padding:'14px 16px'}}>
          <div style={{fontSize:11, color:'#706e6b', fontWeight:600}}>OPEN PIPELINE</div>
          <div style={{fontSize:22, fontWeight:700, color:'#032d60'}}>{USD(sumAmt)}</div>
          <div style={{fontSize:11, color:'#706e6b', marginTop:4}}>{openOpps.length} opportunit{openOpps.length===1?'y':'ies'}</div>
        </div>
        <div className="tile" style={{padding:'14px 16px'}}>
          <div style={{fontSize:11, color:'#706e6b', fontWeight:600}}>BUILDER ACCOUNTS</div>
          <div style={{fontSize:22, fontWeight:700, color:'#032d60'}}>{accs.length}</div>
          <div style={{fontSize:11, color:'#706e6b', marginTop:4}}>Production builders</div>
        </div>
        <div className="tile" style={{padding:'14px 16px'}}>
          <div style={{fontSize:11, color:'#706e6b', fontWeight:600}}>ACTIVE QUOTES</div>
          <div style={{fontSize:22, fontWeight:700, color:'#032d60'}}>{quotes.filter(q=>q.Status!=='Superseded').length}</div>
          <div style={{fontSize:11, color:'#706e6b', marginTop:4}}>{quotes.length} total</div>
        </div>
        <div className="tile" style={{padding:'14px 16px'}}>
          <div style={{fontSize:11, color:'#706e6b', fontWeight:600}}>WESBOBS POC</div>
          <div style={{fontSize:14, fontWeight:700, color:'#032d60', marginTop:4}}>{MANIFEST().displayName || MANIFEST().slug}</div>
          <div style={{fontSize:11, color:'#706e6b', marginTop:4}}>Phase 1 · metadata-driven</div>
        </div>
      </div>
      <div className="tile">
        <div className="tile-header"><Icon sobj="Opportunity" size={20}/><span className="title">Pipeline — open opportunities</span><span className="count">({openOpps.length})</span></div>
        <div className="tile-body flush">
          <table className="rl-table">
            <thead><tr><th>Opportunity</th><th>Builder</th><th>Stage</th><th>Type</th><th style={{textAlign:'right'}}>Amount</th><th>Close</th></tr></thead>
            <tbody>
              {openOpps.map(o => {
                const acc = o.AccountId ? ORG().get('Account', o.AccountId) : null;
                return (
                  <tr key={o.Id}>
                    <td><a className="link" onClick={()=>navigate('#/o/Opportunity/'+o.Id)}>{o.Name}</a></td>
                    <td>{acc ? <a className="link" onClick={()=>navigate('#/o/Account/'+acc.Id)}>{acc.Name}</a> : '—'}</td>
                    <td>{renderPicklistValue(SCHEMA().Opportunity.fields.StageName, o.StageName)}</td>
                    <td>{o.Type}</td>
                    <td style={{textAlign:'right'}}>{USD(o.Amount)}</td>
                    <td>{fmtDate(o.CloseDate)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="tile">
        <div className="tile-header"><Icon sobj="Account" size={20}/><span className="title">Builder Accounts</span><span className="count">({accs.length})</span></div>
        <div className="tile-body flush">
          <table className="rl-table">
            <thead><tr><th>Account</th><th>Industry</th><th>Phone</th><th>Service Zone</th></tr></thead>
            <tbody>
              {accs.map(a => (
                <tr key={a.Id}>
                  <td><a className="link" onClick={()=>navigate('#/o/Account/'+a.Id)}>{a.Name}</a></td>
                  <td>{a.Industry}</td>
                  <td>{a.Phone}</td>
                  <td>{a.Service_Zone__c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

registerComponent('FallbackHomePage', FallbackHomePage);
