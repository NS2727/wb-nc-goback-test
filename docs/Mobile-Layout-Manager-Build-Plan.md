# Field Service Mobile — Setup-Managed Layouts: Scope & Build Plan

**Status:** Scoping only — no build yet. Parked behind higher-priority fixes.
**Date:** 2026-06-13
**Author:** Claude (for Matt / Cirrius)

---

## 1. The ask

> "Look up how the Field Service tabs are maintained, what rules apply, and set up a
> way to manage those tabs, fields, etc. from within Setup."

Today the POC's FSL mobile surface (`components/FieldServiceMobileApp.jsx`) is **hard-coded**:
the WO record tabs (Overview / Cover Sheet / Details / Related), the fields shown on each, the
bottom navbar, and the Actions drawer are all literal JSX. To change a field or reorder a tab,
you edit the component. The goal is to make this **metadata-driven and editable from the admin
Setup app**, the same way `layouts/*.json` already drives desktop record pages.

---

## 2. How real Salesforce maintains this (research)

Salesforce Field Service mobile config is spread across several Setup surfaces — there is no
single "mobile page layout" editor. The pieces:

| Surface | What it controls | Setup path |
|---|---|---|
| **Field Service Mobile App Builder** | The **tabs** on the mobile record screen (add/remove/reorder tabs, pick what each renders). This is the closest analog to our tab bar. | Field Service Mobile App Builder |
| **Page Layouts** (per object) | The **fields, sections, and related lists** the mobile app reads. Mobile honors the object's assigned page layout. | Object Manager → Page Layouts |
| **Page Layout Assignment** | Which layout a given **profile** sees (mobile and desktop share the assignment model). | Object Manager → Page Layout Assignment |
| **"Salesforce Mobile and Lightning Experience Actions"** on the layout | The **action bar** — which Quick Actions appear (and their order). | Page Layout editor → Mobile & Lightning Actions |
| **Field Service Mobile Settings** | Per-profile mobile config bundle (which builder config, branding, etc.). | Field Service Mobile Settings |
| **Quick Actions** & **App Extensions** | Custom buttons/flows in the action bar; App Extensions deep-link out to LWC/URL/app. | Object Manager → Buttons/Actions; FS Mobile Settings → App Extensions |

**Rules that matter for us:**

- Config is **per-profile** (via Field Service Mobile Settings + layout assignment). Different
  techs/personas can get different tabs and actions.
- **Fields/related lists come from the page layout**, not the tab builder — the tab builder
  arranges *which* layout-driven surfaces appear and in what order.
- The **action bar is layout-driven** (the Mobile & Lightning Actions section), not a separate
  object. This matches how our desktop layouts already model `headerActions`.
- Compact layouts drive the record header summary.

**Implication for the POC:** we already have most of the conceptual primitives in
`layouts/*.json` (sections, fields, related lists, header actions, `showIf`). The mobile work is
mostly (a) a **mobile-shaped layout schema**, (b) making the mobile component **read** it, and
(c) a **Setup editor** to author it — ideally reusing the desktop Layout Editor we just rebuilt.

Sources are listed at the end of the chat message that accompanies this doc.

---

## 3. Current POC state

- `components/FieldServiceMobileApp.jsx` — one ~1,240-line component. Hard-codes:
  - Bottom navbar tabs: Schedule / Inventory / Notifications / Profile.
  - WO record tabs: Overview / Cover Sheet / Details / Related (`woTab` state, literal JSX per tab).
  - Field rows per tab (`MobileCoverSheet`, `MobileWODetails`, `MobileWORelated`, `WOOverview`).
  - The Actions drawer contents (`ActionsDrawer`) — a fixed list of WO/SA actions.
- No mobile entry in `engagements/wesbobs/layouts/`. Desktop `WorkOrder.json` exists and is fully
  metadata-driven via the runtime renderer + the Setup Layout Editor.

---

## 4. Target architecture

Add a **mobile layout type** parallel to the desktop layout files, and make the mobile component a
renderer over it — mirroring the desktop `renderers.jsx` ↔ `layouts/*.json` split.

### 4.1 Data model — `layouts/<Object>.mobile.json` (proposed)

```jsonc
{
  "object": "WorkOrder",
  "header": { "title": "WorkOrderNumber", "subtitle": "Subject", "meta": ["OwnerId", "Status"] },
  "tabs": [
    {
      "id": "overview", "label": "Overview",
      "blocks": [ { "type": "section", "fields": ["Status","StartDate", ...] },
                  { "type": "relatedList", "object": "WorkOrderLineItem", "relationship": "WorkOrderId", "fields": [...] } ]
    },
    { "id": "coversheet", "label": "Cover Sheet", "showIf": "Department__c == 'New Construction'", "blocks": [ ... ] }
  ],
  "bottomNav": [ { "id": "schedule", "icon": "calendar", "label": "Schedule" }, ... ],
  "actions": [ { "label": "Update Line Items", "handler": "woliFlow", "scope": "WO" },
               { "label": "Manage Inventory", "handler": "inventoryTransfer" }, ... ]
}
```

