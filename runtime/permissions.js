/**
 * POC Cloud runtime — permissions core.
 *
 * Engagement-agnostic permission engine. Reads Profile / PermissionSet /
 * PermissionSetAssignment / ObjectPermissions / FieldPermissions records from
 * the live Org, resolves each user's effective permset stack (profile-owned
 * permset ∪ directly-assigned permsets), and answers `can(action, sobj, field?)`
 * queries for UI gating.
 *
 * Active-user state is owned by this module — it persists the active user
 * Id in LocalStorage keyed by engagement slug + seed version, re-validates
 * on org reset, and falls back to System Administrator (Ken Bell in WES/Bob's,
 * or the first user with a SysAdmin profile in any engagement).
 *
 * API:
 *   const perms = createPermissions({org, defaultUserId?, storage?});
 *   perms.getActiveUser()              -> user record
 *   perms.setActiveUser(userId)        -> void
 *   perms.listUsers()                  -> active user records
 *   perms.getProfile(user?)            -> profile record
 *   perms.effectivePermSets(user?)     -> permset records
 *   perms.can(action, sobj, field?, user?) -> boolean
 *       action: 'read' | 'create' | 'edit' | 'delete' | 'viewAll' | 'modifyAll'
 *   perms.canRecord(action, sobj, recordId, user?) -> boolean
 *       Sharing-aware sibling of can(). Use this at every action-button /
 *       record-surface site (Edit / Delete / Clone / inline pencil) so future
 *       record-sharing logic (OwnerId, sharing rules, manual shares, role
 *       hierarchy) can be plugged in without touching renderers.
 *   perms.subscribe(fn)                -> unsubscribe
 *
 * Field-level semantics:
 *   - If no FieldPermissions row exists for (sobj, field) across any of the
 *     user's effective permsets, the field INHERITS the object-level grant.
 *   - If one or more FieldPermissions rows exist, the field is granted only
 *     when at least one of those rows grants it.
 *   This matches Matt's phase-2 stance: no field hides to start (empty
 *   FieldPermissions = everything visible), with room to add hides later.
 */

// ------------------------------------------------------------------
// Storage abstraction (mirrors org.js).
// ------------------------------------------------------------------
function pickStorage() {
  if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
    try {
      const probe = '__poccloud_perms_probe__';
      globalThis.localStorage.setItem(probe, '1');
      globalThis.localStorage.removeItem(probe);
      return globalThis.localStorage;
    } catch (_) {
      /* fall through */
    }
  }
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
}

// ------------------------------------------------------------------
// Permission action map (API name → ObjectPermissions field).
// ------------------------------------------------------------------
const OBJECT_PERM_FIELD = {
  read:       'PermissionsRead',
  create:     'PermissionsCreate',
  edit:       'PermissionsEdit',
  delete:     'PermissionsDelete',
  viewAll:    'PermissionsViewAllRecords',
  modifyAll:  'PermissionsModifyAllRecords',
};

const FIELD_PERM_FIELD = {
  read: 'PermissionsRead',
  edit: 'PermissionsEdit',
};

// Which sobjs, when mutated, should invalidate the permset cache.
const PERM_OBJECTS = new Set([
  'PermissionSet',
  'PermissionSetAssignment',
  'ObjectPermissions',
  'FieldPermissions',
  'User',
  'Profile',
]);

// ------------------------------------------------------------------
// Permissions engine.
// ------------------------------------------------------------------
class Permissions {
  constructor({ org, defaultUserId = null, storage = null }) {
    if (!org) throw new Error('createPermissions requires an Org instance');
    this._org = org;
    this._storage = storage || pickStorage();
    this._defaultUserId = defaultUserId;
    this._listeners = new Set();

    const slug = org.stats ? org.stats().slug : 'default';
    const seedVersion = org.stats ? org.stats().seedVersion : 1;
    this._storageKey = `poccloud:${slug}:activeUserId:v${seedVersion}`;

    this._activeUserId = this._resolveInitialActiveUser();
    this._persistActive();

    // Re-validate active user whenever the org resets.
    if (typeof org.subscribe === 'function') {
      org.subscribe((ev) => {
        if (ev && ev.type === 'reset') {
          const stillThere = this._getUser(this._activeUserId);
          if (!stillThere) {
            this._activeUserId = this._fallbackUserId();
            this._persistActive();
          }
          // Blow the permset cache — records may have changed.
          this._invalidateCache();
          this._emit({ type: 'reset' });
        } else if (ev && (ev.type === 'create' || ev.type === 'update')) {
          // A permission record changed — blow the cache.
          // org.js emits `object` (not `objectName`) on create/update.
          const objName = ev.object;
          if (objName && PERM_OBJECTS.has(objName)) {
            this._invalidateCache();
            this._emit({ type: 'perms-invalidated' });
          }
        } else if (ev && ev.type === 'delete') {
          // Delete events don't carry an object name (they list ids across
          // objects via `deleted` + `nulled`). Invalidate unconditionally —
          // cheap and correct.
          this._invalidateCache();
          this._emit({ type: 'perms-invalidated' });
        }
      });
    }

    this._cache = { permsetsByUser: new Map() };
  }

