# Authoring list views

List views live in the object itself in `schema.json`, under `listViews: []`. Each one maps to a `.listView-meta.xml` in real Salesforce.

If no list views are declared, the runtime synthesizes a `recently_viewed` from the compact layout. That's fine for join objects. Never fine for primary objects users navigate to.

---

## Ripple effects — also update

- [ ] **Schema fields** — every `columns[]` and every `filters[].field` MUST exist on the object.
- [ ] **Permissions** — every persona who opens this list needs `PermissionsRead` on every column field. Missing FLS = blank cells = looks broken. See [`permission-set.md`](./permission-set.md).
- [ ] **App and nav** — list views are only reachable if the object is in some app's `navItems`. See [`app-and-nav.md`](./app-and-nav.md).
- [ ] **Compact layout** — the default fallback list view uses compact-layout fields; if compact is wrong, fallback is wrong. See [`compact-layout.md`](./compact-layout.md).
- [ ] **Seed data** — list views with a `Mine` filter scope or a `value`-based filter need seed rows that actually match, or the list looks empty for the demo persona. See [`seed-data.md`](./seed-data.md).

---

## Step-by-step

### 1. Add a `listViews: []` block to the object

```jsonc
"listViews": [
  {
    "apiName": "active_plans",
    "label": "Active Plans",
    "columns": ["Name", "Builder_Account__c", "Square_Footage__c", "Status__c"],
    "filterScope": "Everything",
    "filters": [
      {"field": "Status__c", "operation": "equals", "value": "Active"}
    ]
  },
  {
    "apiName": "my_plans",
    "label": "My Plans",
    "columns": ["Name", "Status__c", "LastModifiedDate"],
    "filterScope": "Mine",
    "filters": []
  }
]
```

### 2. Naming

`apiName` is `snake_case`. `label` is human-readable, title case. Convention is to have at least:

- `recent` or `recently_viewed` — what users land on by default.
- `all_<plural>` — full inventory.
- One or more domain-meaningful filters (`active_plans`, `open_opportunities`, `my_quotes`).

### 3. `filterScope`

`'Everything' | 'Mine' | 'Team' | 'MyTerritory' | 'Delegated'`. Default `'Everything'`. `'Mine'` filters by `OwnerId == activeUser`; the others map to Salesforce-real scopes.

### 4. `filters[]`

Operators (Salesforce list-view operators only — anything else is illegal in `.listView-meta.xml`):

`equals` | `notEqual` | `lessThan` | `greaterThan` | `lessOrEqual` | `greaterOrEqual` | `contains` | `notContain` | `startsWith` | `includes` | `excludes`

`includes` / `excludes` are for multi-select picklists.

**No imperative filter functions.** If you can't express the filter declaratively, it doesn't belong in a list view — use a layout-level related list, a report (Phase 4+), or a custom component instead.

### 5. `columns[]`

Field API names. They must exist on the object (CONVENTIONS §1.5). For lookups, the column shows the lookup's display label automatically; you don't need to pull `<Lookup>__r.Name` separately.

### 6. Persona walk

Switch personas. For each list view:

- Does it return rows for this persona? An empty list is correct for "Service Agent looking at Sales Rep records," wrong for "Sales Rep looking at their own quotes."
- Are columns populated, or blanked out by FLS?
- Does the filter behave (e.g. `Mine` scope filters by the right OwnerId)?

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| Implicit | linter | Every `columns[]` field exists on the object. |
| **Proposed** | not yet wired | Every `filters[].operation` is in the SFDC operator allow-list. |
| **Proposed** | not yet wired | Every list view's columns have `PermissionsRead: true` for the engagement's `defaultProfile`. |
