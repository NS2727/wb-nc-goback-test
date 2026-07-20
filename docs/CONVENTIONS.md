# POC Cloud Authoring Conventions

These rules are **binding**. They exist to keep the door open to the golden-egg conversion: the ability to take any POC Cloud engagement and emit a Salesforce DX project with real metadata files and Apex class stubs. Every rule in this document traces back to something Salesforce cares about.

If a rule makes authoring awkward, bring it up — do not silently violate it.

---

## 1. Schema (`schema.json`)

### 1.1 Objects

Every custom object MUST declare:

| Property | Required | Notes |
|---|---|---|
| `apiName` | yes | Custom objects end in `__c` (e.g. `Floor_Plan__c`). Standard objects use the real API name (`Account`, `Opportunity`, `Quote`, `QuoteLineItem`, etc.) — no suffix. |
| `label` | yes | Singular, human-readable (`"Floor Plan"`). |
| `pluralLabel` | yes | Plural (`"Floor Plans"`). |
| `description` | yes | One sentence. Lints will fail if blank. |
| `nameField` | yes | `{type: 'Text' \| 'AutoNumber', label: 'Name', displayFormat?: 'FP-{0000}'}`. Always present — every SFDC object has a Name field. |
| `sharingModel` | no | `'ReadWrite' \| 'Read' \| 'Private'`. Default `'ReadWrite'`. |
| `deploymentStatus` | no | `'Deployed' \| 'InDevelopment'`. Default `'Deployed'`. |
| `standard` | no | `true` for standard Salesforce objects (Account, Opportunity, Contact, Product2, Quote, QuoteLineItem, Task, Event, FeedItem, User, Profile, etc.). When `true`, the converter skips emitting `.object-meta.xml` — only custom fields on the object get written. Default `false`. |
| `keyPrefix` | no | Three-char Salesforce key prefix (e.g. `'001'` for Account, `'a01'` for a custom object). Runtime uses it to stamp realistic IDs. Optional for custom objects (runtime will pick one); required for standard objects. |

### 1.2 Fields

Every field MUST declare:

| Property | Required | Notes |
|---|---|---|
| `apiName` | yes | Custom fields end in `__c`. Standard fields use real API name (`AccountId`, `Amount`, `CloseDate`). |
| `label` | yes | Human-readable. |
| `type` | yes | Exactly one of the Salesforce types listed in 1.3. |
| `description` | recommended | One sentence. |
| `required` | no | Boolean. Default false. |
| `externalId` | no | Boolean. Default false. |
| `unique` | no | Boolean. Default false. |
| `standard` | no | `true` for native Salesforce fields — both standard fields on standard objects (e.g. `Account.Name`, `Opportunity.Amount`, `Contact.Email`) and standard-provided fields on custom objects (Id, OwnerId, CreatedDate, LastModifiedDate, CreatedById, LastModifiedById). When `true`, the converter skips emitting `.field-meta.xml`. Default `false`. |
| `inlineHelpText` | no | One- or two-sentence string surfaced as the `(?)` tooltip next to the field label on record pages and edit modals. Maps directly to `<inlineHelpText>` in `.field-meta.xml`. Use to clarify business meaning, allowed values, or "filled by automation" semantics. Keep under ~255 characters; longer text belongs in `description` (which is a metadata-only doc field). |

Type-specific properties are covered below.

### 1.3 Field types (use these exact strings)

