# Apps and navigation

Apps live in `engagements/<slug>/manifest.json` under `apps`. Each app has a label and a `navItems` array of object API names. The engagement picks a `defaultApp`.

```jsonc
"defaultApp": "SalesConsole",
"apps": {
  "SalesConsole": {
    "label": "Sales Console",
    "navItems": [
      "Account", "Contact", "Opportunity",
      "Floor_Plan__c", "Quote",
      "WorkOrder", "ServiceAppointment", "Task"
    ]
  }
}
```

If an object isn't in any app's `navItems`, the only way to reach it is via a related list on its parent. That's correct for join objects, wrong for primary ones.

---

## Ripple effects — also update

- [ ] **Permissions** — every persona that opens an app must have `PermissionsRead` on **every** object in `navItems`. Missing perm = the tab renders but every list is empty / 401s on click. See [`permission-set.md`](./permission-set.md).
- [ ] **Layouts** — every nav object should have a record page that's been authored or a default that's acceptable. See [`layout.md`](./layout.md).
- [ ] **List views** — every nav object should have at least one explicit `listViews[]` entry, otherwise users land on a runtime-synthesized `recently_viewed`. See [`list-view.md`](./list-view.md).
- [ ] **Seed data** — empty list views look broken. Every nav object should have at least 3 seed rows. See [`seed-data.md`](./seed-data.md).
- [ ] **Per-persona default app** — different Profiles often want different default apps (Sales vs. Service). If you add a new app, decide which Profile(s) it's the default for. *Today this is one global `defaultApp`; per-Profile defaults are forward-looking.*

---

## Step-by-step

### 1. Add or edit the app entry

`label` is the human-readable app switcher name. `navItems` is the ordered list of object API names that appear in the tab bar.

Order matters — it's the order tabs render. Convention is broadest-to-narrowest (Account → Contact → Opportunity → child objects).

### 2. Confirm every nav object exists in schema

A nav entry that doesn't match a schema object renders an empty tab and a console error. Spell it exactly.

### 3. Confirm every persona has access

For every Profile/PermissionSet that should see this app, every nav object needs `PermissionsRead`. The fastest check:

```bash
# pseudo-grep — for every nav object, look for an ObjectPermissions row in seed.json
```

If the persona shouldn't have access at all, it's better to omit the object from their app's nav than to ship a tab that 401s on click. Today there's only one app; once per-persona apps land, this becomes "create a `ServiceConsole` app for Service Agent that omits Sales-only objects."

### 4. Set `defaultApp` deliberately

`defaultApp` is what the runtime opens to on cold load. Pick the app the most-demoed persona uses.

### 5. (Optional) Custom-page nav items

For pages that aren't backed by an SObject — Field Service Dispatch Console, KPI dashboards, console-style screens — add a `customNavItems[]` array on the app. Each entry is rendered (a) as a tile in the App Launcher's "Apps" group and (b) as an entry at the bottom of the Nav Menu dropdown. Clicking either opens the registered component as a single-instance workspace tab via the `#/c/<componentName>` route.

```jsonc
"apps": {
  "SalesConsole": {
    "label": "Sales Console",
    "navItems": [...],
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
  }
}
```

Rules:
- `component` MUST match a key in `manifest.components`. The runtime resolves it through the same registry layouts use.
- `route` is optional; if omitted the runtime synthesizes `#/c/<component>`. Provide it explicitly when you want a stable shareable URL.
- `salesforceEquivalent` declares the intended real-Salesforce surface (LWC, Aura). Required by CONVENTIONS §8.
- Custom-page workspace tabs are single-instance — re-clicking the launcher tile / nav entry just refocuses the existing tab. They never become subtabs of a record workspace because they aren't records. Records opened from inside a custom page (e.g. via a "pop out" button) still go through the standard `#/o/<sobj>/<id>` flow.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| **Proposed** | not yet wired | Every `navItems[]` API name resolves to an object in schema. |
| **Proposed** | not yet wired | Every `navItems[]` object has `PermissionsRead: true` in the engagement's `defaultProfile`'s permset. |
