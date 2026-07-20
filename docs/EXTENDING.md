# Extending POC Cloud

How to add a new engagement and how to extend the runtime.

> **Authoring something inside an engagement?** Open [`docs/authoring/`](./authoring/) first. There's a per-dimension checklist for every extensible surface (objects, fields, layouts, permissions, automations, etc.) — each one lists the *ripple effects* that a change in that dimension forces in the others. The bug we keep shipping is editing one surface and forgetting the related surfaces; the checklists exist to stop that.

---

## Authoring tasks — per-dimension checklists

Discoverable from [`docs/authoring/README.md`](./authoring/README.md). One file per dimension:

| Task | File |
|---|---|
| Add a new object (custom or standard) | [`authoring/object.md`](./authoring/object.md) |
| Add or change a field | [`authoring/field.md`](./authoring/field.md) |
| Author a layout (`layouts/<Object>.json`) | [`authoring/layout.md`](./authoring/layout.md) |
| Edit a list view | [`authoring/list-view.md`](./authoring/list-view.md) |
| Edit a compact layout | [`authoring/compact-layout.md`](./authoring/compact-layout.md) |
| Add an app, change nav | [`authoring/app-and-nav.md`](./authoring/app-and-nav.md) |
| Add a Profile | [`authoring/profile.md`](./authoring/profile.md) |
| Add or edit a PermissionSet | [`authoring/permission-set.md`](./authoring/permission-set.md) |
| Add an automation | [`authoring/automation.md`](./authoring/automation.md) |
| Add a bespoke component | [`authoring/custom-component.md`](./authoring/custom-component.md) |
| Edit `seed.json` | [`authoring/seed-data.md`](./authoring/seed-data.md) |
| Split an object by record type | [`authoring/record-type.md`](./authoring/record-type.md) *(forward-looking)* |

The README in that folder also carries the **ripple matrix** — a one-screen summary of which dimensions force changes in which other dimensions. Read it when you're not sure which file applies to your change.

---

## Adding a new engagement

An engagement is a folder under `/engagements/` containing pure metadata plus any bespoke components that don't generalize.

**Recommended path: Schema Picker.** Open the landing page (`index.html`) → click **Start a new engagement** in the Engagement Setup card. The picker scaffolds the manifest + seed + schema + layout copies + optional component bundles in one pass and writes them via the File System Access API. See *Schema Picker workflow* below.

Hand-cloning the template still works for power users — sections 1-8 below describe that path.

### 1. Clone the template

```bash
cp -r engagements/_template engagements/<your-slug>
```

Pick a short kebab-case slug. The slug is used in URLs (`?engagement=<slug>`) and in LocalStorage keys.

### 2. Fill in the manifest

Edit `engagements/<your-slug>/manifest.json`:

```jsonc
{
  "slug": "acme-corp",
  "displayName": "ACME Corporation",
  "client": "ACME Corp",
  "industry": "Manufacturing",
  "seedVersion": 1,
  "defaultProfile": "Sales_Rep",
  "activeModules": {
    "schema": true,
    "seed": true,
    "layouts": true,
    "flows": false,           // Phase 3+
    "automations": false,     // Phase 3+
    "permissions": false      // Phase 2+
  },
  "components": {}
}
```

### 3. Author the schema

Edit `engagements/<your-slug>/schema.json`. See `docs/CONVENTIONS.md` for the full shape rules. Start with the objects you need, add fields, wire up relationships.

### 4. Author seed data

Edit `engagements/<your-slug>/seed.json`. Every object in schema should have 3–20 realistic records. Cross-references use `Id` values from the seed itself.

### 5. Author layouts

For every object with a record page, create `engagements/<your-slug>/layouts/<ObjectApiName>.json`.

Objects without a layout file get a default generated layout (all fields in one section, all related lists stacked). Override when you care.

### 6. (Optional) Add bespoke components

Drop React components in `engagements/<your-slug>/components/`. Register them in `manifest.json` under `components`. Tag each one with its intended Salesforce equivalent (LWC, Aura, Visualforce).

### 7. Run

Open `runtime/index.html?engagement=<your-slug>` in a browser. No build step.

### 8. Commit

