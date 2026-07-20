/* ============================================================
   EmailComposer — native-style Salesforce email docked composer.

   INTENT: the standard Activity-timeline "Email" action. Opens a docked
   composer in the bottom-right corner with three view states that mirror
   Lightning exactly:
     · docked    — compact card pinned bottom-right (default)
     · expanded  — full lightbox modal (the diagonal-arrows button)
     · minimized — collapsed to just its title bar (the dash button)
   The WYSIWYG body is an uncontrolled contentEditable that is NEVER
   unmounted across view changes (the body is hidden with display:none when
   minimized, not removed), so the message content is preserved at all times.

   ON SEND: creates a real EmailMessage record (Status=Sent, MessageDate=now,
   From/To/Cc/Bcc, RelatedToId/RelatedToType__c, HasAttachment), links any
   generated PDF via ContentDocumentLink, and lets the estimate follow-up
   automation fire off the EmailMessage insert. NOT faked as a Task — this is
   the standard EmailMessage object.

   PROCESS: FS Combined Retail Process V2 -> Inside Sales / Outside Sales ->
            "Email Estimate PDFs" (one-click Titan PDF generation + standard
            Salesforce email send) -> "Follow-up task created (Automation)".

   Opened either from the Activities panel Email button (blank compose) or via
   window.__POC__.openEmailComposer(opts) from the Generate Estimate action
   (prefilled subject/body + the PDF attached).

   salesforceEquivalent: the standard docked Email composer (Activity > Email).
   ============================================================ */

