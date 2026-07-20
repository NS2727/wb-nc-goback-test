# Record types

> **Forward-looking.** Today no engagement declares record types — every layout pins to `recordType: "Default"`. The runtime accepts the field and the converter will emit `<recordType>` to FlexiPage XML. This file documents the *intended* workflow for when an engagement actually needs them.

Add this dimension when one object's behavior visibly forks. Two examples:

- **Opportunity**: "Production Builder" vs. "Custom/Retrofit/Retail" — different layouts, different stages, different required fields.
- **Account**: "Builder" vs. "Homeowner" — different field set, different related lists.

If you find yourself adding `Opportunity_Type__c` *and* branching layouts on it, that's a record type.

---

## Ripple effects — also update

- [ ] **Schema** — declare a `recordTypes` array on the object (forward-looking shape — not currently in CONVENTIONS §1; propose the addition before authoring).
- [ ] **Layout file(s)** — one `layouts/<Object>__<RecordType>.json` per record type, each pinning `recordType` to its API name. The current `layouts/<Object>.json` becomes the `Default` fallback. See [`layout.md`](./layout.md).
- [ ] **Permissions** — record-type-level visibility is a real Salesforce concept. Author it on `PermissionSet` once the convention lands. See [`permission-set.md`](./permission-set.md).
- [ ] **Seed data** — every record gets a `RecordTypeId` field. Back-fill every existing row to one of the new types. See [`seed-data.md`](./seed-data.md).
- [ ] **Picklist values per record type** — Salesforce supports per-record-type picklist value subsets. Forward-looking; not in CONVENTIONS yet.
- [ ] **List views** — filter scope can include `RecordType.Name` once seeded. See [`list-view.md`](./list-view.md).

---

## Proposed shape (not yet in CONVENTIONS)

```jsonc
"Opportunity": {
  "recordTypes": [
    {
      "apiName": "Production_Builder",
      "label": "Production Builder",
      "default": true,
      "description": "Multi-floor-plan builder opportunities."
    },
    {
      "apiName": "Custom_Retrofit_Retail",
      "label": "Custom / Retrofit / Retail",
      "description": "One-off custom or retrofit opportunities."
    }
  ]
}
```

Layouts:

- `layouts/Opportunity__Production_Builder.json` — `recordType: "Production_Builder"`.
- `layouts/Opportunity__Custom_Retrofit_Retail.json` — `recordType: "Custom_Retrofit_Retail"`.

Naming convention: file name is `<Object>__<RecordType>.json` (double underscore mirrors Salesforce's `<Object>__<RT> Layout.layout-meta.xml`).

Seed:

```jsonc
{
  "Id": "opp-001",
  "Name": "Acme Phase 2",
  "RecordTypeId": "Production_Builder",
  ...
}
```

`RecordTypeId` is by API name in seed (the runtime resolves to a synthetic Id). The converter emits the real RT Id at export time.

---

## Don't author this yet

Until CONVENTIONS §1 is updated to include `recordTypes`, don't ship any. Open a PR proposing the convention first (per CONVENTIONS §11 changelog discipline), then update this file from "forward-looking" to "binding" and ship.
