# POC Cloud

A metadata-driven boilerplate for building high-fidelity Salesforce proofs of concept.

## What this is

POC Cloud is the engine. Each client engagement is a folder of metadata (schema, seed data, layouts, flows, permissions, custom components) that the engine reads to produce a live, walkable Salesforce demo. The target audience is a Cirrius Solutions consultant who needs a mockup that client leadership will recognize as their future state.

Every engagement is authored in a shape that maps 1:1 to real Salesforce metadata. This is deliberate: when a POC becomes a build, the engagement folder converts to a Salesforce DX project with real `.object-meta.xml`, `.field-meta.xml`, `.flow-meta.xml`, and `.layout-meta.xml` files — no reverse engineering.

## Repo layout

```
/runtime/          The engine. Generic record pages, routing, org store,
                   flow interpreter, admin viewers. Engagement-agnostic.
/engagements/      One folder per client engagement. Pure metadata + any
                   bespoke components that don't generalize.
  /_template/      Starter folder to clone when spinning up a new engagement.
  /wesbobs/        Washington Electric Services / Bob's Heating & Air Conditioning.
/docs/             CONVENTIONS.md (binding authoring rules), ROADMAP.md,
                   EXTENDING.md, conversion guide.
```

## Quick start

**No build step.** Serve the repo root as a static site — `python3 -m http.server` works, GitHub Pages works, Claude Design works.

```bash
python3 -m http.server 8000
# open http://localhost:8000/
```

### Read this first

Open [`howto.html`](./howto.html) (linked in the landing page top-nav as **Read Explainer**) for a tour of what works, what you can manipulate, and the LLM-first authoring posture. The conventions doc [`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md) is binding — every artifact in `engagements/<slug>/` traces back to a rule in there.

### ⚠️ Important: every save asks for the project root

The Schema Picker and Setup tools write to disk via the browser's File System Access API. **Every save operation will prompt you to select a folder** — always pick the **project root** (the folder containing this README and the `engagements/` directory), not a subfolder. The picker / Setup then navigates into `engagements/<slug>/` from there to write the right files.

If you accidentally select an `engagements/<slug>/` folder, the save will either fail (no `engagements/` child to recurse into) or silently scaffold a nested `engagements/engagements/<slug>/` mess. Always start from the project root.

Most browsers remember your last picked folder per origin, so after the first prompt it's a single click each subsequent save.

### Scaffold a new engagement (the easy path)

1. Open the landing page (`index.html`).
2. Click **Start a new engagement** in the Engagement Setup card at the top.
3. In the Schema Picker:
   - Enter slug, display name, client, industry.
   - Pick objects by Salesforce package or individually. Lookup-target dependencies auto-include.
   - Choose lookup-resolution mode (`Include` adds missing targets; `Exclude` narrows polymorphic refs to your picked subset).
   - Tick any optional component bundles you need (FSL Mobile, Dispatch Console).
   - Click **Save**. The browser will prompt for a folder — **pick the project root** (see callout above). The picker then writes manifest, schema, seed, layout copies, components, and the engagements index in one pass.
4. Refresh the landing page — your engagement appears in the grid.
5. Click **Open demo** to walk it; click **Setup** to edit engagement-specific config (info, App & Nav, Page Layouts).

The picker is non-destructive on re-runs against an existing engagement (`?engagement=<slug>`) — adding objects expands the schema; layout edits authored in Setup are not overwritten.

### Author with Claude (the recommended path for substantive work)

> **Use [Claude Cowork (Claude Desktop)](https://claude.com/desktop) for this work.** It's the recommended client because its multi-modal capabilities — direct file access to your project folder, image input for screenshots / discovery decks / sketches, and bash + workspace sandboxing for running converter scripts — are exactly the affordances this POC was designed around. The web client at `claude.ai` works for chat and code review, but Cowork is the one that can actually read and edit the engagement files alongside you.

For anything bigger than a spot-edit, brief Claude with the discovery materials (call transcripts, screenshots, smaller POCs you're cribbing from), ask it to read `README.md` + `docs/CONVENTIONS.md`, and have it draft a build plan before touching files. Setup tools are for surgical edits; Claude is the bulldozer for patterned changes across many files. See `howto.html` § "How to build with this" for the working guidance.

### Author by hand (the bypass)

1. `cp -r engagements/_template engagements/<your-slug>`
2. Edit `manifest.json`, `schema.json`, `seed.json` per `docs/CONVENTIONS.md`.
3. (Optional) Edit `layouts/<Object>.json` per-object, or use Setup → Page Layouts for the visual editor.
4. (Optional) Drop bespoke React components in `components/` and register them in `manifest.components`.
5. Add the slug to `engagements/_index.json`.
6. Open `runtime/index.html?engagement=<your-slug>` in a browser.

## Philosophy

1. **Tell the story first.** Every demo exists to show a client their future state. Metadata serves that story, not the other way around.
2. **Salesforce fidelity is non-negotiable.** Authoring conventions are binding. If the metadata looks Salesforce-shaped, the conversion path stays open.
3. **Single-file boot.** The runtime works as a static site. No bundlers, no package managers at runtime. GitHub Pages is a valid deployment target.
4. **Bespoke components are explicit.** When a demo needs something Salesforce can't do out of the box, the component is named, registered, and tagged as a future LWC. No faking platform capability.
5. **LLM-friendly authoring.** The metadata shape is chosen so an LLM can read discovery notes and emit usable schema/seed/layout diffs.

See `docs/ROADMAP.md` for the three-phase migration plan.
