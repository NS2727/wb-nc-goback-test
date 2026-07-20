# Adding or changing a field

Fields ripple farther than they look. A new field is invisible to four-fifths of the org until you wire its `FieldPermissions`, and a renamed field can break formulas, layouts, list views, compact layouts, and rollups silently.

---

## Ripple effects — also update

For **every** field add, change, or rename:

- [ ] **Permissions** — every `PermissionSet` that grants the parent object `read` should have a `FieldPermissions` row for the new field. Without it, the field is silently invisible to that persona. See [`permission-set.md`](./permission-set.md).
- [ ] **Layouts** — does any `layouts/<Object>.json` need to surface this field? Add it to a section, or deliberately decide not to. Required fields almost always belong on the layout. See [`layout.md`](./layout.md).
- [ ] **Compact layout** — only fields that should appear in the highlight tile / search result. See [`compact-layout.md`](./compact-layout.md).
- [ ] **List views** — does any list view's `columns` or `filters` reference this field? If you changed the type, the filter operator may no longer be valid. See [`list-view.md`](./list-view.md).
- [ ] **Seed data** — back-fill existing rows. Required fields with no `defaultValue` *must* be populated in every seed row, or `recordCreate` blows up the first time someone clones an existing record. See [`seed-data.md`](./seed-data.md).
- [ ] **Formulas / rollups elsewhere** — search for the field's API name across the engagement; any formula or rollup referencing it now needs review. Rollups break silently if the source field type changes.

For Lookup / MasterDetail fields specifically, also:

- [ ] **The target object** — does it exist in schema? Is `referenceTo` spelled exactly? See [`object.md`](./object.md).
- [ ] **Related lists on the target** — adding a child relationship usually means the parent's layout wants a related list for it. See [`layout.md`](./layout.md).
- [ ] **Cascade behavior** — `deleteConstraint` is required; pick deliberately. CONVENTIONS §1.4.

---

## Step-by-step

### 1. Pick the type — exactly one of CONVENTIONS §1.3

`Text`, `TextArea`, `LongTextArea`, `Number`, `Currency`, `Percent`, `Date`, `DateTime`, `Time`, `Checkbox`, `Email`, `Phone`, `Url`, `Picklist`, `MultiselectPicklist`, `Lookup`, `MasterDetail`, `Formula`, `Rollup`, `AutoNumber`.

The strings are exact. The converter maps `type: 'Picklist'` → `<type>Picklist</type>` directly; any drift means hand-fixing every field at conversion time.

### 2. Pick the right `apiName`

- Custom fields end in `__c`. `Camel_Snake__c` (`Plan_Number__c`, `Builder_Account__c`).
- Standard fields on standard objects use the real API name (`AccountId`, `Amount`, `CloseDate`) and `"standard": true`. The converter skips emitting them.
- Standard fields on custom objects (`Id`, `OwnerId`, `CreatedDate`, `LastModifiedDate`, `CreatedById`, `LastModifiedById`) also use `"standard": true` and you only declare them when a layout or list view needs to display them.
- Field API name is final once anything references it. Renaming means a global find-and-replace and a `seedVersion++`.

### 3. Declare the field

```jsonc
"Plan_Number__c": {
  "apiName": "Plan_Number__c",
  "label": "Plan Number",
  "type": "Text",
  "length": 40,
  "required": true,
  "description": "Builder's internal plan SKU."
}
```

Type-specific reminders (full list in CONVENTIONS §1.3):

- **`Text`** — `length` (default 255).
- **`Number` / `Currency` / `Percent`** — `precision` (total digits) AND `scale` (decimals). Don't omit either.
- **`Picklist`** — `picklistValues: [{fullName, label, default?}]`. **Exactly one entry should be `default: true`** (CONVENTIONS §10 rule 3). `MultiselectPicklist` adds `visibleLines`.
- **`Lookup` / `MasterDetail`** — `referenceTo`, `relationshipName` (the *child collection* on the parent, e.g. `Floor_Plans__r`), and **`deleteConstraint`** explicitly. CONVENTIONS §10 rule 2 will fail without it. MasterDetail can never be `SetNull`.
- **`Formula`** — `returnType` AND `formula` written in **real Salesforce formula syntax**. Cross-object refs use dot notation (`Account.Annual_Lot_Target__c`). CONVENTIONS §10 rule 4 will catch references to fields that don't exist.
- **`Rollup`** — `summaryForeignKey` (the lookup/master-detail field on the *child*), `summarizedField` (omit for `COUNT`), `summaryOperation`. `AVG` is not real SFDC — flag it, don't ship it.
- **`AutoNumber`** — `displayFormat` (`'FP-{0000}'`) and `startingNumber`.

