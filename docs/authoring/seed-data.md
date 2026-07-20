# Seed data

`engagements/<slug>/seed.json` is the demo. Realistic data is the difference between a POC that closes and one that doesn't. Everything in this file is read by the runtime on cold load (and on reset).

Shape: `{ "<ObjectApiName>": [ {record}, {record}, ... ] }`.

---

## Ripple effects — also update

- [ ] **Schema** — every key in every record MUST match a field declared on the object in `schema.json`. Typos silently no-op.
- [ ] **Lookup targets** — every `Lookup` / `MasterDetail` value MUST be the exact `Id` of a record present in seed. If the target object's seed is empty, the lookup dangles.
- [ ] **`manifest.json.seedVersion++`** — bump on any change that would surprise users with stale localStorage. This is what triggers the runtime to clear and re-seed.
- [ ] **Permissions** — `User` rows reference `ProfileId`; `PermissionSetAssignment` rows reference `AssigneeId` (User) and `PermissionSetId`. Both must resolve. See [`permission-set.md`](./permission-set.md).
- [ ] **List view filter values** — list views with `filters[].value` need rows that match, or the demo persona lands on an empty list and assumes the feature is broken. See [`list-view.md`](./list-view.md).
- [ ] **Automation triggers** — author rows that are one click from firing the trigger so the demo can show it live. See [`automation.md`](./automation.md).

---

## Authoring rules (CONVENTIONS §2 — binding)

- Every record MUST have an `Id`. Use a consistent shape across the engagement (`acc-001`, `opp-042`, `005000000000003` for User). IDs are referential — other records point to them.
- Lookup / master-detail fields hold the target record's `Id`.
- Picklist fields hold the **`fullName`** value, not the label.
- Currency / Number / Percent fields hold JS numbers, not strings.
- Dates: `"2026-04-22"` (ISO).
- DateTimes: `"2026-04-22T14:30:00-05:00"` (ISO with TZ).
- Every record SHOULD have `CreatedDate` and `LastModifiedDate`. Generated if missing, but authoring beats generated.
- Every record SHOULD have `OwnerId` pointing to a real `User`.
- **Realistic values only.** No `"Item 1"`, no `"Test"`, no Lorem. Use the client's domain language.

---

## Step-by-step for new rows

### 1. Identify the object's required fields

Open the schema. Every `required: true` field with no `defaultValue` MUST appear in your seed row. Every `MasterDetail` field is implicitly required.

### 2. Pick stable, meaningful `Id`s

Convention: short slug + numeric suffix (`fp-001`, `ofp-builder-acme-001`). For standard objects, mimic Salesforce's real key prefixes (`001000000000XXX` for Account, `005000000000XXX` for User, `006000000000XXX` for Opportunity). The runtime uses these prefixes for realism.

### 3. Cross-reference, don't dangle

Every `Lookup`/`MasterDetail` field's value MUST match an `Id` already in seed. The pattern: build parents first (Accounts), then children (Opportunities pointing to those Accounts), then grandchildren. Editor-side: trace each lookup to a real Id before you save.

### 4. Picklist values

`fullName`, not label. If schema has `picklistValues: [{fullName: "ClosedWon", label: "Closed Won"}]`, seed uses `"StageName": "ClosedWon"`. Mismatches render as the raw string with no styling.

### 5. Owner / audit fields

```jsonc
"OwnerId": "005000000000003",
"CreatedById": "005000000000003",
"LastModifiedById": "005000000000003",
"CreatedDate":      "2025-09-12T10:14:00-07:00",
"LastModifiedDate": "2026-04-22T14:30:00-05:00"
```

`OwnerId` matters for `filterScope: 'Mine'` list views and for record-triggered automations. Set it deliberately for the persona who should "own" the demo data.

### 6. Bump `seedVersion`

```jsonc
// manifest.json
"seedVersion": 17
```

Bump on:

- Any field add/rename/remove that affects existing seed rows.
- Any object add/rename/remove.
- Any change to `PermissionSet`, `ObjectPermissions`, `FieldPermissions` rows.

Don't bump for trivial value tweaks ("change Acme's annual revenue from 5M to 6M") — those don't surprise existing users.

### 7. Reset and walk

- Open the runtime with `?reset=1` (or click the reset button) to discard localStorage and reload from seed.
- Walk every persona, every nav object's list view, a record per object. Confirm cross-references resolve, dates render, picklists render labeled, owners are correct.

---

## Common traps

- **Empty list view for the demo persona.** Usually `filterScope: 'Mine'` with no rows owned by the demo user. Fix the OwnerIds, not the filter.
- **Lookup renders as raw Id.** The lookup's target row doesn't exist — typo in the value, or the parent was deleted without updating children.
- **Picklist renders as `closed_won` instead of "Closed Won".** Wrong value (using a guessed slug instead of `ClosedWon` from the schema).
- **Required field unpopulated.** The first time someone clicks "New" the create form errors. Always populate required fields in every seed row.
- **Date in local format.** Dates must be ISO (`YYYY-MM-DD`). DateTimes must include a timezone.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| Implicit | linter | Every record key matches a field in schema. |
| **Proposed** | not yet wired | Every Lookup/MasterDetail value resolves to an `Id` present in seed. |
| **Proposed** | not yet wired | Every Picklist value matches a `fullName` in the field's `picklistValues`. |
| **Proposed** | not yet wired | Every `required: true` field with no `defaultValue` is populated in every seed row. |
