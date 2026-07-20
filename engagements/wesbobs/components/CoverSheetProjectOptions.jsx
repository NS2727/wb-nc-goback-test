/* ============================================================
   @deprecated (Jun-15) — SUPERSEDED. Not referenced by the live
   layouts/WorkOrder.json Cover Sheet tab (only lingers in the
   layouts_diff snapshot). The Cover Sheet is now the field-section
   "Cover Sheet" TAB on the Work Order layout; project-option / equipment
   detail will surface via a read-only Floor Plan LWC for technicians
   (per Bobby, Final Review) rather than this block. Retained, not wired.
   Do NOT add to a live layout; remove on next cleanup.

   CoverSheetProjectOptions — Cover Sheet tab block (WorkOrder).

   C9 / QB-11. Resolves the formerly-flagged "unsourced cover-sheet
   values" (damper qty, boots upper-and-down, jumper ducts, venting,
   etc.). Per Bobby's answer, those values are NOT a separate field
   set — they come from the Project-Level Options on the Work Order's
   linked Opportunity Floor Plan (Opp_FP_Project_Option__c, the same
   six option groups authored in the Floor Plan Bid LWC).

   This block reads the WO's linked OFP and renders its project
   options read-only, grouped by Option_Group__c, so the cover sheet
   shows the real values instead of placeholders. Full editable detail
   continues to live on the Opportunity Floor Plan record (linked).

   NC-only: gates on the WorkOrder RecordType (NC_Production /
   NC_Custom), mirroring the layout section it replaces. Renders
   nothing on non-NC work orders.

   Slot: layouts/WorkOrder.json → Cover Sheet tab, component block.
   ============================================================ */

