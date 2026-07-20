# Authoring a compact layout

The compact layout lives on the object itself in `schema.json`, under `compactLayout`. It maps to `.compactLayout-meta.xml` in real Salesforce. It controls:

- The fields shown in the header / highlight tile of the record page.
- The fields shown in search-result tiles.
- The fields used by the runtime's fallback list view when no `listViews` are declared.

If omitted, Salesforce uses the System Default (first few fields on the layout). The runtime mirrors that — and it's almost always wrong-feeling. Author one.

---

## Ripple effects — also update

- [ ] **Schema fields** — every name in `fields[]` must exist on the object.
- [ ] **Permissions** — every field listed needs `PermissionsRead` for personas who look up records. Missing FLS makes the search tile look broken. See [`permission-set.md`](./permission-set.md).
- [ ] **List views** — when no `listViews` are declared, the runtime falls back to compact-layout fields. Don't author compact and forget list views; do both. See [`list-view.md`](./list-view.md).
- [ ] **Layout highlights** — there is overlap between `compactLayout.fields` and `layouts/<Object>.json`'s `highlights`. They serve different surfaces (search vs. record page header). They can match; they don't have to.

---

## Step-by-step

### 1. Add the block

```jsonc
"compactLayout": {
  "apiName": "Floor_Plan_Compact",
  "label": "Floor Plan Compact",
  "fields": ["Name", "Builder_Account__c", "Status__c", "Square_Footage__c"]
}
```

### 2. Naming

`apiName` is `<Object>_Compact` by convention. `label` is human-readable.

### 3. Pick fields

3–5 fields that identify the record at a glance. **Always** include `Name`. After that, the most distinguishing attribute (status, value, type), then context (parent account, owner).

Don't include long text or rich text — the tile clips and it looks bad.

Lookups are fine; they render as their target's `Name`. Picklists render as their `label`, not `fullName`.

### 4. Persona walk

Search for a record of this object as each persona. Confirm the tile shows what you expect, with no FLS-blanked fields.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| Implicit | linter | Every `fields[]` entry exists on the object. |
