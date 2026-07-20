// @salesforce-equivalent: Flow (FieldServiceMobile) — SFS_Mobile_Update_Materials
// @consumes: WorkOrder
// @writes:   WorkOrder.Consumable_Materials__c (free text)
// @invoked-from: components/FieldServiceMobileApp.jsx — "Update Work Order"
//                routing screen -> "Enter Consumable Materials" branch.
//
// Work Item 8 (consumable materials). Free-text capture of consumable /
// non-inventory materials used on a go-back, kept SEPARATE from the
// technician notes. Persists to WorkOrder.Consumable_Materials__c so the
// office and the invoice see what was consumed without it bleeding into
// the crew narrative. Pricing stays hidden from the tech.

(function () {

const SFS_ORANGE  = '#c46f0a';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_DIVIDER = '#ecebea';

// Reuse the shared mobile flow primitives if MobileUpdateWoliFlow has
// exposed them; otherwise fall back to local equivalents.
const Frame  = (typeof window !== 'undefined' && window.MobileFlowFrame)  || _Frame;
const Footer = (typeof window !== 'undefined' && window.MobileFlowFooter) || _Footer;
const Button = (typeof window !== 'undefined' && window.MobileFlowButton) || _Button;

function MobileUpdateMaterialsFlow({ saId, woId, onClose }) {
  useOrg();

  // The drawer holds woId directly; fall back to resolving it from the SA.
  const resolvedWoId = React.useMemo(() => {
    if (woId) return woId;
    if (saId) { try { return ORG().get('ServiceAppointment', saId)?.WorkOrderId || null; } catch (_) { return null; } }
    return null;
  }, [woId, saId]);

  const wo = resolvedWoId ? ORG().get('WorkOrder', resolvedWoId) : null;
  const [text, setText] = React.useState(wo?.Consumable_Materials__c || '');
  const [done, setDone] = React.useState(false);

  if (!wo) {
    return (
      <Frame onClose={onClose} title="Consumable Materials">
        <div style={{ padding: 24, color: SFS_MUTED, fontSize: 14 }}>No work order in scope for this appointment.</div>
      </Frame>
    );
  }

  const save = () => {
    ORG().update('WorkOrder', wo.Id, { Consumable_Materials__c: text });
    pushToast({ msg: 'Consumable materials saved.', kind: 'success' });
    setDone(true);
  };

  if (done) {
    return (
      <Frame onClose={onClose} title="Consumable Materials">
        <div style={{ padding: '28px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>✓</div>
          <div style={{ fontSize: 18, fontWeight: 600, color: SFS_TEXT }}>Materials recorded</div>
          <div style={{ fontSize: 13, color: SFS_MUTED, marginTop: 8 }}>Saved to {wo.WorkOrderNumber}.</div>
        </div>
        <Footer right={<Button primary onClick={onClose}>Done</Button>} />
      </Frame>
    );
  }

  return (
    <Frame onClose={onClose} title="Consumable Materials">
      <div style={{ padding: '24px 24px 14px' }}>
        <div style={{ fontSize: 20, fontWeight: 600, color: SFS_TEXT, textAlign: 'center', marginBottom: 6 }}>Enter Consumable Materials</div>
        <div style={{ fontSize: 12, color: SFS_MUTED, textAlign: 'center', marginBottom: 18 }}>
          Non-inventory / consumable items used on this go-back. Kept separate from your technician notes.
        </div>
        <div style={{ padding: '10px 12px', background: '#f9f9f9', borderRadius: 8, marginBottom: 16 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: SFS_MUTED, letterSpacing: '.6px', marginBottom: 4 }}>WORK ORDER</div>
          <div style={{ fontSize: 14, color: SFS_TEXT }}>{wo.WorkOrderNumber} — {wo.Subject}</div>
        </div>
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          rows={7}
          placeholder="e.g. 2x flex duct connectors, mastic, 25ft 14/2 thermostat wire, 3x wire nuts, foil tape."
          style={{ width: '100%', padding: '12px 10px', fontSize: 14, color: SFS_TEXT, border: '1px solid #c8c6c6', borderRadius: 4, background: '#fff', fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical' }} />
      </div>
      <Footer
        left={<Button onClick={onClose}>Cancel</Button>}
        right={<Button primary onClick={save}>Save</Button>} />
    </Frame>
  );
}

// ── Local fallbacks (used only if the shared primitives aren't on window) ──
function _Frame({ title, children, onClose }) {
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#fff', display: 'flex', flexDirection: 'column', zIndex: 40 }}>
      <div style={{ background: SFS_ORANGE, color: '#fff', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', padding: 0, fontSize: 18, lineHeight: 1 }}>×</button>
        <div style={{ flex: 1, fontSize: 14, fontWeight: 500, textAlign: 'center', marginRight: 24 }}>{title}</div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto' }}>{children}</div>
    </div>
  );
}
function _Footer({ left, right }) {
  return (
    <div style={{ display: 'flex', gap: 10, padding: '12px 16px 18px', borderTop: '1px solid ' + SFS_DIVIDER, background: '#fff' }}>
      <div style={{ flex: 1 }}>{left}</div>
      <div>{right}</div>
    </div>
  );
}
function _Button({ primary, onClick, children, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled}
            style={{ padding: '12px 22px', fontSize: 14, fontWeight: 600,
                     border: primary ? 'none' : '1px solid ' + SFS_LINK,
                     background: disabled ? '#c8c6c6' : (primary ? SFS_LINK : '#fff'),
                     color: primary ? '#fff' : SFS_LINK, borderRadius: 4,
                     cursor: disabled ? 'default' : 'pointer', minWidth: 90, fontFamily: 'inherit' }}>
      {children}
    </button>
  );
}

registerComponent('MobileUpdateMaterialsFlow', MobileUpdateMaterialsFlow);

})();
