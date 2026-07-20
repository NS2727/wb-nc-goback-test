# File audit — what to keep, what to trim before GitHub push

Use this as the cut-list when you clone-and-trim. Each section is labeled **KEEP** (required for POC operation), **KEEP (docs)** (not strictly required to run but valuable for handoff), **DROP** (safe to delete, historical/scratch), or **DECIDE** (judgment call).

After trimming, the POC should still:
- Boot the runtime against any engagement
- Open Setup, Schema Picker, Schema Explorer
- Scaffold a fresh engagement from scratch
- Render the landing page + howto.html
- Pass `node scripts/lint-engagement.mjs <slug>` on `_template`

---

## Root level

| Path | Verdict | Notes |
|---|---|---|
| `index.html` | **KEEP** | Landing page. |
| `howto.html` | **KEEP** | Read Explainer. |
| `Review.html` | **KEEP (docs)** | Pre-build review writeup. Useful for handoff context. |
| `CoverSheetFlow.html` | **DROP** | Wesbobs-specific screen flow mock, not part of the engine. |
| `CoverSheetReview.html` | **DROP** | Pre-build review for the wesbobs cover sheet flow. |
| `HybridWorkflow.html` | **DROP** | Old "Cowork ⇄ Design" workflow writeup. Superseded by howto.html. |
| `NotesRollupReview.html` | **DROP** | One-off rollback writeup. Historical. |
| `Status.html` | **DROP** | Old status doc. Replace with the conventions / roadmap now. |
| `README.md` | **KEEP** | Top-of-repo readme. |
| `tweaks-panel.jsx` | **DROP** | Loose JSX file at root, not referenced anywhere. |
| `wesbobs_user_stories.xlsx` | **DROP** | Workbook from the wesbobs engagement. Not part of the engine. |
| `.~lock.wesbobs_user_stories.xlsx#` | **DROP** | LibreOffice lock file. Hardcoded delete. |
| `assets/` | **KEEP** | Has the Cirrius logo SVG + `slds2.css` (reserved for future SLDS2 pass). |
| `cover-sheet/` | **DROP** | Wesbobs cover sheet artifact. Move into wesbobs engagement or delete. |
| `docs/` | **KEEP (docs)** | See breakdown below. |
| `engagements/` | **DECIDE** | See breakdown below — keep wesbobs + _template, drop the test ones. |
| `miscellaneous/` | **DROP** | 22MB of client artifacts. If anything's needed, move into `engagements/wesbobs/` first. |
| `runtime/` | **KEEP** | The actual engine. |
| `screenshots/` | **DROP** | Dev screenshots from earlier passes. Not user-facing. |
| `scripts/` | **DECIDE** | See breakdown below. |
| `source/` | **DROP** | Old wesbobs schema/seed bundle. Superseded by the engagement folder. |
| `subsume/` | **DROP** | 93MB. Old sources we've already pulled relevant content out of. |
| `uploads/` | **DROP** | Raw client uploads (PDFs, draft components). Not part of the engine. |
| `wesbobs/` | **DROP** | Standalone wesbobs schema/components copy. The canonical is at `engagements/wesbobs/`. |
| `wesbobs_metadata/` | **DROP** | SFDX-style export of wesbobs metadata. Historical. |

## docs/

| Path | Verdict | Notes |
|---|---|---|
| `docs/CONVENTIONS.md` | **KEEP** | Canon. Will be updated per `CONVENTIONS-DELTA.md`. |
| `docs/ROADMAP.md` | **KEEP** | Canon. |
| `docs/EXTENDING.md` | **KEEP** | Canon. |
| `docs/CONVENTIONS-DELTA.md` | **DROP after edits land** | Staging doc. Fold into CONVENTIONS, then delete. |
| `docs/HOWTO-OUTLINE.md` | **DROP** | Staging doc. Already realized in howto.html. |
| `docs/ENGAGEMENT-SETUP-CARD.md` | **DROP** | Staging doc. Already realized in index.html. |
| `docs/FILE-AUDIT.md` | **DROP after trim** | This document. Useful only during the cleanup pass. |
| `docs/POC_Methodology_Executive_Summary.docx` | **KEEP (docs)** | Methodology summary. Worth keeping if it's still accurate. Otherwise drop. |
| `docs/T8.I-T8.J-executive-summary.md` | **DROP** | Sprint plan from earlier rounds. Historical. |
| `docs/T8.I-bobby-round4-plan.md` | **DROP** | Sprint plan. |
| `docs/T8.K-round6-plan.md` | **DROP** | Sprint plan. |
| `docs/T8.L-round7-plan.md` | **DROP** | Sprint plan. |
| `docs/T8.M-round8-plan.md` | **DROP** | Sprint plan. |
| `docs/T8.N-retail-pass-2-plan.md` | **DROP** | Sprint plan. |
| `docs/T8.O-round9-plan.md` | **DROP** | Sprint plan. |
| `docs/authoring/` | **KEEP (docs)** | Per-dimension authoring guides (field.md, layout.md, automation.md, etc.). Useful for new authors. |
| `docs/feedback/` | **DROP** | Old engagement feedback notes. Historical. |

