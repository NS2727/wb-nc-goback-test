# Engagement Setup card — "Click for Information" expansion content

Top-of-landing card. Headline "Engagement Setup". Click for Information toggles an expanded textwall with 4 subsections. Below for your review before I drop it into the HTML.

---

## Card header (always visible)

**Engagement Setup**

A guided flow for scaffolding new engagements and updating existing ones. Pick the objects you need from the canonical Salesforce metadata source, choose lookup-resolution behavior, optionally install component bundles, and the picker writes a self-consistent engagement folder you can open in the runtime immediately.

*(Two CTAs: **Start a new engagement** → opens Schema Picker without a slug. **Browse existing engagements** → scrolls to the grid below. **Click for Information ▾** → expands the textwall.)*

---

## Click for Information ▾ (expanded body)

### What guided setup controls

Every artifact in `engagements/<slug>/` traces back to one of these:

- **`manifest.json`** — engagement metadata (display name, client, industry, runtime version), the active modules (`schema / seed / layouts / flows / automations / permissions`), the Lightning Apps and their nav menus, the homepage component per profile, the registered component map, and the list of installed automation handlers.
- **`schema.json`** — the picked objects with full field metadata. The picker pulls from the canonical metadata source (`runtime/metadata-source/objects.json`) and writes a self-consistent subset: every lookup target either exists in the schema or is stubbed.
- **`seed.json`** — default User (System Administrator), seeded Profile, PermissionSet, ObjectPermissions for every picked object. You add demo records by hand or via a discovery-driven content pass.
- **`layouts/<Object>.json`** — default page layouts copied from the global `_template/layouts/` for every picked object that has a template. Roughly 200 of the 426 objects in the source have layouts; the rest fall back to a generic Details view at runtime.
- **`components/` + optional bundles** — selected optional components (FSL Mobile, Dispatch Console, etc.) are copied in; their `manifestPatch` is deep-merged into `manifest.json` so nav items and custom workspaces light up automatically.

### New engagement flow

1. Click **Start a new engagement** (above) or the **New engagement** card at the end of the grid.
2. Pick a slug + display name + client + industry. The slug becomes the engagement folder name and is permanent.
3. Pick objects by Salesforce package (Sales, Service, Field Service, Industries, etc.) or by individual object. The picker auto-includes lookup-target dependencies.
4. Choose **lookup resolution mode**:
   - **Include** (default) — auto-add every lookup target to the picked set. Schema stays complete.
   - **Exclude** — keep your picks strict; polymorphic lookups get narrowed to picked targets, single-target lookups get stripped. Use when you're modeling a tight subset.
5. (Optional) Tick the **component bundles** to install. Each bundle declares required objects, which the picker auto-adds.
6. Click **Save**. The picker prompts for your project root (one with the `engagements/` folder), then writes manifest + seed + schema + layout copies + component files + the `engagements/_index.json` update — all in one pass with a live progress indicator.
7. Refresh the landing page. The new engagement appears in the grid.

### Updating an existing engagement

The picker is **non-destructive** for existing engagements. Open the picker with `?engagement=<slug>` and:

- Picked-object diffs are merged — adding objects expands the schema, removing them strips just that subset (preserving custom objects with `__c` suffix automatically).
- `_template/layouts/` defaults are NOT re-copied — your engagement's layout edits stay intact.
- Component bundles already installed appear ticked + locked (you can't uninstall via the picker; remove the entry from manifest by hand).
- `seed.json` is regenerated with permissions for the new picked set, but record data is preserved.

### Caveats + cautionary points

- **File System Access API.** The picker writes via the browser's File System Access API (Chrome / Edge / Arc / Brave only — not Firefox/Safari yet). Falls back to per-file downloads on unsupported browsers, which you'd then drop into the engagement folder manually.
- **Slug renames.** Renaming an engagement requires hand-editing the slug in `manifest.json` AND the entry in `engagements/_index.json`, then renaming the folder. The picker doesn't expose a rename path.
- **Layout drift after Schema Picker re-save.** If you've authored layouts in Setup → Page Layouts, then re-run the Schema Picker with new objects, the new objects get template-default layouts copied in — but your hand-authored layouts for the *existing* objects are untouched. Verify after every picker re-save.
- **Custom objects (`__c`).** The picker preserves any `__c` object already in the engagement schema even if you don't tick it. To remove a custom object, hand-edit `schema.json`.
- **Reset Database.** The runtime's "Reset Database" wipes local mutations and rehydrates from `seed.json`. It does NOT undo Setup or Schema Picker writes — those touched disk, not localStorage.
- **Multi-user editing.** Two browsers editing the same engagement concurrently will race on save (last write wins via FSAA). One author at a time per engagement.

---

# Visual

Single wide card spanning the full landing-page content width, above the **Engagements** section header. Roughly 1.5x the height of a regular engagement card when collapsed; 5–6x when expanded. Cirrius-orange accent stripe across the top to match the engagement-cards' Live indicator.

Suggested CTA placement:
- Left: **Start a new engagement** (primary, orange)
- Center: **Browse existing engagements** (ghost, scrolls down)
- Right: **Click for Information ▾** (link-style, toggles the body)
