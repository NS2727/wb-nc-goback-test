/* ============================================================
   T8.L round 7 — Viewport store + MobileShell primitive

   Provides the phone-outline form factor for engagements that
   ship a distinct mobile UI. Engagement-agnostic — knows nothing
   about FSL, Salesforce, or any specific content. Just chrome.

   Boot order: this file is concatenated AFTER renderers.jsx (so
   React hooks are available via the destructure at the top of
   renderers.jsx) and BEFORE engagement components / app.jsx
   (so the components can reference MobileShell).

   The synchronous body-class boot happens in index.html's inline
   <script> at top-of-body — see "T8.L Item B — Viewport hydration".
   That sets `body.vp-mobile` BEFORE React's first paint to kill
   the flash-of-wrong-viewport. This file picks up the resolved
   mode from `window.__POC_VIEWPORT_BOOT` on first read.

   Per-viewport tab-state isolation:
     ConsoleStore in app.jsx splits its tab/route stack per
     viewport so opening a record in mobile mode does NOT add a
     desktop pinned tab and vice versa. The viewport store here
     is just the toggle; the per-viewport state lives in
     ConsoleStore. See app.jsx for that wiring.
   ============================================================ */

/* ---------- Viewport store ---------- */

const VIEWPORT_LS_KEY = 'poccloud.viewport';
const VIEWPORT_SUBSCRIBERS = new Set();
let CURRENT_VIEWPORT = (function(){
  try {
    if (window.__POC_VIEWPORT_BOOT) return window.__POC_VIEWPORT_BOOT;
    // Per-window: sessionStorage so two windows can independently be mobile vs
    // desktop (survives reload in the same tab; not shared across windows). [Jun-13]
    const ls = window.sessionStorage.getItem(VIEWPORT_LS_KEY);
    return ls === 'mobile' ? 'mobile' : 'desktop';
  } catch(_) {
    return 'desktop';
  }
})();

function getViewport(){ return CURRENT_VIEWPORT; }

function setViewport(mode){
  if (mode !== 'desktop' && mode !== 'mobile') return;
  if (mode === CURRENT_VIEWPORT) return;
  CURRENT_VIEWPORT = mode;
  try { window.sessionStorage.setItem(VIEWPORT_LS_KEY, mode); } catch(_) {}
  // Update URL ?mobile=1 / strip it so refresh + share-link both work
  try {
    const u = new URL(window.location.href);
    if (mode === 'mobile') u.searchParams.set('mobile', '1');
    else u.searchParams.delete('mobile');
    window.history.replaceState({}, '', u.toString());
  } catch(_) {}
  // Update body class
  try {
    document.documentElement.classList.toggle('vp-mobile', mode === 'mobile');
    document.documentElement.classList.toggle('vp-desktop', mode === 'desktop');
    document.body.classList.toggle('vp-mobile', mode === 'mobile');
    document.body.classList.toggle('vp-desktop', mode === 'desktop');
  } catch(_) {}
  // Notify subscribers
  VIEWPORT_SUBSCRIBERS.forEach(fn => { try { fn(mode); } catch(e){ console.error(e); } });
  // Fire DOM event so non-React listeners can react too
  try { window.dispatchEvent(new CustomEvent('poccloud:viewport-changed', { detail: mode })); } catch(_) {}
}

function subscribeViewport(fn){
  VIEWPORT_SUBSCRIBERS.add(fn);
  return () => VIEWPORT_SUBSCRIBERS.delete(fn);
}

function useViewport(){
  const [, force] = useState(0);
  useEffect(() => {
    const unsub = subscribeViewport(() => force(n => n + 1));
    return unsub;
  }, []);
  return CURRENT_VIEWPORT;
}

// Make accessible to engagement components.
try {
  window.POC_VIEWPORT = {
    get:       getViewport,
    set:       setViewport,
    subscribe: subscribeViewport,
  };
} catch(_) {}

/* ---------- MobileShell component ---------- */

/**
 * MobileShell renders the phone-outline chrome around any mobile
 * content. The shell handles:
 *
 *   - Outer device frame (rounded corners, bezel, drop shadow).
 *     Collapses to fullscreen on narrow actual viewports.
 *   - Status bar (top ~32px) with fixed time + signal/wifi/battery
 *     glyphs. Fixed time for demo stability — see Open Question §4
 *     for the liveClock option (future).
 *   - Body slot: engagement content scrolls inside, status bar +
 *     bottom-nav stay sticky.
 *   - Bottom-nav slot: the engagement supplies its own nav. Shell
 *     handles the fixed-bottom positioning + safe-area padding.
 *   - Home indicator pill (CSS pseudo-element).
 *
 * Props:
 *   - statusBarTime  : string  — text shown on the left of the status bar
 *                                (default: "12:39", matching screenshots)
 *   - statusBarStyle : object  — CSS overrides for the status bar (color/bg)
 *   - statusBarRight : ReactNode — replaces the default glyphs (clock/wifi/battery)
 *   - bottomNav      : ReactNode — content for the bottom-nav slot
 *   - children       : ReactNode — body content
 *
 * Engagements that need a distinct shell variant can register their
 * own wrapper, but should prefer composing inside MobileShell rather
 * than replacing it — that's how future capabilities (pull-to-refresh,
 * native modal sheets, swipe gestures) get inherited automatically.
 *
 * @salesforce-equivalent: LWC (mobile-shell)
 */
function MobileShell({ statusBarTime, statusBarStyle, statusBarRight, bottomNav, children }) {
  const time = statusBarTime || '12:39';
  return (
    <div className="ms-stage" style={{position:'relative'}}>
      {/* Pull-to-refresh analog: re-pull page data from storage (same as the
          desktop "Refresh Tab"). Lives in the blackspace top-right. [Jun-13] */}
      <button title="Refresh page data"
        onClick={()=>{ try { ORG().reloadFromStorage(); } catch(_){} try { pushToast({ msg:'Refreshed.', kind:'info' }); } catch(_){} }}
        style={{position:'absolute', top:28, right:28, width:38, height:38, borderRadius:'50%', background:'rgba(255,255,255,.08)', border:'1px solid rgba(255,255,255,.22)', color:'#fff', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', zIndex:5}}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>
      </button>
      <div className="ms-frame">
        <div className="ms-statusbar" style={statusBarStyle || {}}>
          <span>{time}</span>
          <span className="ms-sb-glyphs">
            {statusBarRight || (
              <Fragment>
                <span title="signal">●●●</span>
                <span title="wifi">⌬</span>
                <span title="battery">92%</span>
              </Fragment>
            )}
          </span>
        </div>
        <div className="ms-body">
          {children}
        </div>
        {bottomNav && (
          <div className="ms-bottomnav">{bottomNav}</div>
        )}
      </div>
    </div>
  );
}

// Make MobileShell accessible to engagement components without
// requiring an import (the runtime uses concat-then-eval, not modules).
try {
  window.MobileShell = MobileShell;
} catch(_) {}
