# POC Cloud Roadmap

Phased to platinum. Each phase ships a working boilerplate — the WES/Bob's demo keeps running throughout.

**Status at a glance** (see each section for detail):

| Phase | Status |
|---|---|
| 1 — Extract schema, keep everything else | ✅ Shipped |
| 2 — Generic record page + layout metadata | ✅ Shipped |
| 3 — Flow engine + automation bus | 🟡 Partial — automations shipped; flow node engine TBD |
| 3.5 — Mobile form factor | ✅ Shipped (FSL Mobile via optional component bundle) |
| 4 — Setup home (engagement-specific admin UI) | ✅ Shipped |
| 5 — Layout editor + multi-app authoring | ✅ Shipped |
| 6 — List view chrome | 🟡 Partial — gear menu, refresh, search, select-fields, per-row caret shipped; filter builder, sort modal, bulk actions, inline edit, kanban pending |
| Post-phase: Platinum (conversion tooling, story extraction, LLM polish, hardening) | ⏳ Not started |

---

## Phase 1 — Extract schema, keep everything else  ✅ Shipped

**Goal.** WES/Bob's demo still works, but the schema lives in JSON and the runtime reads it. The admin viewer exists in its most basic form.

**Scope.**

- Repo scaffold with `/runtime/`, `/engagements/`, `/docs/`.
- `CONVENTIONS.md` locked in as binding authoring rules (done in phase 1 so everything downstream obeys them).
- Pull schema out of the current `demo.html` into `engagements/wesbobs/schema.json`. Salesforce-shaped, fully annotated (apiName, type, deleteConstraint, formula definitions, everything CONVENTIONS requires).
- Pull seed records into `engagements/wesbobs/seed.json`.
- Factor `org` into `/runtime/org.js` with LocalStorage write-through, seed-version check, reset paths (button, URL param, per-object).
- Keep existing record pages as-is but have their field sections consume layout metadata (minimum viable split). Custom tabs and bespoke components stay inline; the skeleton is generic, the substance is still custom.
- Stand up a read-only Schema Explorer viewer.
- First engagement folder structure + a `new-engagement` script.

**End state.** `cp -r engagements/_template engagements/<new>`, edit `schema.json` + `seed.json`, get generic record pages for every object with working CRUD. Custom pages still live as bespoke components, registered via a slot registry. Tomorrow's demo still runs, identical behavior.

**Exit criteria.**

- WES/Bob's demo renders from metadata, matches current behavior.
- Schema Explorer shows every object/field.
- LocalStorage persists state across reloads; reset works.
- A second engagement can be scaffolded in under 10 minutes.

---

## Phase 2 — Generic record page + layout metadata  ✅ Shipped

**Goal.** Record pages are 90% rendered from layout metadata. Bespoke components are the exception, explicitly registered.

**Scope.**

- Layout metadata spec finalized (tabs / sections / related lists / custom component slots, per CONVENTIONS §3).
- `<RecordPage/>` generic component consumes layout metadata for the sobj + record type.
- Field renderers for every type in CONVENTIONS §1.3.
- Component slot registry: `registerComponent('<Name>', <Component>)`.
- Inline edit + row action pattern becomes declarative via metadata.
- Highlights panel parameterized.
- Formula + rollup engine — subset of SFDC syntax (arithmetic, IF, ISBLANK, TEXT, TODAY, dot-notation cross-object references). Rollups run on child save/update/delete.
- Profile/permission set engine — "log in as" picker swaps the active permset; field-level read/edit and object-level CRUD honored by the renderer.
- Page Layout Inspector viewer.
- Permission Matrix viewer.

**Exit criteria.**

- Every current WES/Bob's record page rendered from layout metadata.
- Bespoke components are explicitly listed in `manifest.json` — inventory visible in the admin panel.
- Swapping profiles changes visible fields and actions.
- Formula fields and rollups recompute correctly on record changes.

---

## Phase 3 — Flow engine + automation bus  🟡 Partial

**Status.** Record-triggered automations are live — engagement automations declared in `manifest.automations.<id>` register handlers on the org's create/update/delete bus and have shipped in production demos (closed-won spawns a Work Order, etc.). The flow node interpreter (screens, decisions, assignments as JSON) is **not yet shipped**: today's multi-step screen flows are bespoke components per engagement. Tracked as a future pass.

