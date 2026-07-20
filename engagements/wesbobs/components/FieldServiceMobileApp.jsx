// @salesforce-equivalent: LWC (field-service-mobile-app)
// @consumes: ServiceAppointment, WorkOrder, WorkOrderLineItem,
//            Contact, Account, ServiceResource, ProductItem, ProductConsumed,
//            Notification__c, User
// @writes:   WorkOrder.Change_Order_Needed__c / Change_Order_Info__c (via Item F),
//            WorkOrderLineItem.Status (via Item E), ServiceAppointment.Status
//            + En_Route/Check_In/Check_Out timestamp fields
//
// T8.L Item D — Field Service Mobile App. The engagement-specific
// mobile content that renders inside the runtime's MobileShell when
// viewport='mobile'. Mirrors the FSL Mobile app layout from the
// screenshots in subsume/change-order-build-details/.
//
// Screens covered in round 7:
//   • Schedule home — orange band, map placeholder, today's SAs
//   • WO record    — orange band w/ back+number, 4-tab bar (Overview
//                    wired; Work Plans / Details / Related show empty
//                    state per docs/feedback/mobile-simulator-todo.md)
//   • Actions drawer — bottom sheet w/ WO + SA action lists
//   • Inventory tab  — round-7 shows "Warehouse Stock" (vans deferred)
//   • Notifications tab — full-screen list, same data as the desktop bell
//   • Profile tab    — minimal active-user card
//
// Many no-ops by design — Work Plans / Details / Related tabs, Get
// Driving Directions, Email link, Service Report PDF preview, etc. All
// are tracked in docs/feedback/mobile-simulator-todo.md so future passes
// can pick the next layer off cleanly.

