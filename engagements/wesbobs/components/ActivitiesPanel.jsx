/* ============================================================
   ActivitiesPanel — Universal right-rail sidebar.

   Replaces the prior `RightSidebar` lorem-ipsum layout. Renders
   the standard Salesforce 1/3-width Activities/Feed chrome:

   - On a record page: shows Activities composer (New Task, New
     Event, Log a Call) + activity timeline filtered to that
     record (Task.WhatId, Event.WhatId, FeedItem.ParentId).
   - On the home page (no record context): shows the same composer
     plus Today's Schedule (ServiceAppointment for today) and My
     Tasks (Tasks owned by the active user, not closed).

   "New Task" opens a compact inline form that creates a real Task
   record via org.create('Task', ...), with WhatId auto-set to the
   current record context. After save, the timeline re-renders.

   Salesforce equivalent: the standard utility-bar Activities
   panel with composer + timeline.
   ============================================================ */

/* "Who" sobjects are people (Lead/Contact); "What" sobjects are everything
   else (Account, Opportunity, Case, WorkOrder, ServiceAppointment, ...).
   Salesforce Tasks/Events have BOTH a WhoId and a WhatId — we stamp the
   right one based on the parent record's sobject so related lists resolve
   correctly. */
function _isWhoSobj(sobj){
  return sobj === 'Lead' || sobj === 'Contact';
}