- `Text` — add `length` (default 255).
- `TextArea` — long rich text. Add `length` (default 32768) and `visibleLines`.
- `LongTextArea` — plain long text.
- `Number` — add `precision` (total digits) and `scale` (digits after decimal).
- `Currency` — add `precision` and `scale`.
- `Percent` — add `precision` and `scale`.
- `Date` / `DateTime` / `Time` — no extra props.
- `Checkbox` — add `defaultValue` (boolean).
- `Email` / `Phone` / `Url` — no extra props.
- `Picklist` — add `picklistValues: [{fullName, label, default?}]`. Order matters.
- `MultiselectPicklist` — add `picklistValues` and `visibleLines`.
- `Lookup` — add `referenceTo` (API name of target object), `relationshipName` (child collection name on parent, e.g. `Floor_Plans__r`), `deleteConstraint: 'Cascade' | 'Restrict' | 'SetNull'`. For **polymorphic** lookups (e.g. `Task.WhatId`, `Task.WhoId`), use `polymorphicReferenceTo: [<ApiName>, ...]` instead of `referenceTo`. The runtime resolves the target by reading the sidecar field whose API name is the lookup's API name with `Id` replaced by `Type__c` (e.g. `WhatId` → `WhatType__c`). The sidecar must be a Picklist whose values exactly match the target object API names. Real Salesforce metadata maps a polymorphic lookup to multiple `<referenceTo>` entries inside a single `<field>` block. *Picker behavior:* in **Exclude** mode the Schema Picker narrows `polymorphicReferenceTo` to the picked subset (e.g. `Task.WhatId` survives with 3 targets if 3 of 5 are picked) and only fully strips the field when zero targets are picked.
- `MasterDetail` — same as Lookup, but `deleteConstraint` defaults to `'Cascade'` and cannot be `'SetNull'`.
- `Address` — compound field for the canonical 5-piece Salesforce address (`BillingAddress`, `ShippingAddress`, `MailingAddress`, `OtherAddress`, etc.). **The compound itself stores nothing.** The five subfields hold the data and MUST exist on the schema: `<Prefix>Street`, `<Prefix>City`, `<Prefix>State`, `<Prefix>PostalCode`, `<Prefix>Country`. Reference the compound API name (not the subfields) in layouts to get the inline-expanding cell — display concatenates the multi-line address, edit explodes into 5 sub-inputs in a 2-col grid with Save / Cancel. `build_metadata_source.py` auto-emits Address compound entries when it sees the subfields in the SF describe.
- `Formula` — add `returnType` (Text/Number/Currency/Date/Checkbox/etc.), `formula` (string written in **actual SFDC formula syntax**).
- `Rollup` — add `summaryForeignKey` (the lookup/master-detail field on the child), `summarizedField` (field on child to aggregate; omit for COUNT), `summaryOperation: 'SUM' | 'MIN' | 'MAX' | 'COUNT' | 'AVG'` (AVG is not standard SFDC — flag it), optional `summaryFilterItems`.
- `AutoNumber` — add `displayFormat` (e.g. `'FP-{0000}'`) and `startingNumber`.

**Why exact type strings matter.** The Metadata API expects these exact literals. A converter maps `type: 'Picklist'` → `<type>Picklist</type>` directly. Any drift means hand-fixing every field at conversion time.

### 1.6 System / audit fields

Audit fields are stamped by the runtime on every insert/update and locked read-only across every edit surface, regardless of any layout `behavior` or schema `calculated` flag. The canonical set:

| Field | Stamped on | Editable in any UI? |
|---|---|---|
| `CreatedById` | Insert | No |
| `CreatedDate` | Insert | No |
| `LastModifiedById` | Update | No |
| `LastModifiedDate` | Update | No |
| `SystemModstamp` | Insert + Update | No |
| `LastActivityDate` | Auto (via Task/Event triggers) | No |
| `LastViewedDate` | Auto (per-user view tracking) | No |
| `LastReferencedDate` | Auto (per-user reference tracking) | No |

**UI surfacing.**

- **EditRecordModal** renders audit fields when the layout includes them (e.g. a `System Information` section), but always as read-only inputs.
- **NewRecordModal** filters them out of layout-driven create forms entirely — they're stamped by `org.js` on insert, never user-supplied. Matches Salesforce's "System Information shows in Details and Edit but not New" behavior.
- **Inline edit** does not render a pencil affordance on audit fields.

Standard SF default layouts ship a `System Information` section with `CreatedById` + `LastModifiedById` marked `Readonly`. The layout converter preserves that section verbatim; the runtime enforces the read-only contract independently.

### 1.4 Relationships

Lookups and master-details MUST declare `deleteConstraint` explicitly. Do not rely on defaults. The runtime will use this value for cascade behavior; the converter will use it for `<deleteConstraint>` in the `.field-meta.xml`.

If a relationship also implies a UI related list on the parent, declare it on the parent layout — relationships and layouts are separate concerns.

### 1.5a Record Types

Real Salesforce: a Record Type binds a record to a *Sales Process* (Opportunity), *Lead Process* (Lead), *Support Process* (Case), or its own picklist filtering and layout assignment otherwise. In our schema, declare them as a `recordTypes` array on the object:

```jsonc
"recordTypes": [
  {
    "apiName": "NC_Production",
    "label": "New Construction - Production",
    "description": "Production-builder NC opportunities (KB Home, Lennar, etc.). Goes through closed-won-project flow → PMT_Project.",
    "active": true,
    "salesProcess": [           // Stage names visible for this Record Type
      "Prospecting", "Qualification", "Needs Analysis",
      "Proposal/Price Quote", "Negotiation/Review",
      "Closed Won", "Closed Lost"
    ],
    "typeBinding": "New Construction - Production"  // Which Type picklist value this RT pairs with (one-to-one for our model)
  }
]
```

