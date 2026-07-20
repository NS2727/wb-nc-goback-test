# `_template/` — start here when cloning a new engagement

```bash
cp -r engagements/_template engagements/<your-slug>
```

Then walk this checklist top-to-bottom. Each step links to the doc that has the full rules.

## 1. Manifest (`manifest.json`)
- [ ] Replace `slug`, `displayName`, `client`, `industry`, `description`.
- [ ] Set `defaultProfile` to the Name of the persona most users land on (matches a row in `seed.Profile`).
- [ ] Toggle `activeModules.*` for every module you actually author. Leave `permissions: false` — permissions are SObject rows now (see `docs/authoring/permission-set.md`), not a separate file.

→ `docs/authoring/app-and-nav.md`

## 2. Schema (`schema.json`)
- [ ] Add objects under `objects.<ApiName>`. Custom objects MUST end in `__c`.
- [ ] Every object: `apiName`, `label`, `pluralLabel`, `description`, `nameField`. Description is **mandatory** — the linter fails without it.
- [ ] Every Lookup/MasterDetail: `referenceTo`, `relationshipName`, `deleteConstraint`.

→ `docs/authoring/object.md`, `docs/authoring/field.md`

## 3. Seed (`seed.json`) — already stubbed
The stub gives you `Profile`, `User`, `PermissionSet`, `PermissionSetAssignment`, and a starter `ObjectPermissions` block.

For **every custom object you add to schema** you must add **one `ObjectPermissions` row per active `PermissionSet`** in `seed.json`. The `scripts/lint-engagement.mjs` `permset-object-coverage` rule enforces this — it is the single most important rule in the linter.

- [ ] Replace placeholder `User` with real personas.
- [ ] For each new object: copy the System_Administrator and Sales_Rep `ObjectPermissions` rows, change `SobjectType`, decide each persona's CRUD honestly.
- [ ] If a custom object has fields that should be hidden from a persona, add `FieldPermissions` rows.

→ `docs/authoring/seed-data.md`, `docs/authoring/permission-set.md`

## 4. Layouts (`layouts/<ApiName>.json`)
Per object: highlights → tabs → sections → relatedLists. Every `apiName` must exist in schema; every `customComponent.name` must be in `manifest.components`.

→ `docs/authoring/layout.md`

## 5. Apps & nav (`manifest.apps`)
Define the app(s) your personas land in. Each `navItems[]` must be an object in schema **and** Read-permitted for every persona that uses the app.

→ `docs/authoring/app-and-nav.md`

## 6. Verify

```bash
node ../../scripts/lint-engagement.mjs <your-slug>
```

Fix every error. Run it again. Commit only when clean.

## Ripple matrix at a glance

When you change | Touch these too
---|---
Add an object | schema → seed.ObjectPermissions (every permset!) → layouts/ → manifest.apps.navItems
Add a field | schema → layouts/ → optionally seed.FieldPermissions → seed records of the object
Add a persona | seed.Profile → seed.PermissionSet → seed.ObjectPermissions for **every** custom object → seed.User → seed.PermissionSetAssignment → manifest.apps (visibility)
Add a custom component | components/<name>.jsx → manifest.components → reference from a layout

Full matrix in `docs/authoring/README.md`.