**Goal.** Every flow in the POC is interpreted from JSON. Record-triggered automations fire declaratively. The 6-screen Custom Bid flow and the Bid Matrix flow are flow JSON, not bespoke components.

**Scope.**

- Flow node vocabulary defined matching Salesforce (screen, decision, assignment, recordCreate/Update/Lookup/Delete, loop, subflow, customScreen).
- Flow engine: step pointer, variable bag, screen renderer reading `screen.fields` metadata, navigation (Back / Next / Finish).
- Repeater Screen Component support as a native node type.
- Automation bus: pub/sub on top of `org.create/update/delete`. Record-triggered flows subscribe with explicit order.
- Scheduled flows against a simulated clock (dev-mode: "advance clock by 1 day").
- Flow Trigger Explorer viewer.
- Integration stub framework: declarative `{type:'integration', endpoint:'sms.send', payload:{...}}` nodes. Admin panel shows the call log.
- Approval process metadata + engine.
- Cross-Reference viewer (field → flows/formulas/layouts that reference it).
- Metadata linter running on save.

**Exit criteria.**

- Custom Bid 6-screen flow is a JSON file.
- Bid Matrix flow is a JSON file that invokes a bespoke BidMatrixScreen component via `customScreen`.
- "Opportunity closes → create Work Order" is declarative; converter can emit the equivalent record-triggered flow XML.
- Scheduled automation demo works (advance clock triggers the flow).

---

## Post-phase-3: Platinum state

The remaining capabilities that make POC Cloud a 100x / 50x productivity tool:

**Conversion tooling (golden egg).** `npm run export <engagement>` produces a Salesforce DX project skeleton:

- `force-app/main/default/objects/<Object>__c/fields/<Field>__c.field-meta.xml` for every field.
- `force-app/main/default/flows/<FlowName>.flow-meta.xml` for every flow (including record-triggered).
- `force-app/main/default/layouts/<Object>__c-<RecordType> Layout.layout-meta.xml`.
- `force-app/main/default/permissionsets/<Name>.permissionset-meta.xml`.
- `force-app/main/default/classes/<ApexClass>.cls` stubs with `// TODO: port from POC` markers and preserved signatures/invocation points.
- `force-app/main/default/lwc/<name>/` placeholder LWC bundles for every bespoke component.

**Story extraction.** `npm run stories <engagement>` walks the metadata and emits a markdown + CSV of user stories sized by complexity heuristics. Each field, flow, component becomes a ticket.

**LLM authoring polish.** Prompt templates that turn discovery notes into metadata diffs. Reference docs → schema.json scaffolding. Transcript → flow skeleton.

**Runtime hardening.** IndexedDB fallback when LocalStorage exhausts. Snapshot/restore for demo rehearsal. Per-session offline guarantees.

---

## Phase 3.5 — Mobile form factor  ✅ Shipped (T8.L round 7)

**Goal.** Engagements that need a distinct mobile UI can opt in via a runtime `MobileShell` primitive without duplicating metadata. The desktop and mobile views share the same schema, seed, layouts, and automations — only the rendering surface differs.

**Scope (landed in T8.L round 7).**

