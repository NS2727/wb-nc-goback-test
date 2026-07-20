# Authoring an automation

Today's automations live as **`.jsx` files** in `engagements/<slug>/automations/`, registered in `manifest.json.automations`. The runtime imports and runs them imperatively. This is the current pattern — **document and use it**.

The roadmap (Phase 3 — see `docs/ROADMAP.md`) replaces this with declarative JSON automations matching the Flow node vocabulary in `docs/CONVENTIONS.md §4`. When that lands, this file gets a second section and the `.jsx` pattern moves to legacy. Until then, JSON automation files are forward-looking; if you need one today, write `.jsx`.

---

## Ripple effects — also update

- [ ] **`manifest.json`** — the automation must be registered in the `automations` map AND `activeModules.automations` must be `true`. An unregistered or inactive file is dead code.
- [ ] **Schema** — every object/field the automation reads or writes MUST exist in schema. If the automation creates `WorkOrder` rows on `Opportunity.StageName == 'Closed Won'`, both `Opportunity.StageName` and the entire `WorkOrder` field set the automation populates must be declared. See [`object.md`](./object.md), [`field.md`](./field.md).
- [ ] **Permissions** — the **persona at the time of the trigger** must have `create` (or `edit`/`delete` as relevant) on every object the automation writes. Record-triggered flows in real Salesforce run as the triggering user by default; the runtime mirrors that. If a Sales Rep closes an Opportunity and the automation creates a Work Order they can't see — the demo silently fails. See [`permission-set.md`](./permission-set.md).
- [ ] **Seed data** — author at least one set of seed rows that, when the trigger fires, exercises the happy path. See [`seed-data.md`](./seed-data.md).
- [ ] **Cascade and ordering** — if your automation deletes records, every layout's `rowActions[].cascade` for those parents may need updating. CONVENTIONS §10 rule 6.

---

## Step-by-step (current `.jsx` pattern)

### 1. Create the file

```
engagements/<slug>/automations/<descriptive-name>.jsx
```

Naming: kebab-case, descriptive of the trigger AND the effect (`closed-won-project.jsx`, not `automation-1.jsx`).

### 2. Document the intent at the top of the file

Open `engagements/wesbobs/automations/closed-won-project.jsx` for the canonical example. The pattern: a JSDoc block at the top of the file describes what the automation does, what it reads/writes, why it's scoped the way it is, and what is explicitly out-of-scope. This text is what carries forward into the converter's Apex/Flow equivalent.

If your automation maps to a specific Salesforce surface (Apex trigger, record-triggered flow, autolaunched flow), name that mapping in the doc block. CONVENTIONS §7 also calls out `// @apex-equivalent:` and `// @invoked-from:` markers for any *helper function* that becomes an Apex method — use those when applicable.

### 3. Implement the handler

The runtime exposes `registerTrigger({ name, object, when, fields, handler })`:

```jsx
registerTrigger({
  name: 'ClosedWon_SpawnProject',
  object: 'Opportunity',
  when: 'afterUpdate',          // afterInsert | afterUpdate | afterDelete | beforeUpdate | ...
  fields: ['StageName'],        // optional — only fire when these fields are in changedFields
  handler: ({ org, ev }) => {
    // ev.before, ev.record, ev.changedFields
    // org.get / org.query / org.create / org.update / org.delete
  },
});
```

Persistence MUST go through `org.create / org.update / org.delete` so other automations chained on those calls fire correctly. Direct localStorage writes bypass the bus and break downstream triggers.

Idempotency is your responsibility: a record-triggered handler can run multiple times for the same logical event (page reload, seed reset, manual edit). Guard with a real data-model check (e.g. "does the downstream record already exist?") rather than an in-memory flag.

### 4. Register in `manifest.json`

```jsonc
"activeModules": {
  "automations": true
},
"automations": {
  "ClosedWon_SpawnProject": "automations/closed-won-project.jsx"
}
```

The key is the automation's API name (`Pascal_Snake_Case`, snake_case for separator). The value is the path relative to the engagement folder.

### 5. Permission audit

For each persona that can trigger this automation:

- Open the runtime as that persona.
- Reach the trigger condition (e.g. set `Opportunity.StageName = 'Closed Won'`).
- Confirm the side effects appear *and* the persona can see / interact with what was created.

If the side effect is invisible to the triggering persona by design, write that into the `// @apex-equivalent` comment so it survives conversion.

### 6. Seed data exercising the trigger

Author rows that are *one click away* from triggering, so the demo can show it live: an Opportunity sitting in `Stage = 'Negotiation'` with everything else realistic, ready to close-won live on stage.

---

## Forward-looking: declarative JSON automations (Phase 3)

Once the flow engine ships, automations move to JSON in `automations.json` (or per-flow files in `flows/`), matching CONVENTIONS §§4–5. The shape:

```jsonc
{
  "apiName": "closed_won_spawn_project",
  "label": "Closed Won → Spawn Project",
  "processType": "AutoLaunchedFlow",
  "triggerType": "RecordAfterSave",
  "triggerObject": "Opportunity",
  "entryConditions": [
    {"field": "StageName", "operation": "equals", "value": "Closed Won"}
  ],
  "order": 10,
  "nodes": { /* recordCreate, recordUpdate, decision, etc. */ }
}
```

When that engine lands:

- Convert each `.jsx` automation to JSON one at a time.
- Keep the `// @apex-equivalent` markers — they belong on bespoke `customScreen` components if any survive.
- The ripple-effects checklist in this file applies identically.

Don't pre-author JSON automations against an engine that doesn't exist yet.

---

## Lint coverage

| Rule | Where | What it catches |
|---|---|---|
| CONVENTIONS §10 rule 8 | linter | Apex-stub marker missing `@apex-equivalent` and `@invoked-from`. |
| **Proposed** | not yet wired | Every key in `manifest.json.automations` resolves to a real file path. |
| **Proposed** | not yet wired | `activeModules.automations: true` whenever `automations` map is non-empty. |
| **Proposed** | not yet wired | Every object created/updated/deleted from inside a `handler` has the matching CRUD perm in the engagement's `defaultProfile`. |