```bash
git add engagements/<your-slug>
git commit -m "Add <slug> engagement"
```

Push to your remote. That's the deliverable.

---

## Schema Picker workflow (the easier path)

`runtime/admin/schema-picker.html` is the canonical scaffolder. It reads from `runtime/metadata-source/objects.json` (the SF describe converted to POC schema shape) and writes a self-consistent engagement folder.

**New engagement (no slug param):**

1. Enter slug + display name + client + industry.
2. Pick objects by Salesforce package (Sales, Service, Field Service, Industries, etc.) or by individual object. Auto-includes lookup-target dependencies.
3. **Lookup resolution mode** — `Include` (auto-add every target; complete schema) or `Exclude` (strict picks; polymorphic refs narrowed to picked subset, single-target refs stripped).
4. Tick **optional component bundles** (FSL Mobile, Dispatch Console, etc.). Each bundle declares required objects which auto-add.
5. Click Save → browser prompts for the project root. Picker writes manifest.json, schema.json, seed.json, layout copies from `_template/layouts/`, component files, and updates `engagements/_index.json`. Live progress indicator runs the whole way.
6. Refresh the landing page; new engagement appears.

**Update existing engagement (`?engagement=<slug>`):**

- Non-destructive. Adding objects expands schema; removing strips just that subset (custom `__c` objects always preserved).
- Layout edits in Setup → Page Layouts are **not** overwritten by the picker.
- Installed component bundles appear ticked + locked. Manual removal = hand-edit manifest.
- `seed.json` regenerates with permissions for the new picked set; record data is preserved.

**Caveats** — File System Access API is Chrome / Edge / Arc / Brave only (fallback to per-file downloads on Firefox / Safari). Slug renames require manual `manifest.json` + `_index.json` + folder rename. Reset Database in the runtime wipes localStorage only, not picker writes (those touched disk).

---

## Authoring with Setup

Each engagement has a Setup home at `runtime/admin/setup.html?engagement=<slug>` mirroring SFDC Setup. Engagement-specific only — Schema Picker stays at the global tools level since it's engagement-agnostic.

| Page | What it does |
|---|---|
| **Engagement Info** | Edit `manifest.json` — displayName, client, industry, description. Read-only metadata grid shows seed version, default profile, default app, installed components. |
| **App & Nav** | Multi-app management. Tab strip with add / rename / reorder / delete / set-default. Per-app: drag-to-reorder navItems (sobjs), add custom workspace tabs (component-backed pages), edit icon initials + color. |
| **Page Layouts** | Per-object visual editor (see *Authoring layouts visually* below). |
| **Schema Explorer** | Read-only browser of objects / fields / relationships for the engagement (links out in a new tab). |

The Setup pages keep dirty state in-memory across navigation — switching pages without saving doesn't drop your draft. Save / Discard buttons fire against the active page's registered handler.

---

## Authoring layouts visually

Two paths:

1. **Hand-edit** `engagements/<slug>/layouts/<Object>.json`. See `CONVENTIONS.md §3` for the canonical shape.
2. **Setup → Page Layouts** — visual editor. Object picker at the top, View / Edit Layout variant toggle next to it, tab strip below (add / rename via pencil or double-click / reorder / delete / set default), block list (Section / Related List / Component), Highlights mini-card, all-fields palette on the right.

Both paths write the same blocks shape. The visual editor migrates legacy `tab.sections + tab.relatedLists` layouts to `tab.blocks[]` transparently on first save.

**View Layout vs Edit Layout.** The toggle switches between `<Object>.json` (drives record-page display + edit fallback) and `<Object>__Edit.json` (consumed exclusively by Edit modal — sections only). Use the Edit variant when the natural record page is too dense for clean editing.

**LLM-first rule of thumb.** The Setup tools exist for small spot-edits. Bulk patterned changes (drop a field from every layout, rename a custom tab across 20 engagements) belong with Claude. Setup is the surgical tool; Claude is the bulldozer.

---

## Optional component bundles

Optional bundles live at `runtime/optional-components/<name>/` and integrate via the Schema Picker. Each bundle:

```
runtime/optional-components/<name>/
├── component.json            # Bundle manifest
├── <Component1>.jsx
├── <Component2>.jsx
└── ...
```

