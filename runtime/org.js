/**
 * POC Cloud runtime — org core.
 *
 * Engagement-agnostic data store. Hydrates from schema.json + seed.json, persists
 * edits to LocalStorage (or in-memory when unavailable), and exposes a Salesforce-
 * shaped CRUD surface (create/update/delete/get/query). The renderer and the admin
 * viewers consume this module — nothing here knows about React, the DOM, or any
 * specific engagement.
 *
 * Runtime invariants (see docs/CONVENTIONS.md for authoring rules):
 *   - Required fields are populated on create.
 *   - Picklist values match declared fullNames.
 *   - Lookup/MasterDetail targets exist and point at the declared referenceTo.
 *   - Delete cascades per field deleteConstraint (Cascade / Restrict / SetNull).
 *
 * Storage key: `poccloud:<slug>:v<seedVersion>`. Bumping seedVersion in the
 * manifest forces a clean reset on the next boot.
 *
 * URL reset hooks (browser only):
 *   ?reset=all                 — wipe everything and rehydrate from seed
 *   ?reset=Opportunity,Quote   — wipe only those objects and their cascades
 *
 * API:
 *   const org = createOrg();
 *   await org.init({ schema, seed, slug, seedVersion, storage, url });
 *   org.create(objectName, fields)                 -> record
 *   org.update(id, fields) | (sobj, id, fields)    -> record
 *   org.delete(id) | (sobj, id)                    -> { deleted, nulled }
 *   org.get(id) | (sobj, id)                       -> record | null
 *   org.getAll(objectName)                         -> record[]
 *
 *   The (sobj, id) forms are accepted for compatibility with the legacy
 *   demo and the compat shim in runtime/app.jsx. When sobj is supplied, it
 *   is validated against the record's objectName; a mismatch returns null
 *   (get) or throws (update/delete). Pass a single id to skip the check.
 *   org.query(objectName, options)    -> record[]
 *   org.describe(objectName)          -> schema fragment
 *   org.reset(objectName?)            -> void
 *   org.subscribe(fn)                 -> unsubscribe
 *
 * Design notes:
 *   - Keeps a single flat Id index across every object for O(1) polymorphic
 *     resolution (Task.WhatId, FeedItem.ParentId, etc.).
 *   - Deep-clones records on both ingress and egress so callers can mutate freely
 *     without trampling the store.
 *   - Every mutation emits a change event so the UI layer can re-render.
 *   - Formula + rollup evaluation is deferred to Phase 2. The engine sets fields
 *     of those types to null on hydration and leaves them alone on write.
 */

import { parse as parseFormula, evaluate as evaluateFormula } from './formula.js';

// ------------------------------------------------------------------
// Storage abstraction — works in browser (localStorage) and in Node.
// ------------------------------------------------------------------
function pickStorage() {
  if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
    try {
      const probe = '__poccloud_probe__';
      globalThis.localStorage.setItem(probe, '1');
      globalThis.localStorage.removeItem(probe);
      return globalThis.localStorage;
    } catch (_) {
      /* fall through to in-memory */
    }
  }
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
    clear: () => mem.clear(),
  };
}

// ------------------------------------------------------------------
// Utility helpers.
// ------------------------------------------------------------------
function deepClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepClone);
  const out = {};
  for (const k of Object.keys(v)) out[k] = deepClone(v[k]);
  return out;
}

function iterFields(objSchema) {
  // CONVENTIONS §1.2 — fields is an object keyed by apiName.
  const fields = objSchema && objSchema.fields;
  if (!fields || typeof fields !== 'object') return [];
  return Object.entries(fields);
}

function pickFieldDef(objSchema, fieldApiName) {
  return objSchema && objSchema.fields && objSchema.fields[fieldApiName];
}

function picklistAllowed(fieldDef) {
  const values = fieldDef.picklistValues || fieldDef.values || [];
  const allowed = new Set();
  for (const v of values) {
    if (typeof v === 'string') allowed.add(v);
    else allowed.add(v.fullName || v.value || v.label);
  }
  return allowed;
}

const SYSTEM_FIELDS = new Set([
  'Id',
  'OwnerId',
  'CreatedDate',
  'LastModifiedDate',
  'CreatedById',
  'LastModifiedById',
]);

const STANDARD_POLYMORPHIC_LIKE = new Set(['WhatId', 'ParentId']);

