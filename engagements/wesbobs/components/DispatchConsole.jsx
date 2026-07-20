// @salesforce-equivalent: LWC
// @consumes: ServiceAppointment (Subject, Status, SchedStartTime, SchedEndTime,
//            Duration, ArrivalWindowStartTime, ArrivalWindowEndTime,
//            EarliestStartTime, DueDate, ActualStartTime, ActualEndTime,
//            ActualDuration, WorkOrderId, ServiceTerritoryId,
//            AssignedResource__c, Street, City, State, PostalCode,
//            AppointmentNumber, WorkTypeId, AccountId, ContactId,
//            Description, Subject, Notes__c)
// @consumes: ServiceResource (Name, ResourceType, IsActive, Description)
// @consumes: ServiceTerritory (Name, OperatingHoursId, Description)
// @consumes: ServiceTerritoryMember (ServiceTerritoryId, ServiceResourceId,
//            TerritoryType, EffectiveStartDate, EffectiveEndDate)
// @consumes: WorkOrder (Subject, Status, AccountId, ContactId, WorkTypeId,
//            CaseId, Priority, ParentWorkOrderId, Street, City, State,
//            PostalCode, Description)
// @consumes: WorkType (Name)
// @consumes: Account (Name, Type, Phone, BillingStreet, BillingCity,
//            BillingState, BillingPostalCode)
// @writes:   ServiceAppointment, AssignedResource
//
// Field Service Dispatch Console (FSL Dispatcher Console mimic).
// Two-pane layout:
//   • Left:  Service Appointments with a list-view picklist filter
//            (All / Unscheduled / Scheduled), checkbox multi-select,
//            Dispatch + Unschedule actions, drag-handle on each row.
//   • Right: Daily Gantt with one swimlane per ServiceResource, grouped
//            by ServiceTerritory. Drop a sidebar appointment onto a lane
//            to schedule it (creates a linked AssignedResource record);
//            drag a placed chip to reschedule; drag the right edge to
//            resize Duration; double-click to open a lightbox card with
//            tabbed views of the SA + parent WorkOrder + Account.
//
// Spatial model:
//   The day spans 00:00..23:00 (24 hour buckets). The "visible" range is
//   user-controllable via the filter popover's HOURS slider; everything
//   outside that range is clipped from the time header and the chip
//   layout. Drop-zone math always uses the visible range so click
//   coordinates map back to the right minute.
//
// Real FSL semantics honored:
//   • Gantt is strictly resource × time. SAs without an AssignedResource
//     do NOT appear on the gantt — they're only in the sidebar list.
//   • Territories are collapsible (+ / − header click).
//   • Lightbox is a tabbed quick-view (SA / Work Order / Related /
//     Account) with a pop-out icon to escape into a full workspace tab.