`component.json` shape:

```jsonc
{
  "_id": "fsl-mobile",
  "label": "Field Service Mobile",
  "description": "Mobile field-tech shell with WO list, schedule, assigned-to-me view.",
  "requiresObjects": [
    "WorkOrder", "WorkOrderLineItem", "ServiceAppointment",
    "ServiceTerritory", "ServiceResource", "AssignedResource",
    "Account", "Contact", "User"
  ],
  "files": [
    "FieldServiceMobileApp.jsx"
  ],
  "manifestPatch": {
    "components": {
      "FieldServiceMobileApp": "components/FieldServiceMobileApp.jsx"
    }
  }
}
```

Rules:

- `requiresObjects` MUST list every sobj the bundle reads/writes. Picker auto-adds these to the picked set.
- `files[]` are relative to the bundle directory; picker copies them into `engagements/<slug>/components/`.
- `manifestPatch` is deep-merged into the engagement's `manifest.json` during install. Array fields keyed by an `id` property (e.g. `apps[*].customNavItems[]`) merge by id.
- Component file paths in `manifestPatch.components` are strings (not objects). The runtime expects `{ComponentName: "components/File.jsx"}`.

Today's bundles: `fsl-mobile`, `dispatch-console`. Same pattern for new ones.

---

## Refreshing the metadata + layout templates

The "canonical SF describe" that drives Schema Picker is `runtime/metadata-source/objects.json`. The default layouts copied into new engagements are `engagements/_template/layouts/`. Both are rebuilt via scripts in `scripts/`:

```bash
# 1. Pull a fresh describe from a real SF org (requires `sf` CLI logged in)
node scripts/dump_object_describes.mjs \
  --source-dir <org-alias-or-username> \
  --output scripts/object-describes.json

# 2. Convert describe → POC schema source
python3 scripts/build_metadata_source.py \
  --input  scripts/object-describes.json \
  --input  scripts/object-describes2.json \
  --output runtime/metadata-source/objects.json

# 3. Rebuild package annotations (drives Schema Picker's group-by-package UI)
python3 scripts/build_packages.py \
  --input  runtime/metadata-source/objects.json \
  --output runtime/metadata-source/packages.json

# 4. (Optional) Convert SF Layout XML retrieve → POC layout JSON
sf project retrieve metadata -m Layout -o <org-alias>
python3 scripts/convert_layouts.py \
  --input  unpackaged/layouts \
  --output engagements/_template/layouts
```

The describe JSON files in `scripts/` are checked in so the converter can be re-run without re-pulling. Replace them when you want a fresh SF baseline.

---

## Extending the runtime

The runtime (`/runtime/`) is engagement-agnostic. When you extend it:

1. Check `docs/CONVENTIONS.md` — does this need a new metadata property? If yes, propose the convention change first.
2. Follow the existing pattern: metadata-in, rendered output-out. No hard-coded object names or field names.
3. Add a corresponding entry in the admin viewer (`/runtime/admin/`) so the new capability is visible.
4. Update the linter rules in `docs/CONVENTIONS.md` §10 if the new capability introduces an invariant.

### Adding a new field type

1. Add the type to `docs/CONVENTIONS.md` §1.3 with its required properties.
2. Add a renderer in `/runtime/components/fields/`.
3. Add a seed-data parser if the type needs non-trivial serialization.
4. Add a converter note in `docs/CONVERSION.md` (Phase 3+) explaining the Salesforce Metadata XML output.

### Adding a new flow node type

Phase 3+. Add the node type to `docs/CONVENTIONS.md` §4, add an interpreter case in `/runtime/flow-engine.js`, add a renderer if the node has UI.

---

## Upgrading the runtime without breaking engagements

Engagements pin to a runtime version in `manifest.json`:

```jsonc
"runtimeVersion": "0.3.x"
```

Breaking changes to the runtime require a major version bump and a migration note. The runtime boot code checks compatibility before rendering and shows a friendly warning if the engagement pins to an incompatible range.

*(Runtime versioning is wired up in Phase 2. For now, the runtime is considered unstable and engagements can expect to follow HEAD.)*