function CoverSheetProjectOptions({ record }) {
  useOrg();
  const wo = record;
  if (!wo || !wo.Id) return null;

  // NC-only gate — match the cover-sheet sections that hide on
  // Service / Retail / Commercial / Solar work orders.
  const rtApi = typeof sectionRtApiName === 'function'
    ? sectionRtApiName('WorkOrder', wo)
    : null;
  if (rtApi && rtApi !== 'NC_Production' && rtApi !== 'NC_Custom') return null;

  const fmtUSD = (n) =>
    (typeof USD === 'function')
      ? USD(n)
      : '$' + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });

  const ofpId = wo.Opportunity_Floor_Plan__c;
  const ofp = ofpId ? org.get('Opportunity_Floor_Plan__c', ofpId) : null;

  const goToOfp = () => {
    if (ofpId && typeof navigate === 'function') navigate('#/o/Opportunity_Floor_Plan__c/' + ofpId);
  };

  // Group order + friendly labels mirror the Floor Plan Bid catalog
  // (bid-pricing.jsx exposes these on window). Fall back gracefully.
  const groupOrder = (typeof window !== 'undefined' && Array.isArray(window.BID_OPTION_GROUPS))
    ? window.BID_OPTION_GROUPS
    : ['Gas Piping', 'Bath Fan Upgrades', 'Permits, Insurance & Service', 'Fans', 'ERV & Miscellaneous Venting', 'Tankless & HWT', 'Bundled Add-Ons'];
  const groupLabel = (g) =>
    (typeof window !== 'undefined' && window.BID_GROUP_LABEL && window.BID_GROUP_LABEL[g]) || g;

  const options = ofpId
    ? org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofpId)
        .filter(p => (Number(p.Qty__c) || 0) > 0)
    : [];

  // Order options by the catalog group order; unknown groups sort last.
  const grouped = [];
  const seen = new Set();
  [...groupOrder, ...options.map(o => o.Option_Group__c)].forEach(g => {
    if (g == null || seen.has(g)) return;
    seen.add(g);
    const rows = options
      .filter(o => o.Option_Group__c === g)
      .sort((a, b) => String(a.Item__c || a.Name || '').localeCompare(String(b.Item__c || b.Name || '')));
    if (rows.length) grouped.push([g, rows]);
  });

  const planNotes = (ofp && (ofp.Copy_Notes__c || '').trim()) || '';
  const optionsTotal = options.reduce((s, o) => s + (Number(o.Line_Total__c) || (Number(o.Qty__c) || 0) * (Number(o.Unit_Price__c) || 0)), 0);

  const labelCss = { fontSize: 11, fontWeight: 700, color: '#3e3e3c', letterSpacing: '.3px', textTransform: 'uppercase' };
  const cellCss = { padding: '6px 10px', fontSize: 13, color: '#080707', borderBottom: '1px solid #f3f2f2' };
  const numCss = { ...cellCss, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

  return (
    <div className="tile">
      <div className="tile-header">
        <span className="title">Project Options</span>
        <span className="count">{options.length} line{options.length === 1 ? '' : 's'}</span>
        {ofpId && (
          <a className="link" onClick={goToOfp}
             style={{ marginLeft: 'auto', fontSize: 12, color: '#0176d3', cursor: 'pointer' }}>
            View full detail on {ofp ? (ofp.Plan_Number__c || ofp.Name) : 'Floor Plan'} ↗
          </a>
        )}
      </div>

      <div style={{ padding: '6px 14px 14px' }}>
        <div style={{ fontSize: 11, color: '#706e6b', fontStyle: 'italic', margin: '6px 0 12px' }}>
          Sourced from the linked Opportunity Floor Plan&rsquo;s Project-Level Options (dampers, boots, jumper ducts, venting, gas piping, etc.).
        </div>

        {!ofpId ? (
          <div style={{ fontSize: 13, color: '#706e6b', padding: '8px 0' }}>
            No Opportunity Floor Plan is linked to this Work Order, so there are no project options to show.
          </div>
        ) : grouped.length === 0 ? (
          <div style={{ fontSize: 13, color: '#706e6b', padding: '8px 0' }}>
            No project-level options were selected on {ofp ? (ofp.Plan_Number__c || ofp.Name) : 'the linked floor plan'}.
          </div>
        ) : (
          <>
            {grouped.map(([group, rows]) => (
              <div key={group} style={{ marginBottom: 16 }}>
                <div style={{ ...labelCss, marginBottom: 4 }}>{groupLabel(group)}</div>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      <th style={{ ...labelCss, textAlign: 'left', padding: '4px 10px', fontSize: 10, color: '#706e6b' }}>Item</th>
                      <th style={{ ...labelCss, textAlign: 'right', padding: '4px 10px', fontSize: 10, color: '#706e6b', width: 70 }}>Qty</th>
                      <th style={{ ...labelCss, textAlign: 'right', padding: '4px 10px', fontSize: 10, color: '#706e6b', width: 110 }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(o => (
                      <tr key={o.Id}>
                        <td style={cellCss}>
                          {o.Item__c || o.Name || '—'}
                          {o.Optional__c && <span style={{ marginLeft: 6, fontSize: 10, color: '#b07d00', fontWeight: 700 }}>OPTIONAL</span>}
                        </td>
                        <td style={numCss}>{Number(o.Qty__c) || 0}</td>
                        <td style={numCss}>{fmtUSD(Number(o.Line_Total__c) || (Number(o.Qty__c) || 0) * (Number(o.Unit_Price__c) || 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 16, paddingTop: 6, borderTop: '2px solid #ecebea' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#3e3e3c' }}>Project Options Subtotal</span>
              <span style={{ fontSize: 14, fontWeight: 800, color: '#04844b', fontVariantNumeric: 'tabular-nums' }}>{fmtUSD(optionsTotal)}</span>
            </div>
          </>
        )}

        {planNotes && (
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid #ecebea' }}>
            <div style={{ ...labelCss, marginBottom: 4 }}>Plan Notes</div>
            <div style={{ fontSize: 13, color: '#080707', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{planNotes}</div>
          </div>
        )}
      </div>
    </div>
  );
}

registerComponent('CoverSheetProjectOptions', CoverSheetProjectOptions);