function EmailComposer({ opts, onClose, onSent }) {
  useOrg();
  const o = opts || {};
  const m = MANIFEST() || {};
  const me = ORG().get('User', m.defaults?.activeUserId) || {};
  const myEmail = me.Email || (me.Username || 'user') ;
  const myName = me.Name || `${me.FirstName || ''} ${me.LastName || ''}`.trim() || 'User';

  const [view, setView] = React.useState('docked');     // 'docked' | 'expanded' | 'minimized'
  const [to, setTo] = React.useState(o.to || '');
  const [cc, setCc] = React.useState(o.cc || '');
  const [bcc, setBcc] = React.useState(o.bcc || myEmail);
  const [showCc, setShowCc] = React.useState(!!o.cc);
  const [subject, setSubject] = React.useState(o.subject || '');
  const [attachments, setAttachments] = React.useState(o.attachments || []);
  const [sent, setSent] = React.useState(false);
  const [showFiles, setShowFiles] = React.useState(false); // Select Files (Related Files) flyout
  const bodyRef = React.useRef(null);

  // Related Files — ContentDocuments already linked to the related record
  // (the standard "Related Files" tab of the Select Files dialog). Excludes
  // anything already attached.
  const relatedFiles = (() => {
    if (!o.relatedToId) return [];
    const links = ORG().list('ContentDocumentLink', l => l.LinkedEntityId === o.relatedToId);
    const ids = [...new Set(links.map(l => l.ContentDocumentId))];
    const have = new Set(attachments.map(a => a.Id));
    return ids.map(id => ORG().get('ContentDocument', id)).filter(d => d && !have.has(d.Id));
  })();
  const addAttachment = (doc) => {
    setAttachments(att => att.some(x => x.Id === doc.Id) ? att : [...att, doc]);
    setShowFiles(false);
  };
  const previewFile = (cdId) => { try { window.__POC__.openFile(cdId); } catch (_) {} };

  // Seed the editor once. Uncontrolled from here on so the DOM node — and its
  // content — survive every docked/expanded/minimized switch.
  React.useEffect(() => {
    if (bodyRef.current && o.bodyHtml != null && bodyRef.current.innerHTML === '') {
      bodyRef.current.innerHTML = o.bodyHtml;
    }
  }, []);

  const exec = (cmd, val) => { document.execCommand(cmd, false, val || null); if (bodyRef.current) bodyRef.current.focus(); };

  const send = () => {
    if (!to.trim()) { pushToast({ msg: 'Add at least one recipient (To).', kind: 'warn' }); return; }
    const html = bodyRef.current ? bodyRef.current.innerHTML : (o.bodyHtml || '');
    const text = bodyRef.current ? bodyRef.current.innerText : '';
    const em = org.create('EmailMessage', {
      Subject: subject || '(no subject)',
      HtmlBody: html,
      TextBody: text,
      FromAddress: myEmail,
      FromName: myName,
      ToAddress: to.trim(),
      CcAddress: cc.trim() || null,
      BccAddress: bcc.trim() || null,
      Status: 'Sent',
      MessageDate: new Date().toISOString(),
      Incoming: false,
      IsExternallyVisible: true,
      HasAttachment: attachments.length > 0,
      RelatedToId: o.relatedToId || null,
      RelatedToType__c: o.relatedToType || null,
      Is_Estimate__c: !!o.isEstimate,
    });
    // Link the generated PDF(s) to the EmailMessage so they appear under the
    // Attachments related list (mirrors a real sent email with attachments).
    attachments.forEach(a => {
      try { org.create('ContentDocumentLink', { ContentDocumentId: a.Id, LinkedEntityId: em.Id, ShareType: 'V', Visibility: 'AllUsers' }); } catch (_) {}
    });
    setSent(true);
    pushToast({ msg: o.isEstimate ? 'Estimate emailed and logged on the timeline.' : 'Email sent.', kind: 'success' });
    onSent && onSent(em.Id);
    onClose && onClose();
  };

  // ---- chrome ----
  const headBtn = (label, title, fn) => (
    <button onClick={fn} title={title} aria-label={title}
      style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 6px' }}>{label}</button>
  );

  const rootStyle = view === 'expanded'
    ? { position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: 'min(900px, 92vw)', height: 'min(680px, 88vh)', zIndex: 100000, display: 'flex', flexDirection: 'column', background: '#fff', borderRadius: 8, boxShadow: '0 8px 40px rgba(0,0,0,.4)' }
    : view === 'minimized'
      ? { position: 'fixed', bottom: 0, right: 20, width: 320, zIndex: 100000, background: '#fff', borderRadius: '8px 8px 0 0', boxShadow: '0 -2px 16px rgba(0,0,0,.25)' }
      : { position: 'fixed', bottom: 0, right: 20, width: 512, height: 560, zIndex: 100000, display: 'flex', flexDirection: 'column', background: '#fff', borderRadius: '8px 8px 0 0', boxShadow: '0 -2px 20px rgba(0,0,0,.3)' };

  const labelCell = { width: 64, color: '#3e3e3c', fontSize: 13, paddingTop: 6 };
  const inputCell = { flex: 1, border: 'none', borderBottom: '1px solid #eceb', outline: 'none', fontSize: 13, padding: '6px 4px' };
  const rowStyle = { display: 'flex', alignItems: 'flex-start', borderBottom: '1px solid #ecebea', padding: '0 12px' };

  const tbBtn = (label, title, fn, extra) => (
    <button onMouseDown={e => { e.preventDefault(); fn(); }} title={title}
      style={{ minWidth: 26, height: 26, border: 'none', background: 'transparent', cursor: 'pointer', borderRadius: 3, fontSize: 13, color: '#514f4d', ...(extra || {}) }}>{label}</button>
  );

  return (
    <>
      {view === 'expanded' && (
        <div onClick={() => setView('docked')}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', zIndex: 99999 }} />
      )}
      <div data-testid="email-composer" style={rootStyle}>
        {/* title bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#032d60', color: '#fff', padding: '8px 8px 8px 14px', borderRadius: view === 'expanded' ? '8px 8px 0 0' : '8px 8px 0 0', cursor: view === 'minimized' ? 'pointer' : 'default' }}
          onClick={view === 'minimized' ? () => setView('docked') : undefined}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600 }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2" /><polyline points="3 7 12 13 21 7" /></svg>
            Email
          </span>
          <span style={{ display: 'flex', alignItems: 'center' }}>
            {view !== 'minimized' && headBtn('—', 'Minimize', () => setView('minimized'))}
            {view !== 'expanded'
              ? headBtn('⤢', 'Expand', () => setView('expanded'))
              : headBtn('⤡', 'Collapse', () => setView('docked'))}
            {headBtn('×', 'Close', () => { onClose && onClose(); })}
          </span>
        </div>

        {/* everything below is hidden (not unmounted) when minimized so the body survives */}
        <div style={{ display: view === 'minimized' ? 'none' : 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          {/* From */}
          <div style={rowStyle}>
            <span style={labelCell}><span style={{ color: '#c23934' }}>*</span> From</span>
            <div style={{ ...inputCell, paddingTop: 7, color: '#080707', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{myName} &lt;{myEmail}&gt;</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="#706e6b"><polygon points="6 9 18 9 12 16" /></svg>
            </div>
          </div>
          {/* To */}
          <div style={rowStyle}>
            <span style={labelCell}>To</span>
            <input data-testid="email-to" style={inputCell} value={to} onChange={e => setTo(e.target.value)} placeholder="" />
            {!showCc && <a onClick={() => setShowCc(true)} style={{ color: '#0176d3', fontSize: 13, cursor: 'pointer', paddingTop: 6 }}>Cc</a>}
          </div>
          {showCc && (
            <div style={rowStyle}>
              <span style={labelCell}>Cc</span>
              <input style={inputCell} value={cc} onChange={e => setCc(e.target.value)} />
            </div>
          )}
          {/* Bcc */}
          <div style={rowStyle}>
            <span style={labelCell}>Bcc</span>
            <input style={inputCell} value={bcc} onChange={e => setBcc(e.target.value)} />
          </div>
          {/* Subject */}
          <div style={rowStyle}>
            <span style={labelCell}>Subject</span>
            <input data-testid="email-subject" style={inputCell} value={subject} onChange={e => setSubject(e.target.value)} placeholder="Enter Subject..." />
          </div>

          {/* toolbar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2, padding: '4px 10px', borderBottom: '1px solid #ecebea', background: '#fafaf9' }}>
            {tbBtn('Font ▾', 'Font', () => exec('fontName', 'Arial'), { minWidth: 46 })}
            {tbBtn('Size ▾', 'Size', () => exec('fontSize', '4'), { minWidth: 46 })}
            <span style={{ width: 1, height: 18, background: '#dddbda', margin: '0 4px' }} />
            {tbBtn('B', 'Bold', () => exec('bold'), { fontWeight: 700 })}
            {tbBtn('I', 'Italic', () => exec('italic'), { fontStyle: 'italic' })}
            {tbBtn('U', 'Underline', () => exec('underline'), { textDecoration: 'underline' })}
            {tbBtn('A', 'Text color', () => exec('foreColor', '#c23934'), { color: '#c23934', fontWeight: 700 })}
            <span style={{ width: 1, height: 18, background: '#dddbda', margin: '0 4px' }} />
            {tbBtn('•', 'Bulleted list', () => exec('insertUnorderedList'))}
            {tbBtn('1.', 'Numbered list', () => exec('insertOrderedList'))}
            {tbBtn('⬅', 'Align left', () => exec('justifyLeft'))}
            {tbBtn('⬌', 'Align center', () => exec('justifyCenter'))}
            {tbBtn('➡', 'Align right', () => exec('justifyRight'))}
            <span style={{ width: 1, height: 18, background: '#dddbda', margin: '0 4px' }} />
            {tbBtn('🔗', 'Insert link', () => { const u = prompt('Link URL:'); if (u) exec('createLink', u); })}
          </div>

          {/* body — uncontrolled, never unmounted */}
          <div data-testid="email-body" ref={bodyRef} contentEditable suppressContentEditableWarning
            style={{ flex: 1, minHeight: 120, overflowY: 'auto', padding: '12px 14px', fontSize: 13, lineHeight: 1.5, color: '#080707', outline: 'none' }} />

          {/* footer: attachments + send */}
          <div style={{ borderTop: '1px solid #ecebea', padding: '8px 12px', position: 'relative' }}>
            {attachments.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                {attachments.map(a => (
                  <span key={a.Id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f3f3f3', border: '1px solid #dddbda', borderRadius: 12, padding: '3px 10px', fontSize: 12 }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#c23934" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                    <a onClick={() => previewFile(a.Id)} style={{ cursor: 'pointer', color: '#0176d3' }}>{a.Title}{a.FileExtension && !/\.[a-z0-9]+$/i.test(a.Title) ? '.' + a.FileExtension : ''}</a>
                    <span style={{ color: '#706e6b' }}>· {Math.max(1, Math.round((a.ContentSize || 0) / 1024))}KB</span>
                    <span onClick={() => setAttachments(att => att.filter(x => x.Id !== a.Id))} style={{ cursor: 'pointer', color: '#706e6b' }}>×</span>
                  </span>
                ))}
              </div>
            )}

            {/* Select Files flyout — the "Related Files" tab of the standard
                Select Files dialog (the only tab wired in this POC). */}
            {showFiles && (
              <div data-testid="email-files-panel" style={{ position: 'absolute', bottom: 44, left: 12, width: 320, maxHeight: 240, overflowY: 'auto', background: '#fff', border: '1px solid #dddbda', borderRadius: 6, boxShadow: '0 4px 16px rgba(0,0,0,.2)', zIndex: 5 }}>
                <div style={{ padding: '8px 12px', borderBottom: '1px solid #ecebea', fontWeight: 600, fontSize: 12, color: '#3e3e3c' }}>Related Files</div>
                {relatedFiles.length === 0 ? (
                  <div style={{ padding: '14px 12px', fontSize: 12, color: '#706e6b' }}>No related files on {o.relatedToName || 'this record'}.</div>
                ) : relatedFiles.map(d => (
                  <div key={d.Id} data-testid={'email-file:' + d.Id} onClick={() => addAttachment(d)}
                       style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', cursor: 'pointer', borderBottom: '1px solid #f3f3f3' }}
                       onMouseEnter={e => e.currentTarget.style.background = '#f3f3f3'}
                       onMouseLeave={e => e.currentTarget.style.background = '#fff'}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c23934" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                    <span style={{ fontSize: 12, color: '#080707' }}>{d.Title}</span>
                    <span style={{ marginLeft: 'auto', fontSize: 11, color: '#706e6b' }}>{Math.max(1, Math.round((d.ContentSize || 0) / 1024))}KB</span>
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#706e6b', fontSize: 12 }}>
                <button data-testid="email-attach" onClick={() => setShowFiles(s => !s)} title="Attach file"
                  style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, border: 'none', background: showFiles ? '#ecebea' : 'transparent', borderRadius: 4, cursor: 'pointer', color: '#514f4d' }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                </button>
                {o.relatedToName && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 2 }}>Related To: <strong style={{ color: '#0176d3' }}>{o.relatedToName}</strong></span>
                )}
              </div>
              <button data-testid="email-send" onClick={send}
                style={{ background: '#0176d3', color: '#fff', border: 'none', borderRadius: 4, padding: '7px 22px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Send</button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

registerComponent('EmailComposer', EmailComposer);
