/* ============================================================
   bid-pricing.jsx — Pricing engine, equipment-bundle filtering,
   IFTTT field rules, AHRI lookups, and bid exports for the New
   Construction Bid LWC (FloorPlanBid).

   Equipment now comes from a Product2 equipment BUNDLE (Is_Bid_Equipment__c
   = true), filtered by Brand + Equipment Type (Equip_Config) + Fuel +
   Tonnage. The bundle carries the builder cost, the component model
   numbers (outdoor/air-handler/coil/furnace) and the AHRI match — so the
   System card has ONE "Selected Equipment" dropdown, not freetext.

   System pricing (matches Adam's /bid):
     Equipment line     = qty × bundleCost × (1 + equip_markup)
     Supplies/Labor      = (lineset + misc + supplies + returns + hours×rate)
                           × (1 + labor_markup)
   Project/System options keep their own pricing type (equip / labor / fixed).
   ============================================================ */

const BID_HOUR_RATE = 95;            // default $/hr labor rate
const BID_DEFAULT_EQUIP_MARKUP = 70; // %
const BID_DEFAULT_LABOR_MARKUP = 70; // %

const bidRound2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/* ---------- equipment bundle filtering ---------- */
// All selectable equipment bundles.
function bidAllEquipment() {
  return org.list('Product2', p => p.Is_Bid_Equipment__c && p.IsActive !== false);
}
// Brand → which Product2 Manufacturer values count (the System brand picklist
// and the Product2 Manufacturer picklist mostly align; Goodman is seeded under
// a generic manufacturer so we match on name OR config).
// Eligible bundles for a system's Brand + Equipment Type + Fuel.
// @apex-equivalent: BidEquipmentSelector.eligible(Opp_FP_System__c)
function bidEligibleEquipment(system) {
  const brand = system.Equipment_Brand__c;
  const type = system.Equipment_Type__c;
  const fuel = system.Fuel_Source__c;
  return bidAllEquipment().filter(p => {
    if (brand && p.Manufacturer__c && p.Manufacturer__c !== brand) {
      // Goodman bundles are seeded with a stand-in manufacturer; match by name prefix
      if (!(brand === 'Goodman' && /goodman/i.test(p.Name || ''))) return false;
    }
    if (type && p.Equip_Config__c && p.Equip_Config__c !== type) return false;
    if (fuel && p.Fuel_Source__c && p.Fuel_Source__c !== fuel) return false;
    return true;
  }).sort((a, b) => (a.Tonnage__c || 0) - (b.Tonnage__c || 0));
}

// Builder cost of the system's equipment: snapshot → selected bundle → tonnage fallback.
const BID_TON_COST = { 1.5: 3010, 2: 3180, 2.5: 3520, 3: 3880, 3.5: 4210, 4: 4560, 5: 5180 };
function bidEquipCost(system) {
  if (system && system.Equip_Cost__c) return Number(system.Equip_Cost__c);
  if (system && system.Equipment_Selection__c) {
    const p = org.get('Product2', system.Equipment_Selection__c);
    if (p && Number(p.Unit_Price__c)) return Number(p.Unit_Price__c);
  }
  const t = Number(system && system.Tonnage__c) || 0;
  if (BID_TON_COST[t]) return BID_TON_COST[t];
  return Math.round((1200 + t * 980) / 10) * 10;
}

/* ---------- the Supplies / Returns / Labor build-up ---------- */
// Returns the five line rows shown on the System card, with computed subtotals.
function bidLaborLines(system) {
  const s = system || {};
  const rate = Number(s.Labor_Rate__c) || BID_HOUR_RATE;
  const num = (v, d) => (v == null ? d : Number(v) || 0);
  // Gas-conditional supply lines (Adam's /bid): Furnace PVC & Condensate ($325)
  // and Gas Pipe (Furnace) ($350) appear only when Fuel = Gas; hidden for
  // Electric. T2-17: editable like every other supply line — qty is field-backed
  // (Furnace_PVC_Qty__c / Gas_Pipe_Qty__c, default 1); subtotal = qty × parts.
  // PC-3 (Dmitry 6/29): Gas Pipe (Furnace) reduced 520→350 — the old $520 baked in a
  // one-trip charge (double-charge). The $170 trip now lives as the per-project Trip
  // Charge in the Gas Piping options section (PC-1). PROVISIONAL pending the $170 floater review.
  const isGas = (s.Fuel_Source__c === 'Gas');
  // DM-5: Labor Hours is a FORMULA (no longer manual): (total Supply + total Return) ×
  // Complexity Multiplier (default 1). Priced at Labor Rate, same as before. The manual
  // Labor_Hours__c field is now vestigial for the bid (pricing reads this computed value).
  const laborHrs = (num(s.Supply_Count__c, 0) + num(s.Return_Count__c, 0)) * (Number(s.Complexity_Multiplier__c) || 1);
  const gasPvc = { key: 'pvc', label: 'Furnace PVC & Condensate', kind: 'parts', qty: num(s.Furnace_PVC_Qty__c, 1), parts: num(s.Furnace_PVC_Parts__c, 325), subtotal: num(s.Furnace_PVC_Qty__c, 1) * num(s.Furnace_PVC_Parts__c, 325) };
  const gasPipe = { key: 'gaspipe', label: 'Gas Pipe (Furnace)', kind: 'parts', qty: num(s.Gas_Pipe_Qty__c, 1), parts: num(s.Gas_Pipe_Parts__c, 350), subtotal: num(s.Gas_Pipe_Qty__c, 1) * num(s.Gas_Pipe_Parts__c, 350) };
  return [
    { key: 'lineset', label: 'HP Lineset & Condensate', kind: 'parts', qty: num(s.Lineset_Qty__c, 1), parts: num(s.Lineset_Parts__c, 650), subtotal: num(s.Lineset_Qty__c, 1) * num(s.Lineset_Parts__c, 650) },
    ...(isGas ? [gasPvc] : []),
    { key: 'misc', label: 'MISC', kind: 'parts', qty: num(s.Misc_Qty__c, 1), parts: num(s.Misc_Parts__c, 435), subtotal: num(s.Misc_Qty__c, 1) * num(s.Misc_Parts__c, 435) },
    ...(isGas ? [gasPipe] : []),
    { key: 'supply', label: 'Supplies (count)', kind: 'parts', qty: num(s.Supply_Count__c, 0), parts: num(s.Supply_Unit__c, 0), subtotal: num(s.Supply_Count__c, 0) * num(s.Supply_Unit__c, 0) },
    { key: 'return', label: 'Returns (count)', kind: 'parts', qty: num(s.Return_Count__c, 0), parts: num(s.Return_Unit__c, 0), subtotal: num(s.Return_Count__c, 0) * num(s.Return_Unit__c, 0) },
    { key: 'labor', label: 'Labor Hours', kind: 'labor', computed: true, qty: laborHrs, labor: laborHrs * rate, subtotal: laborHrs * rate },
  ];
}
function bidLaborBase(system) {
  return bidRound2(bidLaborLines(system).reduce((a, l) => a + l.subtotal, 0));
}

// DM-5 (2026-07-09): Total Install Hours is a PLAN-level rollup, not per-system — the
// fans/dryer/range venting is a single plan-level figure, so it must be counted ONCE, not
// once per system. = Σ over the plan's systems of (Supply + Return) × Complexity Multiplier,
// PLUS (the plan's Fans/Dryer/Range vent count, floored at 5 when in use) × 2. Display only
// (not priced — the venting is already charged via its own Fans line). `fam` selects the
// object family (OFP / WOFP / FP template); defaults to the OFP family.
function bidPlanTotalInstallHours(planId, fam) {
  const empty = { labor: 0, vent: 0, ventCount: 0, total: 0 };
  if (typeof org === 'undefined' || !org.list || !planId) return empty;
  fam = fam || (typeof window !== 'undefined' && window.BID_FAMILIES && window.BID_FAMILIES.Opportunity_Floor_Plan__c);
  if (!fam) return empty;
  const systems = org.list(fam.systemObj, s => s[fam.sysParent] === planId) || [];
  const labor = systems.reduce((sum, s) => {
    const sup = Number(s.Supply_Count__c) || 0, ret = Number(s.Return_Count__c) || 0, mult = Number(s.Complexity_Multiplier__c) || 1;
    return sum + (sup + ret) * mult;
  }, 0);
  const ventRec = (org.list(fam.projectOptionObj, p => p[fam.ploParent] === planId && p.Item__c === 'Fans, Dryer & Range Venting (each)') || [])[0];
  const ventCount = ventRec ? (Number(ventRec.Qty__c) || 0) : 0;
  const vent = ventCount > 0 ? Math.max(ventCount, 5) * 2 : 0;
  return { labor: Math.round(labor * 100) / 100, vent, ventCount, total: Math.round((labor + vent) * 100) / 100 };
}
if (typeof window !== 'undefined') { window.bidPlanTotalInstallHours = bidPlanTotalInstallHours; }

