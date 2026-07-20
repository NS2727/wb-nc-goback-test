# Authoring an engagement — checklists

This folder is the **first thing to read** before changing anything inside `engagements/<slug>/`. Each file is a per-dimension checklist that exists to stop a class of bug from shipping.

The bug class we keep hitting: **a change in one dimension silently requires changes in another.** Add an object, forget the permissions. Add a field, forget the layout. Add a layout component, forget the manifest registration. Salesforce's real metadata model has the same disease — these checklists are the antidote.

> Conventions vs. checklists. `docs/CONVENTIONS.md` defines the *shape* of the metadata (binding rules a converter relies on). The files here describe the *workflow* of changing that metadata safely. If they ever disagree, CONVENTIONS wins on shape; this folder wins on process.

---

## Files in this folder

| File | When to open it |
|---|---|
| [`object.md`](./object.md) | Adding a new object (custom or standard) to an engagement. |
| [`field.md`](./field.md) | Adding, changing, or removing a field on any object. |
| [`record-type.md`](./record-type.md) | Splitting an object's behavior by record type. *(Forward-looking — no engagement uses this yet.)* |
| [`layout.md`](./layout.md) | Authoring or editing `layouts/<ObjectApiName>.json`. |
| [`compact-layout.md`](./compact-layout.md) | Editing the `compactLayout` block on an object. |
| [`list-view.md`](./list-view.md) | Editing the `listViews` array on an object. |
| [`app-and-nav.md`](./app-and-nav.md) | Adding an app, reordering tabs, changing `defaultApp`. |
| [`profile.md`](./profile.md) | Adding a Profile, or changing what a Profile sees. |
| [`permission-set.md`](./permission-set.md) | Adding or editing a PermissionSet, ObjectPermissions, FieldPermissions, or PermissionSetAssignment. |
| [`automation.md`](./automation.md) | Adding or editing an automation (record-triggered, scheduled, approval). |
| [`custom-component.md`](./custom-component.md) | Adding a bespoke React component to an engagement. |
| [`seed-data.md`](./seed-data.md) | Adding or editing rows in `seed.json`. |

The ones you skip break the demo. Read the file you're about to need; do not skim.

---

## The ripple matrix — what touches what

This is the heuristic. If you change something in the left column, the rows on the right are the dimensions you must at least *consider*. The per-file checklists spell out exactly when each ripple is required vs. optional.

| You changed… | …also visit |
|---|---|
| **Object** (new, renamed, removed) | `permission-set.md` (every active permset needs an `ObjectPermissions` row), `seed-data.md` (`User`/`OwnerId` plumbing), `app-and-nav.md` (does it appear in any app?), `layout.md` (a layout file or the default), `list-view.md` + `compact-layout.md` (declared on the object itself), `profile.md` (only if a Profile owns its own permset). |
| **Field** | `permission-set.md` (every permset that grants the parent object `read` should have a `FieldPermissions` row), `layout.md` (does any layout reference it? must it appear on one?), `compact-layout.md` (highlights / search-tile fields), `list-view.md` (column lists + filters), `seed-data.md` (back-fill existing rows; required fields with no default break create), formula/rollup fields elsewhere that reference it. |
| **Layout** | The schema (every `apiName` in the layout must exist), `custom-component.md` (every `customComponents[].name` must be registered in `manifest.json`), `permission-set.md` (every field on the layout needs read perm for the personas you demo), `record-type.md` (a layout pins to a `recordType`). |
| **List view / Compact layout** | The schema (every column / field must exist on the object), `permission-set.md` (column fields need read perm), `app-and-nav.md` (only objects in `navItems` get a list-view UI surface). |
| **App / nav** | `permission-set.md` (every persona that opens the app must have read on every nav object), `layout.md` (objects shown in nav need a layout — or accept the generated default), `seed-data.md` (empty list views look broken; ensure at least a few rows exist). |
| **Profile** | `permission-set.md` (a Profile is backed by its owned PermissionSet — you almost always edit the permset, not the Profile), `seed-data.md` (`User.ProfileId` references), `manifest.json` (`defaultProfile`). |
| **Permission set** | The schema (every `SObjectType` / `Field` referenced must exist), `seed-data.md` (`PermissionSetAssignment` rows wire users to it), `app-and-nav.md` (does this persona need a different default app?). |
| **Automation** | `manifest.json` (`automations` map + `activeModules.automations: true`), the schema (every object/field it touches must exist), `permission-set.md` (the persona running the trigger needs perms on the records it creates), `seed-data.md` (test data that exercises the trigger condition). |
| **Custom component** | `manifest.json` (`components` map — registration is mandatory), `layout.md` (the slot or section that hosts it), `docs/CONVENTIONS.md §8` (`salesforceEquivalent` declared), the file you're importing into uses the registered name verbatim. |
| **Seed data** | The schema (every field key must exist; every lookup target must resolve), `manifest.json` (`seedVersion++` if shape changed), no other ripple if it's just realistic data tweaks. |

When in doubt: open this matrix, follow the row, then open each linked file and tick its checklist.

---

## The "did I forget permissions?" test

Every time you add a new object or field, before you commit, run this in your head:

1. **Which permsets exist?** (`engagements/<slug>/seed.json` → records under `PermissionSet`.)
2. **For each permset, does my new object/field have a row?**
   - New object → an `ObjectPermissions` row per permset (Profile-owned and standalone).
   - New field on an existing object → a `FieldPermissions` row per permset that already grants `read` on the object.
3. **Switch personas in the demo and click into a record.** Every persona either sees the field with the right access, or has a deliberate reason not to.

If you can't answer all three, the change is not done. This is the bug we keep shipping; the checklist exists to stop it.

---

## Authoring order — the safe sequence

When adding something new from scratch, do it in this order. Each step depends only on what's above it.

1. **Schema** — declare the object and its fields in `schema.json`.
2. **Permissions** — add `ObjectPermissions` and `FieldPermissions` rows to `seed.json` for every existing PermissionSet. *Do this before you write the layout, or you will not notice the perms are missing.*
3. **Compact layout + list views** — declared on the object itself in `schema.json`.
4. **Layout file** — `layouts/<ApiName>.json` if the object has a record page.
5. **Seed data** — at least 3 realistic rows of the new object.
6. **App / nav** — add to `manifest.json.apps[<App>].navItems` if the object should appear in nav.
7. **Components / automations** — register in `manifest.json` if the layout references any.
8. **Persona walk** — switch through every Profile in the demo, open the object, confirm the right people see the right things.

The walk is non-negotiable. Steps 1–7 are mechanical; step 8 is what catches the bugs the mechanical steps don't.
