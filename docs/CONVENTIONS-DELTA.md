# Conventions delta — what's changed since docs were last updated

A CHANGELOG-style summary of contract-level changes that need to land in the canonical docs. Each item flags **scope** (CONVENTIONS / ROADMAP / EXTENDING / new doc), **type** (additive / corrective / clarifying), and what the proposed edit looks like.

Review this file, then I'll make the actual edits across the .md files in a second pass.

---

## 1. Layout shape — `tabs[].blocks[]` is the canonical content array

**Scope:** CONVENTIONS.md §3 (Layouts). **Type:** additive + corrective.

Today's doc shows tabs with `sections[]`, `relatedLists[]`, and `customComponents[]` as three separate arrays. The runtime now reads a unified `blocks[]` array where each entry has a `type` discriminator:

```jsonc
{
  "tabs": [
    {
      "id": "details",
      "label": "Details",
      "blocks": [
        {"type": "section",     "heading": "Account Info", "columns": 2, "fields": [...]},
        {"type": "relatedList", "object": "Contact", "columns": ["FirstName", "Title"]},
        {"type": "component",   "component": "BidMatrixView", "label": "Bids", "props": {}}
      ]
    }
  ]
}
```

Block types: `section`, `relatedList`, `component`. Mix freely within a tab.

**Backward compat:** the legacy `sections + relatedLists + customComponents` shape still works — the runtime synthesizes blocks from those arrays on the fly. Layout Editor migrates legacy layouts to the blocks shape transparently on first save.

**Proposed edit:** rewrite §3 to lead with `blocks[]`, document each type, keep a short "legacy shape" note at the bottom.

---

## 2. `<Object>__Edit.json` — optional edit-only layout

**Scope:** CONVENTIONS.md §3 (new subsection). **Type:** additive.

Engagements can ship an optional `engagements/<slug>/layouts/<Object>__Edit.json` that's consumed exclusively by `EditRecordModal`. Sections-only by convention (no related lists, no components — those don't render in an edit form). Resolution priority:

1. `<Object>__Edit.json` if present
2. `<Object>.json` section blocks (filtered to type==='section')
3. Generic all-fields fallback

When absent, the Edit modal uses the view layout — same as today.

**Proposed edit:** new §3.1 "Edit layouts" subsection.

---

## 3. Address compound — `type: "Address"` is a real schema entry now

**Scope:** CONVENTIONS.md §1.3 (Field types). **Type:** corrective.

The build_metadata_source.py converter used to strip `address`-type fields entirely. It now emits them as `{type: "Address"}` schema entries. The runtime detects these and renders them specially:
- **Display mode** — concatenated multi-line address (Street / City, State Zip / Country)
- **Edit mode** — 5 inline sub-inputs (Street + City + State + PostalCode + Country) in a 2-col grid, with Save/Cancel
- **Storage** — the compound itself stores nothing; values live on `<Prefix>Street`, `<Prefix>City`, etc.

**Proposed edit:** add an `Address` entry to §1.3 with "compound field — the underlying values live on `<Prefix>Street/City/State/PostalCode/Country`. Use the compound API name in layouts to render the inline-expanding cell."

---

## 4. Audit fields are locked read-only everywhere

**Scope:** CONVENTIONS.md §1.3 (Field types) or new §1.6. **Type:** corrective.

