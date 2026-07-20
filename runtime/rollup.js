/**
 * POC Cloud runtime — Formula + Rollup engine.
 *
 * Slice I. Replaces every hand-wired recomputeQuoteTotals / computePlanRollup
 * call with a declarative engine that reads schema, subscribes to org
 * mutations, and recalculates every dependent rollup/formula across connected
 * objects — deterministically, idempotently, without infinite loops.
 *
 * Inputs (from schema.json per CONVENTIONS §1.3):
 *
 *   Formula field:
 *     { type: 'Formula', returnType: 'Number'|'Currency'|..., formula: 'Quantity * UnitPrice' }
 *
 *   Rollup field:
 *     { type: 'Rollup',
 *       summaryForeignKey: 'QuoteId',          // lookup/master-detail on child
 *       summarizedField: 'TotalPrice',          // omit for COUNT
 *       summaryOperation: 'SUM'|'MIN'|'MAX'|'COUNT'|'AVG',
 *       summaryFilterItems?: [{field, operation, value}]   // simple equals only for now
 *     }
 *
 *   The child object is inferred by looking up the summaryForeignKey on every
 *   object in the schema and matching referenceTo = <parent sobj>.
 *
 * Contract:
 *   initRollupEngine({ org, schema, clock? }) -> { recomputeAll, debug, teardown }
 *     - Builds dependency graph + topo order, wipes cycles loudly.
 *     - Runs a full backfill pass (every formula + every rollup on every record).
 *     - Subscribes to org create/update/delete and re-drives affected fields.
 *     - Returns a teardown() for tests; also exposes debug() for inspection.
 *
 * Loop control:
 *   - Engine sets _batchActive = true while it's mutating. The org.js subscriber
 *     wrapper passes a { _internal: true } flag on engine-originated events so
 *     the subscriber skips self-fires.
 *   - Per-pass depth cap of MAX_DEPTH prevents pathological dep chains.
 *   - Rollups compare prior value with new value and skip no-op writes — this
 *     short-circuits the common stable case without relying on the depth cap.
 */

import { parse as parseFormula, evaluate as evaluateFormula } from './formula.js';

const MAX_DEPTH = 16;
const ROLLUP_OPS = new Set(['SUM', 'MIN', 'MAX', 'COUNT', 'AVG']);

// ------------------------------------------------------------------
// Helpers.
// ------------------------------------------------------------------

function qualify(sobj, field) { return sobj + '.' + field; }

function isComputedType(t) { return t === 'Formula' || t === 'Rollup'; }

function approxEqual(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  if (typeof a === 'number' && typeof b === 'number') {
    // Rollup arithmetic accumulates float noise; collapse sub-cent drift.
    return Math.abs(a - b) < 0.005;
  }
  return false;
}

// ------------------------------------------------------------------
// Graph builder.
// ------------------------------------------------------------------

