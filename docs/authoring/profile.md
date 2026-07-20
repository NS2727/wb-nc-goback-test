# Profiles

> **Canonical model.** A `Profile` is a row in the `Profile` SObject in `seed.json`. It is *backed* by a `PermissionSet` row flagged `IsOwnedByProfile: true`. **You almost never edit the Profile directly — you edit its owned PermissionSet.** See [`permission-set.md`](./permission-set.md).

This file exists so the workflow of "I need a new Profile" is explicit. It's a thin wrapper around the permset workflow.

---

## Ripple effects — also update

- [ ] **The owned `PermissionSet`** — every Profile has exactly one. This is where the actual perms live. See [`permission-set.md`](./permission-set.md).
- [ ] **`User.ProfileId`** — every user assigned to this Profile in seed data. See [`seed-data.md`](./seed-data.md).
- [ ] **`manifest.json.defaultProfile`** — only if this Profile is the *new* default for the engagement. Don't change it casually; the demo opens against this persona.
- [ ] **App and nav** — different Profiles often want different default apps. Today the engagement has one global `defaultApp`; per-Profile defaults are forward-looking. See [`app-and-nav.md`](./app-and-nav.md).

---

## Adding a Profile

### 1. Add the `Profile` row

```jsonc
// seed.json -> "Profile": [ ... ]
{
  "Id": "profile-production-manager",
  "Name": "Production Manager",
  "UserLicense": "Salesforce",
  "Description": "Manages production-builder opportunities, floor plans, and OFP rollups."
}
```

### 2. Add the owned PermissionSet

```jsonc
// seed.json -> "PermissionSet": [ ... ]
{
  "Id": "permset-production-manager",
  "Name": "Production_Manager",
  "Label": "Production Manager",
  "Description": "Owned permset for the Production Manager profile.",
  "IsOwnedByProfile": true,
  "ProfileId": "profile-production-manager"
}
```

`Name` matches the Profile, swap spaces for underscores.

### 3. Author this permset's `ObjectPermissions` and `FieldPermissions`

This is the actual work. Walk through it in [`permission-set.md`](./permission-set.md). Don't shortcut — every object in schema needs an explicit row.

### 4. Add at least one `User` for the Profile

```jsonc
// seed.json -> "User": [ ... ]
{
  "Id": "005000000000007",
  "FirstName": "Maria",
  "LastName": "Sandoval",
  "Username": "maria@wesbobs.example",
  "Email": "maria@wesbobs.example",
  "ProfileId": "profile-production-manager",
  "IsActive": true
}
```

The avatar-menu persona switcher uses `User` rows. A Profile with no users is unreachable in the demo.

### 5. Persona walk

Switch into the new persona. The walk in [`permission-set.md`](./permission-set.md) §5 is the one that matters; the Profile is just a label.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| **Proposed** | not yet wired | Every `Profile` has exactly one `PermissionSet` with matching `ProfileId` and `IsOwnedByProfile: true`. |
| **Proposed** | not yet wired | Every `User.ProfileId` resolves to a real Profile. |
| **Proposed** | not yet wired | `manifest.json.defaultProfile` resolves to a Profile.Name in seed. |