  // --- storage-backed active user -------------------------------------

  _resolveInitialActiveUser() {
    const stored = this._storage.getItem(this._storageKey);
    if (stored && this._getUser(stored)) return stored;
    if (this._defaultUserId && this._getUser(this._defaultUserId)) return this._defaultUserId;
    return this._fallbackUserId();
  }

  _fallbackUserId() {
    // Prefer a user whose profile is System Administrator.
    const users = this._safeQuery('User');
    const adminProfile = this._safeQuery('Profile').find(
      (p) => String(p.Name).toLowerCase() === 'system administrator'
    );
    if (adminProfile) {
      const adminUser = users.find((u) => u.ProfileId === adminProfile.Id && u.IsActive !== false);
      if (adminUser) return adminUser.Id;
    }
    // Fall back to first active user.
    const firstActive = users.find((u) => u.IsActive !== false);
    if (firstActive) return firstActive.Id;
    return users[0] ? users[0].Id : null;
  }

  _persistActive() {
    if (this._activeUserId) this._storage.setItem(this._storageKey, this._activeUserId);
    else this._storage.removeItem(this._storageKey);
  }

  // --- public: active user --------------------------------------------

  getActiveUser() {
    return this._activeUserId ? this._getUser(this._activeUserId) : null;
  }

  getActiveUserId() {
    return this._activeUserId;
  }

  setActiveUser(userId) {
    const u = this._getUser(userId);
    if (!u) throw new Error(`Unknown User Id: ${userId}`);
    if (this._activeUserId === userId) return;
    this._activeUserId = userId;
    this._persistActive();
    this._emit({ type: 'active-user-changed', userId });
  }

  listUsers() {
    return this._safeQuery('User').filter((u) => u.IsActive !== false);
  }

  getProfile(user) {
    const u = user || this.getActiveUser();
    if (!u) return null;
    return this._safeGet('Profile', u.ProfileId);
  }

  // --- public: permset resolution -------------------------------------

  effectivePermSets(user) {
    const u = user || this.getActiveUser();
    if (!u) return [];
    if (this._cache.permsetsByUser.has(u.Id)) {
      return this._cache.permsetsByUser.get(u.Id);
    }
    const seen = new Map();
    // 1) Profile-owned permset.
    if (u.ProfileId) {
      const owned = this._safeQuery('PermissionSet').find(
        (p) => p.IsOwnedByProfile && p.ProfileId === u.ProfileId
      );
      if (owned) seen.set(owned.Id, owned);
    }
    // 2) Assigned permsets.
    const assignments = this._safeQuery('PermissionSetAssignment').filter(
      (a) => a.AssigneeId === u.Id
    );
    for (const a of assignments) {
      const ps = this._safeGet('PermissionSet', a.PermissionSetId);
      if (ps) seen.set(ps.Id, ps);
    }
    const out = Array.from(seen.values());
    this._cache.permsetsByUser.set(u.Id, out);
    return out;
  }

  // --- public: can ----------------------------------------------------