## engagements/

| Path | Verdict | Notes |
|---|---|---|
| `engagements/_template/` | **KEEP** | Scaffolding base. Required for new-engagement creation. |
| `engagements/_index.json` | **KEEP** | Index file. Required for landing page. |
| `engagements/wesbobs/` | **KEEP** | The reference engagement. Demonstrates the full breadth of what the engine can render. |
| `engagements/test6/` | **DROP** | Test engagement from converter passes. |
| `engagements/test7/` | **DROP** | Test engagement. |
| `engagements/test8/` | **DROP** | Test engagement. |
| `engagements/test9/` | **DROP** | Test engagement. |
| `engagements/test10/` | **DROP** | Test engagement. |
| `engagements/test11/` | **DROP** | Test engagement. |
| `engagements/testengage3/` | **DROP** | Test engagement. |
| `engagements/testengage4/` | **DROP** | Test engagement. |
| `engagements/testengage5/` | **DROP** | Test engagement. |
| `engagements/testengagement/` | **DROP** | Test engagement. |
| `engagements/Test12/` | **DROP** | Test engagement (capital-T variant). |
| `engagements/Test13/` | **DROP** | Test engagement. |
| `engagements/Test14/` | **DROP** | Test engagement. |
| `engagements/Test15/` | **DROP** | Test engagement. |

**After trim:** also delete the test slugs' entries from `engagements/_index.json`.

## scripts/

| Path | Verdict | Notes |
|---|---|---|
| `scripts/README.md` | **KEEP** | Documents the script flow. |
| `scripts/__pycache__/` | **DROP** | Python bytecode cache. Add to .gitignore. |
| `scripts/_work/` | **DROP** | Scratch directory. |
| `scripts/dump_object_describes.mjs` | **KEEP** | First step of the metadata source rebuild. Runs against a real SF org. |
| `scripts/build_metadata_source.py` | **KEEP** | Converts describe JSON → `runtime/metadata-source/objects.json`. |
| `scripts/build_packages.py` | **KEEP** | Builds the package annotations consumed by Schema Picker. |
| `scripts/convert_layouts.py` | **KEEP** | Converts SF layout XML → POC layout JSON. |
| `scripts/lint-engagement.mjs` | **KEEP** | Engagement linter. Documented in CONVENTIONS.md §10. |
| `scripts/schema_helpers.py` | **KEEP** | Shared helpers for the build scripts. |
| `scripts/schema_helpers_v2.py` | **DROP** | 39-byte stub. Looks like an aborted refactor. |
| `scripts/object-describes.json` | **KEEP** | 17MB. Required input for `build_metadata_source.py`. Necessary for rebuilding the metadata source. |
| `scripts/object-describes2.json` | **KEEP** | 22MB. Same role — the FSL-enabled describe pass. |
| `scripts/object-describes-supplement.json` | **KEEP** | 3.5MB. Hand-curated supplement. |
| `scripts/object-describes-fsl.json` | **KEEP** | 3MB. Field Service describe. |
| `scripts/add_asset_objects.py` | **DROP** | One-off mutation script from an old round. |
| `scripts/add_brand_acumatica.py` | **DROP** | One-off Acumatica branding pass. |
| `scripts/build_new_objects.py` | **DROP** | Used during the initial object population. Not part of ongoing maintenance. |
| `scripts/check_picklist_consistency.py` | **DECIDE** | Useful audit tool, but specific to the wesbobs era. Keep if you want it as a starting template for similar checks. |
| `scripts/derive_pricebooks.py` | **DROP** | Wesbobs-specific data generation. |
| `scripts/parse_field_index.py` | **DROP** | One-off. |
| `scripts/reconcile_existing_objects.py` | **DROP** | One-off reconciliation script. |
| `scripts/seed_asset_permissions.py` | **DROP** | Wesbobs-era. |
| `scripts/seed_csr_profile.py` | **DROP** | Wesbobs-era. |
| `scripts/seed_new_objects.py` | **DROP** | One-off. |
| `scripts/seed_new_permissions.py` | **DROP** | One-off. |
| `scripts/seed_retail_products.py` | **DROP** | Wesbobs-retail-pass. |
| `scripts/write_field_index_feedback.py` | **DROP** | One-off. |

