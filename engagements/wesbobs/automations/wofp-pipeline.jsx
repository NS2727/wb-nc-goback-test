// @apex-equivalent: WorkOrderFloorPlanService (stamp + WOLI regeneration + gating)
// @invoked-from: WorkOrder after-insert/after-update (Opportunity_Floor_Plan__c),
//                WorkOrder_Floor_Plan__c after-insert/after-update (editor Save)
//
// WOFP pipeline — Work Order Floor Plan is a per-WO, editable SNAPSHOT of the
// Opportunity Floor Plan. It is the single source the WOLIs are generated from.
//
// ── Why one file / direct regen (NOT three chained triggers) ──────────────────
// The POC trigger engine is AFTER-ONLY and does NOT cascade: DML performed inside
// a handler is suppressed by the engine's `batchActive` re-entrance guard, so a
// WOFP created inside the WorkOrder handler will NOT fire WOFP-afterInsert. We
// therefore cannot chain WorkOrder → WOFP → WOLI across separate triggers. Instead:
//
//   • WorkOrder afterInsert (OFP present)     → stamp WOFP + regen WOLIs (direct).
//   • WorkOrder afterUpdate (OFP changed)     → GATE; if blocked, revert the OFP
//                                               field; else delete old WOFP,
//                                               re-stamp from the new OFP, regen.
//   • WOFP afterInsert/afterUpdate (editor)   → GATE; regen WOLIs from the WOFP.
//     (The stamp-path WOFP writes are suppressed, so this fires only for genuine
//      top-level WOFP edits — e.g. the per-lot editor Save — no double-regen.)
//
// ── Gating (locked 7/01) ──────────────────────────────────────────────────────
// If ANY WOLI on the WO is 'Installed', the plan is LOCKED: block OFP re-assign
// (compensating revert — this engine has no before-hooks to veto) and skip regen.
// Regeneration NEVER deletes a WOLI whose Status is started/owned (Installed,
// Requested parts-request, future 'Skill', or any in-flight status); it only
// rebuilds the fresh auto-generated asset lines (Is_Asset__c && Status 'New').
(function () {
  'use strict';

  // ── Tunables ────────────────────────────────────────────────────────────────
  // Bobby Q3 (open): should PENDING PART REQUESTS also *block* edits (not just be
  // preserved)? Locked answer #2 says preserve+regen (this default, false). Flip
  // to true to make a pending 'Requested' WOLI block OFP/WOFP change like Installed.
  var BLOCK_EDITS_WHEN_REQUESTS_PENDING = false;

  // Statuses that mean "field/back-office owns this line" — regeneration preserves
  // them (never deletes). 'Skill' doesn't exist in NC yet (Retail Is_Phantom analog,
  // PC-D3) but is listed defensively so the rule is correct the moment it lands.
  var PRESERVE_STATUSES = ['Installed', 'Requested', 'Skill', 'In Progress', 'On Hold',
    'Completed', 'Closed', 'Cannot Complete', 'Canceled', 'Removed', 'Substituted',
    'Returned', 'Added', 'Substituted'];

  // Audit / system fields never copied when snapshotting OFP → WOFP.
  var SYS_SKIP = { Id: 1, CreatedDate: 1, CreatedById: 1, LastModifiedDate: 1,
    LastModifiedById: 1, SystemModstamp: 1, OwnerId: 1 };

  function _toast(msg, kind) {
    try { if (typeof window !== 'undefined' && typeof window.pushToast === 'function') window.pushToast({ msg: msg, kind: kind || 'info' }); } catch (_) {}
  }

  // ── WOLI line-number generator (matches SpawnWorkOrdersModal._nextWoliNumber) ──
  function _nextWoliNumber(org) {
    var wolis = org.list('WorkOrderLineItem') || [];
    var max = 999;
    for (var i = 0; i < wolis.length; i++) {
      var n = parseInt((wolis[i].LineItemNumber || '').replace(/^WOLI-/, ''), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return 'WOLI-' + String(max + 1).padStart(4, '0');
  }

  // ── Copy every non-system, non-calculated field from a source record onto a new
  //    target record of `targetObjName`, letting explicit `overrides` win. Because
  //    the WOFP family mirrors the OFP family field-for-field (same apiNames), a
  //    by-name copy is faithful; the OFP-only parent (Opportunity__c) simply has no
  //    matching WOFP field and is dropped, while Work_Order__c / Source_… come from
  //    overrides. Formula / rollup / autoNumber target fields are skipped so the
  //    runtime recomputes them. ──────────────────────────────────────────────────
  function _copyFields(schema, targetObjName, source, overrides) {
    overrides = overrides || {};
    var def = (schema && schema.objects && schema.objects[targetObjName]) || {};
    var fields = def.fields || {};
    var data = {};
    Object.keys(fields).forEach(function (fn) {
      if (SYS_SKIP[fn]) return;
      if (Object.prototype.hasOwnProperty.call(overrides, fn)) return; // override wins
      var fd = fields[fn] || {};
      if (fd.calculated === true || fd.formula || fd.autoNumber === true) return;
      if (fd.type && /summary|rollup/i.test(fd.type)) return;
      if (source[fn] !== undefined && source[fn] !== null) data[fn] = source[fn];
    });
    Object.keys(overrides).forEach(function (k) { data[k] = overrides[k]; });
    return data;
  }

  // ── Delete the WO's existing WOFP snapshot(s) + all children (idempotent). ─────
  function _deleteWofpForWo(org, woId) {
    var wofps = org.list('WorkOrder_Floor_Plan__c', function (w) { return w.Work_Order__c === woId; }) || [];
    wofps.forEach(function (w) {
      (org.list('WO_FP_System_Option__c', function (o) { return o.WorkOrder_Floor_Plan__c === w.Id; }) || []).forEach(function (o) { org.delete('WO_FP_System_Option__c', o.Id); });
      (org.list('WO_FP_System__c', function (s) { return s.WorkOrder_Floor_Plan__c === w.Id; }) || []).forEach(function (s) { org.delete('WO_FP_System__c', s.Id); });
      (org.list('WO_FP_Project_Option__c', function (p) { return p.WorkOrder_Floor_Plan__c === w.Id; }) || []).forEach(function (p) { org.delete('WO_FP_Project_Option__c', p.Id); });
      org.delete('WorkOrder_Floor_Plan__c', w.Id);
    });
  }

  // ── Deep-copy the OFP family → a fresh WOFP snapshot bound to the WO. Returns the
  //    new WOFP id (or null if the WO carries no OFP / the OFP is missing). ────────
  function _stampWofp(org, schema, wo) {
    _deleteWofpForWo(org, wo.Id);                 // re-stamp is delete + rebuild (locked #5)
    var ofpId = wo.Opportunity_Floor_Plan__c;
    if (!ofpId) { org.update('WorkOrder', wo.Id, { Work_Order_Floor_Plan__c: null }); return null; }  // OFP cleared → no snapshot, clear the lookup
    var ofp = null; try { ofp = org.get('Opportunity_Floor_Plan__c', ofpId); } catch (_) {}
    if (!ofp) { org.update('WorkOrder', wo.Id, { Work_Order_Floor_Plan__c: null }); return null; }

    // WOFP record name is a derived identifier: WOFP-{work order number}-{plan identifier}
    // (e.g. WO-01004 + plan 1047bc → WOFP-01004-1047bc). Set on stamp; the editor
    // recomputes it on save so a plan-identifier rename renames the record.
    var _woNum = String(wo.WorkOrderNumber || '').replace(/^WO-/i, '');
    var _planId = ofp.Plan_Number__c || ofp.Name || '';
    var wofp = org.create('WorkOrder_Floor_Plan__c', _copyFields(schema, 'WorkOrder_Floor_Plan__c', ofp, {
      Work_Order__c: wo.Id,
      Source_Opportunity_Floor_Plan__c: ofp.Id,
      Floor_Plan__c: ofp.Floor_Plan__c || null,
      Name: 'WOFP-' + _woNum + '-' + _planId,
    }));

    var systems = org.list('Opp_FP_System__c', function (s) { return s.Opportunity_Floor_Plan__c === ofpId; }) || [];
    systems.forEach(function (sys) {
      var newSys = org.create('WO_FP_System__c', _copyFields(schema, 'WO_FP_System__c', sys, {
        WorkOrder_Floor_Plan__c: wofp.Id,
      }));
      (org.list('Opp_FP_System_Option__c', function (o) { return o.Opp_FP_System__c === sys.Id; }) || []).forEach(function (so) {
        org.create('WO_FP_System_Option__c', _copyFields(schema, 'WO_FP_System_Option__c', so, {
          WO_FP_System__c: newSys.Id,
          WorkOrder_Floor_Plan__c: wofp.Id,
        }));
      });
    });

    (org.list('Opp_FP_Project_Option__c', function (p) { return p.Opportunity_Floor_Plan__c === ofpId; }) || []).forEach(function (plo) {
      org.create('WO_FP_Project_Option__c', _copyFields(schema, 'WO_FP_Project_Option__c', plo, {
        WorkOrder_Floor_Plan__c: wofp.Id,
      }));
    });
    // FIX-1: stamp the WO's convenience lookup to the new WOFP (one per WO). Suppressed
    // from re-triggering by the engine's batchActive guard.
    org.update('WorkOrder', wo.Id, { Work_Order_Floor_Plan__c: wofp.Id });
    return wofp.Id;
  }

  // ── System → installed-component resolver (WOFP mirror of the spawner's, reading
  //    the WO_FP_System__c slot lookups). Returns [{productId, qty, role}]. The
  //    Is_Asset gate is applied by the caller. ────────────────────────────────────
  function _resolveSystemComponents(org, sys) {
    var out = [], seen = {};
    // T-retail: carry the honored per-slot Sale Price (snapshotted onto the WOFP system)
    // so WOLIs price off it when set. Only the five major-equipment slots have one.
    function _sale(f) { var raw = sys[f]; var v = Number(raw); return (raw == null || raw === '' || isNaN(v) || v <= 0) ? null : v; }
    function push(pid, qty, role, force, salePrice) {
      if (!pid) return;
      if (!force && seen[pid]) return;
      seen[pid] = 1;
      out.push({ productId: pid, qty: Number(qty) || 1, role: role, salePrice: (salePrice != null ? salePrice : null) });
    }
    // DUCTLESS: the equipment slot IS the outdoor unit and its honored price lives on
    // Equipment_Sale_Price__c (NOT Outdoor_Unit_Sale_Price__c, which is a ducted-only
    // component slot). Prefer it so the outdoor WOLI prices off the estimator's sale —
    // whichever push actually emits the outdoor product (dedup keeps only one).
    var _isDuctless = /Ductless/.test(sys.Equipment_Type__c || '');
    var _outdoorSale = _isDuctless
      ? (_sale('Equipment_Sale_Price__c') != null ? _sale('Equipment_Sale_Price__c') : _sale('Outdoor_Unit_Sale_Price__c'))
      : _sale('Outdoor_Unit_Sale_Price__c');
    push(sys.Outdoor_Unit_Product__c, 1, 'Outdoor Unit', false, _outdoorSale);
    push(sys.Air_Handler_Product__c, 1, 'Air Handler', false, _sale('Air_Handler_Sale_Price__c'));
    push(sys.Coil_Product__c, 1, 'Coil', false, _sale('Coil_Sale_Price__c'));
    push(sys.Furnace_Product__c, 1, 'Furnace', false, _sale('Furnace_Sale_Price__c'));
    push(sys.Strip_Heat_Product__c, 1, 'Strip Heat', false, _sale('Strip_Heat_Sale_Price__c'));
    [1, 2, 3, 4, 5].forEach(function (n) { push(sys['Head_' + n + '_Product__c'], 1, 'Indoor Head', true, _sale('Head_' + n + '_Sale_Price__c')); });
    push(sys.Thermostat_Product__c, 1, 'Thermostat');
    push(sys.Filter_Product__c, 1, 'Filter');
    if (sys.Equipment_Selection__c) {
      var comps = org.list('Bundle_Component__c', function (b) { return b.Bundle_Product__c === sys.Equipment_Selection__c; }) || [];
      if (comps.length) { if (out.length === 0) comps.forEach(function (b) { push(b.Component_Product__c, b.Quantity__c, b.Component_Role__c); }); }
      else { push(sys.Equipment_Selection__c, 1, 'Outdoor Unit', false, _isDuctless ? _outdoorSale : null); }
    }
    return out;
  }

  // ── Asset-worthy unit collector over a WOFP (systems + project-options). One
  //    qty-1 unit per physical unit, gated on Product2.Is_Asset__c === true. ───────
  function _collectAssetUnits(org, wofpId) {
    var units = [];
    function prodOf(pid) { if (!pid) return null; try { return org.get('Product2', pid); } catch (_) { return null; } }
    function emit(pid, role, count, salePrice) {
      var p = prodOf(pid);
      if (!p || p.Is_Asset__c !== true) return;
      var n = Math.max(1, Math.floor(Number(count) || 1));
      // T-retail: honored per-slot Sale Price wins when set (>0); else the Product2 cost.
      var priced = (salePrice != null && Number(salePrice) > 0) ? Number(salePrice) : (Number(p.Unit_Price__c) || 0);
      for (var u = 0; u < n; u++) units.push({
        productId: pid, subject: p.Name || role || 'Equipment',
        description: p.Description || null, unitPrice: priced, role: role || null,
      });
    }
    var systems = org.list('WO_FP_System__c', function (s) { return s.WorkOrder_Floor_Plan__c === wofpId; }) || [];
    systems.forEach(function (sys) {
      var sysQty = Math.max(1, Number(sys.Qty__c) || 1);
      _resolveSystemComponents(org, sys).forEach(function (c) { emit(c.productId, c.role, (Number(c.qty) || 1) * sysQty, c.salePrice); });
    });
    (org.list('WO_FP_Project_Option__c', function (p) { return p.WorkOrder_Floor_Plan__c === wofpId; }) || []).forEach(function (plo) {
      emit(plo.Product__c, plo.Item__c || 'Project Option', Number(plo.Qty__c) || 1);
    });
    return units;
  }

  // ── Gate: returns a human reason string if the plan is locked, else null. ──────
  function _gateReason(org, woId) {
    var wolis = org.list('WorkOrderLineItem', function (li) { return li.WorkOrderId === woId; }) || [];
    for (var i = 0; i < wolis.length; i++) if (wolis[i].Status === 'Installed') return 'a line item is already Installed';
    if (BLOCK_EDITS_WHEN_REQUESTS_PENDING) for (var j = 0; j < wolis.length; j++) if (wolis[j].Status === 'Requested') return 'a parts request is pending';
    return null;
  }

  // ── Idempotent WOLI regeneration from a WOFP. RECONCILES (spec #5 "don't blind-
  //    duplicate"): started/requested/non-asset lines are preserved, and a preserved
  //    asset line COUNTS toward the plan's required units for its product — so if a
  //    unit already has a pending 'Requested' (or 'Installed') WOLI, regen won't add
  //    a second WOLI for that same physical unit. Only the shortfall is created; the
  //    fresh auto-generated 'New' asset lines are always torn down and rebuilt so the
  //    set tracks the current WOFP. Returns a small report. ────────────────────────
  function _regenWolis(org, woId, wofpId) {
    var existing = org.list('WorkOrderLineItem', function (li) { return li.WorkOrderId === woId; }) || [];
    var preserved = 0, removed = 0, made = 0;
    var preservedByProd = {};                        // productId → # preserved asset WOLIs
    existing.forEach(function (li) {
      var managed = (li.Is_Asset__c === true) && (PRESERVE_STATUSES.indexOf(li.Status) === -1);
      if (managed) { org.delete('WorkOrderLineItem', li.Id); removed++; return; }
      preserved++;
      if (li.Is_Asset__c === true && li.Product2Id) preservedByProd[li.Product2Id] = (preservedByProd[li.Product2Id] || 0) + 1;
    });
    if (wofpId) {
      // Group the WOFP's required per-unit entries by product (a template per product).
      var wantByProd = {}, template = {}, order = [];
      _collectAssetUnits(org, wofpId).forEach(function (u) {
        if (!(u.productId in wantByProd)) { wantByProd[u.productId] = 0; template[u.productId] = u; order.push(u.productId); }
        wantByProd[u.productId]++;
      });
      order.forEach(function (pid) {
        var toMake = Math.max(0, wantByProd[pid] - (preservedByProd[pid] || 0));
        var u = template[pid];
        for (var i = 0; i < toMake; i++) {
          org.create('WorkOrderLineItem', {
            LineItemNumber: _nextWoliNumber(org),
            Subject: u.subject, WorkOrderId: woId, Product2Id: u.productId,
            Description: u.description, Status: 'New', Quantity: 1,
            UnitPrice: u.unitPrice, Discount: 0, Is_Asset__c: true,
          });
          made++;
        }
      });
    }
    return { preserved: preserved, removed: removed, made: made };
  }

  // Expose the core ops so the editor (FloorPlanBid WOFP context) and QA suites can
  // reuse the exact same gate/regen logic without duplicating it.
  if (typeof window !== 'undefined') {
    window.__WOFP__ = window.__WOFP__ || {};
    window.__WOFP__.gateReason = function (woId) { return _gateReason(window.__POC__.org, woId); };
    window.__WOFP__.regenWolis = function (woId, wofpId) { return _regenWolis(window.__POC__.org, woId, wofpId); };
    window.__WOFP__.stampWofp = function (woId) {
      var org = window.__POC__.org; var wo = org.get('WorkOrder', woId);
      return _stampWofp(org, window.__POC__.schema, wo);
    };
    // FIX-12: before-save gate for the Work Order's floor-plan lookups. The UI
    // save paths call this so a locked plan surfaces a VALIDATION ERROR on Save
    // (keeping inline edit / the edit modal open) instead of committing the
    // change and having the afterUpdate trigger silently revert it. Blocks
    // re-assigning OR clearing Opportunity_Floor_Plan__c / Work_Order_Floor_Plan__c
    // while the plan is locked (a WOLI is Installed — or a request is pending,
    // per BLOCK_EDITS_WHEN_REQUESTS_PENDING). Returns a user-facing message or null.
    window.__WOFP__.saveBlockReason = function (woId, diff) {
      if (!woId || !diff) return null;
      var touches = Object.prototype.hasOwnProperty.call(diff, 'Opportunity_Floor_Plan__c')
                 || Object.prototype.hasOwnProperty.call(diff, 'Work_Order_Floor_Plan__c');
      if (!touches) return null;
      var reason = _gateReason(window.__POC__.org, woId);
      if (!reason) return null;
      return 'This work order’s floor plan is locked — ' + reason
           + '. The floor plan can’t be re-assigned or cleared while a line item is Installed.';
    };
  }

  // ════════════════════════════════════════════════════════════════════════════
  // TRIGGER 1 — WorkOrder afterInsert: stamp the WOFP + generate WOLIs from it.
  // ════════════════════════════════════════════════════════════════════════════
  registerTrigger({
    name: 'WOFP_Stamp_OnWorkOrderInsert',
    object: 'WorkOrder',
    when: 'afterInsert',
    description: 'On Work Order create with an assigned Opportunity Floor Plan: deep-copy the OFP into a per-WO Work Order Floor Plan (WOFP) snapshot, then generate the WO line items from the WOFP (per-unit qty-1, Is_Asset-gated). [WOFP-5/WOFP-6]',
    triggers: 'A Work Order is created with Opportunity_Floor_Plan__c set (e.g. Create Work Orders).',
    handler: function (ctx) {
      var org = ctx.org, ev = ctx.ev, schema = ctx.schema;
      var wo = ev.record || {};
      if (!wo.Opportunity_Floor_Plan__c) return;   // no plan → nothing to stamp
      var wofpId = _stampWofp(org, schema, wo);
      var rep = _regenWolis(org, wo.Id, wofpId);
      console.info('[WOFP] stamped WOFP ' + wofpId + ' for WO ' + wo.Id + ' → WOLIs made=' + rep.made + ' preserved=' + rep.preserved);
    },
  });

  // ════════════════════════════════════════════════════════════════════════════
  // TRIGGER 2 — WorkOrder afterUpdate (OFP lookup changed): gate → re-stamp → regen.
  //   • Blocked (a WOLI is Installed) → compensating revert of the OFP field.
  //   • OFP changed to a different plan → old WOFP deleted, new one stamped (locked #5).
  //   • OFP cleared → WOFP deleted, managed WOLIs removed.
  // ════════════════════════════════════════════════════════════════════════════
  registerTrigger({
    name: 'WOFP_ReStamp_OnOFPChange',
    object: 'WorkOrder',
    when: 'afterUpdate',
    fields: ['Opportunity_Floor_Plan__c'],
    description: 'On Work Order Opportunity_Floor_Plan__c change: if any WOLI is Installed, block (revert the change); otherwise delete the old WOFP snapshot, re-stamp from the new OFP, and regenerate WOLIs. [WOFP-5/WOFP-7]',
    triggers: 'The assigned Opportunity Floor Plan on a Work Order is changed or cleared.',
    handler: function (ctx) {
      var org = ctx.org, ev = ctx.ev, schema = ctx.schema;
      var wo = ev.record || {};
      var before = ev.before || {};
      var newOFP = wo.Opportunity_Floor_Plan__c || null;
      var oldOFP = before.Opportunity_Floor_Plan__c || null;
      if (newOFP === oldOFP) return;               // fields filter should catch this, belt-and-suspenders

      var reason = _gateReason(org, wo.Id);
      if (reason) {
        // No before-hooks in this engine — compensate by reverting the field.
        // (DML inside a handler is suppressed by batchActive, so this won't re-fire.)
        org.update('WorkOrder', wo.Id, { Opportunity_Floor_Plan__c: oldOFP });
        // The UI save paths block this before it commits (FIX-12). This revert is
        // the safety net for non-UI writes; surface it as a real validation error
        // (persistent overlay) rather than a success-styled toast.
        try {
          if (typeof window !== 'undefined' && typeof window.pushValidationError === 'function') {
            window.pushValidationError(
              { message: 'This work order’s floor plan is locked — ' + reason + '. The floor plan can’t be re-assigned or cleared while a line item is Installed.' },
              { title: 'Floor plan locked', sobj: 'WorkOrder', action: 'update' }
            );
          } else {
            _toast('Floor plan is locked — ' + reason + '. Re-assignment blocked.', 'error');
          }
        } catch (_) {}
        console.warn('[WOFP] OFP change on WO ' + wo.Id + ' BLOCKED: ' + reason + ' (reverted to ' + oldOFP + ')');
        return;
      }
      var wofpId = _stampWofp(org, schema, wo);     // delete old + stamp new (or null if cleared)
      var rep = _regenWolis(org, wo.Id, wofpId);
      console.info('[WOFP] re-stamped WO ' + wo.Id + ' (' + oldOFP + '→' + newOFP + ') WOFP=' + wofpId + ' WOLIs made=' + rep.made + ' preserved=' + rep.preserved + ' removed=' + rep.removed);
    },
  });

  // ════════════════════════════════════════════════════════════════════════════
  // TRIGGER 3 — WOFP afterInsert/afterUpdate (per-lot editor Save): regen WOLIs.
  //   Stamp-path WOFP writes are suppressed (batchActive), so this fires only for
  //   genuine top-level WOFP edits. Gate still applies (skip regen if locked).
  // ════════════════════════════════════════════════════════════════════════════
  function _onWofpChange(ctx) {
    var org = ctx.org;
    var wofp = ctx.ev.record || {};
    var woId = wofp.Work_Order__c;
    if (!woId) return;                             // detached WOFP → nothing to regenerate
    // The Bid editor buffers edits and fires ONE regen on Save (via the edit session's
    // commit). While a session is open on this WOFP, stand down so we don't churn WOLIs
    // on every intermediate write. (Global set by makeBidEditSession in bid-family.jsx.)
    if (typeof window !== 'undefined' && window.__BID_EDIT_ACTIVE__ === wofp.Id) {
      console.info('[WOFP] regen deferred — editor session open on ' + wofp.Id);
      return;
    }
    var reason = _gateReason(org, woId);
    if (reason) {
      _toast('Floor plan is locked — ' + reason + '. Line items were not regenerated.', 'warn');
      console.warn('[WOFP] editor save on WOFP ' + wofp.Id + ' — regen SKIPPED (' + reason + ')');
      return;
    }
    var rep = _regenWolis(org, woId, wofp.Id);
    console.info('[WOFP] regen from WOFP ' + wofp.Id + ' (WO ' + woId + ') WOLIs made=' + rep.made + ' preserved=' + rep.preserved + ' removed=' + rep.removed);
  }
  registerTrigger({
    name: 'WOFP_Regen_OnEdit_Insert',
    object: 'WorkOrder_Floor_Plan__c',
    when: 'afterInsert',
    description: 'On a top-level Work Order Floor Plan create (e.g. manual): regenerate the WO line items from the WOFP. Stamp-path creates are suppressed so this does not double-fire. [WOFP-6]',
    triggers: 'A Work Order Floor Plan is created outside the stamping trigger.',
    handler: _onWofpChange,
  });
  registerTrigger({
    name: 'WOFP_Regen_OnEdit_Update',
    object: 'WorkOrder_Floor_Plan__c',
    when: 'afterUpdate',
    description: 'On a Work Order Floor Plan edit (per-lot editor Save): if the plan is not locked (no Installed WOLI), regenerate the WO line items from the edited WOFP, preserving Installed/Requested/Skill lines. [WOFP-6/WOFP-7]',
    triggers: 'A Work Order Floor Plan record is saved/edited.',
    handler: _onWofpChange,
  });
})();