  can(action, sobj, field, user) {
    if (!sobj) return false;

    // 4-arg form: can('edit', 'Quote', 'Status', userRecord)
    // 3-arg form with user in field slot: can('read', 'Quote', userRecord)
    if (field && typeof field === 'object' && field.Id && !user) {
      user = field;
      field = undefined;
    }

    const u = user || this.getActiveUser();
    if (!u) return false;

    const opField = OBJECT_PERM_FIELD[action];
    if (!opField) return false;

    const permsets = this.effectivePermSets(u);
    if (!permsets.length) return false;
    const permsetIds = new Set(permsets.map((p) => p.Id));

    // Object-level grant = any of the user's permsets grants it.
    const objectPerms = this._safeQuery('ObjectPermissions').filter(
      (op) => permsetIds.has(op.ParentId) && op.SobjectType === sobj
    );
    const objectGrants = objectPerms.some((op) => op[opField] === true);

    if (!field) return objectGrants;

    // Field-level: only applies to read/edit. Other actions have no field
    // granularity — defer to object grant.
    const fpField = FIELD_PERM_FIELD[action];
    if (!fpField) return objectGrants;

    // Must have object-level read regardless — can't read a field on an
    // object you can't read.
    if (action === 'read' && !objectGrants) return false;
    if (action === 'edit') {
      const hasObjectEdit = objectPerms.some((op) => op.PermissionsEdit === true);
      if (!hasObjectEdit) return false;
    }

    const qualified = `${sobj}.${field}`;
    const relevantFp = this._safeQuery('FieldPermissions').filter(
      (fp) => permsetIds.has(fp.ParentId) && fp.SobjectType === sobj && fp.Field === qualified
    );

    if (relevantFp.length === 0) {
      // No explicit FP rows — inherit from object-level grant.
      return objectGrants;
    }
    // Explicit rows exist — field is granted only if at least one grants it.
    return relevantFp.some((fp) => fp[fpField] === true);
  }

  // --- public: canRecord (sharing-aware) ------------------------------
  //
  // Current behavior: delegates to can() after applying the viewAll /
  // modifyAll escape hatches. This is the correct object-level answer
  // for any record where the user is NOT the owner and no sharing rule
  // applies — which is every record today (we have no Sharing module).
  //
  // Extension points (deliberately stubbed):
  //   1. OwnerId check — if record.OwnerId === user.Id, grant read+edit+delete.
  //   2. Sharing rules / groups / role hierarchy — look up per-record shares.
  //   3. Manual shares (__Share records) — same.
  // When any of those land, they only need to edit this method. Every
  // call-site in the renderer passes the recordId already, so no UI work.

  canRecord(action, sobj, recordId, user) {
    if (!sobj) return false;
    const u = user || this.getActiveUser();
    if (!u) return false;

    // Escape hatches first — viewAll/modifyAll bypass sharing entirely.
    if (action === 'read'  && this.can('viewAll',   sobj, null, u)) return true;
    if ((action === 'edit' || action === 'delete') && this.can('modifyAll', sobj, null, u)) return true;

    // TODO(sharing): when a sharing module lands, insert OwnerId /
    // __Share / role-hierarchy / sharing-rule checks HERE, between
    // the escape-hatch and the object-level fallback. The recordId is
    // already in scope for that purpose.
    if (recordId) {
      // e.g. const rec = this._safeGet(sobj, recordId);
      // if (rec && rec.OwnerId === u.Id) return true;
    }

    // Object-level default — no sharing model yet, so this is authoritative.
    return this.can(action, sobj, null, u);
  }

  // --- diagnostics (useful for admin viewers + tests) -----------------

  debug(user) {
    const u = user || this.getActiveUser();
    if (!u) return {user: null};
    const profile = this.getProfile(u);
    const permsets = this.effectivePermSets(u);
    return {
      user: {Id: u.Id, Name: u.Name, ProfileId: u.ProfileId},
      profile: profile ? {Id: profile.Id, Name: profile.Name} : null,
      permsets: permsets.map((p) => ({Id: p.Id, Name: p.Name, Label: p.Label})),
    };
  }

  // --- pub/sub --------------------------------------------------------

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(ev) {
    for (const fn of this._listeners) {
      try { fn(ev); } catch (_) { /* subscriber errors must not break the engine */ }
    }
  }

  // --- internal helpers -----------------------------------------------

  _invalidateCache() {
    this._cache.permsetsByUser.clear();
  }

  _safeQuery(objectName) {
    try {
      if (typeof this._org.query === 'function') return this._org.query(objectName, {});
      if (typeof this._org.getAll === 'function') return this._org.getAll(objectName);
    } catch (_) { /* fall through */ }
    return [];
  }

  _safeGet(objectName, id) {
    if (!id) return null;
    try {
      return this._org.get(objectName, id) || null;
    } catch (_) {
      try { return this._org.get(id) || null; } catch (_) { return null; }
    }
  }

  _getUser(userId) {
    return this._safeGet('User', userId);
  }
}

export function createPermissions(opts) {
  return new Permissions(opts);
}

// Expose for browser-console debugging.
if (typeof globalThis !== 'undefined' && !globalThis.__pocCloudPermsExposed) {
  globalThis.createPermissions = createPermissions;
  globalThis.__pocCloudPermsExposed = true;
}