/* ---------- honored equipment sale price (T-retail Item 1) ----------
   Ryan/Bobby: a job re-scoped after the builder accepts the bid (wrong unit
   size, missing item) must be changeable without changing the quoted price —
   "we can't charge him more, that's our mistake." Mirrors the gas-piping
   Sale/List pattern, applied to major equipment at two levels:
     • system-level  Equipment_Sale_Price__c  → overrides the WHOLE equipment line
     • component-level *_Sale_Price__c         → per-component honored price
   Precedence: system override > component sum > derived cost+markup. Blank/0 =
   no override at every level. */
function bidEquipSaleOverride(system) {
  const v = system && system.Equipment_Sale_Price__c;
  const n = Number(v);
  return (v == null || v === '' || isNaN(n) || n <= 0) ? null : n;
}
const BID_COMPONENT_SALE_FIELDS = [
  ['Outdoor_Unit_Product__c', 'Outdoor_Unit_Sale_Price__c'],
  ['Air_Handler_Product__c',  'Air_Handler_Sale_Price__c'],
  ['Coil_Product__c',         'Coil_Sale_Price__c'],
  ['Furnace_Product__c',      'Furnace_Sale_Price__c'],
  ['Strip_Heat_Product__c',   'Strip_Heat_Sale_Price__c'],
];
// Ductless indoor-head slots (each populated head is its own serial-bearing WOLI). Same
// per-slot sale-price treatment as the major components, kept SEPARATE from
// BID_COMPONENT_SALE_FIELDS so the ducted component-sum total math (bidComponentSell) is
// unchanged — heads price their WOLIs but don't fold into the system total here.
const BID_HEAD_SALE_FIELDS = [
  ['Head_1_Product__c', 'Head_1_Sale_Price__c'],
  ['Head_2_Product__c', 'Head_2_Sale_Price__c'],
  ['Head_3_Product__c', 'Head_3_Sale_Price__c'],
  ['Head_4_Product__c', 'Head_4_Sale_Price__c'],
  ['Head_5_Product__c', 'Head_5_Sale_Price__c'],
];
// Every equipment slot that carries a per-unit honored sale price (components + heads).
const BID_ALL_SALE_FIELDS = BID_COMPONENT_SALE_FIELDS.concat(BID_HEAD_SALE_FIELDS);
// Per-component rows: derived list price (cost × equip markup) + honored sale (if set).
function bidComponentRows(system) {
  const mu = 1 + (Number(system.Equip_Markup_Pct__c ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  return BID_COMPONENT_SALE_FIELDS.map(([pf, sf]) => {
    const pid = system[pf];
    if (!pid) return null;
    let cost = 0;
    try { const p = org.get('Product2', pid); cost = Number(p && p.Unit_Price__c) || 0; } catch (_) {}
    const raw = system[sf];
    const n = Number(raw);
    const sale = (raw == null || raw === '' || isNaN(n) || n <= 0) ? null : n;
    return { prodField: pf, saleField: sf, productId: pid, cost, listSell: bidRound2(cost * mu), sale };
  }).filter(Boolean);
}
// Component-level equipment sell: sum of (honored sale where set, else derived list).
// null when there are no components, or when NO component carries a sale price
// (in which case we fall through to plain derived cost+markup, not a component sum).
function bidComponentSell(system) {
  const rows = bidComponentRows(system);
  if (!rows.length || !rows.some(r => r.sale != null)) return null;
  return bidRound2(rows.reduce((t, r) => t + (r.sale != null ? r.sale : r.listSell), 0));
}

// T-retail: Sale Price defaults to the component's LIST price (cost × (1 + equip markup))
// automatically, UNLESS it already has a value. Returns a patch { saleField: value } for
// every equipment slot that carries a product but a BLANK sale price (null/undefined/'').
// An explicit value — including 0 — is left alone (never clobbered). Used to materialize
// sale prices on recompute/clone (recalcBidOfp) and in the seed backfill, so the field is
// populated everywhere (load, clone, seed) without overwriting a deliberate entry. A live
// equipment CHANGE still overwrites (a new part is a fresh pricing decision) — that path is
// handled in the LWC's slot onChange, not here.
function bidBackfillSalePrices(system) {
  const patch = {};
  if (!system) return patch;
  const mu = 1 + (Number(system.Equip_Markup_Pct__c ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  BID_ALL_SALE_FIELDS.forEach(([pf, sf]) => {
    const pid = system[pf];
    if (!pid) return;                                     // no equipment in this slot
    const cur = system[sf];
    const n = Number(cur);
    // Backfill blanks AND cleared-to-0/negative slots (BidNum writes 0 on empty). This
    // is what enforces "can't save with a blank Sale" — a cleared Sale materializes back
    // to its List × markup default on the next recompute/save.
    if (!(cur == null || cur === '' || isNaN(n) || n <= 0)) return;   // real value → leave it
    let cost = 0;
    try { const p = org.get('Product2', pid); cost = Number(p && p.Unit_Price__c) || 0; } catch (_) {}
    patch[sf] = bidRound2(cost * mu);
  });
  return patch;
}

// T-retail: when the Equip Markup % changes, auto-tracking sale prices follow it in
// real time (Sale = List × new markup). A slot whose stored Sale still equals the OLD
// auto (List × old markup) — or is blank — is recomputed; a slot the estimator manually
// overrode to some other number is preserved. Returns a patch of { saleField: value }.
function bidReactSalesToMarkup(system, oldPct, newPct) {
  const patch = {};
  if (!system) return patch;
  const oldMu = 1 + (Number(oldPct ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  const newMu = 1 + (Number(newPct ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  BID_ALL_SALE_FIELDS.forEach(([pf, sf]) => {
    const pid = system[pf];
    if (!pid) return;
    let cost = 0;
    try { const p = org.get('Product2', pid); cost = Number(p && p.Unit_Price__c) || 0; } catch (_) {}
    const cur = system[sf];
    const n = Number(cur);
    // Blank OR cleared-to-0/negative = auto-tracking. BidNum writes 0 when the user
    // empties the field (it can't emit null), and the whole engine already reads <=0 as
    // "no override" — so a cleared Sale must re-follow List × markup on the next recalc.
    const isAuto = (cur == null || cur === '' || isNaN(n) || n <= 0);
    const atOldAuto = !isAuto && bidRound2(n) === bidRound2(cost * oldMu);
    if (isAuto || atOldAuto) patch[sf] = bidRound2(cost * newMu);
  });
  return patch;
}

// Ductless indoor heads sell (Σ of each populated head's sale, or its list × markup when
// blank). Heads are ADDITIVE equipment — they must be in the system total, not just the
// WOLIs. Returns 0 when the system carries no heads (e.g. ducted systems).
function bidHeadsSell(system) {
  const mu = 1 + (Number(system.Equip_Markup_Pct__c ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  let sum = 0;
  BID_HEAD_SALE_FIELDS.forEach(([pf, sf]) => {
    const pid = system[pf];
    if (!pid) return;
    const raw = system[sf]; const n = Number(raw);
    const sale = (raw == null || raw === '' || isNaN(n) || n <= 0) ? null : n;
    let cost = 0;
    try { const p = org.get('Product2', pid); cost = Number(p && p.Unit_Price__c) || 0; } catch (_) {}
    sum += (sale != null ? sale : bidRound2(cost * mu));
  });
  return bidRound2(sum);
}

// Does this system carry ANY equipment yet? (a selected bundle, a component/head product,
// or a snapshotted cost). Used to BLANK the system-level List/Sale when nothing is chosen
// — otherwise bidEquipCost's tonnage fallback shows a stale "random" number.
function bidHasEquipment(system) {
  if (!system) return false;
  if (system.Equipment_Selection__c) return true;
  if (Number(system.Equip_Cost__c) > 0) return true;
  return BID_ALL_SALE_FIELDS.some(([pf]) => !!system[pf]);
}
// Ductless outdoor-unit sale. On a ductless system the Selected Equipment IS the outdoor
// unit and carries its OWN honored sale price (Equipment_Sale_Price__c, estimator-editable).
// Defaults to the outdoor list × equip markup when unset. (On a DUCTED system,
// Equipment_Sale_Price__c is a stamped read-only rollup instead — see recalcBidOfp.)
function bidOutdoorSale(system) {
  const ov = bidEquipSaleOverride(system);          // Equipment_Sale_Price__c when > 0
  if (ov != null) return ov;
  const mu = 1 + (Number(system.Equip_Markup_Pct__c ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  return bidRound2(bidEquipCost(system) * mu);
}
// Σ of the ductless indoor heads' raw list prices (Product2 cost).
function bidHeadListSum(system) {
  let sum = 0;
  BID_HEAD_SALE_FIELDS.forEach(([pf]) => {
    const pid = system[pf]; if (!pid) return;
    try { const p = org.get('Product2', pid); sum += Number(p && p.Unit_Price__c) || 0; } catch (_) {}
  });
  return bidRound2(sum);
}

// Equipment line SELL per unit (before qty) — the rollup that drives the total AND the
// read-only system-level Sale display. Sum of component + head SALES (each = its honored
// Sale, or List × markup when blank); ductless adds the outdoor (Selected Equipment) and
// the indoor heads. IMPORTANT: the system-level Equipment_Sale_Price__c is a stamped
// ROLLUP, NEVER an override — it must not replace this sum (doing so clobbered
// per-component pricing). Returns null when the system has no equipment.
function bidEquipSellPerUnit(system) {
  if (!bidHasEquipment(system)) return null;
  const mu = 1 + (Number(system.Equip_Markup_Pct__c ?? BID_DEFAULT_EQUIP_MARKUP)) / 100;
  const heads = bidHeadsSell(system);
  const rows = bidComponentRows(system);
  const isDuctless = /Ductless/.test(system.Equipment_Type__c || '');
  if (isDuctless) {
    const nonOutdoor = rows.filter(r => r.prodField !== 'Outdoor_Unit_Product__c')
      .reduce((t, r) => t + (r.sale != null ? r.sale : r.listSell), 0);
    // Outdoor unit = the Selected Equipment, priced by its own editable honored sale.
    const outdoor = (system.Equipment_Selection__c || Number(system.Equip_Cost__c) > 0) ? bidOutdoorSale(system) : 0;
    return bidRound2(outdoor + bidRound2(nonOutdoor) + heads);
  }
  if (rows.length) return bidRound2(rows.reduce((t, r) => t + (r.sale != null ? r.sale : r.listSell), 0) + heads);
  return bidRound2(bidEquipCost(system) * mu + heads);
}

// Equipment line LIST per unit (raw, no markup) — parallels the SELL structure so
// "Sale ≈ List × markup" holds at the system level. Null when there's no equipment.
function bidEquipListPerUnit(system) {
  if (!bidHasEquipment(system)) return null;
  const heads = bidHeadListSum(system);
  const rows = bidComponentRows(system);
  const isDuctless = /Ductless/.test(system.Equipment_Type__c || '');
  if (isDuctless) {
    const nonOutdoor = rows.filter(r => r.prodField !== 'Outdoor_Unit_Product__c')
      .reduce((t, r) => t + (Number(r.cost) || 0), 0);
    const outdoor = (system.Equipment_Selection__c || Number(system.Equip_Cost__c) > 0) ? bidRound2(bidEquipCost(system)) : 0;
    return bidRound2(outdoor + bidRound2(nonOutdoor) + heads);
  }
  if (rows.length) return bidRound2(rows.reduce((t, r) => t + (Number(r.cost) || 0), 0) + heads);
  return bidRound2(bidEquipCost(system) + heads);
}

// The full equipment line for a system (before labor), × qty. Single source of truth so
// the System card and the Live Bid Totals panel agree; includes ductless heads. NO
// system-level override — the equipment line is always the component/head rollup.
function bidSystemEquipLine(system) {
  const qty = Number(system.Qty__c) || 1;
  const per = bidEquipSellPerUnit(system);
  return bidRound2((per || 0) * qty);
}

// Full system total (equipment line + supplies/labor build-up).
function bidSystemTotal(system) {
  const equip = bidSystemEquipLine(system);
  const labor = bidLaborBase(system) * (1 + (Number(system.Labor_Markup_Pct__c ?? BID_DEFAULT_LABOR_MARKUP)) / 100);
  return bidRound2(equip + labor);
}

/* ---------- option pricing (system + project options keep their type) ---------- */
function bidOptionTotal(opt) {
  const qty = Number(opt.Qty__c) || 0;
  const unit = Number(opt.Unit_Price__c) || 0;
  const type = opt.Pricing_Type__c || 'fixed';
  if (type === 'equip') return bidRound2(qty * unit * (1 + BID_DEFAULT_EQUIP_MARKUP / 100));
  if (type === 'labor') return bidRound2(qty * (unit + (Number(opt.__hours) || 0) * BID_HOUR_RATE) * (1 + BID_DEFAULT_LABOR_MARKUP / 100));
  return bidRound2(qty * unit);
}

/* ============================================================
   IFTTT field rules — constrain the Equipment Type list by
   Brand + Fuel + Building Type, and surface the active filter
   for the "System rules" banner.
   ============================================================ */
const BID_BRANDS = ['Bryant', 'Goodman', 'Mitsubishi', 'Daikin'];
// Build C-4: equipment types now match Adam's /bid catalog AND the Product2
// Equip_Config__c picklist (so bidEligibleEquipment filters correctly). Single &
// Multi Head Ductless are kept SEPARATE so the outdoor-unit list filters to
// 1-head vs multi-head condensers.
const BID_TYPES_ELECTRIC = ['Heat Pump/Air Handler/Strip Heat', 'Multi Head Ductless', 'Single Head Ductless', 'VRF/VRV'];
const BID_TYPES_GAS = ['Heat Pump/Coil/Furnace', 'Air Conditioner/Coil/Furnace', 'Furnace Only'];
// Equipment Type picklist ORDER — matches Adam's /bid dropdown exactly.
const BID_TYPES_ALL = ['Heat Pump/Air Handler/Strip Heat', 'Heat Pump/Coil/Furnace', 'Air Conditioner/Coil/Furnace', 'Furnace Only', 'Multi Head Ductless', 'Single Head Ductless', 'VRF/VRV'];

/* ============================================================
   C3 — Structured IFTTT rule config (single config object,
   portable to a real LWC Dynamic Forms conditional config).
   Rules 1–6, 8, 11, 12: documented; implemented as inline
   conditionals in bidApplyIftt (backward compat).
   Rules 9, 10, 13, 14: effect() run by bidApplyIftttRules().
   Rules 7, 15: deferred (DEF-9). [C3][SQ-2][Q10]
   ============================================================ */
const BID_IFTTT_RULES = [
  { id: 1,  built: true,  label: 'Fuel = Electric → heat-pump/ductless/VRF types; strip-heat available; hide gas-furnace configs' },
  { id: 2,  built: true,  label: 'Fuel = Gas → furnace/AC+gas-furnace types; gas piping enabled' },
  { id: 3,  built: true,  label: 'Brand = Bryant → filter eligible equipment to Bryant items of chosen type' },
  { id: 4,  built: true,  label: 'Brand = Mitsubishi → ductless only (multi/single head); branch-box if multi-head' },
  { id: 5,  built: true,  label: 'Brand = Colman → force Fuel=Gas; limit to 4 tonnage SKUs' },
  { id: 6,  built: true,  label: 'Brand = Goodman → reserved placeholder (no catalog yet)' },
  { id: 7,  deferred: true, label: 'Multi-Head Ductless + 2 air handlers → block other indoor units (DEF-9)' },
  { id: 8,  built: true,  label: 'Type = VRF/VRV → VRF startup line, Y-joint accessory, port-count picker' },
  {
    id: 9, built: false,
    label: 'Building Type = Commercial → default equipment type VRF/VRV; add seismic-bracing note',
    trigger: ({ buildingType }) => buildingType === 'Commercial',
    effect: (state) => {
      if (state.allowedTypes.includes('VRF') && state.type !== 'VRF') {
        state.type = 'VRF';
        state.autoNotes.push('Commercial installation: seismic bracing of outdoor unit required per IBC. Confirm with structural engineer.');
        return 'Commercial \u2192 VRF type + seismic-bracing note';
      }
      return null;
    },
  },
  {
    id: 10, built: false,
    label: 'Building Type = Production Multi-Family → default equipment markup 60%',
    trigger: ({ buildingType }) => buildingType === 'Production Multi Family',
    effect: (state) => {
      state.equipMarkup = 60;
      return 'Production Multi Family \u2192 equipment markup 60%';
    },
  },
  { id: 11, built: true,  label: 'AC-Ready with linesets > 0 → show AC tonnage upgrade picker' },
  { id: 12, built: true,  label: 'Underground gas piping qty > 0 → relabel qty to "Linear feet" + "NO ENDS" note' },
  {
    id: 13, built: false,
    label: "Air-Handler location = Upper-floor mechanical room → auto-note 'Builder to provide upper-floor mech room min 3'\u00d75''",
    trigger: ({ system }) => system.Air_Handler_Location__c === 'Upstairs mechanical room',
    effect: (state) => {
      state.autoNotes.push("Builder to provide upper-floor mech room min 3'\u00d75'.");
      return "Upper-floor mech room \u2192 builder note added";
    },
  },
  {
    id: 14, built: false,
    label: 'Tankless (HWT > 0) → show tankless upgrade picker (RU180/RU199/RUR199/RXP199i)',
    trigger: ({ ofpOpts }) => ofpOpts && ofpOpts.some(p => p.Option_Group__c === 'Tankless & HWT' && Number(p.Qty__c) > 0),
    effect: (state) => { state.showTanklessUpgrade = true; return 'Tankless HWT > 0 \u2192 upgrade picker'; },
  },
  { id: 15, deferred: true, label: 'Range hood > 400 CFM → force Make-Up-Air bundle qty \u2265 1 (DEF-9)' },
];

/* Apply config-driven rules (those with effect()) to the mutable state object.
   @poc-only: in production this exports as a JSON metadata document consumed
   by the LWC rules engine / Dynamic Forms conditional config. */
function bidApplyIftttRules(state, system, buildingType, ofpOpts) {
  BID_IFTTT_RULES
    .filter(r => !r.built && !r.deferred && r.effect && r.trigger && r.trigger({ system, buildingType, ofpOpts }))
    .forEach(r => {
      const msg = r.effect(state);
      if (msg) state.fired.push('\u26a1 Rule ' + r.id + ': ' + msg);
    });
}

function bidApplyIftt(system, buildingType) {
  const fired = [];
  let fuel = system.Fuel_Source__c || 'Electric';
  let type = system.Equipment_Type__c || 'Heat Pump/Air Handler/Strip Heat';
  // Adam parity: show all 7 equipment types regardless of fuel. Fuel & type are
  // INDEPENDENT in Adam's model — fuel only drives the gas supply lines, not the
  // type list. (Picking a gas type on an electric system simply yields no eligible
  // gas equipment; the estimator controls both fields directly.)
  let allowedTypes = BID_TYPES_ALL.slice();
  let equipMarkup = system.Equip_Markup_Pct__c;
  if (equipMarkup == null) equipMarkup = BID_DEFAULT_EQUIP_MARKUP;

  // Brand constraints (names aligned to Equip_Config__c values).
  if (system.Equipment_Brand__c === 'Mitsubishi') {
    allowedTypes = ['Multi Head Ductless', 'Single Head Ductless', 'VRF/VRV'];
    if (!allowedTypes.includes(type)) type = 'Multi Head Ductless';
    fired.push('Mitsubishi → ductless / VRF only');
  }
  // FIX-A (2026-07-08): Daikin makes the full ducted + ductless line and now has CC-8
  // bundles for HP/AH/Strip, AC/Coil/Furnace, and single/multi-head ductless. It is NOT
  // type-restricted — all equipment types stay available. (Previously it force-defaulted
  // to VRF/VRV, which has no bundles, dead-ending the two Daikin ducted bundles.)
  // Fuel note only (drives supply lines, not the type list).
  if (fuel === 'Gas') fired.push('Gas → gas piping + Furnace PVC / Gas Pipe supply lines');
  else fired.push('Electric → strip-heat / heat-pump / ductless configs');
  // Apply config-driven rules 9, 10, 13, 14 (rules 1–8, 11, 12 handled inline above).
  // Resolve OFP project options for rule-14 trigger.
  const _ofpOpts = system.Opportunity_Floor_Plan__c && typeof org !== 'undefined' && org.list
    ? org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === system.Opportunity_Floor_Plan__c)
    : [];
  const _state = { fuel, type, allowedTypes, equipMarkup, fired, autoNotes: [], showTanklessUpgrade: false };
  bidApplyIftttRules(_state, system, buildingType, _ofpOpts);
  fuel = _state.fuel; type = _state.type; allowedTypes = _state.allowedTypes; equipMarkup = _state.equipMarkup;

  return { fuel, type, allowedTypes, equipMarkup, fired, autoNotes: _state.autoNotes, showTanklessUpgrade: _state.showTanklessUpgrade };
}

/* ---------- AHRI ---------- */
function bidAhriLookup(system) {
  // Selected bundle first (authoritative), then snapshot on the system.
  if (system && system.Equipment_Selection__c) {
    const p = org.get('Product2', system.Equipment_Selection__c);
    if (p) return { ref: p.AHRI_Ref__c || '—', seer2: Number(p.SEER2__c) || 0, eer2: Number(p.EER2__c) || 0, hspf2: Number(p.HSPF2__c) || 0, verified: !!p.AHRI_Verified__c, models: [p.Outdoor_Unit_Model__c, p.Air_Handler_Model__c, p.Coil_Model__c, p.Furnace_Model__c].filter(Boolean) };
  }
  if (system && system.AHRI_Ref__c) {
    return { ref: system.AHRI_Ref__c, seer2: Number(system.SEER2__c) || 0, eer2: Number(system.EER2__c) || 0, hspf2: Number(system.HSPF2__c) || 0, verified: !!system.AHRI_Verified__c, models: [system.Outdoor_Unit__c, system.Air_Handler__c, system.Coil__c, system.Furnace__c].filter(Boolean) };
  }
  return null;
}

// Snapshot bundle component models + AHRI + cost onto the system when selected.
function bidSnapshotBundle(system, bundleId) {
  const p = org.get('Product2', bundleId);
  if (!p) return {};
  return {
    Equipment_Selection__c: bundleId,
    Equip_Cost__c: Number(p.Unit_Price__c) || 0,
    Tonnage__c: Number(p.Tonnage__c) || system.Tonnage__c,
    Outdoor_Unit__c: p.Outdoor_Unit_Model__c || '',
    Air_Handler__c: p.Air_Handler_Model__c || '',
    Coil__c: p.Coil_Model__c || '',
    Furnace__c: p.Furnace_Model__c || '',
    Strip_Heat__c: p.Strip_Heat_Model__c || '',
    AHRI_Ref__c: p.AHRI_Ref__c || '',
    SEER2__c: Number(p.SEER2__c) || 0, EER2__c: Number(p.EER2__c) || 0, HSPF2__c: Number(p.HSPF2__c) || 0,
    AHRI_Verified__c: !!p.AHRI_Verified__c,
  };
}

/* ---------- bath-fan upgrade deltas + custom gas-line ---------- */
const BID_FAN_UPGRADES = [
  { label: 'ReVent RVSX50 → Panasonic FV-0511VQ1 (50 CFM)', delta: 95 },
  { label: 'ReVent RVL70 → Panasonic FV-0511VQL1 (70 CFM F/L)', delta: 140 },
  { label: 'ReVent RVS80 → Panasonic FV-0511VQ1 (80 CFM)', delta: 50 },
  { label: 'ReVent RVS110 → Panasonic FV-1115VQ1 (110 CFM)', delta: 100 },
  { label: 'ReVent RVL70 → Panasonic FV-0511VH1 (F/H)', delta: 241 },
];
const BID_CUSTOM_GASLINE_DEFAULT = 360;

/* ============================================================
   Project-Level Option PRESETS — Adam's /bid preset catalog.
   Each of the six groups exposes a fixed preset list (qty default
   0). Only Gas Piping allows user-added custom lines. Stored
   Option_Group__c picklist value → friendly display label + presets.
   (Production would source these from Product2 / Pricebook; held
   here as a catalog constant for the POC, matching Adam's prototype.)
   ============================================================ */
// Jun 2026 — Dmitri section expansion (9 groups). Adds Indoor Air Quality,
// Thermostats & Controllers, and Miscellaneous; redistributes items per the email
// (filters → IAQ; sealing/framing + tests/commissioning → Miscellaneous; Permits
// "Seattle/King Co." split into two lines; Fans list → Dmitri's; Tankless + Navien).
// Bath Fan Upgrades retained per Matt. Prices for NEW lines are comped to the
// nearest existing product (no prices in the email — placeholders pending pricebook).
// R2-06: 'Bath Fan Upgrades' removed as a standalone section — its products are folded
// into 'Fans, Venting & Misc' as long-tail lookup items (see bidSyncOptionProducts remap).
const BID_OPTION_GROUPS = ['Gas Piping', 'Permits, Insurance & Service', 'Fans', 'ERV & Miscellaneous Venting', 'Tankless & HWT', 'Indoor Air Quality', 'Thermostats & Controllers', 'Miscellaneous', 'Bundled Add-Ons'];
const BID_GROUP_LABEL = {
  'Gas Piping': 'Gas Piping',
  'Bath Fan Upgrades': 'Bath Fan Upgrades — ReVent → Panasonic',
  'Permits, Insurance & Service': 'Permits, Insurance & Service',
  'Fans': 'Fans',
  'ERV & Miscellaneous Venting': 'ERV & Miscellaneous Venting',
  'Tankless & HWT': 'Tankless / HWT',
  'Indoor Air Quality': 'Indoor Air Quality',
  'Thermostats & Controllers': 'Thermostats / Controllers',
  'Miscellaneous': 'Miscellaneous',
  'Bundled Add-Ons': 'Bundled Add-Ons',
};
// Jun 2026: custom open-text lines are now allowed under EVERY project-option
// group (Vern — "we need this button in pretty much every group"), not just Gas.
const BID_GROUP_ALLOWS_CUSTOM = {
  'Gas Piping': true, 'Bath Fan Upgrades': true, 'Permits, Insurance & Service': true,
  'Fans': true, 'ERV & Miscellaneous Venting': true, 'Tankless & HWT': true, 'Indoor Air Quality': true,
  'Thermostats & Controllers': true, 'Miscellaneous': true, 'Bundled Add-Ons': true,
};
const BID_OPTION_PRESETS = {
  'Gas Piping': [
    { item: 'Gas to Water Heater', price: 360 }, { item: 'Gas to Fireplace', price: 360 },
    { item: 'Gas to Range', price: 360 }, { item: 'Gas to Dryer', price: 360 },
    { item: 'Gas to Generator', price: 360 }, { item: 'Gas to BBQ', price: 360 },
    { item: 'Gas to Outdoor Fireplace', price: 360 }, { item: 'Gas to Firepit', price: 360 },
    { item: 'Earthquake Valve', price: 285 }, { item: 'Underground Gas Piping (per ft)', price: 18 },
  ],
  'Bath Fan Upgrades': BID_FAN_UPGRADES.map(u => ({ item: u.label, price: u.delta })),
  // Permits/Insurance/Service — Dmitri #9: Seattle/King Co. split into two lines;
  // tests/commissioning/delivery moved to Miscellaneous; WH Fan Flow Hood Test
  // moved to Fans. Trip Charge retained pending the OFP-level field (A2).
  'Permits, Insurance & Service': [
    { item: 'Insurance & Fuel (per house)', price: 125 }, { item: 'Warranty / Service (per house)', price: 80 },
    { item: 'Low Volt Permit & Wire (per system)', price: 175 }, { item: 'City of Seattle (per system)', price: 225 },
    { item: 'King Co. Permits (per gas appliance)', price: 225 }, { item: 'Seattle Fee', price: 225 },
    { item: 'Layout & Design', price: 150 },
  ],
  // DM-6: 'Fans, Venting & Misc' split into 'Fans' (fans/dryer/range/exhaust + WH Fan
  // Flow Hood Test) and 'ERV & Miscellaneous Venting' (ERV systems, Broan→MAU, + new ERV
  // Fan Flow Hood Test). min-5 + ERV-deselect logic handled in the LWC (applyFanRules).
  'Fans': [
    { item: 'Fans, Dryer & Range Venting (each)', price: 170 }, { item: 'DBX 1000 Dryer Box', price: 33 },
    { item: '18×6 Pass-through in Utility', price: 50 }, { item: 'ReVent RVS50 (50 CFM) ENERGY STAR', price: 120 },
    { item: 'ReVent RVS80 (80 CFM, 0.7 Sone)', price: 165 }, { item: 'ReVent RVL80 (80 CFM F/L, 0.8 Sone)', price: 185 },
    { item: 'ReVent RVS110 (110 CFM, <2000sf WH Fan)', price: 195 }, { item: 'Panasonic FV-0511VQ1 (50-80-110, 0.3 Sone)', price: 215 },
    { item: 'Panasonic FV-0511VQL1 (50-80-110 F/L, 0.12 Sone)', price: 285 }, { item: 'Panasonic FV-1115VQ1 (110-130-150, 0.18 Sone)', price: 295 },
    { item: 'WH Fan Flow Hood Test', price: 25 },
  ],
  'ERV & Miscellaneous Venting': [
    { item: 'Broan B150E75NT ERV System', price: 1850 }, { item: 'Broan BLP150E75NSHWF ERV System', price: 1950 },
    { item: 'Panasonic FV-10VE2 ERV System', price: 1950 }, { item: 'Panasonic FV-O6VE1 Spot ERV', price: 650 },
    { item: 'HP HWT Venting Only', price: 285 }, { item: 'MAU w/ 8" Inline Fan', price: 1340 },
    { item: 'ERV Fan Flow Hood Test', price: 25 },
  ],
  // Tankless / HWT — Adam's HWT + Dmitri #11 Navien recirc units. (HP HWT Venting
  // Only moved to Fans.) Navien prices comped to comparable tankless + recirc.
  'Tankless & HWT': [
    { item: 'Rinnai RUCS75i Tankless', price: 1633 }, { item: 'Rinnai RU180 Tankless', price: 1980 },
    { item: 'Rinnai RU199 Tankless', price: 2015 }, { item: 'Rinnai RUR199 w/ built-in recirc', price: 3450 },
    { item: 'Navien NPE-240A2 (199K) w/ recirc', price: 2500 }, { item: 'Navien NPE-210A2 (180K) w/ recirc', price: 2350 },
    { item: 'Navien NPE-180A2 (150K) w/ recirc', price: 2200 }, { item: 'Ruud PROH50 50gal HP HWT', price: 2400 },
    { item: 'Ruud PROH65 65gal HP HWT', price: 2700 }, { item: 'Ruud PROH80 80gal HP HWT', price: 3000 },
  ],
  // Indoor Air Quality (NEW) — Dmitri #12. Filter's home. Prices comped to the
  // existing 4" Filter Box ($185) / MERV 13 ($55); air cleaners placeholdered.
  'Indoor Air Quality': [
    { item: 'Electronic Air Cleaner', price: 650 }, { item: '4" Filter Box 20×25', price: 185 },
    { item: '4" Filter Box 16×25', price: 175 }, { item: '4" Filter Grill 20×25', price: 95 },
    { item: 'RGF REME HALO LED', price: 850 }, { item: 'MERV 8 Construction Filter', price: 35 },
    { item: 'MERV 13 Filter', price: 55 },
  ],
  // Thermostats / Controllers (NEW) — Dmitri #13. Thermostat's home. Prices comped
  // to typical stat/controller ranges (no email prices).
  'Thermostats & Controllers': [
    { item: 'Honeywell FocusPro S200 (TH2320WF4010/U)', price: 150 }, { item: 'Honeywell Lyric T-6 (TH6320WF2003) Wi-Fi', price: 285 },
    { item: 'Honeywell Lyric T-6 (TH6320ZW2007) Wi-Fi (Z-Wave)', price: 320 }, { item: 'Honeywell ElitePRO S1200 (THX1200W5)', price: 350 },
    { item: 'EcoBee4', price: 300 }, { item: 'EcoBee Premium (EB-STATE6PB-01)', price: 350 },
    { item: 'Google Nest Gen IV', price: 280 }, { item: 'Bryant WiFi Acc Kit (KSAIF0701AAA)', price: 220 },
    { item: 'Bryant 24v Interface (KSAIC0601230) + Labor', price: 260 },
  ],
  // Miscellaneous (NEW) — Dmitri #14. Sealing/framing/tests/commissioning live here.
  'Miscellaneous': [
    { item: 'Cut Out & Framing', price: 50 }, { item: 'Duct Sealing', price: 50 },
    { item: 'Damper Boots Upper Floor', price: 85 }, { item: 'Boot Screens', price: 25 },
    { item: 'Seal Supply/Return Vents', price: 50 }, { item: 'Quick Flash on All Penetrations', price: 15 },
    { item: 'Blower Door Test', price: 175 }, { item: 'Duct Test', price: 125 },
    { item: 'Professional Duct Vac', price: 350 }, { item: 'Delivery & Set-up of Outdoor Unit', price: 95 },
    { item: 'Commissioning of Equipment', price: 650 },
  ],
  // Bundled Add-Ons — Adam's /bid bundles catalog (10 lines).
  'Bundled Add-Ons': [
    { item: 'Honeywell 2-Zone Control System', price: 3615 }, { item: 'Make Up Air w/ 8" Inline Fan', price: 1340 },
    { item: 'Crawl Ventilation: 2× Tjernlund Fans', price: 1170 }, { item: 'Crawl Ventilation: Inline Fan + Ducting', price: 1520 },
    { item: 'Temporary Air Handler (Dry-out)', price: 975 }, { item: 'AC Ready w/ Linesets', price: 1155 },
    { item: 'Mini-Split Cover (Medium)', price: 887 }, { item: 'Mini-Split Cover (Large)', price: 1037 },
    { item: 'Mini-Split Cover (Double Fan)', price: 1387 }, { item: 'Propane Conversion Kit (incl. labor)', price: 350 },
  ],
};

/* ============================================================
   SE-2 / SE-5 — product-driven PLO. Each option line is backed by a
   Product2 tagged with NC_Bid_Section__c; the option sections render
   from a FILTERED Product2 lookup (bidSectionProducts) rather than the
   preset constant. bidSyncOptionProducts() idempotently POPULATES the
   Product2 library from the catalog above so the lookup has data —
   safe to call repeatedly (skips lines already tagged to a section).
   Freehand "+ Add custom line" stays text-only (never a Product2).
   ============================================================ */
const BID_SECTION_FAMILY = {
  'Gas Piping': 'Plumbing', 'Bath Fan Upgrades': 'Fan', 'Permits, Insurance & Service': 'Permit',
  'Fans': 'Fan', 'ERV & Miscellaneous Venting': 'Fan', 'Tankless & HWT': 'Tankless', 'Indoor Air Quality': 'IAQ',
  'Thermostats & Controllers': 'Thermostat', 'Miscellaneous': 'Accessory', 'Bundled Add-Ons': 'Accessory',
};
function bidSyncOptionProducts() {
  // DM-6 rework (2026-07-09): engagements must stay isolated from the runtime. The PLO
  // Product2 library and its NC_Bid_Section__c tags now live entirely in seed.json — each
  // product carries its own bid section, and the app READS those to generate the option
  // sections (see bidSectionProducts). This function PREVIOUSLY re-tagged product sections
  // (Bath Fan Upgrades → Fans; "Fans, Venting & Misc" → Fans/ERV split) and created missing
  // library products at boot — i.e. it patched seed data at runtime, breaking that isolation.
  // It is now intentionally a NO-OP, kept only so existing call sites remain valid. If an
  // option is missing from a section, add the product (with its NC_Bid_Section__c) to the
  // seed — never patch it in here.
  return;
}
// PLO rows for a section, sourced from tagged Product2 (filtered lookup), ordered
// to match the catalog. Falls back to the preset constant if none are tagged yet.
function bidSectionProducts(group) {
  const order = (BID_OPTION_PRESETS[group] || []).map(p => p.item);
  if (typeof org !== 'undefined' && org.list) {
    const prods = org.list('Product2', p => p.NC_Bid_Section__c && String(p.NC_Bid_Section__c).split(';').includes(group) && p.IsActive !== false);
    if (prods.length) {
      return prods.map(p => ({ item: p.Name, price: Number(p.Unit_Price__c) || 0, productId: p.Id, showAlways: p.Display_Always__c !== false }))
        .sort((a, b) => { const ia = order.indexOf(a.item), ib = order.indexOf(b.item); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });
    }
  }
  return (BID_OPTION_PRESETS[group] || []).map(pr => ({ ...pr, showAlways: true }));
}
if (typeof window !== 'undefined') { window.bidSyncOptionProducts = bidSyncOptionProducts; window.bidSectionProducts = bidSectionProducts; }

/* ============================================================
   Export template boilerplate — the builder Excel's "Bid Includes",
   "Notes", and "Options" blocks are a STANDARD doc template, not
   per-bid data (this is the [OQ] the user flagged). Held here as
   constants so the export matches the builder sheet exactly.
   ============================================================ */
const BID_INCLUDES = [
  'Venting of range, dryer and bath fans',
  'Dryer Box, model DBX1000',
  '18" × 6" pass-through grill in utility',
  'Low volt permit and wire',
  'Cut heat holes and framing straps',
  'Duct seal',
  'Seal all supply and return vents to protect from dust',
  'Duct test',
];
const BID_NOTES = [
  'Drain stub for air handler provided by plumber.',
  'Water heater by others.',
  'Water heater venting and the final hook up provided by others.',
  'Kitchen hood exhaust field test (per M1505.4.4.3.1) by others.',
  'Energy Star options not included in bid pricing.',
  'Acoustical engineering and attenuation for heat pump to be provided by others.',
  'System design includes replacing the utility room fan with the ERV return vent.',
  'Mandatory duct test per R403.3.3.6',
];
const BID_EXCLUSIONS = [
  'Taxes and permits not itemized above.',
  'Structural or architectural modifications.',
  'Electrical service upgrades or panel work.',
  'Gas service installation or meter set.',
  'Underground gas piping (unless listed under Options above).',
];
const BID_PAYMENT_TERMS = '35% due at Rough-In completion. 65% due at Trim completion. Retention (if applicable) due upon Final Inspection approval. All invoices net 30 days. Price valid for 30 days from date of bid. Pricing subject to change based on final plan review and current energy code. Permit fees billed at cost where not itemized.';
const BID_OPTIONS_TEMPLATE = [
  'Temporary air-handler to assist in the dry-out process.   ADD: $975.00',
  'Jumper ducts.   ADD: $55.00 each',
  'Honeywell two-zone control system.   ADD: $3,615.00',
  'Add gas piping at $350.00 per appliance (excl. generators / firepits)',
];

function bidDownload(filename, content, mime) {
  try {
    const blob = new Blob([content], { type: mime || 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
  } catch (e) { pushToast({ msg: 'Export failed: ' + e.message, kind: 'warn' }); }
}

// Per-plan derived row for the builder matrix / Excel.
function bidPlanRow(ofp) {
  const systems = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === ofp.Id)
    .sort((a, b) => (a.System_Number__c || 0) - (b.System_Number__c || 0));
  const s1 = systems[0] || {};
  const hr = systems.reduce((h, s) => h + (Number(s.Labor_Hours__c) || 0) * (Number(s.Qty__c) || 1), 0);
  const supplies = systems.reduce((n, s) => n + (Number(s.Supply_Count__c) || 0), 0);
  const returns = systems.reduce((n, s) => n + (Number(s.Return_Count__c) || 0), 0);
  const projOpts = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofp.Id);
  const bathFans = projOpts.filter(p => /fan/i.test(p.Option_Group__c) || /fan/i.test(p.Item__c || '')).reduce((n, p) => n + (Number(p.Qty__c) || 0), 0);
  const erv = projOpts.filter(p => /erv/i.test(p.Item__c || '')).reduce((n, p) => n + (Number(p.Qty__c) || 0), 0);
  const brand = s1.Equipment_Brand__c || 'Bryant';
  return {
    plan: ofp.Plan_Number__c || ofp.Name, sqft: ofp.Square_Footage__c || '', hr: Math.round(hr),
    brand, outdoor: s1.Outdoor_Unit__c || '', ahCoil: s1.Air_Handler__c || s1.Coil__c || '',
    stripHeat: s1.Strip_Heat__c || '',
    furnace: s1.Furnace__c || '', ahLoc: s1.Air_Handler_Location__c || '', filter: s1.Filter__c || '',
    supplies, returns, bathFans, erv, thermostat: s1.Thermostat__c || '',
    jumperDucts: ofp.Jumper_Duct_Count__c ?? '', price: Number(ofp.Bid_Total__c || ofp.Total_Per_Lot__c) || 0,
    notes: ofp.Building_Type__c ? (ofp.Building_Type__c.indexOf('Custom') === 0 ? 'Custom new-construction. Owner-occupied.' : 'Production new-construction.') : '',
    systems,
  };
}

// Resolve a system's ductless indoor-head lookups to product codes (blank when none).
// Shared by the Bid Matrix, Builder PDF, Excel export, and Quote surfaces.
function bidSystemHeadCodes(system) {
  if (!system) return [];
  return [1, 2, 3, 4, 5].map(n => system['Head_' + n + '_Product__c']).filter(Boolean)
    .map(id => { const p = (typeof org !== 'undefined' && org.get) ? org.get('Product2', id) : null; return p ? (p.ProductCode || p.Name) : null; })
    .filter(Boolean);
}
if (typeof window !== 'undefined') { window.bidSystemHeadCodes = bidSystemHeadCodes; }

/* ============================================================
   DM-9 — Bid Includes generator. Compiles the Opportunity's plans into the
   structured "Bid Includes" text the proposal reads (Opportunity.Bid_Includes__c;
   FormTitan merges it verbatim). Per plan: a bold header (the plan identifier),
   then CONTINUOUS numbering — each SYSTEM is a numbered line with its component
   slots lettered a/b/c beneath it (so negotiation can say "change 2b"), and the
   plan-wide project options continue the same numbering as flat lines. Quantities
   are SPELLED OUT via a bounded 0–99 lookup (no general number-to-words needed —
   real bid quantities are small; large counts are internal pricing only, never here).
   Numbering RESTARTS per plan so a plan can be added/dropped without renumbering.
   Auto-generated: `Opportunity.Bid_Includes__c` is regenerated whenever any plan is
   saved/added/removed (OFP_BidIncludes_* triggers in ofp-cover-text.jsx) and the Bid
   Includes UI is read-only. Flows to the Builder PDF / Excel export unchanged.
   ============================================================ */
function bidNumWord(n) {
  n = Math.round(Number(n) || 0);
  if (n < 0 || n > 99) return String(n);   // outside the bid-quantity range → numeral
  const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  if (n < 20) return ones[n];
  const o = n % 10;
  return tens[Math.floor(n / 10)] + (o ? '-' + ones[o] : '');
}
function bidCap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

// Always-included standard scope that isn't modeled as a project option, so the
// generated doc reads complete like the builder examples. Equipment + options
// themselves come from the plan data; these are the fixed workmanship lines.
const BID_STD_SCOPE = [
  'Cut heat holes and framing straps',
  'Duct seal',
  'Seal all supply and return vents to protect from dust',
  'Duct test',
  'Low volt permit and wire',
];

// One system → its component slots (model code + role + location), proposal order.
function bidIncludesComponents(sys) {
  const out = [];
  const add = (code, role, loc) => { if (code) out.push(code + ' ' + role + (loc ? ' (' + loc + ')' : '')); };
  add(sys.Outdoor_Unit__c, 'Outdoor Unit');
  add(sys.Furnace__c, 'Furnace');
  add(sys.Coil__c, 'Coil');
  // Equipment location now rides on the system header (bidBuildIncludes), which also
  // covers ductless systems that have no Air Handler line — so it's dropped here to
  // avoid listing the location twice.
  add(sys.Air_Handler__c, 'Air Handler');
  add(sys.Strip_Heat__c, 'Strip Heat');
  bidSystemHeadCodes(sys).forEach(code => out.push(code + ' Indoor Unit'));
  add(sys.Thermostat__c, 'Thermostat');
  add(sys.Filter__c, 'Filter');
  return out;
}

// One system → its DM-1 zone breakdown lines (spelled counts), or [] if unzoned.
function bidIncludesZoneLines(sys) {
  if (typeof org === 'undefined' || !org.list || !sys.Id) return [];
  const zones = org.list('Opp_FP_System_Option__c', o => o.Opp_FP_System__c === sys.Id && !!o.Zone_Measure__c);
  if (!zones.length) return [];
  const fmt = (measure) => {
    const zs = zones.filter(z => z.Zone_Measure__c === measure && (Number(z.Qty__c) || 0) > 0);
    if (!zs.length) return null;
    return measure + ' zones: ' + zs.map(z => (z.Option_Name__c || 'Zone') + ' (' + bidNumWord(z.Qty__c) + ')').join(', ');
  };
  return [fmt('Supply'), fmt('Return')].filter(Boolean);
}

// One plan → its plan-wide project-option lines (INCLUDED only; priced "add as
// option" lines are excluded — they render in the Options section, matching the
// Builder PDF). Ordered by section, spelled quantity, D-5b description + location.
function bidIncludesOptionLines(ofpId) {
  if (typeof org === 'undefined' || !org.list) return [];
  const groups = (typeof BID_OPTION_GROUPS !== 'undefined') ? BID_OPTION_GROUPS : [];
  const gi = (g) => { const i = groups.indexOf(g); return i < 0 ? 999 : i; };
  const rows = org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === ofpId && (Number(p.Qty__c) || 0) > 0 && !p.Add_As_Option__c)
    .sort((a, b) => (gi(a.Option_Group__c) - gi(b.Option_Group__c)) || String(a.Item__c || '').localeCompare(String(b.Item__c || '')));
  return rows.map(p => {
    const qty = Number(p.Qty__c) || 0;
    const item = p.Item__c || p.Name || 'Item';
    // D-5b: an editable Description overrides the default wording (e.g. the fans line).
    let base;
    if (p.Description__c && p.Description__c.trim()) base = p.Description__c.trim();
    else base = bidCap(bidNumWord(qty)) + ' ' + item;
    const loc = (p.Location__c && p.Location__c.trim()) ? ' — ' + p.Location__c.trim() : '';
    return base + loc;
  });
}

// Compile the whole Opportunity → Bid Includes text (all non-draft plans).
function bidBuildIncludes(oppId) {
  if (typeof org === 'undefined' || !org.list) return '';
  const ofps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId && o.Status__c !== 'Draft')
    .sort((a, b) => String(a.Plan_Number__c || a.Name || '').localeCompare(String(b.Plan_Number__c || b.Name || '')));
  if (!ofps.length) return '';
  const multiPlan = ofps.length > 1;
  const blocks = [];
  ofps.forEach(ofp => {
    const out = [];
    if (multiPlan) {
      // Header line carries no leading number → the PDF renders it bold. Single-plan
      // bids skip the header and just start at 1 (Matt: collapse to flat 1…N).
      const id = ofp.Plan_Number__c ? ('Plan ' + ofp.Plan_Number__c) : (ofp.Name || 'Plan');
      const nm = (ofp.Name && ofp.Name !== ofp.Plan_Number__c) ? ' — "' + ofp.Name + '"' : '';
      out.push(id + nm);
    }
    let n = 0;
    const systems = org.list('Opp_FP_System__c', s => s.Opportunity_Floor_Plan__c === ofp.Id)
      .sort((a, b) => (Number(a.System_Number__c) || 0) - (Number(b.System_Number__c) || 0));
    systems.forEach(sys => {
      n++;
      const brand = sys.Equipment_Brand__c || '';
      const label = (sys.Name && sys.Name.trim()) ? sys.Name.trim()
        : ((brand ? brand + ' ' : '') + (sys.Equipment_Type__c || 'System') + ' system');
      // Square footage + equipment location on the system header — plain parenthetical
      // to match the existing Bid Includes style (no table/ASCII formatting).
      const sysSqft = Number(sys.System_Square_Footage__c) || 0;
      const sysLoc = (sys.Air_Handler_Location__c === 'Other')
        ? String(sys.Air_Handler_Location_Custom__c || '').trim()
        : String(sys.Air_Handler_Location__c || '').trim();
      const sysMeta = [sysSqft > 0 ? sysSqft.toLocaleString() + ' sqft' : null, sysLoc || null].filter(Boolean);
      out.push(n + '. ' + label + (sysMeta.length ? ' (' + sysMeta.join(', ') + ')' : '') + ':');
      let li = 0;   // a, b, c … across components then zone lines
      bidIncludesComponents(sys).forEach(c => { out.push('    ' + String.fromCharCode(97 + li) + '. ' + c); li++; });
      bidIncludesZoneLines(sys).forEach(z => { out.push('    ' + String.fromCharCode(97 + li) + '. ' + z); li++; });
    });
    bidIncludesOptionLines(ofp.Id).forEach(txt => { n++; out.push(n + '. ' + txt); });
    BID_STD_SCOPE.forEach(txt => { n++; out.push(n + '. ' + txt); });
    blocks.push(out.join('\n'));
  });
  return blocks.join('\n\n');
}
if (typeof window !== 'undefined') { window.bidBuildIncludes = bidBuildIncludes; }

// Bid Matrix → Excel (builder bid column layout from the KB Home / DR Horton sheet)
// @apex-equivalent: BidExportService.matrixCsv(Id opportunityId)
function bidExportMatrixCsv(oppId, adjMap) {
  const opp = org.get('Opportunity', oppId);
  const ofps = org.list('Opportunity_Floor_Plan__c', o => o.Opportunity__c === oppId);
  const esc = (v) => { const s = (v == null ? '' : String(v)); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = bidofps_rows(ofps, adjMap);
  const dominantBrand = rows[0] ? rows[0].brand : 'Bryant';
  const dateStr = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const out = [];
  out.push(esc('Pricing for homes permitted under 2021 Energy Code'));
  out.push(esc('Bid Matrix — ' + dominantBrand + ' Equipment  ·  ' + dateStr));
  out.push('');
  const header = ['Plan', 'Sq Ft', 'Bid Hr', dominantBrand + ' Outdoor Unit', 'Coil', 'Air-Handler', 'Furnace', 'Strip-Heat', 'Indoor Heads', 'Supply/Return', 'Bid Price', 'Notes'];
  out.push(header.map(esc).join(','));
  let grand = 0;
  rows.forEach(r => {
    grand += r.adjPrice;
    // Multi-system plans stack each system's value in-cell (newline-joined; esc()
    // quotes it so Excel renders the lines stacked within the cell).
    const _sys = (fn) => (r.systems && r.systems.length ? r.systems.map(fn).filter(Boolean).join('\n') : '');
    out.push([r.plan, r.sqft, r.hr,
      _sys(s => s.Outdoor_Unit__c) || r.outdoor,
      _sys(s => s.Coil__c),
      _sys(s => s.Air_Handler__c),
      _sys(s => s.Furnace__c),
      _sys(s => s.Strip_Heat__c) || r.stripHeat,
      _sys(s => { const h = bidSystemHeadCodes(s); return h.length ? h.join(' / ') : ''; }),
      _sys(s => (Number(s.Supply_Count__c) || 0) + '/' + (Number(s.Return_Count__c) || 0)) || (r.supplies + '/' + r.returns),
      '$' + r.adjPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), r.notes].map(esc).join(','));
  });
  // C5/SQ-4/Q8: boilerplate is data-driven from Opp rich-text fields (not hard-coded).
  // Falls back to the static constants only when the Opp fields are blank (e.g., non-NC opps).
  const _inclRaw  = (opp?.Bid_Includes__c || '').trim();
  const _notesRaw = (opp?.Bid_Notes__c    || '').trim();
  const _exclRaw  = (opp?.Bid_Exclusions__c    || '').trim();
  const _pmtRaw   = (opp?.Bid_Payment_Terms__c || '').trim();
  const _splitLines = (raw, fallbackArr) =>
    raw ? raw.split('\n').map(l => l.trim()).filter(Boolean)
         : fallbackArr.map((x, i) => (i + 1) + '.  ' + x);
  const bidIncLines  = _splitLines(_inclRaw,  BID_INCLUDES);
  const bidNoteLines = _splitLines(_notesRaw, BID_NOTES);
  const bidExclLines = _exclRaw  ? _exclRaw.split('\n').map(l => l.trim()).filter(Boolean) : [];
  const bidPmtLines  = _pmtRaw   ? _pmtRaw.split('\n').map(l => l.trim()).filter(Boolean) : [];

  out.push('');
  out.push(esc('Bid Includes:'));
  bidIncLines.forEach(x => out.push(esc(x)));
  out.push('');
  out.push(esc('Notes:'));
  bidNoteLines.forEach(x => out.push(esc(x)));
  if (bidExclLines.length) {
    out.push('');
    out.push(esc('Exclusions:'));
    bidExclLines.forEach(x => out.push(esc(x)));
  }
  if (bidPmtLines.length) {
    out.push('');
    out.push(esc('Payment Terms:'));
    bidPmtLines.forEach(x => out.push(esc(x)));
  }
  // Priced options from Project-Option records (C5) — grouped by item + price,
  // with the applicable plans listed beneath each (instead of one row per plan).
  const _optMap = new Map();
  ofps.forEach(o => org.list('Opp_FP_Project_Option__c', p => p.Opportunity_Floor_Plan__c === o.Id && (Number(p.Qty__c)||0) > 0)
    .forEach(p => {
      const item = p.Item__c || p.Name || 'Option';
      const price = bidOptionTotal(p);
      const key = item + '|' + price;
      if (!_optMap.has(key)) _optMap.set(key, { item, price, plans: [] });
      _optMap.get(key).plans.push(o.Plan_Number__c || o.Name);
    }));
  const _optLines = [];
  Array.from(_optMap.values())
    .sort((a, b) => a.item.localeCompare(b.item))
    .forEach(g => {
      _optLines.push('  ' + g.item + '   ADD: $' + g.price.toFixed(2));
      _optLines.push('      Plans: ' + g.plans.join(', '));
    });
  if (_optLines.length) {
    out.push('');
    out.push(esc('Options (priced):'));
    _optLines.forEach(x => out.push(esc(x)));
  }
  const name = ((opp && opp.Name) || 'Bid') + ' — Builder Bid Matrix.csv';
  bidDownload(name, '\uFEFF' + out.join('\n'), 'text/csv;charset=utf-8');
  pushToast({ msg: 'Exported builder Bid Matrix → ' + name, kind: 'success' });
}
// shared row builder with adjustment applied
function bidofps_rows(ofps, adjMap) {
  return ofps.map(o => {
    const r = bidPlanRow(o);
    const adj = adjMap && adjMap[o.Id] != null ? adjMap[o.Id] : 0;
    r.adj = adj;
    r.adjPrice = Math.round(r.price * (1 + adj / 100) * 100) / 100;
    return r;
  });
}

/* ------------------------------------------------------------------
   bidPicklistOptions — single source of truth for Bid LWC dropdown
   options. Reads the field's picklist values from the live schema
   (window.__POC__.schema) so values added/edited in the Schema Editor
   flow through automatically. Falls back to the curated list ONLY when
   the schema field isn't a picklist (e.g. Text fields that just want a
   suggested set), so we never render an empty dropdown. Exposed on
   window so the other Bid LWC files share this one implementation.
   ------------------------------------------------------------------ */
function bidPicklistOptions(sobj, field, fallback) {
  try {
    var sc = (typeof window !== 'undefined' && window.__POC__ && window.__POC__.schema) ? window.__POC__.schema : null;
    var fd = sc && sc.objects && sc.objects[sobj] && sc.objects[sobj].fields ? sc.objects[sobj].fields[field] : null;
    if (fd && (fd.type === 'Picklist' || fd.type === 'MultiselectPicklist')) {
      var vals = (fd.picklistValues || fd.values || [])
        .map(function (v) { return typeof v === 'string' ? v : (v.fullName || v.value || v.label); })
        .filter(Boolean);
      if (vals.length) return vals;
    }
  } catch (e) { /* fall through to curated fallback */ }
  return fallback || [];
}
window.bidPicklistOptions = bidPicklistOptions;

window.bidRound2 = bidRound2;
window.bidAllEquipment = bidAllEquipment;
window.bidEligibleEquipment = bidEligibleEquipment;
window.bidEquipCost = bidEquipCost;
window.bidLaborLines = bidLaborLines;
window.bidLaborBase = bidLaborBase;
window.bidEquipSaleOverride = bidEquipSaleOverride;
window.bidComponentRows = bidComponentRows;
window.bidComponentSell = bidComponentSell;
window.bidHeadsSell = bidHeadsSell;
window.bidOutdoorSale = bidOutdoorSale;
window.bidHasEquipment = bidHasEquipment;
window.bidEquipSellPerUnit = bidEquipSellPerUnit;
window.bidEquipListPerUnit = bidEquipListPerUnit;
window.bidSystemEquipLine = bidSystemEquipLine;
window.bidBackfillSalePrices = bidBackfillSalePrices;
window.bidReactSalesToMarkup = bidReactSalesToMarkup;
window.BID_COMPONENT_SALE_FIELDS = BID_COMPONENT_SALE_FIELDS;
window.BID_HEAD_SALE_FIELDS = BID_HEAD_SALE_FIELDS;
window.BID_ALL_SALE_FIELDS = BID_ALL_SALE_FIELDS;
window.bidSystemTotal = bidSystemTotal;
window.bidOptionTotal = bidOptionTotal;
window.BID_IFTTT_RULES = BID_IFTTT_RULES;
window.bidApplyIftttRules = bidApplyIftttRules;
window.bidApplyIftt = bidApplyIftt;
window.bidAhriLookup = bidAhriLookup;
window.bidSnapshotBundle = bidSnapshotBundle;
window.bidPlanRow = bidPlanRow;
window.bidofps_rows = bidofps_rows;
window.bidExportMatrixCsv = bidExportMatrixCsv;
window.BID_BRANDS = BID_BRANDS;
window.BID_TYPES_ELECTRIC = BID_TYPES_ELECTRIC;
window.BID_TYPES_GAS = BID_TYPES_GAS;
window.BID_FAN_UPGRADES = BID_FAN_UPGRADES;
window.BID_CUSTOM_GASLINE_DEFAULT = BID_CUSTOM_GASLINE_DEFAULT;
window.BID_OPTION_GROUPS = BID_OPTION_GROUPS;
window.BID_GROUP_LABEL = BID_GROUP_LABEL;
window.BID_GROUP_ALLOWS_CUSTOM = BID_GROUP_ALLOWS_CUSTOM;
window.BID_OPTION_PRESETS = BID_OPTION_PRESETS;
window.BID_INCLUDES = BID_INCLUDES;
window.BID_NOTES = BID_NOTES;
window.BID_EXCLUSIONS = BID_EXCLUSIONS;
window.BID_PAYMENT_TERMS = BID_PAYMENT_TERMS;
window.BID_OPTIONS_TEMPLATE = BID_OPTIONS_TEMPLATE;
window.BID_HOUR_RATE = BID_HOUR_RATE;
