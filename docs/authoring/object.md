# Adding an object

A new object is the highest-ripple change in the engagement. Custom (`__c`) or standard, the checklist is the same.

> If you only read one section, read **Ripple effects** below. The bug we keep shipping is *adding the object, forgetting the permissions, and the demo silently 401s when a non-admin persona opens it.*

---

## Ripple effects — also update

Adding an object **always** forces edits in these places. Skipping any of them ships a broken demo.

- [ ] **Permissions** — every active `PermissionSet` needs an `ObjectPermissions` row pointing at the new SObjectType. See [`permission-set.md`](./permission-set.md). *This is the one we keep forgetting.*
- [ ] **Seed data** — at least one realistic row of the new object, plus `OwnerId` pointing at a real `User` row, plus the `ObjectPermissions`/`FieldPermissions` rows from the previous bullet. See [`seed-data.md`](./seed-data.md).
- [ ] **Compact layout** — declared on the object itself in `schema.json` (per CONVENTIONS §1.5). Without one, list views fall back to the first few fields and the search tile looks wrong. See [`compact-layout.md`](./compact-layout.md).
- [ ] **List views** — at least one, declared on the object in `schema.json`. Without one the runtime auto-generates `recently_viewed`, which is fine for internal-only objects but always wrong for objects users navigate to. See [`list-view.md`](./list-view.md).
- [ ] **App and nav** — if any persona should be able to *find* this object, add it to the right app's `navItems` in `manifest.json`. See [`app-and-nav.md`](./app-and-nav.md).
- [ ] **Layout** — if the object has a record page, create `layouts/<ApiName>.json`. If you skip the file, the runtime renders a generated default; that is fine for internal join objects, never fine for primary objects. See [`layout.md`](./layout.md).

May also be required depending on the object's role:

- [ ] **Profile** — only if you're adding a *new* Profile alongside the object. Most new objects don't need new Profiles. See [`profile.md`](./profile.md).
- [ ] **Custom components** — if the layout uses any. See [`custom-component.md`](./custom-component.md).
- [ ] **Automations** — if the object participates in a record-triggered flow. See [`automation.md`](./automation.md).

---

## Step-by-step

### 1. Pick the right `apiName` and `keyPrefix`

- Custom objects MUST end in `__c`. Use `Pascal_Snake_Case__c` (`Floor_Plan__c`, `Opportunity_Floor_Plan__c`).
- Standard Salesforce objects use the real API name verbatim — no suffix (`Account`, `Opportunity`, `Quote`).
- Pick a 3-char `keyPrefix` that doesn't collide with an existing one in the engagement. Custom prefixes start with `a` (`a01`, `a02`, …); standard objects use Salesforce's real prefix (`001` for Account, `006` for Opportunity).
- API name is final once seed data references it. Renaming later means rewriting every `Id` reference and every layout — don't.

### 2. Declare the object in `schema.json`

```jsonc
"Floor_Plan__c": {
  "apiName": "Floor_Plan__c",
  "label": "Floor Plan",
  "pluralLabel": "Floor Plans",
  "description": "Builder floor plan; reusable across opportunities.",
  "keyPrefix": "a01",
  "sharingModel": "ReadWrite",
  "nameField": { "type": "AutoNumber", "label": "Name", "displayFormat": "FP-{0000}" },
  "fields": { /* see field.md */ },
  "compactLayout": { /* see compact-layout.md */ },
  "listViews": [ /* see list-view.md */ ]
}
```

`description` is **not** optional — lints will fail (CONVENTIONS §10 rule 1). Standard objects use `"standard": true` and the converter will skip emitting `.object-meta.xml` for them; only the custom fields you add to a standard object get emitted.

### 3. Add `Id`, `OwnerId`, audit fields if useful

Custom objects do not need to declare `Id`, `OwnerId`, `CreatedDate`, etc. by hand — the runtime injects them. Declare them with `"standard": true` only when a layout or list view needs to *display* one.

### 4. Add the object's fields

