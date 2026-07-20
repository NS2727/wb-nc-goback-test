/* ============================================================
   AccountHierarchy — full-width Account hierarchy view, opened
   from the Account "View Hierarchy" header action via the route
   #/c/AccountHierarchy?accountId=<id> (opens in its own
   workspace tab, like a custom console page).

   Mirrors the Salesforce "View Account Hierarchy" screen: the tree
   renders from the topmost ancestor downward. When opened from a
   given account, only that account's ANCESTOR CHAIN is expanded —
   so the path from the root down to the selected record is visible,
   while the selected ("current") account itself and its siblings
   stay collapsed. Each row with children is expand/collapsible via
   the chevron.

   Salesforce equivalent: the standard Account Hierarchy page.
   ============================================================ */

function AccountHierarchy({ params }) {
  useOrg();
  const currentId = params && params.accountId;
  const all = ORG().query('Account', {});
  const byId = {};
  all.forEach(a => { byId[a.Id] = a; });

  // Parent -> children map (only edges where the parent actually exists).
  const childrenOf = {};
  all.forEach(a => {
    if (a.ParentId && byId[a.ParentId]) {
      (childrenOf[a.ParentId] = childrenOf[a.ParentId] || []).push(a);
    }
  });

  const current = currentId ? byId[currentId] : null;

  // Ancestor chain: current -> parent -> ... -> root.
  const chain = [];
  {
    const seen = new Set();
    let n = current;
    while (n && !seen.has(n.Id)) { chain.push(n.Id); seen.add(n.Id); n = n.ParentId ? byId[n.ParentId] : null; }
  }
  const rootId = chain.length ? chain[chain.length - 1] : currentId;

  // Strict ancestors (everything ABOVE current) start expanded; the current
  // account stays collapsed so its children aren't auto-revealed.
  const [expanded, setExpanded] = React.useState(() => new Set(chain.slice(1)));

  // Re-center if this singleton tab is re-opened from a different account.
  const lastIdRef = React.useRef(currentId);
  React.useEffect(() => {
    if (lastIdRef.current !== currentId) {
      lastIdRef.current = currentId;
      setExpanded(new Set(chain.slice(1)));
    }
  }, [currentId]);

  const toggle = (id) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  if (!current) {
    return (
      <div style={{ padding: 16 }}>
        <div style={{ fontSize: 20, fontWeight: 700, color: '#080707', marginBottom: 12 }}>Account Hierarchy</div>
        <div className="rl-empty">No account specified, or the account was not found.</div>
      </div>
    );
  }

  // Flatten the visible (expanded) tree into ordered rows.
  const rows = [];
  const walk = (id, depth) => {
    const a = byId[id];
    if (!a) return;
    const kids = (childrenOf[id] || []).slice()
      .sort((x, y) => String(x.Name || '').localeCompare(String(y.Name || '')));
    rows.push({ a, depth, hasKids: kids.length > 0, isExpanded: expanded.has(id) });
    if (kids.length && expanded.has(id)) kids.forEach(k => walk(k.Id, depth + 1));
  };
  walk(rootId, 0);

  return (
    <div style={{ padding: '12px 16px' }}>
      <div style={{ fontSize: 12, color: '#706e6b', marginBottom: 2 }}>
        <a className="link" onClick={() => navigate('#/o/Account/' + current.Id)}>Account</a>
        {' › '}{current.Name}
      </div>
      <div style={{ fontSize: 20, fontWeight: 700, color: '#080707', marginBottom: 12 }}>Account Hierarchy</div>
      <table className="ahier-table">
        <thead>
          <tr>
            <th>Account Name</th>
            <th>Billing State/Province</th>
            <th>Phone</th>
            <th>Type</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ a, depth, hasKids, isExpanded }) => (
            <tr key={a.Id}>
              <td>
                <span style={{ display: 'inline-flex', alignItems: 'center', paddingLeft: (depth * 22) + 'px' }}>
                  {hasKids
                    ? <button onClick={() => toggle(a.Id)} title={isExpanded ? 'Collapse' : 'Expand'}
                        style={{ border: 'none', background: 'none', cursor: 'pointer', width: 18, padding: 0, color: '#706e6b', fontSize: 11 }}>
                        {isExpanded ? '▾' : '▸'}
                      </button>
                    : <span style={{ display: 'inline-block', width: 18 }} />}
                  <a className="link" onClick={() => navigate('#/o/Account/' + a.Id)}>{a.Name}</a>
                  {a.Type &&
                    <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 600, color: '#5c5c5a', background: '#f3f2f2', border: '1px solid #e0dedd', borderRadius: 10, padding: '1px 8px', whiteSpace: 'nowrap' }}>{a.Type}</span>}
                  {a.Id === current.Id &&
                    <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 600, color: '#0176d3', background: '#eef4ff', border: '1px solid #d8e6fe', borderRadius: 10, padding: '1px 8px' }}>current</span>}
                </span>
              </td>
              <td>{a.BillingState || a.ShippingState || ''}</td>
              <td>{a.Phone || ''}</td>
              <td>{a.Type || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

registerComponent('AccountHierarchy', AccountHierarchy);
