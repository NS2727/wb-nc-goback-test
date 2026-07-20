/**
 * POC Cloud runtime — Automation / Trigger layer.
 *
 * Slice M.3. Generic "Apex trigger" analog that lets an engagement register
 * declarative before/after hooks on org mutations. Mirrors the shape of
 * rollup.js (subscribe to org events, react, optionally mutate) but the
 * registration surface is open-ended so engagement authors can encode
 * domain rules (e.g. WES/Bob's "Closed Won opens a Project") without
 * touching runtime code.
 *
 * Contract:
 *
 *   initTriggers({ org, schema }) -> { register, dispose, list, debug }
 *
 *   register({ name, object, when, fields?, handler })
 *     - name:    unique label for the trigger (used in logs)
 *     - object:  apiName of the sobject whose events this trigger watches
 *     - when:    'afterInsert' | 'afterUpdate' | 'afterDelete'
 *     - fields?: (afterUpdate only) array of apiNames — fires only if at
 *                least one field in `fields` is in ev.changedFields
 *     - handler: ({ org, ev, schema }) => void
 *                May freely create/update/delete records. Return value ignored.
 *
 * Loop control:
 *   - During handler execution, batchActive is set. Any org mutation the
 *     handler performs re-enters this subscriber; the re-entry short-
 *     circuits on batchActive so handlers can't recursively fire each
 *     other within a single dispatch tick. (Rollup, permissions, and UI
 *     subscribers have their own channels and still see the events.)
 *   - Handler errors are caught and logged — a thrown trigger must not
 *     break the caller's org mutation or the rest of the subscriber chain.
 *
 * Explicit non-goals for this phase:
 *   - No `beforeInsert` / `beforeUpdate` validation hooks. The existing
 *     `org._validate` path handles schema-shape validation; domain
 *     validation can be added later if a demo requires it.
 *   - No trigger ordering guarantees within a single (object, when) tuple.
 *     Register-order is the de facto order; don't depend on it across
 *     engagements.
 *   - No transaction / rollback semantics. A failed handler leaves
 *     partial writes in place — acceptable for a POC runtime.
 */

export function initTriggers({ org, schema }) {
  const handlers = [];
  let batchActive = false;
  let unsubscribe = null;

  function register(spec) {
    if (!spec || typeof spec !== 'object') {
      throw new Error('triggers.register: spec must be an object');
    }
    const { name, object, when, fields, handler,
            description, triggers, defaultEnabled } = spec;
    if (!name)    throw new Error('triggers.register: name is required');
    if (!object)  throw new Error(`triggers.register[${name}]: object is required`);
    if (!when)    throw new Error(`triggers.register[${name}]: when is required`);
    if (typeof handler !== 'function') {
      throw new Error(`triggers.register[${name}]: handler must be a function`);
    }
    if (!['afterInsert', 'afterUpdate', 'afterDelete'].includes(when)) {
      throw new Error(`triggers.register[${name}]: unsupported when='${when}'`);
    }
    // Sanity-check object exists in the schema so typos surface at boot.
    if (!(schema.objects || {})[object]) {
      console.warn(
        `[triggers] register[${name}] targets unknown object '${object}' — ` +
        `handler will never fire. Check schema.objects or manifest.activeModules.`
      );
    }
    handlers.push({
      name, object, when,
      fields: fields || null,
      handler,
      // Demo-controls metadata (T7.2). Optional — pre-existing automations
      // without these still register, just won't carry rich descriptions in
      // the Automations panel.
      description: description || '',
      triggers: triggers || '',
      defaultEnabled: defaultEnabled !== false, // default true
    });
  }

  function onEvent(ev) {
    if (!ev) return;
    if (ev._internal) return;        // skip engine-internal writes (rollup, etc.)
    if (batchActive) return;         // skip re-entrance from our own handlers

    const matching = handlers.filter(h => h.object === ev.object);
    if (!matching.length) return;

    for (const h of matching) {
      if (h.when === 'afterInsert' && ev.type !== 'create') continue;
      if (h.when === 'afterUpdate' && ev.type !== 'update') continue;
      if (h.when === 'afterDelete' && ev.type !== 'delete') continue;

      // afterUpdate field filter — only fire if a watched field actually changed
      if (h.when === 'afterUpdate' && h.fields) {
        const changed = ev.changedFields || [];
        const overlap = changed.some(f => h.fields.includes(f));
        if (!overlap) continue;
      }

      // Demo Controls gate (T7.2). The Automations panel exposes a per-
      // automation toggle; a flipped-off automation simply skips here.
      // Falls back to the registered defaultEnabled if no override is set.
      try {
        const gate = (typeof window !== 'undefined' && window.__POC__ && window.__POC__.isAutomationEnabled)
          ? window.__POC__.isAutomationEnabled
          : null;
        if (gate && !gate(h.name, h.defaultEnabled)) {
          console.info(`[triggers] ${h.name} skipped — disabled in Demo Controls.`);
          continue;
        }
      } catch (_) { /* fall through and run the handler */ }

      batchActive = true;
      try {
        h.handler({ org, ev, schema });
      } catch (err) {
        console.error(`[triggers] ${h.name} threw:`, err);
      } finally {
        batchActive = false;
      }
    }
  }

  unsubscribe = org.subscribe(onEvent);

  return {
    register,
    list() {
      return handlers.map(h => ({
        name: h.name, object: h.object, when: h.when, fields: h.fields,
      }));
    },
    // Full metadata for the Demo Controls Automations panel — same as list()
    // plus description / triggers / defaultEnabled.
    metadata() {
      return handlers.map(h => ({
        name: h.name, object: h.object, when: h.when, fields: h.fields,
        description: h.description, triggers: h.triggers,
        defaultEnabled: h.defaultEnabled,
      }));
    },
    debug() {
      return { batchActive, handlerCount: handlers.length };
    },
    dispose() {
      if (unsubscribe) unsubscribe();
      unsubscribe = null;
      handlers.length = 0;
    },
  };
}