Rules:
- `apiName` ends in **no** suffix (Salesforce-real). Use Pascal_Snake_Case.
- `salesProcess` is the full ordered set of allowed Stage names (Opportunity), Status names (Lead/Case), or other process-driven picklist values for that Record Type.
- `typeBinding` is a POC-only convenience: it ties this Record Type to a specific Type picklist value so the runtime can default Type when a Record Type is chosen at create time. In real Salesforce this happens via Page Layout Assignment + Field-Level Security; we collapse it here.
- Layout assignment: layouts can opt in to a specific Record Type with `"recordType": "<apiName>"` at the top. A layout with `"recordType": "Default"` applies to records whose Record Type isn't otherwise assigned.

### 1.5 Compact layouts and list views

Compact layouts and list views live on the object, not the page layout. They map to their own Salesforce metadata types.

**Compact layout** — optional per object:

```jsonc
"compactLayout": {
  "apiName": "Account_Compact",
  "label": "Account Compact",
  "fields": ["Name", "Type", "Phone", "BillingCity"]
}
```

Maps to `.compactLayout-meta.xml`. If omitted, Salesforce uses the System Default (first few fields on the layout).

**List views** — any number per object:

```jsonc
"listViews": [
  {
    "apiName": "Builders",
    "label": "Builders",
    "columns": ["Name", "Phone", "BillingCity", "Annual_Lot_Target__c"],
    "filterScope": "Everything",
    "filters": [
      {"field": "Type", "operation": "equals", "value": "Builder"}
    ]
  }
]
```

Rules:
- `filterScope`: `'Everything' | 'Mine' | 'Team' | 'MyTerritory' | 'Delegated'`. Default `'Everything'`.
- `filters[].operation`: Salesforce list view operators only — `'equals' | 'notEqual' | 'lessThan' | 'greaterThan' | 'lessOrEqual' | 'greaterOrEqual' | 'contains' | 'notContain' | 'startsWith' | 'includes' | 'excludes'`.
- **No imperative filter functions.** The shape must be Salesforce-declarative so the converter emits valid `.listView-meta.xml`. If a filter can't be expressed in SFDC list view syntax, it doesn't belong in a list view — use a layout + related list or a report instead.
- `columns[]` must reference fields that exist on the object.
- If no list views are declared, the runtime provides a default `recently_viewed` list that shows `compactLayout.fields` (or the first 5 fields).

**Runtime chrome on list views.** The list view shape above stays unchanged — these are runtime affordances rendered around the data:

- View picker dropdown + pin/unpin (`poccloud:<slug>:listview:pinned:<sobj>` in localStorage).
- **New** button (gated by `can('create', sobj)`); opens the `#/n/<sobj>` overlay, which resolves a registered `New<Sobj>Modal` component if one exists, else the generic NewRecordModal.
- **Search this list** input — client-side substring match across visible-column values.
- **Settings gear** dropdown: New View / Clone / Rename / Sharing Settings / **Select Fields to Display** / Delete / **Reset Column Sorting** / Reset Column Widths. Wired today: Select Fields to Display (dual-list field picker, persists per `(slug, sobj, viewId)` to localStorage), Reset Column Sorting. Others are placeholders that toast `"Not yet implemented in POC."`
- **Refresh** icon.
- **Per-row action caret**: View / Edit / Clone / Delete (gated by record-level perms). Edit opens the generic EditRecordModal; Delete shows a confirmation modal then `ORG().delete`.
- Column sort by header click (one column at a time; third click clears).

---

## 2. Seed data (`seed.json`)

Shape: `{ "<ObjectApiName>": [ {record}, {record}, ... ] }`.

Rules:

- Every record MUST have an `Id`. Use the same ID shape across the engagement (e.g. `001000000000000000`, `006000000000000000`). IDs are referential — other records point to them.
- Lookup / master-detail fields hold the target record's `Id`.
- Picklist fields hold the `fullName` value, not the label.
- Currency/number fields hold JavaScript numbers, not strings.
- Dates hold ISO strings (`"2026-04-22"`).
- DateTimes hold ISO strings with timezone (`"2026-04-22T14:30:00-05:00"`).
- Every record SHOULD have `CreatedDate` and `LastModifiedDate` ISO strings for realism. These are generated if missing but authoring them produces better demo dates.
- Every record SHOULD have `OwnerId` pointing to a `User` record.
- Realistic values only. No "Item 1" / "Test" / "Lorem ipsum". Use client-domain names.

---

## 2.5 Manifest — Lightning Apps + custom workspaces

`manifest.json` declares the engagement's Lightning Apps. Each app gets its own nav menu (sobjs the user can land on) and custom workspace tabs (component-backed pages — Dispatch Console, etc.).

```jsonc
{
  "slug": "wesbobs",
  "displayName": "WES / Bob's",
  "defaultApp": "SalesConsole",
  "apps": {
    "SalesConsole": {
      "label": "Sales Console",
      "iconBg": "#1976d2",
      "navItems": ["Account", "Contact", "Opportunity", "Quote"],
      "customNavItems": [
        {
          "id": "DispatchConsole",
          "label": "Field Service Dispatch",
          "iconInitials": "FS",
          "iconBg": "#e07b00",
          "component": "DispatchConsole",
          "route": "#/c/DispatchConsole",
          "salesforceEquivalent": "LWC"
        }
      ]
    },
    "ServiceConsole": { "label": "Service Console", "navItems": [...] }
  }
}
```