(function () {

// React hooks come from renderers.jsx's top-level destructure.
const { useCallback } = React;

// ───────────────────────────────────────────────────────────────────
// Style — inline tokens for the SFS-orange palette so we don't bloat
// runtime/index.html with FSL-specific CSS. These mirror the screenshot
// colors closely enough for the demo audience to recognize FSL Mobile.
// ───────────────────────────────────────────────────────────────────
const SFS_ORANGE  = '#c46f0a';
const SFS_DEEP    = '#a85c00';
const SFS_TEXT    = '#16325c';
const SFS_MUTED   = '#706e6b';
const SFS_LINK    = '#0070d2';
const SFS_BG_SOFT = '#f3f3f3';
const SFS_DIVIDER = '#ecebea';

// ───────────────────────────────────────────────────────────────────
// Form factor store — phone ⇄ tablet. Persisted in localStorage and
// exposed as window.POC_FORM_FACTOR so other mobile components (e.g.
// the SharinPix fill UI's two-column tablet grid) can subscribe.
// Phone stays the default; tablet widens the MobileShell frame via a
// scoped <style> injection (see FieldServiceMobileApp render).
// ───────────────────────────────────────────────────────────────────
const FF_LS_KEY = 'poccloud.formfactor';
const FF_SUBS = new Set();
let CURRENT_FF = (function(){
  try { return window.localStorage.getItem(FF_LS_KEY) === 'tablet' ? 'tablet' : 'phone'; }
  catch(_) { return 'phone'; }
})();
function getFormFactor(){ return CURRENT_FF; }
function setFormFactor(mode){
  if (mode !== 'phone' && mode !== 'tablet') return;
  if (mode === CURRENT_FF) return;
  CURRENT_FF = mode;
  try { window.localStorage.setItem(FF_LS_KEY, mode); } catch(_) {}
  FF_SUBS.forEach(fn => { try { fn(mode); } catch(e){ console.error(e); } });
}
function subscribeFormFactor(fn){ FF_SUBS.add(fn); return () => FF_SUBS.delete(fn); }
function useFormFactor(){
  const [, force] = useState(0);
  useEffect(() => subscribeFormFactor(() => force(n => n + 1)), []);
  return CURRENT_FF;
}
try {
  window.POC_FORM_FACTOR = { get: getFormFactor, set: setFormFactor, subscribe: subscribeFormFactor };
} catch(_) {}

// ───────────────────────────────────────────────────────────────────
// Helpers — date / status / persona resolution
// ───────────────────────────────────────────────────────────────────

function startOfToday(){
  const d = new Date();
  d.setHours(0,0,0,0);
  return d;
}
function endOfToday(){
  const d = new Date();
  d.setHours(23,59,59,999);
  return d;
}
function fmtDay(d){
  if(!d) return '';
  const dt = new Date(d);
  return dt.toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'});
}
function fmtDayUpper(d){
  if(!d) return '';
  const dt = new Date(d);
  return dt.toLocaleDateString(undefined, {weekday:'long', month:'short', day:'numeric'}).toUpperCase();
}
function fmtTimeRange(start, end){
  if(!start) return '';
  const s = new Date(start);
  const e = end ? new Date(end) : null;
  const opts = {hour:'numeric', minute:'2-digit'};
  return `${s.toLocaleTimeString(undefined, opts)}${e?` - ${e.toLocaleTimeString(undefined, opts)}`:''}`;
}

// Resolve the ServiceResource record for the active user.
function activeServiceResource(){
  const uid = PERMS()?.getActiveUserId();
  if(!uid) return null;
  const all = ORG().query('ServiceResource', {});
  return (all || []).find(sr => sr.RelatedRecordId === uid) || null;
}

// SAs assigned to the active ServiceResource, scheduled on a given calendar day.
// Returns sorted by SchedStartTime asc. (Backported alongside the FSL Mobile
// calendar widget — the Schedule view scopes to whatever day the calendar picks.)
function apptsForDate(dateObj){
  const sr = activeServiceResource();
  if(!sr) return [];
  const d0 = new Date(dateObj); d0.setHours(0,0,0,0);
  const d1 = new Date(dateObj); d1.setHours(23,59,59,999);
  const start = d0.getTime(), end = d1.getTime();
  const sas = ORG().query('ServiceAppointment', {}) || [];
  return sas
    .filter(sa => sa.AssignedResource__c === sr.Id)
    .filter(sa => {
      if(!sa.SchedStartTime) return false;
      const t = new Date(sa.SchedStartTime).getTime();
      return t >= start && t <= end;
    })
    .sort((a,b) => new Date(a.SchedStartTime) - new Date(b.SchedStartTime));
}
// SAs scheduled for today (kept for existing callers).
function todaysAppointments(){ return apptsForDate(new Date()); }

// T8.M Item H — Mobile filter. Hide WOLIs the technician shouldn't act on:
//   • Status IN (Removed, Substituted) — original line was Change-Ordered
//     out, or its offset twin from sync. The tech sees only the new
//     positive lines (Status=Added) for that product.
//   • Negative quantity — offset lines, regardless of status. The tech
//     never installs a negative-quantity line.
// Canceled is intentionally NOT in this list — its native standard mobile
// behavior governs whether it's visible. Per Matt round-8: "we won't be
// changing the behavior that it already has natively."
const MOBILE_HIDDEN_STATUSES = new Set(['Removed', 'Substituted']);
function isMobileVisible(w){
  if (!w) return false;
  if (MOBILE_HIDDEN_STATUSES.has(w.Status)) return false;
  if (Number(w.Quantity || 0) < 0) return false;
  return true;
}

// A WOLI is "done" on mobile when it reaches a terminal/installed state.
// In the NC mobile flow the tech marks lines Installed (not Completed) — the
// consumption automation fires on Installed — so Installed counts as done
// alongside the standard Completed/Closed terminal statuses.
const WOLI_DONE_STATUSES = new Set(['Installed', 'Completed', 'Closed']);
function isWoliDone(w){ return !!w && WOLI_DONE_STATUSES.has(w.Status); }

function woliProgress(woId){
  // Progress reflects only the lines a tech can actually act on.
  // Excluding Removed/Substituted/negative-qty keeps the percentage honest.
  const wolis = (ORG().query('WorkOrderLineItem', {}) || []).filter(w => w.WorkOrderId === woId && isMobileVisible(w));
  if(!wolis.length) return {pct:0, completed:0, total:0};
  const done = wolis.filter(isWoliDone).length;
  return { pct: Math.round((done / wolis.length) * 100), completed: done, total: wolis.length };
}

// ───────────────────────────────────────────────────────────────────
// Root component
// ───────────────────────────────────────────────────────────────────
function FieldServiceMobileApp({ routeRecordId, routeSobj }) {
  useOrg();
  useViewport();

  // Bottom-nav tab — local state, ephemeral.
  const [tab, setTab] = useState('schedule');
  // Drilled-in WO Id (when user taps an SA card from Schedule).
  const [woId, setWoId] = useState(null);
  // Currently-active SA Id (drives the SA action menu rows).
  const [activeSaId, setActiveSaId] = useState(null);
  // Actions drawer open/closed.
  const [actionsOpen, setActionsOpen] = useState(false);
  // Mobile WOLI-update flow / change-order flow overlays.
  const [woliFlowOpen, setWoliFlowOpen] = useState(false);
  const [woliFlowScopeId, setWoliFlowScopeId] = useState(null); // null = all open; or specific WOLI Id
  const [changeOrderFlowOpen, setChangeOrderFlowOpen] = useState(false);
  // T8.N — FS Mobile Quoting flow overlay
  const [createQuoteFlowOpen, setCreateQuoteFlowOpen] = useState(false);
  // §2.7 — Record Time (FRA) flow overlay
  const [recordTimeOpen, setRecordTimeOpen] = useState(false);
  // C11: Manage Inventory (InventoryTransferFlow) overlay
  const [inventoryTransferOpen, setInventoryTransferOpen] = useState(false);
  // C12: Request Time and Materials overlay
  const [timeMaterialsOpen, setTimeMaterialsOpen] = useState(false);
  // C13: Check-Out / Cannot-Complete screen
  const [checkOutOpen, setCheckOutOpen] = useState(false);
  // Check-In confirm screen (FSL actions launch a screen flow, even confirm-only).
  const [checkInOpen, setCheckInOpen] = useState(false);
  // Technician Notes — single-field edit screen for SA.Technician_Notes__c.
  const [techNotesOpen, setTechNotesOpen] = useState(false);
  // Consolidated "Update Work Order" routing screen + the new Update Time branch.
  const [updateWorkOpen, setUpdateWorkOpen] = useState(false);
  const [updateTimeOpen, setUpdateTimeOpen] = useState(false);
  // WI8 — consumable materials free-text capture (under "Update Work Order").
  const [materialsOpen, setMaterialsOpen] = useState(false);
  // WI8 — add replacement equipment from truck stock (go-back WOs).
  const [addPartOpen, setAddPartOpen] = useState(false);
  // §2.9 — SharinPix Form (App Extension) overlay; holds the chosen template id
  const [sharinpixTpl, setSharinpixTpl] = useState(null);
  // Form factor (phone ⇄ tablet) — toggle lives in the status bar.
  const formFactor = useFormFactor();

  // Route reactivity — viewport-aware routing per Matt round-7 feedback.
  // The mobile app must respond to navigation events (e.g., a notification
  // click) without forcing the user back to desktop. We use the runtime's
  // useRoute() hook so any hash change updates the mobile UI:
  //   • #/o/WorkOrder/<id>        → open the WO record screen
  //   • #/o/ServiceAppointment/<id> → resolve SA → WO + activeSaId, open WO
  //   • other types               → tracked in routeFallback state, shown
  //                                 inside the mobile shell with an
  //                                 "open in desktop" affordance
  const route = useRoute();
  const [routeFallback, setRouteFallback] = useState(null); // {sobj, id} or null
  // SA detail surface launched from the WO's Service Appointment card.
  const [saDetailId, setSaDetailId] = useState(null);
  useEffect(() => {
    if (route.type === 'record') {
      if (route.sobj === 'WorkOrder' && route.id) {
        setWoId(route.id);
        setActiveSaId(null);
        setTab('schedule');
        setRouteFallback(null);
      } else if (route.sobj === 'ServiceAppointment' && route.id) {
        const sa = ORG().get('ServiceAppointment', route.id);
        if (sa && sa.WorkOrderId) {
          setWoId(sa.WorkOrderId);
          setActiveSaId(sa.Id);
          setTab('schedule');
          setRouteFallback(null);
        } else {
          setRouteFallback({sobj: route.sobj, id: route.id});
        }
      } else {
        // Record type without a mobile screen — show a fallback inside
        // the shell rather than silently failing or dumping the user
        // back to desktop.
        setRouteFallback({sobj: route.sobj, id: route.id});
      }
    } else if (route.type === 'list' || route.type === 'home') {
      // Going back to home / a list view in mobile mode should clear the
      // drilled-in WO so the Schedule tab is the default landing surface.
      setRouteFallback(null);
    }
  }, [route.type, route.sobj, route.id]);

  // Honor a deep-link from desktop — if the user toggled to mobile mode
  // while on a WO record page, jump straight to the WO record screen.
  useEffect(() => {
    if (routeSobj === 'WorkOrder' && routeRecordId && !woId) {
      setWoId(routeRecordId);
      setTab('schedule');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSobj, routeRecordId]);

  // Bottom-nav handler — Inventory / Notifications / Profile clear the
  // drilled-in WO so the user sees the bare tab, not the WO under it.
  function switchTab(t){
    setTab(t);
    if(t !== 'schedule'){
      setWoId(null);
      setActiveSaId(null);
      setActionsOpen(false);
    }
  }

  // Build the bottom nav. Same regardless of tab.
  const bottomNav = (
    <Fragment>
      <button className={'ms-tab'+(tab==='schedule'?' active':'')} onClick={()=>switchTab('schedule')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
          </svg>
        </span>
        Schedule
      </button>
      <button className={'ms-tab'+(tab==='inventory'?' active':'')} onClick={()=>switchTab('inventory')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="4" width="4" height="16"/><rect x="9" y="4" width="2" height="16"/><rect x="13" y="4" width="4" height="16"/><rect x="19" y="4" width="2" height="16"/>
          </svg>
        </span>
        Inventory
      </button>
      <button className={'ms-tab'+(tab==='notifications'?' active':'')} onClick={()=>switchTab('notifications')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 22c1.1 0 2-.9 2-2h-4a2 2 0 002 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4a1.5 1.5 0 00-3 0v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/>
          </svg>
        </span>
        Notifications
      </button>
      <button className={'ms-tab'+(tab==='profile'?' active':'')} onClick={()=>switchTab('profile')}>
        <span className="ms-tab-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
          </svg>
        </span>
        Profile
      </button>
    </Fragment>
  );

  // Body — branches on tab + drilled-in WO + route fallback.
  let body;
  if (routeFallback && tab === 'schedule') {
    body = <RouteFallbackScreen target={routeFallback}
                                 onBackToSchedule={()=>{
                                   setRouteFallback(null);
                                   setWoId(null);
                                   setActiveSaId(null);
                                   navigate('#/one/');
                                 }} />;
  } else if (tab === 'schedule') {
    if (woId) {
      body = <WORecordScreen woId={woId}
                              activeSaId={activeSaId}
                              onBack={()=>{ setWoId(null); setActiveSaId(null); navigate('#/one/'); }}
                              onOpenActions={(saId)=>{ if(saId) setActiveSaId(saId); setActionsOpen(true); }}
                              onOpenWoliFlow={(scopeId)=>{ setWoliFlowScopeId(scopeId||null); setWoliFlowOpen(true); }}
                              onOpenSaDetail={(saId)=>setSaDetailId(saId)} />;
    } else {
      // Navigate to the SA route (not the bare WO route) when a card carries an
      // appointment: the WorkOrder route handler clears activeSaId, which would
      // drop the tapped SA and fall back to sas[0]. The ServiceAppointment route
      // handler sets BOTH woId and activeSaId, preserving which appointment was
      // tapped. Bare WO nav (no SA) still falls back to the WO route.
      body = <ScheduleHome onOpenWo={(wId, saId)=>{ setWoId(wId); setActiveSaId(saId); navigate(saId ? '#/o/ServiceAppointment/'+saId : '#/o/WorkOrder/'+wId); }} />;
    }
  } else if (tab === 'inventory') {
    body = <InventoryTab/>;
  } else if (tab === 'notifications') {
    body = <NotificationsTab/>;
  } else if (tab === 'profile') {
    body = <ProfileTab/>;
  }

  // Phone ⇄ tablet segmented toggle rendered in the MobileShell status bar.
  const ffToggle = (
    <Fragment>
      <span onClick={()=>setFormFactor('phone')} title="Phone form factor"
            style={{cursor:'pointer', opacity: formFactor==='phone'?1:.45, display:'inline-flex', verticalAlign:'middle'}}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="11" y1="18" x2="13" y2="18"/></svg>
      </span>
      <span onClick={()=>setFormFactor('tablet')} title="Tablet form factor"
            style={{cursor:'pointer', opacity: formFactor==='tablet'?1:.45, display:'inline-flex', verticalAlign:'middle'}}>
        <svg width="15" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="17" y1="12" x2="17.5" y2="12"/></svg>
      </span>
      <span title="battery">92%</span>
    </Fragment>
  );

  return (
    <MobileShell bottomNav={bottomNav} statusBarRight={ffToggle}>
      {/* Tablet form factor widens the device frame; screens reflow inside. */}
      {formFactor === 'tablet' && (
        <style>{'.ms-frame{width:852px !important;} .ms-stage{padding:16px 0;}'}</style>
      )}
      {body}
      {actionsOpen && (
        <ActionsDrawer
          woId={woId}
          saId={activeSaId}
          onClose={()=>setActionsOpen(false)}
          onOpenWoliFlow={(scopeId)=>{ setActionsOpen(false); setWoliFlowScopeId(scopeId||null); setWoliFlowOpen(true); }}
          onOpenChangeOrder={()=>{ setActionsOpen(false); setChangeOrderFlowOpen(true); }}
          onOpenCreateQuote={()=>{ setActionsOpen(false); setCreateQuoteFlowOpen(true); }}
          onOpenRecordTime={()=>{ setActionsOpen(false); setRecordTimeOpen(true); }}
          onOpenInventoryTransfer={()=>{ setActionsOpen(false); setInventoryTransferOpen(true); }}
          onOpenTimeMaterials={()=>{ setActionsOpen(false); setTimeMaterialsOpen(true); }}
          onOpenCheckOut={()=>{ setActionsOpen(false); setCheckOutOpen(true); }}
          onOpenCheckIn={()=>{ setActionsOpen(false); setCheckInOpen(true); }}
          onOpenTechNotes={()=>{ setActionsOpen(false); setTechNotesOpen(true); }}
          onOpenUpdateWork={()=>{ setActionsOpen(false); setUpdateWorkOpen(true); }}
          onOpenAddPart={()=>{ setActionsOpen(false); setAddPartOpen(true); }}
          onOpenSharinPix={()=>{ setActionsOpen(false); setSharinpixTpl('__picker__'); }} />
      )}
      {woliFlowOpen && resolveComponent('MobileUpdateWoliFlow') &&
        React.createElement(resolveComponent('MobileUpdateWoliFlow'), {
          woId, woliId: woliFlowScopeId,
          onClose: ()=>{ setWoliFlowOpen(false); setWoliFlowScopeId(null); },
        })}
      {changeOrderFlowOpen && resolveComponent('MobileChangeOrderRequest') &&
        React.createElement(resolveComponent('MobileChangeOrderRequest'), {
          woId,
          onClose: ()=>setChangeOrderFlowOpen(false),
        })}
      {createQuoteFlowOpen && resolveComponent('MobileCreateQuoteFlow') &&
        React.createElement(resolveComponent('MobileCreateQuoteFlow'), {
          woId,
          onClose: ()=>setCreateQuoteFlowOpen(false),
        })}
      {inventoryTransferOpen && resolveComponent('InventoryTransferFlow') &&
        React.createElement(resolveComponent('InventoryTransferFlow'), {
          woId,
          onClose: ()=>setInventoryTransferOpen(false),
        })}
      {timeMaterialsOpen && (
        <TimeMaterialsModal woId={woId} onClose={()=>setTimeMaterialsOpen(false)} />
      )}
      {checkOutOpen && (
        <CheckOutScreen sa={activeSaId ? ORG().get('ServiceAppointment', activeSaId) : null}
                        wo={woId ? ORG().get('WorkOrder', woId) : null}
                        onClose={()=>setCheckOutOpen(false)} />
      )}
      {checkInOpen && (
        <CheckInScreen sa={activeSaId ? ORG().get('ServiceAppointment', activeSaId) : null}
                       wo={woId ? ORG().get('WorkOrder', woId) : null}
                       onClose={()=>setCheckInOpen(false)} />
      )}
      {techNotesOpen && (
        <TechNotesScreen sa={activeSaId ? ORG().get('ServiceAppointment', activeSaId) : null}
                         onClose={()=>setTechNotesOpen(false)} />
      )}
      {updateWorkOpen && (
        <UpdateWorkRoutingScreen sa={activeSaId ? ORG().get('ServiceAppointment', activeSaId) : null}
                         onClose={()=>setUpdateWorkOpen(false)}
                         onPick={(branch)=>{
                           setUpdateWorkOpen(false);
                           if(branch==='notes') setTechNotesOpen(true);
                           else if(branch==='time') setUpdateTimeOpen(true);
                           else if(branch==='woli'){ setWoliFlowScopeId(null); setWoliFlowOpen(true); }
                           else if(branch==='materials') setMaterialsOpen(true);
                         }} />
      )}
      {updateTimeOpen && (
        <UpdateTimeScreen sa={activeSaId ? ORG().get('ServiceAppointment', activeSaId) : null}
                         onClose={()=>setUpdateTimeOpen(false)} />
      )}
      {recordTimeOpen && resolveComponent('RecordTimeFlow') &&
        React.createElement(resolveComponent('RecordTimeFlow'), {
          saId: activeSaId, woId,
          onClose: ()=>setRecordTimeOpen(false),
        })}
      {materialsOpen && resolveComponent('MobileUpdateMaterialsFlow') &&
        React.createElement(resolveComponent('MobileUpdateMaterialsFlow'), {
          saId: activeSaId, woId,
          onClose: ()=>setMaterialsOpen(false),
        })}
      {addPartOpen && resolveComponent('AddPartFromTruckFlow') &&
        React.createElement(resolveComponent('AddPartFromTruckFlow'), {
          woId,
          onClose: ()=>setAddPartOpen(false),
        })}
      {sharinpixTpl && (()=>{
        // §2.9 — single action opens the form picker; the picker launches the chosen form's fill UI.
        const Picker = resolveComponent('SharinPixFormPicker');
        if(!Picker) return null;
        return React.createElement(Picker, {
          sobj: activeSaId? 'ServiceAppointment':'WorkOrder',
          parentId: activeSaId || woId,
          onClose: ()=>setSharinpixTpl(null),
        });
      })()}
      {saDetailId && (
        <SADetailScreen saId={saDetailId} onBack={()=>setSaDetailId(null)} />
      )}
    </MobileShell>
  );
}

// ───────────────────────────────────────────────────────────────────
// Schedule home
// ───────────────────────────────────────────────────────────────────
function ScheduleHome({ onOpenWo }){
  useOrg();
  const ff = useFormFactor();
  // Backported FSL Mobile calendar (Bobby 2026-07-09): the calendar icon in the
  // orange header spawns a corner-widget date picker; the picked day is the single
  // source of truth for what the Schedule view displays and reads from.
  const [selDate, setSelDate] = useState(() => { const d = new Date(); d.setHours(0,0,0,0); return d; });
  const [calOpen, setCalOpen] = useState(false);
  const sas = apptsForDate(selDate);
  const sr  = activeServiceResource();
  const dayLabel = fmtDay(selDate);
  const today0 = (() => { const d = new Date(); d.setHours(0,0,0,0); return d; })();
  const isToday = selDate.getTime() === today0.getTime();

  // Orange band header. The calendar icon opens a corner-widget date picker (one
  // widget for phone + tablet, not a full-screen takeover) and highlights when the
  // selected day is not today.
  const header = (
    <div style={{background: SFS_ORANGE, color:'#fff', padding:'16px 20px 18px', display:'flex', alignItems:'center', justifyContent:'space-between'}}>
      <div style={{fontSize:18, fontWeight:500}}>Schedule</div>
      <button onClick={()=>setCalOpen(o=>!o)} aria-label="Pick a date"
        style={{background: isToday ? 'transparent' : 'rgba(255,255,255,.24)', border:'none', color:'#fff', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', width:34, height:34, borderRadius:8, padding:0}}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
      </button>
    </div>
  );

  return (
    <div style={{display:'flex', flexDirection:'column', position:'relative'}}>
      {header}
      {calOpen && <FsCalendarSheet selDate={selDate} onPick={setSelDate} onClose={()=>setCalOpen(false)} />}
      {/* Static map placeholder. Future: interactive map per docs/feedback/mobile-simulator-todo.md §Schedule home */}
      <div style={{height:120, background:'linear-gradient(135deg, #cfe2ff 0%, #f3e5b8 100%)', position:'relative', overflow:'hidden'}}>
        <div style={{position:'absolute', inset:0, backgroundImage:'radial-gradient(circle at 30% 50%, rgba(255,255,255,.3) 0%, transparent 25%)'}} />
        <div style={{position:'absolute', top:14, left:40, fontSize:11, color:'#666'}}>CALIFORNIA</div>
        <div style={{position:'absolute', top:34, left:120, fontSize:11, color:'#16325c'}}>Las Vegas</div>
        <div style={{position:'absolute', top:60, left:50, fontSize:11, color:'#666'}}>Los Angeles</div>
        <div style={{position:'absolute', top:80, left:130, fontSize:11, color:'#16325c'}}>ARIZONA</div>
        {/* Blue map pin */}
        <div style={{position:'absolute', top:36, left:240, width:10, height:10, borderRadius:'50%', background:'#1b96ff', boxShadow:'0 0 0 2px #fff'}} />
        <div style={{position:'absolute', top:8, right:10, width:28, height:28, background:'#fff', borderRadius:3, display:'flex', alignItems:'center', justifyContent:'center', boxShadow:'0 1px 3px rgba(0,0,0,.2)'}}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#16325c" strokeWidth="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
        </div>
      </div>
      {/* Day label */}
      <div style={{padding:'14px 20px 8px', background:SFS_BG_SOFT, borderBottom:'1px solid '+SFS_DIVIDER}}>
        <div style={{fontSize:18, fontWeight:600, color:SFS_TEXT}}>{dayLabel}</div>
        <div style={{fontSize:13, color:'#444', marginTop:2}}>
          {sr
            ? `You have ${sas.length} Service Appointment${sas.length === 1 ? '' : 's'}`
            : `Active user is not a Service Resource — switch to a technician persona to see appointments.`}
        </div>
      </div>
      {/* SA card list */}
      {sas.length === 0 && sr && (
        <div style={{padding:32, textAlign:'center', color:SFS_MUTED, fontSize:13}}>
          There&#39;s nothing scheduled for {dayLabel}.
        </div>
      )}
      <div style={ff === 'tablet' ? {display:'grid', gridTemplateColumns:'1fr 1fr'} : undefined}>
        {sas.map(sa => <SaCard key={sa.Id} sa={sa} onOpenWo={onOpenWo}/>)}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Corner-widget calendar (backported, Bobby 2026-07-09). One widget for phone +
// tablet — anchored under the Schedule header, not a full-screen takeover. Today /
// Tomorrow shortcuts + a month grid with prev/next; picking a day re-scopes the
// Schedule view to that date. Backdrop click closes it.
// ───────────────────────────────────────────────────────────────────
function FsCalendarSheet({ selDate, onPick, onClose }){
  const today = (() => { const d = new Date(); d.setHours(0,0,0,0); return d; })();
  const [view, setView] = useState(() => new Date(selDate.getFullYear(), selDate.getMonth(), 1));
  const y = view.getFullYear(), m = view.getMonth();
  const startDow = new Date(y, m, 1).getDay();
  const dim = new Date(y, m+1, 0).getDate();
  const cells = [];
  for(let i=0;i<startDow;i++) cells.push(null);
  for(let d=1; d<=dim; d++) cells.push(new Date(y, m, d));
  while(cells.length % 7) cells.push(null);
  const same = (a,b) => a&&b && a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate();
  const pick = (d) => { const nd = new Date(d); nd.setHours(0,0,0,0); onPick(nd); onClose(); };
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate()+1);
  const navBtn = {width:26, height:26, borderRadius:6, border:'1px solid #dddbda', background:'#fff', color:'#1b96ff', cursor:'pointer', fontSize:16, lineHeight:'22px', padding:0};
  const chip = (label, onClick) => (
    <button onClick={onClick} style={{flex:1, padding:'8px 0', borderRadius:20, border:'1px solid '+SFS_DIVIDER, background:'#fff', color:SFS_TEXT, fontSize:13, fontWeight:600, cursor:'pointer'}}>{label}</button>
  );
  return (
    <Fragment>
      <div onClick={onClose} style={{position:'absolute', inset:0, zIndex:59}} />
      <div style={{position:'absolute', top:8, right:10, zIndex:60, width:'min(320px, 92%)', background:'#fff', border:'1px solid '+SFS_DIVIDER, borderRadius:12, boxShadow:'0 8px 28px rgba(0,0,0,.22)', padding:12}}>
        <div style={{display:'flex', gap:10, marginBottom:10}}>
          {chip('Today', ()=>pick(today))}
          {chip('Tomorrow', ()=>pick(tomorrow))}
        </div>
        <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:8}}>
          <div style={{fontSize:15, fontWeight:700, color:SFS_TEXT}}>{view.toLocaleDateString(undefined,{month:'long', year:'numeric'})}</div>
          <div style={{display:'flex', gap:6}}>
            <button onClick={()=>setView(new Date(y, m-1, 1))} style={navBtn} aria-label="Previous month">‹</button>
            <button onClick={()=>setView(new Date(y, m+1, 1))} style={navBtn} aria-label="Next month">›</button>
          </div>
        </div>
        <div style={{display:'grid', gridTemplateColumns:'repeat(7, 1fr)', gap:2, textAlign:'center'}}>
          {['S','M','T','W','T','F','S'].map((d,i)=><div key={'h'+i} style={{fontSize:10, color:SFS_MUTED, fontWeight:700, padding:'2px 0'}}>{d}</div>)}
          {cells.map((d,i)=>{
            if(!d) return <div key={'c'+i} />;
            const isSel = same(d, selDate), isTod = same(d, today);
            return (
              <button key={'c'+i} onClick={()=>pick(d)}
                style={{aspectRatio:'1', border:'none', borderRadius:'50%', cursor:'pointer', fontSize:13,
                  fontWeight:(isSel||isTod)?700:500,
                  background: isSel ? SFS_ORANGE : 'transparent',
                  color: isSel ? '#fff' : (isTod ? SFS_ORANGE : SFS_TEXT)}}>{d.getDate()}</button>
            );
          })}
        </div>
      </div>
    </Fragment>
  );
}

function SaCard({ sa, onOpenWo }){
  const wo = sa.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null;
  const isCompleted = sa.Status === 'Completed';
  return (
    <div style={{padding:'16px 20px', borderBottom:'1px solid '+SFS_DIVIDER, cursor:'pointer'}}
         onClick={()=> onOpenWo && wo && onOpenWo(wo.Id, sa.Id)}>
      <div style={{display:'flex', alignItems:'center', gap:10, marginBottom:8}}>
        <div style={{width:24, height:24, borderRadius:'50%', background: isCompleted ? '#3ba755' : '#fff', border: isCompleted ? 'none' : '2px solid #c8c6c6', display:'flex', alignItems:'center', justifyContent:'center'}}>
          {isCompleted && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3"><polyline points="20 6 9 17 4 12"/></svg>}
        </div>
        <div style={{fontSize:12, fontWeight:700, color:SFS_MUTED, letterSpacing:'.5px'}}>{fmtDayUpper(sa.SchedStartTime)}</div>
        <div style={{marginLeft:'auto', cursor:'pointer'}}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none" style={{color:SFS_MUTED}}><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg></div>
      </div>
      <div style={{fontSize:16, color:SFS_TEXT, marginBottom:4, fontWeight:500}}>{fmtTimeRange(sa.SchedStartTime, sa.SchedEndTime)}</div>
      <div style={{fontSize:22, fontWeight:600, color:SFS_TEXT, marginBottom:6}}>{sa.AppointmentNumber || ('SA-'+sa.Id.slice(-6))}</div>
      <div style={{fontSize:13, color:'#444', marginBottom:8}}>
        {sa.Status || 'Scheduled'} • {fmtDayUpper(sa.SchedStartTime)} {(() => { try { return new Date(sa.SchedStartTime).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}); } catch(_){ return ''; } })()} • {sa.SchedEndTime ? (() => { try { return new Date(sa.SchedEndTime).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}); } catch(_){ return ''; } })() : '—'}
      </div>
      <div style={{fontSize:13, color:'#444', lineHeight:1.4}}>
        {sa.Street ? `${sa.Street}, ` : ''}{sa.City || ''}{sa.State?`, ${sa.State}`:''} {sa.PostalCode || ''}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Work Order record screen
// ───────────────────────────────────────────────────────────────────
function WORecordScreen({ woId, activeSaId, onBack, onOpenActions, onOpenWoliFlow, onOpenSaDetail }){
  useOrg();
  const [woTab, setWoTab] = useState('overview');
  const [saMenuOpen, setSaMenuOpen] = useState(false);

  const wo = ORG().get('WorkOrder', woId);
  if(!wo){
    return (
      <div style={{padding:32}}>
        <button onClick={onBack} style={{background:'none', border:'none', color:SFS_LINK, cursor:'pointer', padding:0, fontSize:14}}>← Back</button>
        <div style={{marginTop:16, color:SFS_MUTED}}>Work Order not found.</div>
      </div>
    );
  }
  const owner = wo.OwnerId ? ORG().get('User', wo.OwnerId) : null;
  // SA(s) linked to this WO. Prefer the SA the tech actually launched from
  // (activeSaId) so downstream actions — SharinPix forms, Check In/Out —
  // reference the right appointment when a WO has follow-on clones.
  const sas = (ORG().query('ServiceAppointment', {}) || [])
    .filter(sa => sa.WorkOrderId === woId)
    // Scheduled appointments first (soonest SchedStartTime), unscheduled last — so the
    // primary SA and the WO Overview reflect the real scheduled appointment, not just the
    // lowest-indexed SA (which may be an unscheduled placeholder, e.g. WO-00003 → SA-00020
    // not SA-00004).
    .sort((a, b) => (a.SchedStartTime ? new Date(a.SchedStartTime).getTime() : Infinity)
                  - (b.SchedStartTime ? new Date(b.SchedStartTime).getTime() : Infinity));
  const primarySa = sas.find(s => s.Id === activeSaId) || sas[0];
  // Contact for the WO
  const contact = wo.ContactId ? ORG().get('Contact', wo.ContactId) : null;

  // Orange band
  const band = (
    <div style={{background:SFS_ORANGE, color:'#fff', padding:'14px 16px 0'}}>
      <div style={{display:'flex', alignItems:'center', gap:6, marginBottom:8}}>
        <button onClick={onBack} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', padding:'4px 4px 4px 0', display:'flex', alignItems:'center'}}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        {woTab === 'overview' && (
          <Fragment>
            <div style={{flex:1}}>
              <div style={{fontSize:11, opacity:.85, letterSpacing:'.8px'}}>WORK ORDER</div>
              <div style={{fontSize:26, fontWeight:600, marginTop:2}}>{wo.WorkOrderNumber || wo.Id.slice(-8)}</div>
              <div style={{fontSize:14, marginTop:6, opacity:.95}}>{wo.Subject || wo.Description || '—'}</div>
              <div style={{fontSize:13, marginTop:6, opacity:.9}}>{owner?.Name || ''} {owner ? '•' : ''} {wo.Status || ''}</div>
            </div>
          </Fragment>
        )}
        {woTab !== 'overview' && (
          <div style={{flex:1, fontSize:18, fontWeight:600}}>{wo.WorkOrderNumber || wo.Id.slice(-8)}</div>
        )}
      </div>
      {/* Tab bar */}
      <div style={{display:'flex', gap:24, marginTop:10}}>
        {['overview','coversheet','details','related'].map(t => (
          <button key={t}
                  onClick={()=>setWoTab(t)}
                  style={{background:'transparent', border:'none', color:'#fff', fontSize:13, fontWeight:600, letterSpacing:'.4px', textTransform:'uppercase', padding:'10px 0', cursor:'pointer', borderBottom: woTab===t ? '3px solid #fff' : '3px solid transparent'}}>
            {t === 'coversheet' ? 'COVER SHEET' : t.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );

  // Tab content
  let content;
  if(woTab === 'overview'){
    content = <WOOverview wo={wo} sas={sas} primarySa={primarySa} contact={contact} onOpenWoliFlow={onOpenWoliFlow} onOpenSaMenu={()=>setSaMenuOpen(true)}/>;
  } else if (woTab === 'coversheet') {
    content = <MobileCoverSheet wo={wo} />;
  } else if (woTab === 'details') {
    content = <MobileLayoutTab record={wo} sobj="WorkOrder" tabId="details" />;
  } else {
    content = <MobileLayoutTab record={wo} sobj="WorkOrder" tabId="related" />;
  }

  return (
    <div style={{display:'flex', flexDirection:'column', height:'100%', position:'relative'}}>
      {band}
      <div style={{flex:1, overflowY:'auto', minHeight:0, background:'#fff'}}>
        {content}
      </div>
      {/* Actions peek — pinned above the bottom navbar on every tab. Kept as a
          flex sibling of the scroll area (not position:sticky inside it) so it
          stays fixed even when a tab's content is shorter than the viewport
          (Cover Sheet / Details / Related). [Jun-13 review] */}
      <div style={{flexShrink:0, padding:'12px 20px', background:'rgba(255,255,255,.92)', borderTop:'1px solid '+SFS_DIVIDER, textAlign:'center', cursor:'pointer'}}
           onClick={()=> onOpenActions(primarySa && primarySa.Id)}>
        <div style={{display:'inline-flex', alignItems:'center', gap:6, color:SFS_LINK, fontSize:14, fontWeight:500}}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          Actions
        </div>
      </div>
      {saMenuOpen && primarySa && (
        <div onClick={()=>setSaMenuOpen(false)}
             style={{position:'absolute', inset:0, background:'rgba(0,0,0,0.35)', zIndex:50, display:'flex', flexDirection:'column', justifyContent:'flex-end'}}>
          <div onClick={e=>e.stopPropagation()} style={{background:'#fff', borderTopLeftRadius:14, borderTopRightRadius:14, padding:'16px 20px 24px'}}>
            <div style={{display:'flex', alignItems:'center', marginBottom:6}}>
              <div>
                <div style={{fontSize:16, fontWeight:700, color:SFS_TEXT}}>Service Appointment</div>
                <div style={{fontSize:13, color:SFS_MUTED, marginTop:2}}>{primarySa.AppointmentNumber || primarySa.Id.slice(-6)}</div>
              </div>
              <button onClick={()=>setSaMenuOpen(false)} style={{marginLeft:'auto', background:'none', border:'none', fontSize:22, lineHeight:1, color:SFS_MUTED, cursor:'pointer'}}>×</button>
            </div>
            <div onClick={()=>{ setSaMenuOpen(false); onOpenSaDetail && onOpenSaDetail(primarySa.Id); }}
                 style={{padding:'15px 0', fontSize:15, color:SFS_TEXT, cursor:'pointer', borderTop:'1px solid '+SFS_DIVIDER}}>View Detail</div>
            <div onClick={()=>{ setSaMenuOpen(false); pushToast({msg:'Open in Salesforce — placeholder in this POC.', kind:'info'}); }}
                 style={{padding:'15px 0', fontSize:15, color:SFS_TEXT, cursor:'pointer', borderTop:'1px solid '+SFS_DIVIDER}}>Open in Salesforce</div>
          </div>
        </div>
      )}
    </div>
  );
}

// Route-fallback screen — when a notification (or any nav event) points
// at a record type the mobile app doesn't render natively, show this
// screen inside the phone shell. The user can either bounce back to
// the Schedule home, or explicitly opt to view it in desktop. Per Matt
// round-7 feedback, we do NOT auto-flip the viewport — staying in the
// current mode is the default.
function RouteFallbackScreen({ target, onBackToSchedule }){
  useOrg();
  const rec = target ? ORG().get(target.sobj, target.id) : null;
  const label = rec
    ? (rec.Name || rec.Subject || rec.AppointmentNumber || rec.WorkOrderNumber || target.id)
    : target?.id;
  return (
    <div style={{display:'flex', flexDirection:'column', height:'100%'}}>
      <div style={{background:SFS_ORANGE, color:'#fff', padding:'14px 20px'}}>
        <div style={{fontSize:11, opacity:.85, letterSpacing:'.8px'}}>{(target?.sobj || '').toUpperCase()}</div>
        <div style={{fontSize:18, fontWeight:600, marginTop:4}}>{label}</div>
      </div>
      <div style={{padding:'32px 24px', textAlign:'center', flex:1}}>
        <div style={{fontSize:14, fontWeight:600, color:SFS_TEXT, marginBottom:10}}>
          No mobile view for this record.
        </div>
        <div style={{fontSize:13, color:SFS_MUTED, lineHeight:1.5, marginBottom:24}}>
          The Field Service mobile app supports Work Order and Service Appointment records. Other record types open in the desktop experience.
        </div>
        <button onClick={onBackToSchedule}
                style={{padding:'10px 18px', border:'1px solid '+SFS_LINK, background:'#fff', color:SFS_LINK, borderRadius:4, cursor:'pointer', fontSize:14, fontFamily:'inherit', marginRight:10}}>
          Back to Schedule
        </button>
        <button onClick={()=>{
                  try { window.POC_VIEWPORT && window.POC_VIEWPORT.set('desktop'); } catch(_) {}
                }}
                style={{padding:'10px 18px', border:'none', background:SFS_LINK, color:'#fff', borderRadius:4, cursor:'pointer', fontSize:14, fontFamily:'inherit'}}>
          Open in Desktop
        </button>
      </div>
    </div>
  );
}

function EmptyTab({ name, note }){
  return (
    <div style={{padding:'40px 24px', textAlign:'center'}}>
      <div style={{fontSize:14, fontWeight:600, color:SFS_TEXT, marginBottom:10}}>{name}</div>
      <div style={{fontSize:12, color:SFS_MUTED, lineHeight:1.5}}>Not built in T8.L round 7. {note}</div>
    </div>
  );
}

// Jun-12 review (Bobby): mobile WO record gets Cover Sheet / Details / Related
// tabs (Work Plans removed). Cover Sheet shows job identity + a read-only
// Floor Plan options view; Details surfaces key WO fields + the SharePoint
// folder link; Related lists line items, permits, and completed forms.
function MobileDetailRow({ k, v }){
  return (
    <div style={{display:'flex', justifyContent:'space-between', gap:12, padding:'9px 0', borderTop:'1px solid '+SFS_DIVIDER, fontSize:13}}>
      <span style={{color:SFS_MUTED}}>{k}</span>
      <span style={{color:SFS_TEXT, fontWeight:500, textAlign:'right'}}>{v}</span>
    </div>
  );
}

// Jun-15 — the mobile Cover Sheet / Details / Related tabs render the SAME
// blocks as the desktop Work Order layout (true parity) via the shared layout
// renderers (SectionGrid read-mode + RelatedList), forced to a single column
// on the phone frame by the .ms-record-detail CSS scope. This keeps the mobile
// surface in lockstep with the main Work Order layout automatically.
function MobileLayoutTab({ record, sobj = 'WorkOrder', tabId, wo }){
  useOrg();
  // Back-compat: older callers passed `wo`; new callers pass `record`+`sobj`.
  const rec = record || wo;
  const layout = (typeof LAYOUTS === 'function' && LAYOUTS()) ? LAYOUTS()[sobj] : null;
  const tab = layout && (layout.tabs || []).find(t => t.id === tabId);
  if(!tab){
    return <div style={{padding:20, fontSize:13, color:SFS_MUTED}}>No layout available for this tab.</div>;
  }
  const scope = { record: rec };
  const blocks = (tabBlocks(tab) || []).filter(b => !(b && b.showIf && !evalExpr(b.showIf, scope)));
  const out = [];
  let group = [];
  const flush = () => {
    if(!group.length) return;
    const secs = group; group = [];
    out.push(
      <div className="detail-sections" key={'secs'+out.length}>
        {secs.map((b,j) => <SectionGrid key={j} sobj={sobj} record={rec} section={b} scope={scope} editCtx={{editing:false, readOnly:true}} grouped/>)}
      </div>
    );
  };
  blocks.forEach((b,i) => {
    if(b.type === 'section'){ group.push(b); return; }
    flush();
    if(b.type === 'relatedList'){
      out.push(<RelatedList key={'rl'+i} sobj={sobj} record={rec} def={b} scope={scope} customActions={{}}/>);
    } else if(b.type === 'component'){
      out.push(<ComponentSlot key={'cs'+i} name={b.component} props={{record:rec, sobj, id:rec.Id}}/>);
    }
  });
  flush();
  const hasSection = blocks.some(b => b.type === 'section');
  return (
    <div className="ms-record-detail" style={{padding:12}}>
      {hasSection ? <div className="record-detail">{out}</div> : out}
    </div>
  );
}

// Jun-15 — Service Appointment detail surface, opened from the WO's Service
// Appointment card ("... -> View Detail"). Renders the SA's desktop Details +
// Related tabs (no Feed) via the shared layout renderer. Mirrors the FSL mobile
// app, where the SA opens as its own surface while Schedule still lands on the WO.
function SADetailScreen({ saId, onBack }){
  useOrg();
  const [saTab, setSaTab] = useState('details');
  const sa = ORG().get('ServiceAppointment', saId);
  const backBtn = (
    <button onClick={onBack} style={{background:'transparent', border:'none', color:'#fff', cursor:'pointer', padding:'4px 4px 4px 0', display:'flex', alignItems:'center'}}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
    </button>
  );
  if(!sa){
    return (
      <div style={{position:'absolute', inset:0, background:'#fff', display:'flex', flexDirection:'column', zIndex:45}}>
        <div style={{background:SFS_ORANGE, color:'#fff', padding:'14px 16px', display:'flex', alignItems:'center', gap:8}}>{backBtn}<div style={{flex:1, fontSize:16, fontWeight:600}}>Service Appointment</div></div>
        <div style={{padding:24, color:SFS_MUTED}}>Service Appointment not found.</div>
      </div>
    );
  }
  return (
    <div style={{position:'absolute', inset:0, background:'#fff', display:'flex', flexDirection:'column', zIndex:45}}>
      <div style={{background:SFS_ORANGE, color:'#fff', padding:'14px 16px 0'}}>
        <div style={{display:'flex', alignItems:'center', gap:6, marginBottom:8}}>
          {backBtn}
          <div style={{flex:1}}>
            <div style={{fontSize:11, opacity:.85, letterSpacing:'.8px'}}>SERVICE APPOINTMENT</div>
            <div style={{fontSize:22, fontWeight:600, marginTop:2}}>{sa.AppointmentNumber || sa.Id.slice(-6)}</div>
            <div style={{fontSize:13, marginTop:4, opacity:.95}}>{sa.Subject ? sa.Subject + ' • ' : ''}{sa.Status || ''}</div>
          </div>
        </div>
        <div style={{display:'flex', gap:24, marginTop:10}}>
          {['details','related'].map(t => (
            <button key={t} onClick={()=>setSaTab(t)}
                    style={{background:'transparent', border:'none', color:'#fff', fontSize:13, fontWeight:600, letterSpacing:'.4px', textTransform:'uppercase', padding:'10px 0', cursor:'pointer', borderBottom: saTab===t ? '3px solid #fff' : '3px solid transparent'}}>
              {t.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div style={{flex:1, overflowY:'auto', minHeight:0, background:'#fff'}}>
        <MobileLayoutTab record={sa} sobj="ServiceAppointment" tabId={saTab} />
      </div>
    </div>
  );
}

// Jun-15 — dedicated mobile Cover Sheet. Crews on a Layout / Rough-In
// appointment work primarily from MATERIALS (Trim handles equipment), so this
// surfaces job identity plus a read-only, category-grouped Bill of Materials
// that mirrors the paper cover sheet — instead of the desktop related-list
// tables. Read live from the WO -> OFP -> Floor Plan -> Floor_Plan_Product__c
// chain (same sources as the desktop CoverSheetFlow).
const MCS_CAT_ORDER = ['Equipment', 'Strip Heat', 'Thermostat', 'Supplies', 'Accessory', 'Fan', 'Labor', 'Permit', 'Note'];

// Version switch (foundation for Tweaks > Component Versions > FSL Cover Sheet).
// localStorage 'poc:tweak:fslCoverSheet' = 'v1' (original, materials-only backup)
// or 'v2' (enhanced: full job identity + same BOM text layout + notes). Default v2.
function fslCoverSheetVersion(){
  try { return localStorage.getItem('poc:tweak:fslCoverSheet') || 'v2'; } catch(_) { return 'v2'; }
}
function MobileCoverSheet({ wo }){
  return useTweak('poc:tweak:fslCoverSheet', 'v2') === 'v1'
    ? <MobileCoverSheetV1 wo={wo} />
    : <MobileCoverSheetV2 wo={wo} />;
}

// ── V1 (BACKUP) — the original materials-first cover sheet Bobby approved. ──
function MobileCoverSheetV1({ wo }){
  useOrg();
  if(!wo) return <div style={{padding:20, fontSize:13, color:SFS_MUTED}}>No work order.</div>;
  const ofp = wo.Opportunity_Floor_Plan__c ? ORG().get('Opportunity_Floor_Plan__c', wo.Opportunity_Floor_Plan__c) : null;
  const acc = wo.AccountId ? ORG().get('Account', wo.AccountId) : null;
  const fp  = wo.Floor_Plan__c ? ORG().get('Floor_Plan__c', wo.Floor_Plan__c) : null;

  const addr = [wo.Street, [wo.City, wo.State].filter(Boolean).join(', '), wo.PostalCode].filter(Boolean).join(' · ');

  // Bill of Materials off the Floor Plan, grouped by category.
  const bom = (fp && fp.Id)
    ? (ORG().query('Floor_Plan_Product__c', {}) || []).filter(l => l.Floor_Plan__c === fp.Id)
    : [];
  const byCat = {};
  bom.forEach(l => { const c = l.Category__c || 'Other'; (byCat[c] = byCat[c] || []).push(l); });
  const cats = [
    ...MCS_CAT_ORDER.filter(c => byCat[c]),
    ...Object.keys(byCat).filter(c => !MCS_CAT_ORDER.includes(c)),
  ];

  const idRow = (k, v) => (v == null || v === '') ? null : <MobileDetailRow k={k} v={v} />;

  return (
    <div style={{padding:'4px 0 24px'}}>
      {/* Job Identity */}
      <div style={{padding:'14px 20px'}}>
        <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px', marginBottom:6}}>JOB IDENTITY</div>
        {idRow('Builder', acc && acc.Name)}
        {idRow('Work Order Number', wo.WorkOrderNumber)}
        {idRow('Job Number', wo.Job_Number__c)}
        {idRow('Plan #', (fp && fp.Name) || (ofp && ofp.Plan_Number__c))}
        {idRow('Job Location', addr)}
        {idRow('System Size', (ofp && ofp.System_Size__c != null) ? (ofp.System_Size__c + ' Ton') : null)}
        {idRow('Square Feet', (ofp && ofp.Square_Footage__c != null) ? ofp.Square_Footage__c.toLocaleString() : null)}
        {idRow('Supplies', ofp && ofp.Supply_Count__c)}
        {idRow('Returns', ofp && ofp.Return_Count__c)}
        {idRow('Permit Status', wo.Permit_Status__c)}
      </div>

      {/* Bill of Materials — category-grouped, read-only */}
      <div style={{padding:'8px 20px 0'}}>
        <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px', marginBottom:6}}>BILL OF MATERIALS</div>
        {bom.length === 0 && (
          <div style={{fontSize:13, color:SFS_MUTED, fontStyle:'italic', padding:'8px 0'}}>No materials on this plan yet.</div>
        )}
        {cats.map(cat => (
          <div key={cat} style={{marginBottom:12}}>
            <div style={{display:'flex', alignItems:'center', gap:8, margin:'10px 0 2px'}}>
              <span style={{fontSize:12, fontWeight:700, color:SFS_TEXT}}>{cat}</span>
              <span style={{fontSize:11, color:SFS_MUTED}}>({byCat[cat].length})</span>
            </div>
            {byCat[cat].map(l => {
              const prod = l.Product__c ? ORG().get('Product2', l.Product__c) : null;
              return (
                <div key={l.Id} style={{display:'flex', justifyContent:'space-between', gap:12, padding:'7px 0', borderTop:'1px solid '+SFS_DIVIDER, fontSize:13}}>
                  <div style={{flex:1, color:SFS_TEXT}}>
                    <div>{l.Name}</div>
                    {prod && prod.ProductCode ? <div style={{fontSize:11, color:SFS_MUTED, marginTop:2}}>{prod.ProductCode}</div> : null}
                  </div>
                  <div style={{color:SFS_TEXT, fontWeight:600, whiteSpace:'nowrap'}}>× {l.Quantity__c == null ? 1 : l.Quantity__c}</div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── V2 (current) — full desktop cover-sheet field set up top, the same BOM
// text layout in the middle (kept as-is per Bobby), and the WO's rolled-up
// notes at the bottom. ──
function MobileCoverSheetV2({ wo }){
  useOrg();
  if(!wo) return <div style={{padding:20, fontSize:13, color:SFS_MUTED}}>No work order.</div>;
  const ofp = wo.Opportunity_Floor_Plan__c ? ORG().get('Opportunity_Floor_Plan__c', wo.Opportunity_Floor_Plan__c) : null;
  const acc = wo.AccountId ? ORG().get('Account', wo.AccountId) : null;
  const fp  = wo.Floor_Plan__c ? ORG().get('Floor_Plan__c', wo.Floor_Plan__c) : null;
  const wt  = wo.WorkTypeId ? ORG().get('WorkType', wo.WorkTypeId) : null;
  const con = wo.ContactId ? ORG().get('Contact', wo.ContactId) : null;
  const proj = wo.Project__c ? ORG().get('PMT_Project__c', wo.Project__c) : null;

  const addr = [wo.Street, [wo.City, wo.State].filter(Boolean).join(', '), wo.PostalCode].filter(Boolean).join(' · ');

  const conName = con && (con.Name || `${con.FirstName||''} ${con.LastName||''}`.trim());

  // FSL fidelity: the Cover Sheet tab is a plain field-by-field detail layout —
  // FSL can only list fields in order (no custom "section" styling). Scalars at
  // the top, then the RT-flow text blocks (System Options / Project Options /
  // Equipment / Permits — what used to be the grouped Bill of Materials), then
  // notes last. Long-text fields render stacked with line breaks preserved,
  // matching how FSL shows a LongTextArea. Empty fields are hidden.
  const row = (label, value, multiline) => {
    const empty = value == null || value === '' || (typeof value === 'string' && !value.trim());
    // FSL detail layouts do NOT dynamically hide empty fields — always render the
    // field (label + value); when empty, the value area just shows blank under
    // its header. Matches how a real FSL Details tab presents an unset field.
    return (
      <div style={{padding:'10px 0', borderTop:'1px solid '+SFS_DIVIDER}}>
        <div style={{fontSize:12, color:SFS_MUTED, marginBottom:3}}>{label}</div>
        <div style={{fontSize:14, color: empty ? SFS_MUTED : SFS_TEXT, fontWeight:500, whiteSpace: multiline ? 'pre-wrap' : 'normal', lineHeight: multiline ? 1.45 : 1.3, minHeight: 16}}>{empty ? '' : value}</div>
      </div>
    );
  };

  return (
    <div style={{padding:'4px 20px 24px'}}>
      {/* Job identity — scalar fields, one per row */}
      {row('Builder', acc && acc.Name)}
      {row('Work Order Number', wo.WorkOrderNumber)}
      {row('Job Number', wo.Job_Number__c)}
      {row('Project', proj && proj.Name)}
      {row('Plan #', (fp && fp.Name) || (ofp && ofp.Plan_Number__c))}
      {row('Square Feet', (ofp && ofp.Square_Footage__c != null) ? ofp.Square_Footage__c.toLocaleString() : null)}
      {row('Lot #', wo.Lot_Number__c || (acc && acc.Lot_Number__c))}
      {row('Address', addr)}
      {row('Geolocation', (() => { const g = wo.Geolocation__c || (acc && acc.Geolocation__c); return (g && g.latitude != null) ? `${g.latitude}, ${g.longitude}` : null; })())}
      {row('Subdivision', acc && acc.Subdivision__c)}
      {row('County', wo.County__c || (acc && acc.County__c))}
      {row('Work Type', wt && wt.Name)}
      {row('Department', wo.Department__c)}
      {row('System Size', (ofp && ofp.System_Size__c != null) ? (ofp.System_Size__c + ' Ton') : null)}
      {row('Status', wo.Status)}

      {/* RT-flow text blocks (replace the old grouped Bill of Materials).
          Equipment first (above System Options) per Bobby/Matt. */}
      {row('Equipment', wo.Equipment_Text__c, true)}
      {row('System Options', wo.System_Options_Text__c, true)}
      {row('Project Options', wo.Project_Options_Text__c, true)}
      {row('Permits', wo.Permits_Text__c, true)}

      {/* T2-7: phase completions — SEPARATE "Completed On" + "Completed By" rows per
          phase, mirroring the desktop Work Order Cover Sheet tab's Phases section
          (same 7 phases). row() never hides empty fields (no conditional visibility,
          per Bobby). Stamped onto the WO by wo-rollups.jsx when a phase SA completes. */}
      {[
        ['Layout','Layout'], ['Installation','Rough-In'], ['Gas_Piping','Gas Piping'],
        ['PVC','PVC / Line Set'], ['Low_Volt','Low Volt'], ['Trim','Trim'],
        ['HWT','HWT'], ['Fire_Off','Fire Off'], ['Start_Up','Start Up / Calibration'],
      ].map(([key, label]) => {
        const on = wo[key + '_Completed_On__c'];
        const byId = wo[key + '_Completed_By__c'];
        let by = null;
        if (byId) { try { by = ORG().get('ServiceResource', byId)?.Name || byId; } catch(_) { by = byId; } }
        return (
          <React.Fragment key={key}>
            {row(label + ' Completed On', on ? new Date(on).toLocaleDateString() : '')}
            {row(label + ' Completed By', by || '')}
          </React.Fragment>
        );
      })}

      {/* Notes — last. T2-7: three SEPARATE WO-level sections (Bobby 6/26 — do not
          mix office + technician notes): WO internal, then crew (back office → crew),
          then technician. Crew/Tech are the WO rollups across all appointments. */}
      {row('Work Order Internal Notes', (wo.Notes__c || '').trim(), true)}
      {row('Crew Notes', (wo.Crew_Notes__c || '').trim(), true)}
      {row('Technician Notes', (wo.Technician_Notes__c || '').trim(), true)}
    </div>
  );
}

function WOOverview({ wo, sas, primarySa, contact, onOpenWoliFlow, onOpenSaMenu }){
  // T8.M Item H — apply mobile visibility filter to the WO Overview WOLI list.
  const wolis = (ORG().query('WorkOrderLineItem', {}) || []).filter(w => w.WorkOrderId === wo.Id && isMobileVisible(w));
  const progress = woliProgress(wo.Id);
  const owner = wo.OwnerId ? ORG().get('User', wo.OwnerId) : null;
  // Show the appointment the tech launched from (primarySa, driven by
  // activeSaId) — NOT sas[0]. A WO can have several scheduled appointments
  // and each Schedule card must open its own; fall back to the first only
  // when no specific SA is in context.
  const sa = primarySa || sas[0];
  const saPos = sa ? Math.max(0, sas.findIndex(s => s.Id === sa.Id)) + 1 : 0;

  return (
    <div>
      {/* Service Report card */}
      <div style={{padding:'14px 20px', borderBottom:'1px solid '+SFS_DIVIDER}}>
        <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px', marginBottom:10}}>SERVICE REPORT</div>
        <div style={{display:'flex', alignItems:'center', gap:12}}>
          <div style={{width:38, height:38, borderRadius:'50%', background:SFS_ORANGE, color:'#fff', fontSize:13, fontWeight:600, display:'flex', alignItems:'center', justifyContent:'center'}}>
            {owner ? (owner.Name||'').split(/\s+/).map(s=>s[0]).slice(0,2).join('') : '?'}
          </div>
          <div style={{flex:1}}>
            <div style={{fontSize:14, fontWeight:600, color:SFS_TEXT}}>{owner?.Name || 'Technician'}</div>
            <div style={{fontSize:12, color:SFS_MUTED}}>{fmtDay(wo.LastModifiedDate || wo.CreatedDate)}</div>
          </div>
          {/* Static PDF preview placeholder */}
          <div style={{width:36, height:46, background:'#fee', border:'1px solid #f5c2c2', borderRadius:2, display:'flex', alignItems:'center', justifyContent:'center', color:'#c23934', fontSize:9, fontWeight:700, padding:'2px 0'}}>PDF</div>
        </div>
      </div>

      {/* Service Appointment block */}
      {sa && (
        <div style={{padding:'14px 20px 0'}}>
          <div style={{display:'flex', alignItems:'center', marginBottom:10}}>
            <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px'}}>SERVICE APPOINTMENT ({saPos}/{sas.length})</div>
            <div onClick={()=> onOpenSaMenu && onOpenSaMenu()} style={{marginLeft:'auto', cursor:'pointer', padding:'2px 6px'}} title="Service Appointment actions"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg></div>
          </div>
          {/* Map placeholder */}
          <div style={{height:130, background:'linear-gradient(135deg, #e8eef4 0%, #cfd7e0 100%)', borderRadius:6, position:'relative', overflow:'hidden', marginBottom:14}}>
            <div style={{position:'absolute', top:'50%', left:'50%', transform:'translate(-50%,-50%)', width:8, height:8, borderRadius:'50%', background:'#1b96ff', boxShadow:'0 0 0 4px rgba(27,150,255,.25)'}} />
            <div style={{position:'absolute', bottom:6, left:8, fontSize:11, color:SFS_MUTED, background:'rgba(255,255,255,.8)', padding:'2px 6px', borderRadius:2}}>Google</div>
          </div>
          <div style={{fontSize:18, fontWeight:600, color:SFS_TEXT}}>{fmtTimeRange(sa.SchedStartTime, sa.SchedEndTime)}</div>
          <div style={{fontSize:13, color:'#444', marginTop:6}}>{fmtDay(sa.SchedStartTime)}</div>
          <div style={{fontSize:13, color:'#444'}}>{sa.Street ? `${sa.Street}, ` : ''}{sa.City||''}{sa.State?`, ${sa.State}`:''} {sa.PostalCode||''}</div>
          <div style={{fontSize:13, color:SFS_MUTED, marginTop:4}}>ETA not available</div>
          {/* Get Driving Directions — no-op for round 7 */}
          <div style={{margin:'14px 0', display:'flex', alignItems:'center', gap:8, color:SFS_LINK, cursor:'pointer', fontSize:14}}
               onClick={()=> alert('Get Driving Directions — placeholder for round 7. See docs/feedback/mobile-simulator-todo.md.')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>
            Get Driving Directions
          </div>
        </div>
      )}

      {/* Contact */}
      {contact && (
        <div style={{padding:'14px 20px', borderTop:'1px solid '+SFS_DIVIDER, borderBottom:'1px solid '+SFS_DIVIDER}}>
          <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px', marginBottom:10}}>CONTACT</div>
          <div style={{display:'flex', alignItems:'center', gap:12}}>
            <div style={{width:34, height:34, borderRadius:'50%', background:SFS_ORANGE, color:'#fff', fontSize:12, fontWeight:600, display:'flex', alignItems:'center', justifyContent:'center'}}>
              {(contact.Name || (contact.FirstName||'')+' '+(contact.LastName||'')).split(/\s+/).filter(Boolean).map(s=>s[0]).slice(0,2).join('')}
            </div>
            <div style={{flex:1, fontSize:14, color:SFS_TEXT, fontWeight:500}}>
              {contact.Name || `${contact.FirstName||''} ${contact.LastName||''}`.trim()}
            </div>
          </div>
        </div>
      )}

      {/* Email link — no-op */}
      <div style={{padding:'14px 20px', borderBottom:'1px solid '+SFS_DIVIDER, color:SFS_LINK, fontSize:14, display:'flex', alignItems:'center', gap:8, cursor:'pointer'}}
           onClick={()=> alert('Email — placeholder for round 7. See docs/feedback/mobile-simulator-todo.md.')}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
        Email
      </div>

      {/* WOLI list */}
      <div style={{padding:'14px 20px'}}>
        <div style={{fontSize:11, fontWeight:700, color:SFS_MUTED, letterSpacing:'.6px', marginBottom:12}}>WORK ORDER LINE ITEMS ({wolis.length})</div>
        <div style={{display:'flex', alignItems:'center', gap:14, marginBottom:14}}>
          <div style={{width:54, height:54, borderRadius:'50%', border:'4px solid '+SFS_DIVIDER, position:'relative', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0}}>
            <svg width="54" height="54" viewBox="0 0 54 54" style={{position:'absolute', top:-4, left:-4, transform:'rotate(-90deg)'}}>
              <circle cx="27" cy="27" r="23" fill="none" stroke={SFS_ORANGE} strokeWidth="4" strokeDasharray={`${(progress.pct/100)*2*Math.PI*23} ${2*Math.PI*23}`} strokeLinecap="round"/>
            </svg>
            <span style={{fontSize:12, fontWeight:600, color:SFS_TEXT}}>{progress.pct}%</span>
          </div>
          <div style={{flex:1, fontSize:14, color:SFS_TEXT, fontWeight:500}}>{wo.Subject || 'Work Order Line Items'}</div>
        </div>
        {wolis.map(w => (
          <div key={w.Id} style={{display:'flex', alignItems:'flex-start', gap:10, padding:'10px 0', borderTop:'1px solid '+SFS_DIVIDER}}
               onClick={()=> onOpenWoliFlow && onOpenWoliFlow(w.Id)}
               role="button">
            <div style={{width:20, height:20, borderRadius:'50%', border:'2px solid '+(isWoliDone(w)?'#3ba755':'#c8c6c6'), background: isWoliDone(w)?'#3ba755':'#fff', flexShrink:0, marginTop:2, display:'flex', alignItems:'center', justifyContent:'center'}}>
              {isWoliDone(w) && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4"><polyline points="20 6 9 17 4 12"/></svg>}
            </div>
            <div style={{flex:1, minWidth:0}}>
              <div style={{fontSize:13, color:SFS_LINK, fontWeight:500}}>{w.LineItemNumber || w.Id.slice(-8)}</div>
              <div style={{fontSize:13, color:SFS_TEXT, marginTop:2}}>{w.Status || 'New'} • {w.Subject || 'Line Item'}</div>
            </div>
            <div style={{cursor:'pointer', padding:'4px'}}><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style={{color:SFS_MUTED}}><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg></div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Actions drawer (bottom sheet)
// ───────────────────────────────────────────────────────────────────
function ActionsDrawer({ woId, saId, onClose, onOpenWoliFlow, onOpenChangeOrder, onOpenCreateQuote, onOpenRecordTime, onOpenInventoryTransfer, onOpenTimeMaterials, onOpenCheckOut, onOpenCheckIn, onOpenTechNotes, onOpenUpdateWork, onOpenAddPart, onOpenSharinPix }){
  useOrg();
  const wo = woId ? ORG().get('WorkOrder', woId) : null;
  // C10/Q15: NC gate for action visibility. Department__c == 'New Construction' hides En Route,
  // Create Quote, and Change Order (NC has no en-route customer notification + no FS Mobile quoting).
  const isNcWo = wo?.Department__c === 'New Construction';
  // WI8 — a chargeable go-back IS New Construction, so isNcWo can't gate go-back-only
  // rows. Gate on the raw RecordTypeId of the NC_Chargeable_GoBack record type.
  const isGoBackWo = wo?.RecordTypeId === '012000000000017';
  const sa = saId ? ORG().get('ServiceAppointment', saId) : null;
  // Stop event propagation so taps inside the drawer don't close it.
  function stop(e){ e.stopPropagation(); }

  function flipSaStatus(target, ts){
    if(!sa) return;
    const patch = { Status: target };
    if (ts) {
      // Apply timestamps if the corresponding fields exist on SA schema.
      const now = new Date().toISOString();
      if (target === 'En Route')    patch.En_Route_Start__c   = now;
      if (target === 'In Progress') patch.Check_In_Time__c    = now;
      if (target === 'Completed')   patch.Check_Out_Time__c   = now;
      if (target === 'In Progress' && !sa.ActualStartTime) patch.ActualStartTime = now;
      if (target === 'Completed'   && !sa.ActualEndTime)   patch.ActualEndTime = now;
    }
    ORG().update('ServiceAppointment', sa.Id, patch);
    // C13: WO→In Progress on Check-In; En Route generates customer surfaces
    if (target === 'In Progress' && wo) {
      ORG().update('WorkOrder', wo.Id, { Status: 'In Progress' });
    }
    if (target === 'En Route' && typeof generateEnRouteSurfaces === 'function') {
      generateEnRouteSurfaces(sa, wo);
      pushToast({ msg: 'En Route — customer email/SMS/map generated. View in ⋯ More.', kind: 'info' });
    }
    onClose();
  }

  const canEnRoute = sa && (sa.Status === 'Scheduled' || sa.Status === 'Dispatched' || sa.Status === 'None' || !sa.Status);
  // Check In / Check Out are intentionally NOT status-gated — native FSL
  // can't enforce ordering between the status-flip quick actions, so the
  // POC matches: both are always tappable.

  return (
    <div style={{position:'absolute', inset:0, background:'rgba(0,0,0,.42)', display:'flex', flexDirection:'column', justifyContent:'flex-end', zIndex:30}}
         onClick={onClose}>
      <div style={{background:'#fff', borderTopLeftRadius:14, borderTopRightRadius:14, padding:'10px 0 18px', maxHeight:'85%', overflowY:'auto'}}
           onClick={stop}>
        <div style={{width:42, height:4, background:'#dddbda', borderRadius:2, margin:'2px auto 12px'}}/>
        <div style={{textAlign:'center', color:SFS_LINK, fontSize:15, fontWeight:500, padding:'2px 16px 14px', borderBottom:'1px solid '+SFS_DIVIDER, display:'flex', alignItems:'center', justifyContent:'center', gap:6}}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
          Actions
        </div>
        {/* WO actions */}
        {wo && (
          <div style={{padding:'12px 18px 6px'}}>
            <div style={{fontSize:13, fontWeight:600, color:SFS_TEXT, padding:'6px 0'}}>Work Order • {wo.WorkOrderNumber || wo.Id.slice(-8)}</div>
            {/* C10/C17: Change Order + Create Quote hidden for NC WOs */}
            {!isNcWo && (
              <DrawerRow icon="⇄" label="Change Order"
                         onClick={() => onOpenChangeOrder()}/>
            )}
            {!isNcWo && (
              <DrawerRow icon="✎" label="Create a Quote"
                         onClick={() => onOpenCreateQuote && onOpenCreateQuote()}
                         hint="FS Mobile Quoting — build, capture signature, accept on-site. [T8.N]"/>
            )}
            {/* C11: Manage Inventory — InventoryTransferFlow */}
            <DrawerRow icon="📦" label="Manage Inventory"
                       onClick={() => onOpenInventoryTransfer && onOpenInventoryTransfer()}
                       hint="Transfer equipment to your van, return items to the warehouse, or request parts."/>
            {/* Request Time & Materials — RETIRED: consolidated into the SA "Update Work Order"
                action (time → "Update Time"; materials stay in the SharinPix form). Kept dormant
                behind `false` (TimeMaterialsModal + its wiring remain) so it can be reactivated by
                flipping this to true. Update Work Order Line Items moved under the SA parent. */}
            {false && (
              <DrawerRow icon="💲" label="Request Time &amp; Materials"
                         onClick={() => onOpenTimeMaterials && onOpenTimeMaterials()}
                         hint="Request extra materials or time on this job — creates a Task for the back office."/>
            )}
            <DrawerRow icon="→" label="Open in Salesforce"
                       onClick={()=>{
                         try { window.POC_VIEWPORT && window.POC_VIEWPORT.set('desktop'); } catch(_) {}
                         navigate('#/o/WorkOrder/'+wo.Id);
                         onClose();
                       }}/>
          </div>
        )}
        {/* SA actions */}
        {sa && (
          <div style={{padding:'8px 18px 14px', borderTop:'1px solid '+SFS_DIVIDER}}>
            <div style={{fontSize:13, fontWeight:600, color:SFS_TEXT, padding:'8px 0'}}>Service Appointment • {sa.AppointmentNumber || sa.Id.slice(-6)}</div>
            {/* C10/C5: En Route hidden for NC/Commercial (residential/retail only) */}
            {!isNcWo && (
              <DrawerRow icon="⇨" label="En Route" disabled={!canEnRoute}
                         hint={!canEnRoute ? `Available when SA Status is Scheduled or Dispatched (currently ${sa.Status || 'None'}).` : null}
                         onClick={()=> flipSaStatus('En Route', true)}/>
            )}
            <DrawerRow icon="⇨" label="Check In"
                       hint="Sets the appointment In Progress and flips the Work Order to In Progress."
                       onClick={()=> onOpenCheckIn && onOpenCheckIn()}/>
            <DrawerRow icon="⇨" label="Check Out"
                       hint="Complete the appointment, or flag it Cannot Complete with a disposition."
                       onClick={()=>{ onOpenCheckOut && onOpenCheckOut(); }}/>
            <DrawerRow icon="🛠" label="Update Work Order"
                       onClick={()=> onOpenUpdateWork && onOpenUpdateWork()}
                       hint="Enter notes, consumable materials, update the time needed, or update work order line items."/>
            {isGoBackWo && (
              <DrawerRow icon="🚚" label="Add from Truck"
                         onClick={()=> onOpenAddPart && onOpenAddPart()}
                         hint="Add replacement equipment from van stock to this go-back. [WI8]"/>
            )}
            <DrawerRow icon="⏱" label="Time Entry"
                       onClick={()=> onOpenRecordTime && onOpenRecordTime()}
                       hint="Crew time entry — Travel / Work / Travel-Home FRA rows for the lead + crew. [§2.7]"/>
            {/* §2.9 — single SharinPix action; opens a picker screen listing the available forms (incl. Layout Checklist). */}
            <DrawerRow icon="📋" label="Fill SharinPix Form"
                       onClick={()=> onOpenSharinPix && onOpenSharinPix()}
                       hint="Opens the SharinPix form list — pick a form to launch it. [§2.9]"/>
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Check-In screen. FSL actions launch a screen flow — even a confirm-only one.
// Shows the SA status transition, then flips SA → In Progress (and the WO) on
// Finish. [Jun-13]
// ───────────────────────────────────────────────────────────────────
function CheckInScreen({ sa, wo, onClose }) {
  useOrg();
  const [done, setDone] = useState(false);
  const cur = (sa && sa.Status) || 'None';

  function doCheckIn() {
    if (!sa) return;
    const now = new Date().toISOString();
    const patch = { Status: 'In Progress', Check_In_Time__c: now };
    if (!sa.ActualStartTime) patch.ActualStartTime = now;
    ORG().update('ServiceAppointment', sa.Id, patch);
    if (wo) ORG().update('WorkOrder', wo.Id, { Status: 'In Progress' });
    // FSL flows close on Finish — no confirmation screen [Matt 2026-06-15].
    pushToast({ msg: 'Job started — appointment In Progress.', kind: 'success' });
    onClose();
  }

  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        {!done && <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18}}>×</button>}
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:done?0:24}}>Check In</div>
      </div>
      {done ? (
        <div style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:24,textAlign:'center'}}>
          <div style={{fontSize:52,marginBottom:16,color:'#3ba755'}}>✓</div>
          <div style={{fontSize:15,fontWeight:600,color:SFS_TEXT,marginBottom:8}}>Job Started</div>
          <div style={{fontSize:13,color:SFS_MUTED,lineHeight:1.5}}>The appointment is now In Progress.</div>
        </div>
      ) : (
        <div style={{flex:1,overflowY:'auto',padding:24}}>
          <div style={{fontSize:14,color:SFS_TEXT,lineHeight:1.6}}>
            The appointment status will be flipped from <strong>{cur}</strong> to <strong>In Progress</strong>, and the Work Order will also be set to <strong>In Progress</strong>.
            <br/><br/>
            Please press <strong>Finish</strong> to start the job.
          </div>
        </div>
      )}
      <div style={{padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER}}>
        <button onClick={done ? onClose : doCheckIn}
          style={{width:'100%',padding:14,background:SFS_LINK,color:'#fff',border:'none',borderRadius:6,fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Finish</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Update Work Order — routing screen (SA-scoped). Radio-select one branch and
// press Next; the parent performs NO record changes — it just routes into the
// chosen pathway (Enter Notes / Update Time / Update Work Order Line Items).
// Consolidates the retired Request Time & Materials + the former standalone
// Update Work Order Line Items + Technician Notes actions.
// ─────────────────────────────────────────────────────────────────
function UpdateWorkRoutingScreen({ sa, onPick, onClose }) {
  const [choice, setChoice] = useState('notes');
  const OPTS = [
    { key:'notes', label:'Enter Notes',                 hint:'Add or edit the technician notes on this appointment.' },
    { key:'time',  label:'Update Time',                  hint:'Update how much more time is needed — adjusts the appointment duration.' },
    { key:'woli',  label:'Update Work Order Line Items', hint:'Mark line items installed / consumed and update quantities.' },
    { key:'materials', label:'Enter Consumable Materials', hint:'Record consumable / non-inventory materials used — kept separate from your notes.' },
  ];
  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18}}>×</button>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>Update Work Order</div>
      </div>
      <div style={{flex:1,overflowY:'auto',padding:20}}>
        <div style={{fontSize:13,color:SFS_MUTED,marginBottom:14}}>Select what you'd like to do, then press Next.</div>
        {OPTS.map(o => (
          <label key={o.key} style={{display:'flex',gap:10,alignItems:'flex-start',padding:'12px',border:'1px solid '+SFS_DIVIDER,borderRadius:8,marginBottom:10,cursor:'pointer',background: choice===o.key?'#fef5ee':'#fff'}}>
            <input type="radio" name="uwo-branch" checked={choice===o.key} onChange={()=>setChoice(o.key)} style={{marginTop:3}}/>
            <div>
              <div style={{fontSize:14,fontWeight:600,color:SFS_TEXT}}>{o.label}</div>
              <div style={{fontSize:12,color:SFS_MUTED,marginTop:2,lineHeight:1.4}}>{o.hint}</div>
            </div>
          </label>
        ))}
      </div>
      <div style={{padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER}}>
        <button onClick={()=>onPick(choice)}
          style={{width:'100%',padding:14,background:SFS_LINK,color:'#fff',border:'none',borderRadius:6,fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Next</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Update Time — the technician enters how much MORE time is needed on the job
// (hours, 1 decimal). That amount is ADDED to ServiceAppointment.Duration;
// Scheduled Start stays fixed. The SA_MultiDay automation (fires on Duration
// change) recomputes SchedEndTime + Multi_Day__c per the multi-day rules,
// skipping off-hours — so dispatch/Gantt stay consistent. No office approval.
// ─────────────────────────────────────────────────────────────────
function UpdateTimeScreen({ sa, onClose }) {
  useOrg();
  const [more, setMore] = useState('');
  if(!sa) return null;
  const curDur = Number(sa.Duration) || 0;
  const add = parseFloat(more);
  const valid = Number.isFinite(add) && add > 0;
  const newDur = valid ? Math.round((curDur + add) * 10) / 10 : curDur;
  function apply(){
    if(!valid) return;
    ORG().update('ServiceAppointment', sa.Id, { Duration: newDur });
    pushToast({ msg: 'Time updated — duration is now ' + newDur + ' h.', kind:'success' });
    onClose();
  }
  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18}}>×</button>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>Update Time</div>
      </div>
      <div style={{flex:1,overflowY:'auto',padding:20}}>
        <div style={{fontSize:13,color:SFS_TEXT,lineHeight:1.6,marginBottom:16}}>
          Current planned duration: <strong>{curDur} h</strong>. Enter how much <strong>more</strong> time you need — it's added to the appointment and the schedule adjusts automatically.
        </div>
        <label style={{fontSize:12,fontWeight:700,color:SFS_MUTED,letterSpacing:.3,textTransform:'uppercase'}}>Additional time needed (hours)</label>
        <input value={more} onChange={e=>setMore(e.target.value)} inputMode="decimal" placeholder="e.g. 2.5"
          style={{width:'100%',marginTop:6,padding:'10px 12px',border:'1px solid '+SFS_DIVIDER,borderRadius:6,fontSize:16,boxSizing:'border-box'}}/>
        {valid && (
          <div style={{marginTop:14,fontSize:13,color:SFS_TEXT}}>New duration: <strong>{newDur} h</strong> <span style={{color:SFS_MUTED}}>(start time unchanged; end time recalculates across working hours)</span></div>
        )}
      </div>
      <div style={{padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER}}>
        <button onClick={apply} disabled={!valid}
          style={{width:'100%',padding:14,background: valid?SFS_LINK:'#c9c7c5',color:'#fff',border:'none',borderRadius:6,fontSize:15,fontWeight:600,cursor: valid?'pointer':'default',fontFamily:'inherit'}}>Finish</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Technician Notes — single-screen edit of ServiceAppointment.Technician_Notes__c.
// ─────────────────────────────────────────────────────────────────
function TechNotesScreen({ sa, onClose }) {
  useOrg();
  const [notes, setNotes] = useState((sa && sa.Technician_Notes__c) || '');
  const [saved, setSaved] = useState(false);
  if (!sa) {
    return (
      <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
        <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
          <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18}}>×</button>
          <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>Technician Notes</div>
        </div>
        <div style={{padding:24,color:SFS_MUTED,fontSize:13}}>No appointment in context.</div>
      </div>
    );
  }
  function save() {
    ORG().update('ServiceAppointment', sa.Id, { Technician_Notes__c: notes });
    setSaved(true);
    pushToast({ msg: 'Technician notes saved.', kind: 'success' });
  }
  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18}}>×</button>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>Technician Notes</div>
      </div>
      <div style={{flex:1,overflowY:'auto',padding:20}}>
        <div style={{fontSize:11,fontWeight:700,color:SFS_MUTED,letterSpacing:'.6px',marginBottom:8}}>
          {sa.AppointmentNumber || 'APPOINTMENT'} · TECHNICIAN NOTES
        </div>
        <textarea value={notes} onChange={e => { setNotes(e.target.value); setSaved(false); }} rows={12}
          style={{width:'100%',padding:'10px 12px',border:'1px solid #c9c7c5',borderRadius:6,fontSize:14,fontFamily:'inherit',resize:'vertical',boxSizing:'border-box',lineHeight:1.5}}
          placeholder="Enter notes for this appointment…"/>
        {saved && <div style={{marginTop:10,fontSize:13,color:'#3ba755'}}>✓ Saved</div>}
      </div>
      <div style={{padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER,display:'flex',gap:10}}>
        <button onClick={onClose} style={{flex:1,padding:14,background:'#fff',color:SFS_LINK,border:'1px solid '+SFS_LINK,borderRadius:6,fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Close</button>
        <button onClick={save} style={{flex:2,padding:14,background:SFS_LINK,color:'#fff',border:'none',borderRadius:6,fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Save</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// C13: Check-Out / Cannot-Complete screen (Cirrius SFS Accelerator pattern [TX/Q20])
// ─────────────────────────────────────────────────────────────────
function CheckOutScreen({ sa, wo, onClose }) {
  useOrg();
  const [mode, setMode] = useState('select'); // 'select' | 'done'
  const [choice, setChoice] = useState('completed'); // 'completed' | 'cannot'
  const [disposition, setDisposition] = useState('');
  const [details, setDetails] = useState('');
  const [doneMsg, setDoneMsg] = useState('');

  // "Cannot Complete — *" values from the ServiceAppointment.Disposition__c
  // picklist; hardcoded fallback keeps the screen working if schema lags.
  const dispositionOptions = (() => {
    try {
      const f = window.__POC__?.schema?.objects?.ServiceAppointment?.fields?.Disposition__c;
      const vals = ((f && f.picklistValues) || []).map(v => v.fullName).filter(v => /^Cannot Complete/.test(v));
      if (vals.length) return vals;
    } catch(_) {}
    return ['Cannot Complete — Parts Needed', 'Cannot Complete — Site Not Ready', 'Cannot Complete — Weather', 'Cannot Complete — Other'];
  })();

  function nextAppointmentNumber() {
    const sas = (ORG().query('ServiceAppointment', {}) || []);
    let max = 999;
    for (const s of sas) {
      const n = parseInt((s.AppointmentNumber || '').replace(/^SA-/, ''), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return 'SA-' + String(max + 1).padStart(5, '0');
  }

  function doCheckOut() {
    if (!sa) return;
    const now = new Date().toISOString();
    ORG().update('ServiceAppointment', sa.Id, { Status: 'Completed', Check_Out_Time__c: now, ActualEndTime: now });
    // Jun-13 review: Check Out completes the APPOINTMENT only — it must NOT
    // complete the Work Order. More phase appointments may still be needed (just
    // not scheduled yet), and flipping the WO to Completed here would
    // prematurely fire wo-assets-on-close (Asset creation). The back office
    // closes the WO when the whole job is done — that's the deliberate trigger
    // for Asset creation, so they can register serial numbers in context.
    // FSL flows close on Finish — no confirmation screen [Matt 2026-06-15].
    // (setDoneMsg/setMode('done') retained for the Cannot-Complete path + easy reactivation.)
    pushToast({ msg: 'Checked out. Appointment completed.', kind: 'success' });
    onClose();
  }

  function doCannotComplete() {
    if (!disposition) { pushToast({ msg: 'Select a disposition.', kind: 'warn' }); return; }
    if (!sa) return;
    ORG().update('ServiceAppointment', sa.Id, { Status: 'Cannot Complete', Disposition__c: disposition });
    // Clone follow-on SA: blank SchedStart/End, EarliestStart pushed,
    // disposition (+ optional details) appended to the subject, no resources.
    const reasonText = disposition + (details.trim() ? ' — ' + details.trim() : '');
    const newEarliest = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const newDue      = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const followOn = ORG().create('ServiceAppointment', {
      AppointmentNumber: nextAppointmentNumber(),
      Subject: (sa.Subject || sa.AppointmentNumber || 'Appointment') + ' — ' + reasonText,
      WorkOrderId: sa.WorkOrderId,
      AccountId:   sa.AccountId,
      Status:      'None',
      EarliestStartTime: newEarliest,
      DueDate:     newDue,
      // Carry the Service Territory across to the follow-on so it re-routes to
      // the same dispatch territory (and the Brand↔Territory validation holds).
      ServiceTerritoryId: sa.ServiceTerritoryId || null,
      Brand__c:    sa.Brand__c    || 'Bobs',
      Department__c: sa.Department__c || 'New Construction',
      Company__c:  sa.Company__c  || "Bob's",
      // Clone the current SA's work type + job type/subtype to the follow-on so a
      // failed Trim re-appointment is still a Trim (etc.). [Jun-13]
      WorkTypeId:     sa.WorkTypeId || null,
      Job_Type__c:    sa.Job_Type__c || null,
      Job_Subtype__c: sa.Job_Subtype__c || null,
      // No SchedStartTime / SchedEndTime (blank, per C13 pattern)
      // No AssignedResource (no resources, per C13)
    });
    setDoneMsg('Cannot Complete (' + disposition + '). Follow-on appointment ' + followOn.AppointmentNumber + ' created with the disposition appended to its subject.');
    setMode('done');
    pushToast({ msg: 'Cannot Complete — follow-on SA created.', kind: 'info' });
  }

  function submit() {
    if (choice === 'completed') doCheckOut();
    else doCannotComplete();
  }

  if (mode === 'done') return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center'}}>Check-Out Complete</div>
      </div>
      <div style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:24,textAlign:'center'}}>
        <div style={{fontSize:52,marginBottom:16,color:'#3ba755'}}>✓</div>
        <div style={{fontSize:15,fontWeight:600,color:SFS_TEXT,marginBottom:8}}>Done</div>
        <div style={{fontSize:13,color:SFS_MUTED,lineHeight:1.5}}>{doneMsg}</div>
      </div>
      <div style={{padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER}}>
        <button onClick={onClose} style={{width:'100%',padding:14,background:SFS_LINK,color:'#fff',border:'none',borderRadius:6,fontSize:15,fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>Finish</button>
      </div>
    </div>
  );

  // Select mode — two radios (Completed / Cannot Complete) + Submit.
  const canSubmit = choice === 'completed' || !!disposition;
  // Standard SLDS/HTML5 radio group — FSL Flow radio groups can't color the
  // option labels, so labels are plain text with the explainer in a <p>. [Jun-13]
  // Radio options carry NO inline help text (an FSL Flow radio group can't) —
  // just the label. The explainer is a separate, conditionally-shown element
  // below the group, keyed off the selected option. [Jun-13]
  const radio = (key, title) => {
    const sel = choice === key;
    return (
      <label key={key} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 0',cursor:'pointer'}}>
        <input type="radio" name="checkout-result" checked={sel} onChange={()=>setChoice(key)}
               style={{width:16,height:16,accentColor:SFS_ORANGE,cursor:'pointer',flexShrink:0}} />
        <span style={{fontSize:15,fontWeight:600,color:SFS_TEXT}}>{title}</span>
      </label>
    );
  };
  const resultHelp = choice === 'completed'
    ? 'Marks this appointment Completed. The Work Order stays open — the back office closes it when the whole job is done.'
    : 'Requires a disposition. Clones a follow-on appointment (blank start/end, earliest-start +7d, no resources) that keeps this appointment’s work type.';

  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18}}>×</button>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>Check Out</div>
      </div>
      <div style={{flex:1,overflowY:'auto',padding:20}}>
        <div style={{fontSize:12,color:SFS_MUTED,fontWeight:700,letterSpacing:'.5px',marginBottom:10}}>RESULT</div>
        <div role="radiogroup" aria-label="Result" style={{border:'1px solid #dddbda',borderRadius:6,padding:'2px 14px'}}>
          {radio('completed', 'Completed')}
          {radio('cannot', 'Cannot Complete')}
        </div>
        <p style={{margin:'10px 2px 0',fontSize:12,color:SFS_MUTED,lineHeight:1.45}}>{resultHelp}</p>
        {choice === 'cannot' && (
          <div style={{marginTop:6}}>
            <div style={{marginBottom:6,fontSize:13,fontWeight:600,color:SFS_TEXT}}>Disposition <span style={{color:'#c23934'}}>*</span></div>
            <select value={disposition} onChange={e=>setDisposition(e.target.value)}
              style={{width:'100%',padding:'12px 10px',fontSize:14,color:SFS_TEXT,border:'1px solid #c8c6c6',borderRadius:6,background:'#fff',fontFamily:'inherit',boxSizing:'border-box'}}>
              <option value="">— Select disposition —</option>
              {dispositionOptions.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
            <div style={{margin:'14px 0 6px',fontSize:13,fontWeight:600,color:SFS_TEXT}}>Details (optional)</div>
            <textarea rows={3} value={details} onChange={e=>setDetails(e.target.value)}
              placeholder="e.g. Condenser pad not poured — site not ready for HP set"
              style={{width:'100%',padding:12,fontSize:14,border:'1px solid #c8c6c6',borderRadius:6,fontFamily:'inherit',resize:'vertical',boxSizing:'border-box'}} />
          </div>
        )}
      </div>
      <div style={{padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER}}>
        <button onClick={submit} disabled={!canSubmit}
          style={{width:'100%',padding:14,background:canSubmit?SFS_LINK:'#c8c6c6',color:'#fff',border:'none',borderRadius:6,fontSize:15,fontWeight:600,cursor:canSubmit?'pointer':'default',fontFamily:'inherit'}}>
          Submit
        </button>
      </div>
    </div>
  );
}

function DrawerRow({ icon, label, onClick, disabled, hint }){
  return (
    <div onClick={disabled ? undefined : onClick}
         title={hint||''}
         style={{display:'flex', alignItems:'center', gap:14, padding:'12px 4px', borderBottom:'1px solid '+SFS_DIVIDER, cursor: disabled ? 'default' : 'pointer', color: disabled ? '#aaa9a8' : SFS_LINK, fontSize:14}}>
      <span style={{fontSize:14, color: disabled ? '#aaa9a8' : SFS_LINK, fontWeight:600, width:24, textAlign:'center'}}>{icon}</span>
      <span>{label}</span>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Inventory tab — warehouse stock (vans deferred per round-7 Q1)
// ───────────────────────────────────────────────────────────────────
// C12: Request Time & Materials modal — creates a Task assigned to
// Natalya Gritsayuk (T&M coordinator), falling back to the WO owner. [C12/TX]
function TimeMaterialsModal({ woId, onClose }) {
  useOrg();
  const [desc, setDesc] = useState('');
  function submit() {
    if (!desc.trim()) { pushToast({ msg: 'Enter a description.', kind: 'warn' }); return; }
    const wo = woId ? ORG().get('WorkOrder', woId) : null;
    // Assign to Natalya Gritsayuk when present; fall back to the WO owner.
    const natalya = (ORG().query('User', {}) || []).find(u => u.Name === 'Natalya Gritsayuk');
    ORG().create('Task', {
      Subject: 'Time and Material Update Request',
      Description: desc.trim(),
      WhatId: woId,
      WhatType__c: 'WorkOrder',
      Status: 'Not Started',
      Priority: 'Normal',
      OwnerId: natalya?.Id || wo?.OwnerId || null,
      ActivityDate: new Date().toISOString().slice(0, 10),
    });
    pushToast({ msg: 'Time & Materials request sent' + (natalya ? ' to ' + natalya.Name : '') + '.', kind: 'success' });
    onClose();
  }
  return (
    <div style={{position:'absolute',inset:0,background:'#fff',display:'flex',flexDirection:'column',zIndex:40}}>
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'14px 16px',display:'flex',alignItems:'center',gap:8}}>
        <button onClick={onClose} style={{background:'transparent',border:'none',color:'#fff',cursor:'pointer',padding:0,fontSize:18,lineHeight:1}}>×</button>
        <div style={{flex:1,fontSize:14,fontWeight:500,textAlign:'center',marginRight:24}}>Request Time &amp; Materials</div>
      </div>
      <div style={{flex:1,overflowY:'auto',padding:'20px 16px'}}>
        <div style={{padding:'10px 12px',background:'#fffbe6',border:'1px solid #f0d98a',borderRadius:6,fontSize:12,color:'#7a4a00',marginBottom:16,lineHeight:1.4}}>
          Consumable materials and extra time only — not equipment. Creates a Task assigned to the T&amp;M coordinator. [C12/TX]
        </div>
        <div style={{marginBottom:8,fontSize:13,fontWeight:600,color:SFS_TEXT}}>Description</div>
        <textarea rows={5} value={desc} onChange={e => setDesc(e.target.value)}
          placeholder="e.g. Used 3 extra copper fittings + 30 min additional labor on gas pipe Lot 14"
          style={{width:'100%',padding:'10px',fontSize:13,border:'1px solid #c8c6c6',borderRadius:4,fontFamily:'inherit',resize:'vertical',boxSizing:'border-box'}} />
      </div>
      <div style={{display:'flex',gap:10,padding:'12px 16px 18px',borderTop:'1px solid '+SFS_DIVIDER,background:'#fff'}}>
        <div style={{flex:1}}>
          <button onClick={onClose} style={{padding:'12px 22px',fontSize:14,fontWeight:600,border:'1px solid '+SFS_LINK,background:'#fff',color:SFS_LINK,borderRadius:4,cursor:'pointer',fontFamily:'inherit'}}>
            Cancel
          </button>
        </div>
        <button onClick={submit} disabled={!desc.trim()}
          style={{padding:'12px 22px',fontSize:14,fontWeight:600,border:'none',background:desc.trim()?SFS_LINK:'#c8c6c6',color:'#fff',borderRadius:4,cursor:desc.trim()?'pointer':'default',fontFamily:'inherit'}}>
          Submit
        </button>
      </div>
    </div>
  );
}

function InventoryTab(){
  useOrg();
  const ff = useFormFactor();
  // Resolve the running tech's assigned van / mobile Location via
  // ServiceResource.Default_Warehouse__c (C11 / round-9 rework).
  const sr = activeServiceResource();
  const loc = sr?.Default_Warehouse__c ? ORG().get('Location', sr.Default_Warehouse__c) : null;
  const items = loc
    ? (ORG().query('ProductItem', {}) || [])
        .filter(pi => pi.LocationId === loc.Id)
        // Hide depleted (Qty 0) rows — otherwise the van list fills with empties
        // after a month of jobs. Only show what's actually stocked. [Jun-13]
        .filter(pi => (Number(pi.QuantityOnHand) || 0) > 0)
        .map(pi => ({ pi, prod: pi.Product2Id ? ORG().get('Product2', pi.Product2Id) : null }))
        .sort((a, b) => String(a.prod?.Name || a.pi.Name || '').localeCompare(String(b.prod?.Name || b.pi.Name || '')))
    : [];

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100%',background:'#fff'}}>
      {/* Orange header + soft sub-bar — matches the Schedule tab's light theme. */}
      <div style={{background:SFS_ORANGE,color:'#fff',padding:'16px 20px 14px'}}>
        <div style={{fontSize:18,fontWeight:600}}>Inventory</div>
      </div>
      <div style={{padding:'12px 20px 10px',background:SFS_BG_SOFT,borderBottom:'1px solid '+SFS_DIVIDER}}>
        <div style={{fontSize:13,color:SFS_TEXT,fontWeight:700,letterSpacing:'.4px'}}>
          {loc ? loc.Name.toUpperCase() : 'NO LOCATION ASSIGNED'}
        </div>
        {loc && (
          <div style={{fontSize:12,color:SFS_MUTED,marginTop:2}}>
            {(loc.IsMobile ? 'Mobile location (van)' : (loc.LocationType || 'Warehouse'))} · {items.length} stocked product{items.length === 1 ? '' : 's'}
          </div>
        )}
      </div>
      <div style={{flex:1,overflowY:'auto',background:'#fff'}}>
        {!sr && (
          <div style={{padding:'32px 20px',textAlign:'center',color:SFS_MUTED,fontSize:13}}>
            Active user is not a Service Resource — switch to a technician persona to see van inventory.
          </div>
        )}
        {sr && !loc && (
          <div style={{padding:'32px 20px',textAlign:'center',color:SFS_MUTED,fontSize:13,lineHeight:1.5}}>
            No inventory Location assigned. Set Default Warehouse on your Service Resource to your van.
          </div>
        )}
        {loc && items.length === 0 && (
          <div style={{padding:'32px 20px',textAlign:'center'}}>
            <div style={{fontSize:32,opacity:.3,marginBottom:8,color:SFS_MUTED}}>✓</div>
            <div style={{color:SFS_MUTED,fontSize:13}}>Nothing stocked at this location</div>
            <div style={{color:SFS_MUTED,opacity:.8,fontSize:11,marginTop:6}}>Use “Manage Inventory” in the WO Actions drawer to transfer equipment to your van.</div>
          </div>
        )}
        <div style={ff === 'tablet' ? {display:'grid',gridTemplateColumns:'1fr 1fr',columnGap:0} : undefined}>
          {items.map(({ pi, prod }) => (
            <div key={pi.Id} style={{display:'flex',alignItems:'center',gap:12,padding:'12px 20px',borderBottom:'1px solid '+SFS_DIVIDER}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:13,color:SFS_TEXT}}>{prod?.Name || pi.Name}</div>
                <div style={{fontSize:11,color:SFS_MUTED,marginTop:2}}>{prod?.ProductCode || loc.Name}</div>
              </div>
              <div style={{fontSize:14,fontWeight:700,color:SFS_TEXT}}>Qty: {Number(pi.QuantityOnHand) || 0}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Notifications tab — same data as the desktop bell, mobile-laid-out
// ───────────────────────────────────────────────────────────────────
function NotificationsTab(){
  useOrg();
  // Reuse the same query semantics as the desktop bell. We call out to
  // the global notify-style helpers via the runtime app.jsx scope; if
  // they're not in scope we fall back to a direct query.
  const activeId = PERMS()?.getActiveUserId();
  let rows;
  if (typeof listNotifications === 'function') {
    rows = listNotifications();
  } else {
    rows = (ORG().query('Notification__c', {}) || []).filter(r => r.Recipient__c === activeId);
    rows.sort((a,b) => (a.Sent_At__c < b.Sent_At__c ? 1 : a.Sent_At__c > b.Sent_At__c ? -1 : 0));
    rows = rows.slice(0, 20);
  }
  function open(r){
    if(!r.Read__c) ORG().update('Notification__c', r.Id, { Read__c: true });
    if(r.Target_Object__c && r.Target_Record_Id__c){
      // Viewport-aware navigation: stay in the current viewport. The
      // FieldServiceMobileApp's route effect resolves the target — if
      // the mobile app has no native screen for that record type, the
      // RouteFallbackScreen offers a per-tap "Open in Desktop" affordance
      // without auto-switching. Per Matt round-7 feedback.
      navigate('#/o/'+r.Target_Object__c+'/'+r.Target_Record_Id__c);
    }
  }
  return (
    <div>
      <div style={{background:SFS_ORANGE, color:'#fff', padding:'16px 20px'}}>
        <div style={{fontSize:18, fontWeight:500}}>Notifications</div>
      </div>
      {rows.length === 0 && <div style={{padding:32, textAlign:'center', color:SFS_MUTED}}>No notifications.</div>}
      {rows.map(r => (
        <div key={r.Id} onClick={()=>open(r)} style={{display:'flex', gap:12, padding:'14px 20px', borderBottom:'1px solid '+SFS_DIVIDER, cursor:'pointer'}}>
          <div style={{width:36, height:36, borderRadius:'50%', background: r.Notification_Type__c === 'Change Order Requested' ? '#c44d22' : '#3f7e9b', color:'#fff', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0}}>
            {r.Notification_Type__c === 'Change Order Requested' ? '⇄' : '◉'}
          </div>
          <div style={{flex:1, minWidth:0}}>
            <div style={{fontWeight:600, fontSize:14, color:SFS_TEXT}}>{r.Title__c || '(no title)'}</div>
            {r.Body__c && <div style={{fontSize:13, color:'#444', marginTop:2}}>{r.Body__c}</div>}
            <div style={{fontSize:11, color:SFS_MUTED, marginTop:6}}>
              {(() => { try { return new Date(r.Sent_At__c).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}); } catch(_) { return r.Sent_At__c||''; } })()}
              {!r.Read__c && <span style={{display:'inline-block', width:6, height:6, borderRadius:'50%', background:SFS_LINK, marginLeft:6}}/>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Profile tab — minimal active-user card
// ───────────────────────────────────────────────────────────────────
function ProfileTab(){
  usePerms();
  const user = PERMS()?.getActiveUser() || ORG().get('User', PERMS()?.getActiveUserId() || '');
  const profile = PERMS()?.getProfile();
  const sr = activeServiceResource();
  return (
    <div>
      <div style={{background:SFS_ORANGE, color:'#fff', padding:'16px 20px'}}>
        <div style={{fontSize:18, fontWeight:500}}>Profile</div>
      </div>
      <div style={{padding:'24px 20px', textAlign:'center'}}>
        <div style={{width:84, height:84, borderRadius:'50%', background:SFS_ORANGE, color:'#fff', fontSize:30, fontWeight:600, display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 14px'}}>
          {user ? (user.Name||'').split(/\s+/).map(s=>s[0]).slice(0,2).join('') : '?'}
        </div>
        <div style={{fontSize:18, fontWeight:600, color:SFS_TEXT}}>{user?.Name || 'No user'}</div>
        <div style={{fontSize:13, color:SFS_MUTED, marginTop:4}}>{user?.Title || '—'}</div>
        {profile && <div style={{fontSize:11, color:SFS_LINK, marginTop:8}}>{profile.Name}</div>}
        {sr && <div style={{fontSize:12, color:SFS_MUTED, marginTop:10}}>Service Resource: {sr.Name}</div>}
        {!sr && <div style={{fontSize:12, color:'#c23934', marginTop:10}}>Active user is not a Service Resource — switch persona to drive mobile flows.</div>}
      </div>
      <div style={{padding:'0 20px'}}>
        <div onClick={()=>{
                try { window.POC_VIEWPORT && window.POC_VIEWPORT.set('desktop'); } catch(_) {}
              }}
             style={{padding:'14px 0', borderTop:'1px solid '+SFS_DIVIDER, borderBottom:'1px solid '+SFS_DIVIDER, color:SFS_LINK, fontSize:14, cursor:'pointer'}}>
          Open Salesforce (Desktop View)
        </div>
        <div style={{padding:'14px 0', color: SFS_MUTED, fontSize:14}}>
          Settings, log out, timesheet — future round. See <code style={{fontSize:11}}>docs/feedback/mobile-simulator-todo.md</code>.
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Register
// ───────────────────────────────────────────────────────────────────
registerComponent('FieldServiceMobileApp', FieldServiceMobileApp);

})();