// ------------------------------------------------------------------
// Id stamping — preserve seeded Ids (`acc-001`), synthesize for new records.
// ------------------------------------------------------------------
function stampId(objectName, objSchema, counter) {
  // Use the schema's Salesforce keyPrefix (e.g. '006' for Opportunity) to
  // produce a 15-character Id of the form <prefix><12-digit-counter>. This
  // matches the format the legacy demo used and keeps every URL visually
  // indistinguishable from a real org Id. Custom objects carry stable
  // three-char placeholders (a01, a02, …) defined in schema.json.
  const prefix =
    (objSchema && (objSchema.keyPrefix || objSchema.idPrefix)) ||
    objectName.replace(/__c$/, '').toLowerCase().slice(0, 3);
  const idx = counter(prefix);
  return prefix + String(idx).padStart(12, '0');
}

// ------------------------------------------------------------------
// Auto-number generation — mirrors SFDC platform behavior. Any field
// with type "AutoNumber" + a displayFormat like "WO-{00000}" gets its
// next value computed and stamped on create() when the caller didn't
// supply one. Parses the format into <prefix><width-padded-int><suffix>,
// scans existing records on the same sobj for values matching that
// prefix/suffix, and returns max(existing, startingNumber - 1) + 1.
//
// Returns null (no stamp) when the format is malformed or the field
// definition is missing — callers should fall through and leave the
// field blank rather than crash. Bespoke modals that pre-compute their
// own numbers still work: their pre-set value wins and this helper
// short-circuits in create() before ever being called.
// ------------------------------------------------------------------
function parseAutoNumberFormat(displayFormat) {
  if (typeof displayFormat !== 'string') return null;
  const m = /^(.*?)\{(0+)\}(.*)$/.exec(displayFormat);
  if (!m) return null;
  return { prefix: m[1], width: m[2].length, suffix: m[3] };
}