Rules:

- `defaultApp` MUST resolve to a key in `apps`. Linter will verify.
- Each `apps[].navItems[]` entry MUST be an sobj API name that exists in the engagement schema. Linter will verify.
- `apps[].customNavItems[]` — Lightning-app-style tabs backed by a registered component. Each entry MUST have `id` (unique within the app), `label`, `component` (must exist in `manifest.components`). `iconInitials` (2 chars), `iconBg` (hex), `route` (hash route — defaults to `#/c/<component>`), and `salesforceEquivalent` (default `"LWC"`) are optional.
- Runtime persists the user's active app selection per-engagement in `sessionStorage[poc:activeApp:<slug>]`, falling back to `defaultApp`. App Launcher switches between them.

The App & Nav editor in Setup (`runtime/admin/setup.html`) authors this whole block visually — add / rename / reorder / delete apps, drag-to-reorder navItems, add custom tabs by picking from registered components.

---

## 3. Layouts (`layouts/<ObjectApiName>.json`)

Shape maps to Salesforce Lightning Record Page (FlexiPage) structure. Tabs hold a unified `blocks[]` array — each block is one of `section`, `relatedList`, or `component`. Mix freely within a tab.

```jsonc
{
  "recordType": "Default",             // or a specific record type API name
  "highlights": [
    {"apiName": "Amount"},
    {"apiName": "StageName"}
  ],
  "headerActions": [
    {"label": "Edit", "handler": "noop"},
    {"label": "Delete", "handler": "noop"}
  ],
  "tabs": [
    {
      "id": "details",
      "label": "Details",
      "blocks": [
        {
          "type": "section",
          "heading": "Opportunity Information",
          "columns": 2,
          "fields": [
            {"apiName": "Name"},
            {"apiName": "AccountId"},
            {"apiName": "Amount", "readOnly": true},
            {"apiName": "BillingAddress"},          // Address compound — expands inline on edit
            {"apiName": "CloseDate"}
          ]
        },
        {
          "type": "section",
          "heading": "System Information",
          "columns": 2,
          "fields": [
            {"apiName": "CreatedById", "readOnly": true},
            {"apiName": "LastModifiedById", "readOnly": true}
          ]
        }
      ]
    },
    {
      "id": "related",
      "label": "Related",
      "default": true,
      "blocks": [
        {
          "type": "relatedList",
          "object": "Opportunity_Floor_Plan__c",
          "relationship": "Floor_Plans__r",
          "columns": ["Name", "Floor_Plan__c", "Status"],
          "rowActions": [
            {"label": "View", "handler": "view"},
            {"label": "Remove", "handler": "delete", "danger": true,
             "cascade": [{"object": "QuoteLineItem", "via": "Source_OFP__c"}]}
          ],
          "showNew": true
        }
      ]
    },
    {
      "id": "overview",
      "label": "Overview",
      "blocks": [
        {"type": "section", "heading": "Key Info", "columns": 2, "fields": [
          {"apiName": "Name"}, {"apiName": "StageName"}
        ]},
        {"type": "relatedList", "object": "Case", "columns": ["CaseNumber", "Status", "Subject"]},
        {"type": "component", "component": "BidMatrixView", "label": "Bids",
         "salesforceEquivalent": "LWC"}
      ]
    }
  ]
}
```

### 3.1 Block types

| Type | Shape | Notes |
|---|---|---|
| `section` | `{heading, columns: 1|2, fields: [{apiName, readOnly?}]}` | Fields rendered in a 1- or 2-col grid. `readOnly` overrides the schema's editability. Address compound fields render specially — see §1.3. |
| `relatedList` | `{object, relationship?, columns?, label?, rowActions?, showNew?}` | `object` MUST be an sobj in the engagement schema (runtime silently hides the block otherwise). `columns[]` defaults to the related object's compactLayout. |
| `component` | `{component, label?, props?, salesforceEquivalent?}` | `component` MUST exist in `manifest.components`. Receives `{record, sobj, id, customActions, ...props}` at render time. `salesforceEquivalent` (default `"LWC"`) declares the intended real-Salesforce surface for the converter. |

### 3.2 Rules

