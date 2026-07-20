/* ============================================================
   POC Cloud — runtime/app.jsx

   Mounted by runtime/index.html after renderers.jsx is loaded.
   Depends on:
     - window.__POC__ = { org, schema, seed, manifest, layouts }
     - everything exported by renderers.jsx (in shared IIFE scope)

   Provides:
     - Hash router: #/one/ (home) | #/o/<sobj>/<id> | #/l/<sobj>/<viewId>
                    #/n/<sobj>?<params>
     - Global header / Console nav / Right sidebar chrome
     - Toast container
     - Compat `org` global matching the legacy-demo API so bespoke
       components ported from legacy run without API rewrites
     - Custom action registry (per-sobj) for layout buttons like
       createQuote / reviseQuote / removeOfp / openPdf / editQty
     - Creation/modal overlay flow (#/n/<sobj>)
   ============================================================ */

/* ---------- hash router ---------- */
function parseHash(hash){
  const h = (typeof hash === 'string' && hash.length) ? hash : (window.location.hash || '#/one/');
  // #/one/
  if(h.startsWith('#/one/') || h === '#/') return {type:'home'};
  // #/o/<sobj>/<id>
  const o = h.match(/^#\/o\/([^\/]+)\/([^\/?]+)/);
  if(o) return {type:'record', sobj:o[1], id:o[2]};
  // #/l/<sobj>[/<viewId>]
  const l = h.match(/^#\/l\/([^\/?]+)(?:\/([^\/?]+))?/);
  if(l) return {type:'list', sobj:l[1], viewId:l[2]||null};
  // #/rl/<parentSobj>/<parentId>/<childSobj>/<relationship>
  // Scoped related-list "View All" — opens the full related list (filtered to
  // the parent record) in its own console tab, mirroring Salesforce.
  const rl = h.match(/^#\/rl\/([^\/]+)\/([^\/]+)\/([^\/]+)\/([^\/?]+)/);
  if(rl) return {type:'relatedlist', parentSobj:rl[1], parentId:rl[2], childSobj:rl[3], relationship:rl[4]};
  // #/n/<sobj>?params
  const n = h.match(/^#\/n\/([^\/?]+)(\?.*)?/);
  if(n){
    const params = {};
    if(n[2]){
      const s = new URLSearchParams(n[2].slice(1));
      for(const [k,v] of s) params[k] = v;
    }
    return {type:'new', sobj:n[1], params};
  }
  // #/c/<componentName>[?params]
  // Custom-page route. Renders a registered engagement component as a
  // standalone workspace tab (no record context). Used by the FSL Dispatch
  // Console and any future "console-style" page that isn't a record page.
  // The component name resolves through the same registry used by layouts.
  const c = h.match(/^#\/c\/([^\/?]+)(\?.*)?/);
  if(c){
    const params = {};
    if(c[2]){
      const s = new URLSearchParams(c[2].slice(1));
      for(const [k,v] of s) params[k] = v;
    }
    return {type:'custom', name:c[1], params};
  }
  return {type:'home'};
}
function useRoute(){
  const [route, setRoute] = useState(parseHash());
  useEffect(()=>{
    const onHash = ()=> setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return ()=> window.removeEventListener('hashchange', onHash);
  },[]);
  return route;
}
function navigate(hash){
  if(window.location.hash === hash){
    // Force a re-render even if the hash didn't change
    window.dispatchEvent(new Event('hashchange'));
  } else {
    window.location.hash = hash;
  }
}

/* ============================================================
   ConsoleStore — workspace + subtab state

   Mirrors Salesforce Console behavior:

   - One pinned "Navigation Menu" tab on the far left. It owns
     home (#/one/) and list view (#/l/<sobj>) routes.
   - Record routes (#/o/<sobj>/<id>) live in workspace tabs, or
     as subtabs of a workspace.
   - Global dedupe: any given record is only ever open once
     across the whole tree. Clicking a link to a record that's
     already open focuses it where it lives.
   - Creation rule: if the Nav Menu is active when a record
     route arrives, it becomes a new workspace tab; otherwise
     it becomes a subtab of the currently active workspace.

   Hash is the source of truth for "what's visible right now."
   ConsoleStore is the source of truth for "the tab tree."
   App wires hashchange → applyRoute so the two stay in sync.
   ============================================================ */
const ConsoleStore = (function(){
  let state = {
    navRoute: '#/one/',
    workspaces: [],    // [{id, sobj, recordId}]
    subtabs: {},       // { [wsId]: [{id, sobj, recordId}] }
    activeWsId: 'nav',
    activeSubtab: {},  // { [wsId]: subtabId | null }
    customizeTarget: null, // {wsId, subtabId?} for the Customize Tab modal (transient)
  };
  const listeners = new Set();
  const get = () => state;
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  // N.8: LocalStorage persistence. Key is scoped by slug+seedVersion so a
  // seed bump naturally invalidates stale tabs. Wired by hydrate() below
  // after org boots; until then _storageKey is null and set() no-ops on
  // persist. Guarded against private-mode / quota failures.
  let _storageKey = null;
  let _orgRef = null;
  function _storage(){
    try { return (typeof localStorage !== 'undefined') ? localStorage : null; }
    catch(_) { return null; }
  }
  function _session(){
    try { return (typeof sessionStorage !== 'undefined') ? sessionStorage : null; }
    catch(_) { return null; }
  }
  // Dual-write: the ACTIVE window writes its tab tree to BOTH localStorage (the
  // shared canonical — survives close/crash, seeds new windows) and
  // sessionStorage (per-window — a reload keeps THIS window's tabs even if
  // another window has since changed the canonical). [Jun-13]
  function _persist(){
    if(!_storageKey) return;
    const payload = JSON.stringify(_serializable(state));
    const ls = _storage(); if(ls){ try { ls.setItem(_storageKey, payload); } catch(_){} }
    const ss = _session(); if(ss){ try { ss.setItem(_storageKey, payload); } catch(_){} }
  }
  function _wipePersisted(){
    if(!_storageKey) return;
    const ls = _storage(); if(ls){ try { ls.removeItem(_storageKey); } catch(_){} }
    const ss = _session(); if(ss){ try { ss.removeItem(_storageKey); } catch(_){} }
  }
  // Don't persist the transient Customize-modal target.
  function _serializable(st){ const c = Object.assign({}, st); delete c.customizeTarget; return c; }

  function set(next){
    state = Object.assign({}, state, next);
    _persist();
    listeners.forEach(fn => fn(state));
  }

  const wsIdFor = (sobj, recordId) => 'ws-'+sobj+'-'+recordId;
  const stIdFor = (sobj, recordId) => 'st-'+sobj+'-'+recordId;

  // Find any tab (ws or subtab) whose recordId matches. Returns
  // { kind: 'ws' | 'st', wsId, subtabId? } or null.
  function findTab(recordId){
    for(const ws of state.workspaces){
      if(ws.recordId === recordId) return {kind:'ws', wsId: ws.id};
      const sts = state.subtabs[ws.id] || [];
      for(const st of sts){
        if(st.recordId === recordId) return {kind:'st', wsId: ws.id, subtabId: st.id};
      }
    }
    return null;
  }

  function applyRoute(route){
    // Navigator routes — live inside the pinned Nav Menu tab.
    if(route.type === 'home'){
      set({ navRoute: '#/one/', activeWsId: 'nav' });
      return;
    }
    if(route.type === 'list'){
      const hash = '#/l/'+route.sobj + (route.viewId ? '/'+route.viewId : '');
      set({ navRoute: hash, activeWsId: 'nav' });
      return;
    }
    // Custom-page routes — get their own pinned-style workspace tab. Single
    // instance per component name (re-clicking the launcher entry just
    // refocuses); they never become subtabs of a record workspace because
    // they aren't records. Mirrors the way real Salesforce keeps Dispatcher
    // Console / Field Service Console as a top-level workspace.
    if(route.type === 'custom'){
      // Only RECORD-SCOPED custom pages open as a SUBTAB of the launching record
      // (e.g. View Account Hierarchy on an Account — carries params so it never
      // "vanishes" on a tab switch). Every other custom page — Dispatch Console /
      // Field Service, etc. — ALWAYS opens as its own top-level workspace tab,
      // even when launched while a record workspace is active. Params stored either way.
      const SUBTAB_CUSTOM = new Set(['AccountHierarchy']);
      const activeWs0 = state.workspaces.find(w => w.id === state.activeWsId);
      const fromRecordWs = activeWs0 && activeWs0.sobj && state.activeWsId !== 'nav'
                           && SUBTAB_CUSTOM.has(route.name);
      if(fromRecordWs){
        const parent = state.activeWsId;
        const stId = 'st-c-' + route.name;
        const entry = { id: stId, kind: 'custom', component: route.name, params: route.params || {} };
        const existing = (state.subtabs[parent] || []).find(x => x.id === stId);
        set({
          subtabs: Object.assign({}, state.subtabs, {
            [parent]: existing
              ? (state.subtabs[parent] || []).map(x => x.id === stId ? entry : x)
              : (state.subtabs[parent] || []).concat([entry]),
          }),
          activeSubtab: Object.assign({}, state.activeSubtab, { [parent]: stId }),
        });
        return;
      }
      const wsId = 'ws-c-'+route.name;
      const existing = state.workspaces.find(w => w.id === wsId);
      if(existing){
        set({ activeWsId: wsId,
              workspaces: state.workspaces.map(w => w.id === wsId ? Object.assign({}, w, { params: route.params || w.params || {} }) : w),
              activeSubtab: Object.assign({}, state.activeSubtab, { [wsId]: null }) });
      } else {
        set({
          workspaces: state.workspaces.concat([{ id: wsId, kind: 'custom', component: route.name, params: route.params || {} }]),
          activeWsId: wsId,
        });
      }
      return;
    }
    // Scoped related-list "View All" — opens as a subtab of the active record
    // workspace (or its own workspace tab from the Nav Menu), deduped by a
    // synthetic key so re-clicking View All refocuses the existing tab.
    if(route.type === 'relatedlist'){
      const synth = 'rl:'+route.parentId+':'+route.childSobj+':'+route.relationship;
      const found = findTab(synth);
      if(found){
        set({ activeWsId: found.wsId,
              activeSubtab: Object.assign({}, state.activeSubtab, { [found.wsId]: found.kind === 'st' ? found.subtabId : null }) });
        return;
      }
      const entry = {
        kind: 'relatedlist', recordId: synth, sobj: route.childSobj,
        parentSobj: route.parentSobj, parentId: route.parentId,
        childSobj: route.childSobj, relationship: route.relationship,
      };
      const activeWs = state.workspaces.find(w => w.id === state.activeWsId);
      const activeIsCustom = activeWs && activeWs.kind === 'custom';
      if(state.activeWsId === 'nav' || activeIsCustom){
        const wsId = 'ws-'+synth;
        set({ workspaces: state.workspaces.concat([Object.assign({ id: wsId }, entry)]), activeWsId: wsId });
      } else {
        const parent = state.activeWsId;
        const existingSts = state.subtabs[parent] || [];
        const stId = 'st-'+synth;
        set({
          subtabs: Object.assign({}, state.subtabs, { [parent]: existingSts.concat([Object.assign({ id: stId }, entry)]) }),
          activeSubtab: Object.assign({}, state.activeSubtab, { [parent]: stId }),
        });
      }
      return;
    }
    if(route.type !== 'record') return;

    // Record route — dedupe globally, then apply creation rule.
    const existing = findTab(route.id);
    if(existing){
      if(existing.kind === 'ws'){
        set({
          activeWsId: existing.wsId,
          activeSubtab: Object.assign({}, state.activeSubtab, { [existing.wsId]: null }),
        });
      } else {
        set({
          activeWsId: existing.wsId,
          activeSubtab: Object.assign({}, state.activeSubtab, { [existing.wsId]: existing.subtabId }),
        });
      }
      return;
    }

    // Records opened while a custom-page workspace is active should not
    // become subtabs of it — custom workspaces have no SObject context,
    // so a subtab inside them has nothing to render in the subtab bar.
    // Treat them like records opened from the Nav Menu instead.
    const activeWs = state.workspaces.find(w => w.id === state.activeWsId);
    const activeIsCustom = activeWs && activeWs.kind === 'custom';
    if(state.activeWsId === 'nav' || activeIsCustom){
      const wsId = wsIdFor(route.sobj, route.id);
      set({
        workspaces: state.workspaces.concat([{ id: wsId, sobj: route.sobj, recordId: route.id }]),
        activeWsId: wsId,
      });
    } else {
      const parent = state.activeWsId;
      const stId = stIdFor(route.sobj, route.id);
      const existingSts = state.subtabs[parent] || [];
      set({
        subtabs: Object.assign({}, state.subtabs, { [parent]: existingSts.concat([{ id: stId, sobj: route.sobj, recordId: route.id }]) }),
        activeSubtab: Object.assign({}, state.activeSubtab, { [parent]: stId }),
      });
    }
  }

  // Hash → navigation helper that routes targets through
  // the tree. Used for tab-click and close-driven navigation.
  function _navEntry(t){
    if(!t) return;
    if(t.kind === 'custom'){
      const qs = t.params ? Object.keys(t.params).map(k => encodeURIComponent(k)+'='+encodeURIComponent(t.params[k])).join('&') : '';
      return navigate('#/c/'+t.component + (qs ? '?'+qs : ''));
    }
    if(t.kind === 'relatedlist') return navigate('#/rl/'+t.parentSobj+'/'+t.parentId+'/'+t.childSobj+'/'+t.relationship);
    navigate('#/o/'+t.sobj+'/'+t.recordId);
  }
  function navigateToWsRoot(wsId){
    _navEntry(state.workspaces.find(x => x.id === wsId));
  }
  function navigateToSubtab(wsId, subtabId){
    _navEntry((state.subtabs[wsId] || []).find(x => x.id === subtabId));
  }

  function activateNav(){
    // Switching back to Nav Menu: restore its last route.
    set({ activeWsId: 'nav' });
    navigate(state.navRoute || '#/one/');
  }
  // Explicitly land on the workspace's root record and clear any
  // subtab-active memory for that workspace. Called by the workspace
  // tab's root subtab, and by a re-click of the already-active
  // workspace tab (mental model: "return to the parent record").
  function activateWorkspaceRoot(wsId){
    set({
      activeWsId: wsId,
      activeSubtab: Object.assign({}, state.activeSubtab, { [wsId]: null }),
    });
    navigateToWsRoot(wsId);
  }
  function activateWorkspace(wsId){
    // Re-clicking the already-active workspace → snap back to root.
    // This matches user expectation: the tab label is the parent
    // record, so clicking it should take you there.
    if(state.activeWsId === wsId){
      activateWorkspaceRoot(wsId);
      return;
    }
    // Switching to a different workspace → restore its last subtab.
    set({ activeWsId: wsId });
    const activeSt = state.activeSubtab[wsId];
    if(activeSt) navigateToSubtab(wsId, activeSt);
    else navigateToWsRoot(wsId);
  }
  function activateSubtab(wsId, subtabId){
    set({
      activeWsId: wsId,
      activeSubtab: Object.assign({}, state.activeSubtab, { [wsId]: subtabId }),
    });
    navigateToSubtab(wsId, subtabId);
  }

  function closeWorkspace(wsId){
    const idx = state.workspaces.findIndex(x => x.id === wsId);
    if(idx < 0) return;
    const newWorkspaces = state.workspaces.filter(x => x.id !== wsId);
    const newSubtabs = Object.assign({}, state.subtabs); delete newSubtabs[wsId];
    const newActiveSubtab = Object.assign({}, state.activeSubtab); delete newActiveSubtab[wsId];
    let newActiveWs = state.activeWsId;
    if(state.activeWsId === wsId){
      const neighbor = newWorkspaces[idx] || newWorkspaces[idx - 1] || null;
      newActiveWs = neighbor ? neighbor.id : 'nav';
    }
    set({
      workspaces: newWorkspaces,
      subtabs: newSubtabs,
      activeSubtab: newActiveSubtab,
      activeWsId: newActiveWs,
    });
    if(newActiveWs === 'nav'){
      navigate(state.navRoute || '#/one/');
    } else {
      const activeSt = state.activeSubtab[newActiveWs];
      if(activeSt) navigateToSubtab(newActiveWs, activeSt);
      else navigateToWsRoot(newActiveWs);
    }
  }

  function closeSubtab(wsId, subtabId){
    const sts = state.subtabs[wsId] || [];
    const idx = sts.findIndex(x => x.id === subtabId);
    if(idx < 0) return;
    const newSts = sts.filter(x => x.id !== subtabId);
    let newActiveSub = state.activeSubtab[wsId];
    if(state.activeSubtab[wsId] === subtabId){
      const neighbor = newSts[idx] || newSts[idx - 1] || null;
      newActiveSub = neighbor ? neighbor.id : null;
    }
    set({
      subtabs: Object.assign({}, state.subtabs, { [wsId]: newSts }),
      activeSubtab: Object.assign({}, state.activeSubtab, { [wsId]: newActiveSub }),
    });
    if(state.activeWsId === wsId){
      if(newActiveSub) navigateToSubtab(wsId, newActiveSub);
      else navigateToWsRoot(wsId);
    }
  }

  // Per-instance tab rename (Customize Tab). Stores a customLabel on the tab
  // ENTRY (not the record), so it's local to this one open tab: closing and
  // re-opening the same record yields the original name, and global dedupe
  // (findTab by recordId) is unaffected — re-opening the record still focuses
  // this renamed tab. Pass label='' to clear.
  function renameTab(wsId, subtabId, label){
    const lbl = (label || '').trim() || null;
    if(subtabId){
      const sts = (state.subtabs[wsId] || []).map(st => st.id === subtabId ? Object.assign({}, st, { customLabel: lbl }) : st);
      set({ subtabs: Object.assign({}, state.subtabs, { [wsId]: sts }), customizeTarget: null });
    } else {
      const wss = state.workspaces.map(w => w.id === wsId ? Object.assign({}, w, { customLabel: lbl }) : w);
      set({ workspaces: wss, customizeTarget: null });
    }
  }
  function openCustomize(wsId, subtabId){ set({ customizeTarget: { wsId, subtabId: subtabId || null } }); }
  function closeCustomize(){ set({ customizeTarget: null }); }

  // Set As Workspace Tab — pull a subtab out of its parent and re-open it as a
  // top-level workspace tab, preserving any custom label. Global dedupe still
  // holds: the new workspace keeps the record's id, so future clicks focus it.
  function promoteSubtab(wsId, subtabId){
    const sts = state.subtabs[wsId] || [];
    const st = sts.find(x => x.id === subtabId);
    if(!st) return;
    const idx = sts.findIndex(x => x.id === subtabId);
    const newSts = sts.filter(x => x.id !== subtabId);
    let newActiveSub = state.activeSubtab[wsId];
    if(newActiveSub === subtabId){
      const neighbor = newSts[idx] || newSts[idx - 1] || null;
      newActiveSub = neighbor ? neighbor.id : null;
    }
    const newWsId = (st.kind === 'relatedlist') ? ('ws-'+st.recordId) : wsIdFor(st.sobj, st.recordId);
    const entry = Object.assign({}, st); delete entry.id;
    set({
      subtabs: Object.assign({}, state.subtabs, { [wsId]: newSts }),
      activeSubtab: Object.assign({}, state.activeSubtab, { [wsId]: newActiveSub }),
      workspaces: state.workspaces.concat([Object.assign({ id: newWsId }, entry)]),
      activeWsId: newWsId,
    });
    _navEntry(Object.assign({ id: newWsId }, entry));
  }

  // Force a record to open as a workspace tab regardless of what's
  // currently active — used for global search, App Launcher record
  // clicks, and anywhere else where the click isn't scoped to a
  // workspace. If the record is already open anywhere, focuses it
  // instead (global dedupe still wins).
  function openAsWorkspace(sobj, recordId){
    const existing = findTab(recordId);
    if(existing){
      // Dedupe: focus where it already lives.
      if(existing.kind === 'ws'){
        set({
          activeWsId: existing.wsId,
          activeSubtab: Object.assign({}, state.activeSubtab, { [existing.wsId]: null }),
        });
        navigateToWsRoot(existing.wsId);
      } else {
        set({
          activeWsId: existing.wsId,
          activeSubtab: Object.assign({}, state.activeSubtab, { [existing.wsId]: existing.subtabId }),
        });
        navigateToSubtab(existing.wsId, existing.subtabId);
      }
      return;
    }
    // Temporarily make the Nav Menu "active" so applyRoute's creation
    // rule pushes a workspace tab when the hashchange arrives.
    set({ activeWsId: 'nav' });
    navigate('#/o/'+sobj+'/'+recordId);
  }

  // N.8: Close every workspace tab + subtab. Nav Menu is an implicit
  // pseudo-tab (not stored in `workspaces`) so it's preserved by
  // construction. Navigates back to the Nav Menu's last route so the
  // main pane doesn't show a stale record page.
  function closeAllTabs(){
    set({
      workspaces: [],
      subtabs: {},
      activeSubtab: {},
      activeWsId: 'nav',
    });
    navigate(state.navRoute || '#/one/');
  }

  // N.8: Hydrate persisted tab state after org boots. Called once from
  // runtime/index.html after createOrg().init() + createPermissions()
  // are settled. Prunes any workspace / subtab pointing at a record
  // that no longer exists in the org (seed reset out of band, deleted
  // record, etc.) so we never land on a blank record page on reload.
  // Also subscribes to org reset events so ?reset=all URL hooks and
  // the Demo Controls "Reset Database" button both clear tabs cleanly.
  // Apply a persisted/loaded tab-tree payload: prune tabs whose records no
  // longer exist, set state, dual-write (session+local), and notify. Shared by
  // hydrate() (boot) and refreshTabsFromCanonical() (the demo "Refresh Tabs").
  function _applyLoaded(loaded){
    if(!loaded || typeof loaded !== 'object') return false;
    const org = _orgRef;
    const recordExists = (sobj, recordId) => {
      try { return !!(org && org.get && org.get(sobj, recordId)); }
      catch(_) { return false; }
    };
    const workspaces = Array.isArray(loaded.workspaces)
      ? loaded.workspaces.filter(w => {
          if(!w) return false;
          if(w.kind === 'custom') return !!w.component;
          if(w.kind === 'relatedlist') return !!(w.parentSobj && recordExists(w.parentSobj, w.parentId));
          return w.sobj && w.recordId && recordExists(w.sobj, w.recordId);
        })
      : [];
    const subtabs = {};
    if(loaded.subtabs && typeof loaded.subtabs === 'object'){
      for(const [wsId, sts] of Object.entries(loaded.subtabs)){
        const parent = workspaces.find(w => w.id === wsId);
        if(!parent || parent.kind === 'custom' || !Array.isArray(sts)) continue;
        subtabs[wsId] = sts.filter(st => st && (
          st.kind === 'custom'        ? !!st.component
          : st.kind === 'relatedlist' ? recordExists(st.parentSobj, st.parentId)
          : (st.sobj && st.recordId && recordExists(st.sobj, st.recordId))));
      }
    }
    const activeSubtab = {};
    if(loaded.activeSubtab && typeof loaded.activeSubtab === 'object'){
      for(const [wsId, stId] of Object.entries(loaded.activeSubtab)){
        if(stId && subtabs[wsId] && subtabs[wsId].find(st => st.id === stId)) activeSubtab[wsId] = stId;
      }
    }
    let activeWsId = loaded.activeWsId || 'nav';
    if(activeWsId !== 'nav' && !workspaces.find(w => w.id === activeWsId)) activeWsId = 'nav';
    state = { navRoute: loaded.navRoute || '#/one/', workspaces, subtabs, activeWsId, activeSubtab, customizeTarget: null };
    _persist();
    listeners.forEach(fn => fn(state));
    return true;
  }

  // "Refresh Tabs" — pull the shared canonical (localStorage) into THIS window
  // and navigate to its active tab. _applyLoaded dual-writes, so session syncs.
  function refreshTabsFromCanonical(){
    const ls = _storage();
    let loaded = null;
    if(ls){ try { const raw = ls.getItem(_storageKey); if(raw) loaded = JSON.parse(raw); } catch(_){} }
    if(!_applyLoaded(loaded)) return false;
    if(state.activeWsId === 'nav'){ navigate(state.navRoute || '#/one/'); }
    else { const st = state.activeSubtab[state.activeWsId]; if(st) navigateToSubtab(state.activeWsId, st); else navigateToWsRoot(state.activeWsId); }
    return true;
  }

  function hydrate({slug, seedVersion, org}){
    _storageKey = `poccloud:${slug}:console:v${seedVersion}`;
    _orgRef = org;
    // Per-window first: sessionStorage keeps THIS window's tabs across a reload.
    // Fall back to the localStorage canonical for a fresh window / crash recovery.
    let loaded = null;
    const ss = _session();
    if(ss){ try { const raw = ss.getItem(_storageKey); if(raw) loaded = JSON.parse(raw); } catch(_){ loaded = null; } }
    if(!loaded){ const ls = _storage(); if(ls){ try { const raw = ls.getItem(_storageKey); if(raw) loaded = JSON.parse(raw); } catch(_){ loaded = null; } } }
    _applyLoaded(loaded);
    // Wire org reset → wipe persisted tabs + clear in-memory state.
    if(org && typeof org.subscribe === 'function'){
      org.subscribe(ev => {
        // scope:'reload' is a Refresh-Tab data pull (org.reloadFromStorage) —
        // it must re-render data WITHOUT tearing down the open tab tree.
        if(ev && ev.type === 'reset' && ev.scope !== 'reload'){
          _wipePersisted();
          state = {
            navRoute: '#/one/',
            workspaces: [],
            subtabs: {},
            activeWsId: 'nav',
            activeSubtab: {},
          };
          listeners.forEach(fn => fn(state));
        }
      });
    }
  }

  return {
    get, subscribe, applyRoute,
    activateNav, activateWorkspace, activateWorkspaceRoot, activateSubtab,
    closeWorkspace, closeSubtab, closeAllTabs, openAsWorkspace,
    renameTab, openCustomize, closeCustomize, promoteSubtab,
    refreshTabsFromCanonical,
    hydrate,
  };
})();

function useConsoleStore(){
  const [s, setS] = useState(ConsoleStore.get());
  useEffect(() => ConsoleStore.subscribe(setS), []);
  return s;
}

// Expose for debugging.
window.ConsoleStore = ConsoleStore;

/* ---------- useOrg — re-render on any data mutation ---------- */
function useOrg(){
  const [, forceRender] = useState(0);
  useEffect(()=>{
    const unsub = ORG().subscribe(()=> forceRender(x=>x+1));
    return unsub;
  },[]);
}

/* ---------- usePerms — re-render on active-user / perm-cache changes ---------- */
function usePerms(){
  const [, forceRender] = useState(0);
  useEffect(()=>{
    const p = PERMS();
    if(!p) return;
    const unsub = p.subscribe(()=> forceRender(x=>x+1));
    return unsub;
  },[]);
}

/* ---------- ActiveAppStore — which Lightning App is currently active.
   Salesforce equivalent: the app picker at the top-left of the header.
   Manifest can declare multiple apps under `apps`. We persist the
   user's selection per-engagement to sessionStorage so reloads keep
   you in the same workspace. Falls back to manifest.defaultApp. */
const _activeAppListeners = new Set();
const ActiveAppStore = {
  _current: null,
  _storageKey(slug) { return `poc:activeApp:${slug}`; },
  init() {
    const m = (typeof MANIFEST === 'function' ? MANIFEST() : null) || {};
    const slug = m.slug || 'unknown';
    const apps = m.apps || {};
    const appIds = Object.keys(apps);
    if (appIds.length === 0) { this._current = null; return; }
    let initial = null;
    try { initial = sessionStorage.getItem(this._storageKey(slug)); } catch { /* private mode */ }
    if (initial && apps[initial]) { this._current = initial; return; }
    this._current = m.defaultApp && apps[m.defaultApp] ? m.defaultApp : appIds[0];
  },
  get() {
    if (this._current === null) this.init();
    return this._current;
  },
  set(appId) {
    const m = (typeof MANIFEST === 'function' ? MANIFEST() : null) || {};
    if (!m.apps || !m.apps[appId]) return; // invalid app id — ignore
    if (this._current === appId) return;
    this._current = appId;
    try { sessionStorage.setItem(this._storageKey(m.slug || 'unknown'), appId); } catch { /* private mode */ }
    _activeAppListeners.forEach(fn => fn(appId));
  },
  subscribe(fn) { _activeAppListeners.add(fn); return () => _activeAppListeners.delete(fn); },
};
window.ActiveAppStore = ActiveAppStore;

function useApp(){
  const [, forceRender] = useState(0);
  useEffect(()=>{
    const unsub = ActiveAppStore.subscribe(()=> forceRender(x=>x+1));
    return unsub;
  },[]);
  return ActiveAppStore.get();
}

/* ---------- toast system ---------- */
let _toastId = 0;
const _toastListeners = new Set();
function pushToast({msg, kind='success'}){
  const t = {id: ++_toastId, msg, kind};
  _toastListeners.forEach(fn => fn(t));
}
function ToastContainer(){
  const [toasts, setToasts] = useState([]);
  useEffect(()=>{
    const add = (t)=>{
      setToasts(xs => [...xs, t]);
      setTimeout(()=> setToasts(xs => xs.filter(x => x.id !== t.id)), 3500);
    };
    _toastListeners.add(add);
    return ()=> _toastListeners.delete(add);
  },[]);
  return (
    <div className="toast-wrap">
      {toasts.map(t => (
        <div key={t.id} className={'toast '+(t.kind==='success'?'':t.kind)}>{t.msg}</div>
      ))}
    </div>
  );
}

/* ---------- validation error surfacing ----------
   Catches Org-level validation errors (required-field, lookup target
   mismatch, picklist value not in set, polymorphic mismatch, etc.) and
   surfaces them as persistent on-screen banners until dismissed.
   Standard SF surfaces these inline at the field/layout level — this is
   the global fallback for cases where it doesn't, so silently-throwing
   bugs don't escape into the console.

   Toggleable from Demo Controls. Default ON (the whole point is to make
   things visible during demos).
*/
const _veListeners = new Set();
let _veId = 0;
function pushValidationError(err, ctx){
  if(!validationOverlayEnabled()) return;
  const v = {
    id: ++_veId,
    when: new Date().toISOString(),
    title: ctx?.title || 'Validation failed',
    sobj: ctx?.sobj || null,
    action: ctx?.action || null,
    message: err?.message || String(err),
    details: Array.isArray(err?.details) ? err.details.slice() : null,
  };
  _veListeners.forEach(fn => fn(v));
}
function validationOverlayEnabled(){
  try {
    const v = localStorage.getItem('poc_validation_overlay');
    if(v == null) return true;        // default ON
    return v === 'true';
  } catch (_) { return true; }
}
function setValidationOverlayEnabled(on){
  try { localStorage.setItem('poc_validation_overlay', on ? 'true' : 'false'); } catch (_) {}
}

/* ==========================================================
   T7.2 — Automations registry / per-trigger Demo Controls.
   localStorage key: poc_automation_<name> -> 'true' | 'false'
   Triggers consult window.__POC__.isAutomationEnabled(name, defaultEnabled)
   before firing. The Automations modal in the avatar menu reads metadata
   off window.__POC__.triggers.metadata() and toggles the localStorage
   keys via setAutomationEnabled.
   ========================================================== */
const _autoListeners = new Set();
function _autoStorageKey(name){ return 'poc_automation_' + name; }
function isAutomationEnabled(name, defaultEnabled){
  try {
    const v = localStorage.getItem(_autoStorageKey(name));
    if (v == null) return defaultEnabled !== false;
    return v === 'true';
  } catch (_) { return defaultEnabled !== false; }
}
function setAutomationEnabled(name, on){
  try { localStorage.setItem(_autoStorageKey(name), on ? 'true' : 'false'); } catch (_) {}
  _autoListeners.forEach(fn => { try { fn(name, !!on); } catch(_){} });
}
// Expose to triggers.js gate. The bootstrap (index.html) already sets
// window.__POC__; we attach our gate after the IIFE evaluates.
if (typeof window !== 'undefined') {
  window.__POC__ = window.__POC__ || {};
  window.__POC__.isAutomationEnabled = isAutomationEnabled;
}
function ValidationErrorOverlay(){
  const [errs, setErrs] = useState([]);
  useEffect(()=>{
    const add = (v) => setErrs(xs => [...xs, v]);
    _veListeners.add(add);
    return () => _veListeners.delete(add);
  }, []);
  if(errs.length === 0) return null;
  const dismiss = (id) => setErrs(xs => xs.filter(x => x.id !== id));
  return (
    <div className="ve-stack" role="alert" aria-live="polite">
      {errs.map(v => (
        <div key={v.id} className="ve-card">
          <div className="ve-head">
            <span className="ve-title">⚠ {v.title}</span>
            <button className="ve-x" aria-label="Dismiss" onClick={()=>dismiss(v.id)}>×</button>
          </div>
          {(v.sobj || v.action) && (
            <div className="ve-meta">
              {v.action || 'create'} on {v.sobj || '(unknown sobj)'}
            </div>
          )}
          <div className="ve-msg">{v.message}</div>
          {v.details && v.details.length > 1 && (
            <ul className="ve-details">
              {v.details.map((d,i) => <li key={i}>{d}</li>)}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

function ValidationOverlayToggle({onClose}){
  const [enabled, setEnabled] = useState(validationOverlayEnabled());
  const flip = () => {
    const next = !enabled;
    setValidationOverlayEnabled(next);
    setEnabled(next);
    pushToast({
      msg: next
        ? 'Validation error overlay: ON (banners persist until dismissed)'
        : 'Validation error overlay: OFF (errors silent, console only)',
      kind: 'info',
    });
  };
  return (
    <button className="av-menu-item" onClick={flip}>
      <span className="av-icon">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
          <line x1="12" y1="9" x2="12" y2="13"/>
          <line x1="12" y1="17" x2="12.01" y2="17"/>
        </svg>
      </span>
      <span style={{flex:1}}>Validation Error Overlay</span>
      <span style={{fontSize:10,fontWeight:700,padding:'2px 8px',borderRadius:10,
                    background: enabled ? '#04844b' : '#706e6b', color:'#fff'}}>
        {enabled ? 'ON' : 'OFF'}
      </span>
    </button>
  );
}

/* ==========================================================
   AutomationsModal — Demo Controls panel for per-trigger toggling.
   Reads window.__POC__.triggers.metadata() for the registry, lets the
   presenter flip each entry on/off (persisted to localStorage), and
   shows what each does + when it fires.
   ========================================================== */
function AutomationsModal({onClose}){
  const triggers = (typeof window !== 'undefined' && window.__POC__?.triggers) || null;
  const all = useMemo(() => triggers && typeof triggers.metadata === 'function'
    ? triggers.metadata()
    : [], [triggers]);

  // Local state: name -> enabled (synced to localStorage on flip).
  const [enabledMap, setEnabledMap] = useState(() => {
    const m = {};
    for (const a of all) m[a.name] = isAutomationEnabled(a.name, a.defaultEnabled);
    return m;
  });

  // Object filter — '__all__' shows everything; otherwise only the
  // automations whose `object` matches.
  const [objectFilter, setObjectFilter] = useState('__all__');
  const objectOptions = useMemo(() => {
    const set = new Set();
    for (const a of all) if (a.object) set.add(a.object);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [all]);
  const filtered = useMemo(() => {
    if (objectFilter === '__all__') return all;
    return all.filter(a => a.object === objectFilter);
  }, [all, objectFilter]);

  const flip = (name) => {
    const next = !enabledMap[name];
    setAutomationEnabled(name, next);
    setEnabledMap(m => ({...m, [name]: next}));
    pushToast({
      msg: `${name}: ${next ? 'ON' : 'OFF'}`,
      kind: 'info',
    });
  };

  const resetAll = () => {
    if (!all.length) return;
    if (!confirm('Restore all automations to their built-in defaults?')) return;
    const m = {};
    for (const a of all) {
      try { localStorage.removeItem('poc_automation_' + a.name); } catch (_) {}
      m[a.name] = a.defaultEnabled !== false;
    }
    setEnabledMap(m);
    pushToast({msg: 'Automations reset to defaults', kind: 'info'});
  };

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={e => e.stopPropagation()}
           style={{minWidth: 720, maxWidth: 920, maxHeight: '88vh'}}>
        <div className="modal-head">
          <span className="title">Automations</span>
          <span style={{fontSize:11, color:'#706e6b', fontWeight:400, marginLeft:8}}>
            Demo Controls — toggle individual triggers on or off for the walkthrough.
          </span>
          <button className="modal-close" onClick={onClose} style={{marginLeft:'auto'}}>×</button>
        </div>
        <div className="modal-body" style={{padding:'12px 16px', overflowY:'auto'}}>
          {all.length > 0 && (
            <div style={{display:'flex', alignItems:'center', gap:10, marginBottom:14,
                         paddingBottom:10, borderBottom:'1px solid #f0f0f0'}}>
              <label style={{fontSize:11, fontWeight:600, color:'#3e3e3c', textTransform:'uppercase', letterSpacing:'.04em'}}>
                Object
              </label>
              <select className="ap-input"
                      style={{maxWidth:260, height:30, padding:'4px 8px'}}
                      value={objectFilter}
                      onChange={e => setObjectFilter(e.target.value)}>
                <option value="__all__">--All--</option>
                {objectOptions.map(o => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
              <span style={{fontSize:12, color:'#706e6b', marginLeft:'auto'}}>
                {filtered.length} of {all.length} automation{all.length === 1 ? '' : 's'}
                {objectFilter !== '__all__' && ` on ${objectFilter}`}
              </span>
            </div>
          )}
          {all.length === 0 ? (
            <div className="rl-empty">No automations registered. Check that <code>manifest.activeModules.automations</code> is enabled.</div>
          ) : filtered.length === 0 ? (
            <div className="rl-empty">No automations match the selected object.</div>
          ) : filtered.map(a => (
            <div key={a.name} className="auto-card">
              <div className="auto-card-head">
                <div className="auto-card-name">
                  <span style={{fontFamily:'ui-monospace,Menlo,Consolas,monospace', fontSize:12, color:'#16325c'}}>{a.name}</span>
                  {a.defaultEnabled === false && (
                    <span style={{marginLeft:8, fontSize:10, padding:'2px 6px', borderRadius:8,
                                  background:'#f3e8d2', color:'#7a3d00', fontWeight:600,
                                  letterSpacing:'.04em', textTransform:'uppercase'}}>
                      Off by default
                    </span>
                  )}
                </div>
                <AutomationToggle on={!!enabledMap[a.name]} onFlip={()=>flip(a.name)}/>
              </div>
              <div className="auto-card-body">
                <div className="auto-card-col">
                  <div className="auto-card-col-h">Description</div>
                  <div className="auto-card-col-text">{a.description || <span className="muted">—</span>}</div>
                </div>
                <div className="auto-card-col">
                  <div className="auto-card-col-h">Triggers</div>
                  <div className="auto-card-col-text">{a.triggers || <span className="muted">—</span>}</div>
                </div>
              </div>
              <div className="auto-card-meta">
                <span><strong>Object:</strong> {a.object}</span>
                <span><strong>When:</strong> {a.when}</span>
                {a.fields && a.fields.length > 0 && (
                  <span><strong>Watched fields:</strong> {a.fields.join(', ')}</span>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="modal-foot">
          <button className="btn-secondary" onClick={resetAll}>Reset to defaults</button>
          <button className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

function AutomationToggle({on, onFlip}){
  return (
    <button type="button"
            className={'auto-toggle' + (on ? ' on' : '')}
            role="switch"
            aria-checked={on ? 'true' : 'false'}
            onClick={onFlip}
            title={on ? 'Disable this automation' : 'Enable this automation'}>
      <span className="auto-toggle-track">
        <span className="auto-toggle-knob"/>
      </span>
      <span className="auto-toggle-label">{on ? 'ON' : 'OFF'}</span>
    </button>
  );
}

/* Wrap ORG().create/update/delete so any validation error fires the
   overlay AND still propagates to the caller (so callers that already
   handle errors keep working). Idempotent — only wraps once. */
function _wrapOrgForValidationOverlay(){
  const o = ORG();
  if(!o || o.__veWrapped) return;
  ['create','update','delete'].forEach(op => {
    const orig = o[op];
    if(typeof orig !== 'function') return;
    o[op] = function wrapped(...args){
      try {
        return orig.apply(this, args);
      } catch (err) {
        pushValidationError(err, {
          title: 'Validation failed',
          sobj: args[0],
          action: op,
        });
        throw err;
      }
    };
  });
  o.__veWrapped = true;
}

/* ---------- compat `org` global for ported components ---------- */
/* Legacy-demo components call org.get / org.list / org.create / org.update
   / org.delete — build a thin shim that forwards to the Org instance so
   the ported components run drop-in. */
window.org = {
  get: (sobj, id) => ORG().get(sobj, id),
  list: (sobj, predicate) => {
    const all = ORG().query(sobj, {});
    return predicate ? all.filter(predicate) : all;
  },
  create: (sobj, fields) => ORG().create(sobj, fields),
  update: (sobj, id, fields) => ORG().update(sobj, id, fields),
  delete: (sobj, id) => ORG().delete(sobj, id),
  // Legacy helper: returns the raw Map. Guard against consumers mutating.
  query: (sobj, opts) => ORG().query(sobj, opts || {}),
};

// Legacy components sometimes reference SCHEMA[sobj] as a shorthand.
// Forward to the current schema.
window.SCHEMA = new Proxy({}, {
  get: (_, sobj) => SCHEMA()[sobj],
  has: (_, sobj) => sobj in SCHEMA(),
  ownKeys: () => Reflect.ownKeys(SCHEMA()),
  getOwnPropertyDescriptor: (_, sobj) =>
    sobj in SCHEMA() ? {enumerable:true, configurable:true, value: SCHEMA()[sobj]} : undefined,
});

/* ---------- helpers referenced by compat + legacy logic ---------- */
/* Category bucket definitions — mirror the Bob's paper bid sheet Equipment
   / Labor+Supplies / Accessory split. Used for both plan rollup and OFP
   snapshot aggregation. */
const FP_CATEGORY_BUCKETS = {
  equipment: ['Equipment','Strip Heat','Thermostat'],
  labor:     ['Labor','Permit','Supplies'],
  accessory: ['Accessory','Fan','Note'],
};
function computePlanRollup(planId){
  const lines = ORG().query('Floor_Plan_Product__c', {where: r => r.Floor_Plan__c === planId});
  const sumFor = (cats)=> lines.filter(l=>cats.includes(l.Category__c))
    .reduce((s,l)=> s + ((Number(l.Quantity__c)||0) * (Number(l.Unit_Price__c)||0)), 0);
  const equipment = sumFor(FP_CATEGORY_BUCKETS.equipment);
  const labor     = sumFor(FP_CATEGORY_BUCKETS.labor);
  const accessory = sumFor(FP_CATEGORY_BUCKETS.accessory);
  return {
    EquipmentSubtotal: equipment,
    LaborSubtotal: labor,
    AccessorySubtotal: accessory,
    TotalPerPlan: equipment + labor + accessory,
    BOMLineCount: lines.length,
  };
}
function pickProductByFamily(planId, family){
  const lines = ORG().query('Floor_Plan_Product__c', {where: r => r.Floor_Plan__c === planId});
  for(const l of lines){
    const p = l.Product__c ? ORG().get('Product2', l.Product__c) : null;
    if(p && p.Family === family) return p;
  }
  return null;
}
function snapshotFpToOfp(fpId){
  /* Phase-1 data model keeps the OFP as a *live reference*, not a
     snapshot (memory: project_wesbobs_datamodel) — but we still stamp
     the equipment text + subtotals at create time so the OFP equipment
     sheet and drift detection work. "Resync from Plan" re-runs this. */
  const fp = ORG().get('Floor_Plan__c', fpId);
  if(!fp) return {};
  const rollup = computePlanRollup(fpId);
  const outdoor     = pickProductByFamily(fpId, 'Heat Pump');
  const furnace     = pickProductByFamily(fpId, 'Furnace');
  const coil        = pickProductByFamily(fpId, 'Coil');
  const airHandler  = pickProductByFamily(fpId, 'Air Handler');
  const waterHeater = pickProductByFamily(fpId, 'Water Heater');
  const thermostat  = pickProductByFamily(fpId, 'Thermostat');
  const gasPiping   = pickProductByFamily(fpId, 'Gas Piping');
  const stripHeat   = pickProductByFamily(fpId, 'Strip Heat');
  const fmtEq = (p)=> p ? ((p.Manufacturer__c ? p.Manufacturer__c+' ' : '') + (p.ProductCode||'')) : '';
  const sqFt = Number(fp.Square_Footage__c) || 0;
  const systemSize = sqFt<1500?1.5:sqFt<2000?2:sqFt<2500?3:sqFt<3200?3.5:4;
  return {
    Plan_Number__c: fp.Plan_Number__c,
    System_Size__c: systemSize,
    Primary_Heat_Pump__c:   fmtEq(outdoor),
    Primary_Furnace__c:     fmtEq(furnace),
    Primary_Coil__c:        fmtEq(coil),
    Primary_Air_Handler__c: fmtEq(airHandler),
    Water_Heater__c:        fmtEq(waterHeater) || 'Rinnai RUCS75i (by others)',
    Gas_Piping__c:          fmtEq(gasPiping) || ((fp.Primary_System_Type__c||'').includes('Gas') ? 'By plumber' : '(n/a — heat pump)'),
    Jumper_Duct__c:         stripHeat ? '(heat pump — no jumper duct)' : '(n/a)',
    Thermostat__c:          fmtEq(thermostat),
    Supply_Return_Ratio__c: fp.Supply_Return_Ratio__c || '',
    RVSX50_Count__c:        fp.RVSX50_Count__c ?? 0,
    Jumper_Duct_Count__c:   fp.Jumper_Duct_Count__c ?? 0,
    Equipment_Subtotal__c:  Math.round(rollup.EquipmentSubtotal*100)/100,
    Labor_Subtotal__c:      Math.round(rollup.LaborSubtotal*100)/100,
    Accessory_Subtotal__c:  Math.round(rollup.AccessorySubtotal*100)/100,
    Total_Per_Lot__c:       Math.round(rollup.TotalPerPlan*100)/100,
  };
}
function applyResyncFromPlan(ofpId){
  const ofp = ORG().get('Opportunity_Floor_Plan__c', ofpId);
  if(!ofp?.Floor_Plan__c) return;
  const snap = snapshotFpToOfp(ofp.Floor_Plan__c);
  ORG().update('Opportunity_Floor_Plan__c', ofpId, snap);
}
// Slice I: recomputeQuoteTotals removed. QuoteLineItem.TotalPrice,
// Quote.Subtotal, and Quote.GrandTotal are now declarative Formula/Rollup
// fields in schema.json; rollup.js recomputes them automatically on any
// mutation. See runtime/rollup.js + runtime/formula.js.
// Expose so ported legacy components that reference these helpers on
// window still work.
window.snapshotFpToOfp = snapshotFpToOfp;
window.applyResyncFromPlan = applyResyncFromPlan;
window.computePlanRollup = computePlanRollup;
window.pickProductByFamily = pickProductByFamily;
window.FP_CATEGORY_BUCKETS = FP_CATEGORY_BUCKETS;
window.USD = USD;
window.USDk = USDk;
window.fmtDate = fmtDate;
window.fmtDateTime = fmtDateTime;
window.pushToast = pushToast;
window.navigate = navigate;

/* ---------- schema helpers ----------
   v2 schema.json stores nameField as an object ({type,label}) describing the
   name field, not its API name, and uses pluralLabel instead of plural. These
   helpers paper over both so every caller gets the string it expects. */
function nameFieldApi(sobj){
  const s = SCHEMA()[sobj];
  if(!s) return 'Name';
  if(typeof s.nameField === 'string') return s.nameField; // legacy form
  // v2 convention: Task/Event name field is Subject; FeedItem is Body.
  if(sobj === 'Task' || sobj === 'Event') return 'Subject';
  if(sobj === 'FeedItem') return 'Body';
  // AutoNumber nameField → use the object's AutoNumber field (e.g.
  // WorkOrder.WorkOrderNumber, ServiceAppointment.AppointmentNumber).
  if(s.nameField && s.nameField.type === 'AutoNumber'){
    const fields = s.fields || {};
    for(const [k, v] of Object.entries(fields)){
      if(v && v.type === 'AutoNumber') return k;
    }
  }
  return 'Name';
}
function pluralLabel(sobj){
  const s = SCHEMA()[sobj];
  if(!s) return sobj;
  return s.pluralLabel || s.plural || s.label || sobj;
}
function userInitials(u){
  if(!u) return '?';
  const f = String(u.FirstName||'').slice(0,1);
  const l = String(u.LastName||'').slice(0,1);
  const combo = (f+l).toUpperCase();
  if(combo) return combo;
  if(u.Alias) return String(u.Alias).slice(0,2).toUpperCase();
  if(u.Name) return String(u.Name).slice(0,2).toUpperCase();
  return 'U';
}

function profileBadgeClass(profileName){
  const n = String(profileName||'').toLowerCase();
  if(n.includes('admin')) return 'admin';
  if(n.includes('sales')) return 'sales';
  return '';
}

function iconInitials(sobj){
  const s = SCHEMA()[sobj];
  if(!s) return (sobj||'?').slice(0,2).toUpperCase();
  return s.iconInitials || (s.label||sobj).slice(0,2).toUpperCase();
}
window.nameFieldApi = nameFieldApi;
window.pluralLabel  = pluralLabel;
window.iconInitials = iconInitials;

/* ---------- custom actions registry ----------
   Layout JSONs reference handlers like "createQuote" / "removeOfp".
   Resolve them here so the page-level components own the dispatch. */
function buildCustomActions({sobj, id, record, onCreateQuote, onRevise, onOpenPdf, onAddOfp, onEditBomLine, onEditQtyStart, onSpawnWorkOrders, onGetCandidates, onBookAppointment, onOpenCoverSheet, onCreateWorkOrderFromCase, onNewPermit}){
  return {
    createQuote: (row) => onCreateQuote && onCreateQuote(row?.Id || id),
    reviseQuote: () => onRevise && onRevise(record?.SyncedQuoteId || id),
    spawnWorkOrders: () => onSpawnWorkOrders && onSpawnWorkOrders(id),
    // New Permit flow on the Work Order (prefilled from WO + Jurisdiction).
    newPermit: () => onNewPermit && onNewPermit(id),
    // N.2 — FSL scheduling beat on ServiceAppointment.
    saGetCandidates:  () => onGetCandidates && onGetCandidates(id),
    saBookAppointment: () => onBookAppointment && onBookAppointment(id, null),
    // Cover Sheet — opens the field-tech screen flow keyed to this SA.
    saOpenCoverSheet: () => onOpenCoverSheet && onOpenCoverSheet(id),
    // Check In / Check Out — stamp Actual times and toast; no status
    // transition (path bar's Mark Stage as Complete drives Dispatched →
    // In Progress → Completed).
    saCheckIn: () => {
      ORG().update('ServiceAppointment', id, { ActualStartTime: new Date().toISOString() });
      pushToast({msg:'Checked in', kind:'success'});
    },
    saCheckOut: () => {
      const now = new Date();
      const r = ORG().get('ServiceAppointment', id);
      const patch = { ActualEndTime: now.toISOString() };
      if(r?.ActualStartTime){
        const mins = Math.max(0, Math.round((now - new Date(r.ActualStartTime))/60000));
        patch.ActualDuration = +(mins/60).toFixed(2);
      }
      ORG().update('ServiceAppointment', id, patch);
      pushToast({msg:'Checked out', kind:'success'});
    },
    removeOfp: (row) => {
      const ofpId = row.Id;
      const orphanedLines = ORG().query('QuoteLineItem', {where: r => r.Source_OFP__c === ofpId});
      orphanedLines.forEach(l => ORG().delete('QuoteLineItem', l.Id));
      ORG().delete('Opportunity_Floor_Plan__c', ofpId);
      // Slice I: rollup engine auto-recomputes Quote.Subtotal/GrandTotal
      // when child QuoteLineItem records are deleted.
      pushToast({msg:'Floor plan removed'+(orphanedLines.length?' ('+orphanedLines.length+' line item'+(orphanedLines.length===1?'':'s')+' cleared)':''), kind:'info'});
    },
    resyncFromPlan: () => {
      applyResyncFromPlan(id);
      pushToast({msg:'OFP re-stamped from current Floor Plan', kind:'info'});
    },
    approveOfp: () => {
      ORG().update('Opportunity_Floor_Plan__c', id, {Status__c: 'Approved'});
      pushToast({msg:'OFP marked Approved', kind:'info'});
    },
    openPdf: () => onOpenPdf && onOpenPdf(id),
    emailBuilder: () => pushToast({msg:'Quote emailed to the builder contact', kind:'info'}),
    addOfp: () => onAddOfp && onAddOfp(id),
    editBomLine: (row) => onEditBomLine && onEditBomLine(row.Id),
    editQty: (row) => onEditQtyStart && onEditQtyStart(row),
    removeLine: (row) => {
      ORG().delete('QuoteLineItem', row.Id);
      // Slice I: rollup engine auto-recomputes Quote totals on child delete.
      pushToast({msg:'Line removed', kind:'info'});
    },
  };
}

/* ---------- app launcher ----------
   Two-mode component matching Salesforce Lightning behavior:
     1. mini  — small flyout anchored under the waffle. Shows the Apps
                list by default. When the user starts typing, an Items
                section appears below the apps. "View All" link at the
                bottom escalates to the full modal.
     2. full  — full-screen modal with backdrop, two collapsible sections
                (All Apps as 3-col tile grid with descriptions + drag
                handles, All Items as compact tile grid / list-in-search).
                "Visit AppExchange" CTA in the header.
   Search state carries between modes so typing in mini → View All
   preserves the filter. */
function AppLauncher({onClose}){
  usePerms();
  useApp(); // re-render the active-app indicator when the user switches apps
  const [mode, setMode] = useState('mini'); // 'mini' | 'full'
  const [search, setSearch] = useState('');
  const [appsOpen, setAppsOpen] = useState(true);
  const [itemsOpen, setItemsOpen] = useState(true);
  const wrapRef = React.useRef(null);

  // Click-outside-closes only for mini mode (full has a backdrop).
  useEffect(() => {
    if (mode !== 'mini') return;
    function onDoc(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)
          && !e.target.closest?.('.gh-launcher')) {
        onClose();
      }
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [mode, onClose]);

  // ----- Apps: engagement Lightning Apps + customNavItems -----
  const apps = [];
  const m = MANIFEST() || {};
  const currentAppId = ActiveAppStore.get();
  // Manifest-declared apps — engagements can declare multiple Lightning
  // Apps under `apps`. Each tile activates that app (switches nav, label,
  // and persists the choice). The currently-active app gets a visual
  // marker (isActive) but stays clickable so users can "re-enter" home.
  const declaredApps = m.apps || {};
  for(const [appKey, appCfg] of Object.entries(declaredApps)){
    if(!appCfg || typeof appCfg !== 'object') continue;
    apps.push({
      id: 'app:'+appKey,
      label: appCfg.label || appKey,
      description: appCfg.description
        || `${m.displayName || m.slug || 'Engagement'} workspace`,
      iconInitials: (appCfg.label || appKey).slice(0,2).toUpperCase(),
      iconBg: appCfg.iconBg || '#1976d2',
      isActive: appKey === currentAppId,
      onActivate: ()=>{
        ActiveAppStore.set(appKey);
        navigate('#/one/');     // jump to home so the new app's nav surfaces cleanly
        onClose();
      },
    });
  }
  // customNavItems are Lightning-app-style tabs backed by a registered
  // component (Dispatch Console, etc.). Surface as additional app tiles.
  for(const it of navAppCustomItems()){
    apps.push({
      id: 'cni:'+it.id,
      label: it.label,
      description: it.description || 'Custom workspace',
      iconInitials: it.iconInitials || (it.label||'?').slice(0,2).toUpperCase(),
      iconBg: it.iconBg || '#e07b00',
      onActivate: ()=>{ navigate(it.route || ('#/c/'+it.component)); onClose(); },
    });
  }

  // ----- Items: navigable SObjects -----
  const items = [];
  const hide = new Set(['Profile','FeedItem']);
  for(const [name, s] of Object.entries(SCHEMA())){
    if(hide.has(name)) continue;
    if(s && s._stub) continue;
    if(PERMS() && !PERMS().can('read', name)) continue;
    items.push({
      name,
      label: pluralLabel(name),
      onActivate: ()=>{ navigate('#/l/'+name); onClose(); },
    });
  }
  items.sort((a,b)=> a.label.localeCompare(b.label));

  // ----- Search filtering -----
  const q = search.trim().toLowerCase();
  const matchedApps = q
    ? apps.filter(a =>
        (a.label||'').toLowerCase().includes(q)
        || (a.description||'').toLowerCase().includes(q))
    : apps;
  const matchedItems = q
    ? items.filter(i =>
        (i.label||'').toLowerCase().includes(q)
        || i.name.toLowerCase().includes(q))
    : items;

  // Highlight matching substring (Lightning UI mimic)
  const highlight = (text) => {
    if(!q) return text;
    const i = String(text||'').toLowerCase().indexOf(q);
    if(i < 0) return text;
    return (<>
      {String(text).slice(0,i)}
      <mark>{String(text).slice(i,i+q.length)}</mark>
      {String(text).slice(i+q.length)}
    </>);
  };

  // -------------------- MINI flyout --------------------
  if (mode === 'mini') {
    return (
      <div className="al-mini" ref={wrapRef}>
        <div className="al-mini-head">
          <h3 className="al-mini-title">App Launcher</h3>
          <button className="al-mini-close" onClick={onClose} title="Close">×</button>
        </div>
        <div className="al-mini-search-wrap">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/>
          </svg>
          <input
            className="al-mini-search"
            placeholder="Search apps and items..."
            value={search}
            autoFocus
            onChange={e=>setSearch(e.target.value)}
          />
        </div>
        <div className="al-mini-body">
          {/* Apps — always present */}
          {q ? (
            <div className="al-mini-section-name">Apps</div>
          ) : null}
          {matchedApps.length === 0 ? (
            q ? <div className="al-mini-empty">No results</div> : null
          ) : (
            <div className="al-mini-apps">
              {matchedApps.slice(0, 8).map(a => (
                <div key={a.id}
                     className={'al-mini-row' + (a.isActive ? ' active' : '')}
                     onClick={a.onActivate}>
                  <div className="al-mini-row-icon" style={{background: a.iconBg}}>
                    {a.iconInitials}
                  </div>
                  <div className="al-mini-row-label">{highlight(a.label)}</div>
                  {a.isActive && <span className="al-mini-row-current" title="Current app">●</span>}
                </div>
              ))}
            </div>
          )}
          {/* Items — only when searching (matches Salesforce mini behavior) */}
          {q && (
            <>
              <div className="al-mini-section-name al-mini-section-divider">Items</div>
              {matchedItems.length === 0 ? (
                <div className="al-mini-empty">No results</div>
              ) : (
                <div className="al-mini-items">
                  {matchedItems.slice(0, 6).map(i => (
                    <div key={i.name} className="al-mini-item" onClick={i.onActivate}>
                      {highlight(i.label)}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div className="al-mini-footer">
          <a className="al-mini-view-all" onClick={() => setMode('full')}>View All</a>
        </div>
      </div>
    );
  }

  // -------------------- FULL modal --------------------
  return (
    <div className="al-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="al-modal" onClick={e=>e.stopPropagation()}>
        <div className="al-modal-head">
          <h2 className="al-modal-title">App Launcher</h2>
          <div className="al-search-wrap">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/>
            </svg>
            <input
              className="al-search-input"
              placeholder="Search apps or items..."
              value={search}
              autoFocus
              onChange={e=>setSearch(e.target.value)}
            />
            {search && (
              <button className="al-search-clear" onClick={()=>setSearch('')} title="Clear">×</button>
            )}
          </div>
          <a className="al-appexchange" href="https://appexchange.salesforce.com" target="_blank" rel="noreferrer">Visit AppExchange</a>
          <button className="al-modal-close" onClick={onClose} title="Close">×</button>
        </div>
        <div className="al-modal-body">
          <section className="al-section">
            <div className="al-section-head" onClick={()=>setAppsOpen(v=>!v)}>
              <span className="al-caret">{appsOpen ? '▾' : '▸'}</span>
              <span className="al-section-name">{q ? 'Apps' : 'All Apps'}</span>
            </div>
            {appsOpen && (
              matchedApps.length === 0 ? (
                <div className="al-empty">No results</div>
              ) : (
                <div className="al-apps-grid">
                  {matchedApps.map(a => (
                    <div key={a.id}
                         className={'al-app-tile' + (a.isActive ? ' active' : '')}
                         onClick={a.onActivate}>
                      <div className="al-app-tile-icon" style={{background: a.iconBg}}>
                        {a.iconInitials}
                      </div>
                      <div className="al-app-tile-text">
                        <a className="al-app-tile-title">
                          {highlight(a.label)}
                          {a.isActive && <span className="al-app-tile-current" title="Currently active"> ●</span>}
                        </a>
                        <div className="al-app-tile-desc">{highlight(a.description)}</div>
                      </div>
                      <div className="al-app-tile-handle" title="Drag to rearrange">
                        <div className="al-dots-grid">
                          {[0,1,2,3,4,5].map(i => <span key={i}/>)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </section>
          <section className="al-section">
            <div className="al-section-head" onClick={()=>setItemsOpen(v=>!v)}>
              <span className="al-caret">{itemsOpen ? '▾' : '▸'}</span>
              <span className="al-section-name">{q ? 'Items' : 'All Items'}</span>
            </div>
            {itemsOpen && (
              matchedItems.length === 0 ? (
                <div className="al-empty">No results</div>
              ) : q ? (
                /* Search mode: render as flat list (matches SFDC) */
                <div className="al-items-list">
                  {matchedItems.map(i => (
                    <div key={i.name} className="al-item-row" onClick={i.onActivate}>
                      {highlight(i.label)}
                    </div>
                  ))}
                </div>
              ) : (
                /* Default: render as compact tile grid */
                <div className="al-items-grid">
                  {matchedItems.map(i => (
                    <div key={i.name} className="al-item-tile" onClick={i.onActivate}>
                      <Icon sobj={i.name} size={24}/>
                      <span className="al-item-tile-label">{i.label}</span>
                    </div>
                  ))}
                </div>
              )
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/* ---------- avatar menu + switch-user picker ---------- */
function AvatarMenu({onClose, onSwitchUser, onOpenAutomations}){
  const user    = ACTIVE_USER();
  const profile = PERMS()?.getProfile() || null;
  const ref     = useRef(null);

  useEffect(()=>{
    const onDown = (e)=>{
      if(ref.current && !ref.current.contains(e.target)) onClose();
    };
    const onKey  = (e)=> { if(e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return ()=> {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  },[onClose]);

  if(!user) return null;
  const badgeCls = profileBadgeClass(profile?.Name);
  return (
    <div className="av-menu" ref={ref} onClick={e=>e.stopPropagation()}>
      <div className="av-menu-head">
        <div className="big-avatar">{userInitials(user)}</div>
        <div className="who">
          <div className="name" title={user.Name}>{user.Name}</div>
          <div className="title" title={user.Title||''}>{user.Title || '—'}</div>
          {profile && (
            <span className={'profile-badge '+badgeCls}>{profile.Name}</span>
          )}
        </div>
      </div>
      <button className="av-menu-item" onClick={()=>{ onSwitchUser(); onClose(); }}>
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        </span>
        <span>Switch User</span>
      </button>
      <div className="av-menu-divider" />
      {/* N.8 — Demo Controls. Not present in a real org. Scoped to the
          avatar menu because these are presenter-only escape hatches
          (state reset + tab clear) for when a walkthrough wedges. */}
      <div style={{padding:'6px 14px 4px',fontSize:10,fontWeight:700,letterSpacing:'.06em',textTransform:'uppercase',color:'#706e6b'}}>Demo Controls</div>
      {/* T8.L Item A — Notification visibility mode. Lets the presenter
          keep the bell populated through persona switches. @poc-only. */}
      <div className="av-menu-flag">
        <label className="av-menu-flag-label" htmlFor="ntf-mode-select">Notification Visibility</label>
        <select id="ntf-mode-select"
                defaultValue={getNotificationMode()}
                onChange={e => setNotificationMode(e.target.value)}>
          <option value="regular">Regular Notifications</option>
          <option value="allow-self">Allow Self-Notification</option>
          <option value="all">Show All Notifications</option>
        </select>
      </div>
      <button className="av-menu-item" onClick={()=>{
        if(!confirm('Reset the demo database from seed? All tabs will close and any changes will be lost.')) return;
        try { ORG().reset(); } catch(_) { /* ignore */ }
        ConsoleStore.closeAllTabs();
        pushToast({msg:'Database reset from seed', kind:'success'});
        onClose();
      }}>
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"/><path d="M20.49 15A9 9 0 0 1 5.64 18.36L1 14"/></svg>
        </span>
        <span>Reset Database</span>
      </button>
      <button className="av-menu-item" onClick={()=>{
        // Pull this window's tab tree from the shared canonical (localStorage).
        // Use when another window changed the tabs and you want this one to match.
        const ok = ConsoleStore.refreshTabsFromCanonical();
        pushToast({msg: ok ? 'Tabs refreshed from saved session' : 'No saved tab session found', kind: ok ? 'success' : 'info'});
        onClose();
      }}>
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>
        </span>
        <span>Refresh Tabs</span>
      </button>
      <button className="av-menu-item" onClick={()=>{
        ConsoleStore.closeAllTabs();
        pushToast({msg:'All tabs closed', kind:'info'});
        onClose();
      }}>
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>
        </span>
        <span>Close All Tabs</span>
      </button>
      <ValidationOverlayToggle onClose={onClose}/>
      <button className="av-menu-item" onClick={()=>{ onOpenAutomations && onOpenAutomations(); }}>
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </span>
        <span style={{flex:1}}>Automations</span>
      </button>
      <button className="av-menu-item" onClick={()=>{ onClose && onClose(); try { window.__POC__ && window.__POC__.openQA && window.__POC__.openQA(); } catch(_) {} }}>
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        </span>
        <span style={{flex:1}}>Run QA Tests</span>
      </button>
      <div className="av-menu-divider" />
      <button className="av-menu-item" disabled style={{cursor:'default', opacity:.55}}
              title="Demo mode — real logout would redirect to the login page">
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
        </span>
        <span>Log Out</span>
      </button>
      <button className="av-menu-item" onClick={()=>{
                onClose && onClose();
                const slug = (MANIFEST() || {}).slug || new URLSearchParams(window.location.search).get('engagement') || '';
                window.open('admin/setup.html?engagement=' + encodeURIComponent(slug), '_blank');
              }}
              title="Open this engagement's Setup home in a new tab">
        <span className="av-icon">
          {/* Cog */}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="3"/>
            <path d="M12 2v3M12 19v3M22 12h-3M5 12H2M19.07 4.93l-2.12 2.12M7.05 16.95l-2.12 2.12M19.07 19.07l-2.12-2.12M7.05 7.05L4.93 4.93"/>
          </svg>
        </span>
        <span style={{flex:1}}>Setup</span>
        <span style={{ fontSize: 11, color: '#aaa' }}>↗</span>
      </button>
      <button className="av-menu-item" onClick={()=>{ onClose && onClose(); window.location.href = '../index.html'; }}
              title="Leave this engagement and return to the POC Cloud landing page">
        <span className="av-icon">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 12h13"/><path d="M10 6l-7 6 7 6"/><path d="M21 4v16"/>
          </svg>
        </span>
        <span>Exit POC</span>
      </button>
    </div>
  );
}

function UserPicker({onClose}){
  usePerms();
  const activeId = PERMS()?.getActiveUserId();
  const users    = (PERMS()?.listUsers() || []).slice().sort((a,b)=>{
    // Active user first, then by name
    if(a.Id === activeId) return -1;
    if(b.Id === activeId) return 1;
    return String(a.Name||'').localeCompare(String(b.Name||''));
  });
  const getProfile = (u)=> ORG().get('Profile', u.ProfileId);

  useEffect(()=>{
    const onKey = (e)=> { if(e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return ()=> document.removeEventListener('keydown', onKey);
  },[onClose]);

  const pick = (u)=>{
    if(u.Id === activeId){ onClose(); return; }
    PERMS().setActiveUser(u.Id);
    pushToast({msg: `Logged in as ${u.Name}`, kind: 'success'});
    onClose();
  };

  return (
    <div className="up-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="up-panel">
        <div className="up-head">
          <div>
            <h3>Switch User</h3>
            <div className="up-sub">Demo-only. Pick a persona to see how the app gates fields &amp; actions.</div>
          </div>
          <button className="up-close" onClick={onClose}>×</button>
        </div>
        <div className="up-body">
          {users.map(u => {
            const p = getProfile(u);
            const isCurrent = u.Id === activeId;
            const cls = profileBadgeClass(p?.Name);
            return (
              <div key={u.Id}
                   className={'up-row'+(isCurrent?' current':'')}
                   onClick={()=>pick(u)}>
                <div className="row-avatar">{userInitials(u)}</div>
                <div className="row-main">
                  <div className="row-name">{u.Name}</div>
                  <div className="row-sub">
                    <span>{u.Title || '—'}</span>
                    {p && <span className={'profile-chip '+cls}>{p.Name}</span>}
                    {u.CompanyName && <span>· {u.CompanyName}</span>}
                  </div>
                </div>
                {isCurrent && <div className="check" title="Currently logged in">✓</div>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------- global header ---------- */
/* ─────────────────────────────────────────────────────────────────────
   T8.L Item A — Notifications
   ─────────────────────────────────────────────────────────────────────
   The Notification__c SObject backs a clickable bell in GlobalHeader.
   - Unread count = COUNT(Notification__c WHERE Recipient__c = activeUser
                                          AND Read__c = false).
   - Dropdown panel lists the last 20 notifications addressed to the
     active user; clicking flips Read__c = true and navigates via
     Target_Object__c + Target_Record_Id__c.
   - Demo-menu visibility flag has three modes:
       'regular'   → standard filter; suppresses self-notifications at
                     creation time (recipient == activeUser).
       'allow-self'→ standard filter; does NOT suppress self-notifications
                     at creation time. Useful when a CSR demos their own
                     mobile request flow and wants to see the resulting
                     notification land in their own bell.
       'all'       → ignore the recipient filter; show every Notification__c
                     row. Fallback when persona switching has scattered
                     notifications across users mid-demo.

   The notify() helper centralizes Notification__c creation so the
   creation-time guard is honored consistently. Engagement automations
   call notify() instead of org.create('Notification__c', …).
   ───────────────────────────────────────────────────────────────────── */

// @poc-only: demo bell visibility flag — production Salesforce uses
//            per-recipient Custom Notification Types + user preferences
//            instead of a global "show all" override.
const NOTIFICATION_MODE_KEY = 'poccloud.demo.notificationMode';
function getNotificationMode(){
  try {
    const v = localStorage.getItem(NOTIFICATION_MODE_KEY);
    return (v === 'allow-self' || v === 'all') ? v : 'regular';
  } catch(_) { return 'regular'; }
}
function setNotificationMode(v){
  try {
    if(v === 'regular' || v === 'allow-self' || v === 'all'){
      localStorage.setItem(NOTIFICATION_MODE_KEY, v);
    }
  } catch(_) { /* ignore */ }
  // Force a re-render via a custom event listeners can subscribe to.
  try { window.dispatchEvent(new CustomEvent('poccloud:notification-mode-changed')); } catch(_) {}
}

// notify() — centralized helper for emitting Notification__c rows.
// Honors the demo-menu visibility flag's creation-time guard: in
// 'regular' mode, suppress notifications addressed to the active user.
// Returns the created record (or null if suppressed).
//
// @apex-equivalent: NotificationService.notify(Id recipientId, NotificationPayload p)
//                   → Messaging.CustomNotification.send(recipientId, type, title, body, targetId)
function notify(payload){
  const p = payload || {};
  const recipientId = p.Recipient__c || p.recipientId;
  if(!recipientId){
    console.warn('[notify] no recipient — skipping');
    return null;
  }
  const mode = getNotificationMode();
  const activeId = PERMS()?.getActiveUserId();
  if(mode === 'regular' && recipientId === activeId){
    console.info('[notify] suppressing self-notification (mode=regular)');
    return null;
  }
  const now = new Date().toISOString();
  const created = ORG().create('Notification__c', {
    Recipient__c:           recipientId,
    Title__c:               p.Title__c || p.title || '',
    Body__c:                p.Body__c  || p.body  || '',
    Notification_Type__c:   p.Notification_Type__c || p.type || 'Generic',
    Read__c:                false,
    Target_Object__c:       p.Target_Object__c    || p.targetObject || '',
    Target_Record_Id__c:    p.Target_Record_Id__c || p.targetRecordId || '',
    Sent_At__c:             p.Sent_At__c || now,
    OwnerId:                activeId || recipientId,
    CreatedDate:            now,
    LastModifiedDate:       now,
  });
  return created;
}
// Make notify() accessible to engagement automations via a stable global.
try { window.notify = notify; } catch(_) {}

// Notification type → icon-class + glyph (single char) for the
// dropdown row's circular icon. Type names mirror the picklist.
function notificationTypeMeta(type){
  switch(type){
    case 'Change Order Requested':         return { cls:'tCO',  glyph:'⇄' };
    case 'Service Appointment Dispatched': return { cls:'tSAD', glyph:'🚐' };
    case 'Service Appointment Completed':  return { cls:'tSAC', glyph:'✓' };
    case 'WOLI Updated':                   return { cls:'tWUP', glyph:'✎' };
    case 'Work Order Completed':           return { cls:'tWO',  glyph:'✓' };
    default:                               return { cls:'tGen', glyph:'⓵' };
  }
}

function formatNotificationTime(iso){
  if(!iso) return '';
  try {
    const d = new Date(iso);
    const opts = {month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit'};
    return d.toLocaleString(undefined, opts);
  } catch(_) { return iso; }
}

function listNotifications(){
  const activeId = PERMS()?.getActiveUserId();
  const mode = getNotificationMode();
  let rows = ORG().query('Notification__c', {}) || [];
  if(mode !== 'all' && activeId){
    rows = rows.filter(r => r.Recipient__c === activeId);
  }
  // Sort newest first by Sent_At__c (fallback CreatedDate)
  rows.sort((a,b) => {
    const at = a.Sent_At__c || a.CreatedDate || '';
    const bt = b.Sent_At__c || b.CreatedDate || '';
    return at < bt ? 1 : at > bt ? -1 : 0;
  });
  return rows.slice(0, 20);
}

function countUnreadNotifications(){
  const activeId = PERMS()?.getActiveUserId();
  const mode = getNotificationMode();
  let rows = ORG().query('Notification__c', {}) || [];
  if(mode !== 'all' && activeId){
    rows = rows.filter(r => r.Recipient__c === activeId);
  }
  return rows.filter(r => !r.Read__c).length;
}

function NotificationsPanel({onClose}){
  useOrg();
  const ref = useRef(null);
  useEffect(()=>{
    const onDown = (e)=>{
      if(ref.current && !ref.current.contains(e.target) && !e.target.closest('.gh-bell-trigger')){
        onClose();
      }
    };
    const onKey = (e)=> { if(e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return ()=> {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const rows = listNotifications();
  const activeId = PERMS()?.getActiveUserId();
  const mode = getNotificationMode();

  function handleClick(r){
    if(!r.Read__c){
      ORG().update('Notification__c', r.Id, { Read__c: true, LastModifiedDate: new Date().toISOString() });
    }
    if(r.Target_Object__c && r.Target_Record_Id__c){
      navigate('#/o/'+r.Target_Object__c+'/'+r.Target_Record_Id__c);
      onClose();
    }
  }
  function markAllRead(){
    const now = new Date().toISOString();
    rows.forEach(r => {
      if(!r.Read__c){
        ORG().update('Notification__c', r.Id, { Read__c: true, LastModifiedDate: now });
      }
    });
  }
  return (
    <div className="ntf-panel" ref={ref} onClick={e=>e.stopPropagation()}>
      <div className="ntf-head">
        <div className="ntf-title">Notifications</div>
        <button className="ntf-mark-all" onClick={markAllRead}>Mark all as read</button>
        <button className="ntf-close" onClick={onClose} title="Close">×</button>
      </div>
      {mode === 'all' && (
        <div style={{padding:'6px 14px', fontSize:11, background:'#fff8d6', color:'#7a5a00', borderBottom:'1px solid #f0e6b8'}}>
          Demo mode: <b>Show All Notifications</b> — bell is showing every Notification__c row, not just yours.
        </div>
      )}
      <div className="ntf-list">
        {rows.length === 0 && (
          <div className="ntf-empty">No notifications.</div>
        )}
        {rows.map(r => {
          const m = notificationTypeMeta(r.Notification_Type__c);
          return (
            <div className="ntf-row" key={r.Id} onClick={()=>handleClick(r)}>
              <div className={'ntf-icon '+m.cls}>{m.glyph}</div>
              <div className="ntf-body">
                <div className="ntf-title-line">{r.Title__c || '(no title)'}</div>
                {r.Body__c && <div className="ntf-body-line">{r.Body__c}</div>}
                <div className="ntf-ts">
                  <span>{formatNotificationTime(r.Sent_At__c || r.CreatedDate)}</span>
                  {!r.Read__c && <span className="ntf-ts-dot" />}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────
   T8.L Item B — Viewport-mode toggle (laptop ↔ phone)
   ─────────────────────────────────────────────────────────────────────
   Toggle button lives in GlobalHeader's right cluster, immediately
   before the bell. Stays visible in mobile mode so the demo presenter
   can always return to desktop.

   Mode is stored in `window.POC_VIEWPORT` (defined in mobile-shell.jsx).
   URL + localStorage hydration runs synchronously in index.html's
   inline boot script.

   When entering mobile mode, force-navigate away from desktop-only
   custom routes (Dispatch Console, etc.) so the mobile body slot
   doesn't try to render a desktop-only component squished into a phone
   outline. The default mobile route is the FieldServiceMobileApp.
   ───────────────────────────────────────────────────────────────────── */

/* ─────────────────────────────────────────────────────────────────────
   Surface picker — click-to-open flyout listing available shells.
   ───────────────────────────────────────────────────────────────────── */

function SurfacePicker(){
  const VP = (typeof window !== 'undefined' && window.POC_VIEWPORT) || null;
  const [mode, setMode] = useState(VP ? VP.get() : 'desktop');
  const [open, setOpen] = useState(false);
  const wrapRef = React.useRef(null);

  useEffect(() => {
    if (!VP) return;
    return VP.subscribe(m => setMode(m));
  }, [VP]);

  // Click-outside closer
  useEffect(() => {
    if (!open) return;
    function onDoc(e){
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (!VP) return null;

  // Which shells does this engagement support?
  // FSL Mobile is available when the engagement registered a FieldServiceMobileApp
  // (the FSL Mobile bundle, or a custom one). Desktop is always available.
  // Salesforce Mobile (generic phone reflow) is a placeholder for a future
  // platform shell — disabled with "Coming soon" until it lands.
  //
  // Form factor (phone ⇄ tablet) lives INSIDE each mobile card as a segmented
  // toggle. Phone is the working factor today; the tablet view for FSL is the
  // next build, so its segment shows a "soon" state.
  const hasFsl = !!resolveComponent('FieldServiceMobileApp');

  const phoneGlyph = (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="7" y="2" width="10" height="20" rx="2"/><line x1="11" y1="18" x2="13" y2="18"/>
    </svg>
  );
  const tabletGlyph = (
    <svg width="15" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="16" rx="2"/><line x1="17" y1="12" x2="17.5" y2="12"/>
    </svg>
  );

  // Segmented phone/tablet switch shown inside a mobile card. `live` cards wire
  // the phone segment to actually select the surface; the tablet segment is
  // disabled until that form factor ships.
  function FormFactorToggle({ live }){
    return (
      <span className={'gh-ff-toggle'+(live?'':' muted')} onClick={e=>e.stopPropagation()}>
        <span className="gh-ff-seg active" title="Phone"
          onClick={()=>{ if (live) flip('mobile'); }}>{phoneGlyph}</span>
        <span className="gh-ff-seg disabled" title="Tablet form factor — not available yet">{tabletGlyph}</span>
      </span>
    );
  }

  const surfaces = [
    {
      id: 'desktop',
      label: 'Desktop',
      hint: 'Full Lightning Console',
      enabled: true,
      icon: (
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="2" y="4" width="20" height="13" rx="2" ry="2"/>
          <path d="M8 21h8"/><path d="M12 17v4"/>
        </svg>
      ),
    },
    {
      id: 'mobile-sf',
      label: 'Salesforce Mobile',
      hint: 'Coming soon — phone-reflowed console',
      enabled: false,
      formFactor: true,
      icon: (
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="6" y="2" width="12" height="20" rx="2" ry="2"/>
          <line x1="12" y1="18" x2="12.01" y2="18"/>
        </svg>
      ),
    },
    {
      id: 'mobile',
      label: 'Field Service Mobile',
      hint: hasFsl ? 'FSL-orange mobile shell' : 'Install the FSL Mobile component bundle',
      enabled: hasFsl,
      formFactor: true,
      icon: (
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="6" y="2" width="12" height="20" rx="2" ry="2"/>
          <path d="M9 6h6" strokeWidth="1.4"/>
          <circle cx="12" cy="18" r="0.6" fill="currentColor"/>
        </svg>
      ),
    },
  ];

  // The current selection: 'mobile' viewport currently means FSL Mobile (the
  // only mobile shell that exists). Future selections (mobile-sf, tablet)
  // will set the corresponding store value.
  const activeId = mode === 'desktop' ? 'desktop' : 'mobile';
  const activeSurface = surfaces.find(s => s.id === activeId) || surfaces[0];

  function flip(target){
    if (target === 'mobile') {
      const hash = window.location.hash || '';
      if (hash.startsWith('#/c/')) navigate('#/one/');
    }
    VP.set(target);
    setOpen(false);
  }

  return (
    <div className="gh-surface" ref={wrapRef}>
      <button
        className="gh-surface-trigger"
        onClick={()=>setOpen(v=>!v)}
        title={`Surface: ${activeSurface.label}`}
        aria-expanded={open}
      >
        <span className="gh-surface-icon-sm">{activeSurface.icon}</span>
        <svg className="gh-surface-caret" width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 4.5l3 3 3-3"/>
        </svg>
      </button>
      {open && (
        <div className="gh-surface-flyout">
          <div className="gh-surface-flyout-title">Switch surface</div>
          <div className="gh-surface-grid">
            {surfaces.map(s => {
              const isActive = s.id === activeId;
              return (
                <button
                  key={s.id}
                  className={'gh-surface-tile'+(isActive?' active':'')+(s.enabled?'':' disabled')}
                  onClick={() => s.enabled && flip(s.id)}
                  disabled={!s.enabled}
                  title={s.hint}
                >
                  <span className="gh-surface-tile-top">
                    <span className="gh-surface-tile-icon">{s.icon}</span>
                    {s.formFactor && <FormFactorToggle live={s.enabled} />}
                  </span>
                  <span className="gh-surface-tile-label">{s.label}</span>
                  <span className="gh-surface-tile-hint">{s.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Back-compat alias: existing call sites use <ViewportToggle/>.
const ViewportToggle = SurfacePicker;

function NotificationsBell(){
  useOrg();
  const [open, setOpen] = useState(false);
  // Subscribe to mode-change events so the badge re-renders when the demo flag flips
  const [, force] = useState(0);
  useEffect(()=>{
    const h = ()=> force(n=>n+1);
    window.addEventListener('poccloud:notification-mode-changed', h);
    return ()=> window.removeEventListener('poccloud:notification-mode-changed', h);
  }, []);
  const unread = countUnreadNotifications();
  return (
    <>
      <div className="gh-icon gh-bell-trigger" title="Notifications" onClick={()=>setOpen(v=>!v)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 22c1.1 0 2-.9 2-2h-4a2 2 0 002 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4a1.5 1.5 0 00-3 0v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/>
        </svg>
        {unread > 0 && (
          <span className="gh-bell-badge">{unread > 99 ? '99+' : unread}</span>
        )}
      </div>
      {open && <NotificationsPanel onClose={()=>setOpen(false)} />}
    </>
  );
}

// C13/Q21: Generated Surfaces "⋯ More" entry. Lives in the global-header
// right cluster (next to the surface picker) so it's reachable from ANY
// surface — desktop or mobile — not buried in the mobile bottom-nav.
// Only renders when the engagement registered a GeneratedSurfacesPanel.
function GeneratedSurfacesButton(){
  const [open, setOpen] = useState(false);
  const Panel = resolveComponent('GeneratedSurfacesPanel');
  if(!Panel) return null;
  return (
    <>
      <div className="gh-icon" title="More — Generated Surfaces" onClick={()=>setOpen(true)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
      </div>
      {open && React.createElement(Panel, { onClose: ()=>setOpen(false) })}
    </>
  );
}

// ── Tweaks (demo control) ───────────────────────────────────────────────────
// Presenter-facing menu for swapping which build of a versioned component
// renders, live. Each item maps a localStorage key that a component's
// dispatcher reads via useTweak(); changing it dispatches 'poc-tweaks' so
// every subscribed dispatcher re-renders immediately.
const TWEAKS_REGISTRY = [
  {
    group: 'Component Versions',
    items: [
      { key: 'poc:tweak:fslCoverSheet', label: 'FSL Cover Sheet', def: 'v2',
        options: [
          { v: 'v2', label: 'V2 — Full details + notes (current)' },
          { v: 'v1', label: 'V1 — Materials only (backup)' },
        ] },
      { key: 'poc:tweak:createWorkOrders', label: 'Create Work Orders', def: 'v2',
        options: [
          { v: 'v2', label: 'V2 — Screen flow (current)' },
          { v: 'v1', label: 'V1 — Repeater (backup)' },
        ] },
    ],
  },
];

// Read a tweak value and re-render the caller whenever any tweak changes.
function useTweak(key, def){
  const read = () => { try { return localStorage.getItem(key) || def; } catch(_) { return def; } };
  const [v, setV] = useState(read);
  useEffect(() => {
    const h = () => setV(read());
    window.addEventListener('poc-tweaks', h);
    return () => window.removeEventListener('poc-tweaks', h);
  }, []);
  return v;
}
function setTweak(key, value){
  try { localStorage.setItem(key, value); } catch(_){}
  window.dispatchEvent(new Event('poc-tweaks'));
}

function TweaksMenu(){
  const [open, setOpen] = useState(false);
  const [, force] = useState(0);
  useEffect(() => {
    const h = () => force(n => n + 1);
    window.addEventListener('poc-tweaks', h);
    return () => window.removeEventListener('poc-tweaks', h);
  }, []);
  const cur = (it) => { try { return localStorage.getItem(it.key) || it.def; } catch(_) { return it.def; } };
  return (
    <>
      <div className="gh-icon" title="Tweaks — demo controls" onClick={() => setOpen(v => !v)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="3"/>
          <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/>
        </svg>
      </div>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 9998 }} />
          <div style={{ position: 'fixed', top: 48, right: 10, zIndex: 9999, width: 308,
                        background: '#fff', border: '1px solid #dddbda', borderRadius: 8,
                        boxShadow: '0 4px 16px rgba(0,0,0,.18)', padding: '10px 0', fontSize: 13 }}>
            <div style={{ padding: '4px 14px 8px', fontSize: 13, fontWeight: 700, color: '#080707', display: 'flex', alignItems: 'center', gap: 8 }}>
              Tweaks
              <span style={{ fontSize: 10, fontWeight: 600, color: '#706e6b', background: '#f3f2f2', border: '1px solid #e0dedd', borderRadius: 10, padding: '1px 8px' }}>demo</span>
            </div>
            {TWEAKS_REGISTRY.map(g => (
              <div key={g.group}>
                <div style={{ padding: '6px 14px 2px', fontSize: 10, fontWeight: 700, letterSpacing: .5, textTransform: 'uppercase', color: '#706e6b' }}>{g.group}</div>
                {g.items.map(it => (
                  <div key={it.key} style={{ padding: '6px 14px 10px' }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#3e3e3c', marginBottom: 5 }}>{it.label}</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {it.options.map(o => {
                        const active = cur(it) === o.v;
                        return (
                          <label key={o.v} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer',
                                   padding: '4px 8px', borderRadius: 4, background: active ? '#eef4ff' : 'transparent' }}>
                            <input type="radio" name={it.key} checked={active} onChange={() => setTweak(it.key, o.v)} />
                            <span style={{ color: active ? '#032d60' : '#3e3e3c', fontWeight: active ? 600 : 400 }}>{o.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
            <div style={{ padding: '8px 14px 2px', fontSize: 10, color: '#706e6b', borderTop: '1px solid #f3f2f2', marginTop: 4 }}>
              Applies live. Modals pick up the new version the next time they’re opened.
            </div>
          </div>
        </>
      )}
    </>
  );
}

function GlobalHeader(){
  useOrg();
  usePerms();
  useApp(); // re-render the app label + launcher tile actives on app switch
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [automationsOpen, setAutomationsOpen] = useState(false);
  const m = MANIFEST();
  const s = search.trim().toLowerCase();
  const results = useMemo(()=>{
    if(s.length < 2) return null;
    const hits = {};
    const p = PERMS();
    // Secondary fields searched in addition to the name field.
    const SECONDARY = ['Subject', 'Description', 'Notes__c', 'Job_Notes__c'];
    for(const objName of Object.keys(SCHEMA())){
      // H.4 gate: drop sobjs the active user can't read from search.
      if(p && !p.can('read', objName)) continue;
      const nameField = nameFieldApi(objName);
      const schemaObj = SCHEMA()[objName];
      const fields = schemaObj ? Object.keys(schemaObj.fields || {}) : [];
      const secondaryFields = SECONDARY.filter(f => f !== nameField && fields.includes(f));
      const rows = ORG().query(objName, {}).filter(r => {
        if(String(r[nameField]||'').toLowerCase().includes(s)) return true;
        return secondaryFields.some(f => String(r[f]||'').toLowerCase().includes(s));
      });
      if(rows.length) hits[objName] = { rows: rows.slice(0, 5), total: rows.length };
    }
    return hits;
  },[s]);
  return (
    <div className="gh">
      <div className="gh-launcher" title="App Launcher"
           onClick={()=>setLauncherOpen(v=>!v)}>
        <div className="dots"><span/><span/><span/><span/><span/><span/><span/><span/><span/></div>
      </div>
      {launcherOpen && <AppLauncher onClose={()=>setLauncherOpen(false)} />}
      <div className="gh-app">
        <span className="gh-app-badge">{(m.displayName||m.slug||'POC').toUpperCase()}</span>
        <span className="gh-app-name">{navAppLabel()}</span>
      </div>
      <div className="gh-search-wrap">
        <svg className="gh-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input className="gh-search"
               placeholder={`Search ${m.displayName || m.slug} and more…`}
               value={search}
               onChange={e=>setSearch(e.target.value)}
               onFocus={()=>setFocused(true)}
               onBlur={()=>setTimeout(()=>setFocused(false), 150)}/>
        {focused && results && Object.keys(results).length > 0 && (
          <div className="gh-search-results">
            {Object.entries(results).map(([obj, hit]) => (
              <div className="gh-sr-group" key={obj}>
                <div className="gh-sr-header">{pluralLabel(obj)}</div>
                {hit.rows.map(r => {
                  const nameField = nameFieldApi(obj);
                  return (
                    <div className="gh-sr-item" key={r.Id}
                         onMouseDown={(e)=>{e.preventDefault(); ConsoleStore.openAsWorkspace(obj, r.Id); setSearch('');}}>
                      <div className={'gh-sr-icon oi-'+obj}>{iconInitials(obj)}</div>
                      <div>
                        <div className="gh-sr-primary">{r[nameField]}</div>
                        <div className="gh-sr-secondary">{obj} · {r.Id}</div>
                      </div>
                    </div>
                  );
                })}
                {hit.total > 5 && (
                  <div className="gh-sr-more">{hit.total - 5} more result{hit.total - 5 === 1 ? '' : 's'} — refine your search</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="gh-right">
        <TweaksMenu/>
        <GeneratedSurfacesButton/>
        <ViewportToggle/>
        <NotificationsBell/>
        <div className="gh-icon" title="Help"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3M12 17h.01"/></svg></div>
        <div className="gh-avatar"
             onClick={()=>setAvatarOpen(v=>!v)}
             title={ACTIVE_USER()?.Name || ''}>
          {userInitials(ACTIVE_USER())}
          {avatarOpen && (
            <AvatarMenu onClose={()=>setAvatarOpen(false)}
                        onSwitchUser={()=>{ setAvatarOpen(false); setPickerOpen(true); }}
                        onOpenAutomations={()=>{ setAvatarOpen(false); setAutomationsOpen(true); }} />
          )}
        </div>
      </div>
      {pickerOpen && <UserPicker onClose={()=>setPickerOpen(false)} />}
      {automationsOpen && <AutomationsModal onClose={()=>setAutomationsOpen(false)} />}
    </div>
  );
}

/* ---------- console nav ---------- */

// Resolve a tab's display label + icon sobj from the current record.
// Records can rename after open, so we read live on each render.
function tabLabel(sobj, recordId){
  // Scoped related-list "View All" subtabs carry a synthetic recordId
  // (rl:<parentId>:<child>:<rel>); label them with the child's plural label.
  if(typeof recordId === 'string' && recordId.startsWith('rl:')) return pluralLabel(sobj);
  if(!sobj) return recordId || '?';
  const rec = ORG().get(sobj, recordId);
  if(!rec) return recordId || '?';
  return rec[nameFieldApi(sobj)] || recordId || '?';
}
function tabSobjInitial(sobj){
  if(!sobj) return '?';
  const label = SCHEMA()[sobj]?.label || sobj;
  return (label || '?').slice(0,1);
}

// Label for the pinned Navigation Menu tab. Mirrors the current nav
// route ("Home" for #/one/, pluralLabel for #/l/<sobj>).
function navTabLabel(navRoute){
  if(!navRoute || navRoute === '#/one/' || navRoute === '#/') return 'Home';
  const m = navRoute.match(/^#\/l\/([^\/?]+)/);
  if(m) return pluralLabel(m[1]);
  return 'Home';
}
function navTabIcon(navRoute){
  // Home → home glyph; list view → sobj initial bubble.
  if(!navRoute || navRoute === '#/one/' || navRoute === '#/') return {kind:'home'};
  const m = navRoute.match(/^#\/l\/([^\/?]+)/);
  if(m) return {kind:'sobj', sobj:m[1]};
  return {kind:'home'};
}

// The set of objects exposed in the active app's Nav Menu dropdown.
// Resolution order:
//   1. manifest.apps[defaultApp].navItems (when declared)
//   2. a conservative hardcoded fallback that only includes sobjs
//      actually defined in the current schema
// This mirrors real Salesforce where the App (Sales Console, Service
// Console, ...) determines which objects the Nav Menu exposes; the
// Profile narrows that further but we're one-profile for now.
// Single resolver — every nav-* helper reads off the same active-app id
// so they stay in sync. ActiveAppStore.get() handles fallback to
// manifest.defaultApp / first declared app / null.
function _activeAppCfg(){
  const m = MANIFEST() || {};
  const appId = ActiveAppStore.get() || m.defaultApp || (m.apps && Object.keys(m.apps)[0]);
  if(!appId || !m.apps || !m.apps[appId]) return { appId: null, cfg: null };
  return { appId, cfg: m.apps[appId] };
}
function navAppItems(){
  const { cfg } = _activeAppCfg();
  const declared = cfg && cfg.navItems;
  if(Array.isArray(declared) && declared.length){
    return declared.filter(n => SCHEMA()[n]);
  }
  const fallback = [
    'Account', 'Contact', 'Opportunity', 'Opportunity_Floor_Plan__c',
    'Quote', 'Floor_Plan__c', 'Product2', 'Task',
  ];
  return fallback.filter(n => SCHEMA()[n]);
}
// Manifest-declared "custom" nav items — pages backed by a registered
// component instead of an SObject. Surface as extra entries at the
// bottom of the Nav Menu dropdown and as tiles in the App Launcher.
// Salesforce equivalent: a Lightning App with a Tab pointing at an LWC.
function navAppCustomItems(){
  const { cfg } = _activeAppCfg();
  const declared = cfg && cfg.customNavItems;
  if(!Array.isArray(declared)) return [];
  return declared.filter(it => it && it.id && it.component);
}
function navAppLabel(){
  const { cfg, appId } = _activeAppCfg();
  return (cfg && cfg.label) || appId || 'Sales Console';
}

// Per-tab "⌄" options menu (mirrors Salesforce console tabs): Refresh Tab,
// Customize Tab, Set As Workspace Tab (subtabs only), Close Tab.
function TabCaretMenu({ wsId, subtabId, isSubtab }){
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = React.useRef(null);
  const key = subtabId || wsId;
  useEffect(()=>{
    if(!open) return;
    const h = (e)=>{ if(!e.target.closest || !e.target.closest('[data-tab-menu="'+key+'"]')) setOpen(false); };
    window.addEventListener('mousedown', h);
    return ()=> window.removeEventListener('mousedown', h);
  },[open, key]);
  const close = ()=> setOpen(false);
  const toggle = (e)=>{
    e.stopPropagation();
    if(!open && btnRef.current){
      const r = btnRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 2, left: r.left });
    }
    setOpen(v=>!v);
  };
  const refresh = ()=>{ close(); try { ORG().reloadFromStorage(); } catch(_){} pushToast({ msg:'Tab data refreshed from storage.', kind:'info' }); };
  const Item = ({label, onClick}) => (
    <button className="lv-gear-item" onMouseDown={(e)=>e.stopPropagation()}
            onClick={(e)=>{ e.stopPropagation(); onClick(); }}>{label}</button>
  );
  return (
    <div data-tab-menu={key} style={{display:'inline-flex'}}>
      <div ref={btnRef} className="cn-caret" title="Tab options"
           onMouseDown={(e)=>e.stopPropagation()}
           onClick={toggle}
           style={{display:'inline-flex', alignItems:'center', padding:'0 2px', cursor:'pointer', opacity:0.65}}>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M7 10l5 5 5-5z"/></svg>
      </div>
      {open && (
        // position:fixed so the menu escapes the tab bar's overflow-x:auto clip
        // (overflow-x forces overflow-y to clip too) — same trick the Nav Menu uses.
        <div className="lv-gear-menu" onMouseDown={(e)=>e.stopPropagation()} onClick={(e)=>e.stopPropagation()}
             style={{position:'fixed', top:pos.top, left:pos.left, right:'auto', minWidth:180, zIndex:9999, textAlign:'left'}}>
          <Item label="Refresh Tab" onClick={refresh}/>
          <Item label="Customize Tab" onClick={()=>{ close(); ConsoleStore.openCustomize(wsId, subtabId); }}/>
          {isSubtab && <Item label="Set As Workspace Tab" onClick={()=>{ close(); ConsoleStore.promoteSubtab(wsId, subtabId); }}/>}
          <Item label="Close Tab" onClick={()=>{ close(); isSubtab ? ConsoleStore.closeSubtab(wsId, subtabId) : ConsoleStore.closeWorkspace(wsId); }}/>
        </div>
      )}
    </div>
  );
}

// Customize Tab modal — renames just this open tab instance (name only; not
// persistent to the record, doesn't touch other tabs). Reads the transient
// target from ConsoleStore; renders nothing when no target is set.
function CustomizeTabModal(){
  const s = useConsoleStore();
  const t = s.customizeTarget;
  const entry = t ? (t.subtabId
    ? (s.subtabs[t.wsId] || []).find(x => x.id === t.subtabId)
    : s.workspaces.find(x => x.id === t.wsId)) : null;
  const original = entry ? tabLabel(entry.sobj, entry.recordId) : '';
  const [val, setVal] = useState('');
  useEffect(()=>{ if(entry) setVal(entry.customLabel || original); /* eslint-disable-next-line */ }, [t && t.wsId, t && t.subtabId]);
  if(!t || !entry) return null;
  const save = ()=> ConsoleStore.renameTab(t.wsId, t.subtabId, val);
  return (
    <div style={{position:'fixed', inset:0, background:'rgba(0,0,0,.45)', zIndex:9999, display:'flex', alignItems:'center', justifyContent:'center'}}
         onMouseDown={(e)=>{ if(e.target===e.currentTarget) ConsoleStore.closeCustomize(); }}>
      <div style={{background:'#fff', borderRadius:8, width:560, maxWidth:'90vw', boxShadow:'0 8px 32px rgba(0,0,0,.3)'}}>
        <div style={{padding:'20px 24px', borderBottom:'1px solid #dddbda', textAlign:'center', fontSize:18, fontWeight:600, color:'#16325c'}}>Customize Tab {original}</div>
        <div style={{padding:'24px'}}>
          <label style={{display:'block', fontSize:13, color:'#3e3e3c', marginBottom:6}}>Tab Label</label>
          <input autoFocus value={val} onChange={(e)=>setVal(e.target.value)}
                 onKeyDown={(e)=>{ if(e.key==='Enter') save(); if(e.key==='Escape') ConsoleStore.closeCustomize(); }}
                 style={{width:'100%', padding:'10px 12px', fontSize:14, border:'1px solid #c8c6c6', borderRadius:4, boxSizing:'border-box', fontFamily:'inherit'}}/>
          <div style={{fontSize:12, color:'#706e6b', marginTop:8}}>Renames only this open tab. Reopening the record restores its original name.</div>
        </div>
        <div style={{padding:'14px 24px', borderTop:'1px solid #dddbda', display:'flex', justifyContent:'flex-end', gap:10}}>
          <button onClick={()=>ConsoleStore.closeCustomize()} style={{padding:'8px 18px', border:'1px solid #c8c6c6', background:'#fff', borderRadius:4, cursor:'pointer', fontFamily:'inherit'}}>Cancel</button>
          <button onClick={save} style={{padding:'8px 18px', border:'none', background:'#0070d2', color:'#fff', borderRadius:4, cursor:'pointer', fontFamily:'inherit', fontWeight:600}}>Save</button>
        </div>
      </div>
    </div>
  );
}

function ConsoleNav(){
  useOrg(); // re-render when record labels change
  usePerms(); // re-render when active user changes → nav items re-gate
  useApp(); // re-render the nav menu when the active app switches
  const s = useConsoleStore();
  const [menuOpen, setMenuOpen] = useState(false);

  const navIcon = navTabIcon(s.navRoute);
  const navLabel = navTabLabel(s.navRoute);
  const navActive = s.activeWsId === 'nav';
  // H.4 gate: drop sobjs the active user can't read from the Nav Menu.
  const p = PERMS();
  const items = navAppItems().filter(sobj => !p || p.can('read', sobj));
  const customItems = navAppCustomItems();

  // Click-outside + Esc dismissal.
  useEffect(()=>{
    if(!menuOpen) return;
    const onDoc = (e)=>{
      if(!e.target.closest?.('.cn-nav-menu') && !e.target.closest?.('.cn-tab.nav')){
        setMenuOpen(false);
      }
    };
    const onEsc = (e)=>{ if(e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onEsc);
    return ()=>{
      window.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onEsc);
    };
  }, [menuOpen]);

  return (
    <React.Fragment>
      <div className="cn">
        <div className="cn-home"
             onClick={()=>{ navigate('#/one/'); setMenuOpen(false); }}
             title="Sales Console Home">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>
        </div>
        <div className="cn-tabs">
          {/* Pinned Navigation Menu tab — never closable.
              Split click targets: the body activates the Nav Menu (restoring
              its last route); the caret toggles the object-switcher dropdown.
              Mirrors real Salesforce Nav Menu behavior. */}
          <div className={'cn-tab nav '+(navActive?'active':'')}
               title="Navigation Menu">
            <div className="cn-nav-body"
                 onClick={()=>{ ConsoleStore.activateNav(); setMenuOpen(false); }}>
              {navIcon.kind === 'home'
                ? <div className="icon" style={{background:'#1b96ff'}}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>
                  </div>
                : <div className={'icon oi-'+navIcon.sobj}>{tabSobjInitial(navIcon.sobj)}</div>}
              <div className="label">{navLabel}</div>
            </div>
            <div className={'cn-nav-caret '+(menuOpen?'open':'')}
                 onClick={(e)=>{ e.stopPropagation(); setMenuOpen(v => !v); }}
                 title="Show navigation menu">▾</div>
            {menuOpen && (
              <div className="cn-nav-menu" onClick={(e)=> e.stopPropagation()}>
                <div className="cn-nav-menu-head">{navAppLabel()}</div>
                <div className="cn-nav-menu-item"
                     onClick={()=>{ navigate('#/one/'); setMenuOpen(false); }}>
                  <div className="icon" style={{background:'#1b96ff'}}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>
                  </div>
                  <div className="label">Home</div>
                </div>
                <div className="cn-nav-menu-divider"/>
                {items.map(sobj => (
                  <div key={sobj} className="cn-nav-menu-item"
                       onClick={()=>{ navigate('#/l/'+sobj); setMenuOpen(false); }}>
                    <div className={'icon oi-'+sobj}>{tabSobjInitial(sobj)}</div>
                    <div className="label">{pluralLabel(sobj)}</div>
                  </div>
                ))}
                {customItems.length > 0 && <div className="cn-nav-menu-divider"/>}
                {customItems.map(it => (
                  <div key={it.id} className="cn-nav-menu-item"
                       onClick={()=>{ navigate(it.route || ('#/c/'+it.component)); setMenuOpen(false); }}>
                    <div className="icon" style={{background: it.iconBg || '#e07b00'}}>
                      {it.iconInitials || it.label.slice(0,2).toUpperCase()}
                    </div>
                    <div className="label">{it.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Workspace tabs. */}
          {s.workspaces.map(ws => {
            const active = s.activeWsId === ws.id;
            const hasSubtabs = (s.subtabs[ws.id] || []).length > 0;
            // Custom-page workspace: pull label/icon from the manifest's
            // customNavItems entry whose component matches this tab.
            if(ws.kind === 'custom'){
              const meta = customItems.find(it => it.component === ws.component) || {};
              const label = meta.label || ws.component;
              const iconInitials = meta.iconInitials || label.slice(0,2).toUpperCase();
              const iconBg = meta.iconBg || '#e07b00';
              return (
                <div key={ws.id}
                     className={'cn-tab '+(active?'active':'')}
                     onClick={()=> ConsoleStore.activateWorkspace(ws.id)}
                     title={label}>
                  <div className="icon" style={{background: iconBg}}>{iconInitials}</div>
                  <div className="label">{label}</div>
                  <div className="close"
                       onClick={(e)=>{ e.stopPropagation(); ConsoleStore.closeWorkspace(ws.id); }}
                       title="Close tab">×</div>
                </div>
              );
            }
            return (
              <div key={ws.id}
                   className={'cn-tab '+(active?'active':'')}
                   onClick={()=> ConsoleStore.activateWorkspace(ws.id)}
                   title={ws.customLabel || tabLabel(ws.sobj, ws.recordId)}>
                <div className={'icon oi-'+ws.sobj}>{tabSobjInitial(ws.sobj)}</div>
                <div className="label">{ws.customLabel || tabLabel(ws.sobj, ws.recordId)}</div>
                <TabCaretMenu wsId={ws.id} isSubtab={false}/>
                <div className="close"
                     onClick={(e)=>{ e.stopPropagation(); ConsoleStore.closeWorkspace(ws.id); }}
                     title="Close tab">×</div>
                {hasSubtabs && !active && <div className="has-subtabs" />}
              </div>
            );
          })}
        </div>
      </div>
      <ConsoleSubtabBar />
    </React.Fragment>
  );
}

// Humanize a custom component name for a subtab label, e.g. "AccountHierarchy"
// → "Account Hierarchy".
function _customLabel(name){
  return String(name || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}
function ConsoleSubtabBar(){
  useOrg();
  const s = useConsoleStore();
  if(s.activeWsId === 'nav') return null;
  const ws = s.workspaces.find(x => x.id === s.activeWsId);
  // Custom-page workspaces don't host subtabs — they're not record pages.
  // Bail out before trying to render a "root subtab" that has no record.
  if(ws && ws.kind === 'custom') return null;
  const sts = s.subtabs[s.activeWsId] || [];
  if(sts.length === 0) return null;
  const activeSubId = s.activeSubtab[s.activeWsId] || null;
  return (
    <div className="cn-sub">
      <div className="cn-sub-tabs">
        {/* Root subtab = the workspace record itself. Always leftmost.
            Use activateWorkspaceRoot explicitly so the intent is clear and
            the click always lands on the parent record, even if another
            subtab inside this workspace was previously active. */}
        {ws && ws.sobj && (
          <div className={'cn-sub-tab '+(activeSubId===null?'active':'')}
               onClick={()=> ConsoleStore.activateWorkspaceRoot(ws.id)}
               title={tabLabel(ws.sobj, ws.recordId)}>
            <div className={'icon oi-'+ws.sobj}>{tabSobjInitial(ws.sobj)}</div>
            <div className="label">{tabLabel(ws.sobj, ws.recordId)}</div>
          </div>
        )}
        {sts.map(st => {
          const active = activeSubId === st.id;
          const isCustom = st.kind === 'custom';
          const lbl = isCustom
            ? (st.customLabel || _customLabel(st.component))
            : (st.customLabel || tabLabel(st.sobj, st.recordId));
          return (
            <div key={st.id}
                 className={'cn-sub-tab '+(active?'active':'')}
                 onClick={()=> ConsoleStore.activateSubtab(s.activeWsId, st.id)}
                 title={lbl}>
              <div className={'icon oi-'+(st.sobj || 'custom')}>{isCustom ? '⌗' : tabSobjInitial(st.sobj)}</div>
              <div className="label">{lbl}</div>
              <TabCaretMenu wsId={s.activeWsId} subtabId={st.id} isSubtab={true}/>
              <div className="close"
                   onClick={(e)=>{ e.stopPropagation(); ConsoleStore.closeSubtab(s.activeWsId, st.id); }}
                   title="Close subtab">×</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- right sidebar (Activities pinned) ---------- */
function RightSidebar({context}){
  useOrg();
  // When viewing a record, show activities WhatId'd to it; otherwise
  // show recent global activities.
  let tasks, events, feeds;
  if(context?.sobj && context?.id){
    tasks  = ORG().query('Task',     {where: r => r.WhatId === context.id});
    events = ORG().query('Event',    {where: r => r.WhatId === context.id});
    feeds  = ORG().query('FeedItem', {where: r => r.ParentId === context.id});
  } else {
    tasks  = ORG().query('Task',     {}).slice(-5);
    events = ORG().query('Event',    {}).slice(-3);
    feeds  = ORG().query('FeedItem', {}).slice(-5);
  }
  const items = [
    ...feeds .map(r => ({sort: r.CreatedDate, kind:'FeedItem', rec:r})),
    ...tasks .map(r => ({sort: r.ActivityDate || r.CreatedDate, kind:'Task', rec:r})),
    ...events.map(r => ({sort: r.ActivityDate || r.CreatedDate, kind:'Event', rec:r})),
  ].sort((a,b) => (b.sort||'').localeCompare(a.sort||'')).slice(0,12);
  return (
    <div className="ws-side">
      <h3>Activities {context?.sobj ? '· this record' : ''}</h3>
      {items.length === 0 ? (
        <div className="muted" style={{fontSize:12}}>No activities yet.</div>
      ) : items.map((it,i) => {
        const r = it.rec;
        return (
          <div className="act" key={i}>
            <div className="act-head">
              <div className={'act-icon oi-'+it.kind}>{it.kind[0]}</div>
              <div className="act-title">{r.Subject || r.Body?.slice(0,60) || r.Name}</div>
              <div className="act-date">{fmtDate(it.sort)}</div>
            </div>
            {(r.Description || r.Body) && (
              <div className="act-body">{(r.Description || r.Body || '').slice(0,140)}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------- Generic engagement-agnostic home ----------
   Built-in fallback when an engagement hasn't registered its own
   HomePage component via manifest.homePages. Detects what objects
   exist in the engagement's schema + seed and renders:

   1. Engagement header tile (display name, client, industry)
   2. Up to 4 stat tiles for the most-populated standard objects
   3. Recent-records table for the top-N populated objects (≤8 rows each)

   Engagements that want a tailored home should register their own
   component via manifest.components and route to it via
   manifest.homePages.<ProfileName>. Wesbobs's SalesHomePage now lives
   at engagements/wesbobs/components/SalesHomePage.jsx (it depends on
   Opportunity/Account-Builder-filter/Quote which aren't universal). */

// Standard objects we'll consider when picking what to surface on the
// generic home. Ordered by usefulness — earlier wins ties.
const GENERIC_HOME_CANDIDATES = [
  'Account', 'Contact', 'Lead', 'Opportunity', 'Quote',
  'Case', 'WorkOrder', 'ServiceAppointment', 'Asset',
  'Task', 'Event', 'Campaign', 'Order',
];

// Heuristic "display fields" per object — used for the recent-records
// table columns. Falls back to Name + LastModifiedDate for anything
// we don't have a hint for.
const GENERIC_HOME_TABLE_FIELDS = {
  Account:            ['Industry', 'Phone'],
  Contact:            ['Email', 'Phone'],
  Lead:               ['Company', 'Status'],
  Opportunity:        ['StageName', 'Amount'],
  Quote:              ['Status', 'GrandTotal'],
  Case:               ['Status', 'Priority'],
  WorkOrder:          ['Status', 'Subject'],
  ServiceAppointment: ['Status', 'SchedStartTime'],
  Asset:              ['Status', 'SerialNumber'],
  Task:               ['Subject', 'Status'],
  Event:              ['Subject', 'StartDateTime'],
  Campaign:           ['Type', 'Status'],
  Order:              ['Status', 'TotalAmount'],
};

function genericHomeStats() {
  const schema = SCHEMA() || {};
  const out = [];
  for (const name of GENERIC_HOME_CANDIDATES) {
    if (!schema[name]) continue;
    let rows = [];
    try { rows = ORG().query(name, {}) || []; } catch (_) { rows = []; }
    if (rows.length > 0) out.push({ name, count: rows.length });
  }
  return out.sort((a, b) => b.count - a.count);
}

function renderHomeFieldValue(obj, fname) {
  const v = obj[fname];
  if (v == null || v === '') return '—';
  const meta = (SCHEMA()[obj.attributes?.type] || {}).fields?.[fname];
  if (meta) {
    if (meta.type === 'Currency') return USD(v);
    if (meta.type === 'DateTime' || meta.type === 'Date') return fmtDate(v);
    if (meta.type === 'Picklist' || meta.type === 'MultiselectPicklist') {
      return renderPicklistValue(meta, v);
    }
  }
  return String(v);
}

function SalesHomePage() {
  useOrg();
  const m = MANIFEST() || {};
  const stats = genericHomeStats();
  const topFour = stats.slice(0, 4);

  // Pick up to two object names to surface as record tables. Prefer the
  // most-populated objects so the home shows substantive content even
  // when the engagement only models a handful of things.
  const tableObjects = stats.slice(0, 2).map(s => s.name);

  return (
    <div style={{ padding: 16 }}>
      {/* Engagement header + up to 3 stat tiles, all on one row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 12 }}>
        <div className="tile" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: 11, color: '#706e6b', fontWeight: 600 }}>{(m.industry || 'POC').toUpperCase()}</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#032d60', marginTop: 2 }}>{m.displayName || m.slug || 'Engagement'}</div>
          <div style={{ fontSize: 11, color: '#706e6b', marginTop: 4 }}>
            {m.client ? m.client + ' · ' : ''}metadata-driven
          </div>
        </div>
        {topFour.slice(0, 3).map(({ name, count }) => {
          const label = (SCHEMA()[name]?.pluralLabel || SCHEMA()[name]?.label || name).toUpperCase();
          return (
            <div key={name} className="tile" style={{ padding: '14px 16px', cursor: 'pointer' }}
                 onClick={() => navigate('#/o/' + name + '/')}>
              <div style={{ fontSize: 11, color: '#706e6b', fontWeight: 600 }}>{label}</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#032d60' }}>{count.toLocaleString()}</div>
              <div style={{ fontSize: 11, color: '#706e6b', marginTop: 4 }}>seeded records</div>
            </div>
          );
        })}
        {/* Pad the row with empty tiles so the header sits flush even when
            fewer than 3 standard objects are populated. */}
        {Array.from({ length: Math.max(0, 3 - topFour.slice(0, 3).length) }).map((_, i) => (
          <div key={'pad-' + i} className="tile" style={{ padding: '14px 16px', opacity: 0.4 }}>
            <div style={{ fontSize: 11, color: '#706e6b', fontWeight: 600 }}>—</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#dddbda' }}>0</div>
            <div style={{ fontSize: 11, color: '#706e6b', marginTop: 4 }}>no seed data</div>
          </div>
        ))}
      </div>

      {tableObjects.length === 0 ? (
        <div className="tile" style={{ padding: 24, textAlign: 'center', color: '#706e6b', fontSize: 13 }}>
          No records in seed yet. Add data to <code>engagements/{m.slug}/seed.json</code> or open the Schema Explorer to inspect what's available.
        </div>
      ) : (
        tableObjects.map((name) => (
          <RecentRecordsTile key={name} sobj={name} />
        ))
      )}
    </div>
  );
}

function RecentRecordsTile({ sobj }) {
  useOrg();
  const schemaEntry = SCHEMA()[sobj];
  if (!schemaEntry) return null;
  // Sort by LastModifiedDate desc when available; else by Id desc as a stable proxy.
  let rows = (ORG().query(sobj, {}) || []).slice();
  rows.sort((a, b) => {
    const al = a.LastModifiedDate || a.CreatedDate || a.Id || '';
    const bl = b.LastModifiedDate || b.CreatedDate || b.Id || '';
    return String(bl).localeCompare(String(al));
  });
  const recent = rows.slice(0, 8);
  const extraFields = (GENERIC_HOME_TABLE_FIELDS[sobj] || []).filter(f => schemaEntry.fields?.[f]);
  const cols = [
    { key: nameFieldApi(sobj) || 'Name', label: schemaEntry.label || sobj },
    ...extraFields.map(f => ({ key: f, label: schemaEntry.fields[f].label || f })),
    { key: '__modified', label: 'Modified' },
  ];
  return (
    <div className="tile">
      <div className="tile-header">
        <Icon sobj={sobj} size={20} />
        <span className="title">Recent {schemaEntry.pluralLabel || schemaEntry.label || sobj}</span>
        <span className="count">({recent.length}{rows.length > recent.length ? ' of ' + rows.length : ''})</span>
      </div>
      <div className="tile-body flush">
        <table className="rl-table">
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={c.key} style={i === cols.length - 1 ? { textAlign: 'right' } : undefined}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {recent.map(r => (
              <tr key={r.Id}>
                {cols.map((c, i) => {
                  if (c.key === '__modified') {
                    return <td key={c.key} style={{ textAlign: 'right', color: '#706e6b' }}>{fmtDate(r.LastModifiedDate || r.CreatedDate)}</td>;
                  }
                  if (i === 0) {
                    const label = r[c.key] != null && r[c.key] !== '' ? String(r[c.key]) : ('—');
                    return (
                      <td key={c.key}>
                        <a className="link" onClick={() => navigate('#/o/' + sobj + '/' + r.Id)}>{label}</a>
                      </td>
                    );
                  }
                  return <td key={c.key}>{renderHomeFieldValue({ ...r, attributes: { type: sobj } }, c.key)}</td>;
                })}
              </tr>
            ))}
            {recent.length === 0 && (
              <tr><td colSpan={cols.length} style={{ textAlign: 'center', color: '#706e6b', padding: 16 }}>No records yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- list view: filter operator evaluator ----------
   Implements the Salesforce-style operator vocabulary declared in
   docs/CONVENTIONS.md §1.5. Each operator is a pure (rowValue, filterValue)
   predicate. Comparisons use loose JS semantics — picklists/checkboxes/text
   compare as their stored representation; numbers/dates compare with `<`/`>`.
   includes/excludes treat the row's value as a delimited multiselect string.
*/
function lvCoerce(v){ return v==null ? '' : v; }
function lvLower(v){ return String(lvCoerce(v)).toLowerCase(); }
function lvMultiset(v){
  if(Array.isArray(v)) return v.map(x => String(x).toLowerCase());
  return String(lvCoerce(v)).split(/[;,]/).map(x => x.trim().toLowerCase()).filter(Boolean);
}
// T8.M — coerce both sides to string for `equals`/`notEqual` so list-view
// filters on Checkbox fields work (filter value comes from JSON as the
// string "true"/"false", record value is a real boolean). Salesforce
// list-view filters also stringify both sides — mirror that. Prior
// behavior used `===` strict, which silently dropped Checkbox filters.
function lvEq(a, b){ return String(lvCoerce(a)) === String(lvCoerce(b)); }
const LV_OPERATORS = {
  equals:        (a,b) => lvEq(a, b),
  notEqual:      (a,b) => !lvEq(a, b),
  lessThan:      (a,b) => a != null && a < b,
  greaterThan:   (a,b) => a != null && a > b,
  lessOrEqual:   (a,b) => a != null && a <= b,
  greaterOrEqual:(a,b) => a != null && a >= b,
  contains:      (a,b) => lvLower(a).includes(String(b).toLowerCase()),
  notContain:    (a,b) => !lvLower(a).includes(String(b).toLowerCase()),
  startsWith:    (a,b) => lvLower(a).startsWith(String(b).toLowerCase()),
  includes:      (a,b) => {
    const set = lvMultiset(a);
    const want = Array.isArray(b) ? b : [b];
    return want.every(w => set.includes(String(w).toLowerCase()));
  },
  excludes:      (a,b) => {
    const set = lvMultiset(a);
    const want = Array.isArray(b) ? b : [b];
    return want.every(w => !set.includes(String(w).toLowerCase()));
  },
};
function applyListViewFilters(rows, filters){
  if(!Array.isArray(filters) || !filters.length) return rows;
  return rows.filter(r => filters.every(f => {
    const op = LV_OPERATORS[f.operation || 'equals'];
    if(!op){
      // Unknown operator — fail closed but log so authors notice.
      // eslint-disable-next-line no-console
      console.warn('[listView] unknown operator', f.operation, 'on', f.field);
      return true;
    }
    return op(r[f.field], f.value);
  }));
}

/* ---------- list view: sort comparator ----------
   Click-to-sort. Type-aware: numbers/currency/percent → numeric;
   dates → time; lookups → resolved name (so sorting by OwnerId
   shows alphabetical owner names, not raw IDs). Null sorts last.
*/
function lvSortRows(rows, sobj, col, dir){
  if(!col) return rows;
  const meta = SCHEMA()[sobj]?.fields?.[col];
  const numeric = meta && ['Number','Currency','Percent','Integer','Double'].includes(meta.type);
  const dateLike = meta && ['Date','DateTime','Time'].includes(meta.type);
  const lookup = meta && (meta.type === 'Lookup' || meta.type === 'MasterDetail');
  const checkbox = meta && meta.type === 'Checkbox';

  const keyFor = (r) => {
    const raw = r[col];
    if(raw == null || raw === '') return null;
    if(numeric) return Number(raw);
    if(dateLike) return Date.parse(raw) || 0;
    if(checkbox) return raw ? 1 : 0;
    if(lookup){
      const target = ORG().get(meta.referenceTo, raw);
      return target ? String(target[nameFieldApi(meta.referenceTo)] || raw).toLowerCase() : String(raw).toLowerCase();
    }
    return String(raw).toLowerCase();
  };

  const sign = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a,b) => {
    const ka = keyFor(a), kb = keyFor(b);
    if(ka == null && kb == null) return 0;
    if(ka == null) return 1;          // nulls always last
    if(kb == null) return -1;
    if(ka < kb) return -1*sign;
    if(ka > kb) return  1*sign;
    return 0;
  });
}

/* ---------- list view: localStorage state ----------
   Two persisted bits per (slug, sobj):
     pinnedView  — apiName of the user's pinned default for this object.
                   When set, navigating to #/l/<sobj> (no viewId) lands here.
     recent      — small MRU array of viewIds the user has opened. Drives
                   the "Recent List Views" section in the picker dropdown.
*/
function lvStorageKey(kind, sobj){
  const slug = MANIFEST()?.slug || 'default';
  return `poccloud:${slug}:listview:${kind}:${sobj}`;
}
function lvReadJson(kind, sobj, fallback){
  try { const v = localStorage.getItem(lvStorageKey(kind, sobj)); return v == null ? fallback : JSON.parse(v); }
  catch { return fallback; }
}
function lvWriteJson(kind, sobj, value){
  try { localStorage.setItem(lvStorageKey(kind, sobj), JSON.stringify(value)); } catch {}
}
function lvGetPinned(sobj){ return lvReadJson('pinned', sobj, null); }
function lvSetPinned(sobj, apiName){
  if(!apiName) localStorage.removeItem(lvStorageKey('pinned', sobj));
  else lvWriteJson('pinned', sobj, apiName);
}
function lvGetRecent(sobj){ const v = lvReadJson('recent', sobj, []); return Array.isArray(v) ? v : []; }
function lvPushRecent(sobj, apiName){
  if(!apiName) return;
  const cur = lvGetRecent(sobj).filter(x => x !== apiName);
  cur.unshift(apiName);
  lvWriteJson('recent', sobj, cur.slice(0, 6));
}

/* Per-(sobj, viewId) column override. NULL means "use the view's
   declared columns" — the absence of a stored entry is the canonical
   "use defaults" signal, so clearing the entry restores defaults. */
function lvColumnsKey(sobj, viewId){
  const slug = MANIFEST()?.slug || 'default';
  return `poccloud:${slug}:listview:columns:${sobj}:${viewId || 'default'}`;
}
function lvGetColumns(sobj, viewId){
  try {
    const v = localStorage.getItem(lvColumnsKey(sobj, viewId));
    return v ? JSON.parse(v) : null;
  } catch { return null; }
}
function lvSetColumns(sobj, viewId, columns){
  try {
    if (columns == null) localStorage.removeItem(lvColumnsKey(sobj, viewId));
    else localStorage.setItem(lvColumnsKey(sobj, viewId), JSON.stringify(columns));
  } catch {}
}

/* ---------- list view: recently-viewed records MRU ----------
   Record Ids the active user has opened, newest first, per (slug, sobj).
   RecordPage pushes on mount (renderers.jsx); the synthesized "Recently
   Viewed" standard view reads it. Falls back to recently-modified when the
   MRU is empty so a fresh session's default view isn't blank. */
function lvRecentRecordsKey(sobj){
  const slug = MANIFEST()?.slug || 'default';
  return `poccloud:${slug}:listview:recentrecords:${sobj}`;
}
function lvGetRecentRecords(sobj){
  try { const v = JSON.parse(localStorage.getItem(lvRecentRecordsKey(sobj))); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
function lvPushRecentRecord(sobj, id){
  if(!sobj || !id) return;
  try {
    const cur = lvGetRecentRecords(sobj).filter(x => x !== id);
    cur.unshift(id);
    localStorage.setItem(lvRecentRecordsKey(sobj), JSON.stringify(cur.slice(0, 50)));
  } catch {}
}

/* ---------- list view: user-created (custom) view definitions ----------
   Persisted per (slug, sobj) as an array of full view defs. Merge in after
   the synthesized standard views + schema-declared views. ONLY these are
   renamable/deletable — system (All/My/Recently Viewed) and schema views are
   read-only, matching Salesforce (you can't delete a standard list view). */
function lvCustomViewsKey(sobj){
  const slug = MANIFEST()?.slug || 'default';
  return `poccloud:${slug}:listview:customviews:${sobj}`;
}
function lvGetCustomViews(sobj){
  try { const v = JSON.parse(localStorage.getItem(lvCustomViewsKey(sobj))); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
function lvWriteCustomViews(sobj, arr){
  try { localStorage.setItem(lvCustomViewsKey(sobj), JSON.stringify(arr || [])); } catch {}
}
function lvSaveCustomView(sobj, def){
  const arr = lvGetCustomViews(sobj);
  const i = arr.findIndex(v => v.apiName === def.apiName);
  if(i >= 0) arr[i] = def; else arr.push(def);
  lvWriteCustomViews(sobj, arr);
}
function lvDeleteCustomView(sobj, apiName){
  lvWriteCustomViews(sobj, lvGetCustomViews(sobj).filter(v => v.apiName !== apiName));
}

/* Per-(sobj, viewId) filter + filter-logic override. Lets the user Save filter
   settings onto ANY view — standard (All / My / Recently Viewed) or custom —
   in place, without cloning. An empty saved set is stored as an explicit empty
   override (NOT removed) so it overrides any schema-declared default filter.
   resolveListViews overlays this on top of each view's base filters, so the
   active view itself carries the saved filters and Save As is the only path
   that clones to a new view (leaving the originating view untouched). */
function lvViewFilterKey(sobj, apiName){
  const slug = MANIFEST()?.slug || 'default';
  return `poccloud:${slug}:listview:filters:${sobj}:${apiName}`;
}
function lvGetViewFilters(sobj, apiName){
  try { const v = JSON.parse(localStorage.getItem(lvViewFilterKey(sobj, apiName))); return v && typeof v === 'object' ? v : null; }
  catch { return null; }
}
function lvSetViewFilters(sobj, apiName, filters, filterLogic){
  const fs = Array.isArray(filters) ? filters.filter(f => f && f.field) : [];
  // An explicit Save is authoritative — ALWAYS persist the saved state,
  // including an empty filter set. Removing the override on empty would let a
  // schema-declared default filter (e.g. Accounts "Builders" = Type equals
  // Builder) resurface on the next render, silently undoing the user's clear.
  try { localStorage.setItem(lvViewFilterKey(sobj, apiName), JSON.stringify({ filters: fs, filterLogic: filterLogic || '' })); } catch {}
}

/* ---------- list view: standard + merged view resolution ----------
   Order (Salesforce-like): Recently Viewed, All {Plural}, My {Plural}
   (only when the object has OwnerId), then schema-declared views, then
   user-created views from localStorage. Dedupe by apiName (first wins);
   synthesized standards win over schema duplicates named all/recent/mine. */
function lvOwnerField(s){ return s?.fields?.OwnerId ? 'OwnerId' : null; }
const LV_SYSTEM_VIEW_IDS = new Set(['all','recent','mine']);
function resolveListViews(sobj, s){
  const fallbackCols = (s.compactLayout?.fields && s.compactLayout.fields.length)
    ? s.compactLayout.fields : [nameFieldApi(sobj)];
  const ownerField = lvOwnerField(s);
  const std = [];
  std.push({ apiName:'recent', label:'Recently Viewed', columns: fallbackCols.slice(), filterScope:'Recent',     filters:[], filterLogic:'', system:true });
  std.push({ apiName:'all',    label:'All ' + pluralLabel(sobj), columns: fallbackCols.slice(), filterScope:'Everything', filters:[], filterLogic:'', system:true });
  if(ownerField)
    std.push({ apiName:'mine', label:'My ' + pluralLabel(sobj),  columns: fallbackCols.slice(), filterScope:'Mine',       filters:[], filterLogic:'', system:true });
  const schemaViews = (s.listViews || [])
    .filter(v => v && v.apiName && !LV_SYSTEM_VIEW_IDS.has(v.apiName) && !/^(recently viewed|all\s)/i.test(v.label || ''))
    .map(v => Object.assign({ filterScope:'Everything', filters:[], filterLogic:'', system:false }, v));
  const custom = lvGetCustomViews(sobj)
    .map(v => Object.assign({ filterScope:'Everything', filters:[], filterLogic:'', system:false, custom:true }, v));
  const out = [], seen = new Set();
  for(const v of [...std, ...schemaViews, ...custom]){
    if(!v.apiName || seen.has(v.apiName)) continue;
    seen.add(v.apiName);
    // Overlay any saved in-place filter edits for this view.
    const ov = lvGetViewFilters(sobj, v.apiName);
    if(ov){ v.filters = ov.filters || []; v.filterLogic = ov.filterLogic || ''; }
    out.push(v);
  }
  return out;
}

/* ---------- list view: scope + filter operators + boolean filter logic ----------
   lvScopeRows applies the view's filterScope (Everything / Mine / Recent)
   to the full row set BEFORE per-field filters run. */
function lvScopeRows(rows, sobj, s, view){
  const scope = view?.filterScope;
  if(scope === 'Mine'){
    const owner = lvOwnerField(s);
    const uid = PERMS()?.getActiveUserId?.();
    if(owner && uid) return rows.filter(r => r[owner] === uid);
    return rows;
  }
  if(scope === 'Recent'){
    const order = lvGetRecentRecords(sobj);
    if(order.length){
      const idx = new Map(order.map((id,i)=>[id,i]));
      return rows.filter(r => idx.has(r.Id)).sort((a,b)=> idx.get(a.Id) - idx.get(b.Id));
    }
    // Empty MRU → approximate with most-recently-modified so the default
    // landing view is never blank in a fresh session.
    return [...rows].sort((a,b)=> Date.parse(b.LastModifiedDate||0) - Date.parse(a.LastModifiedDate||0));
  }
  return rows; // Everything
}

const LV_OP_LABELS = {
  equals:'equals', notEqual:'not equal to',
  lessThan:'less than', greaterThan:'greater than',
  lessOrEqual:'less or equal', greaterOrEqual:'greater or equal',
  contains:'contains', notContain:'does not contain', startsWith:'starts with',
  includes:'includes', excludes:'excludes',
};
function lvOperatorsForType(meta){
  const t = meta?.type;
  if(['Number','Currency','Percent','Integer','Double','Date','DateTime'].includes(t))
    return ['equals','notEqual','lessThan','greaterThan','lessOrEqual','greaterOrEqual'];
  if(t === 'Checkbox' || t === 'Picklist') return ['equals','notEqual'];
  if(t === 'MultiselectPicklist' || t === 'MultiSelectPicklist') return ['includes','excludes'];
  if(t === 'Lookup' || t === 'MasterDetail') return ['equals','notEqual'];
  return ['equals','notEqual','contains','notContain','startsWith'];
}

/* Recursive-descent parser for the "Add Filter Logic" boolean expression.
   Grammar: expr := and ('OR' and)* ; and := unary ('AND' unary)* ;
   unary := 'NOT' unary | primary ; primary := NUMBER | '(' expr ')'.
   Filter rows are 1-based. Blank logic → AND of all filters. Returns
   { ok, evalRow(boolResults[]) } or { ok:false, error }. */
function parseFilterLogic(expr, n){
  const src = String(expr || '').trim();
  if(!src) return { ok:true, evalRow:(res)=> res.every(Boolean) };
  const toks = src.match(/\d+|AND|OR|NOT|\(|\)/gi);
  if(!toks || !toks.length) return { ok:false, error:'Could not parse filter logic.' };
  let i = 0, error = null;
  const peek = ()=> toks[i];
  const eat  = ()=> toks[i++];
  function pExpr(){
    let node = pAnd();
    while(peek() && peek().toUpperCase() === 'OR'){ eat(); const r = pAnd(), l = node; node = (res)=> l(res) || r(res); }
    return node;
  }
  function pAnd(){
    let node = pUnary();
    while(peek() && peek().toUpperCase() === 'AND'){ eat(); const r = pUnary(), l = node; node = (res)=> l(res) && r(res); }
    return node;
  }
  function pUnary(){
    if(peek() && peek().toUpperCase() === 'NOT'){ eat(); const u = pUnary(); return (res)=> !u(res); }
    return pPrimary();
  }
  function pPrimary(){
    const t = eat();
    if(t === '('){ const e = pExpr(); if(peek() !== ')'){ error = error || 'Missing closing parenthesis.'; return ()=>false; } eat(); return e; }
    if(/^\d+$/.test(t)){ const idx = parseInt(t,10); if(idx < 1 || idx > n){ error = error || ('Filter '+idx+' does not exist.'); return ()=>false; } return (res)=> !!res[idx-1]; }
    error = error || ('Unexpected token: '+t); return ()=>false;
  }
  const fn = pExpr();
  if(error) return { ok:false, error };
  if(i < toks.length) return { ok:false, error:'Unexpected token: '+toks[i] };
  return { ok:true, evalRow: fn };
}
// Resolve a field's comparable value for filtering. Lookups/MasterDetail store
// an Id but the user filters by the referenced record's NAME (what the column
// shows), so resolve the Id → Name. Everything else compares raw.
function lvFilterFieldValue(sobj, field, raw){
  const meta = SCHEMA()[sobj]?.fields?.[field];
  if(meta && (meta.type === 'Lookup' || meta.type === 'MasterDetail') && meta.referenceTo && raw != null && raw !== ''){
    const rec = ORG().get(meta.referenceTo, raw);
    if(rec) return rec[nameFieldApi(meta.referenceTo)] ?? raw;
  }
  return raw;
}
function applyListViewFiltersWithLogic(rows, filters, logic, sobj){
  const fs = Array.isArray(filters) ? filters.filter(f => f && f.field) : [];
  if(!fs.length) return rows;
  const parsed = parseFilterLogic(logic, fs.length);
  if(!parsed.ok) return rows; // invalid logic → don't silently mis-filter; UI surfaces the error
  return rows.filter(r => {
    const res = fs.map(f => {
      const op = LV_OPERATORS[f.operation || 'equals'];
      if(!op) return true;
      const meta = sobj ? SCHEMA()[sobj]?.fields?.[f.field] : null;
      if(meta && (meta.type === 'Lookup' || meta.type === 'MasterDetail')){
        // Match on the resolved name (what the user picked / sees) OR the raw Id.
        return op(lvFilterFieldValue(sobj, f.field, r[f.field]), f.value) || op(r[f.field], f.value);
      }
      return op(r[f.field], f.value);
    });
    return parsed.evalRow(res);
  });
}

/* ---------- list view: view picker dropdown ----------
   Title-as-trigger. Inside the menu:
     - Search box (filters by label across all sections, case-insensitive).
     - "Recent List Views" — MRU list capped at 6, with the pinned view
       appearing first and tagged "(Pinned list)".
     - "All Other Lists" — every declared view not already in Recent.
   The pin button next to the title toggles the pinned view for this object;
   when set, bare /l/<sobj> URLs open the pinned view rather than the first.
*/
/* Select-Fields-to-Display dual-list modal — matches the SF column
   picker shape. Single-select within each list (Salesforce allows
   multi-select via shift, we'd add that later); ▶/◀ move selected
   between lists, ▲/▼ reorder the visible list. Returns the chosen
   ordered field list via onSave. Restore Defaults clears the override
   so the view falls back to its declared columns. */
function SelectColumnsModal({ sobj, currentColumns, defaultColumns, onClose, onSave }) {
  const s = SCHEMA()[sobj];
  const allFields = useMemo(() => Object.keys(s.fields || {}), [sobj]);

  const [visible, setVisible] = useState(() => currentColumns.slice());
  const [pickedAvail, setPickedAvail] = useState(null);
  const [pickedVis, setPickedVis] = useState(null);

  const available = useMemo(() => {
    const inSet = new Set(visible);
    return allFields
      .filter(f => !inSet.has(f))
      .sort((a, b) => {
        const al = s.fields[a]?.label || a;
        const bl = s.fields[b]?.label || b;
        return al.localeCompare(bl);
      });
  }, [visible, allFields, s]);

  const addOne = (f) => {
    if (!f) return;
    setVisible(v => v.includes(f) ? v : v.concat([f]));
    setPickedAvail(null);
    setPickedVis(f);
  };
  const removeOne = (f) => {
    if (!f) return;
    setVisible(v => v.filter(x => x !== f));
    setPickedVis(null);
    setPickedAvail(f);
  };
  const moveBy = (delta) => {
    if (!pickedVis) return;
    const i = visible.indexOf(pickedVis);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= visible.length) return;
    const next = visible.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setVisible(next);
  };

  // Detect "current chosen matches declared default" — exposes a
  // Restore Defaults affordance when the user has deviated.
  const isDirty = (() => {
    if (visible.length !== defaultColumns.length) return true;
    for (let i = 0; i < visible.length; i++) if (visible[i] !== defaultColumns[i]) return true;
    return false;
  })();

  const fieldLabel = (f) => s.fields[f]?.label || f;

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{maxWidth: 760, width: '92vw'}}>
        <div className="modal-head">
          <span className="title">Select Fields to Display</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="sf-dual">
            {/* Available */}
            <div className="sf-dual-col">
              <div className="sf-dual-label">Available Fields</div>
              <ul className="sf-dual-list">
                {available.length === 0 && (
                  <li className="empty">All fields are visible</li>
                )}
                {available.map(f => (
                  <li key={f}
                      className={pickedAvail === f ? 'selected' : ''}
                      onClick={() => { setPickedAvail(f); setPickedVis(null); }}
                      onDoubleClick={() => addOne(f)}
                      title={f}>
                    {fieldLabel(f)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="sf-dual-arrows">
              <button className="sf-dual-arrow-btn"
                      onClick={() => addOne(pickedAvail)}
                      disabled={!pickedAvail}
                      title="Add to visible">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="9 6 15 12 9 18"/>
                </svg>
              </button>
              <button className="sf-dual-arrow-btn"
                      onClick={() => removeOne(pickedVis)}
                      disabled={!pickedVis}
                      title="Remove from visible">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="15 6 9 12 15 18"/>
                </svg>
              </button>
            </div>
            {/* Visible */}
            <div className="sf-dual-col">
              <div className="sf-dual-label">Visible Fields</div>
              <ul className="sf-dual-list">
                {visible.length === 0 && (
                  <li className="empty">No fields selected</li>
                )}
                {visible.map(f => (
                  <li key={f}
                      className={pickedVis === f ? 'selected' : ''}
                      onClick={() => { setPickedVis(f); setPickedAvail(null); }}
                      onDoubleClick={() => removeOne(f)}
                      title={f}>
                    {fieldLabel(f)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="sf-dual-reorder">
              <button className="sf-dual-arrow-btn"
                      onClick={() => moveBy(-1)}
                      disabled={!pickedVis || visible.indexOf(pickedVis) <= 0}
                      title="Move up">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="6 15 12 9 18 15"/>
                </svg>
              </button>
              <button className="sf-dual-arrow-btn"
                      onClick={() => moveBy(1)}
                      disabled={!pickedVis || visible.indexOf(pickedVis) >= visible.length - 1}
                      title="Move down">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          {isDirty && (
            <a className="link"
               style={{cursor:'pointer', marginRight:'auto', fontSize:13, color:'#0070d2'}}
               onClick={() => setVisible(defaultColumns.slice())}>
              Restore defaults
            </a>
          )}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary"
                  disabled={visible.length === 0}
                  onClick={() => onSave(visible)}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function ListViewPicker({sobj, views, activeId, onPick, pinnedId}){
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const inputRef = useRef(null);
  useEffect(()=>{
    if(!open) { setQ(''); return; }
    const onDoc = (e) => { if(ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if(e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    // Autofocus the search field on open.
    setTimeout(()=> inputRef.current?.focus(), 10);
    return ()=> { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  },[open]);

  const active = views.find(v => v.apiName === activeId) || views[0];
  const recentIds = lvGetRecent(sobj);

  // Build the two sections. Pinned view always heads "Recent" if it isn't
  // already there, mirroring Salesforce's behavior where the pin sticks
  // the entry to the top of the recent block.
  const recentBucketIds = [];
  if(pinnedId) recentBucketIds.push(pinnedId);
  for(const id of recentIds) if(!recentBucketIds.includes(id)) recentBucketIds.push(id);
  const recentViews = recentBucketIds.map(id => views.find(v => v.apiName === id)).filter(Boolean).slice(0, 6);
  const recentSet = new Set(recentViews.map(v => v.apiName));
  const otherViews = views.filter(v => !recentSet.has(v.apiName));

  const ql = q.trim().toLowerCase();
  const match = (v) => !ql || v.label.toLowerCase().includes(ql) || v.apiName.toLowerCase().includes(ql);
  const recentFiltered = recentViews.filter(match);
  const otherFiltered  = otherViews.filter(match);
  const empty = !recentFiltered.length && !otherFiltered.length;

  function renderItem(v){
    const isActive = v.apiName === active?.apiName;
    const isPinned = v.apiName === pinnedId;
    return (
      <div key={v.apiName}
           className={'lv-picker-item' + (isActive ? ' active' : '')}
           onClick={()=>{ onPick(v.apiName); setOpen(false); }}>
        <span className="check">{isActive ? '✓' : ''}</span>
        <span>{v.label}</span>
        {isPinned && <span className="pin-marker">(Pinned list)</span>}
      </div>
    );
  }

  return (
    <div className="lv-picker" ref={ref}>
      <button type="button" className="lv-title-btn" onClick={()=>setOpen(o=>!o)} title="Switch list view">
        <span>{active?.label || 'List view'}</span>
        <span className="caret">▼</span>
      </button>
      {open && (
        <div className="lv-picker-menu" onMouseDown={(e)=>e.stopPropagation()}>
          <div className="lv-picker-search">
            <input ref={inputRef}
                   type="text"
                   placeholder="Search lists..."
                   value={q}
                   onChange={(e)=>setQ(e.target.value)}/>
          </div>
          {empty && <div className="lv-picker-empty">No matching list views.</div>}
          {!empty && recentFiltered.length > 0 && (
            <>
              <div className="lv-picker-section-head">Recent List Views</div>
              {recentFiltered.map(renderItem)}
            </>
          )}
          {!empty && otherFiltered.length > 0 && (
            <>
              <div className="lv-picker-section-head">All Other Lists</div>
              {otherFiltered.map(renderItem)}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- list view: pin button ---------- */
function ListViewPinButton({pinned, onToggle}){
  return (
    <button type="button"
            className={'lv-pin-btn' + (pinned ? ' pinned' : '')}
            onClick={onToggle}
            title={pinned ? 'Unpin this list view as default' : 'Pin this list view as default for this object'}
            aria-pressed={pinned}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M14 4l6 6-3 1-2 5-3-3-5 5-1-1 5-5-3-3 5-2 1-3z" transform="rotate(-45 12 12)"/>
      </svg>
    </button>
  );
}

/* ---------- Generic list view ---------- */
// Resolve the related-list block on the parent's layout that matches a given
// (childSobj, relationship) — gives the "View All" page the same columns /
// where / orderBy / label as the inline related list.
function findRelatedListDef(parentSobj, childSobj, relationship){
  const lay = LAYOUTS()[parentSobj];
  if(lay && Array.isArray(lay.tabs)){
    for(const t of lay.tabs){
      for(const b of (t.blocks || [])){
        if(b.type === 'relatedList' && b.object === childSobj && b.relationship === relationship) return b;
      }
      for(const rl of (t.relatedLists || [])){
        if(rl.object === childSobj && rl.relationship === relationship) return rl;
      }
    }
  }
  return null;
}

// Scoped related-list "View All" page. Opens in its own console (sub)tab and
// renders the FULL related list filtered to the parent record — mirroring
// Salesforce's View All (a new tab scoped to the record, not an inline expand).
// Reuses the RelatedList renderer with the preview cap lifted.
function RelatedListViewPage({parentSobj, parentId, childSobj, relationship}){
  useOrg(); usePerms();
  const parent = ORG().get(parentSobj, parentId);
  let def = findRelatedListDef(parentSobj, childSobj, relationship);
  if(!def){
    const cs = SCHEMA()[childSobj];
    def = { type:'relatedList', object: childSobj, relationship,
            label: pluralLabel(childSobj),
            fields: (cs && cs.compactLayout && cs.compactLayout.fields) || [nameFieldApi(childSobj)] };
  }
  const label = def.label || pluralLabel(childSobj);
  const parentName = parent ? (parent[nameFieldApi(parentSobj)] || parentId) : parentId;
  return (
    <div style={{padding:16}}>
      <div style={{fontSize:13, color:'#706e6b', marginBottom:12}}>
        <a className="link" style={{cursor:'pointer'}} onClick={()=> navigate('#/l/'+parentSobj)}>{pluralLabel(parentSobj)}</a>
        {' › '}
        <a className="link" style={{cursor:'pointer'}} onClick={()=> navigate('#/o/'+parentSobj+'/'+parentId)}>{parentName}</a>
        {' › '}<span style={{color:'#16325c', fontWeight:600}}>{label}</span>
      </div>
      {parent
        ? <RelatedList sobj={parentSobj} record={parent}
                       def={Object.assign({}, def, { previewLimit: 1e9 })}
                       scope={{ record: parent, parent: parent }}
                       customActions={{}}/>
        : <div style={{padding:24, color:'#706e6b'}}>Parent record not found.</div>}
    </div>
  );
}

/* ---------- list view: New / Clone / Rename modal ----------
   Matches the SLDS "New List View" / "Clone List View" dialog: List Name,
   List API Name (auto-derived from the name until the user edits it), and the
   three visibility radios. Per the engagement's permission model there is no
   per-view sharing, so the radios are locked to "All users can see this list
   view" (visual parity only). mode: 'new' | 'clone' | 'rename'. */
function lvDeriveApiName(label){
  const base = String(label || '').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return base || 'New_View';
}
function NewListViewModal({ mode, baseView, existingApiNames, onClose, onSubmit }){
  const isClone  = mode === 'clone';
  const isRename = mode === 'rename';
  const initLabel = isClone ? ('Copy of ' + (baseView?.label || 'List View'))
                  : isRename ? (baseView?.label || '')
                  : '';
  const [label, setLabel] = useState(initLabel);
  const [api, setApi] = useState(isRename ? (baseView?.apiName || '') : (initLabel ? lvDeriveApiName(initLabel) : ''));
  const [apiTouched, setApiTouched] = useState(isRename);
  const onLabel = (v)=>{ setLabel(v); if(!apiTouched && !isRename) setApi(lvDeriveApiName(v)); };
  const dupe = !isRename && existingApiNames.includes(api);
  const valid = label.trim() && api.trim() && !dupe;
  const title = isClone ? 'Clone List View' : isRename ? 'Rename List View' : 'New List View';
  const lbl = {display:'block', fontSize:13, fontWeight:600, marginBottom:4};
  const inp = {width:'100%', padding:'7px 9px', border:'1px solid #c9c7c5', borderRadius:4, fontSize:14, boxSizing:'border-box'};
  const radio = (text, checked)=> (
    <label style={{display:'flex', alignItems:'center', gap:8, margin:'7px 0', color:'#3e3e3c'}}>
      <input type="radio" name="lv-who-sees" checked={checked} disabled readOnly/>
      <span>{text}</span>
    </label>
  );
  return (
    <div className="modal-back" onMouseDown={(e)=>{ if(e.target===e.currentTarget) onClose(); }}>
      <div className="modal" onClick={(e)=>e.stopPropagation()} style={{maxWidth:560, width:'92vw'}}>
        <div className="modal-head">
          <span className="title">{title}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body" style={{padding:'22px 26px'}}>
          <label style={lbl}>* List Name</label>
          <input style={{...inp, marginBottom:16}} value={label} autoFocus onChange={(e)=>onLabel(e.target.value)}/>
          <label style={lbl}>* List API Name</label>
          <input style={{...inp, background: isRename ? '#f3f2f2' : '#fff'}} value={api} disabled={isRename}
                 onChange={(e)=>{ setApiTouched(true); setApi(e.target.value.replace(/[^A-Za-z0-9_]/g, '_')); }}/>
          {dupe && <div style={{color:'#c23934', fontSize:12, marginTop:5}}>A list view with this API name already exists.</div>}
          {!isRename && (
            <>
              <div style={{marginTop:20, fontSize:13, color:'#3e3e3c'}}>Who sees this list view?</div>
              {radio('Only I can see this list view', false)}
              {radio('All users can see this list view', true)}
              {radio('Share list view with groups of users', false)}
              <div style={{fontSize:11, color:'#706e6b', marginTop:4}}>
                List-view visibility isn't separately permissioned in this environment — views follow object access — so this is locked to all users.
              </div>
            </>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!valid}
                  onClick={()=> onSubmit({
                    apiName: api.trim(),
                    label: label.trim(),
                    columns: (baseView?.columns || []).slice(),
                    filters: (isClone || isRename) ? (baseView?.filters || []).map(f=>({...f})) : [],
                    filterLogic: (isClone || isRename) ? (baseView?.filterLogic || '') : '',
                    filterScope: baseView?.filterScope || 'Everything',
                  })}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- list view: Filters drawer ----------
   Right-hand panel mirroring the SLDS list-view filter editor: a scope card
   ("Filter by Owner"), per-field filter rows (Field / Operator / Value) with
   inline edit, Add Filter / Remove All, and an "Add Filter Logic" boolean
   expression box. Edits a DRAFT (filters/logic) the parent previews live;
   Save persists to a custom view, Save As clones a standard/schema view. */
function ListViewFilterPanel({ sobj, s, view, filters, setFilters, logic, setLogic, onClose, onSave, onSaveAs }){
  const fields = useMemo(()=> Object.keys(s.fields || {}).sort((a,b)=> (s.fields[a]?.label||a).localeCompare(s.fields[b]?.label||b)), [sobj]);
  const [editing, setEditing] = useState(null);
  const [showLogic, setShowLogic] = useState(!!logic);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const saveWrapRef = useRef(null);
  useEffect(()=>{
    if(!saveMenuOpen) return;
    const onDoc = (e)=>{ if(saveWrapRef.current && !saveWrapRef.current.contains(e.target)) setSaveMenuOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return ()=> document.removeEventListener('mousedown', onDoc);
  }, [saveMenuOpen]);
  const isCustom = !!view.custom;
  const saveDisabled = filters.some(f=>!f.field);
  const fieldLabel = (f)=> s.fields[f]?.label || f;
  const opLabel = (op)=> LV_OP_LABELS[op] || op;

  const startAdd = ()=>{ const next = filters.concat([{ field:'', operation:'equals', value:'' }]); setFilters(next); setEditing(next.length - 1); };
  const removeAll = ()=>{ setFilters([]); setEditing(null); setLogic(''); setShowLogic(false); };
  const removeOne = (i)=>{ setFilters(filters.filter((_,j)=> j!==i)); if(editing===i) setEditing(null); };
  const patch = (i, p)=> setFilters(filters.map((f,j)=> j===i ? {...f, ...p} : f));

  const scopeLabel = view.filterScope === 'Mine' ? ('My ' + pluralLabel(sobj))
                   : view.filterScope === 'Recent' ? 'Recently viewed'
                   : ('All ' + pluralLabel(sobj));
  const sel = {width:'100%', padding:'6px 8px', border:'1px solid #c9c7c5', borderRadius:4, fontSize:13, boxSizing:'border-box', marginBottom:8};

  function valueInput(f, i){
    const meta = s.fields[f.field];
    const t = meta?.type;
    if(meta?.picklistValues && (t==='Picklist' || t==='MultiselectPicklist' || t==='MultiSelectPicklist')){
      return <select style={{...sel, marginBottom:0}} value={f.value} onChange={(e)=>patch(i,{value:e.target.value})}>
        <option value="">--None--</option>
        {meta.picklistValues.map(pv => <option key={pv.fullName||pv.label} value={pv.fullName||pv.label}>{pv.label||pv.fullName}</option>)}
      </select>;
    }
    if(t==='Checkbox'){
      return <select style={{...sel, marginBottom:0}} value={String(f.value)} onChange={(e)=>patch(i,{value: e.target.value==='true'})}>
        <option value="true">True</option><option value="false">False</option>
      </select>;
    }
    if((t==='Lookup' || t==='MasterDetail') && meta.referenceTo){
      // Salesforce filters a lookup by the referenced record (name), not free
      // text — present the actual referenced records. Value stored = the name,
      // which applyListViewFiltersWithLogic resolves against each row's Id.
      const nameApi = nameFieldApi(meta.referenceTo);
      const names = [...new Set(ORG().query(meta.referenceTo, {}).map(t2 => t2[nameApi]).filter(Boolean))].sort();
      return <select style={{...sel, marginBottom:0}} value={f.value} onChange={(e)=>patch(i,{value:e.target.value})}>
        <option value="">--None--</option>
        {names.map(n => <option key={n} value={n}>{n}</option>)}
      </select>;
    }
    const it = (t==='Date') ? 'date' : (t==='DateTime') ? 'datetime-local'
             : (['Number','Currency','Percent','Integer','Double'].includes(t) ? 'number' : 'text');
    return <input type={it} style={{...sel, marginBottom:0}} value={f.value==null?'':f.value} onChange={(e)=>patch(i,{value:e.target.value})}/>;
  }

  const completeFilterCount = filters.filter(f=>f.field).length;
  const logicParse = parseFilterLogic(logic, completeFilterCount);

  return (
    <div style={{width:300, flexShrink:0, borderLeft:'1px solid #dddbda', background:'#fafaf9', display:'flex', flexDirection:'column'}}>
      <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 12px', borderBottom:'1px solid #dddbda', background:'#fff'}}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <div ref={saveWrapRef} style={{position:'relative', display:'flex'}}>
          <button className="btn primary" disabled={saveDisabled}
                  style={{borderTopRightRadius:0, borderBottomRightRadius:0}}
                  title="Save these filters to this list view"
                  onClick={onSave}>Save</button>
          <button className="btn primary" disabled={saveDisabled} aria-label="More save options"
                  style={{borderTopLeftRadius:0, borderBottomLeftRadius:0, borderLeft:'1px solid rgba(255,255,255,0.45)', padding:'0 9px'}}
                  onClick={()=> setSaveMenuOpen(o=>!o)}>▾</button>
          {saveMenuOpen && (
            <div style={{position:'absolute', top:'100%', right:0, marginTop:3, background:'#fff', border:'1px solid #dddbda', borderRadius:4, boxShadow:'0 2px 8px rgba(0,0,0,0.18)', zIndex:20, minWidth:130}}>
              <button onClick={()=>{ setSaveMenuOpen(false); onSaveAs(); }}
                      style={{display:'block', width:'100%', textAlign:'left', padding:'8px 14px', border:'none', background:'none', cursor:'pointer', fontSize:13, color:'#16325c'}}>
                Save As
              </button>
            </div>
          )}
        </div>
      </div>
      <div style={{padding:'12px', overflow:'auto'}}>
        <div style={{border:'1px solid #dddbda', borderRadius:6, padding:'10px 12px', marginBottom:14, background:'#fff'}}>
          <div style={{fontSize:12, fontWeight:700, color:'#0070d2'}}>Filter by Owner</div>
          <div style={{fontSize:13, color:'#3e3e3c'}}>{scopeLabel}</div>
        </div>
        <div style={{fontSize:13, color:'#3e3e3c', marginBottom:8}}>Matching all of these filters</div>
        {filters.map((f, i)=> (
          <div key={i} style={{border:'1px solid '+(editing===i ? '#1b96ff' : (!f.field ? '#e3b341' : '#dddbda')), background: (!f.field && editing!==i) ? '#fcf3da' : '#fff', borderRadius:6, padding:'8px 10px', marginBottom:8}}>
            {editing===i ? (
              <div>
                <div style={{fontSize:12, fontWeight:600, marginBottom:3}}>Field</div>
                <select style={sel} value={f.field}
                        onChange={(e)=>{ const fld=e.target.value; const ops=lvOperatorsForType(s.fields[fld]); patch(i,{field:fld, operation: ops[0], value:''}); }}>
                  <option value="">--Select Field--</option>
                  {fields.map(fl => <option key={fl} value={fl}>{fieldLabel(fl)}</option>)}
                </select>
                <div style={{fontSize:12, fontWeight:600, marginBottom:3}}>Operator</div>
                <select style={sel} value={f.operation} disabled={!f.field} onChange={(e)=>patch(i,{operation:e.target.value})}>
                  {(f.field ? lvOperatorsForType(s.fields[f.field]) : ['equals']).map(op => <option key={op} value={op}>{opLabel(op)}</option>)}
                </select>
                <div style={{fontSize:12, fontWeight:600, marginBottom:3}}>Value</div>
                {valueInput(f, i)}
                <div style={{display:'flex', justifyContent:'flex-end', gap:8, marginTop:10}}>
                  <button className="btn" onClick={()=>{ if(!f.field) removeOne(i); else setEditing(null); }}>Cancel</button>
                  <button className="btn primary" disabled={!f.field} onClick={()=> setEditing(null)}>Save</button>
                </div>
              </div>
            ) : (
              <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', gap:8}}>
                <div style={{cursor:'pointer', fontSize:13, flex:1}} onClick={()=>setEditing(i)}>
                  {f.field
                    ? <span><strong>{fieldLabel(f.field)}</strong> {opLabel(f.operation)} <em>{String(f.value)}</em></span>
                    : <span style={{color:'#8a6d1b', fontWeight:600}}>New Filter*</span>}
                </div>
                <button title="Remove filter" onClick={()=>removeOne(i)}
                        style={{border:'none', background:'none', cursor:'pointer', color:'#706e6b', fontSize:16, lineHeight:1, padding:'0 2px'}}>×</button>
              </div>
            )}
          </div>
        ))}
        <div style={{display:'flex', justifyContent:'space-between', margin:'4px 0 14px'}}>
          <a className="link" style={{cursor:'pointer', fontSize:13, color:'#0070d2'}} onClick={startAdd}>Add Filter</a>
          {filters.length>0 && <a className="link" style={{cursor:'pointer', fontSize:13, color:'#0070d2'}} onClick={removeAll}>Remove All</a>}
        </div>
        <div style={{borderTop:'1px solid #dddbda', paddingTop:10}}>
          {!showLogic
            ? <a className="link" style={{cursor:'pointer', fontSize:13, color:'#0070d2'}} onClick={()=>setShowLogic(true)}>Add Filter Logic</a>
            : (
              <div>
                <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:5}}>
                  <span style={{fontSize:13, fontWeight:600}}>Filter Logic</span>
                  <a className="link" style={{cursor:'pointer', fontSize:13, color:'#0070d2'}} onClick={()=>{ setShowLogic(false); setLogic(''); }}>Remove</a>
                </div>
                <textarea value={logic} onChange={(e)=>setLogic(e.target.value)} placeholder="e.g. 1 AND (2 OR 3)"
                          style={{width:'100%', minHeight:54, padding:'6px 8px', border:'1px solid #c9c7c5', borderRadius:4, fontSize:13, fontFamily:'monospace', boxSizing:'border-box'}}/>
                {logic && !logicParse.ok && <div style={{color:'#c23934', fontSize:12, marginTop:4}}>{logicParse.error}</div>}
              </div>
            )}
        </div>
      </div>
    </div>
  );
}

/* ---------- list view: inline-edit cell (Phase 2) ----------
   Staged inline editing. The hover pencil opens the SAME FieldInput control
   record-page inline edit uses (identical behavior per field type). Edits are
   STAGED (highlighted, not committed) until the footer Save — nothing
   auto-commits, matching Salesforce. When the row is in a multi-row selection,
   the editor offers "Update N selected items" (mass inline edit). Non-editable
   cells render read-only with a lock on hover — never an editor. Editability
   mirrors the SF list-view rules: no formula / roll-up / auto-number / audit /
   Id, no compound Address, and only where the user can edit the record + field. */
function lvCellEditable(sobj, field, recId){
  const meta = SCHEMA()[sobj]?.fields?.[field];
  if(!meta) return false;
  if(meta.type === 'Address') return false;            // compound — not inline-editable in list views
  if(isFieldReadOnly(meta, field, null)) return false; // formula / roll-up / auto-number / audit / Id
  if(typeof canEditObj === 'function' && !canEditObj(sobj, field)) return false; // field-level security
  if(!canRecordEdit(sobj, recId)) return false;        // record-level edit access
  return true;
}

function LvCell({ sobj, s, field, row, isNameCol, staged, onStage, onApplyToSelected, editing, setEditing, selectedCount, rowSelected }){
  const meta = s.fields[field];
  const recId = row.Id;
  const editable = lvCellEditable(sobj, field, recId);
  const isStaged = !!(staged[recId] && Object.prototype.hasOwnProperty.call(staged[recId], field));
  const shownVal = isStaged ? staged[recId][field] : row[field];
  const numeric = meta && ['Currency','Number','Integer','Percent'].includes(meta.type);
  const isEditing = !!(editing && editing.id === recId && editing.field === field);
  const massEligible = rowSelected && selectedCount >= 2;
  const isTextArea = meta?.type === 'LongTextArea' || meta?.type === 'TextArea';

  const [draft, setDraft] = useState(shownVal);
  const [applyAll, setApplyAll] = useState(false);
  useEffect(()=>{ if(isEditing){ setDraft(shownVal); setApplyAll(false); } /* eslint-disable-next-line */ }, [isEditing]);

  const commit = ()=>{ onStage(recId, field, draft); if(massEligible && applyAll) onApplyToSelected(field, draft); setEditing(null); };
  const cancel = ()=> setEditing(null);

  if(isEditing){
    return (
      <td style={{textAlign:'left', background:'#fff', position:'relative', zIndex:5}} onClick={(e)=>e.stopPropagation()}>
        <div className="lv-cell-editor"
             style={{minWidth:170, background:'#fff', border:'1px solid #1b96ff', borderRadius:4, boxShadow:'0 2px 8px rgba(0,0,0,0.18)', padding:8}}
             onKeyDown={(e)=>{ if(e.key==='Escape'){ e.preventDefault(); cancel(); } else if(e.key==='Enter' && !isTextArea){ e.preventDefault(); commit(); } }}>
          <FieldInput sobj={sobj} apiName={field} value={draft} onChange={setDraft} autoFocus contextRecord={row} recordId={recId}/>
          {massEligible && (
            <label style={{display:'flex', alignItems:'center', gap:6, margin:'8px 0 4px', fontSize:12, color:'#3e3e3c'}}>
              <input type="checkbox" checked={applyAll} onChange={(e)=>setApplyAll(e.target.checked)}/>
              Update {selectedCount} selected items
            </label>
          )}
          <div style={{display:'flex', justifyContent:'flex-end', gap:6, marginTop:8}}>
            <button className="btn" style={{padding:'3px 12px', fontSize:12}} onClick={cancel}>Cancel</button>
            <button className="btn primary" style={{padding:'3px 12px', fontSize:12}} onClick={commit}>Apply</button>
          </div>
        </div>
      </td>
    );
  }

  const valueEl = isNameCol
    ? <a className="link" onClick={()=>navigate('#/o/'+sobj+'/'+recId)}>{shownVal}</a>
    : renderFieldValue(sobj, field, isStaged ? {...row, [field]: shownVal} : row);

  return (
    <td style={{textAlign: numeric ? 'right' : 'left', background: isStaged ? '#fef9e7' : undefined}}>
      <div className="iedit-view" style={{justifyContent: numeric ? 'flex-end' : 'space-between'}}>
        <div className="iedit-value">{valueEl}</div>
        {editable
          ? <button type="button" className="iedit-pencil" title="Edit"
                    aria-label={'Edit '+(meta?.label||field)}
                    onClick={(e)=>{ e.stopPropagation(); setEditing({ id: recId, field }); }}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M12.146.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-4.5 1.5a.5.5 0 0 1-.632-.632l1.5-4.5a.5.5 0 0 1 .11-.168l10-10z"/>
              </svg>
            </button>
          : <span className="iedit-pencil" title="This field isn't editable here" style={{cursor:'default'}}>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M11 7V5a3 3 0 0 0-6 0v2H4v7h8V7h-1zM6.5 7V5a1.5 1.5 0 0 1 3 0v2h-3z"/>
              </svg>
            </span>}
      </div>
    </td>
  );
}

function ListViewPage({sobj, viewId}){
  useOrg();
  usePerms();
  const s = SCHEMA()[sobj];
  // sort: clicking a header toggles asc → desc → off; held in component state
  // (not in the URL, to keep hashes shareable and view-stable). Resets on
  // sobj/view change.
  const [sortCol, setSortCol] = useState(null);
  const [sortDir, setSortDir] = useState('asc');
  // Client-side "Search this list..." — substring match across all
  // visible column values. Same scope as Salesforce's list-view search.
  // Resets when sobj/view change so each list starts unfiltered.
  const [search, setSearch] = useState('');
  // Force re-render when pin toggles (it lives in localStorage, not React).
  const [, bumpPin] = useState(0);
  // Refresh: cosmetic (org subscribes already re-renders on mutation); the
  // animation gives users tactile feedback that the action registered.
  const [, bumpRefresh] = useState(0);
  const [refreshSpin, setRefreshSpin] = useState(false);
  // Settings-gear dropdown open/closed.
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = React.useRef(null);
  // Select Fields to Display modal.
  const [colsModalOpen, setColsModalOpen] = useState(false);
  // Column override loaded from localStorage; null = use view defaults.
  // Re-loaded whenever sobj/viewId changes so each (sobj, view) pair has
  // its own persisted column set.
  const [colsOverride, setColsOverride] = useState(null);
  // Per-row action caret: the row whose menu is currently open (Id), or null.
  const [openRowId, setOpenRowId] = useState(null);
  // Edit/delete targets driven by the row caret menu. Both use the
  // generic EditRecordModal / ORG().delete path — the row caret is the
  // first list-view consumer of the new generic-edit fallback.
  const [editTargetId, setEditTargetId] = useState(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState(null);
  // List-view management (Phase 1): New/Clone/Rename modal target, Filters
  // drawer + its live draft, a bump for localStorage view writes, delete target.
  const [viewModal, setViewModal] = useState(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftFilters, setDraftFilters] = useState([]);
  const [draftLogic, setDraftLogic] = useState('');
  const [, bumpViews] = useState(0);
  const [deleteViewId, setDeleteViewId] = useState(null);
  // Inline-edit (Phase 2): staged edits {id:{field:value}}, multi-row selection
  // for mass edit, and the currently-open editor cell.
  const [staged, setStaged] = useState({});
  const [selectedIds, setSelectedIds] = useState(()=> new Set());
  const [editCell, setEditCell] = useState(null);
  useEffect(()=>{ setSortCol(null); setSortDir('asc'); setSearch(''); setStaged({}); setSelectedIds(new Set()); setEditCell(null); }, [sobj, viewId]);
  // Load the persisted column override whenever the sobj or active view
  // changes. Stays in sync with localStorage; modal saves write-through.
  useEffect(()=>{
    setColsOverride(lvGetColumns(sobj, viewId));
  }, [sobj, viewId]);

  // Click-outside closes gear and row menus. Single document listener
  // routes by checking which element the click landed in.
  useEffect(() => {
    if (!gearOpen && openRowId == null) return;
    const onDoc = (e) => {
      if (gearOpen && !e.target.closest?.('.lv-gear-menu') && !e.target.closest?.('[data-lv-gear-btn]')) {
        setGearOpen(false);
      }
      if (openRowId != null && !e.target.closest?.('.rl-row-menu') && !e.target.closest?.('[data-lv-row-caret]')) {
        setOpenRowId(null);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [gearOpen, openRowId]);
  if(!s) return <div style={{padding:24}}>Unknown object: {sobj}</div>;
  // H.4 gate: no read on this sobj → show access-denied (consistent with RecordPage).
  const p = PERMS();
  if(p && !p.can('read', sobj)){
    return (
      <div style={{padding:'64px 24px', textAlign:'center'}}>
        <div style={{fontSize:48, marginBottom:12}}>🔒</div>
        <div style={{fontSize:16, fontWeight:600, marginBottom:4}}>Insufficient access</div>
        <div style={{fontSize:13, color:'#706e6b'}}>You don't have permission to view {pluralLabel(sobj)}.</div>
      </div>
    );
  }

  // Resolve the active view. If the schema declares list views, use them; else
  // synthesize a single "All" view from compactLayout/name field so every
  // object renders consistently (matches CONVENTIONS §1.5 fallback).
  const fallbackCols = s.compactLayout?.fields || [nameFieldApi(sobj)];
  const views = resolveListViews(sobj, s);
  // Pinned view (per-sobj, persisted) wins over schema-order default when no
  // explicit viewId is in the URL. This mirrors Salesforce's "open my pinned
  // list when I click a tab" behavior.
  const pinnedId = lvGetPinned(sobj);
  const initialId = viewId || pinnedId;
  const active = views.find(v => v.apiName === initialId) || views[0];
  // Column resolution order:
  //   1. localStorage override (Select Fields to Display modal save)
  //   2. view.columns declared on the schema
  //   3. fallback (compact layout / Name field)
  // Override is filtered to fields that actually exist on the current
  // schema — protects against stale entries pointing at fields that
  // got removed since the override was saved.
  const declaredCols = (active.columns && active.columns.length) ? active.columns : fallbackCols;
  const columns = (colsOverride && colsOverride.length)
    ? colsOverride.filter(c => s.fields?.[c])
    : declaredCols;

  // Push the active view into the recents MRU. Effect (not render-time) so
  // we don't churn localStorage during sort/filter re-renders.
  useEffect(()=>{ lvPushRecent(sobj, active.apiName); }, [sobj, active.apiName]);
  // Reset the Filters drawer + its draft when the active view changes.
  useEffect(()=>{
    setFilterOpen(false);
    setDraftFilters((active.filters || []).map(f=>({...f})));
    setDraftLogic(active.filterLogic || '');
  }, [sobj, active.apiName]);

  // Materialize rows: query → list-view filter → search → sort.
  // Search runs AFTER list-view filters (matches Salesforce semantics:
  // the searchable population is what the view scopes to) and BEFORE
  // sorting (so sort order is stable across keystrokes).
  const allRows = ORG().query(sobj, {});
  const scopedRows = lvScopeRows(allRows, sobj, s, active);
  // Apply only the SAVED view's filters. The Filters drawer edits a pending
  // draft that does NOT touch the list until Save / Save As — no live preview,
  // matching Salesforce.
  const lvFiltered = applyListViewFiltersWithLogic(scopedRows, active.filters || [], active.filterLogic || '', sobj);
  const q = search.trim().toLowerCase();
  const searched = q
    ? lvFiltered.filter(r => columns.some(c => {
        const v = r[c];
        if (v == null) return false;
        // Numbers / dates stringify fine; nested objects (lookups) we
        // skip — they don't render as user-visible text in the cell.
        if (typeof v === 'object') return false;
        return String(v).toLowerCase().includes(q);
      }))
    : lvFiltered;
  const rows = lvSortRows(searched, sobj, sortCol, sortDir);
  const totalCount = lvFiltered.length;

  // Create-permission gate: hide the New button if the active user can't create
  // this sobj (Salesforce object-permission UX). A3 (Bobby): the standard list-view
  // "New" is ALSO removed for these objects so users are driven through the guided
  // flows (Customer Intake, NC opportunity flow, etc.). Leads keep the standard New.
  const A3_NO_LIST_NEW = ['Account', 'Contact', 'Opportunity', 'WorkOrder', 'ServiceAppointment'];
  const canCreate = (!p || p.can('create', sobj)) && !A3_NO_LIST_NEW.includes(sobj);

  function onSort(col){
    if(sortCol !== col){ setSortCol(col); setSortDir('asc'); return; }
    if(sortDir === 'asc'){ setSortDir('desc'); return; }
    setSortCol(null); setSortDir('asc'); // third click clears
  }
  function onPickView(apiName){
    // Persist active view in the URL so it round-trips and the console-store
    // navRoute updates correctly. The pinned view is omitted from the URL —
    // bare /l/<sobj> already opens it, and a clean URL is more shareable.
    const isPinned = pinnedId && apiName === pinnedId;
    navigate('#/l/' + sobj + (isPinned ? '' : '/' + apiName));
  }
  function onTogglePin(){
    const nextPinned = pinnedId === active.apiName ? null : active.apiName;
    lvSetPinned(sobj, nextPinned);
    // If we just pinned the currently-active view, drop the viewId from the
    // URL so the pin "takes" — i.e. closing and reopening the tab lands here.
    if(nextPinned){
      navigate('#/l/' + sobj);
    } else if(!viewId){
      // Was opened via pin (no viewId in URL); now unpinned, lock the URL to
      // the current view so the address bar stays in sync with the visible state.
      navigate('#/l/' + sobj + '/' + active.apiName);
    }
    bumpPin(x => x + 1);
  }

  // ---- inline edit: stage / mass-apply / commit / selection ----
  function lvStage(id, field, value){
    setStaged(prev => {
      const rec = ORG().get(sobj, id);
      const orig = rec ? rec[field] : undefined;
      const next = {...prev};
      const cur = {...(next[id] || {})};
      if(value === orig || ((value==='' || value==null) && (orig==='' || orig==null))) delete cur[field];
      else cur[field] = value;
      if(Object.keys(cur).length) next[id] = cur; else delete next[id];
      return next;
    });
  }
  function lvApplyToSelected(field, value){
    setStaged(prev => {
      const next = {...prev};
      selectedIds.forEach(id => {
        if(!lvCellEditable(sobj, field, id)) return;   // skip rows where the field isn't editable
        const rec = ORG().get(sobj, id);
        const orig = rec ? rec[field] : undefined;
        const cur = {...(next[id] || {})};
        if(value === orig || ((value==='' || value==null) && (orig==='' || orig==null))) delete cur[field];
        else cur[field] = value;
        if(Object.keys(cur).length) next[id] = cur; else delete next[id];
      });
      return next;
    });
  }
  function lvSaveEdits(){
    let n = 0;
    try {
      Object.keys(staged).forEach(id => {
        const diff = staged[id];
        if(diff && Object.keys(diff).length){ ORG().update(sobj, id, diff); n++; }
      });
      setStaged({}); setSelectedIds(new Set()); setEditCell(null);
      pushToast({msg: n + ' record' + (n===1?'':'s') + ' updated.', kind:'success'});
    } catch(e){
      pushToast({msg: 'Save failed: ' + (e?.message || 'error'), kind:'error'});
    }
  }
  function lvCancelEdits(){ setStaged({}); setEditCell(null); }
  function lvToggleRow(id){ setSelectedIds(prev => { const n = new Set(prev); if(n.has(id)) n.delete(id); else n.add(id); return n; }); }
  function lvToggleSelectAll(){
    const allSel = rows.length > 0 && rows.every(r => selectedIds.has(r.Id));
    setSelectedIds(allSel ? new Set() : new Set(rows.map(r => r.Id)));
  }
  const stagedCount = Object.keys(staged).length;

  return (
    <div style={{padding:16}}>
      <div className="tile">
        <div className="lv-chrome">
          <span className="lv-icon-wrap"><Icon sobj={sobj} size={32}/></span>
          <div>
            <div className="lv-eyebrow">{pluralLabel(sobj)}</div>
            <div className="lv-title-row">
              <ListViewPicker sobj={sobj}
                              views={views}
                              activeId={active.apiName}
                              pinnedId={pinnedId}
                              onPick={onPickView}/>
              <ListViewPinButton pinned={pinnedId === active.apiName} onToggle={onTogglePin}/>
            </div>
          </div>
          <div className="lv-spacer"/>
          {/* SLDS list-view action cluster. "New" creates a record; list-view
              management (New/Clone/Rename/Delete/Filters/Select Fields) lives in
              the gear menu. Any control not implemented is rendered disabled —
              never a "not implemented" toast. */}
          <div className="lv-actions">
            {canCreate && (
              <button className="lv-action-btn"
                      title={`Create a new ${s.label || sobj}`}
                      onClick={()=> navigate('#/n/'+sobj)}>
                New
              </button>
            )}
          </div>
        </div>
        <div className="lv-toolbar">
          <div className="lv-stat">
            <span>{rows.length} item{rows.length === 1 ? '' : 's'}</span>
            {q && totalCount !== rows.length && (
              <>
                <span className="lv-stat-sep">·</span>
                <span>filtered from {totalCount}</span>
              </>
            )}
          </div>
          <div className="lv-toolbar-spacer"/>
          <div className={'lv-search-wrap' + (q ? ' has-text' : '')}>
            <svg className="lv-search-icon" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.5" y2="16.5"/>
            </svg>
            <input className="lv-search"
                   type="search"
                   placeholder="Search this list..."
                   value={search}
                   onChange={(e)=> setSearch(e.target.value)}
                   onKeyDown={(e)=> { if (e.key === 'Escape') setSearch(''); }}
            />
            <button className="lv-search-clear"
                    onClick={()=> setSearch('')}
                    title="Clear search">×</button>
          </div>
          <div className="lv-toolbar-icons">
            {/* Settings / list-view-management gear */}
            <div ref={gearRef} style={{position:'relative'}}>
              <button
                data-lv-gear-btn
                className={'lv-icon-btn' + (gearOpen ? ' open' : '')}
                title="List view controls"
                onClick={()=> setGearOpen(v => !v)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
              </button>
              {gearOpen && (
                <div className="lv-gear-menu" onClick={(e)=> e.stopPropagation()}>
                  <button className="lv-gear-item"
                          onClick={()=>{ setGearOpen(false); setViewModal({ mode:'new', baseView: active }); }}>
                    New
                  </button>
                  <button className="lv-gear-item"
                          onClick={()=>{ setGearOpen(false); setViewModal({ mode:'clone', baseView: active }); }}>
                    Clone
                  </button>
                  <button className="lv-gear-item"
                          disabled={!active.custom}
                          title={active.custom ? 'Rename this list view' : "Standard list views can't be renamed"}
                          onClick={()=>{ setGearOpen(false); setViewModal({ mode:'rename', baseView: active }); }}>
                    Rename
                  </button>
                  <button className="lv-gear-item" disabled
                          title="List-view sharing isn't separately permissioned in this environment">
                    Sharing Settings
                  </button>
                  <button className="lv-gear-item"
                          onClick={()=>{ setGearOpen(false); setColsModalOpen(true); }}>
                    Select Fields to Display
                  </button>
                  <button className="lv-gear-item"
                          onClick={()=>{
                            setGearOpen(false);
                            setDraftFilters((active.filters||[]).map(f=>({...f})));
                            setDraftLogic(active.filterLogic||'');
                            setFilterOpen(true);
                          }}>
                    Edit Filters
                  </button>
                  <button className="lv-gear-item"
                          disabled={!active.custom}
                          title={active.custom ? 'Delete this list view' : "Standard list views can't be deleted"}
                          onClick={()=>{ setGearOpen(false); if(active.custom) setDeleteViewId(active.apiName); }}>
                    Delete
                  </button>
                  <div className="lv-gear-divider"/>
                  <button className="lv-gear-item"
                          disabled={sortCol == null}
                          onClick={()=>{
                            setGearOpen(false);
                            setSortCol(null); setSortDir('asc');
                            pushToast({msg:'Column sort reset.', kind:'success'});
                          }}>
                    Reset Column Sorting
                  </button>
                  <button className="lv-gear-item" disabled title="Column widths aren't user-resizable yet">
                    Reset Column Widths
                  </button>
                </div>
              )}
            </div>
            {/* Refresh — cosmetic but tactile */}
            <button
              className={'lv-icon-btn' + (refreshSpin ? ' spinning' : '')}
              title="Refresh"
              onClick={()=>{
                setRefreshSpin(true);
                bumpRefresh(x => x + 1);
                setTimeout(()=> setRefreshSpin(false), 600);
              }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="23 4 23 10 17 10"/>
                <polyline points="1 20 1 14 7 14"/>
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
              </svg>
            </button>
            {/* Filters drawer toggle */}
            <button
              className={'lv-icon-btn' + (filterOpen ? ' open' : '')}
              title="Filters"
              onClick={()=>{
                setDraftFilters((active.filters||[]).map(f=>({...f})));
                setDraftLogic(active.filterLogic||'');
                setFilterOpen(o=>!o);
              }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
              </svg>
            </button>
            {/* Charts — not available in this environment */}
            <button className="lv-icon-btn" disabled title="Charts aren't available in this environment">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 21H3V3"/><path d="M7 14l4-4 3 3 5-6"/>
              </svg>
            </button>
          </div>
        </div>
        <div className="tile-body flush" style={{display:'flex', alignItems:'stretch'}}>
          <div style={{flex:1, minWidth:0, overflowX:'auto'}}>
          <table className="rl-table">
            <thead>
              <tr>
                <th style={{width:34, textAlign:'right', color:'#706e6b'}}></th>
                <th className="row-select" style={{width:36, textAlign:'center'}}>
                  <input type="checkbox"
                         checked={rows.length>0 && rows.every(r=>selectedIds.has(r.Id))}
                         onChange={lvToggleSelectAll}
                         aria-label="Select all"/>
                </th>
                {columns.map(c => {
                  const meta = s.fields?.[c];
                  const numeric = meta && ['Currency','Number','Integer','Percent'].includes(meta.type);
                  const isSorted = sortCol === c;
                  return (
                    <th key={c}
                        className={'sortable' + (isSorted ? ' sorted' : '')}
                        style={{textAlign: numeric ? 'right' : 'left'}}
                        onClick={()=>onSort(c)}
                        title="Click to sort">
                      {meta?.label || c}
                      <span className="sort-ind">{isSorted ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}</span>
                    </th>
                  );
                })}
                <th className="row-action" aria-label="Row actions"></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={columns.length + 3} style={{padding:24, color:'#706e6b', textAlign:'center', fontStyle:'italic'}}>No records match this list view.</td></tr>
              )}
              {rows.map((r, ri) => {
                const rowCanEdit = canRecordEdit(sobj, r.Id);
                const rowCanDelete = canRecordDelete(sobj, r.Id);
                const menuOpen = openRowId === r.Id;
                const sel = selectedIds.has(r.Id);
                return (
                  <tr key={r.Id} style={sel ? {background:'#f3f9fe'} : undefined}>
                    <td style={{textAlign:'right', color:'#706e6b', fontSize:12}}>{ri+1}</td>
                    <td className="row-select" style={{textAlign:'center'}}>
                      <input type="checkbox" checked={sel} onChange={()=>lvToggleRow(r.Id)} aria-label="Select row"/>
                    </td>
                    {columns.map((c,i) => (
                      <LvCell key={c}
                              sobj={sobj} s={s} field={c} row={r} isNameCol={i===0}
                              staged={staged} onStage={lvStage} onApplyToSelected={lvApplyToSelected}
                              editing={editCell} setEditing={setEditCell}
                              selectedCount={selectedIds.size} rowSelected={sel}/>
                    ))}
                    <td className="row-action">
                      <button
                        data-lv-row-caret
                        className={'rl-row-caret' + (menuOpen ? ' open' : '')}
                        title="Show actions"
                        onClick={(e)=>{ e.stopPropagation(); setOpenRowId(menuOpen ? null : r.Id); }}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="6 9 12 15 18 9"/>
                        </svg>
                      </button>
                      {menuOpen && (
                        <div className="rl-row-menu" onClick={(e)=> e.stopPropagation()}>
                          {/* View — always present, always works.
                              Bypasses the "first column has no Name"
                              footgun (the link cell in column 0 is gone
                              if the Name field is missing from the
                              column set, leaving no way to navigate to
                              the record). View takes you to #/o/<sobj>/<id>
                              regardless of column choices. */}
                          <button
                            title="Open record"
                            onClick={()=>{
                              setOpenRowId(null);
                              navigate('#/o/'+sobj+'/'+r.Id);
                            }}>
                            View
                          </button>
                          <button
                            disabled={!rowCanEdit}
                            title={rowCanEdit ? 'Edit this record' : "You don't have edit access"}
                            onClick={()=>{
                              setOpenRowId(null);
                              if(rowCanEdit) setEditTargetId(r.Id);
                            }}>
                            Edit
                          </button>
                          <button disabled title="Record clone isn't available in this environment">
                            Clone
                          </button>
                          <button
                            className="danger"
                            disabled={!rowCanDelete}
                            title={rowCanDelete ? 'Delete this record' : "You don't have delete access"}
                            onClick={()=>{
                              setOpenRowId(null);
                              if(rowCanDelete) setDeleteConfirmId(r.Id);
                            }}>
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {filterOpen && (
            <ListViewFilterPanel
              sobj={sobj} s={s} view={active}
              filters={draftFilters} setFilters={setDraftFilters}
              logic={draftLogic} setLogic={setDraftLogic}
              onClose={()=>{ setFilterOpen(false); setDraftFilters((active.filters||[]).map(f=>({...f}))); setDraftLogic(active.filterLogic||''); }}
              onSave={()=>{
                // Save in place — persist the draft filters/logic to the ACTIVE
                // view (standard or custom). Never clones; Save As does that.
                lvSetViewFilters(sobj, active.apiName, draftFilters.filter(f=>f.field), draftLogic);
                setFilterOpen(false); bumpViews(x=>x+1);
                pushToast({msg:'Filters saved to this list view.', kind:'success'});
              }}
              onSaveAs={()=> setViewModal({ mode:'clone', baseView: {...active, filters: draftFilters.filter(f=>f.field), filterLogic: draftLogic} })}
            />
          )}
        </div>
        {stagedCount > 0 && (
          <div style={{display:'flex', alignItems:'center', justifyContent:'center', gap:14, padding:'10px 12px', borderTop:'1px solid #dddbda', background:'#fff', position:'sticky', bottom:0, zIndex:6}}>
            <span style={{fontSize:13, color:'#3e3e3c'}}>{stagedCount} item{stagedCount===1?'':'s'} with unsaved changes</span>
            <button className="btn" onClick={lvCancelEdits}>Cancel</button>
            <button className="btn primary" onClick={lvSaveEdits}>Save</button>
          </div>
        )}
      </div>

      {colsModalOpen && (
        <SelectColumnsModal
          sobj={sobj}
          currentColumns={columns}
          defaultColumns={declaredCols}
          onClose={()=> setColsModalOpen(false)}
          onSave={(chosen)=>{
            // If the chosen list matches the view's declared default,
            // clear the override so the view falls back naturally
            // (and any future schema-side column changes flow through).
            const isDefault = chosen.length === declaredCols.length
              && chosen.every((c, i) => c === declaredCols[i]);
            if (isDefault) {
              lvSetColumns(sobj, viewId, null);
              setColsOverride(null);
            } else {
              lvSetColumns(sobj, viewId, chosen);
              setColsOverride(chosen);
            }
            setColsModalOpen(false);
            pushToast({msg: 'Columns updated.', kind:'success'});
          }}
        />
      )}

      {viewModal && (
        <NewListViewModal
          mode={viewModal.mode}
          baseView={viewModal.baseView}
          existingApiNames={views.map(v=>v.apiName)}
          onClose={()=> setViewModal(null)}
          onSubmit={(def)=>{
            if(viewModal.mode === 'rename'){
              lvSaveCustomView(sobj, {...viewModal.baseView, label: def.label});
              setViewModal(null); bumpViews(x=>x+1);
              pushToast({msg:'List view renamed.', kind:'success'});
            } else {
              lvSaveCustomView(sobj, {
                apiName: def.apiName, label: def.label, columns: def.columns,
                filters: (def.filters||[]).filter(f=>f.field), filterLogic: def.filterLogic,
                filterScope: 'Everything',
              });
              setViewModal(null); bumpViews(x=>x+1);
              navigate('#/l/'+sobj+'/'+def.apiName);
              pushToast({msg:(viewModal.mode==='clone'?'List view cloned.':'List view created.'), kind:'success'});
            }
          }}
        />
      )}

      {deleteViewId && (()=>{
        const v = views.find(x=>x.apiName===deleteViewId);
        return (
          <div className="modal-back" onMouseDown={(e)=>{ if(e.target===e.currentTarget) setDeleteViewId(null); }}>
            <div className="modal" onClick={(e)=>e.stopPropagation()} style={{maxWidth:420}}>
              <div className="modal-head"><span className="title">Delete List View</span><button className="modal-close" onClick={()=>setDeleteViewId(null)}>×</button></div>
              <div className="modal-body" style={{padding:20}}>
                <p style={{margin:0, fontSize:14}}>Delete the list view <strong>{v?.label || deleteViewId}</strong>? This can't be undone.</p>
              </div>
              <div className="modal-foot">
                <button className="btn" onClick={()=>setDeleteViewId(null)}>Cancel</button>
                <button className="btn primary" onClick={()=>{
                  lvDeleteCustomView(sobj, deleteViewId); setDeleteViewId(null); bumpViews(x=>x+1);
                  navigate('#/l/'+sobj+'/all');
                  pushToast({msg:'List view deleted.', kind:'success'});
                }}>Delete</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit modal — falls back to the generic EditRecordModal for any
          sobj. Engagements with a custom <New<Sobj>Modal> still get it
          for the # /n/ route; the row-caret Edit always uses generic. */}
      {editTargetId && (
        <EditRecordModal
          sobj={sobj}
          id={editTargetId}
          onClose={()=> setEditTargetId(null)}
          onSaved={()=> setEditTargetId(null)}
        />
      )}

      {/* Delete confirmation — lightweight modal so users can't trip
          ORG().delete by accident. Salesforce confirms inline with
          a dialog of the same shape. */}
      {deleteConfirmId && (() => {
        const rec = ORG().get(sobj, deleteConfirmId);
        const recLabel = rec ? (rec[nameFieldApi(sobj)] || rec.Name || rec.Id) : deleteConfirmId;
        return (
          <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (()=> setDeleteConfirmId(null))(); }}>
            <div className="modal" onClick={(e)=> e.stopPropagation()} style={{maxWidth: 420}}>
              <div className="modal-head">
                <span className="title">Delete {s.label || sobj}</span>
                <button className="modal-close" onClick={()=> setDeleteConfirmId(null)}>×</button>
              </div>
              <div className="modal-body" style={{padding:'20px'}}>
                <p style={{margin:0, fontSize:14}}>
                  Are you sure you want to delete <strong>{recLabel}</strong>? This action can't be undone.
                </p>
              </div>
              <div className="modal-foot">
                <button className="btn" onClick={()=> setDeleteConfirmId(null)}>Cancel</button>
                <button className="btn"
                        style={{color:'#fff', background:'#ba0517', borderColor:'#ba0517'}}
                        onClick={()=>{
                          try {
                            ORG().delete(sobj, deleteConfirmId);
                            pushToast({msg: (s.label || sobj) + ' deleted.', kind:'success'});
                          } catch(err) {
                            pushToast({msg: 'Delete failed: ' + (err?.message || err), kind:'error'});
                          }
                          setDeleteConfirmId(null);
                        }}>
                  Delete
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

/* ============================================================
   G.2 — Layout-driven fallback modals
   ============================================================
   EditRecordModal + NewRecordModal are the default Edit/New UX
   when no bespoke component is registered. They render every
   layout section as a SectionEditGrid (G.1), validate required
   fields, and diff on save so unchanged values don't get written.

   Hook-up:
     - Header action with `handler: 'edit'` (or `label:'Edit'` +
       `handler:'noop'` for legacy) opens EditRecordModal on the
       current record.
     - Related list "Edit" row action opens EditRecordModal on
       the related row's sobj+id.
     - Related list "New" falls back to NewRecordModal with the
       FK pre-populated when no customAction is wired.
   ============================================================ */

function EditRecordModal({sobj, id, onClose, onSaved, fields, title}){
  useOrg();
  usePerms();
  const record = ORG().get(sobj, id);
  // Edit-layout resolution priority:
  //   1. <Object>__Edit.json  — dedicated edit layout (sections only)
  //   2. <Object>.json        — same layout that drives the record page
  //   3. Generic all-fields fallback (no layout case)
  // The Layout Editor lets users author the __Edit override for objects
  // that need an edit-specific arrangement (different field set, fewer
  // sections, etc.) without affecting display.
  const layout = LAYOUTS_EDIT()[sobj] || LAYOUTS()[sobj];
  const schemaMeta = SCHEMA()[sobj];
  const [draft, setDraft] = useState(() => ({...(record || {})}));
  const [errors, setErrors] = useState({});
  // Optimistic concurrency: snapshot the record values AS LOADED when this modal
  // opened. On save we compare against the persisted snapshot to detect fields
  // another window changed in the meantime ("Choose values to keep"). [Jun-13]
  const loadedRef = React.useRef(null);
  if(loadedRef.current === null && record) loadedRef.current = {...record};
  const [conflicts, setConflicts] = useState(null);     // [{field,label,yours,saved}] | null
  const [pendingDiff, setPendingDiff] = useState(null); // non-conflicting user changes, held while the dialog is open
  const [conflictChoice, setConflictChoice] = useState({}); // { field: 'yours' | 'saved' }

  if(!record){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Record not found</span>
            <button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body">{sobj} {id} could not be loaded.</div>
        </div>
      </div>
    );
  }

  // H.4 defensive gate: normally upstream hides the Edit button, but
  // bespoke component code might still call __openEdit. Refuse here with
  // a toast rather than silently letting the user draft unsavable edits.
  const p = PERMS();
  if(p && !p.canRecord('edit', sobj, id)){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Insufficient access</span>
            <button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body" style={{padding:24}}>
            You don't have permission to edit this {schemaMeta?.label || sobj}.
          </div>
          <div className="modal-foot"><button className="btn" onClick={onClose}>Close</button></div>
        </div>
      </div>
    );
  }

  // Collect edit sections. If `fields` override is supplied, use a single
  // synthetic section (used by row-action quick edits like "Edit Qty");
  // otherwise walk every tab's section-type blocks (skip empty +
  // related-list/component blocks — those aren't editable here).
  // tabBlocks() normalizes the legacy {sections, relatedLists} shape
  // to the new {blocks: [{type,...}]} shape so both work.
  const editSections = [];
  if(Array.isArray(fields) && fields.length){
    editSections.push({heading: null, columns: 1, fields});
  } else {
    const seen = new Set();
    (layout?.tabs || []).forEach(tab => {
      tabBlocks(tab)
        .filter(b => b.type === 'section')
        .forEach(s => {
          const visibleFields = (s.fields || []).filter(f => !seen.has(f.apiName));
          if(!visibleFields.length) return;
          visibleFields.forEach(f => seen.add(f.apiName));
          editSections.push({heading: s.heading, columns: s.columns, fields: visibleFields});
        });
    });
    // Fallback when a layout has no sections: edit every schema field.
    // Drop audit fields (CreatedBy/Date, LastModifiedBy/Date, etc.) —
    // they're system-maintained and shouldn't render in an edit form
    // even as read-only inputs (matches SF Edit modal behavior, which
    // hides them entirely and surfaces them in System Information on
    // the record page Details view).
    if(!editSections.length){
      const allFields = Object.keys(schemaMeta?.fields || {})
        .filter(n => !AUDIT_FIELDS.has(n))
        .map(n => ({apiName: n}));
      if(allFields.length){
        editSections.push({heading: 'Details', columns: 2, fields: allFields});
      }
    }
  }

  const flatFields = editSections.flatMap(s => s.fields);
  // M.0.4: For save + validation we work on the expanded subfield list
  // (Address compound → 5 flat fields). The UI still iterates flatFields.
  const saveFields = flatFieldsForSave(sobj, flatFields);

  const onFieldChange = (apiName, value) => {
    setDraft(d => ({...d, [apiName]: value}));
    if(errors[apiName]){
      setErrors(e => { const n = {...e}; delete n[apiName]; return n; });
    }
  };

  const commitDiff = (diff) => {
    if(!diff || !Object.keys(diff).length){
      pushToast({msg: 'No changes to save', kind: 'info'});
      onClose();
      return;
    }
    // FIX-12: block re-assigning / clearing a locked Work Order floor plan as a
    // validation error that keeps the edit modal open until corrected or cancelled.
    if(sobj === 'WorkOrder' && window.__WOFP__ && typeof window.__WOFP__.saveBlockReason === 'function'){
      const _blk = window.__WOFP__.saveBlockReason(id, diff);
      if(_blk){
        setErrors(e => {
          const n = {...e};
          if('Opportunity_Floor_Plan__c' in diff) n.Opportunity_Floor_Plan__c = _blk;
          if('Work_Order_Floor_Plan__c' in diff) n.Work_Order_Floor_Plan__c = _blk;
          return n;
        });
        if(typeof pushValidationError === 'function') pushValidationError({ message: _blk }, { title: 'Floor plan locked', sobj: 'WorkOrder', action: 'update' });
        return;
      }
    }
    ORG().update(sobj, id, diff);
    pushToast({msg: (schemaMeta?.label || sobj)+' saved', kind: 'info'});
    onSaved?.(id);
    onClose();
  };

  const submit = () => {
    const errs = validateDraft(sobj, draft, saveFields);
    if(Object.keys(errs).length){
      setErrors(errs);
      pushToast({msg: 'Fix the highlighted fields', kind: 'warn'});
      return;
    }
    // Diff the user's edits against the LOADED snapshot, then check each changed
    // field against the persisted value: if storage changed under us to a value
    // that isn't what the user is setting, it's a conflict → ask which to keep.
    const loaded  = loadedRef.current || record;
    const current = ORG().getPersisted ? ORG().getPersisted(sobj, id) : record;
    const userDiff = {};
    const conf = [];
    saveFields.forEach(f => {
      if(isFieldReadOnly(schemaMeta?.fields?.[f.apiName], f.apiName, f)) return;
      const name   = f.apiName;
      const loadedV = loaded[name];
      const draftV  = draft[name];
      const bothEmpty = (loadedV == null || loadedV === '') && (draftV == null || draftV === '');
      if(bothEmpty || loadedV === draftV) return;   // user didn't change this field
      const curV = current ? current[name] : loadedV;
      if(loadedV !== curV && curV !== draftV){
        conf.push({ field: name, label: (schemaMeta?.fields?.[name]?.label || name), yours: draftV, saved: curV });
      } else {
        userDiff[name] = draftV;
      }
    });
    if(conf.length){
      const init = {}; conf.forEach(c => { init[c.field] = 'yours'; });
      setConflictChoice(init);
      setPendingDiff(userDiff);
      setConflicts(conf);
      return;
    }
    commitDiff(userDiff);
  };

  const recordName = record[nameFieldApi(sobj)] || id;
  const modalTitle = title || ('Edit '+(schemaMeta?.label || sobj)+': '+recordName);
  const modalClass = (Array.isArray(fields) && fields.length && fields.length <= 2)
    ? 'modal' : 'modal xwide';
  const fmtConflict = (v) => (v == null || v === '') ? '—' : (typeof v === 'object' ? JSON.stringify(v) : String(v));

  return (
    <>
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className={modalClass} onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj={sobj} size={24}/>
          <span className="title">{modalTitle}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {editSections.map((s, i) => (
            <SectionEditGrid key={i}
                             sobj={sobj}
                             section={s}
                             draft={draft}
                             onChange={onFieldChange}
                             errors={errors}/>
          ))}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit}>Save</button>
        </div>
      </div>
    </div>
    {conflicts && (
      <div className="modal-back" style={{zIndex:9200}} onMouseDown={(e)=>{ if(e.target===e.currentTarget) setConflicts(null); }}>
        <div className="modal" onClick={e=>e.stopPropagation()} style={{maxWidth:760}}>
          <div className="modal-head"><span className="title">Choose values to keep</span>
            <button className="modal-close" onClick={()=>setConflicts(null)}>×</button></div>
          <div className="modal-body" style={{padding:'16px 24px'}}>
            <div style={{fontSize:13, color:'#3e3e3c', marginBottom:14}}>Other changes were made to these fields. Select the values to keep.</div>
            <table style={{width:'100%', borderCollapse:'collapse', fontSize:13}}>
              <thead><tr style={{textAlign:'left', color:'#706e6b', borderBottom:'1px solid #dddbda'}}>
                <th style={{padding:'8px 6px'}}>Field</th><th style={{padding:'8px 6px'}}>Your Value</th><th style={{padding:'8px 6px'}}>Saved Value</th></tr></thead>
              <tbody>
                {conflicts.map(c => (
                  <tr key={c.field} style={{borderBottom:'1px solid #f0f0f0'}}>
                    <td style={{padding:'10px 6px', fontWeight:600, color:'#16325c'}}>{c.label}</td>
                    <td style={{padding:'10px 6px'}}>
                      <label style={{display:'flex', gap:8, alignItems:'center', cursor:'pointer'}}>
                        <input type="radio" name={'cf-'+c.field} checked={conflictChoice[c.field]==='yours'} onChange={()=>setConflictChoice(s=>({...s, [c.field]:'yours'}))}/>
                        <span>{fmtConflict(c.yours)}</span></label>
                    </td>
                    <td style={{padding:'10px 6px'}}>
                      <label style={{display:'flex', gap:8, alignItems:'center', cursor:'pointer'}}>
                        <input type="radio" name={'cf-'+c.field} checked={conflictChoice[c.field]==='saved'} onChange={()=>setConflictChoice(s=>({...s, [c.field]:'saved'}))}/>
                        <span>{fmtConflict(c.saved)}</span></label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-foot">
            <button className="btn" onClick={()=>setConflicts(null)}>Cancel</button>
            <button className="btn primary" onClick={()=>{
              const merged = {...(pendingDiff||{})};
              conflicts.forEach(c => { merged[c.field] = conflictChoice[c.field]==='saved' ? c.saved : c.yours; });
              setConflicts(null);
              commitDiff(merged);
            }}>Save</button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

function NewRecordModal({sobj, defaults, onClose, onCreated}){
  useOrg();
  usePerms();
  const layout = LAYOUTS()[sobj];
  const schemaMeta = SCHEMA()[sobj];

  // H.4 defensive gate: create denied → show refusal modal.
  const pNew = PERMS();
  if(pNew && !pNew.can('create', sobj)){
    return (
      <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()}>
          <div className="modal-head"><span className="title">Insufficient access</span>
            <button className="modal-close" onClick={onClose}>×</button></div>
          <div className="modal-body" style={{padding:24}}>
            You don't have permission to create {pluralLabel(sobj)}.
          </div>
          <div className="modal-foot"><button className="btn" onClick={onClose}>Close</button></div>
        </div>
      </div>
    );
  }

  // Seed draft with schema defaultValues, then overlay caller defaults.
  const initial = useMemo(() => {
    const d = {};
    const fields = schemaMeta?.fields || {};
    Object.keys(fields).forEach(n => {
      if(fields[n].defaultValue !== undefined) d[n] = fields[n].defaultValue;
    });
    Object.assign(d, defaults || {});
    return d;
  }, [sobj]); // eslint-disable-line

  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState({});

  // Record-type chooser — standard SF "New" behaviour. When the object has
  // >1 active record type and the caller hasn't pre-set one, show the native
  // RT-selection step first; the chosen RecordTypeId is stamped on create
  // (below) so RT-gated layouts, sales processes and automations resolve.
  const rtOptions = useMemo(() => {
    const schemaRts = (schemaMeta?.recordTypes) || [];
    const seededRts = ORG().list('RecordType', r => r.SobjectType === sobj);
    return seededRts.map(rt => {
      const meta = schemaRts.find(m => m.apiName === rt.DeveloperName) || {};
      return {
        id: rt.Id,
        apiName: rt.DeveloperName,
        label: rt.Name || meta.label || rt.DeveloperName,
        description: meta.description || rt.Description || '',
      };
    });
  }, [sobj]); // eslint-disable-line
  const presetRtId = initial.RecordTypeId || null;
  const [rtId, setRtId] = useState(presetRtId || (rtOptions[0]?.id || null));
  const [rtScreen, setRtScreen] = useState(rtOptions.length > 1 && !presetRtId);
  const chosenRt = rtOptions.find(r => r.id === rtId) || null;

  const editSections = [];
  const seen = new Set();
  (layout?.tabs || []).forEach(tab => {
    // Mirror record-page RT filtering: skip tabs not applicable to the
    // chosen record type so the create form matches the selected RT.
    if(chosenRt && Array.isArray(tab.recordTypes) && tab.recordTypes.length
       && !tab.recordTypes.includes(chosenRt.apiName)) return;
    tabBlocks(tab)
      .filter(b => b.type === 'section')
      .forEach(s => {
        if(chosenRt){
          if(Array.isArray(s.recordTypes) && s.recordTypes.length
             && !s.recordTypes.includes(chosenRt.apiName)) return;
          if(Array.isArray(s.excludeRecordTypes) && s.excludeRecordTypes.length
             && s.excludeRecordTypes.includes(chosenRt.apiName)) return;
        }
        // Filter audit fields out of layout-driven New forms — they're
        // stamped by org.js on insert and shouldn't render as inputs.
        // For Edit modal we keep them (rendered as read-only) so users
        // can see who/when. NewRecordModal is create-only, so hide them.
        const visibleFields = (s.fields || [])
          .filter(f => !seen.has(f.apiName))
          .filter(f => !AUDIT_FIELDS.has(f.apiName));
        if(!visibleFields.length) return;
        visibleFields.forEach(f => seen.add(f.apiName));
        editSections.push({heading: s.heading, columns: s.columns, fields: visibleFields});
      });
  });
  if(!editSections.length){
    // Drop audit fields — they're stamped by org.js on insert, never
    // user-supplied. Same filter as EditRecordModal's fallback path.
    const allFields = Object.keys(schemaMeta?.fields || {})
      .filter(n => !AUDIT_FIELDS.has(n))
      .map(n => ({apiName: n}));
    if(allFields.length){
      editSections.push({heading: 'Details', columns: 2, fields: allFields});
    }
  }
  const flatFields = editSections.flatMap(s => s.fields);
  // M.0.4: NewRecordModal mirrors EditRecordModal — expand compounds for
  // validation and payload construction, keep flatFields for rendering.
  const saveFields = flatFieldsForSave(sobj, flatFields);

  const onFieldChange = (apiName, value) => {
    setDraft(d => ({...d, [apiName]: value}));
    if(errors[apiName]){
      setErrors(e => { const n = {...e}; delete n[apiName]; return n; });
    }
  };

  const submit = () => {
    const errs = validateDraft(sobj, draft, saveFields);
    if(Object.keys(errs).length){
      setErrors(errs);
      pushToast({msg: 'Fix the highlighted fields', kind: 'warn'});
      return;
    }
    const payload = {};
    saveFields.forEach(f => {
      if(isFieldReadOnly(schemaMeta?.fields?.[f.apiName], f.apiName, f)) return;
      const v = draft[f.apiName];
      if(v !== undefined && v !== null && v !== '') payload[f.apiName] = v;
    });
    // Also include caller-supplied defaults that weren't rendered on the
    // layout (e.g. FK to parent record that the user never sees). Strip
    // null/empty values so they don't clobber org.js system-field stamping
    // (OwnerId, CreatedById, LastModifiedById).
    Object.keys(defaults || {}).forEach(k => {
      const v = defaults[k];
      if(v === undefined || v === null || v === '') return;
      if(payload[k] === undefined) payload[k] = v;
    });
    // N.7: Belt-and-suspenders OwnerId default. org.js.create() already
    // stamps OwnerId from the active user via _resolveOwnerId, but some
    // objects were shipping with blank Owner on generic-fallback creates
    // (repro: new WorkOrder from related list). Guarantee it here when
    // the schema declares an OwnerId field.
    if(schemaMeta?.fields?.OwnerId && payload.OwnerId == null){
      const uid = typeof ORG().getActiveUserId === 'function' ? ORG().getActiveUserId() : null;
      if(uid) payload.OwnerId = uid;
    }
    // Stamp the chosen RecordTypeId (standard New RT chooser) so RT-gated
    // layouts, sales processes, and automations resolve on the new record.
    if(rtId && payload.RecordTypeId == null) payload.RecordTypeId = rtId;
    const created = ORG().create(sobj, payload);
    pushToast({msg: (schemaMeta?.label || sobj)+' created', kind: 'info'});
    onCreated?.(created.Id);
    onClose();
  };

  // Screen 1 — native record-type chooser (only when >1 RT and none preset).
  if(rtScreen){
    return (
      <div className="modal-back" style={{zIndex:9100}} onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
        <div className="modal" onClick={e => e.stopPropagation()} style={{maxWidth:560}}>
          <div className="modal-head">
            <Icon sobj={sobj} size={24}/>
            <span className="title">New {schemaMeta?.label || sobj}</span>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            <div style={{fontSize:13,fontWeight:700,color:'#080707',marginBottom:10}}>Select a record type</div>
            <div style={{border:'1px solid #dddbda',borderRadius:6,overflow:'hidden'}}>
              {rtOptions.map((rt, i) => (
                <label key={rt.apiName}
                  style={{display:'flex',alignItems:'flex-start',gap:10,padding:'10px 14px',cursor:'pointer',
                          borderTop: i > 0 ? '1px solid #ecebea' : 'none',
                          background: rtId === rt.id ? '#eef4ff' : '#fff'}}>
                  <input type="radio" name="newRecordType" value={rt.id}
                    checked={rtId === rt.id}
                    onChange={() => setRtId(rt.id)}
                    style={{marginTop:3, accentColor:'#0176d3'}}/>
                  <span style={{minWidth:0}}>
                    <span style={{display:'block',fontSize:13,fontWeight:600,color:'#080707'}}>{rt.label}</span>
                    {rt.description && (
                      <span style={{display:'block',fontSize:11,color:'#706e6b',marginTop:2}}>{rt.description}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="modal-foot">
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={() => setRtScreen(false)} disabled={!chosenRt}>Next</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-back" style={{zIndex:9100}} onMouseDown={(e) => { if (e.target === e.currentTarget) (onClose)(); }}>
      <div className="modal xwide" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <Icon sobj={sobj} size={24}/>
          <span className="title">New {schemaMeta?.label || sobj}</span>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {chosenRt && rtOptions.length > 1 && (
            <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:12,paddingBottom:10,borderBottom:'1px solid #ecebea'}}>
              <span style={{fontSize:12,color:'#706e6b'}}>Record Type:</span>
              <span style={{fontSize:13,fontWeight:600,color:'#080707'}}>{chosenRt.label}</span>
              <button type="button" className="btn btn-sm" style={{marginLeft:'auto'}} onClick={() => setRtScreen(true)}>Change</button>
            </div>
          )}
          {editSections.map((s, i) => (
            <SectionEditGrid key={i}
                             sobj={sobj}
                             section={s}
                             draft={draft}
                             onChange={onFieldChange}
                             errors={errors}/>
          ))}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit}>Save</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- record page wrapper that wires custom actions ---------- */
/* ------------------------------------------------------------------
   RecordNotAvailable — standard "record is gone" page.

   Salesforce shows a page like this when you open a tab whose record was
   deleted (or you lost access) rather than crashing the workspace. We
   render it in place of the record page so the console tabs / subtabs
   stay fully usable — the user just picks another tab.

   This is rendered from WiredRecordPage BEFORE <RecordPage> mounts, so a
   record that disappears while its tab is open (e.g. a Work Order Floor
   Plan replaced when its Work Order's floor plan changes) unmounts the
   record page cleanly instead of re-rendering it with a null record —
   which would throw React's "rendered fewer hooks than expected".
   ------------------------------------------------------------------ */
function RecordNotAvailable({sobj}){
  const meta  = (typeof SCHEMA === 'function' && SCHEMA()[sobj]) || null;
  const label = (meta && meta.label) || 'record';
  return (
    <div style={{padding:'56px 24px', display:'flex', justifyContent:'center'}}>
      <div style={{maxWidth:520, textAlign:'center', color:'#3e3e3c'}}>
        <svg width="56" height="56" viewBox="0 0 24 24" aria-hidden="true"
             style={{marginBottom:14, opacity:0.55}}>
          <circle cx="11" cy="11" r="7" fill="none" stroke="#706e6b" strokeWidth="2"/>
          <line x1="16" y1="16" x2="21" y2="21" stroke="#706e6b" strokeWidth="2" strokeLinecap="round"/>
        </svg>
        <div style={{fontSize:18, fontWeight:700, marginBottom:8, color:'#080707'}}>
          This record isn&rsquo;t available
        </div>
        <div style={{fontSize:13, lineHeight:1.5, color:'#706e6b'}}>
          The {label} you&rsquo;re trying to open no longer exists or you don&rsquo;t have
          access to it. It may have been deleted. Choose another tab to keep working.
        </div>
      </div>
    </div>
  );
}

function WiredRecordPage({sobj, id}){
  const [pdfOpen, setPdfOpen] = useState(false);
  const [createQuoteFor, setCreateQuoteFor] = useState(null);
  const [reviseQuoteId, setReviseQuoteId] = useState(null);
  const [addOfpForOpp, setAddOfpForOpp] = useState(null);
  const [editBomLineId, setEditBomLineId] = useState(null);
  const [editTarget, setEditTarget] = useState(null);   // {sobj, id} or null
  const [spawnWorkOrdersFor, setSpawnWorkOrdersFor] = useState(null);
  const [candidatesForSA, setCandidatesForSA] = useState(null);      // saId or null
  const [bookingForSA,    setBookingForSA]    = useState(null);      // {saId, resource|null} or null
  const [coverSheetForSA, setCoverSheetForSA] = useState(null);      // saId or null
  const [caseToWoFor,     setCaseToWoFor]     = useState(null);      // caseId or null
  const [caseToOppFor,    setCaseToOppFor]    = useState(null);      // caseId or null
  const [newWoForOpp,     setNewWoForOpp]     = useState(null);      // oppId or null
  const [newSaForWo,      setNewSaForWo]      = useState(null);      // woId or null
  const [awFlowForAsset,  setAwFlowForAsset]  = useState(null);      // assetId or null (New Warranty flow)
  const [addProductsForOpp, setAddProductsForOpp] = useState(null);  // oppId or null
  const [convertWoliFor,  setConvertWoliFor]  = useState(null);      // woliId or null
  const [addRequiredProductsForSa, setAddRequiredProductsForSa] = useState(null);  // saId or null
  const [newWoliForWo,    setNewWoliForWo]    = useState(null);      // woId or null
  const [syncQuoteFor,    setSyncQuoteFor]    = useState(null);      // T8.G — {quoteId, mode} or null
  const [changeOrderForWo, setChangeOrderForWo] = useState(null);   // T8.L Item G — woId or null
  const [syncChangeOrderFor, setSyncChangeOrderFor] = useState(null); // T8.M Item D — coOppId or null
  const [newPermitForWo,  setNewPermitForWo]  = useState(null);      // woId or null
  const [goBackForWo,     setGoBackForWo]     = useState(null);      // woId or null (WI4 — Create Go-Back)
  const [invoiceForWo,    setInvoiceForWo]    = useState(null);      // woId or null (WI6 — go-back invoice)
  const [markReplacedForAsset, setMarkReplacedForAsset] = useState(null); // assetId or null (WI9 — Mark Replaced)

  const record = ORG().get(sobj, id);

  // FIX-11: the record backing this tab may have been deleted while the
  // tab stayed open (e.g. a Work Order Floor Plan replaced when its Work
  // Order's floor plan is re-assigned). Render a standard "not available"
  // page instead of <RecordPage> so switching to the tab doesn't crash the
  // workspace. All of this component's hooks are declared above, so this
  // early return is hook-safe; RecordPage simply unmounts.
  if(!record){
    return <RecordNotAvailable sobj={sobj}/>;
  }

  const customActions = buildCustomActions({
    sobj, id, record,
    onCreateQuote: (oppId) => {
      // If clicked from an OFP, pass the ofpId so Custom flow warm-starts.
      if(sobj === 'Opportunity_Floor_Plan__c'){
        setCreateQuoteFor({oppId: record?.Opportunity__c, ofpId: id});
      } else {
        setCreateQuoteFor({oppId: oppId || id, ofpId: null});
      }
    },
    onRevise: (quoteId) => setReviseQuoteId(quoteId),
    onNewPermit: (woId) => setNewPermitForWo(woId),
    onOpenPdf: () => setPdfOpen(true),
    onAddOfp: (oppId) => setAddOfpForOpp(oppId),
    onEditBomLine: (lineId) => setEditBomLineId(lineId),
    onEditQtyStart: (row) => {
      // G.3: Row-action Edit Qty → EditRecordModal scoped to a single
      // editable field. Slice I: TotalPrice + Quote totals now recalc
      // automatically via the rollup engine when Quantity changes; no
      // post-save hook needed.
      setEditTarget({
        sobj: 'QuoteLineItem',
        id: row.Id,
        fields: [{apiName: 'Quantity'}],
        title: 'Edit Qty — '+row.Name,
      });
    },
    onSpawnWorkOrders: (projectId) => setSpawnWorkOrdersFor(projectId),
    onGetCandidates:   (saId) => setCandidatesForSA(saId),
    onBookAppointment: (saId, resource) => setBookingForSA({saId, resource: resource || null}),
    onOpenCoverSheet:  (saId) => setCoverSheetForSA(saId),
    onCreateWorkOrderFromCase: (cId) => setCaseToWoFor(cId),
  });

  // Header-action shorthand for layouts: handler:"customAction", name:"createWorkOrderFromCase"
  customActions.createWorkOrderFromCase = (rec) => {
    const cId = (rec && rec.Id) || id;
    setCaseToWoFor(cId);
  };
  customActions.createOpportunityFromCase = (rec) => {
    const cId = (rec && rec.Id) || id;
    setCaseToOppFor(cId);
  };
  customActions.newWorkOrderFromOpp = (rec) => {
    const oId = (rec && rec.Id) || id;
    setNewWoForOpp(oId);
  };
  customActions.assetWarrantyFlow = (rec) => {
    const aId = (rec && rec.Id) || id;
    setAwFlowForAsset(aId);
  };
  customActions.scheduleAppointmentFromWO = (rec) => {
    const wId = (rec && rec.Id) || id;
    setNewSaForWo(wId);
  };
  // WI4 — spawn a chargeable go-back WO (+ linked SA) from an install WO.
  customActions.createGoBackWorkOrder = (rec) => {
    const wId = (rec && rec.Id) || id;
    setGoBackForWo(wId);
  };
  // WI6 — go-back preliminary invoice (FormTitanModal, mode goBackInvoice).
  customActions.goBackInvoice = (rec) => {
    const wId = (rec && rec.Id) || id;
    setInvoiceForWo(wId);
  };
  // WI9 — mark an Asset Replaced (retire in place, preserve serial + history).
  customActions.markAssetReplaced = (rec) => {
    const aId = (rec && rec.Id) || id;
    setMarkReplacedForAsset(aId);
  };
  // WI7 — compose an EmailMessage from the go-back WO. Opens the docked
  // EmailComposer via the ActivitiesPanel launcher (window.__POC__.openEmailComposer),
  // prefilled with the WO as the RelatedTo record.
  customActions.sendEmail = (rec) => {
    const wId = (rec && rec.Id) || id;
    const w = ORG().get('WorkOrder', wId);
    if (window.__POC__ && typeof window.__POC__.openEmailComposer === 'function') {
      window.__POC__.openEmailComposer({
        relatedToId: wId,
        relatedToType: 'WorkOrder',
        relatedToName: w ? (w.Subject || w.WorkOrderNumber || '') : '',
        to: (() => { try { const c = w && w.ContactId ? ORG().get('Contact', w.ContactId) : null; return c && c.Email ? c.Email : ''; } catch(_) { return ''; } })(),
      });
    } else {
      pushToast({ msg: 'Open the Activity panel on this record to compose an email.', kind: 'info' });
    }
  };
  // Printable View (Cover Sheet only). Overflow header action → opens a self-contained
  // print-only document in a new tab: the WorkOrder "coverSheet" tab's sections + related
  // lists rendered in Salesforce printable-view styling (collapsible; Print / Close /
  // Expand All / Collapse All controls hidden on print; auto-opens the print dialog).
  customActions.printableCoverSheet = (rec) => {
    const wId = (rec && rec.Id) || id;
    const wo = ORG().get('WorkOrder', wId);
    if(!wo){ if(typeof pushToast==='function') pushToast({kind:'warn', msg:'Work Order not found.'}); return; }
    const layout = (LAYOUTS() && LAYOUTS()['WorkOrder']) || {};
    const tab = (layout.tabs || []).find(t => t.id === 'coverSheet' || t.label === 'Cover Sheet');
    if(!tab){ if(typeof pushToast==='function') pushToast({kind:'warn', msg:'Cover Sheet layout not found.'}); return; }
    const esc = (s) => String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const fieldsOf = (sobj) => (SCHEMA()[sobj] && SCHEMA()[sobj].fields) || {};
    const labelOf = (sobj, api) => {
      const m = fieldsOf(sobj)[api];
      if(m && m.label) return m.label;
      const std = {AccountId:'Account', OwnerId:'Owner', WorkOrderNumber:'Work Order Number', CreatedDate:'Created Date', Address:'Address'};
      return std[api] || String(api).replace(/__c$/,'').replace(/_/g,' ');
    };
    const valOf = (sobj, api, r) => {
      if(!r) return '';
      if(api === 'Address' && r.Address == null){
        return [r.Street, [r.City, r.State].filter(Boolean).join(', '), r.PostalCode, r.Country].filter(Boolean).map(esc).join('<br>');
      }
      const m = fieldsOf(sobj)[api];
      const eff = m ? ((m.type==='Rollup'||m.type==='Formula') ? (m.returnType||m.type) : m.type) : null;
      const raw = r[api];
      if(eff==='Checkbox' || eff==='Boolean') return raw ? '&#10003;' : '';
      if(raw===null || raw===undefined || raw==='') return '';
      try {
        switch(eff){
          case 'Currency': return esc(typeof USD==='function'?USD(raw):'$'+Number(raw).toLocaleString());
          case 'Number': case 'Integer': return esc(Number(raw).toLocaleString());
          case 'Percent': return esc(typeof fmtPct==='function'?fmtPct(raw):raw+'%');
          case 'Date': return esc(typeof fmtDate==='function'?fmtDate(raw):raw);
          case 'DateTime': return esc(typeof fmtDateTime==='function'?fmtDateTime(raw):raw);
          case 'Lookup': case 'MasterDetail': {
            const ref = m.referenceTo;
            if(ref){ const t = ORG().get(ref, raw); if(t) return esc(t.Name || t[(typeof nameFieldApi==='function'?nameFieldApi(ref):'Name')] || raw); }
            return esc(raw);
          }
          case 'Geolocation': {
            const lat = raw&&typeof raw==='object'?raw.latitude:null, lng = raw&&typeof raw==='object'?raw.longitude:null;
            return (lat==null&&lng==null) ? '' : esc([lat,lng].filter(v=>v!=null&&v!=='').join(', '));
          }
          case 'Url': return '<a href="'+esc(raw)+'">'+esc(raw)+'</a>';
          case 'LongTextArea': case 'TextArea': return esc(raw).replace(/\n/g,'<br>');
          default: return esc(raw);
        }
      } catch(_){ return esc(raw); }
    };
    const scope = { record: wo, parent: wo };
    const show = (expr) => !expr || typeof evalExpr!=='function' || evalExpr(expr, scope);
    let bodyHtml = '';
    // Salesforce printable view lists all field/detail sections first, then the related
    // lists at the bottom (matches the reference PDFs). Emit sections in layout order,
    // then related lists (e.g. Work Order Line Items, Permits) beneath them.
    const _blocks = tab.blocks || [];
    const _ordered = _blocks.filter(b => b && b.type === 'section').concat(_blocks.filter(b => b && b.type === 'relatedList'));
    _ordered.forEach(b => {
      if(!show(b.showIf)) return;
      if(b.type === 'section'){
        const flds = (b.fields||[]).filter(f => f && !f.blank && (!f.showIf || show(f.showIf)));
        if(!flds.length) return;
        let rows = '';
        if(b.columns === 1){
          flds.forEach(f => { rows += '<tr><th>'+esc(labelOf('WorkOrder', f.apiName))+'</th><td class="full">'+valOf('WorkOrder', f.apiName, wo)+'</td></tr>'; });
        } else {
          for(let i=0;i<flds.length;i+=2){
            const a=flds[i], c=flds[i+1];
            rows += '<tr><th>'+esc(labelOf('WorkOrder', a.apiName))+'</th><td>'+valOf('WorkOrder', a.apiName, wo)+'</td>'
                  + (c ? ('<th>'+esc(labelOf('WorkOrder', c.apiName))+'</th><td>'+valOf('WorkOrder', c.apiName, wo)+'</td>') : '<th></th><td></td>')
                  + '</tr>';
          }
        }
        bodyHtml += '<div class="block"><div class="pbHeader" onclick="tog(this)"><span class="tw">&#9662;</span><h3>'+esc(b.heading||'')+'</h3></div><div class="pbBody"><table class="detailList"><tbody>'+rows+'</tbody></table></div></div>';
      } else if(b.type === 'relatedList'){
        const cobj = b.object, rel = b.relationship;
        if(!cobj || !rel) return;
        let recs = (ORG().query(cobj, {}) || []).filter(x => x[rel] === wo.Id);
        if(b.where && typeof evalExpr==='function') recs = recs.filter(x => evalExpr(b.where, {record:x, parent:wo}));
        const cfields = b.fields || [];
        const label = b.label || (SCHEMA()[cobj] && (SCHEMA()[cobj].pluralLabel || SCHEMA()[cobj].label)) || cobj;
        const thead = '<tr>'+cfields.map(f => '<th class="col">'+esc(labelOf(cobj, f))+'</th>').join('')+'</tr>';
        let trows = '';
        if(!recs.length){ trows = '<tr><td class="empty" colspan="'+(cfields.length||1)+'">'+esc(b.emptyMessage||'No records.')+'</td></tr>'; }
        else recs.forEach(x => { trows += '<tr>'+cfields.map(f => '<td class="col">'+valOf(cobj, f, x)+'</td>').join('')+'</tr>'; });
        let tfoot = '';
        if(Array.isArray(b.footer) && b.footer.length && recs.length){
          const sums = {}; b.footer.forEach(fo => { if(fo.kind==='sum' && fo.field) sums[fo.field] = recs.reduce((s,x)=>s+(Number(x[fo.field])||0),0); });
          const flabel = b.footer[0].label || 'Total';
          tfoot = '<tr>'+cfields.map((f,i)=>{
            if(sums[f]!=null){ const m=fieldsOf(cobj)[f]; const t=m?((m.type==='Rollup'||m.type==='Formula')?m.returnType:m.type):null; const v=(t==='Currency'&&typeof USD==='function')?USD(sums[f]):Number(sums[f]).toLocaleString(); return '<td class="col sum">'+esc(v)+'</td>'; }
            return '<td class="col">'+(i===0?('<strong>'+esc(flabel)+'</strong>'):'')+'</td>';
          }).join('')+'</tr>';
        }
        bodyHtml += '<div class="block"><div class="pbHeader" onclick="tog(this)"><span class="tw">&#9662;</span><h3>'+esc(label)+' ('+recs.length+')</h3></div><div class="pbBody"><table class="list"><thead>'+thead+'</thead><tbody>'+trows+'</tbody>'+(tfoot?('<tfoot>'+tfoot+'</tfoot>'):'')+'</table></div></div>';
      }
    });
    const title = esc(wo.Subject || wo.WorkOrderNumber || 'Work Order');
    const css = 'body.pv{font-family:Arial,Helvetica,sans-serif;color:#000;margin:14px;font-size:12px}'
      + '.printHeader{overflow:hidden;margin:0 0 12px}.printHeader .brand{float:left;font-weight:bold;color:#706e6b;font-size:13px}'
      + '.printControls{float:right}.printControls a{margin-left:16px;color:#015ba7;text-decoration:none;font-size:12px;cursor:pointer}.printControls a:hover{text-decoration:underline}'
      + '.print h1{font-size:20px;font-weight:bold;margin:6px 0 16px;clear:both}'
      + '.block{margin-bottom:18px;page-break-inside:avoid}'
      + '.pbHeader{border-bottom:2px solid #000;padding:2px 4px;margin:0;cursor:pointer;display:flex;align-items:center;gap:6px}'
      + '.pbHeader h3{font-size:14px;font-weight:bold;margin:0}.pbHeader .tw{font-size:11px;color:#555;width:10px}'
      + '.pbBody{padding:6px 0}'
      + 'table.detailList{width:100%;border-collapse:collapse}'
      + 'table.detailList th{width:18%;text-align:right;font-weight:normal;color:#4a4a4a;font-size:11px;vertical-align:top;padding:3px 8px 3px 4px;border-right:1px solid #eee}'
      + 'table.detailList td{width:32%;text-align:left;font-weight:bold;vertical-align:top;padding:3px 12px 3px 4px}table.detailList td.full{width:82%}'
      + 'table.list{width:100%;border-collapse:collapse;font-size:11px}'
      + 'table.list th.col{text-align:left;font-weight:bold;color:#4a4a4a;border-bottom:1px solid #ccc;padding:4px 8px}'
      + 'table.list td.col{text-align:left;padding:3px 8px;border-bottom:1px solid #eee;vertical-align:top}table.list td.empty{color:#888;font-style:italic;padding:6px 8px}'
      + 'table.list td.sum{font-weight:bold}table.list tfoot td{border-top:1px solid #000;border-bottom:none}'
      + '@media print{.printControls{display:none}.pbHeader{cursor:default}}';
    const js = 'function tog(h){var b=h.parentNode.querySelector(".pbBody");var t=h.querySelector(".tw");if(!b)return;var c=b.style.display==="none";b.style.display=c?"":"none";if(t)t.innerHTML=c?"\\u25BE":"\\u25B8";}'
      + 'function allBodies(o){var L=document.querySelectorAll(".pbBody");for(var i=0;i<L.length;i++)L[i].style.display=o?"":"none";var T=document.querySelectorAll(".tw");for(var j=0;j<T.length;j++)T[j].innerHTML=o?"\\u25BE":"\\u25B8";}';
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>'+title+' &#8212; Cover Sheet</title><style>'+css+'</style></head>'
      + '<body class="pv"><div class="printHeader"><div class="brand">Work Order &#8212; Cover Sheet</div>'
      + '<div class="printControls"><a onclick="window.close()">Close Window</a><a onclick="window.print()">Print This Page</a><a onclick="allBodies(true)">Expand All</a><a onclick="allBodies(false)">Collapse All</a></div></div>'
      + '<div class="print"><h1>'+title+'</h1>'+bodyHtml+'</div>'
      + '<scr'+'ipt>'+js+'</scr'+'ipt></body></html>';
    let win = null;
    try { win = window.open('', '_blank'); } catch(_){}
    if(win){ win.document.open(); win.document.write(html); win.document.close(); }
    else {
      try { const blob = new Blob([html], {type:'text/html'}); window.open(URL.createObjectURL(blob), '_blank'); }
      catch(e){ if(typeof pushToast==='function') pushToast({kind:'warn', msg:'Allow pop-ups to open the printable view.'}); }
    }
  };
  customActions.addProductsToOpp = (rec) => {
    const oId = (rec && rec.Id) || id;
    setAddProductsForOpp(oId);
  };
  customActions.openCustomerIntake = () => {
    if (window.__POC__ && window.__POC__.openCustomerIntake) {
      window.__POC__.openCustomerIntake();
    }
  };
  customActions.convertWoliToAsset = (rec) => {
    const wId = (rec && rec.Id) || id;
    setConvertWoliFor(wId);
  };
  customActions.addRequiredProducts = (rec) => {
    const saId = (rec && rec.Id) || id;
    setAddRequiredProductsForSa(saId);
  };
  customActions.newWorkOrderLineItem = (rec) => {
    // From a related-list "New" on a WorkOrder record page, rec is the
    // parent WO; from anywhere else fall back to the current record id.
    const wId = (rec && rec.Id) || id;
    setNewWoliForWo(wId);
  };
  // T8.G — Sync Quote to Opportunity. Replaces the deprecated Create
  // Revision action. Mode flips between 'sync' and 'stop' based on
  // whether this Quote is currently the synced one on the Opp.
  // T8.L Item G — Change Order desktop flow. Opens a modal flow from the
  // WO header action. The flow clones the Opportunity, writes offset
  // OLIs / WOLIs per path semantics, and stamps Change_Order_* fields.
  customActions.changeOrder = (rec) => {
    const wId = (rec && rec.Id) || id;
    setChangeOrderForWo(wId);
  };
  // R2-19 — NC Change Order: deep-clone this Closed-Won NC Opportunity + its floor
  // plans into a new opportunity (Type preserved, stage reset, Parent linked, no
  // files) via the engagement helper, then open the new opp. One opp = one project.
  customActions.createNcChangeOrder = (rec) => {
    const srcId = (rec && rec.Id) || id;
    if (typeof window.__ncCreateChangeOrder === 'function') {
      const newId = window.__ncCreateChangeOrder(srcId);
      if (newId) navigate('#/o/Opportunity/' + newId);
    }
  };
  // T8.M Item D — Sync Change Order to Work Order. Opens a screenflow-style
  // modal from the CO Opportunity's header action. Applies the CO Opp's
  // delta OLIs to the linked WO as new WOLIs (positive → Added) + offset
  // WOLIs (negative → Substituted or Removed mirroring original status).
  // Idempotent: refuses to re-sync an already-synced CO Opp.
  customActions.syncChangeOrderToWO = (rec) => {
    const oId = (rec && rec.Id) || id;
    setSyncChangeOrderFor(oId);
  };
  customActions.syncQuoteToOpp = (rec) => {
    const qId = (rec && rec.Id) || id;
    const qRec = ORG().get('Quote', qId);
    const oppRec = qRec && qRec.OpportunityId ? ORG().get('Opportunity', qRec.OpportunityId) : null;
    const isSyncedToThis = !!oppRec && oppRec.SyncedQuoteId === qId;
    setSyncQuoteFor({quoteId: qId, mode: isSyncedToThis ? 'stop' : 'sync'});
  };

  // G.2 fallback entry points — rendered as extra members on customActions.
  // HeaderActionButton + RelatedList look these up by name when a layout
  // declares handler:"edit" / "new" or uses the legacy noop fallback.
  customActions.__openEdit = ({sobj: targetSobj, id: targetId}) => {
    setEditTarget({sobj: targetSobj || sobj, id: targetId || id});
  };
  customActions.__openNew  = ({sobj: targetSobj, defaults, onCreated}) => {
    // Delegate to App-level bridge (always available on all pages)
    if (typeof window.__openNewRecord === 'function') {
      window.__openNewRecord({sobj: targetSobj, defaults: defaults || {}, onCreated});
    }
  };

  return (
    <>
      <RecordPage sobj={sobj} id={id} customActions={customActions}/>
      {createQuoteFor && resolveComponent('CreateQuoteModal')
        && React.createElement(resolveComponent('CreateQuoteModal'), {
            oppId: createQuoteFor.oppId, ofpId: createQuoteFor.ofpId,
            onClose: ()=> setCreateQuoteFor(null),
            onDone: (qid) => { setCreateQuoteFor(null); if(qid) navigate('#/o/Quote/'+qid); },
          })}
      {reviseQuoteId && resolveComponent('RevisionModal')
        && React.createElement(resolveComponent('RevisionModal'), {
            sourceQuoteId: reviseQuoteId,
            onClose: ()=> setReviseQuoteId(null),
            onDone: (qid) => { setReviseQuoteId(null); if(qid) navigate('#/o/Quote/'+qid); },
          })}
      {addOfpForOpp && resolveComponent('AddOfpModal')
        && React.createElement(resolveComponent('AddOfpModal'), {
            oppId: addOfpForOpp,
            onClose: ()=> setAddOfpForOpp(null),
            onAdded: ()=> setAddOfpForOpp(null),
          })}
      {pdfOpen && resolveComponent('PdfPreviewModal')
        && React.createElement(resolveComponent('PdfPreviewModal'), {
            quoteId: id,
            onClose: ()=> setPdfOpen(false),
          })}
      {editBomLineId && resolveComponent('NewFloorPlanProductModal')
        && React.createElement(resolveComponent('NewFloorPlanProductModal'), {
            params: { editLineId: editBomLineId },
            onClose: ()=> setEditBomLineId(null),
            onCreated: ()=> setEditBomLineId(null),
          })}
      {spawnWorkOrdersFor && resolveComponent('SpawnWorkOrdersModal')
        && React.createElement(resolveComponent('SpawnWorkOrdersModal'), {
            projectId: spawnWorkOrdersFor,
            onClose: ()=> setSpawnWorkOrdersFor(null),
            onDone:  ()=> setSpawnWorkOrdersFor(null),
          })}
      {newPermitForWo && resolveComponent('NewPermitFromWO')
        && React.createElement(resolveComponent('NewPermitFromWO'), {
            workOrderId: newPermitForWo,
            onClose:   ()=> setNewPermitForWo(null),
            onCreated: ()=> setNewPermitForWo(null),
          })}
      {candidatesForSA && resolveComponent('CandidatesModal')
        && React.createElement(resolveComponent('CandidatesModal'), {
            appointmentId: candidatesForSA,
            onClose:  () => setCandidatesForSA(null),
            onBooked: () => setCandidatesForSA(null),
          })}
      {coverSheetForSA && resolveComponent('CoverSheetFlow')
        && React.createElement(resolveComponent('CoverSheetFlow'), {
            appointmentId: coverSheetForSA,
            onClose: () => setCoverSheetForSA(null),
          })}
      {bookingForSA && resolveComponent('BookAppointmentModal')
        && React.createElement(resolveComponent('BookAppointmentModal'), {
            appointmentId: bookingForSA.saId,
            onClose:  () => setBookingForSA(null),
            onBooked: () => setBookingForSA(null),
          })}
      {caseToWoFor && resolveComponent('CaseToWorkOrderFlow')
        && React.createElement(resolveComponent('CaseToWorkOrderFlow'), {
            caseId: caseToWoFor,
            onClose: () => setCaseToWoFor(null),
            onCreated: (woId) => {
              setCaseToWoFor(null);
              if(woId) navigate('#/o/WorkOrder/'+woId);
            },
          })}
      {caseToOppFor && resolveComponent('CaseToOpportunityFlow')
        && React.createElement(resolveComponent('CaseToOpportunityFlow'), {
            caseId: caseToOppFor,
            onClose: () => setCaseToOppFor(null),
            onCreated: (oppId) => {
              setCaseToOppFor(null);
              if(oppId) navigate('#/o/Opportunity/'+oppId);
            },
          })}
      {newWoForOpp && resolveComponent('NewWorkOrderFromOpp')
        && React.createElement(resolveComponent('NewWorkOrderFromOpp'), {
            oppId: newWoForOpp,
            onClose: () => setNewWoForOpp(null),
            onCreated: (woId) => {
              setNewWoForOpp(null);
              if(woId) navigate('#/o/WorkOrder/'+woId);
            },
          })}
      {awFlowForAsset && resolveComponent('AssetWarrantyFlow')
        && React.createElement(resolveComponent('AssetWarrantyFlow'), {
            id: awFlowForAsset, sobj: 'Asset',
            onClose: () => setAwFlowForAsset(null),
          })}
      {newSaForWo && resolveComponent('ScheduleAppointmentFromWO')
        && React.createElement(resolveComponent('ScheduleAppointmentFromWO'), {
            workOrderId: newSaForWo,
            onClose: () => setNewSaForWo(null),
            onCreated: (saId) => {
              setNewSaForWo(null);
              if(saId) navigate('#/o/ServiceAppointment/'+saId);
            },
          })}
      {goBackForWo && resolveComponent('CreateGoBackWorkOrder')
        && React.createElement(resolveComponent('CreateGoBackWorkOrder'), {
            workOrderId: goBackForWo,
            onClose: () => setGoBackForWo(null),
            onCreated: (woId) => {
              setGoBackForWo(null);
              if(woId) navigate('#/o/WorkOrder/'+woId);
            },
          })}
      {invoiceForWo && resolveComponent('FormTitanModal')
        && React.createElement(resolveComponent('FormTitanModal'), {
            id: invoiceForWo, mode: 'goBackInvoice',
            onClose: () => setInvoiceForWo(null),
          })}
      {markReplacedForAsset && resolveComponent('MarkAssetReplaced')
        && React.createElement(resolveComponent('MarkAssetReplaced'), {
            id: markReplacedForAsset, sobj: 'Asset',
            onClose: () => setMarkReplacedForAsset(null),
          })}
      {addProductsForOpp && resolveComponent('AddProductsToOpp')
        && React.createElement(resolveComponent('AddProductsToOpp'), {
            oppId: addProductsForOpp,
            onClose: () => setAddProductsForOpp(null),
            onCreated: () => setAddProductsForOpp(null),
          })}
      {convertWoliFor && resolveComponent('ConvertWoliToAsset')
        && React.createElement(resolveComponent('ConvertWoliToAsset'), {
            woliId: convertWoliFor,
            onClose:   () => setConvertWoliFor(null),
            onCreated: () => setConvertWoliFor(null),
          })}
      {addRequiredProductsForSa && resolveComponent('AddRequiredProductsFlow')
        && React.createElement(resolveComponent('AddRequiredProductsFlow'), {
            saId: addRequiredProductsForSa,
            onClose:   () => setAddRequiredProductsForSa(null),
            onCreated: () => setAddRequiredProductsForSa(null),
          })}
      {newWoliForWo && resolveComponent('NewWorkOrderLineItem')
        && React.createElement(resolveComponent('NewWorkOrderLineItem'), {
            workOrderId: newWoliForWo,
            onClose:   () => setNewWoliForWo(null),
            onCreated: () => setNewWoliForWo(null),
          })}
      {syncQuoteFor && resolveComponent('SyncQuoteToOpp')
        && React.createElement(resolveComponent('SyncQuoteToOpp'), {
            quoteId: syncQuoteFor.quoteId,
            mode:    syncQuoteFor.mode,
            onClose: () => setSyncQuoteFor(null),
            onDone:  () => setSyncQuoteFor(null),
          })}
      {changeOrderForWo && resolveComponent('ChangeOrderDesktopFlow')
        && React.createElement(resolveComponent('ChangeOrderDesktopFlow'), {
            woId:    changeOrderForWo,
            onClose: () => setChangeOrderForWo(null),
          })}
      {syncChangeOrderFor && resolveComponent('SyncChangeOrderToWO')
        && React.createElement(resolveComponent('SyncChangeOrderToWO'), {
            oppId:   syncChangeOrderFor,
            onClose: () => setSyncChangeOrderFor(null),
          })}
      {editTarget && (
        <EditRecordModal
          sobj={editTarget.sobj}
          id={editTarget.id}
          fields={editTarget.fields}
          title={editTarget.title}
          onClose={()=> setEditTarget(null)}
          onSaved={()=>{
            // Slice I: declarative Formula/Rollup fields (QLI.TotalPrice,
            // Quote.Subtotal, Quote.GrandTotal) recompute automatically
            // via rollup.js — no post-save hook needed here.
            setEditTarget(null);
          }}
        />
      )}
      {/* newTarget (NewRecordModal) now lives in App() — no local render needed */}
    </>
  );
}

/* ---------- App ---------- */
function App(){
  const route = useRoute();
  useOrg();
  const store = useConsoleStore();
  const bgHashRef = useRef('#/one/');
  const [newOverlay, setNewOverlay] = useState(null);
  const [customerIntakeOpen, setCustomerIntakeOpen] = useState(false);
  // App-level edit target — driven by window.__POC__.openEdit({sobj,id,fields}).
  // Lets surfaces that don't get customActions (SectionGrid inline-edit
  // pencil for compound fields, list-view row caret, etc.) request a
  // focused Edit modal anywhere in the app.
  const [appEditTarget, setAppEditTarget] = useState(null);
  const [appNewTarget, setAppNewTarget]   = useState(null); // hoisted from WiredRecordPage so __openNewRecord works on all pages
  const [qaOpen, setQaOpen] = useState(false); // @poc-only — Demo Controls "Run QA Tests" panel (runtime QATestPanel)

  // Initialize ActiveAppStore once at mount. MANIFEST() is guaranteed
  // populated by this point (index.html's boot block awaited it before
  // evaluating any JSX), so the store sees the right defaults.
  useEffect(() => { ActiveAppStore.init(); }, []);

  // Expose Customer Intake opener globally so the CSR home page button
  // (and any other surface that doesn't get customActions) can launch it.
  // Same shape for openEdit — see appEditTarget above.
  useEffect(() => {
    window.__POC__ = window.__POC__ || {};
    window.__POC__.openCustomerIntake = () => setCustomerIntakeOpen(true);
    window.__POC__.openQA = () => setQaOpen(true); // @poc-only QA test runner panel
    window.__POC__.openEdit = (target) => {
      if (target && target.sobj && target.id) setAppEditTarget(target);
    };
    // Global new-record bridge — hoisted to App so it works on ALL pages,
    // not just when WiredRecordPage is mounted.
    window.__openNewRecord  = ({sobj, defaults, onCreated}) =>
      setAppNewTarget({ sobj, defaults: defaults || {}, onCreated });
    window.__closeNewRecord = () => setAppNewTarget(null);
    // @poc-only: automated-QA / regression bridge. Exposes navigation + the
    // component resolver, and a `qa` flag (?qa in the URL) that test harnesses
    // read to skip simulated Screen-Flow loader delays. Lets headless tests
    // (and Claude-driven QA) drive setup -> action -> assert via window.__POC__
    // with no screenshots. NOT a Salesforce equivalent — the converter skips it.
    try {
      window.__POC__.qa = new URLSearchParams(location.search).has('qa');
      window.__POC__.navigate = (hash) => navigate(hash);
      window.__POC__.resolveComponent = (name) => resolveComponent(name);
    } catch (e) { /* non-fatal: QA bridge is best-effort */ }
    return () => {
      if (window.__POC__) {
        delete window.__POC__.openCustomerIntake;
        delete window.__POC__.openQA;
        delete window.__POC__.openEdit;
      }
    };
  }, []);

  // T3.4 — wrap ORG() so validation errors surface via the overlay.
  // Idempotent; safe to call on every render.
  useEffect(() => {
    _wrapOrgForValidationOverlay();
  }, []);

  // Track last non-overlay route so modals can navigate back on cancel.
  if(route.type !== 'new'){
    if(route.type === 'record') bgHashRef.current = '#/o/'+route.sobj+'/'+route.id;
    else if(route.type === 'list') bgHashRef.current = '#/l/'+route.sobj;
    else if(route.type === 'custom') bgHashRef.current = '#/c/'+route.name;
    else bgHashRef.current = '#/one/';
  }
  const effectiveRoute = route.type === 'new' ? (parseHash(bgHashRef.current) || {type:'home'}) : route;

  // Feed every real route change into the ConsoleStore. This runs the
  // global dedupe + creation rule — it's how records land as new
  // workspace tabs, new subtabs, or just focus an existing tab.
  useEffect(() => {
    if(route.type === 'new') return;
    ConsoleStore.applyRoute(route);
  }, [route.type, route.sobj, route.id, route.viewId]);

  // Dispatch #/n/<sobj> overlays.
  // Standard-button default: a bare "New" (list view / related list) opens the
  // generic NewRecordModal. A registered New<sobj>Modal no longer implicitly
  // hijacks the standard New button — a bespoke create modal is used ONLY when
  // an explicitly-authored action opts in via ?modal= :
  //   ?modal=custom (or 1) → use New<sobj>Modal
  //   ?modal=<Name>        → use the named component
  useEffect(()=>{
    if(route.type !== 'new') { setNewOverlay(null); return; }
    const params = route.params || {};
    let name = null;
    if(params.modal){
      name = (params.modal === '1' || params.modal === 'custom')
        ? ('New'+route.sobj+'Modal')
        : params.modal;
    }
    setNewOverlay({sobj: route.sobj, params, name});
  },[route]);

  const contextFor = effectiveRoute.type === 'record'
    ? {sobj: effectiveRoute.sobj, id: effectiveRoute.id}
    : null;

  // Subtab bar inflates the chrome by 32px — signal that to .ws so
  // its height calc accounts for it.
  const hasSubtabBar = store.activeWsId !== 'nav' && (store.subtabs[store.activeWsId] || []).length > 0;

  const closeOverlay = () => {
    if(parseHash().type === 'new') navigate(bgHashRef.current);
  };

  // Resolve persona-routed home component from manifest.homePages.
  // Maps current user's Profile.Name -> registered component name.
  const resolveHomeComponent = () => {
    const m = MANIFEST() || {};
    const homePages = m.homePages || {};
    const me = ORG().get('User', m.defaults?.activeUserId);
    const profile = me?.ProfileId ? ORG().get('Profile', me.ProfileId) : null;
    const profileName = profile?.Name;
    let componentName = homePages[profileName] || homePages._default;
    // Final fallback: built-in SalesHomePage in this file.
    if(!componentName) return <SalesHomePage/>;
    const Comp = resolveComponent(componentName);
    if(!Comp){
      console.warn('home page component not registered:', componentName, '— falling back to SalesHomePage');
      return <SalesHomePage/>;
    }
    return <Comp/>;
  };

  const main = (()=>{
    const r = effectiveRoute;
    if(r.type === 'home') return resolveHomeComponent();
    if(r.type === 'list') return <ListViewPage sobj={r.sobj} viewId={r.viewId}/>;
    if(r.type === 'relatedlist') return <RelatedListViewPage parentSobj={r.parentSobj} parentId={r.parentId} childSobj={r.childSobj} relationship={r.relationship}/>;
    if(r.type === 'record'){
      if(LAYOUTS()[r.sobj]){
        return <WiredRecordPage sobj={r.sobj} id={r.id}/>;
      }
      return <GenericRecordPage sobj={r.sobj} id={r.id}/>;
    }
    if(r.type === 'custom'){
      const Comp = resolveComponent(r.name);
      if(!Comp){
        return (
          <div style={{padding:32, color:'#706e6b'}}>
            <h2 style={{margin:'0 0 12px 0', color:'#16325c'}}>Custom page not registered</h2>
            <div>Component <code>{r.name}</code> is not declared in the engagement's
              <code> manifest.json.components</code>.</div>
          </div>
        );
      }
      return <Comp params={r.params}/>;
    }
    return resolveHomeComponent();
  })();

  // Right rail: prefer the engagement-registered ActivitiesPanel
  // (standard 2:1 chrome with composer + timeline). Falls back to the
  // built-in RightSidebar if no engagement component is registered.
  const RightRail = resolveComponent('ActivitiesPanel') || RightSidebar;

  // Custom-page routes (Field Service Dispatch, etc.) want the full
  // viewport width — they have their own panes and don't benefit from the
  // Activities right rail. Hide the rail and collapse the .ws grid to a
  // single column for those routes only.
  const isCustomRoute = effectiveRoute.type === 'custom';
  // List views and scoped related-list "View All" pages have no record context,
  // so the Activities right rail would just render the fallback/home panel.
  // Treat them like custom pages: full-width, no rail. [Jun-13]
  const isFullWidth = isCustomRoute || effectiveRoute.type === 'list' || effectiveRoute.type === 'relatedlist';

  // T8.L Item B + C — Viewport-aware root render. When viewport='mobile',
  // replace the desktop workspace grid with the engagement's mobile app
  // component wrapped in MobileShell. The bell + viewport toggle in
  // GlobalHeader stay visible (per Item B design); the omnisearch,
  // launcher, app badge, help icon, ConsoleNav, and right rail hide via
  // body.vp-mobile CSS rules in index.html.
  const viewport = useViewport();
  const isMobile = viewport === 'mobile';
  // Resolve the engagement-registered mobile app component (if any).
  // For wesbobs this is FieldServiceMobileApp (Item D). Engagements that
  // haven't shipped a mobile app fall back to a friendly stub.
  const MobileAppComp = isMobile ? resolveComponent('FieldServiceMobileApp') : null;

  return (
    <div>
      <GlobalHeader/>
      {!isMobile && <ConsoleNav/>}
      {!isMobile && <CustomizeTabModal/>}
      {isMobile ? (
        // Mobile body slot. The engagement's mobile app is responsible
        // for wrapping itself in <MobileShell>; if it doesn't (or isn't
        // registered yet), render a placeholder inside the shell so the
        // chrome still shows.
        MobileAppComp ? (
          <MobileAppComp routeRecordId={effectiveRoute.type === 'record' ? effectiveRoute.id : null}
                         routeSobj={effectiveRoute.type === 'record' ? effectiveRoute.sobj : null} />
        ) : (
          <MobileShell>
            <div style={{padding:32, color:'#706e6b', fontSize:13, textAlign:'center'}}>
              This engagement doesn't ship a <code>FieldServiceMobileApp</code> component yet.
              Register one in <code>manifest.json → components</code> to wire the mobile experience.
            </div>
          </MobileShell>
        )
      ) : (
        <div className={'ws '+(hasSubtabBar?'has-subtabs':'')+(isFullWidth?' ws-full':'')}
             style={isFullWidth?{gridTemplateColumns:'1fr'}:undefined}>
          <div className="ws-main">{main}</div>
          {!isFullWidth && <RightRail context={contextFor}/>}
        </div>
      )}
      <ToastContainer/>
      <ValidationErrorOverlay/>
      {newOverlay && newOverlay.name && resolveComponent(newOverlay.name) &&
        React.createElement(resolveComponent(newOverlay.name), {
          params: newOverlay.params,
          onClose: closeOverlay,
          onCreated: (id) => {
            closeOverlay();
            if(id) navigate('#/o/'+newOverlay.sobj+'/'+id);
          },
        })}
      {newOverlay && !(newOverlay.name && resolveComponent(newOverlay.name)) && (
        // M.0.2: bespoke component missing → fall back to the generic
        // NewRecordModal. Any URL params come through as launch-context
        // defaults (e.g. #/n/Quote?OpportunityId=006...).
        <NewRecordModal
          sobj={newOverlay.sobj}
          defaults={newOverlay.params || {}}
          onClose={closeOverlay}
          onCreated={(id) => {
            closeOverlay();
            if(id) navigate('#/o/'+newOverlay.sobj+'/'+id);
          }}
        />
      )}
      {customerIntakeOpen && resolveComponent('CustomerIntakeFlow')
        && React.createElement(resolveComponent('CustomerIntakeFlow'), {
            onClose: () => setCustomerIntakeOpen(false),
            onCreated: (sobj, recordId) => {
              setCustomerIntakeOpen(false);
              if(recordId) navigate('#/o/'+sobj+'/'+recordId);
            },
          })}
      {/* @poc-only — QA test runner panel (Demo Controls → Run QA Tests). The
          runtime QATestPanel hides itself while a suite runs so UI-driven tests
          can drive the page. Suites come from engagements/<slug>/qa/. */}
      {qaOpen && resolveComponent('QATestPanel')
        && React.createElement(resolveComponent('QATestPanel'), { onClose: () => setQaOpen(false) })}
      {/* App-level Edit modal — driven by window.__POC__.openEdit({sobj,id,fields}).
          Used by surfaces that don't get customActions (SectionGrid
          Address inline-edit pencil, etc.). */}
      {appEditTarget && (
        <EditRecordModal
          sobj={appEditTarget.sobj}
          id={appEditTarget.id}
          fields={appEditTarget.fields}
          title={appEditTarget.title}
          onClose={() => setAppEditTarget(null)}
          onSaved={() => setAppEditTarget(null)}
        />
      )}
      {/* App-level NewRecordModal — driven by window.__openNewRecord({sobj,defaults,onCreated}).
          Hoisted from WiredRecordPage so the bridge works on every page (home, mobile, etc.). */}
      {appNewTarget && (
        <NewRecordModal
          sobj={appNewTarget.sobj}
          defaults={appNewTarget.defaults}
          onClose={() => setAppNewTarget(null)}
          onCreated={(newId) => {
            const cb = appNewTarget.onCreated;
            setAppNewTarget(null);
            cb?.(newId);
          }}
        />
      )}
    </div>
  );
}

// N.8 — Hydrate persisted tab layout before the first render so the user
// lands on the same workspace + subtab set they left with. seedVersion
// is baked into the storage key, so any schema/seed bump naturally
// invalidates stale tabs. Org reset (Demo Controls "Reset Database" or
// the ?reset=all URL hook) clears persisted tabs via the subscription
// wired inside hydrate().
try {
  ConsoleStore.hydrate({
    slug: window.__POC__.manifest.slug,
    seedVersion: window.__POC__.manifest.seedVersion || 1,
    org: window.__POC__.org,
  });
} catch(err) { console.warn('ConsoleStore.hydrate failed — continuing with fresh tab state', err); }

ReactDOM.createRoot(document.getElementById('root')).render(<App/>);