function buildGraph(schema) {
  const formulaFields = new Map();  // 'Sobj.Field' -> { sobj, field, ast, deps:Set<local field>, def }
  const rollupFields  = new Map();  // 'Sobj.Field' -> { sobj, field, childSobj, fkField, op, sumField, filters, def }
  const parseErrors   = [];

  const objects = schema.objects || {};

  // Pass 1 — formulas. Parse expression; collect local field deps.
  for (const [sobj, objSchema] of Object.entries(objects)) {
    for (const [fname, fdef] of Object.entries(objSchema.fields || {})) {
      if (fdef.type !== 'Formula') continue;
      if (!fdef.formula) {
        parseErrors.push({ sobj, field: fname, reason: 'missing formula expression' });
        continue;
      }
      try {
        const { ast, deps } = parseFormula(fdef.formula);
        formulaFields.set(qualify(sobj, fname), {
          sobj, field: fname, ast,
          deps: new Set(Array.from(deps)),   // local-field names (bare identifiers)
          def: fdef,
        });
      } catch (e) {
        parseErrors.push({ sobj, field: fname, reason: e.message });
      }
    }
  }

  // Pass 2 — rollups. Resolve child sobj via FK referenceTo == parent sobj.
  for (const [sobj, objSchema] of Object.entries(objects)) {
    for (const [fname, fdef] of Object.entries(objSchema.fields || {})) {
      if (fdef.type !== 'Rollup') continue;
      const fk = fdef.summaryForeignKey;
      const op = (fdef.summaryOperation || '').toUpperCase();
      if (!fk) {
        parseErrors.push({ sobj, field: fname, reason: 'rollup missing summaryForeignKey' });
        continue;
      }
      if (!ROLLUP_OPS.has(op)) {
        parseErrors.push({ sobj, field: fname, reason: `rollup op ${op} not supported` });
        continue;
      }
      // Find the child sobj whose FK field references this parent sobj.
      // Optional `summaryObject` hint disambiguates when multiple children share
      // the same FK name pointing at the parent (e.g. WorkOrder has both
      // ServiceAppointment.WorkOrderId and WorkOrderLineItem.WorkOrderId).
      let childSobj = null;
      const hint = fdef.summaryObject || null;
      const candidates = hint
        ? (objects[hint] ? [[hint, objects[hint]]] : [])
        : Object.entries(objects);
      for (const [candidate, csSchema] of candidates) {
        const cf = (csSchema.fields || {})[fk];
        if (!cf) continue;
        if ((cf.type === 'Lookup' || cf.type === 'MasterDetail') && cf.referenceTo === sobj) {
          childSobj = candidate;
          break;
        }
      }
      if (!childSobj) {
        parseErrors.push({
          sobj, field: fname,
          reason: `rollup FK ${fk} has no child object pointing at ${sobj}`,
        });
        continue;
      }
      rollupFields.set(qualify(sobj, fname), {
        sobj, field: fname,
        childSobj,
        fkField: fk,
        op,
        sumField: fdef.summarizedField || null,   // omit for COUNT
        filters: Array.isArray(fdef.summaryFilterItems) ? fdef.summaryFilterItems : [],
        def: fdef,
      });
    }
  }

  // Build reverse index: src 'Sobj.Field' -> Set<dst 'Sobj.Field'>.
  const dependents = new Map();
  const addEdge = (from, to) => {
    let set = dependents.get(from);
    if (!set) { set = new Set(); dependents.set(from, set); }
    set.add(to);
  };

  // Formula edges: every local dep on Sobj contributes an edge.
  for (const [target, f] of formulaFields.entries()) {
    for (const dep of f.deps) {
      addEdge(qualify(f.sobj, dep), target);
    }
  }

  // Rollup edges:
  //   - change to child.sumField recomputes parent.rollup (SUM/MIN/MAX/AVG).
  //   - change to child.fkField recomputes parent.rollup (reparent).
  //   - change to a filtered field recomputes if filters reference it.
  // COUNT depends only on fk membership, not on sumField.
  for (const [target, r] of rollupFields.entries()) {
    if (r.sumField) addEdge(qualify(r.childSobj, r.sumField), target);
    addEdge(qualify(r.childSobj, r.fkField), target);
    for (const fi of r.filters) {
      if (fi && fi.field) addEdge(qualify(r.childSobj, fi.field), target);
    }
  }

  // Build the DAG for topo sort — nodes are the computed fields.
  const nodes = new Set([
    ...formulaFields.keys(),
    ...rollupFields.keys(),
  ]);

  // Edge from A → B if B depends on A AND A is itself computed.
  const adj = new Map();              // A -> Set<B>, computed only
  const indeg = new Map();
  for (const n of nodes) { adj.set(n, new Set()); indeg.set(n, 0); }
  for (const [src, dsts] of dependents.entries()) {
    if (!nodes.has(src)) continue;
    for (const dst of dsts) {
      if (!nodes.has(dst)) continue;
      if (!adj.get(src).has(dst)) {
        adj.get(src).add(dst);
        indeg.set(dst, (indeg.get(dst) || 0) + 1);
      }
    }
  }

  // Kahn's algorithm.
  const order = [];
  const queue = [];
  for (const n of nodes) if ((indeg.get(n) || 0) === 0) queue.push(n);
  while (queue.length) {
    const n = queue.shift();
    order.push(n);
    for (const m of adj.get(n)) {
      indeg.set(m, indeg.get(m) - 1);
      if (indeg.get(m) === 0) queue.push(m);
    }
  }

  const cycles = [];
  if (order.length !== nodes.size) {
    for (const n of nodes) {
      if (!order.includes(n)) cycles.push(n);
    }
  }

  return {
    formulaFields,
    rollupFields,
    dependents,
    topoOrder: order,
    cycles,
    parseErrors,
  };
}