function generateAutoNumber(fieldDef, existingValues) {
  const parsed = parseAutoNumberFormat(fieldDef && fieldDef.displayFormat);
  if (!parsed) return null;
  const { prefix, width, suffix } = parsed;
  const start = Number.isFinite(fieldDef.startingNumber) ? fieldDef.startingNumber : 1;
  let max = start - 1;
  for (const v of existingValues) {
    if (typeof v !== 'string') continue;
    if (!v.startsWith(prefix) || !v.endsWith(suffix)) continue;
    const mid = v.slice(prefix.length, v.length - suffix.length);
    const n = parseInt(mid, 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(width, '0') + suffix;
}

// ------------------------------------------------------------------
// Org core.
// ------------------------------------------------------------------
export class Org {
  constructor() {
    this._schema = null;
    this._seed = null;
    this._slug = null;
    this._seedVersion = 1;
    this._runtimeVersion = '0.1.x';
    this._storage = pickStorage();
    this._storageKey = null;
    this._data = new Map(); // objectName -> Map<id, record>
    this._idIndex = new Map(); // id -> { objectName, record }
    this._idCounters = new Map(); // prefix -> next integer
    this._listeners = new Set();
    this._mutationLog = []; // [{op, object, id, before, after, ts}]
    this._booted = false;
    // M.0.3: Active-user context for system-field stamping (OwnerId,
    // CreatedById, LastModifiedById). Set by the runtime boot or by
    // permissions.setActiveUser; when null, create()/update() leave the
    // fields alone (matches seed-time behavior).
    this._activeUserId = null;
  }

  // --- active-user context (M.0.3) ------------------------------------
  setActiveUserId(id) { this._activeUserId = id || null; }
  getActiveUserId()   { return this._activeUserId; }

  // Return the OwnerId a freshly-created child on this object should adopt.
  // If the object has a Master-Detail parent and that parent resolves, the
  // child inherits the parent's OwnerId (SFDC platform behavior — OwnerId
  // isn't a writable field on MD children, it tracks the master).
  // Otherwise falls back to the active user.
  _resolveOwnerId(objectName, record) {
    const s = this._schema?.objects?.[objectName];
    const fields = s?.fields || {};
    for (const [fname, fdef] of Object.entries(fields)) {
      if (fdef?.type !== 'MasterDetail') continue;
      const parentId = record?.[fname];
      if (!parentId) continue;
      const parent = this._idIndex.get(parentId)?.record;
      if (parent && parent.OwnerId) return parent.OwnerId;
    }
    return this._activeUserId || null;
  }

  // --- init / hydration -------------------------------------------------

  async init({
    schema,
    seed,
    slug,
    seedVersion = 1,
    runtimeVersion = '0.1.x',
    storage,
    url,
  }) {
    if (!schema || typeof schema !== 'object') throw new Error('org.init: schema required');
    if (!slug) throw new Error('org.init: slug required');
    this._schema = schema;
    this._seed = seed || {};
    this._slug = slug;
    this._seedVersion = seedVersion;
    this._runtimeVersion = runtimeVersion;
    this._storage = storage || this._storage;
    this._storageKey = `poccloud:${slug}:v${seedVersion}`;

    // URL-driven reset takes precedence over persisted state.
    const resetTargets = this._parseUrlReset(url);
    if (resetTargets && resetTargets.includes('all')) {
      this._storage.removeItem(this._storageKey);
    }

    // Try to hydrate from storage; fall back to seed.
    const persisted = this._storage.getItem(this._storageKey);
    if (persisted) {
      try {
        const parsed = JSON.parse(persisted);
        if (parsed && parsed.seedVersion === seedVersion) {
          this._hydrate(parsed.data);
        } else {
          // seedVersion drift — wipe and reseed.
          this._storage.removeItem(this._storageKey);
          this._hydrate(this._seed);
          this._persist();
        }
      } catch (_) {
        this._storage.removeItem(this._storageKey);
        this._hydrate(this._seed);
        this._persist();
      }
    } else {
      this._hydrate(this._seed);
      this._persist();
    }

    // Per-object reset targets, applied after hydration.
    if (resetTargets) {
      for (const target of resetTargets) {
        if (target === 'all') continue;
        this._resetObject(target);
      }
      this._persist();
    }

    this._booted = true;
    return this;
  }

  _parseUrlReset(url) {
    if (!url) {
      if (typeof globalThis !== 'undefined' && globalThis.location) {
        url = globalThis.location.href;
      } else {
        return null;
      }
    }
    try {
      const u = new URL(url);
      const raw = u.searchParams.get('reset');
      if (!raw) return null;
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } catch (_) {
      return null;
    }
  }

  _hydrate(source) {
    this._data.clear();
    this._idIndex.clear();
    this._idCounters.clear();
    for (const [objectName, objSchema] of Object.entries(this._schema.objects || {})) {
      this._data.set(objectName, new Map());
    }
    for (const [objectName, records] of Object.entries(source || {})) {
      if (objectName.startsWith('_')) continue;
      if (!Array.isArray(records)) continue;
      const bucket = this._data.get(objectName) || new Map();
      if (!this._data.has(objectName)) this._data.set(objectName, bucket);
      for (const r of records) {
        const rec = deepClone(r);
        if (!rec.Id) continue; // skip malformed rows silently at hydrate time
        bucket.set(rec.Id, rec);
        this._idIndex.set(rec.Id, { objectName, record: rec });
        this._bumpCounter(rec.Id);
      }
    }
  }

  _bumpCounter(id) {
    // Match SFDC-style 15-char Ids (e.g. `006000000000003`) and also the
    // legacy slug form (`opp-003`) so this still works mid-migration.
    let prefix = null;
    let n = 0;
    const sfdc = /^([A-Za-z0-9]{3})(\d{12})$/.exec(id || '');
    if (sfdc) {
      prefix = sfdc[1];
      n = parseInt(sfdc[2], 10);
    } else {
      const slug = /^([a-z]+)-(\d+)$/.exec(id || '');
      if (!slug) return;
      prefix = slug[1];
      n = parseInt(slug[2], 10);
    }
    const cur = this._idCounters.get(prefix) || 0;
    if (n > cur) this._idCounters.set(prefix, n);
  }

  _nextId(objectName) {
    const objSchema = this._schema.objects[objectName];
    return stampId(objectName, objSchema, (prefix) => {
      const n = (this._idCounters.get(prefix) || 0) + 1;
      this._idCounters.set(prefix, n);
      return n;
    });
  }

  _persist() {
    const payload = { seedVersion: this._seedVersion, data: {} };
    for (const [objectName, bucket] of this._data.entries()) {
      payload.data[objectName] = Array.from(bucket.values());
    }
    try {
      this._storage.setItem(this._storageKey, JSON.stringify(payload));
    } catch (_) {
      // Storage quota or serialization errors are intentionally swallowed —
      // the in-memory store remains authoritative for the session.
    }
  }

  // --- schema / describe ------------------------------------------------

  describe(objectName) {
    return this._schema.objects[objectName] || null;
  }

  listObjects() {
    return Object.keys(this._schema.objects || {});
  }

  // --- validation -------------------------------------------------------

  _validate(objectName, fields, { partial = false, internal = false, before = null } = {}) {
    const objSchema = this._schema.objects[objectName];
    if (!objSchema) throw new Error(`Unknown object: ${objectName}`);
    const errors = [];

    for (const [apiName, fieldDef] of iterFields(objSchema)) {
      const val = fields[apiName];
      const isSystem = SYSTEM_FIELDS.has(apiName);
      const isComputed = ['Formula', 'RollupSummary', 'AutoNumber'].includes(fieldDef.type);
      const isMissing = val === undefined || val === null || val === '';

      // Required check — only on full create.
      if (!partial && !isSystem && !isComputed && fieldDef.required && isMissing) {
        errors.push(`${objectName}.${apiName} is required`);
        continue;
      }
      if (isMissing) continue;

      // Picklist check.
      if (fieldDef.type === 'Picklist') {
        const allowed = picklistAllowed(fieldDef);
        if (!allowed.has(val)) {
          errors.push(`${objectName}.${apiName}=${JSON.stringify(val)} not in picklist`);
        }
      } else if (fieldDef.type === 'MultiselectPicklist') {
        const allowed = picklistAllowed(fieldDef);
        const arr = Array.isArray(val) ? val : String(val).split(';').map((s) => s.trim());
        for (const x of arr) {
          if (x && !allowed.has(x)) {
            errors.push(`${objectName}.${apiName} value ${JSON.stringify(x)} not in multiselect`);
          }
        }
      } else if (fieldDef.type === 'Lookup' || fieldDef.type === 'MasterDetail') {
        const entry = this._idIndex.get(val);
        if (!entry) {
          errors.push(`${objectName}.${apiName}=${val} has no seeded target`);
        } else if (Array.isArray(fieldDef.polymorphicReferenceTo) && fieldDef.polymorphicReferenceTo.length > 0) {
          // Polymorphic Lookup: target must be one of the declared candidates.
          if (!fieldDef.polymorphicReferenceTo.includes(entry.objectName)) {
            errors.push(
              `${objectName}.${apiName}=${val} points to ${entry.objectName}, expected one of [${fieldDef.polymorphicReferenceTo.join(', ')}]`,
            );
          }
        } else if (entry.objectName !== fieldDef.referenceTo) {
          errors.push(
            `${objectName}.${apiName}=${val} points to ${entry.objectName}, expected ${fieldDef.referenceTo}`,
          );
        }
      } else if (fieldDef.type === 'Checkbox') {
        if (typeof val !== 'boolean') {
          errors.push(`${objectName}.${apiName} must be boolean`);
        }
      } else if (
        fieldDef.type === 'Number' ||
        fieldDef.type === 'Currency' ||
        fieldDef.type === 'Percent'
      ) {
        if (typeof val !== 'number' || Number.isNaN(val)) {
          errors.push(`${objectName}.${apiName} must be a number`);
        }
      }
    }

    // --- Formula validation rules (errorConditionFormula) -----------------
    // Modeled before-save enforcement: a rule whose condition evaluates true
    // blocks the save, mirroring a real Salesforce validation rule. The
    // condition is parsed once (cached on the rule) and evaluated against this
    // record. Resolvable references: same-object fields, plus
    // RecordType.DeveloperName / RecordType.Name (resolved from RecordTypeId).
    // Other cross-object refs (e.g. Opportunity.Brand__c) resolve to blank, so
    // rules that depend on them simply don't fire here — they remain declarative
    // for conversion. Each rule is sandboxed: an evaluation error skips that
    // rule and never blocks a save. Seed load uses _hydrate (not _validate), so
    // this never runs at boot.
    // Internal/system writes (rollup + formula recompute, marked `_internal`)
    // are computed-field writes, not user DML — real Salesforce does not run
    // validation rules on formula/rollup recompute, so skip the VR loop here.
    // Field-level checks above still run.
    const vrules = objSchema.validationRules;
    if (!internal && Array.isArray(vrules) && vrules.length) {
      const rtRec = fields.RecordTypeId ? this.get('RecordType', fields.RecordTypeId) : null;
      const vctx = {
        get: (ref) => {
          if (ref === 'RecordType.DeveloperName') return rtRec ? rtRec.DeveloperName : null;
          if (ref === 'RecordType.Name') return rtRec ? rtRec.Name : null;
          // Geolocation compound sub-fields: `<Base>__Latitude__s` / `__Longitude__s`
          // resolve from the stored { latitude, longitude } object (Base + '__c'),
          // matching how Salesforce exposes geolocation components in formulas.
          const geoSub = /^(.*)__(Latitude|Longitude)__s$/.exec(ref);
          if (geoSub) {
            const g = fields[geoSub[1] + '__c'];
            if (!g || typeof g !== 'object') return null;
            const v = geoSub[2] === 'Latitude' ? g.latitude : g.longitude;
            return v === undefined || v === null ? null : v;
          }
          if (ref.indexOf('.') !== -1) return null; // unsupported cross-object ref → blank
          return fields[ref];
        },
        // ISCHANGED / PRIORVALUE support. `before` is the pre-update snapshot
        // (passed by update); absent on create, so ISCHANGED returns false there
        // (matching Salesforce: ISCHANGED is always false on insert).
        changed: (ref) => (before ? before[ref] !== fields[ref] : false),
        prior: (ref) => (before ? before[ref] : null),
        today: () => new Date().toISOString().slice(0, 10),
        typeOf: () => null,
      };
      for (const rule of vrules) {
        if (!rule || rule.active === false || !rule.errorConditionFormula) continue;
        try {
          if (!rule.__ast) rule.__ast = parseFormula(rule.errorConditionFormula).ast;
          if (evaluateFormula(rule.__ast, vctx) === true) {
            errors.push(rule.errorMessage || `Validation rule ${rule.apiName || ''} failed`.trim());
          }
        } catch (_) {
          /* unsupported function / unresolvable ref → skip; never block on engine error */
        }
      }
    }

    // Unknown fields are warnings, not errors — many clients want to store
    // transient UI flags alongside records. Surfaced via warnings on create.
    if (errors.length) {
      const err = new Error(`Validation failed for ${objectName}: ${errors.join('; ')}`);
      err.details = errors;
      throw err;
    }
  }

  // --- CRUD -------------------------------------------------------------

  create(objectName, fields = {}) {
    if (!this._schema.objects[objectName]) throw new Error(`Unknown object: ${objectName}`);
    const record = deepClone(fields);
    if (!record.Id) record.Id = this._nextId(objectName);
    if (this._idIndex.has(record.Id)) {
      throw new Error(`Id ${record.Id} already exists`);
    }
    const now = new Date().toISOString();
    if (!record.CreatedDate) record.CreatedDate = now;
    if (!record.LastModifiedDate) record.LastModifiedDate = now;
    // M.0.3: System-field stamping. Only fill gaps — seeded records and
    // explicit caller overrides both take precedence. OwnerId honors
    // Master-Detail parent inheritance via _resolveOwnerId.
    if (this._activeUserId) {
      if (record.OwnerId == null)          record.OwnerId          = this._resolveOwnerId(objectName, record);
      if (record.CreatedById == null)      record.CreatedById      = this._activeUserId;
      if (record.LastModifiedById == null) record.LastModifiedById = this._activeUserId;
    }

    // N.7: Auto-number stamping. For any field with type "AutoNumber" +
    // displayFormat that the caller left blank, generate the next value
    // from existing records. Mirrors SFDC platform behavior so the
    // generic New modal (runtime/app.jsx → NewRecordModal) doesn't have
    // to know about auto-numbers, and bespoke modals that pre-compute
    // their own numbers short-circuit here (their value is already set).
    const objSchemaDef = this._schema.objects[objectName];
    const objFields = objSchemaDef && objSchemaDef.fields;
    if (objFields) {
      let bucketForAutoNum = null;
      for (const [fname, fdef] of Object.entries(objFields)) {
        if (!fdef || fdef.type !== 'AutoNumber') continue;
        if (record[fname] != null && record[fname] !== '') continue;
        if (!fdef.displayFormat) continue;
        if (!bucketForAutoNum) {
          bucketForAutoNum = this._data.get(objectName) || new Map();
        }
        const existingValues = [];
        for (const rec of bucketForAutoNum.values()) {
          if (rec && rec[fname] != null) existingValues.push(rec[fname]);
        }
        const next = generateAutoNumber(fdef, existingValues);
        if (next != null) record[fname] = next;
      }
    }

    // Person-name derivation (Salesforce-style): Lead/Contact Name is a compound
    // of FirstName + LastName (Lead falls back to Company). Fill Name when the
    // caller left it blank so the record title resolves instead of showing null.
    // [QA 2026-06-22] Only applies to objects that actually have FirstName/LastName.
    if (objFields && objFields.Name && (record.Name == null || record.Name === '')
        && (objFields.FirstName || objFields.LastName)) {
      const person = [record.FirstName, record.LastName].filter(Boolean).join(' ').trim();
      record.Name = person || (objFields.Company && record.Company) || record.Name;
    }

    this._validate(objectName, record);

    const bucket = this._data.get(objectName) || new Map();
    if (!this._data.has(objectName)) this._data.set(objectName, bucket);
    bucket.set(record.Id, record);
    this._idIndex.set(record.Id, { objectName, record });
    this._bumpCounter(record.Id);
    this._mutationLog.push({ op: 'create', object: objectName, id: record.Id, ts: now });
    this._persist();
    this._emit({ type: 'create', object: objectName, id: record.Id, record: deepClone(record) });
    return deepClone(record);
  }

  update(sobjOrId, idOrFields, maybeFields, maybeOptions) {
    // Accept (id, fields [, options]) or legacy (sobj, id, fields [, options]).
    let sobj, id, fields, options;
    // If the 2nd arg is an object and 3rd is undefined, we're in (id, fields).
    // If the 2nd arg is a string, we're in (sobj, id, fields [, options]).
    if (typeof idOrFields === 'string') {
      sobj = sobjOrId;
      id = idOrFields;
      fields = maybeFields || {};
      options = maybeOptions || {};
    } else {
      id = sobjOrId;
      fields = idOrFields || {};
      options = maybeFields || {};
    }
    const entry = this._idIndex.get(id);
    if (!entry) throw new Error(`Unknown Id: ${id}`);
    if (sobj && entry.objectName !== sobj) {
      throw new Error(`Object mismatch on update: expected ${sobj}, found ${entry.objectName} for Id ${id}`);
    }
    const before = deepClone(entry.record);
    const merged = { ...entry.record, ...deepClone(fields), Id: id };
    merged.LastModifiedDate = new Date().toISOString();
    // M.0.3: Every update stamps LastModifiedById with the active user
    // (unless the caller passed it explicitly, which is how tests stub it).
    if (this._activeUserId && fields.LastModifiedById == null) {
      merged.LastModifiedById = this._activeUserId;
    }
    this._validate(entry.objectName, merged, { partial: true, internal: options && options._internal === true, before });
    const bucket = this._data.get(entry.objectName);
    bucket.set(id, merged);
    entry.record = merged;

    // Diff to populate changedFields — engine consumers use this to know
    // which edges of the dep graph to traverse. Skip LastModifiedDate since
    // it ticks on every write.
    const changedFields = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(merged)]);
    keys.delete('LastModifiedDate');
    for (const k of keys) {
      if (before[k] !== merged[k]) changedFields.push(k);
    }

    this._mutationLog.push({
      op: 'update',
      object: entry.objectName,
      id,
      ts: merged.LastModifiedDate,
    });
    this._persist();
    this._emit({
      type: 'update',
      object: entry.objectName,
      id,
      record: deepClone(merged),
      before,
      changedFields,
      _internal: options && options._internal === true,
    });
    return deepClone(merged);
  }

  delete(sobjOrId, maybeId) {
    // Accept (id) or legacy (sobj, id).
    const id = maybeId !== undefined ? maybeId : sobjOrId;
    const sobj = maybeId !== undefined ? sobjOrId : null;
    const entry = this._idIndex.get(id);
    if (!entry) throw new Error(`Unknown Id: ${id}`);
    if (sobj && entry.objectName !== sobj) {
      throw new Error(`Object mismatch on delete: expected ${sobj}, found ${entry.objectName} for Id ${id}`);
    }

    const deleted = [];
    const nulled = [];
    this._cascadeDelete(id, deleted, nulled, new Set());
    this._persist();
    this._emit({ type: 'delete', deleted, nulled });
    return { deleted, nulled };
  }

  _cascadeDelete(id, deleted, nulled, visited) {
    if (visited.has(id)) return;
    visited.add(id);
    const entry = this._idIndex.get(id);
    if (!entry) return;

    // Walk every object in the schema; for each Lookup/MasterDetail whose
    // referenceTo matches the deleted record's object, apply the constraint.
    // Polymorphic lookups declare polymorphicReferenceTo: [...] instead;
    // the cascade applies if entry.objectName is in that array.
    for (const [childObjName, childSchema] of Object.entries(this._schema.objects || {})) {
      for (const [fname, fdef] of iterFields(childSchema)) {
        if (fdef.type !== 'Lookup' && fdef.type !== 'MasterDetail') continue;
        const targetMatches = fdef.referenceTo === entry.objectName
          || (Array.isArray(fdef.polymorphicReferenceTo)
              && fdef.polymorphicReferenceTo.includes(entry.objectName));
        if (!targetMatches) continue;
        const constraint = fdef.deleteConstraint || (fdef.type === 'MasterDetail' ? 'Cascade' : 'SetNull');
        const bucket = this._data.get(childObjName) || new Map();
        for (const child of Array.from(bucket.values())) {
          if (child[fname] !== id) continue;
          if (constraint === 'Cascade') {
            this._cascadeDelete(child.Id, deleted, nulled, visited);
          } else if (constraint === 'SetNull') {
            const oldValue = child[fname];
            child[fname] = null;
            child.LastModifiedDate = new Date().toISOString();
            // Carry oldValue so the rollup engine can refresh the *former*
            // parent's rollups when a SetNull cascade unlinks a child.
            nulled.push({ id: child.Id, object: childObjName, field: fname, oldValue });
          } else if (constraint === 'Restrict') {
            throw new Error(
              `Delete ${id} restricted: ${childObjName}.${child.Id}.${fname} references it`,
            );
          }
        }
      }
    }

    // Capture the record payload before wiping it — subscribers (rollup
    // engine, integrations) need the departed record's field values to
    // figure out which parents to update.
    const doomedRecord = deepClone(entry.record);
    const bucket = this._data.get(entry.objectName);
    bucket.delete(id);
    this._idIndex.delete(id);
    deleted.push({ id, object: entry.objectName, record: doomedRecord });
  }

  // --- read -------------------------------------------------------------

  get(sobjOrId, maybeId) {
    // Accept (id) or legacy (sobj, id). With sobj provided, a mismatch
    // returns null so callers don't leak cross-object hits (rare, but
    // possible if two object types ever collide on Id).
    const id = maybeId !== undefined ? maybeId : sobjOrId;
    const sobj = maybeId !== undefined ? sobjOrId : null;
    const entry = this._idIndex.get(id);
    if (!entry) return null;
    if (sobj && entry.objectName !== sobj) return null;
    return deepClone(entry.record);
  }

  getAll(objectName) {
    const bucket = this._data.get(objectName);
    if (!bucket) return [];
    return Array.from(bucket.values()).map(deepClone);
  }

  // Compat alias — legacy callers (bespoke components, renderers) use the
  // tuple-style API: `org.list('Sobj')` returns everything for that object;
  // `org.list('Sobj', rec => predicate)` returns filtered rows. This mirrors
  // the original pre-metadata-runtime signature so ported components keep
  // working. Internally delegates to query().
  list(objectName, filter) {
    if (typeof filter === 'function') return this.query(objectName, { where: filter });
    return this.getAll(objectName);
  }

  query(objectName, options = {}) {
    const { where, orderBy, limit, offset = 0 } = options;
    let rows = this.getAll(objectName);

    if (where && typeof where === 'object') {
      rows = rows.filter((r) => {
        for (const [k, v] of Object.entries(where)) {
          if (typeof v === 'function') {
            if (!v(r[k], r)) return false;
          } else if (Array.isArray(v)) {
            if (!v.includes(r[k])) return false;
          } else if (r[k] !== v) {
            return false;
          }
        }
        return true;
      });
    } else if (typeof where === 'function') {
      rows = rows.filter(where);
    }

    if (orderBy) {
      const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
      rows.sort((a, b) => {
        for (const clause of clauses) {
          const [field, dir] = typeof clause === 'string'
            ? [clause, 'asc']
            : [clause.field, clause.dir || 'asc'];
          const av = a[field];
          const bv = b[field];
          if (av === bv) continue;
          if (av == null) return 1;
          if (bv == null) return -1;
          if (av < bv) return dir === 'asc' ? -1 : 1;
          return dir === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }

    if (offset) rows = rows.slice(offset);
    if (typeof limit === 'number') rows = rows.slice(0, limit);
    return rows;
  }

  // Read a single record from the PERSISTED snapshot (localStorage) WITHOUT
  // touching in-memory state — used by the save-conflict check to see what
  // another window/tab has committed since this form loaded. Falls back to the
  // in-memory record on any miss.
  getPersisted(objectName, id) {
    try {
      const raw = this._storage.getItem(this._storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        const rows = parsed && parsed.data && parsed.data[objectName];
        if (Array.isArray(rows)) {
          const hit = rows.find((r) => r && r.Id === id);
          if (hit) return hit;
        }
      }
    } catch (_) { /* fall through to in-memory */ }
    return this.get(objectName, id);
  }

  // --- refresh ----------------------------------------------------------

  // Re-read the persisted state from storage and re-hydrate in place. This is
  // the "Refresh Tab" analog: it pulls changes another browser window/tab
  // wrote to the same localStorage key into THIS window's in-memory store,
  // then emits a reset so every subscriber (renderers + permissions) re-reads.
  // Returns true if a valid snapshot was loaded, false otherwise (memory left
  // untouched on a missing/corrupt/seed-drifted snapshot).
  reloadFromStorage() {
    const persisted = this._storage.getItem(this._storageKey);
    if (!persisted) return false;
    try {
      const parsed = JSON.parse(persisted);
      if (parsed && parsed.seedVersion === this._seedVersion) {
        this._hydrate(parsed.data);
        this._emit({ type: 'reset', scope: 'reload' });
        return true;
      }
    } catch (_) { /* corrupt snapshot — leave current memory as-is */ }
    return false;
  }

  // --- reset ------------------------------------------------------------

  reset(objectName) {
    if (!objectName) {
      this._storage.removeItem(this._storageKey);
      this._hydrate(this._seed);
      this._persist();
      this._emit({ type: 'reset', scope: 'all' });
      return;
    }
    this._resetObject(objectName);
    this._persist();
    this._emit({ type: 'reset', scope: objectName });
  }

  _resetObject(objectName) {
    // Drop current records for this object, re-hydrate just its slice from seed.
    const bucket = this._data.get(objectName);
    if (bucket) {
      for (const id of bucket.keys()) this._idIndex.delete(id);
      bucket.clear();
    }
    const records = (this._seed && this._seed[objectName]) || [];
    const nextBucket = this._data.get(objectName) || new Map();
    if (!this._data.has(objectName)) this._data.set(objectName, nextBucket);
    for (const r of records) {
      const rec = deepClone(r);
      if (!rec.Id) continue;
      nextBucket.set(rec.Id, rec);
      this._idIndex.set(rec.Id, { objectName, record: rec });
      this._bumpCounter(rec.Id);
    }
  }

  // --- pub/sub ----------------------------------------------------------

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(ev) {
    for (const fn of this._listeners) {
      try {
        fn(ev);
      } catch (_) {
        /* subscriber errors must not break the store */
      }
    }
  }

  // --- diagnostics ------------------------------------------------------

  stats() {
    const counts = {};
    for (const [objectName, bucket] of this._data.entries()) {
      counts[objectName] = bucket.size;
    }
    return {
      slug: this._slug,
      seedVersion: this._seedVersion,
      runtimeVersion: this._runtimeVersion,
      objectCounts: counts,
      totalRecords: this._idIndex.size,
      mutations: this._mutationLog.length,
    };
  }
}

export function createOrg() {
  return new Org();
}

// When loaded in a browser as a module, expose for console debugging.
if (typeof globalThis !== 'undefined' && !globalThis.__pocCloudOrgExposed) {
  globalThis.createOrg = createOrg;
  globalThis.__pocCloudOrgExposed = true;
}

export default createOrg;
