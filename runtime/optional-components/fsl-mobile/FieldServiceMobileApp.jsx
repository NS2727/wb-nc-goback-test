// @salesforce-equivalent: LWC (field-service-mobile-app)
// @consumes: ServiceAppointment, WorkOrder, WorkOrderLineItem,
//            Contact, Account, ServiceResource, User
//
// FSL Mobile shell — generic optional-component baseline.
//
// Carries the canonical FSL Mobile chrome (orange status band, bottom-nav,
// Schedule home, WO record screen, Actions drawer with En Route / Check In
// / Check Out). Inventory / Notifications tabs render placeholder cards
// until the engagement wires them up; engagement-specific workflows
// (status updates, change orders, quoting, inventory queries) live in
// additional components that this shell can launch.
//
// Copied into engagements/<slug>/components/ by the Schema Picker when
// the FSL Mobile bundle is checked.

(function () {

const { useState, useCallback, Fragment } = React;

const SFS_ORANGE  = '#c46f0a';
const SFS_DEEP    = '#a85c00';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_BG_SOFT = '#f3f3f3';
const SFS_DIVIDER = '#ecebea';

function fmtTime(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch (_) { return String(ts); }
}

function todayStr() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

// Resolve the active user's ServiceResource record so we can scope
// Schedule home to "my appointments today."
function activeServiceResource() {
  const userId = PERMS()?.getActiveUserId?.();
  if (!userId) return null;
  const all = ORG().query('ServiceResource', {}) || [];
  return all.find(sr => sr.RelatedRecordId === userId) || null;
}

function todaysAppointments() {
  const sr = activeServiceResource();
  const sas = ORG().query('ServiceAppointment', {}) || [];
  const today = todayStr();
  const matches = sas.filter(sa => {
    const sched = sa.SchedStartTime || sa.EarliestStartTime;
    return sched && String(sched).slice(0, 10) === today;
  });
  if (!sr) return matches;
  // Filter to SAs assigned to this resource via AssignedResource.
  const ars = ORG().query('AssignedResource', {}) || [];
  const mine = new Set(ars.filter(ar => ar.ServiceResourceId === sr.Id).map(ar => ar.ServiceAppointmentId));
  return matches.filter(sa => mine.has(sa.Id));
}

// ───────────────────────────────────────────────────────────────────
// Root component
// ───────────────────────────────────────────────────────────────────
function FieldServiceMobileApp({ routeRecordId, routeSobj }) {
  useOrg();
  useViewport();

  const [tab, setTab] = useState('schedule');
  const [woId, setWoId] = useState(null);
  const [activeSaId, setActiveSaId] = useState(null);
  const [actionsOpen, setActionsOpen] = useState(false);

  // Tab switcher — clears drilled-in WO state when leaving Schedule so the
  // user sees the bare tab content, not the WO underneath. Matches the
  // platform's mobile-shell convention.
  function switchTab(t) {
    setTab(t);
    if (t !== 'schedule') {
      setWoId(null);
      setActiveSaId(null);
      setActionsOpen(false);
    }
  }

  // Bottom nav wired via the runtime's .ms-bottomnav / .ms-tab CSS
  // (runtime/index.html). Outlined SVG icons matching Lightning style.
  const bottomNav = (
    <Fragment>
      <button className={'ms-tab' + (tab === 'schedule' ? ' active' : '')} onClick={() => switchTab('schedule')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
            <line x1="16" y1="2" x2="16" y2="6"/>
            <line x1="8" y1="2" x2="8" y2="6"/>
            <line x1="3" y1="10" x2="21" y2="10"/>
          </svg>
        </span>
        Schedule
      </button>
      <button className={'ms-tab' + (tab === 'inventory' ? ' active' : '')} onClick={() => switchTab('inventory')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="4" width="4" height="16"/>
            <rect x="9" y="4" width="2" height="16"/>
            <rect x="13" y="4" width="4" height="16"/>
            <rect x="19" y="4" width="2" height="16"/>
          </svg>
        </span>
        Inventory
      </button>
      <button className={'ms-tab' + (tab === 'notifications' ? ' active' : '')} onClick={() => switchTab('notifications')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 22c1.1 0 2-.9 2-2h-4a2 2 0 002 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4a1.5 1.5 0 00-3 0v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/>
          </svg>
        </span>
        Notifications
      </button>
      <button className={'ms-tab' + (tab === 'profile' ? ' active' : '')} onClick={() => switchTab('profile')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
            <circle cx="12" cy="7" r="4"/>
          </svg>
        </span>
        Profile
      </button>
    </Fragment>
  );

  let body;
  if (tab === 'inventory') {
    body = <PlaceholderTab label="Inventory" hint="Engagements that include the ProductItem object can render an inventory tab here. See the FSL Mobile bundle's CUSTOMIZE notes for the seed query pattern." />;
  } else if (tab === 'notifications') {
    body = <PlaceholderTab label="Notifications" hint="Hook this up to your engagement's notification model (Notification__c, FeedItem, or other) once it's in scope." />;
  } else if (tab === 'profile') {
    body = <ProfileTab />;
  } else if (woId) {
    body = (
      <WORecordScreen
        woId={woId}
        onBack={() => { setWoId(null); setActiveSaId(null); navigate('#/one/'); }}
        onOpenActions={(saId) => { if (saId) setActiveSaId(saId); setActionsOpen(true); }}
      />
    );
  } else {
    body = (
      <ScheduleHome
        onOpenWo={(wId, saId) => {
          setWoId(wId);
          setActiveSaId(saId);
          navigate('#/o/WorkOrder/' + wId);
        }}
      />
    );
  }

  return (
    <MobileShell bottomNav={bottomNav}>
      {body}
      {actionsOpen && (
        <ActionsDrawer
          woId={woId}
          saId={activeSaId}
          onClose={() => setActionsOpen(false)}
        />
      )}
    </MobileShell>
  );
}

// ───────────────────────────────────────────────────────────────────
// Schedule home
// ───────────────────────────────────────────────────────────────────
function ScheduleHome({ onOpenWo }) {
  useOrg();
  const sas = todaysAppointments().sort((a, b) =>
    String(a.SchedStartTime || a.EarliestStartTime || '').localeCompare(String(b.SchedStartTime || b.EarliestStartTime || ''))
  );
  const now = new Date();
  const dateLabel = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
  return (
    <div>
      <div style={{ background: SFS_ORANGE, color: '#fff', padding: '18px 20px 14px' }}>
        <div style={{ fontSize: 11, opacity: .85, letterSpacing: '.6px' }}>TODAY</div>
        <div style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>{dateLabel}</div>
        <div style={{ fontSize: 13, opacity: .9, marginTop: 6 }}>
          You have {sas.length} Service Appointment{sas.length === 1 ? '' : 's'}.
        </div>
      </div>
      {sas.length === 0 && (
        <div style={{ padding: 32, textAlign: 'center', color: SFS_MUTED, fontSize: 13 }}>
          No appointments scheduled for today.
        </div>
      )}
      {sas.map(sa => {
        const wo = sa.ParentRecordId ? ORG().get('WorkOrder', sa.ParentRecordId) : null;
        const acc = wo?.AccountId ? ORG().get('Account', wo.AccountId) : null;
        return (
          <div key={sa.Id}
               onClick={() => onOpenWo(sa.ParentRecordId, sa.Id)}
               style={{
                 padding: '12px 20px', borderBottom: '1px solid ' + SFS_DIVIDER,
                 cursor: 'pointer', background: '#fff',
               }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: SFS_TEXT }}>{sa.AppointmentNumber || sa.Subject || 'SA'}</div>
              <div style={{ fontSize: 12, color: SFS_MUTED }}>{fmtTime(sa.SchedStartTime || sa.EarliestStartTime)}</div>
            </div>
            <div style={{ fontSize: 12, color: SFS_TEXT, marginTop: 4 }}>{wo?.Subject || wo?.WorkOrderNumber || '—'}</div>
            <div style={{ fontSize: 12, color: SFS_MUTED, marginTop: 2 }}>{acc?.Name || ''}</div>
            <div style={{ fontSize: 11, color: SFS_LINK, marginTop: 4 }}>{sa.Status || '—'}</div>
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// WO record screen — overview only (other tabs render placeholders)
// ───────────────────────────────────────────────────────────────────
function WORecordScreen({ woId, onBack, onOpenActions }) {
  useOrg();
  const wo = ORG().get('WorkOrder', woId);
  if (!wo) {
    return <div style={{ padding: 32, color: SFS_MUTED, fontSize: 13 }}>Work Order not found.</div>;
  }
  const acc = wo.AccountId ? ORG().get('Account', wo.AccountId) : null;
  const con = wo.ContactId ? ORG().get('Contact', wo.ContactId) : null;
  const sas = (ORG().query('ServiceAppointment', {}) || []).filter(sa => sa.ParentRecordId === woId);
  const wolis = (ORG().query('WorkOrderLineItem', {}) || []).filter(li => li.WorkOrderId === woId);
  return (
    <div>
      <div style={{ background: SFS_ORANGE, color: '#fff', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <span onClick={onBack} style={{ cursor: 'pointer', fontSize: 22, lineHeight: 1 }}>‹</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, opacity: .85 }}>WORK ORDER</div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{wo.WorkOrderNumber || wo.Id}</div>
        </div>
        <span onClick={() => onOpenActions(sas[0]?.Id || null)} style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Actions</span>
      </div>
      <div style={{ padding: '14px 16px', background: '#fff' }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: SFS_TEXT, marginBottom: 4 }}>{wo.Subject || '—'}</div>
        <div style={{ fontSize: 12, color: SFS_MUTED, lineHeight: 1.4 }}>
          {acc?.Name || '—'}<br />
          {con?.Name || ''}
        </div>
        <div style={{ marginTop: 12, display: 'inline-block', fontSize: 11, fontWeight: 600, color: SFS_LINK, padding: '3px 8px', border: '1px solid ' + SFS_LINK, borderRadius: 3 }}>
          {wo.Status || '—'}
        </div>
      </div>
      {sas.length > 0 && (
        <div style={{ background: '#fff', borderTop: '8px solid ' + SFS_BG_SOFT }}>
          <div style={{ padding: '10px 16px', fontSize: 11, fontWeight: 700, color: SFS_MUTED, letterSpacing: '.6px' }}>SERVICE APPOINTMENTS ({sas.length})</div>
          {sas.map(sa => (
            <div key={sa.Id} style={{ padding: '10px 16px', borderTop: '1px solid ' + SFS_DIVIDER, display: 'flex', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 13, color: SFS_TEXT }}>{sa.AppointmentNumber || sa.Subject || sa.Id}</div>
                <div style={{ fontSize: 11, color: SFS_MUTED, marginTop: 2 }}>{fmtTime(sa.SchedStartTime || sa.EarliestStartTime)}</div>
              </div>
              <div style={{ fontSize: 12, fontWeight: 600, color: SFS_LINK }}>{sa.Status || '—'}</div>
            </div>
          ))}
        </div>
      )}
      {wolis.length > 0 && (
        <div style={{ background: '#fff', borderTop: '8px solid ' + SFS_BG_SOFT }}>
          <div style={{ padding: '10px 16px', fontSize: 11, fontWeight: 700, color: SFS_MUTED, letterSpacing: '.6px' }}>WORK ORDER LINE ITEMS ({wolis.length})</div>
          {wolis.map(li => (
            <div key={li.Id} style={{ padding: '10px 16px', borderTop: '1px solid ' + SFS_DIVIDER }}>
              <div style={{ fontSize: 13, color: SFS_TEXT }}>{li.LineItemNumber || li.Subject || li.Id}</div>
              <div style={{ fontSize: 11, color: SFS_MUTED, marginTop: 2 }}>{li.Status || '—'}{li.Quantity != null ? ` · qty ${li.Quantity}` : ''}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Actions drawer — En Route / Check In / Check Out only
// ───────────────────────────────────────────────────────────────────
function ActionsDrawer({ woId, saId, onClose }) {
  const sa = saId ? ORG().get('ServiceAppointment', saId) : null;

  const stamp = useCallback((newStatus, extraField) => {
    if (!saId) { onClose(); return; }
    const patch = { Status: newStatus };
    if (extraField) patch[extraField] = new Date().toISOString();
    ORG().update('ServiceAppointment', saId, patch);
    onClose();
  }, [saId, onClose]);

  const Item = ({ label, hint, onClick, enabled = true }) => (
    <div
      onClick={enabled ? onClick : undefined}
      style={{
        padding: '14px 18px', borderBottom: '1px solid ' + SFS_DIVIDER,
        cursor: enabled ? 'pointer' : 'not-allowed', opacity: enabled ? 1 : 0.5,
      }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: SFS_TEXT }}>{label}</div>
      {hint && <div style={{ fontSize: 12, color: SFS_MUTED, marginTop: 2 }}>{hint}</div>}
    </div>
  );

  const status = sa?.Status || '';
  return (
    <div style={{
      position: 'absolute', left: 0, right: 0, bottom: 0, background: '#fff',
      borderTopLeftRadius: 14, borderTopRightRadius: 14, boxShadow: '0 -4px 20px rgba(0,0,0,0.15)',
      maxHeight: '80%', overflowY: 'auto',
    }}>
      <div style={{ padding: '14px 18px', borderBottom: '1px solid ' + SFS_DIVIDER, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: SFS_TEXT }}>Actions</div>
        <span onClick={onClose} style={{ cursor: 'pointer', color: SFS_MUTED, fontSize: 18 }}>×</span>
      </div>
      {!sa ? (
        <div style={{ padding: 24, color: SFS_MUTED, fontSize: 13, textAlign: 'center' }}>
          No active Service Appointment.
        </div>
      ) : (
        <>
          <Item
            label="En Route"
            hint="Stamps SA.Status = En Route + the en-route timestamp."
            onClick={() => stamp('En Route', 'EnRouteStartTime__c')}
            enabled={status !== 'En Route' && status !== 'In Progress' && status !== 'Completed'}
          />
          <Item
            label="Check In"
            hint="Stamps SA.Status = In Progress + the check-in timestamp."
            onClick={() => stamp('In Progress', 'CheckInTime__c')}
            enabled={status === 'En Route' || status === 'Dispatched' || status === 'Scheduled'}
          />
          <Item
            label="Check Out"
            hint="Stamps SA.Status = Completed + the check-out timestamp."
            onClick={() => stamp('Completed', 'CheckOutTime__c')}
            enabled={status === 'In Progress'}
          />
        </>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Profile tab — active-user card
// ───────────────────────────────────────────────────────────────────
function ProfileTab() {
  useOrg();
  const userId = PERMS()?.getActiveUserId?.();
  const user = userId ? ORG().get('User', userId) : null;
  return (
    <div>
      <div style={{ background: SFS_ORANGE, color: '#fff', padding: '16px 20px' }}>
        <div style={{ fontSize: 11, opacity: .85, letterSpacing: '.6px' }}>PROFILE</div>
        <div style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>{user?.Name || '—'}</div>
        <div style={{ fontSize: 12, opacity: .9, marginTop: 4 }}>{user?.Email || user?.Username || ''}</div>
      </div>
      <div style={{ padding: 20, color: SFS_MUTED, fontSize: 13, lineHeight: 1.5 }}>
        Settings, sign-out, and timesheet card are placeholders. Build the
        engagement-specific Profile experience here.
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Placeholder tab — used for Inventory / Notifications until engagement-
// specific content is wired up.
// ───────────────────────────────────────────────────────────────────
function PlaceholderTab({ label, hint }) {
  return (
    <div>
      <div style={{ background: SFS_ORANGE, color: '#fff', padding: '16px 20px' }}>
        <div style={{ fontSize: 11, opacity: .85, letterSpacing: '.6px' }}>{label.toUpperCase()}</div>
        <div style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>Not configured</div>
      </div>
      <div style={{ padding: 24, color: SFS_MUTED, fontSize: 13, lineHeight: 1.5 }}>{hint}</div>
    </div>
  );
}

registerComponent('FieldServiceMobileApp', FieldServiceMobileApp);
})();
