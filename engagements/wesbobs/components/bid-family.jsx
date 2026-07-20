// bid-family.jsx — object-family config + save-on-Save edit session for the Bid
// Plan Editor (FloorPlanBid / BidPlanEditor). Lets the SAME editor drive either the
// Opportunity Floor Plan family or the Work Order Floor Plan family, and buffers all
// child edits until Save.
//
// WHY: the editor writes systems/options to the DB live today. For WOFP that would
// churn WOLIs on every keystroke (the WOFP afterUpdate trigger regenerates WOLIs).
// The edit session (a) suppresses that regen while the editor is open, and (b) gives
// Cancel a clean rollback — without rewriting the editor's ~19 option handlers.

/* ─── Object-family maps ──────────────────────────────────────────────────────
   The two families are field-for-field parallel; only the object API names and the
   parent-lookup field names differ. Everything else in the editor is identical. */
const BID_FAMILIES = {
  Opportunity_Floor_Plan__c: {
    isWofp: false,
    planObj: 'Opportunity_Floor_Plan__c',
    systemObj: 'Opp_FP_System__c',
    systemOptionObj: 'Opp_FP_System_Option__c',
    projectOptionObj: 'Opp_FP_Project_Option__c',
    sysParent: 'Opportunity_Floor_Plan__c',      // Opp_FP_System__c → plan
    sysOptParent: 'Opp_FP_System__c',            // Opp_FP_System_Option__c → system
    sysOptPlan: 'Opportunity_Floor_Plan__c',     // Opp_FP_System_Option__c → plan (denormalized)
    ploParent: 'Opportunity_Floor_Plan__c',      // Opp_FP_Project_Option__c → plan
  },
  WorkOrder_Floor_Plan__c: {
    isWofp: true,
    planObj: 'WorkOrder_Floor_Plan__c',
    systemObj: 'WO_FP_System__c',
    systemOptionObj: 'WO_FP_System_Option__c',
    projectOptionObj: 'WO_FP_Project_Option__c',
    sysParent: 'WorkOrder_Floor_Plan__c',
    sysOptParent: 'WO_FP_System__c',
    sysOptPlan: 'WorkOrder_Floor_Plan__c',
    ploParent: 'WorkOrder_Floor_Plan__c',
  },
  // The master Floor Plan template family. Present so the FP editor reaches full parity
  // with OFP/WOFP (zones + location resolve to the Floor_Plan_* children). Template edits
  // write directly (the FP editor already writes project options immediately, not staged).
  Floor_Plan__c: {
    isWofp: false,
    isTemplate: true,
    planObj: 'Floor_Plan__c',
    systemObj: 'Floor_Plan_System__c',
    systemOptionObj: 'Floor_Plan_System_Option__c',
    projectOptionObj: 'Floor_Plan_Project_Option__c',
    sysParent: 'Floor_Plan__c',
    sysOptParent: 'Floor_Plan_System__c',
    sysOptPlan: 'Floor_Plan__c',
    ploParent: 'Floor_Plan__c',
  },
};

// Resolve a family from a plan object API name (defaults to the OFP family so every
// existing OFP call path is byte-identical when no family is threaded).
function bidFamilyFor(planSobj) {
  return BID_FAMILIES[planSobj] || BID_FAMILIES.Opportunity_Floor_Plan__c;
}

/* ─── Edit session ────────────────────────────────────────────────────────────
   begin()   — snapshot the plan subtree (plan record + systems + system-options +
               project-options) and mark the plan "edit-active" so the WOFP regen
               trigger stands down while the user edits.
   commit()  — clear the flag and (WOFP only) run gate → regenerate WOLIs ONCE from
               the now-final WOFP. OFP has no WOLI regen, so commit is just a flag clear.
   rollback()— restore the snapshot exactly (revert field edits, delete rows created
               during the session, re-create rows deleted during it, with original Ids)
               then clear the flag. Used by Cancel / discard-unsaved.
   The global window.__BID_EDIT_ACTIVE__ holds the plan Id currently being edited. */
