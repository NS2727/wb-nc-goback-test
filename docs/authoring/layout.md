# Authoring a layout

A layout file is `layouts/<ObjectApiName>.json`. It maps to a Salesforce Lightning Record Page (FlexiPage). The shape is fixed by CONVENTIONS §3 — every key here will be emitted to real Salesforce metadata by the converter.

Skipping the layout file gives you a generated default (all fields, one section, all related lists stacked). Acceptable for internal join objects, never acceptable for primary objects.

---

## Ripple effects — also update

- [ ] **Schema** — every `fields[].apiName`, every `highlights[].apiName`, every `relatedLists[].fields[]`, every `relatedLists[].object` and `.relationship` MUST exist in `schema.json`. CONVENTIONS §10 rule 5.
- [ ] **Custom components** — every `customComponents[].name` (in any slot) AND every section/related-list custom component MUST be registered in `manifest.json.components`. CONVENTIONS §10 rule 7. See [`custom-component.md`](./custom-component.md).
- [ ] **Permissions** — every field shown on the layout needs `PermissionsRead` for personas you demo. Every action (`headerActions`, `rowActions`) involving create/edit/delete needs the matching object-level perm. See [`permission-set.md`](./permission-set.md).
- [ ] **Cascades** — every `rowActions[]` with `handler: 'delete'` MUST declare `cascade` (even if empty). CONVENTIONS §10 rule 6.
- [ ] **Record types** — `recordType` is required at the top. Today every layout uses `"Default"`. If you add a record-type-specific layout, also see [`record-type.md`](./record-type.md).

---

## Step-by-step

### 1. Create `layouts/<ApiName>.json`

```jsonc
{
  "recordType": "Default",
  "highlights": [
    {"apiName": "Plan_Number__c"},
    {"apiName": "Status__c"}
  ],
  "headerActions": [
    {"label": "Edit",  "handler": "noop"},
    {"label": "Clone", "handler": "noop"}
  ],
  "customComponents": [
    {"slot": "aboveTabs", "name": "FloorPlanCostRollup", "salesforceEquivalent": "LWC"}
  ],
  "tabs": [
    {
      "id": "details",
      "label": "Details",
      "sections": [
        {
          "heading": "Details",
          "columns": 2,
          "fields": [
            {"apiName": "Name"},
            {"apiName": "Builder_Account__c"},
            {"apiName": "Square_Footage__c", "readOnly": true}
          ]
        }
      ],
      "relatedLists": [
        {
          "object": "Opportunity_Floor_Plan__c",
          "relationship": "Opportunity_Floor_Plans__r",
          "fields": ["Name", "Status__c"],
          "rowActions": [
            {"label": "View",   "handler": "view"},
            {"label": "Remove", "handler": "delete", "danger": true,
             "cascade": [{"object": "QuoteLineItem", "via": "Source_OFP__c"}]}
          ],
          "showNew": true
        }
      ]
    }
  ]
}
```

### 2. Highlights

Pick 3–5 fields that identify the record at a glance — name, status, primary value. They render in the header tile. Every entry maps to the highlights panel in a real FlexiPage.

### 3. Sections

Each section has a `heading`, a `columns` count (1 or 2), and a `fields` array. `readOnly: true` maps to `<readOnly>true</readOnly>` on the FlexiPage field.

Group fields by purpose, not by alphabetical order. Required fields go in the first section. System / audit fields go last.

### 4. Related lists

`object` is the API name of the child object. `relationship` is the child collection name on this object (`Opportunity_Floor_Plans__r`) — it MUST match the `relationshipName` declared on the child's lookup/master-detail field. Mismatches silently render an empty list.

`rowActions[].handler` values:
- `view` — navigate to the row's record page.
- `edit` — open inline edit / modal.
- `delete` — remove the row. **Requires `cascade: []` declared.** Use the array to list child objects that must be deleted in lockstep.
- `noop` — placeholder for actions wired up by a custom component.
- A registered component name — invokes that component as a row action (rare).

### 5. Custom components — slot or section?

Three places a custom component can live:

- **`customComponents[]` at the top level**, with `slot: 'aboveTabs' | 'afterSections' | 'belowTabs'`. The component is the entire chrome at that slot.
- **Inside a section** as `{type: 'component', name: 'X'}` — replaces the section's field grid.
- **As a tab** with `customComponent: 'X'` instead of `sections`.

Every `name` MUST be registered in `manifest.json.components`. See [`custom-component.md`](./custom-component.md).

### 6. Persona walk

Switch through every Profile/PermissionSet, open a record of this object. Confirm:

- Every section shown actually has data for the persona (no all-blank sections from FLS hiding).
- Every related list either has rows or shows its empty state cleanly.
- Every header/row action is appropriate to the persona's CRUD perms.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| CONVENTIONS §10 rule 5 | linter | Layout field references a missing `apiName`. |
| CONVENTIONS §10 rule 6 | linter | `handler: 'delete'` missing `cascade`. |
| CONVENTIONS §10 rule 7 | linter | Layout custom component not in `manifest.json`. |
| **Proposed** | not yet wired | `relatedLists[].relationship` matches a real child relationship in schema. |
| **Proposed** | not yet wired | Every required field in the parent object's schema appears somewhere on the layout. |