Key reuse: `section` / `relatedList` block shapes, `fields`, `showIf`, and `headerActions`-style
handlers are **identical to the desktop layout schema** — so the same JSON primitives and the same
`evalExpr`/`showIf` engine apply. The mobile file just adds `bottomNav` and a flat `actions` list
(the drawer), and omits desktop-only concepts (columns/grid — mobile is single-column).

### 4.2 Runtime — make `FieldServiceMobileApp.jsx` a renderer

- Read `<Object>.mobile.json` for the active record's object (fall back to the hard-coded layout
  if no mobile file exists, so nothing breaks during migration).
- Render tabs from `layout.tabs` (driving the orange tab bar already in `WORecordScreen`).
- Render each block with a **mobile section/related-list renderer** (small; can borrow field
  formatting from the desktop renderer helpers).
- Drive the Actions drawer from `layout.actions` (map `handler` → the existing `onOpen*` callbacks).
- Drive the bottom navbar from `layout.bottomNav`.
- Honor `showIf` per tab/block/field (Department gating already used on the WO).

### 4.3 Setup — a "Mobile Layout" editor

Two realistic options:

- **Option A (recommended): extend the existing Layout Editor.** Add a **viewport toggle
  (Desktop / Mobile)** to the Layout Editor we just rebuilt in `setup.html`. Mobile mode hides the
  column controls (single-column), swaps the related-list/section palette, and adds two extra
  editors: **Bottom Nav** and **Action Drawer** (simple drag-reorder lists — we already have the
  `useReorder` primitive). Saves to `<Object>.mobile.json`.
- **Option B: a standalone "Mobile App Builder" page.** Cleaner separation, but duplicates the
  tab/section/field plumbing we just built. More code, more drift risk.

Recommend **A** — it reuses the drag/drop, field-status markers, `showIf` helper, and related-list
relationship picker already shipped, and keeps one mental model for layouts.

---

## 5. Phasing

**Phase 0 — Schema + loader (small).** Define `<Object>.mobile.json`, add a loader + fallback in
the mobile component. No UI yet; hand-author `WorkOrder.mobile.json` from the current hard-coded
tabs to prove the renderer.

**Phase 1 — Mobile renderer (medium).** Replace the hard-coded WO tab JSX with the metadata
renderer (tabs, sections, related lists, fields, `showIf`). Keep the Actions drawer + bottom nav
hard-coded for now.

**Phase 2 — Actions & bottom nav from metadata (small/medium).** Drive `ActionsDrawer` and the
navbar from `layout.actions` / `layout.bottomNav`, with a handler registry mapping names → the
existing flow launchers.

**Phase 3 — Setup editor (medium/large).** Add the Desktop/Mobile viewport toggle to the Layout
Editor; add Bottom Nav and Action Drawer reorder editors. Wire save/load to `*.mobile.json`.

**Phase 4 — Per-profile (optional, later).** Mirror Salesforce's per-profile model: allow multiple
mobile layouts keyed by profile, plus an assignment map. Only if the demo needs persona-specific
mobile surfaces.

---

## 6. Risks / open questions

- **Field renderer reuse:** the desktop renderer is React-in-Babel and tightly coupled to desktop
  styling. Phase 1 likely needs a thin mobile field formatter rather than reusing desktop row JSX
  verbatim. Scope assumes a small new mobile renderer, not a full reuse.
- **Action handlers are code, not data:** the drawer launches in-component flows
  (`onOpenWoliFlow`, etc.). Metadata can only *reference* a handler name; the handler registry stays
  in code. The editor should pick from a fixed, registered list — not free text.
- **Scope creep vs. Field Service Mobile App Builder parity:** real SF splits tabs (builder) from
  fields (page layout). We intentionally collapse both into one `*.mobile.json` for POC simplicity;
  call this out to W/B so expectations match.
- **Migration safety:** keep the hard-coded fallback until `WorkOrder.mobile.json` is validated, so
  a half-built mobile layout never blanks the demo.

---

## 7. Rough effort

| Phase | Effort |
|---|---|
| 0 — schema + loader/fallback | ~0.5 day |
| 1 — mobile renderer (tabs/sections/related/fields + showIf) | ~1.5 days |
| 2 — actions + navbar from metadata | ~0.5–1 day |
| 3 — Setup editor (viewport toggle + nav/action editors) | ~1.5–2 days |
| 4 — per-profile (optional) | ~1 day |

Phases 0–3 deliver a Setup-managed mobile layout for the Work Order; other objects follow the same
file convention with near-zero additional code.