// ------------------------------------------------------------------
// Engine.
// ------------------------------------------------------------------

export function initRollupEngine({ org, schema, clock }) {
  const graph = buildGraph(schema);

  if (graph.cycles.length) {
    // eslint-disable-next-line no-console
    console.error('[rollup] dependency cycle detected — engine refusing to start:', graph.cycles);
    throw new Error('[rollup] dependency cycle detected: ' + graph.cycles.join(', '));
  }
  if (graph.parseErrors.length) {
    // eslint-disable-next-line no-console
    console.warn('[rollup] parse/resolution warnings:', graph.parseErrors);
  }

  let batchActive = false;
  let unsubscribe = null;

  const formulaCtxFor = (sobj, record) => ({
    get: (ref) => {
      // Simple identifier → same-object field. Dot-paths are deferred to Phase 3.
      if (ref.includes('.')) {
        // Best-effort: if first segment is a field on this sobj holding a
        // record ref, hop once and read the second segment. Good enough for
        // `Opportunity.Amount` style refs on a Quote.
        const [rel, field] = ref.split('.', 2);
        const objSchema = schema.objects[sobj];
        const fdef = objSchema && objSchema.fields && objSchema.fields[rel];
        if (fdef && (fdef.type === 'Lookup' || fdef.type === 'MasterDetail')) {
          const tgtId = record[rel];
          if (!tgtId) return null;
          const tgt = org.get(tgtId);
          return tgt ? tgt[field] ?? null : null;
        }
        return null;
      }
      return record[ref] ?? null;
    },
    today: () => (clock && clock.today()) || new Date().toISOString().slice(0, 10),
  });

  // --- write helpers ---
  function writeComputed(sobj, id, patch) {
    // Skip if no diffs against current values.
    const current = org.get(sobj, id);
    if (!current) return false;
    const delta = {};
    for (const [k, v] of Object.entries(patch)) {
      if (!approxEqual(current[k], v)) delta[k] = v;
    }
    if (Object.keys(delta).length === 0) return false;
    // Mark as internal so our own subscriber skips re-entrance.
    org.update(sobj, id, delta, { _internal: true });
    return true;
  }

  // --- formula compute on a single record ---
  function computeFormula(target, record) {
    const f = graph.formulaFields.get(target);
    if (!f) return null;
    const ctx = formulaCtxFor(f.sobj, record);
    try {
      return evaluateFormula(f.ast, ctx);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn(`[rollup] formula ${target} on ${record.Id} errored:`, e.message);
      return null;
    }
  }

  // --- rollup compute for one parent record ---
  function computeRollup(target, parentId) {
    const r = graph.rollupFields.get(target);
    if (!r) return null;
    const children = org.query(r.childSobj, {
      where: (row) => {
        if (row[r.fkField] !== parentId) return false;
        for (const fi of r.filters) {
          if (!fi || !fi.field) continue;
          if ((fi.operation || 'equals') === 'equals' && row[fi.field] !== fi.value) return false;
        }
        return true;
      },
    });
    if (r.op === 'COUNT') return children.length;
    if (children.length === 0) {
      return r.op === 'SUM' || r.op === 'AVG' ? 0 : null;
    }
    const vals = children.map(c => Number(c[r.sumField]) || 0);
    if (r.op === 'SUM') return vals.reduce((a, b) => a + b, 0);
    if (r.op === 'MIN') return Math.min(...vals);
    if (r.op === 'MAX') return Math.max(...vals);
    if (r.op === 'AVG') return vals.reduce((a, b) => a + b, 0) / vals.length;
    return null;
  }

  // --- recompute a computed field for a specific (parent) record ---
  function applyCompute(target, recordId) {
    if (graph.formulaFields.has(target)) {
      const [sobj, field] = target.split('.');
      const rec = org.get(sobj, recordId);
      if (!rec) return false;
      const v = computeFormula(target, rec);
      return writeComputed(sobj, recordId, { [field]: v });
    }
    if (graph.rollupFields.has(target)) {
      const [sobj, field] = target.split('.');
      const v = computeRollup(target, recordId);
      return writeComputed(sobj, recordId, { [field]: v });
    }
    return false;
  }

  // --- propagate changes out from a (sobj, changedFieldList, recordId) ---
  //     returns an iteration queue of [target, parentRecordId] pairs we need
  //     to evaluate.
  function collectImpact(sobj, record, changedFields, opts = {}) {
    const { oldRecord = null } = opts;
    const jobs = new Map();  // target -> Set<parentRecordId>
    const addJob = (target, parentId) => {
      if (!parentId) return;
      let set = jobs.get(target);
      if (!set) { set = new Set(); jobs.set(target, set); }
      set.add(parentId);
    };

    for (const cf of changedFields) {
      const src = qualify(sobj, cf);
      const dsts = graph.dependents.get(src);
      if (!dsts) continue;

      for (const dst of dsts) {
        // Formula dependent → same record.
        if (graph.formulaFields.has(dst)) {
          addJob(dst, record.Id);
          continue;
        }
        // Rollup dependent → parent id lives in the FK on this record
        // (and, if the FK itself changed, on the old record too).
        if (graph.rollupFields.has(dst)) {
          const r = graph.rollupFields.get(dst);
          const newParent = record[r.fkField];
          addJob(dst, newParent);
          if (oldRecord && oldRecord[r.fkField] && oldRecord[r.fkField] !== newParent) {
            addJob(dst, oldRecord[r.fkField]);
          }
        }
      }
    }

    return jobs;
  }

  // --- execute a jobs map, topologically ordered ---
  function runJobs(jobs, depth = 0) {
    if (depth > MAX_DEPTH) {
      // eslint-disable-next-line no-console
      console.warn('[rollup] max depth reached — aborting cascade');
      return;
    }

    batchActive = true;
    try {
      const topoIndex = new Map(graph.topoOrder.map((n, i) => [n, i]));
      const sortedTargets = Array.from(jobs.keys()).sort(
        (a, b) => (topoIndex.get(a) ?? 0) - (topoIndex.get(b) ?? 0),
      );

      const followups = new Map();

      for (const target of sortedTargets) {
        const ids = jobs.get(target);
        for (const recordId of ids) {
          const wrote = applyCompute(target, recordId);
          if (!wrote) continue;

          // The write may have changed a field that other computed fields
          // depend on. Queue those.
          const [targetSobj, targetField] = target.split('.');
          const parentRec = org.get(targetSobj, recordId);
          if (!parentRec) continue;
          const nextImpact = collectImpact(targetSobj, parentRec, [targetField], {});
          for (const [t, idSet] of nextImpact.entries()) {
            let bucket = followups.get(t);
            if (!bucket) { bucket = new Set(); followups.set(t, bucket); }
            for (const id of idSet) bucket.add(id);
          }
        }
      }

      if (followups.size) runJobs(followups, depth + 1);
    } finally {
      if (depth === 0) batchActive = false;
    }
  }

  // --- full backfill pass ---
  function recomputeAll() {
    batchActive = true;
    try {
      // Walk computed fields in topological order; for each, iterate every
      // record on its sobj and (re)compute.
      for (const target of graph.topoOrder) {
        const [sobj /* , field */] = target.split('.');
        const recs = org.getAll(sobj);
        for (const rec of recs) applyCompute(target, rec.Id);
      }
    } finally {
      batchActive = false;
    }
  }

  // --- subscribe to org events ---
  function onEvent(ev) {
    if (!ev || ev._internal) return;
    if (batchActive) return;

    if (ev.type === 'create') {
      const rec = ev.record;
      // Treat as "every field of this new record is 'changed'" for impact.
      const fields = Object.keys(rec || {});
      const jobs = collectImpact(ev.object, rec, fields);
      // Formula on self — only evaluate if any of this object's formulas
      // exist and their deps overlap the create payload.
      for (const [target, f] of graph.formulaFields.entries()) {
        if (f.sobj !== ev.object) continue;
        let bucket = jobs.get(target);
        if (!bucket) { bucket = new Set(); jobs.set(target, bucket); }
        bucket.add(rec.Id);
      }
      runJobs(jobs);
      return;
    }

    if (ev.type === 'update') {
      const changed = ev.changedFields || [];
      const jobs = collectImpact(ev.object, ev.record, changed, { oldRecord: ev.before });
      // Self formulas whose deps include any changed field.
      for (const [target, f] of graph.formulaFields.entries()) {
        if (f.sobj !== ev.object) continue;
        const overlaps = changed.some(cf => f.deps.has(cf));
        if (!overlaps) continue;
        let bucket = jobs.get(target);
        if (!bucket) { bucket = new Set(); jobs.set(target, bucket); }
        bucket.add(ev.record.Id);
      }
      runJobs(jobs);
      return;
    }

    if (ev.type === 'delete') {
      // Deleted records: propagate impact to parent rollups via their FKs.
      const jobs = new Map();
      for (const d of (ev.deleted || [])) {
        if (!d.record) continue;
        const fields = Object.keys(d.record);
        const impact = collectImpact(d.object, d.record, fields);
        for (const [target, idSet] of impact.entries()) {
          let bucket = jobs.get(target);
          if (!bucket) { bucket = new Set(); jobs.set(target, bucket); }
          for (const id of idSet) bucket.add(id);
        }
      }
      // Nulled-out FKs (SetNull cascade): old parent's rollup must refresh.
      for (const n of (ev.nulled || [])) {
        // n = { id, object, field, oldValue? } — need oldValue to reach the old parent.
        if (!n.oldValue) continue;
        for (const [target, r] of graph.rollupFields.entries()) {
          if (r.childSobj !== n.object || r.fkField !== n.field) continue;
          let bucket = jobs.get(target);
          if (!bucket) { bucket = new Set(); jobs.set(target, bucket); }
          bucket.add(n.oldValue);
        }
      }
      if (jobs.size) runJobs(jobs);
      return;
    }

    if (ev.type === 'reset') {
      // Store just got rehydrated; re-run the full backfill so computed
      // fields are consistent with the new record set.
      recomputeAll();
    }
  }

  unsubscribe = org.subscribe(onEvent);

  // Initial backfill — makes stale cached computed values self-correct.
  recomputeAll();

  return {
    recomputeAll,
    debug: () => ({
      formulas: Array.from(graph.formulaFields.keys()),
      rollups: Array.from(graph.rollupFields.keys()),
      dependents: Object.fromEntries(
        Array.from(graph.dependents.entries()).map(([k, v]) => [k, Array.from(v)]),
      ),
      topoOrder: graph.topoOrder,
      parseErrors: graph.parseErrors,
    }),
    teardown: () => {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
    },
  };
}

// Exported for tests.
export { buildGraph };
export default initRollupEngine;
