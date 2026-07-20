/* ============================================================
   EmailMessageView — the "Message" tab of the EmailMessage record page.

   Renders the logged email the way Salesforce does on an EmailMessage
   record: a From/To header, the timestamp, and the HTML body rendered as
   HTML (not escaped text), plus Reply / Reply All / Forward actions that
   re-open the docked Email composer prefilled from this message.

   Hosted as a layout component-tab on EmailMessage.json (Message tab).
   The Details tab is the standard field layout.

   salesforceEquivalent: the EmailMessage record page "Message" view.
   ============================================================ */

function EmailMessageView({ record, id }) {
  useOrg();
  const em = record || ORG().get('EmailMessage', id) || {};

  const openReply = (mode) => {
    if (!(window.__POC__ && window.__POC__.openEmailComposer)) return;
    const fwd = mode === 'forward';
    const quoted =
      `<br/><br/><div style="border-left:3px solid #dddbda;padding-left:10px;color:#706e6b">` +
      `<div>From: ${em.FromName || ''} &lt;${em.FromAddress || ''}&gt;</div>` +
      `<div>Date: ${em.MessageDate ? new Date(em.MessageDate).toLocaleString() : ''}</div>` +
      `<div>Subject: ${em.Subject || ''}</div><br/>${em.HtmlBody || ''}</div>`;
    window.__POC__.openEmailComposer({
      to: fwd ? '' : (em.FromAddress || ''),
      cc: mode === 'replyAll' ? (em.CcAddress || '') : '',
      subject: (fwd ? 'FW: ' : 'RE: ') + (em.Subject || ''),
      bodyHtml: quoted,
      relatedToId: em.RelatedToId || null,
      relatedToType: em.RelatedToType__c || null,
      relatedToName: em.Subject || '',
    });
  };

  const btn = (label, fn, icon) => (
    <button onClick={fn} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', border: '1px solid #dddbda', borderRadius: 4, padding: '6px 12px', fontSize: 13, color: '#0176d3', cursor: 'pointer' }}>
      {icon}{label}
    </button>
  );

  return (
    <div style={{ padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingBottom: 12, borderBottom: '1px solid #ecebea' }}>
        <span style={{ width: 36, height: 36, borderRadius: '50%', background: '#032d60', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2" /><polyline points="3 7 12 13 21 7" /></svg>
        </span>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, color: '#080707' }}><strong>From:</strong> {em.FromName || em.FromAddress || '—'}{em.FromName ? ` <${em.FromAddress || ''}>` : ''}</div>
          <div style={{ fontSize: 13, color: '#3e3e3c' }}><strong>To:</strong> {em.ToAddress || '—'}{em.CcAddress ? `  ·  Cc: ${em.CcAddress}` : ''}</div>
        </div>
        <div style={{ fontSize: 12, color: '#706e6b' }}>{em.MessageDate ? new Date(em.MessageDate).toLocaleString() : ''}</div>
      </div>

      <div style={{ display: 'flex', gap: 8, padding: '10px 0', borderBottom: '1px solid #ecebea' }}>
        {btn('Reply', () => openReply('reply'))}
        {btn('Reply All', () => openReply('replyAll'))}
        {btn('Forward', () => openReply('forward'))}
        {em.HasAttachment && <span style={{ marginLeft: 'auto', fontSize: 12, color: '#706e6b', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
          Has attachment
        </span>}
      </div>

      <div style={{ fontWeight: 700, fontSize: 15, color: '#080707', margin: '14px 0 8px' }}>{em.Subject || '(no subject)'}</div>
      <div style={{ fontSize: 13, lineHeight: 1.6, color: '#080707' }}
        dangerouslySetInnerHTML={{ __html: em.HtmlBody || em.TextBody || '<em style="color:#706e6b">(no body)</em>' }} />
    </div>
  );
}

registerComponent('EmailMessageView', EmailMessageView);