- `tabs[].blocks[]` is canonical. Lower-priority `tab.sections[]` and `tab.relatedLists[]` are still accepted (synthesized into blocks at render time) for backward compatibility — the Layout Editor migrates legacy layouts to the blocks shape on first save.
- `fields[].apiName` MUST reference a field declared in schema. Linter will verify.
- `readOnly: true` maps to `<readOnly>true</readOnly>` on the FlexiPage field. Audit fields (§1.6) are always read-only regardless.
- `customNavItems` (App nav) and `component` blocks (Layout) both consume entries from `manifest.components`. Same registry, different surfaces.
- Tabs, sections, related lists, and components MUST use these names. A converter maps 1:1 to FlexiPage components.

### 3.3 Edit layouts (`<Object>__Edit.json`)

Engagements MAY ship an optional `<Object>__Edit.json` consumed exclusively by the Edit modal. Sections-only by convention — `relatedList` and `component` blocks don't make sense in an edit form. Resolution priority for which layout drives the Edit modal:

1. `<Object>__Edit.json` if present
2. `<Object>.json` section blocks (filtered to `type === 'section'`)
3. Generic all-fields fallback

When absent, the Edit modal uses the view layout. Useful when the natural record page is too dense for clean editing — author a tighter edit form without touching display.

---

## 4. Flows (`flows/<FlowApiName>.json`) — Phase 3 onward

Flow files are authored against Flow's real node vocabulary. Each flow has:

```jsonc
{
  "apiName": "Custom_Bid_Intake",
  "label": "Custom Bid Intake",
  "processType": "Flow",                // Flow | AutoLaunchedFlow | RecordBeforeSave | RecordAfterSave | ScreenFlow
  "triggerType": "None",                // None | RecordAfterSave | RecordBeforeSave | Scheduled | PlatformEvent
  "triggerObject": null,                // API name of trigger sobj, if any
  "entryConditions": [],                // same shape as record-triggered flow filters
  "variables": [
    {"name": "recordId", "dataType": "String", "isInput": true}
  ],
  "start": "screen_customer_info",
  "nodes": {
    "screen_customer_info": {
      "type": "screen",
      "label": "Customer Info",
      "fields": [...],
      "next": "decision_has_permit"
    },
    "decision_has_permit": {
      "type": "decision",
      "rules": [
        {"condition": "{!vars.permitRequired} == true", "next": "screen_permit"}
      ],
      "default": "screen_review"
    }
  }
}
```

Supported node types (expanded through Phase 3): `screen`, `decision`, `assignment`, `recordCreate`, `recordUpdate`, `recordLookup`, `recordDelete`, `loop`, `collectionSort`, `subflow`, `customScreen` (for a bespoke component used as a flow screen — tagged with LWC equivalent).

---

## 5. Automations (`automations.json`) — Phase 3 onward

Record-triggered flows, scheduled flows, and approval processes live in the engagement's `automations.json`. Same flow shape as above, plus explicit `order` so the runtime and Flow Trigger Explorer viewer can evaluate them in a consistent sequence. Declaration format and trigger semantics mirror Salesforce record-triggered flow metadata.

---

## 6. Permissions — **LEGACY shape, do not author**

> **This section describes a shape that was never wired into the runtime.** The canonical model is **real Salesforce SObjects with seed records** — `PermissionSet`, `PermissionSetAssignment`, `ObjectPermissions`, `FieldPermissions`. Author them in `seed.json`. See [`docs/authoring/permission-set.md`](./authoring/permission-set.md) and [`docs/authoring/profile.md`](./authoring/profile.md) for the binding workflow.
>
> The shape below is preserved for historical context. Do not create a `permissions.json` file in any engagement.

<details>
<summary>Original (legacy) shape</summary>

Profiles and permission sets were originally sketched as:

```jsonc
{
  "permissionSets": {
    "Sales_Rep": {
      "label": "Sales Rep",
      "objectPermissions": {
        "Opportunity": {"read": true, "create": true, "edit": true, "delete": false},
        "Floor_Plan__c": {"read": true, "create": false, "edit": false, "delete": false}
      },
      "fieldPermissions": {
        "Opportunity.Amount": {"read": true, "edit": true}
      }
    }
  },
  "profiles": {
    "Standard": {
      "permissionSets": ["Sales_Rep"]
    }
  }
}
```

This was an early sketch. The runtime engine (`runtime/permissions.js`) reads SObject rows, not this shape.

</details>

---

## 7. Custom logic — Apex stub markers

Any JavaScript helper that implements **business logic** (not rendering) MUST be tagged:

```js
// @apex-equivalent: FloorPlanService.snapshotToOfp(Id floorPlanId, Id opportunityId)
// @invoked-from: flows/New_Production_Opportunity.json (node: create_ofps)
function snapshotFpToOfp(planId, oppId) { ... }
```

The converter reads these markers and emits an Apex class skeleton. Signature, invocation point, and intent are preserved.

---

## 8. Custom components — LWC markers

Any bespoke React component in an engagement's `components/` folder MUST declare its intended Salesforce equivalent in the engagement's `manifest.json`:

```jsonc
{
  "components": {
    "BidMatrixView": {
      "file": "components/BidMatrixView.jsx",
      "salesforceEquivalent": "LWC",
      "description": "Editable bid matrix for Production Builder opportunities."
    }
  }
}
```

---

## 9. Naming conventions

- Object API names: `PascalSnake_Case__c` (`Floor_Plan__c`, `Opportunity_Floor_Plan__c`).
- Field API names: `Camel_Snake__c` (`Plan_Number__c`, `Builder_Account__c`).
- Relationship names: camelCase plural with `__r` suffix on the parent's child collection (`Floor_Plans__r`, `Opportunity_Floor_Plans__r`).
- Flow API names: snake_case (`custom_bid_intake`).
- Automation names: snake_case (`opp_won_creates_work_order`).
- Permission set names: Salesforce convention — `Pascal_Case` (`Sales_Rep`, `Service_Agent`).

---

## 10. Linting

Every commit should pass lint. Run `node scripts/lint-engagement.mjs <slug>` against the engagement folder.

Rules (enforced Phase 2+):

1. Every object has a non-empty `description`.
2. Every Lookup/MasterDetail declares `deleteConstraint`.
3. Every Picklist has at least one value with `default: true`.
4. Every Formula references only fields that exist in schema.
5. Every layout block:
   - `section` — `fields[].apiName` exists in schema.
   - `relatedList` — `object` exists in schema.
   - `component` — `component` is registered in `manifest.components`.
6. Every rowAction with `handler: 'delete'` declares its cascade (even if empty).
7. Every custom component referenced in a layout or `apps[].customNavItems[]` is registered in `manifest.json.components`.
8. Every Apex-stub marker includes both `@apex-equivalent` and `@invoked-from`.
9. No `type: 'Picklist'` without `picklistValues`.
10. Field API names unique per object; object API names unique across engagement.
11. `manifest.defaultApp` resolves to a key in `manifest.apps`.
12. Every `apps[].navItems[]` entry resolves to an sobj in the schema.
13. `<Object>__Edit.json` (if present) contains only `section` blocks.
14. Address compound fields (`<Prefix>Address` with `type: "Address"`) — the 5 subfields must exist on the same object.

> Rules 5 (block-aware), 11, 12, 13, 14 are new with the blocks/multi-app/Address-compound/Edit-layout pass. Older rules (1-4, 6-10) are stable.

---

## 11. Mobile form factor (added T8.L round 7)

POC Cloud supports two viewports: `desktop` (the default Salesforce Lightning console look) and `mobile` (a phone-outline shell wrapping engagement-specific mobile content). Both viewports share the same schema, seed, layouts, automations, and permissions. The mobile viewport is opt-in per engagement.

**Authoring rules.**