**Net:** scripts/ goes from ~28 files + 45 MB down to ~10 files + ~45 MB (the describe JSONs are the bulk; they need to stay for converter input).

## runtime/

| Path | Verdict | Notes |
|---|---|---|
| `runtime/index.html` | **KEEP** | Boot shell. |
| `runtime/app.jsx` | **KEEP** | Runtime entry point. |
| `runtime/renderers.jsx` | **KEEP** | All the layout-driven components. |
| `runtime/org.js` | **KEEP** | In-memory ORM. |
| `runtime/permissions.js` | **KEEP** | Permission resolution. |
| `runtime/rollup.js` | **KEEP** | Rollup/formula engine. |
| `runtime/triggers.js` | **KEEP** | Trigger orchestration. |
| `runtime/formula.js` | **KEEP** | Formula evaluator. |
| `runtime/seed-macros.js` | **KEEP** | Seed-time macro expansion. |
| `runtime/mobile-shell.jsx` | **KEEP** | Mobile viewport wrapper. |
| `runtime/admin/` | **KEEP** | Setup + Schema Picker + Schema Explorer. |
| `runtime/metadata-source/` | **KEEP** | The canonical describe → POC schema artifact. |
| `runtime/optional-components/` | **KEEP** | FSL Mobile + Dispatch Console bundles. |
| `runtime/engagements/wesbobs/` | **DROP** | Duplicate of `engagements/wesbobs/` from an earlier mount layout. The runtime loads from `../engagements/<slug>`, not from here. |

## Suggested .gitignore

```
# Python bytecode
__pycache__/
*.pyc

# Office lock files
.~lock.*

# OS junk
.DS_Store
Thumbs.db

# Scratch
scripts/_work/

# Editor swap
*.swp
*.swo
```

---

## Recommended trim order

1. Drop all of the **DROP** rows in the root section first — that's where the bulk of unused weight lives.
2. Trim `engagements/` to `_template`, `wesbobs`, `_index.json`. Update `_index.json` to list only those slugs.
3. Trim `scripts/` to the canon set.
4. Trim `docs/` to the canon set.
5. Drop `runtime/engagements/wesbobs/`.
6. Drop `subsume/` and `wesbobs_metadata/` last (they're big — verify nothing references them before deleting). Quick grep: `grep -r "subsume\|wesbobs_metadata" --include="*.{html,js,jsx,md}" .`

## Reference grep before deleting anything questionable

```bash
# Confirm nothing references the path you're about to delete
grep -r "PATH" --include="*.html" --include="*.js" --include="*.jsx" --include="*.md" --include="*.json" .
```

## After trim — verification checklist

- [ ] `python3 -m http.server` and load `index.html` — landing renders, only wesbobs in the grid
- [ ] Click "Open demo" on wesbobs — runtime loads, no console errors
- [ ] Click "Start a new engagement" → Schema Picker opens, scaffold a `smoke-test` engagement with 3-5 objects
- [ ] Refresh landing → `smoke-test` appears, alphabetized
- [ ] Open `smoke-test` demo → renders
- [ ] Open Setup on `smoke-test` → all 3 left-rail pages (Engagement Info, App & Nav, Page Layouts) load
- [ ] Delete `smoke-test` (rm folder + remove from `_index.json`) before committing
- [ ] `node scripts/lint-engagement.mjs wesbobs` — passes (or fails with known-acceptable warnings)
- [ ] `howto.html` loads, accordions toggle
- [ ] Cirrius logo renders (SVG fallback, or PNG if you've dropped it in)

## Final size estimate

Pre-trim: roughly **225 MB** total
Post-trim: roughly **52 MB** total (the metadata source describe JSONs dominate)

If size is critical for the initial GitHub push, the describe JSONs can be moved to a separate repo or distributed as a release artifact — they're rebuild inputs, not runtime dependencies.