function ActivitiesPanel({context}){
  useOrg();
  const m = MANIFEST() || {};
  const me = ORG().get('User', m.defaults?.activeUserId) || {};
  const isRecord = !!(context?.sobj && context?.id);
  const isWho = isRecord && _isWhoSobj(context.sobj);
  const todayKey = new Date().toISOString().slice(0,10);

  // --- composer state ---
  // composer: null | 'task' | 'event' | 'call'. Task + Call both materialize
  // Task records (Call = a completed Task of Type 'Call', Salesforce-style);
  // Event materializes an Event record.
  const [composer, setComposer] = React.useState(null);
  const [newMenuOpen, setNewMenuOpen] = React.useState(false);
  // WI7 — dockable EmailComposer launcher. Exposed globally so the go-back
  // "Send Email" header action (app.jsx customActions.sendEmail) can open it
  // prefilled with the record context. Renders a real EmailMessage on Send.
  const [emailOpts, setEmailOpts] = React.useState(null);
  React.useEffect(() => {
    window.__POC__ = window.__POC__ || {};
    window.__POC__.openEmailComposer = (opts) => setEmailOpts(opts || {});
    return () => { if (window.__POC__ && window.__POC__.openEmailComposer) delete window.__POC__.openEmailComposer; };
  }, []);
  const newTask = () => ({
    Subject: '',
    Type: 'Other',
    ActivityDate: todayKey,
    Status: 'Not Started',
    Priority: 'Normal',
    OwnerId: me.Id || (m.defaults?.activeUserId || ''),
    OwnerType__c: 'User',
    Description: '',
  });
  const [task, setTask] = React.useState(newTask);
  const newEvent = () => ({
    Subject: '',
    StartDateTime: '',
    EndDateTime: '',
    Location: '',
    OwnerId: me.Id || (m.defaults?.activeUserId || ''),
    OwnerType__c: 'User',
    Description: '',
  });
  const [evt, setEvt] = React.useState(newEvent);
  const openComposer = (mode) => {
    if(mode === 'task' || mode === 'call') setTask(newTask());
    if(mode === 'event') setEvt(newEvent());
    setComposer(mode);
    setNewMenuOpen(false);
  };

  // Owner picker pulls from both User (active) and Group (Type='Queue')
  // since Task.OwnerId is polymorphic. Selecting a Queue auto-stamps
  // OwnerType__c='Group' so the polymorphic sidecar resolves correctly.
  const taskOwnerOptions = React.useMemo(() => {
    const users = (ORG().query('User', {where: u => u.IsActive !== false}) || [])
      .sort((a, b) => (a.LastName || '').localeCompare(b.LastName || ''));
    const queues = (ORG().query('Group', {where: g => g.Type === 'Queue'}) || [])
      .sort((a, b) => (a.Name || '').localeCompare(b.Name || ''));
    return { users, queues };
  }, []);

  const onOwnerChange = (value) => {
    // Value is "User:<id>" or "Group:<id>" — split to derive sidecar.
    const [type, id] = String(value).split(':');
    setTask(t => ({...t, OwnerId: id, OwnerType__c: type}));
  };

  const relate = () => ({
    WhoId:       (isRecord && isWho)  ? context.id   : null,
    WhoType__c:  (isRecord && isWho)  ? context.sobj : null,
    WhatId:      (isRecord && !isWho) ? context.id   : null,
    WhatType__c: (isRecord && !isWho) ? context.sobj : null,
  });

  // Task + Log a Call + Log Email. Calls/Emails are completed Tasks of the
  // matching Type (the Salesforce "log" pattern).
  const submitTask = () => {
    const isCall = composer === 'call';
    const isEmail = composer === 'email';
    const noun = isCall ? 'Call' : isEmail ? 'Email' : 'Task';
    if(!task.Subject.trim()){
      pushToast({msg: noun + ' subject is required', kind: 'warn'});
      return;
    }
    const payload = {
      ...task,
      ...(isCall  ? { Type: 'Call',  Status: 'Completed' } : {}),
      ...(isEmail ? { Type: 'Email', Status: 'Completed' } : {}),
      ...relate(),
    };
    org.create('Task', payload);
    pushToast({msg: (isCall || isEmail ? noun + ' logged: ' : 'Task created: ') + task.Subject, kind: 'info'});
    setComposer(null);
    setTask(newTask());
  };

  const submitEvent = () => {
    if(!evt.Subject.trim()){
      pushToast({msg: 'Event subject is required', kind: 'warn'});
      return;
    }
    org.create('Event', {
      Subject:       evt.Subject,
      StartDateTime: evt.StartDateTime || null,
      EndDateTime:   evt.EndDateTime || null,
      Location:      evt.Location || null,
      Description:   evt.Description || null,
      OwnerId:       evt.OwnerId || me.Id || null,
      ...relate(),
    });
    pushToast({msg: 'Event created: ' + evt.Subject, kind: 'info'});
    setComposer(null);
    setEvt(newEvent());
  };

  return (
    <div className="ap-rail">
      {/* Activity-type buttons broken out (not a dropdown) — Email / Event /
          Log a Call / New Task, each a split pill with a colored round icon. */}
      <div className="ap-typebar">
        {[
          /* Email button hidden for now (kept here, commented, for easy re-enable):
          { mode:'email', color:'#747474', title:'Log Email', icon:(<svg .../>) }, */
          { mode:'event', color:'#cb65ff', title:'New Event', icon:(<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>) },
          { mode:'call', color:'#1fa97f', title:'Log a Call', icon:(<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>) },
          { mode:'task', color:'#4bc076', title:'New Task', icon:(<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>) },
        ].map(b => (
          <div key={b.mode} className={'ap-typebtn' + (composer === b.mode ? ' active' : '')} title={b.title}>
            <span className="ic" onClick={()=>openComposer(b.mode)} role="button" aria-label={b.title}>
              <span className="dot" style={{background:b.color}}>{b.icon}</span>
            </span>
            <span className="car" onClick={()=>openComposer(b.mode)}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 9 18 9 12 16"/></svg>
            </span>
          </div>
        ))}
      </div>
      {composer && (
      <div className="ap-composer">
        {(composer === 'task' || composer === 'call' || composer === 'email') && (
          <div className="ap-task-form">
            <input className="ap-input" type="text" placeholder="Subject..."
                   value={task.Subject}
                   onChange={e => setTask({...task, Subject: e.target.value})}/>
            <div className="ap-form-row">
              <label>Due Date</label>
              <input className="ap-input" type="date"
                     value={task.ActivityDate}
                     onChange={e => setTask({...task, ActivityDate: e.target.value})}/>
            </div>
            {composer === 'task' && (
              <React.Fragment>
                <div className="ap-form-row">
                  <label>Status</label>
                  <select className="ap-input" value={task.Status}
                          onChange={e => setTask({...task, Status: e.target.value})}>
                    <option>Not Started</option>
                    <option>In Progress</option>
                    <option>Waiting on someone else</option>
                    <option>Deferred</option>
                    <option>Completed</option>
                  </select>
                </div>
                <div className="ap-form-row">
                  <label>Priority</label>
                  <select className="ap-input" value={task.Priority}
                          onChange={e => setTask({...task, Priority: e.target.value})}>
                    <option>High</option>
                    <option>Normal</option>
                    <option>Low</option>
                  </select>
                </div>
                <div className="ap-form-row">
                  <label>Type</label>
                  <select className="ap-input" value={task.Type}
                          onChange={e => setTask({...task, Type: e.target.value})}>
                    {(SCHEMA().Task?.fields?.Type?.picklistValues || []).map(v =>
                      <option key={v.fullName} value={v.fullName}>{v.label}</option>
                    )}
                  </select>
                </div>
              </React.Fragment>
            )}
            <div className="ap-form-row">
              <label>Assigned To</label>
              <select className="ap-input"
                      value={`${task.OwnerType__c || 'User'}:${task.OwnerId || ''}`}
                      onChange={e => onOwnerChange(e.target.value)}>
                <optgroup label="Users">
                  {taskOwnerOptions.users.map(u =>
                    <option key={`u-${u.Id}`} value={`User:${u.Id}`}>{u.FirstName} {u.LastName}</option>
                  )}
                </optgroup>
                <optgroup label="Queues">
                  {taskOwnerOptions.queues.map(g =>
                    <option key={`g-${g.Id}`} value={`Group:${g.Id}`}>{g.Name}</option>
                  )}
                </optgroup>
              </select>
            </div>
            <textarea className="ap-input" rows={2} placeholder="Comments (optional)..."
                      value={task.Description}
                      onChange={e => setTask({...task, Description: e.target.value})}/>
            <div className="ap-form-actions">
              <button className="btn-secondary" onClick={()=>setComposer(null)}>Cancel</button>
              <button className="btn-primary" onClick={submitTask}
                      disabled={!task.Subject.trim()}>{composer === 'call' ? 'Log Call' : composer === 'email' ? 'Log Email' : 'Save'}</button>
            </div>
            {isRecord && (
              <div className="ap-form-hint">Will be related to {context.sobj} record</div>
            )}
          </div>
        )}

        {composer === 'event' && (
          <div className="ap-task-form">
            <input className="ap-input" type="text" placeholder="Subject..."
                   value={evt.Subject}
                   onChange={e => setEvt({...evt, Subject: e.target.value})}/>
            <div className="ap-form-row">
              <label>Start</label>
              <input className="ap-input" type="datetime-local"
                     value={evt.StartDateTime}
                     onChange={e => setEvt({...evt, StartDateTime: e.target.value})}/>
            </div>
            <div className="ap-form-row">
              <label>End</label>
              <input className="ap-input" type="datetime-local"
                     value={evt.EndDateTime}
                     onChange={e => setEvt({...evt, EndDateTime: e.target.value})}/>
            </div>
            <div className="ap-form-row">
              <label>Location</label>
              <input className="ap-input" type="text"
                     value={evt.Location}
                     onChange={e => setEvt({...evt, Location: e.target.value})}/>
            </div>
            <div className="ap-form-row">
              <label>Assigned To</label>
              <select className="ap-input"
                      value={`${evt.OwnerType__c || 'User'}:${evt.OwnerId || ''}`}
                      onChange={e => { const [type,id] = String(e.target.value).split(':'); setEvt(v => ({...v, OwnerId:id, OwnerType__c:type})); }}>
                <optgroup label="Users">
                  {taskOwnerOptions.users.map(u =>
                    <option key={`eu-${u.Id}`} value={`User:${u.Id}`}>{u.FirstName} {u.LastName}</option>
                  )}
                </optgroup>
              </select>
            </div>
            <textarea className="ap-input" rows={2} placeholder="Description (optional)..."
                      value={evt.Description}
                      onChange={e => setEvt({...evt, Description: e.target.value})}/>
            <div className="ap-form-actions">
              <button className="btn-secondary" onClick={()=>setComposer(null)}>Cancel</button>
              <button className="btn-primary" onClick={submitEvent}
                      disabled={!evt.Subject.trim()}>Save</button>
            </div>
            {isRecord && (
              <div className="ap-form-hint">Will be related to {context.sobj} record</div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Timeline */}
      {isRecord
        ? <RecordActivities context={context}/>
        : <HomeActivities/>}

      {/* WI7 — docked Email composer; renders a real EmailMessage on Send. */}
      {emailOpts && resolveComponent('EmailComposer') &&
        React.createElement(resolveComponent('EmailComposer'), {
          opts: emailOpts,
          onClose: () => setEmailOpts(null),
          onSent: () => setEmailOpts(null),
        })}
    </div>
  );
}


/* Record-context activities: Task/Event/FeedItem related to the current
   record. Tasks and Events are polymorphic — they hang off the parent
   via WhoId for people (Lead/Contact) or WhatId for everything else. We
   match on either so the timeline works on any sobject. */
function RecordActivities({context}){
  // Mirrors the Salesforce activity timeline: an "Upcoming & Overdue" section
  // for OPEN items, then past activities grouped by month (newest first, ordered
  // by exact CreatedDate). Completed tasks are kept out of Upcoming & Overdue and
  // land in the month history; a 2-month window hides older items until "Show All
  // Activities" expands to all time. [Jun-13]
  const [showAll, setShowAll] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState({});  // {sectionKey: true} when minimized
  const [, force] = React.useReducer(x => x + 1, 0);
  const todayKey = new Date().toISOString().slice(0,10);
  const matches = r => r.WhatId === context.id || r.WhoId === context.id;
  const tasks  = ORG().query('Task',     {where: matches}) || [];
  const events = ORG().query('Event',    {where: matches}) || [];
  const feeds  = ORG().query('FeedItem', {where: r => r.ParentId === context.id}) || [];
  // WI7 — logged EmailMessages related to this record (e.g. go-back approval
  // request / PO follow-up sent from the "Send Email" action). RelatedToId is
  // the polymorphic parent link the composer stamps.
  const emails = ORG().query('EmailMessage', {where: r => r.RelatedToId === context.id}) || [];
  const isOpenTask = t => String(t.Status || '').toLowerCase() !== 'completed';
  const byCreatedDesc = (a,b) => (b.sort||'').localeCompare(a.sort||'');

  // Upcoming & Overdue — open tasks + not-yet-past events.
  const upcoming = [
    ...tasks.filter(isOpenTask).map(r => ({sort: r.CreatedDate, kind:'Task', rec:r})),
    ...events.filter(e => (e.ActivityDate || '') >= todayKey).map(r => ({sort: r.CreatedDate, kind:'Event', rec:r})),
  ].sort(byCreatedDesc);

  // Past — completed tasks + logged calls + past events + feed posts.
  let past = [
    ...tasks.filter(t => !isOpenTask(t)).map(r => ({sort: r.CreatedDate, kind:'Task', rec:r})),
    ...events.filter(e => (e.ActivityDate || '') < todayKey).map(r => ({sort: r.CreatedDate, kind:'Event', rec:r})),
    ...feeds.map(r => ({sort: r.CreatedDate, kind:'FeedItem', rec:r})),
    ...emails.map(r => ({sort: r.MessageDate || r.CreatedDate, kind:'EmailMessage', rec:r})),
  ].sort(byCreatedDesc);

  if(!showAll){
    const cutoff = new Date(); cutoff.setMonth(cutoff.getMonth() - 2);
    const cutoffIso = cutoff.toISOString();
    past = past.filter(it => (it.sort || '') >= cutoffIso);
  }

  // Group the past list by month-year, preserving the desc order.
  const groups = []; const gIdx = {};
  for(const it of past){
    const d = new Date(it.sort);
    const key = isNaN(d) ? 'undated' : (d.getFullYear() + '-' + d.getMonth());
    if(gIdx[key] == null){ gIdx[key] = groups.length; groups.push({ key, label: apMonthLabel(it.sort), ago: apMonthsAgo(it.sort), items: [] }); }
    groups[gIdx[key]].items.push(it);
  }

  // Collapsible section header — carat at the start; click toggles the section.
  const groupHeader = (k, text, right) => {
    const open = !collapsed[k];
    return (
      <div onClick={()=>setCollapsed(c => ({...c, [k]: !c[k]}))}
           style={{display:'flex',alignItems:'center',gap:8,justifyContent:'space-between',fontWeight:700,fontSize:12,color:'#3e3e3c',background:'#f3f3f3',padding:'6px 10px',borderRadius:4,margin:'10px 0 4px',cursor:'pointer',userSelect:'none'}}>
        <span style={{display:'flex',alignItems:'center',gap:6}}>
          <span style={{display:'inline-block',width:10,fontSize:10,color:'#706e6b',transform: open ? 'rotate(0deg)' : 'rotate(-90deg)',transition:'transform .15s'}}>▾</span>
          {text}
        </span>
        {right ? <span style={{fontWeight:400,color:'#706e6b'}}>{right}</span> : null}
      </div>
    );
  };

  return (
    <div className="ap-section">
      <div className="ap-actions-line">
        <span>Filters: {showAll ? 'All time' : 'Within 2 months'} · All activities · All types</span>
        <span className="ap-gear" title="Activity filters" role="button">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        </span>
      </div>
      <div className="ap-links-line">
        <a onClick={()=>force()}>Refresh</a><span className="sep">•</span>
        <a onClick={()=>{ setCollapsed({}); setShowAll(true); }}>Expand All</a><span className="sep">•</span>
        <a onClick={()=>setShowAll(true)}>View All</a>
      </div>
      {groupHeader('upcoming', 'Upcoming & Overdue')}
      {!collapsed['upcoming'] && (upcoming.length === 0
        ? <div className="ap-empty">No activities to show.</div>
        : upcoming.map((it,i) => <ActivityCard key={'up'+i} item={it}/>))}
      {groups.map(g => (
        <div key={g.key}>
          {groupHeader(g.key, g.label, g.ago)}
          {!collapsed[g.key] && g.items.map((it,i) => <ActivityCard key={g.key+'-'+i} item={it}/>)}
        </div>
      ))}
      {!showAll && (
        <div style={{textAlign:'center',marginTop:12}}>
          <button className="btn-secondary" onClick={()=>setShowAll(true)}>Show All Activities</button>
        </div>
      )}
    </div>
  );
}

// "June • 2026" month-group header label.
function apMonthLabel(iso){
  const d = new Date(iso);
  if(isNaN(d)) return 'Undated';
  return d.toLocaleString('en-US', {month:'long'}) + ' • ' + d.getFullYear();
}
// "This Month" / "Last Month" / "N Months Ago" relative label.
function apMonthsAgo(iso){
  const d = new Date(iso);
  if(isNaN(d)) return '';
  const now = new Date();
  const months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if(months <= 0) return 'This Month';
  if(months === 1) return 'Last Month';
  return months + ' Months Ago';
}


/* Home-context activities: Today's Schedule + My Tasks. */
function HomeActivities(){
  const m = MANIFEST() || {};
  const meId = m.defaults?.activeUserId;
  const todayKey = new Date().toISOString().slice(0,10);

  const todaysSchedule = (ORG().query('ServiceAppointment', {}) || [])
    .filter(sa => (sa.SchedStartTime || sa.EarliestStartTime || '').slice(0,10) === todayKey)
    .sort((a,b) => (a.SchedStartTime||a.EarliestStartTime||'').localeCompare(b.SchedStartTime||b.EarliestStartTime||''));

  const myTasks = (ORG().query('Task', {where: t => t.OwnerId === meId}) || [])
    .filter(t => (t.Status || '').toLowerCase() !== 'completed')
    .sort((a,b) => (a.ActivityDate||'').localeCompare(b.ActivityDate||''));

  return (
    <div>
      <div className="ap-section">
        <div className="ap-section-head">
          <h3>Today's Schedule</h3>
          <span className="ap-section-count">({todaysSchedule.length})</span>
        </div>
        {todaysSchedule.length === 0 ? (
          <div className="ap-empty">No appointments scheduled today.</div>
        ) : todaysSchedule.slice(0,6).map(sa => (
          <div className="ap-card" key={sa.Id} onClick={()=>navigate('#/o/ServiceAppointment/'+sa.Id)}>
            <div className="ap-card-head">
              <Icon sobj="ServiceAppointment" size={18}/>
              <div className="ap-card-title">{sa.Subject || sa.AppointmentNumber}</div>
            </div>
            <div className="ap-card-meta">
              {fmtTime(sa.SchedStartTime || sa.EarliestStartTime)}{sa.SchedEndTime ? ' – ' + fmtTime(sa.SchedEndTime) : ''}
              {sa.AssignedResourceName__c ? ' · ' + sa.AssignedResourceName__c : ''}
            </div>
            {sa.Address && <div className="ap-card-sub">{sa.Address}</div>}
          </div>
        ))}
      </div>

      <div className="ap-section">
        <div className="ap-section-head">
          <h3>My Tasks</h3>
          <span className="ap-section-count">({myTasks.length})</span>
        </div>
        {myTasks.length === 0 ? (
          <div className="ap-empty">No open tasks.</div>
        ) : myTasks.slice(0,8).map(t => (
          <div className="ap-card" key={t.Id} onClick={()=>navigate('#/o/Task/'+t.Id)}>
            <div className="ap-card-head">
              <span className="ap-checkbox">✓</span>
              <div className="ap-card-title">{t.Subject || '(no subject)'}</div>
            </div>
            <div className="ap-card-meta">
              {t.ActivityDate ? 'Due ' + fmtDate(t.ActivityDate) : 'No due date'}
              {t.Priority ? ' · ' + t.Priority : ''}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}


// "May 31" / "Jun 17" short month-day label.
function fmtMonthDay(iso){
  const d = new Date(iso);
  if(isNaN(d)) return '';
  return d.toLocaleString('en-US', {month:'short', day:'numeric'});
}

// Salesforce-style activity timeline row: connector line + round colored icon,
// checkbox (tasks), title link, "<owner> had an event" subtitle, date/time on
// the right + a row-menu caret.
function ActivityCard({item}){
  const r = item.rec;
  const kind = item.kind;
  const isEvent = kind === 'Event';
  const isTask  = kind === 'Task';
  const isCall  = isTask && String(r.Type || '') === 'Call';
  const isEmail = isTask && String(r.Type || '') === 'Email';
  const isEmailMsg = kind === 'EmailMessage';   // WI7 — a logged EmailMessage record
  const title = r.Subject || r.Body?.slice(0,80) || r.Name || '[No subject]';
  const color = isEvent ? '#cb65ff' : isCall ? '#1fa97f' : isEmailMsg ? '#5867e8' : isEmail ? '#747474' : isTask ? '#4bc076' : '#6b7280';
  const meId = (MANIFEST() || {}).defaults?.activeUserId;
  const ownerName = (() => {
    const u = r.OwnerId ? ORG().get('User', r.OwnerId) : null;
    return u ? (u.Name || `${u.FirstName||''} ${u.LastName||''}`.trim()) : 'Someone';
  })();
  const ownerLink = <a onClick={e => { e.stopPropagation(); if(r.OwnerId) navigate('#/o/User/'+r.OwnerId); }}>{ownerName}</a>;

  let sub;
  if(isEvent) sub = <span>{ownerLink} had an event</span>;
  else if(isCall) sub = <span>{ownerLink} logged a call</span>;
  else if(isEmail) sub = <span>{ownerLink} logged an email</span>;
  else if(isEmailMsg) sub = <span>{ownerLink} emailed {r.ToAddress || 'the builder'}</span>;
  else if(isTask){
    const open = String(r.Status || '').toLowerCase() !== 'completed';
    sub = open
      ? (r.OwnerId === meId ? <span>You have an upcoming task</span> : <span>{ownerLink} has an upcoming task</span>)
      : <span>{ownerLink} completed a task</span>;
  } else {
    sub = (r.Body || '').slice(0,160);
  }

  const dateStr = isEvent
    ? `${fmtTime(r.StartDateTime || item.sort)} | ${fmtMonthDay(r.StartDateTime || item.sort)}`
    : fmtMonthDay(r.ActivityDate || item.sort);

  const navigable = isTask || isEvent || isEmailMsg;
  const go = navigable ? (e) => { if(e) e.stopPropagation(); navigate('#/o/'+kind+'/'+r.Id); } : undefined;

  const icon = isEvent
    ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
    : isCall
      ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
      : (isEmail || isEmailMsg)
        ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/></svg>
        : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>;

  // Per-item inline expand (the caret) + a working complete checkbox (tasks).
  const [expanded, setExpanded] = React.useState(false);
  const completed = isTask && String(r.Status || '').toLowerCase() === 'completed';
  const toggleComplete = (e) => {
    e.stopPropagation();
    ORG().update('Task', r.Id, { Status: completed ? 'Not Started' : 'Completed' });
    pushToast({ msg: completed ? 'Task reopened.' : 'Task completed.', kind: 'success' });
  };
  const fmtDT = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('en-US', {month:'numeric', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit'}); };
  const detail = isEvent
    ? [ {l:'Start', v: r.StartDateTime ? fmtDT(r.StartDateTime) : '—'}, {l:'End', v: r.EndDateTime ? fmtDT(r.EndDateTime) : '—'}, {l:'Description', v: r.Description || '—', full:true} ]
    : isTask
      ? [ {l:'Assigned To', v: ownerLink}, {l:'Description', v: r.Description || '—', full:true} ]
      : isEmailMsg
        ? [ {l:'To', v: r.ToAddress || '—'}, {l:'From', v: r.FromAddress || r.FromName || '—'}, {l:'Status', v: r.Status || '—'}, {l:'Message', v: (r.TextBody || '').slice(0,400) || '(HTML email — open the record to view)', full:true} ]
        : [ {l:'Description', v: r.Body || '—', full:true} ];

  return (
    <div className="ap-tl-item">
      <span className="ap-tl-caret" onClick={(e)=>{ e.stopPropagation(); setExpanded(o=>!o); }}
            role="button" title={expanded ? 'Collapse' : 'Expand'} aria-expanded={expanded}>
        {expanded
          ? <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 9 18 9 12 16"/></svg>
          : <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="9 6 15 12 9 18"/></svg>}
      </span>
      <div className="ap-tl-icol">
        <div className="ap-tl-line" style={{background: color}}/>
        <span className="ap-tl-icon" style={{background: color}}>{icon}</span>
      </div>
      <div className="ap-tl-body">
        <div className="ap-tl-row1">
          {isTask && (
            <span className="ap-tl-check" onClick={toggleComplete} title={completed ? 'Mark not started' : 'Mark complete'}
                  style={{background: completed ? '#3ba755' : '#fff', borderColor: completed ? '#3ba755' : '#b0adab', display:'flex', alignItems:'center', justifyContent:'center', cursor:'pointer'}}>
              {completed && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4"><polyline points="20 6 9 17 4 12"/></svg>}
            </span>
          )}
          <span className="ap-tl-title" onClick={go}>{title}</span>
          <span className="ap-tl-date">{dateStr}</span>
          {navigable && <span className="ap-tl-menu" onClick={go} title="Open"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 9 18 9 12 16"/></svg></span>}
        </div>
        <div className="ap-tl-sub">{sub}</div>
        {expanded && (
          <div className="ap-tl-detail">
            {detail.map((d,i) => (
              <div key={i} className={'ap-tl-dcell' + (d.full ? ' full' : '')}>
                <div className="ap-tl-dlabel">{d.l}</div>
                <div className="ap-tl-dval">{d.v}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


function fmtTime(iso){
  if(!iso) return '';
  const d = new Date(iso);
  if(isNaN(d)) return '';
  return d.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
}


registerComponent('ActivitiesPanel', ActivitiesPanel);
