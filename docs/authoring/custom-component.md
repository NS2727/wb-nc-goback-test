# Custom components

A custom component is a bespoke React component in `engagements/<slug>/components/`. It surfaces in:

- A layout slot (`customComponents[].name` with `slot: 'aboveTabs' | 'afterSections' | 'belowTabs'`).
- A section (replacing the section's field grid).
- A tab (replacing the tab's `sections`).
- A row action (rare).

Every component must be **registered in `manifest.json.components`** (CONVENTIONS §10 rule 7) and **tagged with its intended Salesforce equivalent** (CONVENTIONS §8) so the converter can emit a placeholder LWC bundle.

---

## Ripple effects — also update

- [ ] **`manifest.json.components`** — registration is mandatory. The map's key is the component name as referenced from layouts; the value is the path relative to the engagement.
- [ ] **Layout file(s)** — every `name` referenced in any `customComponents[]` slot, section, or tab MUST match the registered key exactly. Typos render as silent empty slots.
- [ ] **Schema fields** — components that read/write specific fields by API name break when those fields are renamed. If the component is brittle to field renames, list the fields it depends on in a header comment.
- [ ] **Permissions** — components that perform reads or writes need to honor the active persona's perms. The runtime exposes a `Permissions` engine (`runtime/permissions.js`) with `perms.can(action, sobj, field?)` for object/field gating and `perms.canRecord(action, sobj, recordId)` for record-aware gating. Use `canRecord` at every action-button site (Edit / Delete / Clone / inline pencil) so future sharing logic plugs in without component edits. If the component bypasses perms with raw `org.update`, that's a security smell. See [`permission-set.md`](./permission-set.md).
- [ ] **Seed data** — components that render aggregations or matrices need realistic data to look right. See [`seed-data.md`](./seed-data.md).

---

## Step-by-step

### 1. Create the file

```
engagements/<slug>/components/<ComponentName>.jsx
```

Component name is `PascalCase`. File name matches.

### 2. Header comment

```jsx
// @salesforce-equivalent: LWC
// @consumes: Floor_Plan__c (Plan_Number__c, Square_Footage__c, Status__c)
// @consumes: Opportunity_Floor_Plan__c (Floor_Plan__c, Status__c)
// @writes:   Floor_Plan_Product__c
```

These markers are read by the converter to scaffold an LWC bundle and to flag which fields the component breaks if renamed.

### 3. Implement

Follow the patterns in existing components (`BidMatrixView.jsx`, `FloorPlanCostRollup.jsx`). In particular:

- Read records through the runtime's org API, not localStorage directly. Otherwise persistence diverges from the rest of the runtime.
- Write through the same API so automations chained on writes fire.
- Render with the runtime's design tokens — the engagement is a Salesforce visual mimic.

### 4. Register in manifest

```jsonc
"components": {
  "FloorPlanCostRollup": "components/FloorPlanCostRollup.jsx"
}
```

The key is the name layouts reference. The value is the path relative to the engagement folder.

### 5. Reference from a layout

In `layouts/<Object>.json`, in any of:

```jsonc
// Top-level slot
"customComponents": [
  {"slot": "aboveTabs", "name": "FloorPlanCostRollup", "salesforceEquivalent": "LWC"}
]

// Inside a section
{ "type": "component", "name": "BidMatrixView", "salesforceEquivalent": "LWC" }

// As a tab
{ "id": "matrix", "label": "Bid Matrix", "customComponent": "BidMatrixView" }
```

`salesforceEquivalent` is per-reference and per-registration; CONVENTIONS §8 wants it explicit at the manifest registration AND any inline use.

### 6. Persona walk

For every persona that opens the parent record:

- Does the component render at all?
- Are reads honoring FLS? (Hidden fields should not appear in the component.)
- Are writes refused for personas without perms? (The component should disable buttons it can't deliver, not let them click and fail silently.)

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| CONVENTIONS §10 rule 7 | linter | Layout references a component not in `manifest.json`. |
| **Proposed** | not yet wired | Every registered component file exists at the declared path. |
| **Proposed** | not yet wired | Every component header has `@salesforce-equivalent` and `@consumes` markers. |