// runtime/index.html concatenates renderers.jsx + every component +
// app.jsx into a single IIFE before Babel-transpiling. Wrapping in our
// own IIFE keeps every helper local — otherwise top-level `addDays`,
// `STATUS_COLORS`, etc. would collide with declarations in other
// components (quote-flows.jsx already declares its own `addDays`).
(function(){

// React hooks come from renderers.jsx's top-level destructure
// (useState/useEffect/useMemo/useRef/Fragment). useCallback isn't in
// that set, so pull it on its own.
const { useCallback } = React;

// ───────────────────────────────────────────────────────────────────
// Constants — base day = 24 hours. Visible range is component state.
// ───────────────────────────────────────────────────────────────────
const BASE_DAY_START = 0;   // 12 AM
const BASE_DAY_END   = 23;  // 11 PM (label)
const BASE_TOTAL     = BASE_DAY_END - BASE_DAY_START + 1; // 24 hour cells

// Working hours window (inclusive start, exclusive end). Hours outside
// this window get the grey background overlay in lanes — matches the
// FSL Dispatcher Console's "shaded non-working hours" pattern.
const WORK_HOURS_START = 6;   // 6 AM
const WORK_HOURS_END   = 21;  // 9 PM (exclusive)

function hourLabel(h){
  const hh = ((h % 24) + 24) % 24;
  if(hh === 0)  return '12 AM';
  if(hh === 12) return '12 PM';
  if(hh > 12)   return `${hh - 12} PM`;
  return `${hh} AM`;
}

// FSL Dispatch standard status colors.
const STATUS_COLORS = {
  'None':                 { bg: '#f1f3fb', border: '#8e9bef', text: '#3a49da' },
  'Scheduled':            { bg: '#cfe9fe', border: '#107cad', text: '#084968' },
  'Confirmed':            { bg: '#d4f3ff', border: '#0086d8', text: '#004f7a' },
  'Dispatched':           { bg: '#f9e3b6', border: '#fcc003', text: '#8c4b02' },
  'In Route':             { bg: '#fde4b6', border: '#e07b00', text: '#7c3f00' },
  'On Site':              { bg: '#fcd5b1', border: '#d2691e', text: '#6e3208' },
  'In Progress':          { bg: '#cdefc4', border: '#45c65a', text: '#194e31' },
  'Waiting on Parts':     { bg: '#ffe7ce', border: '#fe9339', text: '#7c4000' },
  'Return Trip Required': { bg: '#fde7c4', border: '#fa8b00', text: '#7c3f00' },
  'Completed':            { bg: '#e5e5e5', border: '#939393', text: '#3e3e3c' },
  'Cancelled':            { bg: '#ecebea', border: '#a8a7a5', text: '#56565a' },
  'Cannot Complete':      { bg: '#feded8', border: '#fe5c4c', text: '#ba0517' },
  'No Show':              { bg: '#fbe2c8', border: '#dd7a01', text: '#7c3f00' },
};
function statusColors(s){ return STATUS_COLORS[s] || STATUS_COLORS['Scheduled']; }

const SCHEDULED_STATUSES = new Set([
  'Scheduled','Confirmed','Dispatched','In Route','On Site','In Progress',
  'Waiting on Parts','Return Trip Required','Completed','Cannot Complete'
]);
function isScheduledSA(sa){ return SCHEDULED_STATUSES.has(sa.Status) && !!sa.SchedStartTime; }
function isUnscheduledSA(sa){ return !sa.Status || sa.Status === 'None' || !sa.SchedStartTime; }

// ───────────────────────────────────────────────────────────────────
// Date / time helpers
// ───────────────────────────────────────────────────────────────────
function toISODate(d){
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}
function fromISODate(s){
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
}
function addDays(d, n){ const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function formatDateLong(d){
  return d.toLocaleDateString('en-US', { weekday:'short', month:'long', day:'numeric', year:'numeric' });
}
function formatDateUpper(d){
  return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric', year:'numeric' }).toUpperCase();
}
function saIsOnDate(sa, isoDate){
  if(!sa.SchedStartTime) return false;
  const d = new Date(sa.SchedStartTime);
  return !isNaN(d) && toISODate(d) === isoDate;
}

// Hour-as-decimal helpers, parameterized on the visible window
// [visStart, visEnd] (inclusive labels — visEnd label = hour visEnd,
// rendered at fraction 1.0 by convention). Width per hour bucket =
// 1 / (visEnd - visStart + 1) so 24 buckets across the lane.
function hourDecimal(dtStr){
  if(!dtStr) return null;
  const d = new Date(dtStr);
  if(isNaN(d)) return null;
  return d.getHours() + d.getMinutes() / 60;
}
function hourToFraction(h, visStart, visEnd){
  const span = visEnd - visStart + 1;
  return Math.max(0, Math.min(1, (h - visStart) / span));
}
function fractionToHour(f, visStart, visEnd){
  const span = visEnd - visStart + 1;
  return visStart + f * span;
}
function fractionToDateTime(frac, isoDate, visStart, visEnd){
  const totalMins = Math.round(fractionToHour(frac, visStart, visEnd) * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  const d = fromISODate(isoDate);
  d.setHours(h, m, 0, 0);
  // Preserve the local timezone offset on the way back out — toISOString
  // would shift to UTC and the chip label would read wrong.
  const tz = -d.getTimezoneOffset();
  const sign = tz >= 0 ? '+' : '-';
  const abs = Math.abs(tz);
  const pad = (n) => String(n).padStart(2,'0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T`
       + `${pad(d.getHours())}:${pad(d.getMinutes())}:00`
       + `${sign}${pad(Math.floor(abs/60))}:${pad(abs % 60)}`;
}
function durationHours(sa){
  if(sa.Duration) return Number(sa.Duration);
  if(sa.SchedStartTime && sa.SchedEndTime){
    const a = new Date(sa.SchedStartTime).getTime();
    const b = new Date(sa.SchedEndTime).getTime();
    if(!isNaN(a) && !isNaN(b) && b > a) return (b - a) / 3600000;
  }
  return 2;
}

// ───────────────────────────────────────────────────────────────────
// Display helpers
// ───────────────────────────────────────────────────────────────────
function saAddress(sa, wo){
  const street = sa.Street || wo?.Street;
  const city   = sa.City   || wo?.City;
  const state  = sa.State  || wo?.State;
  if(!street && !city) return sa.Subject || '(no address)';
  return [street, city, state].filter(Boolean).join(', ');
}
function workTypeName(sa){
  if(!sa.WorkTypeId) return '';
  const wt = ORG().get('WorkType', sa.WorkTypeId);
  return wt?.Name || '';
}
function fmtTime(dtStr){
  if(!dtStr) return '';
  return new Date(dtStr).toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
}
function fmtDateTime(dtStr){
  if(!dtStr) return '—';
  const d = new Date(dtStr);
  return d.toLocaleString('en-US', {month:'numeric',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
}

// ───────────────────────────────────────────────────────────────────
// Lane builder — one row per active ServiceResource, grouped by
// ServiceTerritory via ServiceTerritoryMember.TerritoryType='P'.
// Resources without ANY primary territory membership are silently
// dropped (real FSL behavior — every resource has at least one
// primary territory).
// ───────────────────────────────────────────────────────────────────
const COLOR_PALETTE = ['#5867e8','#2e844a','#a96504','#0176d3','#9a3324','#0d9488','#7e3ed8','#a05a00'];
function colorFor(id){
  let h = 0;
  for(const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return COLOR_PALETTE[Math.abs(h) % COLOR_PALETTE.length];
}
function initialsFor(name){
  if(!name) return '?';
  const parts = String(name).split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}
function roleFor(r){
  if(!r) return '';
  if(r.ResourceType === 'E') return 'Equipment';
  if(r.ResourceType === 'C') return 'Crew';
  if(r.Description) return r.Description.length > 32 ? r.Description.slice(0,32) + '…' : r.Description;
  return r.ResourceType === 'T' ? 'Installer' : '';
}
function buildLanes(){
  const territories = ORG().query('ServiceTerritory', {where: r => r.IsActive !== false});
  const resources   = ORG().query('ServiceResource',  {where: r => r.IsActive !== false});
  const memberships = ORG().query('ServiceTerritoryMember', {});

  // C20/Q38 Pass 3 — crews render as schedulable lanes. The seed models crews
  // as ServiceCrew + ServiceCrewMember rows (there are NO ResourceType='C'
  // ServiceResource rows), so crew lanes are sourced from ServiceCrew
  // directly. Each crew anchors to its leader's primary territory (first
  // member with a primary membership as fallback). This was the live-demo
  // defect: crews never appeared because lanes were built exclusively from
  // ServiceResource × primary ServiceTerritoryMember.
  const crews       = ORG().query('ServiceCrew', {where: c => c.IsActive !== false});
  const crewMembers = ORG().query('ServiceCrewMember', {});
  const primaryTerritoryOf = (resourceId) => {
    const m = memberships.find(m => m.ServiceResourceId === resourceId && m.TerritoryType === 'P');
    return m ? m.ServiceTerritoryId : null;
  };
  const crewLanesByTerritory = {};
  for(const crew of crews){
    const members = crewMembers.filter(cm => cm.ServiceCrewId === crew.Id);
    if(!members.length) continue;
    const leader = members.find(m => m.IsLeader) || members[0];
    const tid = primaryTerritoryOf(leader.TechnicianId)
      || members.map(m => primaryTerritoryOf(m.TechnicianId)).find(Boolean);
    if(!tid) continue;
    (crewLanesByTerritory[tid] = crewLanesByTerritory[tid] || []).push({
      id: crew.Id, name: crew.Name,
      role: `Crew · ${members.length} member${members.length === 1 ? '' : 's'}`,
      initials: initialsFor(crew.Name), color: colorFor(crew.Id),
      type: 'C', kind: 'crew',
      memberResourceIds: members.map(m => m.TechnicianId),
      leaderResourceId: leader.TechnicianId,
    });
  }

  return territories.map(t => {
    const memberIds = memberships
      .filter(m => m.ServiceTerritoryId === t.Id && m.TerritoryType === 'P')
      .map(m => m.ServiceResourceId);
    const seen = new Set();
    const laneRes = memberIds
      .map(id => resources.find(r => r.Id === id))
      .filter(r => r && r.ResourceType !== 'C' && r.ResourceType !== 'E' && !seen.has(r.Id) && (seen.add(r.Id), true))
      .map(r => ({
        id: r.Id, name: r.Name, role: roleFor(r),
        initials: initialsFor(r.Name), color: colorFor(r.Id),
        type: r.ResourceType, kind: 'tech',
      }));
    const laneCrews = crewLanesByTerritory[t.Id] || [];
    return { id: t.Id, name: t.Name, tz: t.Description || '', resources: [...laneRes, ...laneCrews] };
  }).filter(l => l.resources.length > 0);
}

// ───────────────────────────────────────────────────────────────────
// DispatchConsole component
// ───────────────────────────────────────────────────────────────────
function DispatchConsole(){
  useOrg();
  usePerms();

  // Hard-stop on the page if perms forbid SA reads.
  if(PERMS() && !PERMS().can('read', 'ServiceAppointment')){
    return (
      <div style={{padding:'64px 24px', textAlign:'center', color:'#706e6b'}}>
        <div style={{fontSize:48, marginBottom:12}}>🔒</div>
        <h2 style={{margin:0, color:'#16325c'}}>No access</h2>
        <div style={{marginTop:6}}>You don't have permission to view Service Appointments.</div>
      </div>
    );
  }

  const lanes = buildLanes();
  const allSAs = ORG().query('ServiceAppointment', {});

  // Day initial — first future-or-today seeded date, else latest.
  const todayISO = toISODate(new Date());
  const initialDay = useMemo(() => {
    const dates = allSAs
      .filter(sa => sa.SchedStartTime)
      .map(sa => toISODate(new Date(sa.SchedStartTime)))
      .sort();
    if(!dates.length) return todayISO;
    const future = dates.find(d => d >= todayISO);
    return future || dates[dates.length - 1];
  }, []); // eslint-disable-line — only on initial mount

  // ----- Component state ---------------------------------------------
  const [ganttDate, setGanttDate]       = useState(initialDay);
  const [listFilter, setListFilter]     = useState('all'); // all | unscheduled | scheduled
  const [search, setSearch]             = useState('');
  const [selectedIds, setSelectedIds]   = useState([]);
  const [territoryFilter, setTerritoryFilter] = useState('all');
  const [hoveredSA, setHoveredSA]       = useState(null);
  const [resizingChip, setResizingChip] = useState(null);
  const [movingChip, setMovingChip]     = useState(null);
  const [dragOver, setDragOver]         = useState(null);
  const [dragSourceId, setDragSourceId] = useState(null);
  const [lightboxSAId, setLightboxSAId] = useState(null);
  // C20/Q37: Adjust Duration modal + context menu
  const [adjustDurSAId, setAdjustDurSAId] = useState(null);
  const [contextMenu, setContextMenu] = useState(null); // {saId, x, y}
  // C20/Q38: Resource Type filter (both on by default)
  const [showTechs, setShowTechs] = useState(true);
  const [showCrews, setShowCrews] = useState(true);
  const [collapsedTerritories, setCollapsedTerritories] = useState(() => new Set());
  // Resource search — narrows the visible lane set within each
  // territory. Empty territories are kept on screen so the user can see
  // which territories aren't in the result set, mirroring the real
  // FSL dispatcher console behavior.
  const [resourceSearch, setResourceSearch] = useState('');
  // Visible hour range — defaults to the full day. The filter popover's
  // HOURS slider rewrites this; chips outside the range get clipped.
  const [visStart, setVisStart] = useState(BASE_DAY_START);
  const [visEnd,   setVisEnd]   = useState(BASE_DAY_END);
  // Filter popover visibility + active sub-tab.
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterTab,  setFilterTab]  = useState('HOURS');
  // View mode — Daily renders one day's lane; Weekly renders 7 days
  // side-by-side starting at ganttDate. Real FSL also supports this
  // toggle in the date-nav cluster, so the demo wires it through to
  // the same component without forking the gantt body.
  const [viewMode, setViewMode] = useState('Daily'); // 'Daily' | 'Weekly'

  const ganttRef = useRef(null);
  const [ganttBodyWidth, setGanttBodyWidth] = useState(900);
  useEffect(() => {
    if(!ganttRef.current) return;
    const ro = new ResizeObserver(entries => {
      for(const e of entries){
        const w = e.contentRect.width - 220; // resource label column
        if(w > 0) setGanttBodyWidth(w);
      }
    });
    ro.observe(ganttRef.current);
    return () => ro.disconnect();
  }, []);

  // ----- Derived data ------------------------------------------------
  const visibleHourCount = visEnd - visStart + 1;
  const hourLabels = Array.from({length: visibleHourCount}, (_, i) => hourLabel(visStart + i));

  // Date range — Daily is just ganttDate; Weekly is a 7-day band
  // starting at ganttDate (mirrors the FSL screenshot where May 2 (Sat)
  // is the first column of a 7-day window). Day count drives chip
  // positioning and drag-drop math everywhere downstream.
  const dateList = useMemo(() => {
    if(viewMode === 'Weekly'){
      const d0 = fromISODate(ganttDate);
      return Array.from({length: 7}, (_, i) => toISODate(addDays(d0, i)));
    }
    return [ganttDate];
  }, [viewMode, ganttDate]);
  const dayCount = dateList.length;
  const totalCells = dayCount * visibleHourCount;

  const ql = search.trim().toLowerCase();
  const visibleSAs = allSAs.filter(sa => {
    if(listFilter === 'unscheduled' && !isUnscheduledSA(sa)) return false;
    if(listFilter === 'scheduled'   && !isScheduledSA(sa))   return false;
    if(territoryFilter !== 'all' && sa.ServiceTerritoryId !== territoryFilter) return false;
    if(!ql) return true;
    const wo = sa.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null;
    const hay = [
      sa.AppointmentNumber, sa.Subject, sa.Status,
      saAddress(sa, wo), workTypeName(sa),
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(ql);
  });

  // SAs that fall on any date in the visible range. Each SA carries
  // a dayIndex into dateList so chip positioning can pick the right
  // day-column without re-deriving it downstream.
  // C20/Q38 Pass 3 — __laneId resolves which lane the chip renders in:
  // crew-assigned SAs (any AssignedResource row carrying ServiceCrewId)
  // land on the CREW lane; everything else uses the AssignedResource__c
  // quick-view pointer (the technician lane).
  const crewLaneBySA = {};
  for(const ar of ORG().query('AssignedResource', {})){
    if(ar.ServiceCrewId && ar.ServiceAppointmentId){
      crewLaneBySA[ar.ServiceAppointmentId] = ar.ServiceCrewId;
    }
  }
  const ganttSAs = allSAs.flatMap(sa => {
    if(!sa.SchedStartTime) return [];
    const isoDate = toISODate(new Date(sa.SchedStartTime));
    const idx = dateList.indexOf(isoDate);
    if(idx === -1) return [];
    return [{...sa, __dayIndex: idx, __laneId: crewLaneBySA[sa.Id] || sa.AssignedResource__c}];
  });
  const visibleLanes = territoryFilter === 'all'
    ? lanes
    : lanes.filter(l => l.id === territoryFilter);

  const allCount = allSAs.length;
  const unschedCount = allSAs.filter(isUnscheduledSA).length;
  const schedCount   = allSAs.filter(isScheduledSA).length;

  // Now-line indicator — only renders if today is in the visible range
  // AND the current hour is within the visible hour window. nowDayIndex
  // tells the lane which day-column to draw in; nowHourFrac is the
  // fraction within that day's hour cells.
  const isToday = ganttDate === todayISO;
  const nowDayIndex = dateList.indexOf(todayISO);
  const nowHourFrac = (() => {
    if(nowDayIndex === -1) return -1;
    const h = new Date().getHours() + new Date().getMinutes()/60;
    if(h < visStart || h > visEnd + 1) return -1;
    return hourToFraction(h, visStart, visEnd);
  })();

  const territoryOptions = ORG()
    .query('ServiceTerritory', {where: r => r.IsActive !== false})
    .map(t => ({id: t.Id, label: t.Name}));

  // ----- Drag suppression of native drag image -----------------------
  const TRANSPARENT_DRAG_IMAGE = useRef(null);
  if(!TRANSPARENT_DRAG_IMAGE.current && typeof Image !== 'undefined'){
    const img = new Image();
    img.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
    TRANSPARENT_DRAG_IMAGE.current = img;
  }
  const suppressNativeDragImage = (e) => {
    const img = TRANSPARENT_DRAG_IMAGE.current;
    if(img && e.dataTransfer.setDragImage){
      try { e.dataTransfer.setDragImage(img, 0, 0); } catch(_) {}
    }
  };

  // ----- Drop math ---------------------------------------------------
  const computeDropFraction = (e) => {
    const rect = ganttRef.current?.getBoundingClientRect();
    if(!rect) return 0;
    const LABEL_W = 220;
    const x = Math.max(0, e.clientX - rect.left - LABEL_W);
    return Math.max(0, Math.min(1, x / Math.max(1, ganttBodyWidth)));
  };

  // ----- Drag handlers ----------------------------------------------
  const onDragStartList = (e, sa) => {
    setDragSourceId(sa.Id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', sa.Id);
    suppressNativeDragImage(e);
  };
  const onDragStartGantt = (e, sa) => {
    setDragSourceId(sa.Id);
    setMovingChip({id: sa.Id});
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', sa.Id);
    suppressNativeDragImage(e);
  };
  const onDragOverLane = (e, resourceId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOver({ resourceId, frac: computeDropFraction(e), sourceId: dragSourceId });
  };
  const onDropOnLane = (e, resourceId) => {
    e.preventDefault();
    const saId = e.dataTransfer.getData('text/plain') || dragSourceId;
    setDragOver(null); setMovingChip(null); setDragSourceId(null);
    if(!saId) return;
    const sa = ORG().get('ServiceAppointment', saId);
    if(!sa) return;
    // Drop fraction is across the whole multi-day lane. Pick which day
    // the cursor landed in, then map the remaining fraction to an hour
    // within that day's [visStart..visEnd+1] window.
    const frac = computeDropFraction(e);
    const dayIdx = Math.min(dayCount - 1, Math.floor(frac * dayCount));
    const fracInDay = (frac * dayCount) - dayIdx;
    const targetDate = dateList[dayIdx];
    const dur = durationHours(sa);
    const startStr = fractionToDateTime(fracInDay, targetDate, visStart, visEnd);
    const endHour = fractionToHour(fracInDay, visStart, visEnd) + dur;
    const endFrac = hourToFraction(Math.min(visEnd + 1, endHour), visStart, visEnd);
    const endStr = fractionToDateTime(endFrac, targetDate, visStart, visEnd);
    scheduleSA(saId, resourceId, startStr, endStr);
  };

  // ----- Resize chip -------------------------------------------------
  // The resize handle drags the chip's right edge. Its position is
  // expressed in lane-fraction space (0..1 across all visible days), so
  // it needs the chip's day index baked in or the resize would jump
  // when the chip is in a non-first day-column.
  const onResizeStart = (e, sa) => {
    e.stopPropagation(); e.preventDefault();
    const isoDate = toISODate(new Date(sa.SchedStartTime));
    const dayIdx = dateList.indexOf(isoDate);
    if(dayIdx === -1) return;
    const startH = hourDecimal(sa.SchedStartTime) || 0;
    const startInDay = hourToFraction(startH, visStart, visEnd);
    const startFrac = (dayIdx + startInDay) / dayCount;
    setResizingChip({
      id: sa.Id,
      startFrac,
      dayIdx,
      origDur: durationHours(sa),
    });
  };
  useEffect(() => {
    if(!resizingChip) return;
    const onMove = (e) => {
      const rect = ganttRef.current?.getBoundingClientRect();
      if(!rect) return;
      const LABEL_W = 220;
      const x = Math.max(0, e.clientX - rect.left - LABEL_W);
      const frac = Math.max(resizingChip.startFrac + 0.5/(visibleHourCount * dayCount),
                            Math.min(1, x / ganttBodyWidth));
      // Convert end fraction back to a (day, hour) pair on the same
      // day-column; if the user drags past a day boundary, clamp end to
      // the rightmost visible hour of the chip's day.
      const fracInDay = Math.min(1, (frac * dayCount) - resizingChip.dayIdx);
      const startInDay = (resizingChip.startFrac * dayCount) - resizingChip.dayIdx;
      const newDur = (fractionToHour(fracInDay, visStart, visEnd)
                    - fractionToHour(startInDay, visStart, visEnd));
      const endStr = fractionToDateTime(fracInDay, dateList[resizingChip.dayIdx], visStart, visEnd);
      try {
        ORG().update('ServiceAppointment', resizingChip.id, {
          // Jun-12 review: a duration resize updates Scheduled End only, not the arrival window.
          SchedEndTime: endStr,
          Duration: Math.max(0.25, Math.round(newDur * 4) / 4),
        });
      } catch(err){ /* swallow per-frame errors */ }
    };
    const onUp = () => setResizingChip(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizingChip, ganttDate, ganttBodyWidth, visStart, visEnd, visibleHourCount, dayCount, dateList]);

  // ----- Selection / dispatch / unschedule ---------------------------
  const toggleSelect = (id) =>
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const onDispatchSelected = useCallback(() => {
    if(!selectedIds.length) return;
    selectedIds.forEach(id => {
      try { ORG().update('ServiceAppointment', id, { Status: 'Dispatched' }); }
      catch(err){ console.error('Dispatch failed for', id, err); }
    });
    pushToast({msg:`Dispatched ${selectedIds.length} appointment${selectedIds.length===1?'':'s'}`, kind:'success'});
    setSelectedIds([]);
  }, [selectedIds]);
  const onUnscheduleSelected = useCallback(() => {
    if(!selectedIds.length) return;
    selectedIds.forEach(id => unscheduleSA(id));
    pushToast({msg:`Unscheduled ${selectedIds.length} appointment${selectedIds.length===1?'':'s'}`, kind:'info'});
    setSelectedIds([]);
  }, [selectedIds]);

  // ----- Day nav -----------------------------------------------------
  // Step matches the visible window — Weekly steps by 7, Daily by 1.
  const navStep = viewMode === 'Weekly' ? 7 : 1;
  const prevDay = () => setGanttDate(d => toISODate(addDays(fromISODate(d), -navStep)));
  const nextDay = () => setGanttDate(d => toISODate(addDays(fromISODate(d), +navStep)));
  const goToday = () => setGanttDate(todayISO);
  const displayDate = fromISODate(ganttDate);

  // ----- Territory collapse toggle -----------------------------------
  const toggleTerritory = (tid) => {
    setCollapsedTerritories(prev => {
      const next = new Set(prev);
      if(next.has(tid)) next.delete(tid); else next.add(tid);
      return next;
    });
  };

  // ───────────────────────────────────────────────────────────────────
  // Render
  // ───────────────────────────────────────────────────────────────────
  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', minHeight:0,
                  overflow:'hidden', background:'#f3f3f3' }}>
      {/* ── Top chrome (GANTT/MAP tabs + KPI) ── */}
      <div style={{ background:'#fff', borderBottom:'1px solid #dddbda', display:'flex',
                    alignItems:'center', justifyContent:'space-between',
                    padding:'0 16px', height:40, flexShrink:0 }}>
        <div style={{ display:'flex' }}>
          {['GANTT','MAP'].map(t => (
            <div key={t}
              style={{ padding:'0 14px', height:40, display:'flex', alignItems:'center',
                       fontSize:12, fontWeight:700,
                       color: t==='GANTT'?'#0176d3':'#706e6b',
                       borderBottom: t==='GANTT'?'2px solid #0176d3':'2px solid transparent',
                       cursor:'pointer', letterSpacing:'0.04em' }}>
              {t}
            </div>
          ))}
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:14, fontSize:11, color:'#3e3e3c' }}>
          <span style={{color:'#04844b', fontWeight:600}}>✓ {schedCount}/{allCount} scheduled</span>
          <span>⚠ {unschedCount} unscheduled</span>
        </div>
      </div>

      <div style={{ display:'flex', flex:1, minHeight:0, overflow:'hidden' }}>
        {/* ───── LEFT PANEL ───── */}
        <DispatchSidebar
          allCount={allCount} unschedCount={unschedCount} schedCount={schedCount}
          listFilter={listFilter} setListFilter={setListFilter}
          territoryFilter={territoryFilter} setTerritoryFilter={setTerritoryFilter}
          territoryOptions={territoryOptions}
          search={search} setSearch={setSearch}
          selectedIds={selectedIds} setSelectedIds={setSelectedIds}
          toggleSelect={toggleSelect}
          onDispatchSelected={onDispatchSelected}
          onUnscheduleSelected={onUnscheduleSelected}
          visibleSAs={visibleSAs}
          onDragStartList={onDragStartList}
          onOpenLightbox={(saId) => setLightboxSAId(saId)}
          displayDate={displayDate}
        />

        {/* ───── RIGHT GANTT ───── */}
        <div style={{ flex:1, display:'flex', flexDirection:'column',
                      overflow:'hidden', background:'#fff' }}>
          {/* Date nav + filter */}
          <div style={{ height:42, display:'flex', alignItems:'center',
                        justifyContent:'space-between', padding:'0 16px',
                        borderBottom:'1px solid #dddbda', flexShrink:0,
                        position:'relative' }}>
            <div style={{ display:'flex', gap:8, alignItems:'center', position:'relative' }}>
              <div style={{ display:'flex', alignItems:'center', gap:6,
                            border:'1px solid #c9c7c5', borderRadius:4,
                            padding:'3px 8px', fontSize:11,
                            background:'#fff' }}>
                <span style={{opacity:0.6}}>👤</span>
                <input
                  type="text"
                  value={resourceSearch}
                  onChange={e => setResourceSearch(e.target.value)}
                  placeholder="Search resources"
                  style={{ border:'none', background:'transparent', outline:'none',
                           fontSize:11, width:140, color:'#080707',
                           padding:0 }} />
                {resourceSearch && (
                  <span onClick={() => setResourceSearch('')}
                    title="Clear resource search"
                    style={{ cursor:'pointer', color:'#706e6b', fontSize:13,
                             lineHeight:1, padding:'0 2px' }}>×</span>
                )}
              </div>
              <button
                onClick={() => setFilterOpen(o => !o)}
                style={{ display:'flex', alignItems:'center', gap:4,
                         border:'1px solid #c9c7c5', borderRadius:4,
                         padding:'4px 8px', fontSize:11,
                         color:'#706e6b', background: filterOpen ? '#eaf5fe' : '#fff',
                         cursor:'pointer' }}
                title="Gantt display options">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>
                <span>Filter</span>
              </button>
              {filterOpen && (
                <FilterPopover
                  visStart={visStart} visEnd={visEnd}
                  setVisStart={setVisStart} setVisEnd={setVisEnd}
                  territoryFilter={territoryFilter}
                  setTerritoryFilter={setTerritoryFilter}
                  territoryOptions={territoryOptions}
                  filterTab={filterTab} setFilterTab={setFilterTab}
                  showTechs={showTechs} setShowTechs={setShowTechs}
                  showCrews={showCrews} setShowCrews={setShowCrews}
                  onClose={() => setFilterOpen(false)}
                />
              )}
            </div>
            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
              <button onClick={prevDay}
                style={{ width:28, height:28, border:'1px solid #c9c7c5', borderRadius:4,
                         background:'#fff', cursor:'pointer', fontSize:13 }}>◀</button>
              <span style={{ fontSize:14, fontWeight:700, color:'#080707',
                              minWidth:280, textAlign:'center' }}>
                {viewMode === 'Weekly'
                  ? `${formatDateLong(displayDate)} – ${formatDateLong(fromISODate(dateList[dateList.length-1]))}`
                  : formatDateLong(displayDate)}
              </span>
              <button onClick={nextDay}
                style={{ width:28, height:28, border:'1px solid #c9c7c5', borderRadius:4,
                         background:'#fff', cursor:'pointer', fontSize:13 }}>▶</button>
              <button onClick={goToday}
                style={{ padding:'4px 12px', border:'1px solid #c9c7c5', borderRadius:4,
                         background: isToday?'#eaf5fe':'#fff', cursor:'pointer',
                         fontSize:11, fontWeight:600,
                         color: isToday?'#0176d3':'#080707' }}>Today</button>
              <select value={viewMode} onChange={e => setViewMode(e.target.value)}
                style={{ border:'1px solid #c9c7c5', borderRadius:4, fontSize:11,
                                padding:'4px 6px', outline:'none', background:'#fff' }}>
                <option value="Daily">Daily</option>
                <option value="Weekly">Weekly</option>
              </select>
            </div>
          </div>

          {/* Gantt body. Outer wrapper provides viewport padding so the
              schedule isn't flush against the chrome / right edge.
              The inner panel carries left+right borders so the schedule
              reads as a contained widget instead of bleeding into the
              page background. */}
          <div style={{ flex:1, overflowY:'auto', overflowX:'hidden',
                        position:'relative', padding:'0 16px',
                        background:'#f3f3f3' }}>
            <div ref={ganttRef} style={{ position:'relative',
                                          background:'#fff',
                                          borderLeft:'1px solid #dddbda',
                                          borderRight:'1px solid #dddbda' }}>
              {/* Sticky time header. Built as flex-row "table" cells so
                  each label centers within its span and aligns
                  pixel-perfect with the lane grid beneath:
                    • Weekly top row: 7 day cells (one per date), each
                      flex:1 so they distribute evenly.
                    • Hour-label row: cells whose width is computed from
                      labelEvery × (1 / totalCells) so a label that
                      represents N hours occupies that many lane cells
                      worth of width. visibleHourCount % labelEvery
                      remainders get a slightly narrower trailing cell
                      per day so the totals still sum to 100%. */}
              <TimeHeader
                viewMode={viewMode}
                dateList={dateList} dayCount={dayCount} visStart={visStart}
                visEnd={visEnd} visibleHourCount={visibleHourCount}
                totalCells={totalCells} todayISO={todayISO}
                displayDate={displayDate} />

              {/* Lanes by territory. Resource search trims each
                  territory's resource list; territories with zero
                  matches are still rendered (header only) so the
                  user can see *where* matches are missing instead of
                  having entire territories vanish silently. */}
              {(() => {
                const rsq = resourceSearch.trim().toLowerCase();
                return visibleLanes.map(territory => {
                  // C20/Q38 Pass 3 — Resource Type filter (Technician / Crew,
                  // both checked by default) applies BEFORE the name search.
                  const typeFiltered = territory.resources.filter(r =>
                    r.kind === 'crew' ? showCrews : showTechs);
                  const matchingResources = rsq
                    ? typeFiltered.filter(r =>
                        (r.name || '').toLowerCase().includes(rsq)
                        || (r.role || '').toLowerCase().includes(rsq))
                    : typeFiltered;
                  const collapsed = collapsedTerritories.has(territory.id);
                  const tSAs = ganttSAs.filter(sa =>
                    matchingResources.some(r => r.id === (sa.__laneId || sa.AssignedResource__c)));
                  const utilPct = matchingResources.length > 0
                    ? Math.round((tSAs.length / matchingResources.length) * 50)
                    : 0;
                  const showingFiltered = rsq && matchingResources.length !== territory.resources.length;
                  return (
                    <div key={territory.id}>
                      <div style={{ display:'flex', alignItems:'stretch',
                                    background:'#f3f6fa', borderBottom:'1px solid #dddbda',
                                    borderTop:'1px solid #dddbda',
                                    height:30, minHeight:30 }}>
                        <div
                          onClick={() => toggleTerritory(territory.id)}
                          style={{ width:220, flexShrink:0, display:'flex',
                                   alignItems:'center', gap:6, padding:'0 12px',
                                   borderRight:'1px solid #dddbda', cursor:'pointer',
                                   userSelect:'none' }}>
                          <span style={{ fontSize:14, fontWeight:600, color:'#0176d3',
                                         width:12, display:'inline-block', textAlign:'center' }}>
                            {collapsed ? '+' : '−'}
                          </span>
                          <span style={{ fontSize:12, fontWeight:700, color:'#080707' }}>
                            {territory.name}
                          </span>
                        </div>
                        <div style={{ flex:1, display:'flex', alignItems:'center',
                                      justifyContent:'space-between', padding:'0 12px' }}>
                          <span style={{ fontSize:11, color:'#706e6b' }}>
                            Utilization:{' '}
                            <b style={{ color: tSAs.length > 0 ? '#04844b' : '#706e6b' }}>
                              {utilPct}%
                            </b>
                          </span>
                          <span style={{ fontSize:10, color:'#706e6b' }}>
                            {showingFiltered
                              ? `${matchingResources.length} of ${territory.resources.length} resource${territory.resources.length===1?'':'s'}`
                              : `${territory.resources.length} resource${territory.resources.length===1?'':'s'}`}
                            {territory.tz ? ` · ${territory.tz}` : ''}
                          </span>
                        </div>
                      </div>

                      {!collapsed && matchingResources.map(resource => (
                        <ResourceLane key={resource.id}
                          resource={resource}
                          territoryId={territory.id}
                          sasOnDay={ganttSAs}
                          visStart={visStart} visEnd={visEnd}
                          visibleHourCount={visibleHourCount}
                          dateList={dateList} dayCount={dayCount} totalCells={totalCells}
                          todayISO={todayISO}
                          workStart={WORK_HOURS_START} workEnd={WORK_HOURS_END}
                          nowDayIndex={nowDayIndex} nowHourFrac={nowHourFrac}
                          dragOver={dragOver}
                          movingChipId={movingChip?.id}
                          onDragOver={onDragOverLane}
                          onDrop={onDropOnLane}
                          onDragStartGantt={onDragStartGantt}
                          onResizeStart={onResizeStart}
                          onOpenLightbox={(saId) => setLightboxSAId(saId)}
                          hoveredSA={hoveredSA} setHoveredSA={setHoveredSA}
                          onContextMenu={(ctx) => setContextMenu(ctx)}
                        />
                      ))}
                      {!collapsed && rsq && matchingResources.length === 0 && (
                        <div style={{ padding:'10px 12px 10px 232px',
                                       fontSize:11, color:'#a8a7a5',
                                       fontStyle:'italic',
                                       borderBottom:'1px solid #f3f3f3' }}>
                          No resources in this territory match
                          “<span style={{color:'#3e3e3c'}}>{resourceSearch}</span>”.
                        </div>
                      )}
                    </div>
                  );
                });
              })()}

              {ganttSAs.length === 0 && visibleLanes.length > 0 && (
                <div style={{ padding:'24px', textAlign:'center', color:'#706e6b', fontSize:13 }}>
                  <div>No appointments scheduled for {viewMode === 'Weekly'
                    ? `the week of ${formatDateLong(displayDate)}`
                    : formatDateLong(displayDate)}.</div>
                  <div style={{ fontSize:12, color:'#a8a7a5', marginTop:4 }}>
                    Drag appointments from the left panel to schedule them here.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer hint */}
      <div style={{ background:'#eaf5fe', borderTop:'1px solid #cfe9fe',
                    padding:'5px 16px', fontSize:11, color:'#0176d3', display:'flex',
                    gap:20, alignItems:'center', flexShrink:0 }}>
        <span><b>Drag</b> from the left list onto a technician or crew lane to schedule. <b>Right-click</b> a chip to Adjust Duration. <b>Double-click</b> a chip to open the appointment.</span>
        <span>Use <b>◀ ▶</b> to change days.</span>
      </div>

      {lightboxSAId && (
        <DispatchLightbox saId={lightboxSAId} onClose={() => setLightboxSAId(null)} />
      )}
      {/* C20/Q37: Adjust Duration modal */}
      {adjustDurSAId && <AdjustDurationModal saId={adjustDurSAId} onClose={()=>setAdjustDurSAId(null)} />}
      {/* C20: Right-click context menu */}
      {contextMenu && (
        <div style={{position:'fixed',top:contextMenu.y,left:contextMenu.x,zIndex:9999,background:'#fff',border:'1px solid #c9c7c5',borderRadius:6,boxShadow:'0 4px 16px rgba(0,0,0,.18)',minWidth:160,overflow:'hidden'}}
          onMouseLeave={()=>setContextMenu(null)}>
          <div onClick={()=>{setLightboxSAId(contextMenu.saId);setContextMenu(null);}} style={{padding:'10px 16px',fontSize:13,cursor:'pointer',color:'#16325c'}} onMouseEnter={e=>e.currentTarget.style.background='#f3f2f2'} onMouseLeave={e=>e.currentTarget.style.background=''}>Edit</div>
          <div onClick={()=>{setAdjustDurSAId(contextMenu.saId);setContextMenu(null);}} style={{padding:'10px 16px',fontSize:13,cursor:'pointer',color:'#16325c',borderTop:'1px solid #ecebea'}} onMouseEnter={e=>e.currentTarget.style.background='#f3f9ff'} onMouseLeave={e=>e.currentTarget.style.background=''}>Adjust Duration</div>
        </div>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// TimeHeader — flex-row "table" header for the gantt body.
// Replaces the prior absolutely-positioned label set so labels center
// within their span and stay aligned with lane cells regardless of
// view mode (Daily / Weekly).
// ───────────────────────────────────────────────────────────────────
function TimeHeader({
  viewMode, dateList, dayCount, visStart, visEnd,
  visibleHourCount, totalCells, todayISO, displayDate,
}){
  // Daily renders one label per hour; Weekly caps at ~4 labels per day.
  const labelEvery = viewMode === 'Weekly'
    ? Math.max(1, Math.ceil(visibleHourCount / 4))
    : 1;
  // Build hour-label cells. Each cell carries a width fraction that maps
  // back to its slice of the lane (labelEvery / totalCells, with the
  // tail cell of each day clamped to whatever remains).
  const hourCells = [];
  for(let di = 0; di < dayCount; di++){
    for(let i = 0; i < visibleHourCount; i += labelEvery){
      const widthHours = Math.min(labelEvery, visibleHourCount - i);
      const widthFrac = widthHours / totalCells;
      const h = visStart + i;
      hourCells.push({
        key: `${di}-${i}`,
        widthFrac,
        label: hourLabel(h),
        isDayStart: i === 0 && di > 0,
      });
    }
  }
  return (
    <div style={{ display:'flex', position:'sticky', top:0, zIndex:10,
                  background:'#fff', borderBottom:'1px solid #dddbda',
                  boxShadow:'0 1px 2px rgba(0,0,0,.04)' }}>
      <div style={{ width:220, flexShrink:0, borderRight:'1px solid #dddbda',
                    background:'#fafaf9', display:'flex', alignItems:'center',
                    padding:'4px 12px', height:48 }}>
        <div style={{ background:'#0176d3', color:'#fff', borderRadius:3,
                      padding:'3px 9px', fontSize:11, fontWeight:700 }}>
          {visibleHourCount}h × {dayCount}d
        </div>
      </div>
      <div style={{ flex:1, display:'flex', flexDirection:'column', height:48, background:'#fff' }}>
        {/* Top row — date band(s). Each cell uses flex:1 so day columns
            distribute evenly across the available width. */}
        <div style={{ display:'flex', height:24, borderBottom:'1px solid #f3f3f3' }}>
          {viewMode === 'Weekly' ? (
            dateList.map((isoDate, di) => {
              const d = fromISODate(isoDate);
              const label = d.toLocaleDateString('en-US', {weekday:'short'}).toUpperCase()
                          + `, ${d.getDate()}`;
              const isWeekendDay = d.getDay() === 0 || d.getDay() === 6;
              const isTodayCol = isoDate === todayISO;
              return (
                <div key={isoDate} style={{
                  flex:1, display:'flex', alignItems:'center', justifyContent:'center',
                  fontSize:10, fontWeight:700, color: isTodayCol ? '#0176d3' : '#3e3e3c',
                  letterSpacing:'0.05em',
                  background: isTodayCol ? '#eaf5fe' : (isWeekendDay ? '#f7f7f6' : '#fafaf9'),
                  borderLeft: di > 0 ? '1px solid #a8a7a5' : 'none',
                  userSelect:'none',
                }}>{label}</div>
              );
            })
          ) : (
            <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center',
                          fontSize:10, fontWeight:700, color:'#3e3e3c',
                          letterSpacing:'0.05em', background:'#fafaf9',
                          userSelect:'none' }}>
              {formatDateUpper(displayDate)}
            </div>
          )}
        </div>
        {/* Bottom row — hour labels. Each cell width sums to the matching
            slice of the lane below; the label sits centered. */}
        <div style={{ display:'flex', height:24 }}>
          {hourCells.map(c => (
            <div key={c.key} style={{
              width: `${c.widthFrac * 100}%`,
              display:'flex', alignItems:'center', justifyContent:'center',
              fontSize:10, color:'#706e6b',
              borderLeft: c.isDayStart ? '1px solid #a8a7a5' : 'none',
              userSelect:'none', whiteSpace:'nowrap',
            }}>{c.label}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// DispatchSidebar — left panel.
// ───────────────────────────────────────────────────────────────────
function DispatchSidebar({
  allCount, unschedCount, schedCount,
  listFilter, setListFilter,
  territoryFilter, setTerritoryFilter, territoryOptions,
  search, setSearch,
  selectedIds, toggleSelect, onDispatchSelected, onUnscheduleSelected,
  visibleSAs, onDragStartList, onOpenLightbox, displayDate,
}){
  return (
    <div style={{ width:340, flexShrink:0, background:'#fff',
                  borderRight:'1px solid #dddbda', display:'flex',
                  flexDirection:'column', overflow:'hidden' }}>
      <div style={{ padding:'10px 12px 8px', borderBottom:'1px solid #dddbda', flexShrink:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
          <select value={listFilter} onChange={e => setListFilter(e.target.value)}
            style={{ flex:1, border:'1px solid #c9c7c5', borderRadius:4,
                     padding:'6px 10px', fontSize:13, fontWeight:600,
                     color:'#080707', outline:'none', background:'#fff', cursor:'pointer' }}>
            <option value="all">All Appointments ({allCount})</option>
            <option value="unscheduled">Unscheduled ({unschedCount})</option>
            <option value="scheduled">Scheduled ({schedCount})</option>
          </select>
          <button title="List view settings"
            style={{ width:28, height:28, border:'1px solid #c9c7c5', borderRadius:4,
                     background:'#fff', cursor:'pointer', fontSize:11,
                     color:'#706e6b', flexShrink:0 }}>⚙</button>
        </div>
        <div style={{ display:'flex', gap:6, alignItems:'center', marginBottom:6 }}>
          <span style={{ fontSize:11, color:'#706e6b', fontWeight:600 }}>Territory:</span>
          <select value={territoryFilter} onChange={e => setTerritoryFilter(e.target.value)}
            style={{ fontSize:11, border:'1px solid #c9c7c5', borderRadius:3,
                     padding:'3px 6px', outline:'none', background:'#fff', flex:1 }}>
            <option value="all">All territories</option>
            {territoryOptions.map(t => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
        </div>
        <div style={{ display:'flex', gap:6, alignItems:'center', fontSize:11, color:'#706e6b' }}>
          <span>⏱ Horizon:</span>
          <span style={{ color:'#0176d3', fontWeight:600 }}>
            {displayDate.toLocaleDateString('en-US',{month:'2-digit',day:'2-digit',year:'numeric'})}
          </span>
        </div>
      </div>

      <div style={{ padding:'6px 10px', borderBottom:'1px solid #dddbda',
                    display:'flex', alignItems:'center', justifyContent:'space-between',
                    flexShrink:0 }}>
        <span style={{ fontSize:11, color:'#706e6b' }}>
          {visibleSAs.length} record{visibleSAs.length!==1?'s':''} ({selectedIds.length} selected)
        </span>
        <div style={{ display:'flex', gap:4 }}>
          <button onClick={onDispatchSelected} disabled={selectedIds.length === 0}
            style={{ fontSize:11, fontWeight:600, padding:'4px 10px',
                     border:'1px solid '+(selectedIds.length>0?'#0176d3':'#dddbda'),
                     borderRadius:4,
                     color: selectedIds.length>0?'#fff':'#a8a7a5',
                     background: selectedIds.length>0?'#0176d3':'#f3f3f3',
                     cursor: selectedIds.length>0?'pointer':'not-allowed' }}>Dispatch</button>
          <button onClick={onUnscheduleSelected} disabled={selectedIds.length === 0}
            style={{ fontSize:11, fontWeight:600, padding:'4px 10px',
                     border:'1px solid '+(selectedIds.length>0?'#c23934':'#dddbda'),
                     borderRadius:4,
                     color: selectedIds.length>0?'#c23934':'#a8a7a5',
                     background:'#fff',
                     cursor: selectedIds.length>0?'pointer':'not-allowed' }}>Unschedule</button>
        </div>
      </div>

      <div style={{ padding:'6px 10px', borderBottom:'1px solid #dddbda', flexShrink:0 }}>
        <div style={{ display:'flex', gap:6, alignItems:'center',
                      background:'#f3f3f3', borderRadius:4, padding:'5px 8px' }}>
          <span style={{opacity:0.5, fontSize:12}}>🔎</span>
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search Service Appointment…"
            style={{ border:'none', background:'transparent', outline:'none',
                     fontSize:12, flex:1, color:'#080707' }} />
        </div>
      </div>

      <div style={{ display:'grid',
                    gridTemplateColumns:'4px 16px 1fr 96px 84px',
                    padding:'6px 8px', background:'#fafaf9',
                    borderBottom:'1px solid #dddbda',
                    fontSize:10, fontWeight:700, color:'#3e3e3c',
                    letterSpacing:'0.04em', flexShrink:0 }}>
        <div></div><div></div>
        <div>APPOINTMENT</div>
        <div>WORK TYPE</div>
        <div>STATUS</div>
      </div>

      <div style={{ flex:1, overflowY:'auto' }}>
        {visibleSAs.length === 0 && (
          <div style={{ padding:'24px 16px', textAlign:'center', color:'#706e6b', fontSize:12 }}>
            {listFilter === 'unscheduled' ? 'No unscheduled appointments.'
             : listFilter === 'scheduled' ? 'No scheduled appointments.'
             : 'No service appointments found.'}
          </div>
        )}
        {visibleSAs.map(sa => {
          const c = statusColors(sa.Status);
          const wo = sa.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null;
          const wt = workTypeName(sa);
          const isSel = selectedIds.includes(sa.Id);
          return (
            <div key={sa.Id} draggable
              onDragStart={e => onDragStartList(e, sa)}
              onClick={() => toggleSelect(sa.Id)}
              style={{ display:'grid',
                       gridTemplateColumns:'4px 16px 1fr 96px 84px',
                       padding:'7px 8px', borderBottom:'1px solid #f3f3f3',
                       alignItems:'center', cursor:'grab',
                       background: isSel ? '#eef6ff' : '#fff' }}
              onMouseEnter={e => { if(!isSel) e.currentTarget.style.background = '#fafaf9'; }}
              onMouseLeave={e => { if(!isSel) e.currentTarget.style.background = '#fff'; }}>
              <div style={{ width:3, height:28, borderRadius:2, background:c.border }} />
              <input type="checkbox" checked={isSel}
                onChange={() => toggleSelect(sa.Id)} onClick={e => e.stopPropagation()}
                style={{ accentColor:'#0176d3', width:13, height:13, cursor:'pointer' }} />
              <div style={{ minWidth:0 }}>
                <a className="link" style={{ fontSize:12, fontWeight:600, color:'#0176d3',
                                              cursor:'pointer', display:'block', overflow:'hidden',
                                              textOverflow:'ellipsis', whiteSpace:'nowrap' }}
                   onClick={e => { e.stopPropagation(); onOpenLightbox(sa.Id); }}>
                  {saAddress(sa, wo)}
                </a>
                <div style={{ fontSize:10, color:'#706e6b' }}>
                  {sa.AppointmentNumber || sa.Id}
                  {sa.SchedStartTime
                    ? ' · ' + new Date(sa.SchedStartTime).toLocaleDateString('en-US',{month:'short',day:'numeric'})
                    : ''}
                </div>
              </div>
              <div style={{ fontSize:10, color:'#3e3e3c', overflow:'hidden',
                            textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{wt}</div>
              <div style={{ fontSize:10, fontWeight:600, padding:'3px 6px', borderRadius:3,
                            background:c.bg, color:c.text, textAlign:'center',
                            border:'1px solid '+c.border, whiteSpace:'nowrap',
                            overflow:'hidden', textOverflow:'ellipsis' }}>
                {sa.Status || 'None'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// ResourceLane — one row in the gantt for a single ServiceResource.
// Chips are clipped to the visible hour window. Out-of-window chips
// (before visStart or after visEnd) don't render at all to mirror the
// real FSL clipping behavior.
// ───────────────────────────────────────────────────────────────────
function ResourceLane({
  resource, territoryId, sasOnDay,
  visStart, visEnd, visibleHourCount,
  dateList, dayCount, totalCells, todayISO,
  workStart, workEnd, nowDayIndex, nowHourFrac,
  dragOver, movingChipId,
  onDragOver, onDrop,
  onDragStartGantt, onResizeStart, onOpenLightbox,
  hoveredSA, setHoveredSA,
  onContextMenu,
}){
  // C20/Q38 Pass 3 — match on the precomputed lane id (crew lane when the
  // SA's AssignedResource rows carry a ServiceCrewId, else the tech lane).
  const resSAs = sasOnDay.filter(sa => (sa.__laneId || sa.AssignedResource__c) === resource.id);
  const isDragTarget = dragOver?.resourceId === resource.id;

  // Working-hours overlay. Two explicit grey blocks per day (one before
  // workStart, one after workEnd-1) — using absolute-positioned divs
  // instead of a tiled CSS gradient because gradients with
  // background-size + repeat-x render inconsistently across browsers
  // and the user couldn't see them. Color is intentionally darker than
  // #f3f3f3 so off-hours read clearly against the white lane.
  const span = visibleHourCount;
  const offStartFrac = Math.max(0, (Math.max(workStart, visStart) - visStart) / span);
  const offEndFrac   = Math.min(1, (Math.min(workEnd, visEnd + 1) - visStart) / span);
  const OFF_HOURS_BG = '#e5e5e5';

  return (
    <div
      style={{ display:'flex', borderBottom:'1px solid #f3f3f3', minHeight:48 }}
      onDragOver={e => onDragOver(e, resource.id)}
      onDrop={e => onDrop(e, resource.id)}>
      <div style={{ width:220, flexShrink:0, display:'flex', alignItems:'center',
                    gap:8, padding:'6px 12px', borderRight:'1px solid #dddbda',
                    background: isDragTarget ? '#eef6ff' : '#fff' }}>
        <div style={{ width:30, height:30, borderRadius:'50%',
                      background: resource.color || '#0176d3',
                      color:'#fff', fontWeight:700, fontSize:11,
                      display:'flex', alignItems:'center', justifyContent:'center',
                      flexShrink:0 }}>
          {resource.initials}
        </div>
        <div style={{minWidth:0}}>
          <div style={{ fontSize:12, fontWeight:600, color:'#080707',
                         overflow:'hidden', textOverflow:'ellipsis',
                         whiteSpace:'nowrap' }}>{resource.name}</div>
          <div style={{ fontSize:10, color:'#706e6b' }}>{resource.role}</div>
        </div>
      </div>
      <div style={{ flex:1, position:'relative',
                    minHeight:48, background:'#fff' }}>
        {/* Off-hours grey blocks — two per day (before workStart and
            after workEnd). zIndex 0 so grid lines and chips paint on top. */}
        {dateList.map((_, dayIdx) => {
          const dayLeft = dayIdx / dayCount;
          const dayWidth = 1 / dayCount;
          const blocks = [];
          if(offStartFrac > 0){
            blocks.push(
              <div key={`off-pre-${dayIdx}`} style={{
                position:'absolute',
                left:`${dayLeft * 100}%`,
                width:`${dayWidth * offStartFrac * 100}%`,
                top:0, bottom:0,
                background: OFF_HOURS_BG,
                pointerEvents:'none', zIndex:0,
              }} />
            );
          }
          if(offEndFrac < 1){
            blocks.push(
              <div key={`off-post-${dayIdx}`} style={{
                position:'absolute',
                left:`${(dayLeft + dayWidth * offEndFrac) * 100}%`,
                width:`${dayWidth * (1 - offEndFrac) * 100}%`,
                top:0, bottom:0,
                background: OFF_HOURS_BG,
                pointerEvents:'none', zIndex:0,
              }} />
            );
          }
          return blocks;
        })}
        {/* Drag-target tint overlay (above the work shading, below chips). */}
        {isDragTarget && (
          <div style={{ position:'absolute', inset:0,
                        background:'rgba(1,118,211,0.04)',
                        pointerEvents:'none', zIndex:1 }} />
        )}
        {/* Hour grid lines. Day boundaries get a slightly darker line
            so it's clear which day you're hovering over without being
            visually loud — calibrated to ~70% of the prior 2px black. */}
        {Array.from({length: totalCells}, (_, i) => {
          if(i === 0) return null;
          const isDayBoundary = i % visibleHourCount === 0;
          return (
            <div key={i} style={{ position:'absolute',
                                   left:`${(i / totalCells) * 100}%`,
                                   top:0, bottom:0,
                                   borderLeft: isDayBoundary
                                     ? '1px solid #a8a7a5'
                                     : '1px solid #ebebea',
                                   pointerEvents:'none', zIndex:1 }} />
          );
        })}
        {/* Now line — only renders if the current time is in the visible
            day range AND in the visible hour range. */}
        {nowDayIndex >= 0 && nowHourFrac >= 0 && nowHourFrac <= 1 && (
          <div style={{ position:'absolute',
                        left:`${((nowDayIndex + nowHourFrac) / dayCount) * 100}%`,
                        top:0, bottom:0, borderLeft:'2px solid #c23934',
                        zIndex:5, pointerEvents:'none' }} />
        )}
        {/* Drag ghost */}
        {isDragTarget && dragOver?.sourceId && (() => {
          const sa = ORG().get('ServiceAppointment', dragOver.sourceId);
          if(!sa) return null;
          const dur = durationHours(sa);
          const w = (dur / visibleHourCount / dayCount) * 100;
          return <div style={{ position:'absolute', left:`${dragOver.frac*100}%`,
                                width:`${w}%`, top:5, bottom:5,
                                background:'rgba(1,118,211,0.15)',
                                border:'2px dashed #0176d3', borderRadius:4,
                                pointerEvents:'none', zIndex:4 }} />;
        })()}
        {/* Chips */}
        {resSAs.map(sa => {
          const startH = hourDecimal(sa.SchedStartTime);
          if(startH == null) return null;
          const visMaxHour = visEnd + 1;
          const span = visibleHourCount;
          const startDayIdx = sa.__dayIndex || 0;
          // Multi-day chips span from Scheduled Start to Scheduled End across the day
          // columns (wall-clock — the bar visually crosses the nightly off-hours between
          // days). The stored Duration stays working-hours only. Single-day / unstamped
          // SAs fall back to startH + Duration on the start day (prior behavior).
          let endDayIdx = startDayIdx;
          let endH;
          if(sa.SchedEndTime){
            endH = hourDecimal(sa.SchedEndTime);
            const eIdx = dateList.indexOf(toISODate(new Date(sa.SchedEndTime)));
            if(eIdx >= 0){ endDayIdx = eIdx; }
            else { endDayIdx = dayCount - 1; endH = visMaxHour; }   // ends past the visible range → clip to the right edge
          } else {
            endH = startH + durationHours(sa);
          }
          // Cull only a single-day chip that falls entirely outside the visible hour window.
          if(endDayIdx === startDayIdx && (endH <= visStart || startH >= visMaxHour)) return null;
          const clamp01 = (v) => Math.max(0, Math.min(1, v));
          const posStart = clamp01((Math.max(startH, visStart) - visStart) / span);
          const posEnd   = clamp01((Math.min(endH,   visMaxHour) - visStart) / span);
          const startFrac = (startDayIdx + posStart) / dayCount;
          const endFrac   = (endDayIdx   + posEnd)   / dayCount;
          const widthFrac = Math.max(0.5/(span*dayCount), endFrac - startFrac);
          const c = statusColors(sa.Status);
          const isHov = hoveredSA === sa.Id;
          const wo = sa.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null;
          return (
            <div key={sa.Id} draggable
              onDragStart={e => onDragStartGantt(e, sa)}
              onDoubleClick={() => onOpenLightbox(sa.Id)}
              onContextMenu={e=>{ e.preventDefault(); e.stopPropagation(); onContextMenu && onContextMenu({saId:sa.Id,x:e.clientX,y:e.clientY}); }}
              onMouseEnter={() => setHoveredSA(sa.Id)}
              onMouseLeave={() => setHoveredSA(null)}
              title={`${sa.AppointmentNumber || sa.Id} · ${sa.Status || 'None'}\nDouble-click to open`}
              style={{ position:'absolute',
                       left:`${startFrac*100}%`,
                       width:`${widthFrac*100}%`,
                       top:5, bottom:5,
                       background:c.bg,
                       border:`1px solid ${c.border}`,
                       borderLeft:`4px solid ${c.border}`,
                       borderRadius:3, padding:'3px 7px',
                       cursor:'grab', overflow:'hidden', zIndex:3,
                       boxShadow: isHov?'0 2px 8px rgba(0,0,0,0.15)':'none',
                       opacity: movingChipId === sa.Id ? 0.6 : 1,
                       transition:'box-shadow 120ms, opacity 100ms' }}>
              <div style={{ fontSize:11, fontWeight:700, color:c.text,
                             whiteSpace:'nowrap', overflow:'hidden',
                             textOverflow:'ellipsis' }}>
                {saAddress(sa, wo)}
              </div>
              <div style={{ fontSize:10, color:c.text, opacity:0.9,
                             whiteSpace:'nowrap', overflow:'hidden',
                             textOverflow:'ellipsis' }}>
                {fmtTime(sa.SchedStartTime)} – {fmtTime(sa.SchedEndTime)} · {sa.Status || 'None'}
              </div>
              {/* C20/SQ-6: resize DISABLED — chips are drag-only. Adjust Duration via right-click → modal. */}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// FilterPopover — gantt display options.
// HOURS tab: dual-handle slider that constrains visible hour range.
// RESOURCES tab: territory filter (mirrors sidebar one).
// SKILLS / UTILIZATION / PALETTES: placeholders for visual parity
// with the real product's filter sidesheet.
// ───────────────────────────────────────────────────────────────────
function FilterPopover({
  visStart, visEnd, setVisStart, setVisEnd,
  territoryFilter, setTerritoryFilter, territoryOptions,
  filterTab, setFilterTab,
  showTechs, setShowTechs, showCrews, setShowCrews,
  onClose,
}){
  const ref = useRef(null);
  useEffect(() => {
    const onDoc = (e) => { if(ref.current && !ref.current.contains(e.target)) onClose(); };
    const onKey = (e) => { if(e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  const TABS = ['HOURS','RESOURCES','SKILLS','UTILIZATION','PALETTES'];
  return (
    <div ref={ref}
      style={{ position:'absolute', top:36, left:160, width:380,
               background:'#fff', border:'1px solid #c9c7c5',
               borderRadius:6, boxShadow:'0 8px 24px rgba(0,0,0,0.18)',
               zIndex:100 }}>
      <div style={{ display:'flex', borderBottom:'1px solid #dddbda' }}>
        {TABS.map(t => (
          <div key={t} onClick={() => setFilterTab(t)}
            style={{ flex:1, padding:'10px 8px', textAlign:'center',
                     fontSize:11, fontWeight:700, letterSpacing:'0.04em',
                     color: filterTab===t ? '#0176d3' : '#706e6b',
                     borderBottom: filterTab===t ? '2px solid #0176d3' : '2px solid transparent',
                     cursor:'pointer' }}>{t}</div>
        ))}
      </div>
      <div style={{ padding:14 }}>
        {filterTab === 'HOURS' && (
          <HoursTab visStart={visStart} visEnd={visEnd}
                    setVisStart={setVisStart} setVisEnd={setVisEnd} />
        )}
        {filterTab === 'RESOURCES' && (
          <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
            <div style={{ fontSize:12, color:'#3e3e3c', fontWeight:600 }}>
              Filter resources by territory
            </div>
            <select value={territoryFilter}
              onChange={e => setTerritoryFilter(e.target.value)}
              style={{ fontSize:12, border:'1px solid #c9c7c5', borderRadius:4,
                       padding:'6px 8px', outline:'none', background:'#fff' }}>
              <option value="all">All territories</option>
              {territoryOptions.map(t => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
            <div style={{ fontSize:11, color:'#706e6b' }}>
              Selecting a territory hides every other territory's lanes
              from the gantt and narrows the sidebar to that territory's SAs.
            </div>
            {/* C20/Q38 Pass 3: Resource Type filter — wired to lane filtering
                (was a dead defaultChecked placeholder). Both on by default. */}
            <div style={{marginTop:12,fontSize:12,color:'#3e3e3c',fontWeight:600}}>Resource Type</div>
            <div style={{display:'flex',flexDirection:'column',gap:6,marginTop:4}}>
              <label style={{display:'flex',alignItems:'center',gap:8,fontSize:13,cursor:'pointer'}}>
                <input type="checkbox" checked={showTechs}
                  onChange={e => setShowTechs(e.target.checked)}
                  style={{width:15,height:15,accentColor:'#0176d3'}} /> Technician
              </label>
              <label style={{display:'flex',alignItems:'center',gap:8,fontSize:13,cursor:'pointer'}}>
                <input type="checkbox" checked={showCrews}
                  onChange={e => setShowCrews(e.target.checked)}
                  style={{width:15,height:15,accentColor:'#0176d3'}} /> Crew
              </label>
            </div>
            <div style={{fontSize:11,color:'#706e6b',marginTop:4}}>Both checked by default. [C20/Q38]</div>
          </div>
        )}
        {filterTab === 'SKILLS' && (
          <PlaceholderTab>Filter resources by skill — coming soon.</PlaceholderTab>
        )}
        {filterTab === 'UTILIZATION' && (
          <PlaceholderTab>Color-code resource lanes by utilization — coming soon.</PlaceholderTab>
        )}
        {filterTab === 'PALETTES' && (
          <PlaceholderTab>Status-color palette overrides — coming soon.</PlaceholderTab>
        )}
      </div>
    </div>
  );
}
function PlaceholderTab({children}){
  return (
    <div style={{ padding:'24px 8px', textAlign:'center',
                  fontSize:12, color:'#706e6b', fontStyle:'italic' }}>
      {children}
    </div>
  );
}

// HoursTab — dual-handle range slider mirroring the FSL Dispatcher
// Console's HOURS sidesheet.
//
// Implementation note: the obvious approach — two overlapping
// `<input type="range">` elements — fights the browser's native thumb
// hit-testing (whichever handle is on top blocks the other from
// receiving mousedowns once they're close). Instead we build a custom
// div slider with explicit mousedown→mousemove→mouseup global
// listeners; each handle owns one `dragging` state and updates state
// in 1-hour snaps. The start handle clamps at end-1, the end handle
// clamps at start+1, so they can never invert.
function HoursTab({visStart, visEnd, setVisStart, setVisEnd}){
  const trackRef = useRef(null);
  const [dragging, setDragging] = useState(null); // null | 'start' | 'end'

  // PERF: while dragging we DON'T push each hour-snap up to the parent —
  // committing visStart/visEnd re-lays-out the entire gantt (every lane,
  // grid line, off-hours block and chip) synchronously, and doing that on
  // each of the ~20 hour-crossings in a single drag is what froze the
  // cursor. Instead the drag mutates a *local* draft (only this small
  // slider re-renders, so the handle + labels still track live), and we
  // commit to the parent once on mouse-up. draftRef mirrors the draft so
  // the mouseup handler reads the final value without a stale closure.
  const [draft, setDraft] = useState(null); // null | {start, end}
  const draftRef = useRef(null);
  const setDraftBoth = (v) => { draftRef.current = v; setDraft(v); };

  // Convert a pageX coordinate to an integer hour 0..23, clamped to
  // the track's bounding rect.
  const hourFromClientX = (clientX) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if(!rect || rect.width <= 0) return 0;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(frac * 23);
  };

  useEffect(() => {
    if(!dragging) return;
    const onMove = (e) => {
      const h = hourFromClientX(e.clientX);
      const cur = draftRef.current || {start: visStart, end: visEnd};
      const next = dragging === 'start'
        ? {start: Math.min(cur.end - 1, h), end: cur.end}
        : {start: cur.start, end: Math.max(cur.start + 1, h)};
      setDraftBoth(next);
    };
    const onUp = () => {
      const d = draftRef.current;
      setDragging(null);
      if(d){ setVisStart(d.start); setVisEnd(d.end); }  // single commit → one gantt relayout
      setDraftBoth(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup',   onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup',   onUp);
    };
  }, [dragging, visStart, visEnd]);

  // Click on the bare track snaps the nearer handle to the click, then
  // begins a drag against the local draft (committed on mouse-up).
  const onTrackMouseDown = (e) => {
    if(e.target !== e.currentTarget) return; // ignore clicks on handles / fill
    const h = hourFromClientX(e.clientX);
    const distStart = Math.abs(h - visStart);
    const distEnd   = Math.abs(h - visEnd);
    if(distStart <= distEnd){
      setDraftBoth({start: Math.min(visEnd - 1, h), end: visEnd});
      setDragging('start');
    } else {
      setDraftBoth({start: visStart, end: Math.max(visStart + 1, h)});
      setDragging('end');
    }
  };

  // Effective values for rendering: the in-flight draft while dragging,
  // otherwise the committed props.
  const curStart = draft ? draft.start : visStart;
  const curEnd   = draft ? draft.end   : visEnd;
  const startPct = (curStart / 23) * 100;
  const endPct   = (curEnd   / 23) * 100;
  const handleSize = 16;

  return (
    <div style={{display:'flex', flexDirection:'column', gap:14}}>
      <div style={{ fontSize:12, color:'#3e3e3c', fontWeight:600 }}>
        Select the hours to show on the Gantt
      </div>
      {/* Slider — outer wrapper has horizontal margin equal to half the
          handle so handles centered at 0 % / 100 % don't overflow. */}
      <div style={{ marginLeft: handleSize/2, marginRight: handleSize/2,
                    position:'relative', height:24 }}>
        <div ref={trackRef}
             onMouseDown={onTrackMouseDown}
             style={{ position:'absolute', left:0, right:0, top:0,
                      height:24, cursor:'pointer' }}>
          {/* Background line */}
          <div style={{ position:'absolute', left:0, right:0, top:10, height:4,
                        background:'#dddbda', borderRadius:2,
                        pointerEvents:'none' }} />
          {/* Selected range fill */}
          <div style={{ position:'absolute', top:10, height:4,
                        left:`${startPct}%`, width:`${endPct - startPct}%`,
                        background:'#0176d3', borderRadius:2,
                        pointerEvents:'none' }} />
          {/* Hour tick marks (every 6 hours) */}
          {[0, 6, 12, 18, 23].map(h => (
            <div key={h} style={{ position:'absolute', top:16,
                                   left:`${(h/23)*100}%`, transform:'translateX(-50%)',
                                   fontSize:9, color:'#a8a7a5',
                                   pointerEvents:'none' }}>
              {h === 0 ? '12a' : h === 12 ? '12p' : h === 23 ? '12a' : (h < 12 ? `${h}a` : `${h-12}p`)}
            </div>
          ))}
          {/* Start handle */}
          <SliderHandle
            pct={startPct}
            active={dragging === 'start'}
            label={`Start: ${hourLabel(curStart)}`}
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setDragging('start'); }} />
          {/* End handle */}
          <SliderHandle
            pct={endPct}
            active={dragging === 'end'}
            label={`End: ${hourLabel(curEnd === 23 ? 24 : curEnd + 1)}`}
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); setDragging('end'); }} />
        </div>
      </div>
      <div style={{ fontSize:12, color:'#706e6b' }}>
        Showing from <b style={{color:'#0176d3'}}>{hourLabel(curStart)}</b> to{' '}
        <b style={{color:'#0176d3'}}>{hourLabel(curEnd === 23 ? 24 : curEnd + 1)}</b>
      </div>
      <div style={{ borderTop:'1px solid #f3f3f3', paddingTop:10,
                    display:'flex', flexDirection:'column', gap:6 }}>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#706e6b'}}>
          <input type="checkbox" disabled style={{margin:0}} />
          Show weekends <span style={{fontSize:10, fontStyle:'italic'}}>(daily view only)</span>
        </label>
        <label style={{display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#706e6b'}}>
          <input type="checkbox" disabled style={{margin:0}} />
          Highlight weekends
        </label>
      </div>
    </div>
  );
}

function SliderHandle({pct, active, label, onMouseDown}){
  const SIZE = 16;
  return (
    <div onMouseDown={onMouseDown}
         title={label}
         style={{ position:'absolute', top: 10 - SIZE/2 + 2,
                  left:`calc(${pct}% - ${SIZE/2}px)`,
                  width:SIZE, height:SIZE, borderRadius:'50%',
                  background:'#0176d3',
                  border:'2px solid #fff',
                  boxShadow: active
                    ? '0 0 0 4px rgba(1,118,211,0.18), 0 1px 3px rgba(0,0,0,0.3)'
                    : '0 1px 3px rgba(0,0,0,0.25)',
                  cursor: active ? 'grabbing' : 'grab',
                  zIndex: 2,
                  userSelect:'none',
                  touchAction:'none' }} />
  );
}

// ───────────────────────────────────────────────────────────────────
// DispatchLightbox — multi-record tabbed quick view.
// Tabs (top, horizontal): SA-#### (eyebrow) | SERVICE APPOINTMENT |
// WORK ORDER | RELATED | ACCOUNT, with a pop-out icon on the right
// that closes the lightbox and routes to the SA's full record page.
// Each tab has Details / Feed sub-tabs. Field rendering mirrors the
// Lightning Console "Quick View" pattern: a 2-column section grid
// with read-only field/value pairs, suited to the small modal.
// ───────────────────────────────────────────────────────────────────
function AdjustDurationModal({ saId, onClose }) {
  useOrg();
  const sa = ORG().get('ServiceAppointment', saId);
  const [dur, setDur] = useState(Number(sa?.Duration || 4));
  if (!sa) return null;
  function apply() {
    const h = Math.max(0.5, Number(dur) || 0.5);
    let newEnd = null;
    if (sa.SchedStartTime) {
      newEnd = new Date(new Date(sa.SchedStartTime).getTime() + h * 3600000).toISOString();
    }
    // Jun-12 review (Bobby): Adjust Duration updates the Scheduled End only —
    // it must NOT move the arrival window (that's the customer-promised window,
    // set when the appointment is scheduled/rescheduled, not when duration changes).
    ORG().update('ServiceAppointment', saId, {
      Duration: h,
      ...(newEnd ? { SchedEndTime: newEnd } : {}),
    });
    pushToast({ msg: 'Duration set to ' + h + 'h' + (newEnd ? ' — End updated' : '') + '.', kind: 'success' });
    onClose();
  }
  return (
    <div style={{position:'fixed',inset:0,zIndex:9800,background:'rgba(0,0,0,.4)',display:'flex',alignItems:'center',justifyContent:'center'}}
      onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
      <div style={{background:'#fff',borderRadius:8,boxShadow:'0 8px 24px rgba(0,0,0,.2)',width:320,overflow:'hidden'}}>
        <div style={{background:'#032d60',color:'#fff',padding:'12px 16px',fontSize:15,fontWeight:600,display:'flex',alignItems:'center',gap:8}}>
          <span>⌛</span> Adjust Duration
          <button onClick={onClose} style={{marginLeft:'auto',background:'transparent',border:'none',color:'#fff',cursor:'pointer',fontSize:18}}>&times;</button>
        </div>
        <div style={{padding:'20px 18px'}}>
          <div style={{fontSize:12,color:'#706e6b',marginBottom:6}}>{sa.AppointmentNumber || saId}</div>
          <label style={{fontSize:13,fontWeight:600,color:'#3e3e3c',display:'block',marginBottom:6}}>Duration (hours)</label>
          <input type="number" min={0.5} max={96} step={0.5} value={dur} onChange={e=>setDur(e.target.value)}
            style={{width:'100%',padding:'10px',fontSize:16,border:'1px solid #c9c7c5',borderRadius:4,boxSizing:'border-box',fontFamily:'inherit'}}
            autoFocus onKeyDown={e=>{if(e.key==='Enter')apply();if(e.key==='Escape')onClose();}} />

        </div>
        <div style={{display:'flex',gap:10,padding:'10px 18px 16px',borderTop:'1px solid #ecebea'}}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <div style={{flex:1}}/>
          <button className="btn primary" onClick={apply}>Apply</button>
        </div>
      </div>
    </div>
  );
}

function DispatchLightbox({saId, onClose}){
  useOrg();
  const [activeTab, setActiveTab] = useState('SA');
  const [subTab,    setSubTab]    = useState('Details');
  useEffect(() => {
    const onKey = (e) => { if(e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sa = ORG().get('ServiceAppointment', saId);
  const wo = sa?.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null;
  const acct = sa?.AccountId
    ? ORG().get('Account', sa.AccountId)
    : (wo?.AccountId ? ORG().get('Account', wo.AccountId) : null);

  if(!sa){
    return (
      <div style={lbBackdrop} onClick={onClose}>
        <div style={lbShell} onClick={e => e.stopPropagation()}>
          <div style={{padding:32, color:'#706e6b'}}>
            ServiceAppointment {saId} not found.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={lbBackdrop} onClick={onClose}>
      <div style={lbShell} onClick={e => e.stopPropagation()}>
        {/* Top tab strip — eyebrow label + tabs + pop-out + close */}
        <div style={{ display:'flex', alignItems:'stretch',
                      borderBottom:'1px solid #dddbda', flexShrink:0,
                      background:'#fff' }}>
          <div style={{ display:'flex', alignItems:'center',
                        padding:'0 18px', borderRight:'1px solid #dddbda',
                        fontSize:13, fontWeight:600, color:'#080707',
                        background:'#fff' }}>
            {sa.AppointmentNumber || saId}
          </div>
          <LbTab label="SERVICE APPOINTMENT" active={activeTab === 'SA'}
                 onClick={() => { setActiveTab('SA'); setSubTab('Details'); }} />
          <LbTab label="WORK ORDER" active={activeTab === 'WO'} disabled={!wo}
                 onClick={() => wo && (setActiveTab('WO'), setSubTab('Details'))} />
          <LbTab label="RELATED" active={activeTab === 'RELATED'}
                 onClick={() => { setActiveTab('RELATED'); setSubTab('Details'); }} />
          <LbTab label="ACCOUNT" active={activeTab === 'ACCT'} disabled={!acct}
                 onClick={() => acct && (setActiveTab('ACCT'), setSubTab('Details'))} />
          <div style={{flex:1}} />
          {/* C20/Q37: Edit + Refresh in lightbox */}
          <button title="Edit" onClick={()=>{ onClose(); navigate('#/n/ServiceAppointment?edit='+saId); }} style={{background:'transparent',border:'none',cursor:'pointer',padding:'0 10px',color:'#0176d3',fontSize:13,fontWeight:600}}>✏ Edit</button>
          <button title="Refresh" onClick={()=>{ /* force re-render */ }} style={{background:'transparent',border:'none',cursor:'pointer',padding:'0 10px',color:'#0176d3',fontSize:13,fontWeight:600}}>↻</button>
          <button onClick={() => { onClose(); navigate('#/o/ServiceAppointment/'+saId); }}
            title="Open in new workspace tab"
            style={{ width:42, border:'none', borderLeft:'1px solid #dddbda',
                     background:'#fff', color:'#0176d3', cursor:'pointer',
                     display:'flex', alignItems:'center', justifyContent:'center' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3h7v7"/><path d="M21 3l-9 9"/>
              <path d="M21 14v5a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h5"/>
            </svg>
          </button>
          <button onClick={onClose} title="Close"
            style={{ width:42, border:'none', borderLeft:'1px solid #dddbda',
                     background:'#fff', color:'#706e6b', fontSize:22, cursor:'pointer' }}>
            ×
          </button>
        </div>

        {/* Sub-tab strip — Details / Feed */}
        {activeTab !== 'RELATED' && (
          <div style={{ display:'flex', borderBottom:'1px solid #dddbda',
                        background:'#fff', padding:'0 16px', flexShrink:0 }}>
            {['Details','Feed'].map(t => (
              <div key={t} onClick={() => setSubTab(t)}
                style={{ padding:'8px 14px', fontSize:13,
                         color: subTab===t ? '#0176d3' : '#3e3e3c',
                         borderBottom: subTab===t ? '3px solid #0176d3' : '3px solid transparent',
                         marginBottom:'-1px', fontWeight: subTab===t ? 600 : 400,
                         cursor:'pointer' }}>
                {t}
              </div>
            ))}
          </div>
        )}

        {/* Body */}
        <div style={{flex:1, overflowY:'auto', background:'#fff', padding:'18px 24px'}}>
          {activeTab === 'SA'      && subTab === 'Details' && <SaDetails sa={sa} wo={wo} acct={acct} />}
          {activeTab === 'SA'      && subTab === 'Feed'    && <FeedPlaceholder/>}
          {activeTab === 'WO'      && subTab === 'Details' && wo && <WoDetails wo={wo} acct={acct} />}
          {activeTab === 'WO'      && subTab === 'Feed'    && <FeedPlaceholder/>}
          {activeTab === 'ACCT'    && subTab === 'Details' && acct && <AcctDetails acct={acct} />}
          {activeTab === 'ACCT'    && subTab === 'Feed'    && <FeedPlaceholder/>}
          {activeTab === 'RELATED' && <RelatedTab sa={sa} wo={wo} />}
        </div>
      </div>
    </div>
  );
}
const lbBackdrop = {
  position:'fixed', inset:0, background:'rgba(0,0,0,0.5)', zIndex:9000,
  display:'flex', alignItems:'center', justifyContent:'center', padding:24,
};
const lbShell = {
  background:'#fff', borderRadius:6, width:'min(1200px,96vw)',
  height:'min(840px,92vh)', display:'flex', flexDirection:'column',
  boxShadow:'0 16px 48px rgba(0,0,0,0.35)', overflow:'hidden',
};
function LbTab({label, active, disabled, onClick}){
  return (
    <div onClick={disabled ? undefined : onClick}
      style={{ padding:'0 18px', height:42, display:'flex', alignItems:'center',
               fontSize:11, fontWeight:700, letterSpacing:'0.06em',
               color: disabled ? '#c9c7c5' : (active ? '#0176d3' : '#706e6b'),
               borderBottom: active ? '3px solid #0176d3' : '3px solid transparent',
               marginBottom:'-1px',
               cursor: disabled ? 'not-allowed' : 'pointer',
               opacity: disabled ? 0.5 : 1 }}>
      {label}
    </div>
  );
}

// Reusable small primitives for the lightbox sections.
function FieldPair({label, children, span}){
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:2,
                  gridColumn: span === 2 ? 'span 2' : undefined }}>
      <div style={{ fontSize:11, color:'#3e3e3c', fontWeight:600 }}>{label}</div>
      <div style={{ fontSize:13, color:'#080707', minHeight:18,
                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
        {children == null || children === '' ? <span style={{color:'#c9c7c5'}}>—</span> : children}
      </div>
    </div>
  );
}
function SectionHeader({label, expanded=true}){
  return (
    <div style={{ background:'#fafaf9', borderTop:'1px solid #dddbda',
                  borderBottom:'1px solid #dddbda',
                  padding:'8px 14px', fontSize:13, fontWeight:600,
                  color:'#080707', display:'flex', alignItems:'center', gap:8,
                  margin:'0 -24px' }}>
      <span style={{color:'#0176d3', fontSize:10}}>{expanded ? '▼' : '▶'}</span>
      <span>{label}</span>
    </div>
  );
}
function TwoColGrid({children}){
  return (
    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr',
                  gap:'10px 32px', padding:'14px 0' }}>
      {children}
    </div>
  );
}
// Internal link that defers to the runtime navigator and closes the
// lightbox so the user lands on the actual record page.
function LbLink({sobj, id, children}){
  if(!id) return <span>{children}</span>;
  return (
    <a className="link" style={{color:'#0176d3', cursor:'pointer'}}
       onClick={() => navigate('#/o/'+sobj+'/'+id)}>
      {children}
    </a>
  );
}

function SaDetails({sa, wo, acct}){
  const wt = sa.WorkTypeId ? ORG().get('WorkType', sa.WorkTypeId) : null;
  const tr = sa.ServiceTerritoryId ? ORG().get('ServiceTerritory', sa.ServiceTerritoryId) : null;
  return (
    <div style={{display:'flex', flexDirection:'column', gap:0}}>
      <TwoColGrid>
        <FieldPair label="Status">{sa.Status}</FieldPair>
        <FieldPair label="Service Territory">
          {tr ? <LbLink sobj="ServiceTerritory" id={tr.Id}>{tr.Name}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Account">
          {acct ? <LbLink sobj="Account" id={acct.Id}>{acct.Name}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Parent Record Type">{wo ? 'WorkOrder' : '—'}</FieldPair>
        <FieldPair label="Subject">{sa.Subject}</FieldPair>
        <FieldPair label="Parent Record">
          {wo ? <LbLink sobj="WorkOrder" id={wo.Id}>{wo.WorkOrderNumber || wo.Name || wo.Id}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Work Type">
          {wt ? wt.Name : '—'}
        </FieldPair>
        <FieldPair label="Parent Record Status">{wo ? wo.Status : '—'}</FieldPair>
        <FieldPair label="Description" span={2}>{sa.Description || sa.Notes__c}</FieldPair>
      </TwoColGrid>

      <SectionHeader label="Date & Time" />
      <TwoColGrid>
        <FieldPair label="Earliest Start Permitted">{fmtDateTime(sa.EarliestStartTime)}</FieldPair>
        <FieldPair label="Due Date">{fmtDateTime(sa.DueDate)}</FieldPair>
        <FieldPair label="Scheduled Start">{fmtDateTime(sa.SchedStartTime)}</FieldPair>
        <FieldPair label="Scheduled End">{fmtDateTime(sa.SchedEndTime)}</FieldPair>
        <FieldPair label="Arrival Window Start">{fmtDateTime(sa.ArrivalWindowStartTime)}</FieldPair>
        <FieldPair label="Arrival Window End">{fmtDateTime(sa.ArrivalWindowEndTime)}</FieldPair>
        <FieldPair label="Actual Start">{fmtDateTime(sa.ActualStartTime)}</FieldPair>
        <FieldPair label="Actual End">{fmtDateTime(sa.ActualEndTime)}</FieldPair>
        <FieldPair label="Duration (Hours)">{sa.Duration}</FieldPair>
        <FieldPair label="Actual Duration (Hours)">{sa.ActualDuration}</FieldPair>
      </TwoColGrid>

      <SectionHeader label="Address" />
      <TwoColGrid>
        <FieldPair label="Street">{sa.Street || wo?.Street}</FieldPair>
        <FieldPair label="City">{sa.City || wo?.City}</FieldPair>
        <FieldPair label="State/Province">{sa.State || wo?.State}</FieldPair>
        <FieldPair label="Zip/Postal Code">{sa.PostalCode || wo?.PostalCode}</FieldPair>
        <FieldPair label="Country">{sa.Country || wo?.Country || 'US'}</FieldPair>
      </TwoColGrid>

      {sa.Notes__c && (
        <>
          <SectionHeader label="Notes" />
          <div style={{padding:'14px 0', fontSize:13, color:'#080707',
                        whiteSpace:'pre-wrap'}}>
            {sa.Notes__c}
          </div>
        </>
      )}
    </div>
  );
}

function WoDetails({wo, acct}){
  const wt = wo.WorkTypeId ? ORG().get('WorkType', wo.WorkTypeId) : null;
  const parentWo = wo.ParentWorkOrderId ? ORG().get('WorkOrder', wo.ParentWorkOrderId) : null;
  const tr = wo.ServiceTerritoryId ? ORG().get('ServiceTerritory', wo.ServiceTerritoryId) : null;
  const lineCount = ORG().query('WorkOrderLineItem', {where: r => r.WorkOrderId === wo.Id}).length;
  return (
    <div style={{display:'flex', flexDirection:'column', gap:0}}>
      <SectionHeader label="Work Order" />
      <TwoColGrid>
        <FieldPair label="Service Territory">
          {tr ? <LbLink sobj="ServiceTerritory" id={tr.Id}>{tr.Name}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Status">{wo.Status}</FieldPair>
        <FieldPair label="Account">
          {acct ? <LbLink sobj="Account" id={acct.Id}>{acct.Name}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Work Type">{wt ? wt.Name : '—'}</FieldPair>
        <FieldPair label="Subject">{wo.Subject}</FieldPair>
        <FieldPair label="Parent Work Order">
          {parentWo ? <LbLink sobj="WorkOrder" id={parentWo.Id}>{parentWo.WorkOrderNumber || parentWo.Id}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Asset">
          {wo.AssetId ? <LbLink sobj="Asset" id={wo.AssetId}>{ORG().get('Asset', wo.AssetId)?.Name}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Case">
          {wo.CaseId ? <LbLink sobj="Case" id={wo.CaseId}>{ORG().get('Case', wo.CaseId)?.CaseNumber}</LbLink> : '—'}
        </FieldPair>
        <FieldPair label="Contact">{wo.ContactId ? ORG().get('Contact', wo.ContactId)?.Name : '—'}</FieldPair>
        <FieldPair label="Priority">{wo.Priority}</FieldPair>
        <FieldPair label="Description" span={2}>{wo.Description}</FieldPair>
        <FieldPair label="Line Items">{lineCount}</FieldPair>
      </TwoColGrid>
      <SectionHeader label="Address" />
      <TwoColGrid>
        <FieldPair label="Street">{wo.Street}</FieldPair>
        <FieldPair label="City">{wo.City}</FieldPair>
        <FieldPair label="State/Province">{wo.State}</FieldPair>
        <FieldPair label="Zip/Postal Code">{wo.PostalCode}</FieldPair>
        <FieldPair label="Country">{wo.Country || 'US'}</FieldPair>
      </TwoColGrid>
    </div>
  );
}

function AcctDetails({acct}){
  return (
    <div style={{display:'flex', flexDirection:'column', gap:0}}>
      <SectionHeader label="Account" />
      <TwoColGrid>
        <FieldPair label="Name">
          <LbLink sobj="Account" id={acct.Id}>{acct.Name}</LbLink>
        </FieldPair>
        <FieldPair label="Type">{acct.Type}</FieldPair>
        <FieldPair label="Phone">{acct.Phone}</FieldPair>
        <FieldPair label="Industry">{acct.Industry}</FieldPair>
        <FieldPair label="Owner">
          {acct.OwnerId ? ORG().get('User', acct.OwnerId)?.Name : '—'}
        </FieldPair>
        <FieldPair label="Website">{acct.Website}</FieldPair>
      </TwoColGrid>
      <SectionHeader label="Billing Address" />
      <TwoColGrid>
        <FieldPair label="Street">{acct.BillingStreet}</FieldPair>
        <FieldPair label="City">{acct.BillingCity}</FieldPair>
        <FieldPair label="State/Province">{acct.BillingState}</FieldPair>
        <FieldPair label="Zip/Postal Code">{acct.BillingPostalCode}</FieldPair>
        <FieldPair label="Country">{acct.BillingCountry}</FieldPair>
      </TwoColGrid>
    </div>
  );
}

function RelatedTab({sa, wo}){
  const wolis = wo
    ? ORG().query('WorkOrderLineItem', {where: r => r.WorkOrderId === wo.Id})
    : [];
  const woSAs = wo
    ? ORG().query('ServiceAppointment', {where: r => r.WorkOrderId === wo.Id})
    : [sa];
  const ars = ORG().query('AssignedResource', {where: r => r.ServiceAppointmentId === sa.Id});
  return (
    <div style={{display:'flex', flexDirection:'column', gap:18}}>
      <RelatedListBlock title="Work Order Line Items" rows={wolis}
        empty="No line items on the parent work order."
        columns={[
          {label:'Number', get:r => <LbLink sobj="WorkOrderLineItem" id={r.Id}>{r.LineItemNumber || r.Name || r.Id}</LbLink>},
          {label:'Description', get:r => r.Description},
          {label:'Status', get:r => r.Status},
          {label:'Quantity', get:r => r.Quantity},
        ]} />
      <RelatedListBlock title="Assigned Resources" rows={ars}
        empty="No resources assigned yet."
        columns={[
          {label:'Number', get:r => r.Name},
          {label:'Resource', get:r => {
            const sr = ORG().get('ServiceResource', r.ServiceResourceId);
            return sr ? <LbLink sobj="ServiceResource" id={sr.Id}>{sr.Name}</LbLink> : '—';
          }},
          {label:'Estimated Travel (min)', get:r => r.EstimatedTravelTime},
          {label:'Actual Travel (min)', get:r => r.ActualTravelTime},
        ]} />
      <RelatedListBlock title="Service Appointments on this Work Order"
        rows={woSAs}
        empty="No sibling service appointments."
        columns={[
          {label:'Number', get:r => <LbLink sobj="ServiceAppointment" id={r.Id}>{r.AppointmentNumber || r.Id}</LbLink>},
          {label:'Status', get:r => r.Status},
          {label:'Scheduled Start', get:r => fmtDateTime(r.SchedStartTime)},
          {label:'Scheduled End',   get:r => fmtDateTime(r.SchedEndTime)},
        ]} />
    </div>
  );
}
function RelatedListBlock({title, rows, empty, columns}){
  return (
    <div>
      <div style={{ display:'flex', alignItems:'center', gap:8,
                    padding:'10px 0', borderBottom:'1px solid #dddbda' }}>
        <span style={{ width:22, height:22, borderRadius:3, background:'#dddbda',
                       display:'inline-flex', alignItems:'center', justifyContent:'center',
                       color:'#3e3e3c', fontSize:11 }}>≡</span>
        <span style={{ fontSize:13, fontWeight:700, color:'#080707' }}>{title}</span>
        <span style={{ fontSize:12, color:'#706e6b' }}>({rows.length})</span>
      </div>
      {rows.length === 0
        ? <div style={{padding:'12px 0', fontSize:12, color:'#706e6b', fontStyle:'italic'}}>{empty}</div>
        : (
          <table style={{width:'100%', borderCollapse:'collapse', fontSize:12, marginTop:8}}>
            <thead>
              <tr style={{background:'#fafaf9'}}>
                {columns.map(c => (
                  <th key={c.label} style={{textAlign:'left', padding:'6px 10px',
                                             fontSize:10, color:'#3e3e3c',
                                             textTransform:'uppercase', letterSpacing:'0.04em',
                                             fontWeight:700,
                                             borderBottom:'1px solid #dddbda'}}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.Id} style={{borderBottom:'1px solid #f3f3f3'}}>
                  {columns.map(c => (
                    <td key={c.label} style={{padding:'8px 10px', color:'#080707'}}>{c.get(r) ?? '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )
      }
    </div>
  );
}
function FeedPlaceholder(){
  return (
    <div style={{ padding:'48px 24px', textAlign:'center',
                  fontSize:13, color:'#706e6b' }}>
      No feed activity yet.
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────
// Org-store helpers — schedule / unschedule / sync junction.
// ───────────────────────────────────────────────────────────────────
// C20/Q38 Pass 3 — resolve crew-lane drops. Returns {crew, members, leader}
// when the dropped-on lane id is a ServiceCrew, else null.
function crewInfo(resourceId){
  const crew = (ORG().query('ServiceCrew', { where: c => c.Id === resourceId }) || [])[0];
  if(!crew) return null;
  const members = ORG().query('ServiceCrewMember', { where: m => m.ServiceCrewId === crew.Id }) || [];
  if(!members.length) return null;
  const leader = members.find(m => m.IsLeader) || members[0];
  return { crew, members, leader };
}

function scheduleSA(saId, resourceId, startStr, endStr){
  const sa = ORG().get('ServiceAppointment', saId);
  if(!sa) return;
  // Crew drop? The SA's AssignedResource__c quick-view lookup must point at a
  // ServiceResource (schema-validated), so it anchors on the crew LEADER's
  // resource; the crew itself is carried on every AssignedResource row via
  // ServiceCrewId (and drives crew-lane chip placement).
  const ci = crewInfo(resourceId);
  const anchorResourceId = ci ? ci.leader.TechnicianId : resourceId;
  const update = {
    SchedStartTime: startStr,
    SchedEndTime:   endStr,
    ArrivalWindowStartTime: startStr,
    ArrivalWindowEndTime:   endStr,
    AssignedResource__c: anchorResourceId,
    Status: (sa.Status === 'None' || !sa.Status) ? 'Scheduled' : sa.Status,
  };
  // Roll the territory forward when a real resource is on the drop:
  // pick the (anchor) resource's primary territory.
  const memberships = ORG().query('ServiceTerritoryMember', {
    where: m => m.ServiceResourceId === anchorResourceId && m.TerritoryType === 'P'
  });
  if(memberships[0] && !sa.ServiceTerritoryId){
    update.ServiceTerritoryId = memberships[0].ServiceTerritoryId;
  }
  try { ORG().update('ServiceAppointment', saId, update); }
  catch(err){
    console.error('SA reschedule failed', err);
    pushToast({msg:'Could not reschedule appointment', kind:'err'});
    return;
  }
  if(ci){
    syncCrewAssignedResources(saId, ci);
    pushToast({msg:`Scheduled with ${ci.crew.Name} — ${ci.members.length} crew member${ci.members.length===1?'':'s'} assigned`, kind:'success'});
  } else {
    syncAssignedResource(saId, resourceId);
  }
}

function syncAssignedResource(saId, resourceId){
  const existing = ORG().query('AssignedResource', { where: r => r.ServiceAppointmentId === saId });
  // C20/Q38 Pass 3 — a tech drop after a crew assignment must clear the old
  // crew rows entirely (the first AR may carry a stale ServiceCrewId), so
  // rebuild from scratch whenever crew rows are present.
  const hasCrewRows = existing.some(r => r.ServiceCrewId);
  if(existing.length && !hasCrewRows){
    const primary = existing[0];
    if(primary.ServiceResourceId !== resourceId){
      try { ORG().update('AssignedResource', primary.Id, { ServiceResourceId: resourceId }); }
      catch(err){ console.error('AR update failed', err); }
    }
    for(let i = 1; i < existing.length; i++){
      try { ORG().delete('AssignedResource', existing[i].Id); }
      catch(err){ console.error('AR delete failed', err); }
    }
    return;
  }
  for(const ar of existing){
    try { ORG().delete('AssignedResource', ar.Id); }
    catch(err){ console.error('AR delete failed', err); }
  }
  try {
    ORG().create('AssignedResource', {
      ServiceAppointmentId: saId,
      ServiceResourceId:    resourceId,
    });
  } catch(err){ console.error('AR create failed', err); }
}

// C20/Q38 Pass 3 — crew assignment writes one AssignedResource per crew
// member (real FSL expands a crew assignment to its members), each carrying
// ServiceCrewId so the gantt can place the chip on the crew lane.
function syncCrewAssignedResources(saId, ci){
  deleteAssignedResources(saId);
  // Real FSL: assigning a crew creates an AssignedResource for the crew's
  // representative ServiceResource (ResourceType='C', linked to the
  // ServiceCrew) AND one per member. First the crew resource row…
  const crewResource = (ORG().query('ServiceResource', {
    where: r => r.ResourceType === 'C' && r.ServiceCrewId === ci.crew.Id,
  }) || [])[0];
  if(crewResource){
    try {
      ORG().create('AssignedResource', {
        ServiceAppointmentId: saId,
        ServiceResourceId:    crewResource.Id,
        ServiceCrewId:        ci.crew.Id,
      });
    } catch(err){ console.error('Crew resource AR create failed', err); }
  }
  // …then each member (leader included), each carrying ServiceCrewId so the
  // gantt can place the chip on the crew lane.
  for(const m of ci.members){
    try {
      ORG().create('AssignedResource', {
        ServiceAppointmentId: saId,
        ServiceResourceId:    m.TechnicianId,
        ServiceCrewId:        ci.crew.Id,
      });
    } catch(err){ console.error('Crew AR create failed', err); }
  }
}

function deleteAssignedResources(saId){
  const existing = ORG().query('AssignedResource', { where: r => r.ServiceAppointmentId === saId });
  for(const ar of existing){
    try { ORG().delete('AssignedResource', ar.Id); }
    catch(err){ console.error('AR delete failed', err); }
  }
}

function unscheduleSA(saId){
  const sa = ORG().get('ServiceAppointment', saId);
  if(!sa) return;
  try {
    ORG().update('ServiceAppointment', saId, {
      Status: 'None',
      SchedStartTime: null,
      SchedEndTime: null,
      ArrivalWindowStartTime: null,
      ArrivalWindowEndTime: null,
      AssignedResource__c: null,
    });
  } catch(err){ console.error('SA unschedule failed', err); }
  deleteAssignedResources(saId);
}

registerComponent('DispatchConsole', DispatchConsole);

})(); // end IIFE wrapper