See [`field.md`](./field.md). Every field added in this step ripples into permissions and (usually) layouts. Don't try to be clever about adding fields later — by the time you remember, the field is invisible to four out of five personas.

### 5. **Wire up permissions before you write the layout**

This is the step that breaks the demo when skipped. For **every** existing `PermissionSet` in seed data:

```jsonc
{
  "Id": "perm-floor-plan-sales-rep",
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

(Schema lives under the `ObjectPermissions` object — `seed.json["ObjectPermissions"]`.) Repeat for every permset: `Sales_Rep`, `Service_Agent`, `System_Administrator`, anything custom. Even if the answer is "all false except `read`", **the row must exist**, otherwise the persona sees a permission-denied state and you assume the object is broken.

If the object has fields the permset shouldn't see, also add `FieldPermissions` rows. See [`permission-set.md`](./permission-set.md).

### 6. Compact layout + list views

Both live on the object itself in `schema.json`. See [`compact-layout.md`](./compact-layout.md) and [`list-view.md`](./list-view.md). Don't skip — the runtime's defaults are demo-grade for join objects only.

### 7. Layout file (if applicable)

If the object has a record page, create `layouts/<ApiName>.json`. See [`layout.md`](./layout.md).

If the object is purely a join row (e.g. `Opportunity_Floor_Plan__c` between Opportunity and Floor_Plan), you can skip the layout file *only* if no one ever clicks the row to open it. Most joins do get clicked — write the layout.

### 8. Seed at least 3 realistic rows

In `seed.json["<ApiName>"]`. Use the client's domain language; no `"Item 1"`, no `"Test"`. Cross-reference other records by their seed `Id`. See [`seed-data.md`](./seed-data.md).

If the object has any `required: true` field with no default, your seed rows MUST populate it. Otherwise the first time someone tries to **create** a new record, the runtime hands them a broken form.

### 9. Add to app navigation if visible

If users should navigate to the object, add its API name to the right app's `navItems` array in `manifest.json`:

```jsonc
"apps": {
  "SalesConsole": {
    "navItems": [ "Account", "Opportunity", "Floor_Plan__c", … ]
  }
}
```

If you don't add it to nav, the only way to reach the object is via a related list on its parent. That's correct for join objects, wrong for primary ones. See [`app-and-nav.md`](./app-and-nav.md).

### 10. Persona walk

Mandatory before commit:

1. Open the runtime in the engagement.
2. For **every** Profile/PermissionSet in the engagement, switch personas via the avatar menu.
3. Open the object's list view, then a record.
4. Confirm visibility matches intent. Pay special attention to fields that should be hidden — `FieldPermissions` mistakes look identical to "the field is just blank for this user" until you go look at someone else's view.

If anything looks wrong, fix it now, not after the demo.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| CONVENTIONS §10 rule 1 | linter | Missing/empty `description`. |
| CONVENTIONS §10 rule 10 | linter | Duplicate object `apiName` across engagement. |
| **Proposed** | not yet wired | Every active `PermissionSet` has an `ObjectPermissions` row for every custom object. *This is the rule that would have caught the bug we shipped.* |
| **Proposed** | not yet wired | Every object referenced from a layout's `relatedLists[].object` exists in schema. |

Until the proposed rules ship, the persona walk in step 10 is the only safety net. Do it.

---

## Removing or renaming an object

Don't, unless you really mean it. Then:

- Renaming changes the `apiName` — every `seed.json` lookup-by-Id, every `layouts/*.json` `relatedLists[].object`, every permset's `ObjectPermissions.SobjectType`, every `automations.json` `triggerObject`, every `manifest.json` `navItems` entry, and every formula referencing `Object__c.Field__c` has to be updated. Ripgrep the API name across the whole engagement and fix every hit.
- Removing means deleting the object entry, all its `seed.json` rows, the layout file, all `ObjectPermissions` rows, all nav entries, and any related lists on parent objects. Search before you delete.
- Bump `seedVersion` in `manifest.json` either way.