- **Viewport is a runtime concern, not engagement metadata.** Do not invent a per-engagement `viewport` field in `manifest.json` — the runtime tracks the active viewport in `localStorage['poccloud.viewport']` and the URL `?mobile=1` param. Engagements just register the mobile-side component (see below) and the runtime routes to it when active.
- **`MobileShell` is the canonical mobile wrapper.** Any engagement that ships a mobile UI registers a `*MobileApp` component (e.g., `FieldServiceMobileApp` for WES/Bob's) in `manifest.components`. The component renders its content inside `<MobileShell>...</MobileShell>` — that's where the phone outline, status bar, and bottom-nav slot live.
- **Same metadata, different rendering surface.** Mobile flows that write `org.create/update/delete` MUST go through the same automation bus as desktop. Don't fork "mobile-only" automation paths. If a flow needs to behave differently on mobile, branch inside the trigger handler — not by splitting the trigger registration.
- **Tab state is per-viewport.** `ConsoleStore` keys its tab/route state per viewport so opening a record on mobile does not pollute the desktop tab list and vice versa. Engagements never need to touch this — it's a runtime concern.
- **Mobile-specific authoring is the exception, not the rule.** If you find yourself authoring duplicate "mobile" versions of layouts or seed records, stop and look for a way to express it once and let the renderer adapt. The exception: bespoke `*MobileApp` components, which are explicitly registered and tagged with `salesforceEquivalent: "LWC"` like any other bespoke component (§8).
- **Viewport-aware routing.** The URL hash (`#/o/<sobj>/<id>` etc.) is viewport-agnostic — it says WHAT record, not HOW to render it. The active viewport says HOW. Navigation events MUST NOT force a viewport flip; the active viewport persists until the user explicitly toggles it. Each `*MobileApp` component subscribes to `useRoute()` and resolves the current route into a mobile screen; if no mobile screen exists for the target record type, the app surfaces a `RouteFallbackScreen` inside the shell with an opt-in "Open in Desktop" affordance. Bell notifications, links from other components, and Schedule-home taps all go through `navigate(hash)` without touching `window.POC_VIEWPORT`. The only legitimate places to force a viewport flip are: (a) explicit user gestures like the GlobalHeader toggle button, (b) the "Open in Desktop" affordance on the route-fallback screen, and (c) the "Open in Salesforce" action item in the mobile Actions drawer.

**Future capabilities** (pull-to-refresh, gestures, additional viewports like tablet/kiosk) are tracked in `docs/feedback/mobile-simulator-todo.md`.

---

## 12. SFS Inventory pattern (added T8.L round 7)

Engagements that surface Salesforce Field Service Inventory MUST model the standard FSL object set as standard SFDC objects (no `__c` suffix, `standard: true` in schema), preserving the real Salesforce delete-constraint semantics:

| Object | Role | Delete constraints |
|---|---|---|
| `Location` | Warehouse / van / work site. `IsInventoryLocation=true` to hold stock. | — |
| `ProductItem` | Stock of a Product2 at a Location. `QuantityOnHand` is auto-decremented. | `LocationId`, `Product2Id`: Restrict |
| `ProductConsumed` | User-facing record linking WO/WOLI to consumed inventory. | `WorkOrderId`, `WorkOrderLineItemId`, `Product2Id`: **Restrict** (NOT Cascade, NOT master-detail) |
| `ProductItemTransaction` | System-generated audit row (Consumed / Replenished / Adjusted). | `ProductItemId`: **Restrict** |

**Why Restrict, not Cascade.** ProductConsumed is a financial / audit record with its own Owner and lifecycle. Cascade-deleting it when a parent WorkOrder is deleted would silently destroy the inventory trail. Real Salesforce SFS uses Lookup-with-Restrict for these relationships — mirror it.

**Automation pattern (idempotency required).** Inventory consumption automations (`WOLI.Status → Completed` creates ProductConsumed + PIT, decrements PI) MUST guard against double-firing. The canonical example is `engagements/wesbobs/automations/woli-status-consumed.jsx`: before creating a ProductConsumed, the trigger queries for an existing one scoped to `WorkOrderLineItemId = woli.Id` and no-ops if found. This protects against re-flipping a Completed WOLI back to In Progress and forward, which would otherwise create phantom consumptions.

**POC simplification — `RelatedRecord_Type__c` on PIT.** Real SFS uses two specific Lookup fields (`SourceProductConsumedId` / `SourceProductTransferId`) to point back to the originating record. The POC collapses this to a single `RelatedRecordId` (Text 18) + `RelatedRecord_Type__c` (Picklist sidecar) to avoid the polymorphic Lookup story. When the engagement converts to a build, the converter must emit two explicit lookups.

---

## 13. POC-only helpers — `@poc-only` marker (added T8.L round 7)

Some runtime helpers are demo aids without a real Salesforce equivalent — e.g., the demo-menu Notification visibility flag that lets a presenter switch between Regular / Allow Self-Notification / Show All Notifications modes to keep the bell populated through persona switches. These are POC-only by design; the converter should NOT try to emit Apex/LWC for them.

Mark such helpers with `// @poc-only:` followed by a one-line explanation of why the helper is a demo aid. Example:

```js
// @poc-only: demo bell visibility flag — production Salesforce uses
//            per-recipient Custom Notification Types + user preferences
//            instead of a global "show all" override.
function notify(recipientId, payload) { ... }
```

Conversion-path treatment: any file with `@poc-only` markers is skipped by the converter's Apex/LWC emitter. The markers are also surfaced in the admin Cross-Reference viewer (Phase 3) so engagement authors can audit "what would NOT make it to a real org."

Use sparingly. If a helper could plausibly be implemented in real Salesforce (even if awkwardly), prefer `@apex-equivalent` (§7) over `@poc-only` so the converter has something to emit.

---

## 14. Data persistence — write only to real records (added 2026-06-16)

**Rule (binding).** The POC may only ***write*** data to an actual field on an actual object declared in `schema.json`. In-memory manipulation of variables to accomplish a task is of course fine — but **data may never escape the closure of a particular automation/component instance unless it is persisted to a record** via `org.create` / `org.update`. No "shadow" state that survives a render, a flow, or a navigation but lives in no record.

**Why.** Anything not backed by a real field/object cannot be emitted as Salesforce metadata and silently breaks the golden-egg conversion. Worse, it produces values that appear on screens but exist in no record — impossible to report on, automate against, prime to mobile, or trust. (See the OFP "system options" incident, 2026-06-16: values rendered on the cover sheet that were derived/held outside any option record, with no `Floor_Plan_System_Option__c` object to persist to.)

**Author obligations:**

- Computed/derived display values are allowed **only if every input is read from a real record** and nothing is written back except to a real field.
- If a request seems to contravene this rule, **raise the concern directly with the user and ask for clarification before building.**
- If a build requires a new field or object to persist its data, **raise that directly with the user and ask before creating it.** Never assume a shortcut is acceptable; **never create new fields or objects unless explicitly instructed.**

---

## 15. Salesforce fidelity — 1:1 behavior, never smoother (added 2026-06-17)

**Rule (binding).** Every feature, control, and interaction the POC presents MUST behave **1:1 with Salesforce Lightning Experience**. The POC is an *approximation* of the client's future state: it may be **less** complete than Salesforce, but it must **never be smoother, faster, or more capable than Salesforce actually is.** When the exact behavior of a feature is unclear, the default is the real Salesforce behavior — never a "nicer" or more convenient one.

**Why.** The POC sets client expectations about what they are buying. Salesforce is a multi-tenant SaaS with real platform limits; behaviors that are trivial in a single-user browser mock — an instantly-refreshing list filter, an inline edit that commits with no Save, zero-latency search over unlimited rows — are **not** achievable at scale on-platform. Demonstrating a smoother-than-real experience promises something the build cannot deliver and destroys trust the moment the real org behaves differently. (See the list-view filter incident, 2026-06-17: filters applied live as the user built them; real Salesforce holds filter edits pending until Save. Reverted to pending-until-Save.)

**Author obligations:**

- When in doubt about how a feature works — **if there is any doubt at all** — do not improvise. Match documented Salesforce behavior; if you cannot confirm it, **raise the question to the user and ask how it should work before building.**
- Never add a convenience Salesforce lacks (live-applying filters, auto-commit where Salesforce requires a Save, cross-object behavior Salesforce can't do declaratively, etc.). "It would be better this way" is **not** a license to deviate — there are countless real improvements (some IdeaExchange entries have been open for over a decade); they belong in the platform, not the mock.
- If an existing architectural constraint **prevents** a 1:1 match (the runtime genuinely cannot reproduce the Salesforce behavior), **raise it to the user** and agree on the closest faithful approximation rather than silently shipping a divergent behavior.
- A control that isn't implemented is rendered **disabled** with an honest tooltip — never wired to a placeholder / "not implemented" message, and never given a fabricated behavior. (See also §13, `@poc-only`.)

---

## Changelog discipline

Any change to these conventions MUST:

1. Be proposed in a PR that updates this file.
2. Include a migration note for existing engagements.
3. Bump `seedVersion` on any engagement whose seed data is affected.

---

## Changelog

### 2026-06-17 — Salesforce fidelity rule

- **§15 (new)** — Every POC feature must behave 1:1 with Salesforce and must never be smoother / faster / more capable than the real platform. When behavior is uncertain (any doubt at all), or an architectural constraint blocks parity, raise it to the user instead of improvising a "better" behavior. Unimplemented controls are disabled with an honest tooltip, never faked. Trigger: list-view filters were previewing live, whereas Salesforce holds filter edits pending until Save.

### 2026-06-16 — Data persistence rule

- **§14 (new)** — The POC may only write data to a real field on a real object in `schema.json`; no state may outlive an instance's closure unless persisted to a record. Authors must raise (not silently resolve) any request that needs a new field/object or that would write outside the schema. Migration note: audit existing components/automations for in-memory values that surface on UI but aren't persisted (known offender: OFP system options / cover-sheet derived lines).

### 2026-05-29 — Blocks shape, multi-app, Edit layouts, Address compound, audit lock

- **§1.3** — Added `Address` compound field type. Documented Schema Picker exclude-mode narrowing for polymorphic lookups.
- **§1.6 (new)** — System / audit fields locked read-only across all edit surfaces. Canonical set documented.
- **§1.5** — Documented runtime list-view chrome (gear menu, refresh, per-row caret, search, select-fields-to-display).
- **§2.5 (new)** — Multi-app manifest shape (`apps`, `defaultApp`, `customNavItems`).
- **§3** — Rewrote layout section around the unified `tab.blocks[]` array (`section` / `relatedList` / `component`). Legacy `tab.sections + tab.relatedLists` shape kept as backward-compat synthesized at render time.
- **§3.1 (new)** — Block-type reference table.
- **§3.3 (new)** — `<Object>__Edit.json` optional edit-only layouts; resolution priority documented.
- **§10** — Lint rules updated for blocks, multi-app, audit fields, Address compound. Rules 1-4 / 6-10 stable; rules 5 / 11-14 new.

Migration: no per-engagement action required. Legacy layouts continue to render unchanged; the visual Layout Editor migrates them to the blocks shape on first save. Audit fields render read-only regardless of layout `behavior`. Engagements that didn't previously declare `apps[]` continue working (runtime synthesizes a single default app).