- `runtime/mobile-shell.jsx` provides the phone-outline chrome (device frame, status bar, body slot, bottom-nav slot, home indicator) and a synchronous `bootViewport()` helper that resolves URL + localStorage and sets `<body class="viewport-mobile">` before React's first paint (kills the flash-of-wrong-viewport).
- The `viewport` runtime store has values `desktop | mobile`, persisted via `?mobile=1` URL param + `localStorage['poccloud.viewport']` (URL precedence on initial load).
- A laptop/phone toggle in GlobalHeader's right cluster flips between viewports. In mobile mode, the app launcher, app badge, omnisearch, help icon, ConsoleNav, and right Activities rail hide; the toggle, bell, and avatar stay visible.
- `ConsoleStore` tab state splits per viewport so opening a record on mobile does NOT add a desktop pinned tab and vice versa.
- Engagements register a `*MobileApp` component (e.g., `FieldServiceMobileApp` for WES/Bob's) in `manifest.components`. The runtime routes to it when `viewport === 'mobile'`.

**Future-pass capabilities (tracked in `docs/feedback/mobile-simulator-todo.md`).**

- Pull-to-refresh + swipe gestures + native modal sheets.
- Tablet and kiosk viewports.
- Per-engagement mobile theming.

---

## Phase 4 — Setup home  ✅ Shipped

**Goal.** Engagement-specific admin UI at `runtime/admin/setup.html` mirroring SFDC Setup. Left rail of pages, right pane.

**Scope landed.**

- Setup shell with categorized left rail, search, dirty-state tracking, Save + Discard wiring per page.
- **Engagement Info** page — edit `manifest.json` displayName / client / industry / description with read-only metadata grid.
- **App & Nav** page — multi-app tab strip (add / rename / reorder / delete / set default), 3-column nav editor (available objects / in-nav / custom tabs), pointer-DnD reorder, Add Custom Tab modal with component picker + color swatches.
- **Schema Explorer** link out (engagement-specific URL).
- Page Layouts editor (see Phase 5).
- File System Access API write-through; download fallback for non-FSAA browsers.
- Cache-busting on all engagement file reads to avoid post-save stale-snapshot issues.

**Exit criteria met.** Every engagement-level config that's worth editing visually has a Setup page; everything else lives in JSON.

---

## Phase 5 — Layout editor + multi-app authoring  ✅ Shipped

**Goal.** Visual editor for the layout JSON format. Author the same blocks shape (§3) that the runtime consumes, with no hand-edit of layout files required for routine changes.

**Scope landed.**

- Per-object visual layout editor (Setup → Page Layouts).
- Tab strip with add / rename (pencil + double-click) / reorder / delete / set default.
- Block list with type picker — Section / Related List / Component.
- Section blocks: heading + 1- / 2-col toggle + draggable field chips (pointer DnD).
- Related list blocks: object picker + column chips drawn from the target's schema.
- Component blocks: registered-component dropdown + label override.
- Highlights mini-card with add-from-palette.
- All-fields palette with search (fields are re-usable across sections / tabs — matches Lightning Record Page semantics).
- View / Edit Layout variant toggle — author the `<Object>__Edit.json` override (sections-only) for tighter edit forms without touching display.
- Multi-app authoring (Apps & Nav page — added in Phase 4 / 5 together).
- Backward compat: legacy `tab.sections + tab.relatedLists` layouts auto-migrate to `tab.blocks[]` on first save.

**Pending follow-ups** (small): showIf editing per block / tab, header-action editing, record-type filter editing, layout duplication / reset-to-template.

---

## Phase 6 — List view chrome  🟡 Partial

**Goal.** SF-style chrome on every list view — New button, search, view picker, gear menu, refresh, per-row caret, column sort.

**Scope landed.**

- View picker dropdown + pin/unpin (per-sobj, persisted to localStorage).
- New button (gated by `can('create', sobj)`); opens the standard `#/n/<sobj>` overlay (resolves a registered `New<Sobj>Modal` if present, falls back to generic NewRecordModal).
- Search-this-list (client-side substring match across visible-column values, ESC clears).
- Settings gear: Select Fields to Display (dual-list picker, persists per `(slug, sobj, viewId)`); Reset Column Sorting; New View / Clone / Rename / Sharing / Delete (placeholders that toast "Not yet implemented").
- Refresh icon (animated, re-queries).
- Per-row caret: View / Edit / Clone / Delete (gated by record-level perms).
- Column sort by header click.
- Edit button on generic record page falls back to EditRecordModal — generic fallback path so every sobj has a working edit.

**Pending.**

- Multi-column sort modal.
- Filter builder (SF-style right-pane pill UI + filter logic).
- Row selection + bulk action bar.
- Inline edit on list views.
- Kanban display mode (Table is the only mode today).

---

## Non-goals

Explicitly out of scope for the foreseeable future:

- Reports and dashboards (Phase 4+ if ever).
- Cross-org sharing rules, territory management.
- Einstein / AI features.
- Marketing Cloud or Commerce Cloud flavor.

---

## Principles for staying honest

- **Every phase leaves a working demo.** No "temporarily broken" states in main.
- **Every new convention is documented before it's applied anywhere.** No drift.
- **Every breaking change bumps `runtimeVersion` and ships a migration note.**
- **No Salesforce concept is hard-coded in the renderer.** Metadata is the only source of truth.
