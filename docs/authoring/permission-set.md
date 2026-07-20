# Permission sets

> **Canonical model.** Permissions are authored as **real Salesforce objects with seed records** — `PermissionSet`, `PermissionSetAssignment`, `ObjectPermissions`, `FieldPermissions`. The `permissions.json` shape described in `docs/CONVENTIONS.md §6` is aspirational / legacy and is not used by any current engagement. **Do not author a `permissions.json`.** Author seed rows.

This is the most-forgotten dimension in the engagement. Every other checklist links here. Read it.

---

## Mental model

Salesforce permissions in real life:

- A **`PermissionSet`** bundles object-level CRUD and field-level read/edit.
- A **`Profile`** is, internally, just a special `PermissionSet` flagged `IsOwnedByProfile = true`. The runtime mirrors this — every Profile has exactly one *owned* permset, and additional standalone permsets layer on top.
- A user's effective permissions are the **union** of their profile-owned permset and every assigned standalone permset (joined via `PermissionSetAssignment`).
- An **`ObjectPermissions`** row grants per-object CRUD on a single SObjectType, scoped to one PermissionSet.
- A **`FieldPermissions`** row grants per-field read/edit, scoped to one PermissionSet, addressed as `Object.Field`.

Author all four objects' rows in `seed.json`.

---

## Ripple effects — also update

When you add a new PermissionSet:

- [ ] **`ObjectPermissions` rows** — at minimum one per object the permset should grant any access to. Author **explicit `false`** rows for objects the permset is denied — absent rows are ambiguous.
- [ ] **`FieldPermissions` rows** — for every field that needs gating. Standard fields on standard objects often don't need rows (default visible); custom fields almost always do.
- [ ] **`PermissionSetAssignment` rows** — wire users to the permset. A permset with no assignments is dead weight.
- [ ] **App and nav** — does this persona need a different default app? See [`app-and-nav.md`](./app-and-nav.md).
- [ ] **Layouts / list views / compact layouts** — if the new persona should see different surfaces, check that the existing layout's fields are sensible for them; FLS hiding individual fields is fine, but a layout dominated by hidden fields renders as a sea of blanks.

When you add a new object or field, **every existing PermissionSet** needs new rows. See [`object.md`](./object.md) and [`field.md`](./field.md). This is the bug we keep shipping.

---

## Authoring a PermissionSet

### 1. Add the `PermissionSet` row to seed

```jsonc
// seed.json -> "PermissionSet": [ ... ]
{
  "Id": "permset-sales-rep",
  "Name": "Sales_Rep",
  "Label": "Sales Rep",
  "Description": "Standard sales rep — opportunities, quotes, accounts, contacts.",
  "IsOwnedByProfile": false,
  "ProfileId": null
}
```

If the permset backs a Profile, set `IsOwnedByProfile: true` and `ProfileId` to the Profile row's `Id`. Otherwise leave both empty / false.

Naming: `Pascal_Case` — `Sales_Rep`, `Service_Agent`, `Production_Manager`.

### 2. Author `ObjectPermissions` rows — every object, explicitly

For **every** object in schema (every custom object, every standard object the engagement uses), add one row:

```jsonc
// seed.json -> "ObjectPermissions": [ ... ]
{
  "Id": "op-sales-rep-floor-plan",
  "ParentId": "permset-sales-rep",
  "SobjectType": "Floor_Plan__c",
  "PermissionsRead": true,
  "PermissionsCreate": true,
  "PermissionsEdit": true,
  "PermissionsDelete": false,
  "PermissionsViewAllRecords": false,
  "PermissionsModifyAllRecords": false
}
```

Even when the answer is "all false except read" — **author the row**. Absent = ambiguous; explicit `false` = intentional. The persona walk catches the difference.

`Id` convention: `op-<permset-slug>-<object-slug>`.

### 3. Author `FieldPermissions` rows for gated fields

```jsonc
// seed.json -> "FieldPermissions": [ ... ]
{
  "Id": "fp-sales-rep-floor-plan-cost",
  "ParentId": "permset-sales-rep",
  "SobjectType": "Floor_Plan__c",
  "Field": "Floor_Plan__c.Cost__c",
  "PermissionsRead": true,
  "PermissionsEdit": false
}
```

`Field` is `Object.Field`, both halves matching schema.

**Field-level default behavior** (binding — see `runtime/permissions.js`):

- If **no** `FieldPermissions` row exists for `(sobj, field)` across any of the user's effective permsets, the field **inherits the object-level grant**. Object-level read = field-level read; object-level edit = field-level edit.
- If **one or more** `FieldPermissions` rows exist for that field across the user's permsets, the field is granted **only when at least one** of those rows grants it.
- **Object-level read is a hard prerequisite for field read** — even an explicit `FieldPermissions` row with `PermissionsRead: true` won't help a persona who lacks `ObjectPermissions.PermissionsRead`. Same for edit.

In practice: only author rows for fields you want to *deny* a persona that has object-level access. Granting fields the persona already inherits is harmless but redundant.

### 4. Author `PermissionSetAssignment` rows

```jsonc
// seed.json -> "PermissionSetAssignment": [ ... ]
{
  "Id": "psa-jane-sales-rep",
  "AssigneeId": "005000000000003",
  "PermissionSetId": "permset-sales-rep"
}
```

Every demo user needs at least one assignment. Profile-owned permsets are assigned implicitly via `User.ProfileId` — you don't need a `PermissionSetAssignment` row for the profile-owned permset; you do need one for every standalone permset on top.

### 5. Persona walk

Switch into the new persona via the avatar menu. Click through:

- Every app in `manifest.json.apps` — does the right set of nav objects appear?
- Every nav object's list view — are columns populated?
- A record page on the most-restricted object — are fields visible/editable per intent?
- Every action button (`headerActions`, `rowActions`) — does the persona have the matching CRUD?

---

## Editing an existing PermissionSet

Same checklist, narrower scope. The most common edits:

- **Granting a new object**: add the `ObjectPermissions` row, plus `FieldPermissions` rows for any field you don't want unconditionally visible.
- **Revoking an object**: flip the row's perms to `false`. Don't delete — the explicit-deny signal matters.
- **Hiding a field**: add (or flip) the `FieldPermissions` row to `PermissionsRead: false`. **Confirm no layout has the field as `required` for this persona** — required + invisible breaks create.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| **Proposed** | not yet wired | Every active `PermissionSet` has an `ObjectPermissions` row for every custom object in schema. *(The rule that catches the canonical bug.)* |
| **Proposed** | not yet wired | Every `FieldPermissions.Field` resolves to a real `Object.Field` in schema. |
| **Proposed** | not yet wired | Every `PermissionSetAssignment.AssigneeId` resolves to a real `User`. Every `PermissionSetId` resolves to a real `PermissionSet`. |
| **Proposed** | not yet wired | Every required field on a layout has `PermissionsEdit: true` for every persona that has `create` on the parent object. |

---

## Why not `permissions.json`?

`docs/CONVENTIONS.md §6` describes a `permissions.json` shape with `permissionSets` and `profiles` keys. That shape was an early sketch; it was never wired into the runtime. The current model — real SObjects with seed rows — is what every engagement uses, what the runtime reads, and what the converter will emit as `.permissionset-meta.xml` files.

If CONVENTIONS §6 is updated to match this reality, this note can go away. Until then: author seed rows.