### 4. Wire `FieldPermissions` for every relevant permset

For every `PermissionSet` that grants `read` on the parent object, add a row in `seed.json["FieldPermissions"]`:

```jsonc
{
  "Id": "fp-floor-plan-status-sales-rep",
  "ParentId": "permset-sales-rep",
  "SobjectType": "Floor_Plan__c",
  "Field": "Floor_Plan__c.Status__c",
  "PermissionsRead": true,
  "PermissionsEdit": false
}
```

Notes:

- `Field` uses `Object.Field` syntax, both halves matching schema exactly.
- "Hidden" still means the row exists with `PermissionsRead: false` — *not* the row being absent. An absent row reads as "field-level security defaults to hidden" in the runtime, which is correct, but you lose the explicit signal of intent. Author the row.
- Required (`required: true`) fields where the persona can `create` records MUST have `PermissionsEdit: true` for that persona, or every create attempt errors.
- Master-detail and lookup fields follow the same rule — they're fields too.
- Standard fields on standard objects (`Account.Name`, `Opportunity.Amount`) also need `FieldPermissions` if you want to gate them. If you don't author a row, the runtime treats the field as visible — which is usually right for standard fields, sometimes wrong.

### 5. Surface the field in layouts

If it's a primary field (required, customer-facing, sortable), it almost certainly belongs on the record page. Add it to a section in `layouts/<Object>.json`. If it's an internal flag, leave it off. Don't put every field on the layout — but never *forget* a required field. See [`layout.md`](./layout.md).

### 6. List view + compact layout review

If the field is something users would scan or filter by, add it to one or more list views' `columns`. If it's a quick-identity field (status, value, type), consider the compact layout. See [`list-view.md`](./list-view.md), [`compact-layout.md`](./compact-layout.md).

### 7. Back-fill seed data

Every existing seed row of the parent object needs the new field populated if it's `required` and has no `defaultValue`. Even when not required, populate enough rows to make the demo look real — half-empty fields are tells.

For `Picklist`, populate the `fullName` value, not the label (CONVENTIONS §2). For `Lookup` / `MasterDetail`, populate the target record's `Id`.

### 8. Persona walk

Switch through every permset, open the parent object, confirm visibility matches intent. Special attention:

- Field present on the layout but the persona has `PermissionsRead: false` → the runtime renders an empty cell or hides the row. Both look like bugs.
- Field is required but persona has `PermissionsEdit: false` → create form is broken for that persona.

---

## Renaming a field

Pre-flight: ripgrep the field's API name across the entire engagement folder. Hits will be in:

- `schema.json` itself (the field declaration, plus any formulas, rollups, or compact-layout/list-view references on the same or a different object).
- `layouts/*.json` (`fields[].apiName`, `relatedLists[].fields`, `highlights[].apiName`).
- `seed.json` (every record of the parent object, plus any `FieldPermissions` rows).
- `automations/*.{json,jsx}` (filters, assignments, recordUpdate fields).
- `components/*.jsx` (bespoke components reading the field).

Rename everywhere in one commit. Bump `seedVersion`.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| CONVENTIONS §10 rule 2 | linter | Lookup/MasterDetail missing `deleteConstraint`. |
| CONVENTIONS §10 rule 3 | linter | Picklist with no `default: true`. |
| CONVENTIONS §10 rule 4 | linter | Formula references a field that doesn't exist. |
| CONVENTIONS §10 rule 9 | linter | `type: 'Picklist'` without `picklistValues`. |
| CONVENTIONS §10 rule 10 | linter | Duplicate field `apiName` per object. |
| **Proposed** | not yet wired | Every field on a custom object has a `FieldPermissions` row in every permset that grants `read` on the object. |
| **Proposed** | not yet wired | Every `required: true` field with no `defaultValue` is populated in every seed row of its object. |