`CreatedById`, `CreatedDate`, `LastModifiedById`, `LastModifiedDate`, `SystemModstamp`, `LastActivityDate`, `LastViewedDate`, `LastReferencedDate` are now hard-coded read-only regardless of layout `behavior` value or schema `calculated` flag. `NewRecordModal` filters them out of create forms entirely (they're stamped by org.js on insert). Edit modal still renders them as read-only — matches Salesforce's "System Information section in Details + Edit, hidden in New" behavior.

**Proposed edit:** add §1.6 "System / audit fields" calling out the canonical set + non-editability guarantee.

---

## 5. Multi-app — `apps[]` shape + `defaultApp`

**Scope:** CONVENTIONS.md (new section, before §3). **Type:** additive.

`manifest.json` declares Lightning Apps:

```jsonc
{
  "defaultApp": "SalesConsole",
  "apps": {
    "SalesConsole": {
      "label": "Sales Console",
      "iconBg": "#1976d2",
      "navItems": ["Account", "Contact", "Opportunity"],
      "customNavItems": [
        {"id": "DispatchConsole", "label": "Field Service Dispatch",
         "iconInitials": "FS", "iconBg": "#e07b00",
         "component": "DispatchConsole", "route": "#/c/DispatchConsole"}
      ]
    },
    "ServiceConsole": {...}
  }
}
```

Runtime persists user's active app selection per-engagement in sessionStorage, falling back to `defaultApp`. App Launcher switches between them. Each app declares its own `navItems` (sobj API names) and `customNavItems` (component-backed workspace tabs).

**Proposed edit:** new §2.5 (between Seed and Layouts) or §0.5 (manifest contract).

---

## 6. Custom-tab `customNavItems` — name change documented

**Scope:** CONVENTIONS.md (relevant section). **Type:** clarifying.

Custom workspace tabs (DispatchConsole, FieldServiceMobile, etc.) are declared under `apps[<id>].customNavItems`. Each entry is `{id, label, iconInitials, iconBg, component, route, salesforceEquivalent}` and points at a registered manifest component. The runtime surfaces these in both the App Launcher (as tile) and the Nav Menu dropdown (below the SObject list).

**Proposed edit:** brief subsection under multi-app (§2.5).

---

## 7. Layout editor in Setup — authoring path

**Scope:** EXTENDING.md (new section). **Type:** additive.

Layouts can be authored two ways:
1. **Hand-edit** the JSON file at `engagements/<slug>/layouts/<Object>.json` — full control.
2. **Setup → Page Layouts** — visual editor with object picker, View/Edit Layout variant toggle, tab strip (rename / reorder / delete / set default), block list with type picker (Section / Related List / Component), drag-to-reorder field chips within sections, Highlights mini-card, palette of all schema fields. Writes the new `blocks[]` shape.

The View/Edit variant toggle author both `<Object>.json` and `<Object>__Edit.json`.

**Proposed edit:** new "Authoring layouts visually" subsection in EXTENDING.md.

---

## 8. Setup home — engagement-wide config UI

**Scope:** EXTENDING.md (new top-level section). **Type:** additive.

Each engagement has a Setup home at `runtime/admin/setup.html?engagement=<slug>` mirroring SFDC's Setup. Left rail of pages, right pane. Today's pages:
- **Engagement Info** — displayName, client, industry, description (writes manifest.json)
- **App & Nav** — multi-app management + nav editor (sobj + custom tabs)
- **Page Layouts** — visual layout editor (see #7)
- **Schema Explorer** — read-only schema browser (external link)

Setup is engagement-specific. Schema Picker stays at the global tools level since it's engagement-agnostic.

**Proposed edit:** "Setup home" top-level section in EXTENDING.md, after "Adding a new engagement."

---

## 9. List view chrome — gear menu, refresh, per-row caret, search

**Scope:** CONVENTIONS.md §1.5 (list views). **Type:** additive.

Engagement-level list views render with the standard SF chrome:
- Object icon + view picker + pin toggle in the top row
- **New** button on the right (gated by `can('create', sobj)`)
- Search-this-list input + settings gear + refresh icons in the toolbar
- Per-row action caret with View / Edit / Clone / Delete (gated by record-level perms)
- Sort by column header (one column at a time)
- Persisted column-override per `(slug, sobj, viewId)` via Select Fields to Display

`schema.listViews[]` shape is unchanged — these are runtime affordances on top of the existing data.

**Proposed edit:** brief note in §1.5 calling out the chrome.

---

## 10. Layout convertor — `scripts/convert_layouts.py`

**Scope:** EXTENDING.md (new section). **Type:** additive.

New script converts Salesforce Metadata API `<Layout>` XML files into POC layout JSON. Walks `unpackaged/layouts/`, groups by SObject, picks the canonical default layout (no parens in name) when multiple exist, normalizes field names from UPPER_SNAKE → PascalCase, maps `RelatedXList` magic values to their object names.

Output goes to `engagements/_template/layouts/`. Schema Picker copies these into new engagements during scaffold (for objects the user picked).

**Proposed edit:** new "Refreshing the layout templates" section in EXTENDING.md.

---

## 11. `metadata-source/objects.json` — Address compounds present

**Scope:** CONVENTIONS.md §1.3 (Field types). **Type:** corrective.

The metadata source ships Address compound entries (one per `<Prefix>Address` for which the subfields exist). Engagement schemas inherit them by reference when the Schema Picker picks Account / Contact / Lead etc. No action needed for engagement authors.

**Proposed edit:** brief callout in the Address section.

---

## 12. Polymorphic lookup narrowing in Schema Picker

**Scope:** CONVENTIONS.md §1.3 (Lookup type). **Type:** clarifying.

Polymorphic lookups (`Task.WhatId`, `Activity.WhoId`, etc.) are narrowed in Schema Picker's Exclude mode rather than fully stripped. If 3 of 5 polymorphic targets are picked, the field survives with `polymorphicReferenceTo` trimmed to the 3 picked entries. Fully stripped only when ZERO targets are picked.

**Proposed edit:** add a line to the Lookup bullet covering exclude-mode narrowing.

---

## 13. Optional component bundles

**Scope:** EXTENDING.md (new section). **Type:** additive.

Optional component bundles live at `runtime/optional-components/<name>/` with a `component.json` declaring required objects, components, and a `manifestPatch` block. The Schema Picker shows them as checkboxes in a dedicated panel; selected bundles are installed during engagement scaffold:
- Component file(s) copied into the engagement's `components/` directory
- `manifestPatch` deep-merged into the engagement's `manifest.json` (including `apps.<name>.customNavItems[]` array merge by `id`)
- Required objects auto-added to the picked set

Today's bundles: `fsl-mobile` (Field Service Mobile shell), `dispatch-console` (FSL Dispatch).

**Proposed edit:** "Optional components" section in EXTENDING.md.

---

## 14. ROADMAP — phase status updates

**Scope:** ROADMAP.md. **Type:** corrective.

Phase 1 / Phase 2 should be marked complete. Phase 3 (Flows + automations) is partially shipped (automations are live; the flow node engine itself hasn't been built). Phase 3.5 (mobile) is shipped via the FSL Mobile optional component. New phases worth calling out:
- Phase 4 — Setup home (shipped)
- Phase 5 — Layout editor + multi-app authoring (shipped)
- Phase 6 — List view chrome (mostly shipped — sort modal, filter builder, bulk actions still pending)

**Proposed edit:** update phase headers + checklists.

---

## 15. Linting — `lint-engagement.mjs` known-rules update

**Scope:** CONVENTIONS.md §10 (Linting). **Type:** corrective.

Several lint rules added since the doc was last touched. Verify they're listed:
- `address-compound-subfields-exist` (warn if `BillingAddress` is in layout but subfields missing)
- `layout-block-type-known` (error if a block has `type` ∉ {section, relatedList, component})
- `__edit-layout-sections-only` (warn if `<Object>__Edit.json` contains non-section blocks)
- `app-default-app-exists` (error if `manifest.defaultApp` doesn't resolve)
- `app-navitem-resolves` (error if an `apps[].navItems` entry doesn't exist in schema)

I haven't verified the lint script actually implements all these — could be a no-op delta if some don't exist yet. Flag for triage.

**Proposed edit:** sync the lint section to current reality, list which checks are real today vs aspirational.

---

# Recommended edit order

1. **CONVENTIONS.md §3** rewrite — blocks shape (highest impact).
2. **CONVENTIONS.md §1.3** — add Address compound + clarify polymorphic narrowing.
3. **CONVENTIONS.md §1.6 (new)** — Audit fields locked.
4. **CONVENTIONS.md §2.5 (new)** — Multi-app + customNavItems.
5. **EXTENDING.md** — Setup home, Layout Editor, Optional component bundles, layout converter.
6. **ROADMAP.md** — phase status pass.
7. **CONVENTIONS.md §10** — lint rule reconciliation (verify what the linter actually checks first).