function makeBidEditSession(planSobj, planId) {
  const fam = bidFamilyFor(planSobj);
  const org = () => window.__POC__.org;

  const _sysOf = () => org().list(fam.systemObj, s => s[fam.sysParent] === planId) || [];
  const _sysOptOf = (sysIds) => org().list(fam.systemOptionObj, o => sysIds.indexOf(o[fam.sysOptParent]) !== -1) || [];
  const _ploOf = () => org().list(fam.projectOptionObj, p => p[fam.ploParent] === planId) || [];

  let snap = null;

  function snapshot() {
    const systems = _sysOf();
    const sysIds = systems.map(s => s.Id);
    return {
      plan: { ...(org().get(fam.planObj, planId) || {}) },
      systems: systems.map(r => ({ ...r })),
      sysOpts: _sysOptOf(sysIds).map(r => ({ ...r })),
      plos: _ploOf().map(r => ({ ...r })),
    };
  }

  // Reconcile a live collection back to a snapshot array (by Id): update survivors,
  // delete rows that appeared during the session, re-create rows deleted during it.
  function reconcile(obj, snapRows, liveRows) {
    const snapById = {}; snapRows.forEach(r => { snapById[r.Id] = r; });
    const liveById = {}; liveRows.forEach(r => { liveById[r.Id] = r; });
    liveRows.forEach(r => { if (!snapById[r.Id]) org().delete(obj, r.Id); });      // created during session → drop
    snapRows.forEach(r => {
      if (liveById[r.Id]) org().update(obj, r.Id, r);                              // survivor → restore fields
      else org().create(obj, r);                                                   // deleted during session → re-create (Id preserved)
    });
  }

  return {
    fam,
    planId,
    begin() { snap = snapshot(); window.__BID_EDIT_ACTIVE__ = planId; },
    // Discard the snapshot + flag without reverting (used after a successful commit).
    finish() { snap = null; if (window.__BID_EDIT_ACTIVE__ === planId) window.__BID_EDIT_ACTIVE__ = null; },
    commit() {
      if (window.__BID_EDIT_ACTIVE__ === planId) window.__BID_EDIT_ACTIVE__ = null;
      snap = null;
      // WOFP: fire the WOLI regen once, now that the plan is final (respects the gate).
      if (fam.isWofp && window.__WOFP__) {
        const wofp = org().get(fam.planObj, planId);
        if (wofp && wofp.Work_Order__c) {
          const reason = window.__WOFP__.gateReason(wofp.Work_Order__c);
          if (!reason) window.__WOFP__.regenWolis(wofp.Work_Order__c, planId);
        }
      }
    },
    rollback() {
      if (snap) {
        const systems = _sysOf();
        const snapSysIds = snap.systems.map(s => s.Id);
        const curSysIds = systems.map(s => s.Id);
        const allSysIds = Array.from(new Set(snapSysIds.concat(curSysIds)));
        org().update(fam.planObj, planId, snap.plan);                              // restore plan scalars
        reconcile(fam.systemObj, snap.systems, systems);
        reconcile(fam.systemOptionObj, snap.sysOpts, _sysOptOf(allSysIds));
        reconcile(fam.projectOptionObj, snap.plos, _ploOf());
      }
      snap = null;
      if (window.__BID_EDIT_ACTIVE__ === planId) window.__BID_EDIT_ACTIVE__ = null;
    },
  };
}

// True while a Bid editor session is open on this plan — the WOFP regen trigger uses
// this to defer regeneration until the editor commits on Save.
function bidEditActive(planId) {
  return window.__BID_EDIT_ACTIVE__ != null && (planId === undefined || window.__BID_EDIT_ACTIVE__ === planId);
}

if (typeof window !== 'undefined') {
  window.BID_FAMILIES = BID_FAMILIES;
  window.bidFamilyFor = bidFamilyFor;
  window.makeBidEditSession = makeBidEditSession;
  window.bidEditActive = bidEditActive;
}
