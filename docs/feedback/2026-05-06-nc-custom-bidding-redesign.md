# NC Custom Bidding — v4 Redesign (post-Adam-call, post-Matt-feedback)

**Date:** 2026-05-06
**Author:** Cirrius
**Trigger:** Adam Barhan walked his Cowork-built POC through Bobby + Jason on 2026-05-05. The customer wants the existing 6-screen Custom Bid flow restructured. Friday 10:30 review to confirm.
**Companion docs:** [`2026-05-05-nc-custom-bidding-current-state.md`](./2026-05-05-nc-custom-bidding-current-state.md) — what we ship today and the model it's built on.
**Source materials inspected:** Adam's three POC screenshots, the call transcript, and Doug's bid sheets 2026 (7 tabs: Options & Notes, 2021 E.CODE ELECTRIC, 2021 E.CODE GAS, BRYANT MULTI DUCTLESS R454B, BRYANT 1-1 DUCTLESS R454B, BRYANT VRF R-410, 2023 Mitsubishi Ductless).

> **Revisions from initial draft (Matt's feedback, 2026-05-06):**
> 1. **No new sObjects.** All bid metadata classifies onto existing `Product2`, persists into existing `Quote` + `QuoteLineItem`. Custom catalog objects dropped from the design.
> 2. **Markup is bid-level, not per-system.** Both Equipment Markup % and Labor Markup % live on the `Quote`, default-populated from the Builder Account, overridable per bid.
> 3. **Labor is at the bid (Quote) level, not per-system.** The Labor Hours catch-all line is a single `QuoteLineItem` on the parent `Quote`, classified `Bid_Role__c = 'Project Labor'`. **"Project" / "Project-Level" everywhere in this doc means the bid (Quote) as a whole — *not* the `PMT_Project__c` sObject.** See the Terminology section below.
> 4. **Account markup fields are defaults only.** No per-Builder pricing source-of-truth — just a default that pre-populates the Quote-level fields.
> 5. **Zero-system bids allowed.** No hard validation; the summary screen warns when no systems exist (retrofit-only / add-on-only bids are valid).
> 6. **VRF confirmed as a distinct Equipment Type** alongside Multi Head Ductless and 1:1 Ductless (web-confirmed: VRF uses centralized refrigerant distribution through branch boxes and supports heat-recovery; rarely cost-effective under 3,000 sq ft, but Bryant ships an R-410 line that Doug's sheet has its own tab for).

---

## 0. Terminology (read this first)

The word **"project"** is overloaded across this engagement. Pin it down:

| Phrase in this doc | Means | Does **not** mean |
|---|---|---|
| "project-level" / "per-project" | The bid (`Quote`) as a whole — opposite of "per-system" | `PMT_Project__c` |
| "Project-Level Options" (Screen 3 title — Adam's POC label) | The Screen 3 working area; persists as `QuoteLineItem` rows on the parent `Quote` with `Bid_System_Number__c = NULL` | A relationship to `PMT_Project__c` |
| `Bid_Role__c = 'Project Labor'` | A `QuoteLineItem` classification — this line is bid-level Labor (one row per Quote, holds the project labor hours) | Anything to do with `PMT_Project__c.Project_Labor__c` or similar |
| `Bid_Role__c = 'Project Option'` | A `QuoteLineItem` classification — this line is one of the bid-level options (gas piping, bath fan upgrade, permit, fan, tankless, bundled add-on) | Anything project-management |

Adam's screenshot uses the phrase "Project-Level Options" verbatim with the subhead *"Apply once across the project, not per system"* — that's his label and we keep it on the screen. But every persistence target in this doc is `Quote` + `QuoteLineItem`. `PMT_Project__c` is a downstream artifact created by the closed-won automation when an Opportunity wins, and is unaffected by this bid flow.

---

## 1. What changed and why

The current POC ships a 6-screen `CustomQuoteFlow` (Process → Primary → Secondary → Standards → Options → Review). Adam's stakeholders want that compressed into 3–4 screens, with the per-system configuration pulled out into its own screen so a single bid can carry many systems (8–10 on big custom homes) and project-level items live exactly once at the project level instead of per-system.

The hard constraints from the call (and Matt's follow-up):

- **No horizontal tabs.** Bobby flagged this on the call. Tabs are not a Screen Flow component.
- **All cascading dropdowns on one page.** Adam confirmed: select Fuel, Brand, Type — equipment list filters reactively without screen navigation.
- **Edit added systems.** Adam needs to revisit a system after adding it (a 9-system house is too big to start over).
- **Project-level options apply once at the bid level, never per-system.** Bath fans, gas piping, permits, tankless, bundled add-ons, *and* the Labor Hours line. (Bid-level here means the `Quote`, not `PMT_Project__c` — see §0.)
- **Builder-default markup.** Pulled from a hidden field on the Account, default only — the actual markup is on the bid.
- **Three pricing modes** must coexist: cost+markup (Equipment), parts + hours×rate × markup (Labor), and fixed all-in (Permits, gas piping, etc.). Markup never touches Fixed.
- **No new sObjects.** Classify on `Product2`, persist to `Quote` + `QuoteLineItem`.
- **Strict Salesforce Screen Flow.** No tabs, no modals, no row-action buttons, no behaviors that can't be wired declaratively.

---

## 2. Screen Flow capability check (what we use, what we don't)

Confirmed possible in 2026-era Screen Flow and used by this design:

| Capability | Used for |
|---|---|
| Reactive screens (Spring '23 GA) | Fuel/Brand/Type/Equipment cascade on the System Config subflow; live totals sidebar |
| Record Choice Set with reactive filters | All four cascading picklists — driven off `Product2` records filtered by classification fields |
| Section component with multi-column layout (Winter '23) | Two-column screen layout: working area left, "Bid Totals" sidebar right, on every screen |
| Datatable component, single-row select (Winter '23) + edit mode (Winter '24) | Systems list on Screen 2; Project-Level Options qty entry on Screen 3 |
| Subflows (long-supported) | "Configure HVAC System" sub-flow launched from main flow with optional system context |
| Decision elements + loop-back routing | "Add Another System" button returns the user to Screen 2 after the subflow finishes |
| Collection variables modified via Assignment | Holds in-progress QuoteLineItem records grouped by system |
| Component Visibility rules | Show/hide secondary equipment fields per Fuel; show "Branch Box" only when Mitsubishi multi-head selected |
| Display Text components with reactive merge fields | Live "Bid Totals" panel, running subtotals per screen |
| Formula resources | Bid math (markup multipliers, three-mode pricing rollups) |

What we are **not** using (because it isn't in stock Screen Flow):

- Tabs / tab containers (none exist as a flow component)
- Row-level action buttons inside Datatable that launch flows or modals (not in stock Datatable)
- Custom LWCs (everything in this design is declarative; LWCs are an explicit phase-2 escape valve, not used here)
- Auto-popup modals on row click (not a flow concept; we use selection-then-Edit-button instead)
- Inline-editable arbitrary fields outside of Datatable Edit mode or Repeater (we use the supported components only)

The Repeater component (Winter '25 GA) is a viable alternative for systems, but it renders all instances stacked on a single screen. With 8–10 systems and ~12 fields per system, that's a 100-row screen — unworkable. The Datatable + sub-flow pattern keeps the working surface compact.

---

## 3. The 4 screens (main flow)

Every screen uses a 2-column Section: the **left column** is the working area; the **right column** is the persistent "Bid Totals" sidebar (Equipment subtotal, Equipment markup, Labor subtotal, Labor markup, Fixed bundles, Grand Total — driven by reactive Display Text bound to Formula resources over the in-flight collections). The same sidebar appears on Screens 1–4 so the bid total is always visible.

### Screen 1 — Project Information

Single column. All inputs land on the parent Quote on Save.

- Builder (Lookup → Account, filtered to `Type = 'Builder'`) — *on change, fires a Get Records that pulls `Default_Equipment_Markup_Pct__c` and `Default_Labor_Markup_Pct__c` from the Account and assigns them to the Quote-level markup variables*
- Attention (Text → `Quote.Description__c` prefix or a custom Quote field — see §6)
- Address (Text — pulled from Account by default; overridable)
- Plan (Text → `Quote.Plan__c`)
- Job # (Text → `Quote.Job_Number__c`)
- Bid Date (Date → `Quote.Bid_Date__c`, default `TODAY()`)
- Sq Ft (Number → `Quote.Sq_Ft__c`)
- Estimator (Lookup → User → `Quote.OwnerId`, default `$User.Id`)
- Building Type (Picklist → `Quote.Building_Type__c`: Custom Single Family, Production Single Family, Multi-Family, Commercial)
- Internal Notes (Long Text → `Quote.Internal_Notes__c`)
- **Equipment Markup %** (Number, default = builder Equipment markup × 100, overridable)
- **Labor Markup %** (Number, default = builder Labor markup × 100, overridable)

The two markup fields appear at the top of the bid because they apply to the whole bid. Adam's POC put them per-system; per Matt, they belong at the bid level since labor (which they affect) is per-project anyway.

**Footer:** Cancel · Next.

### Screen 2 — HVAC Systems

**Working area:**

- Datatable (single-row selection enabled; row source = `vSystems` collection variable) with columns: System #, System Label, Location, Fuel, Brand, Type, Selected Equipment, Qty, System Subtotal. Initially empty.
- Three navigation actions on the screen footer:
  - **+ Add System** → navigates to the Configure HVAC System subflow with `inputSystemNumber = null`. Subflow returns the system's QuoteLineItem records; an Assignment element appends them to `vSystemLines` and `vSystems`; Decision routes back to Screen 2.
  - **Edit Selected** → enabled only when the Datatable's selected-rows output is non-empty. Navigates to the same subflow with `inputSystemNumber = selected.Bid_System_Number__c`. On return, an Assignment replaces the matching system's lines in `vSystemLines`.
  - **Remove Selected** → Decision element confirms, Assignment removes the system's lines from `vSystemLines` and removes the row from `vSystems`.
- Display Text below the table: "X systems configured · subtotal $Y" (reactive).
- No hard validation on count — zero systems is a legitimate retrofit/add-on-only bid (per Matt). The summary screen will warn if zero systems.

**Footer:** Back · Cancel · Next.

The "loop back to Screen 2" pattern is a Decision element after the subflow's exit point that always routes to Screen 2. This is the standard Screen Flow pattern for a "return to dashboard" feel.

### Screen 3 — Project-Level Options

**Working area:** six collapsible-section blocks, each backed by an Editable Datatable component pre-populated from `Product2` records filtered by `Project_Section__c`. The user enters Qty inline; Unit Price and Total are read-only computed columns. Each section's running total feeds the sidebar.

- **Gas Piping** (Fixed pricing) — Gas to Water Heater, Fireplace, Range, Dryer, Generator, BBQ, Outdoor Fireplace, Firepit, Earthquake Valve, Underground Gas Piping (per ft). Plus an "Add custom gas line" row action (the editable Datatable's stock Add Row capability since Spring '24).
- **Bath Fan Upgrades — ReVent → Panasonic** (Fixed pricing, computed as upgrade delta) — qty per upgrade path. Each catalog row's `UnitPrice` is precomputed as `Panasonic_price − ReVent_price`, so Total = qty × delta.
- **Permits, Insurance & Service** (Fixed; some per-house, some per-system count) — Insurance & Fuel, Warranty, Low Volt Permit & Wire, Seattle/King Co. Permits, Seattle Fee, Additional Permits, Wrap Insurance, Layout & Design, Delivery & Set-up, Commissioning, Blower Door Test, Duct Test, WH Fan Flow Hood Test, Quick Flash on All Penetrations, Cut out & Framing, Duct Sealing.
- **Fans / Venting / Misc** (Fixed) — DBX 1000 Dryer Box, 18×6 box Pass Through, ReVent fans, Panasonic fans, Broan ERV, Spot ERV, Combustion Air, MERV filters. Doug's Electric tab rows 56–72 are the seed source.
- **Tankless / HWT** (Cost+Markup for the units, Fixed for the venting) — Rinnai RUCS75i / RU180 / RU199 / RUR199 w/ recirc; Ruud PROH50/65/80 HP HWTs; HP HWT Venting Only (Fixed); Inlet/Outlet Venting + Drain Connection (Fixed).
- **Bundled Add-Ons** — drawn from Doug's "Options & Notes" tab. Examples (these are the ones I'd seed; Adam to confirm scope on Friday):
  - AC Ready with Linesets ($1,155)
  - Bryant 127ANA024–060 17 SEER Two Stage AC variants ($3,550–$5,005 / $4,705–$6,160)
  - Honeywell Two Zone Control System ($3,615)
  - Make Up Air w/ 8" inline fan ($1,340)
  - Crawl Ventilation — 2× Tjernlund fans ($1,170) / inline fan + ducting ($1,520)
  - "ALL COVER" Mini-Split Cover (Med $887, Large $1,037, Double Fan $1,387)
  - Temporary air-handler for dry-out ($975)
  - Propane Conversion Kit w/ Labor ($350)
- **Project Labor** (Labor pricing, bid-level per Matt — one `QuoteLineItem` on the parent Quote, *not* tied to any one system, and *not* tied to `PMT_Project__c`) — a single editable Datatable row:
  - Labor Hours · Qty (hours) · Unit (the labor rate, default $52) · Total (qty × unit, before bid-level Labor Markup)

Per Matt, the bid-wide Labor Hours line lives here as a single line on the Quote, not inside any one system. Per-system "supply" lines that happen to be labor-priced (HP Lineset & Condensate, MISC, Furnace PVC, Gas Pipe to Furnace) stay inside the system because their applicability is tied to the equipment selection (resolved in §10.8). All Labor-priced lines roll up into the same Labor bucket regardless of where they live; the Quote-level `Labor_Markup_Pct__c` applies uniformly across the rollup.

**Footer:** Back · Cancel · Next.

### Screen 4 — Review & Save

**Working area:** read-only summary, single screen.

- Project Information block (read-only echo of Screen 1)
- Systems Datatable (read-only) with columns: System #, Label, Location, Fuel, Brand, Type, Equipment, Qty, Equipment Subtotal, Labor Subtotal, System Total. **Warning banner if zero systems** ("This bid has no HVAC systems configured. Confirm this is a retrofit / add-on-only bid before saving.")
- Project-Level Options summary table grouped by section, filtered to Qty > 0
- Bid Totals breakdown (full pricing model rollup, same numbers as the sidebar)
- Notes for presenter (Long Text → `Quote.Description`)

**Footer:** Back · Cancel · **Save Bid** (creates the persisted records — see §6).

---

## 4. The "Configure HVAC System" subflow

A separate ScreenFlow with one screen. Input: optional `inputSystemNumber`. Output: a collection of QuoteLineItem records keyed to that system number, returned to the parent. The parent merges them into `vSystemLines`.

**Layout (left column working area, right column sidebar showing the system's running subtotal):**

- **System Header**
  - System # (auto-assigned from parent's count, displayed read-only)
  - System Label (Text — free-form, e.g. "Main Floor", "Bonus Room", "Pool House")
  - Furnace / Air-Handler Location (Picklist: Main floor mechanical, Upper floor mechanical, Lower floor mechanical, Garage, Closet, Attic, Outdoor)

- **Cascading Equipment Selection** (all reactive on the same screen)
  - Fuel Source (Picklist: Electric, Gas, Dual Fuel)
  - Equipment Brand (Picklist via Record Choice Set on `Product2`, filtered to brands available for the selected Fuel)
  - Equipment Type (Picklist via Record Choice Set on `Product2`, filtered to types for the selected Fuel + Brand)
  - Selected Equipment (Record Choice Set on `Product2`, filtered to rows matching all three selections above; displays SKU + description)
  - Qty (Number)

- **System Rules banner** — Display Text reactively summarizing what the cascade produced ("Equipment list filtered by Brand=Mitsubishi, Type=Multi Head Ductless, Fuel=Electric")

- **Supplies / Returns** (Editable Datatable)
  - Pre-seeded from `Product2` filtered by `Bid_Role__c = 'System Supply' AND (Equipment_Type__c = vType OR Equipment_Type__c = NULL) AND (Fuel__c = vFuel OR Fuel__c = NULL)`. So a Heat Pump system surfaces HP Lineset & Condensate; a Gas system surfaces Furnace PVC & Condensate + Gas Pipe to Furnace; both surface MISC.
  - Editable: Qty/Hrs column.
  - Read-only: Pricing Mode (Cost+MU / Labor / Fixed), Unit Price, Subtotal.

**Footer:** Cancel · Save System (writes to the parent's `vSystemLines` collection and returns).

**Component visibility rules** are how we model the IFTTT logic Adam called out — for example, when `Brand = Mitsubishi`, only Ductless Type values are selectable. We capture these as filters on the Record Choice Sets, not as imperative logic.

---

## 5. Reactive picklist wiring (the IFTTT layer)

The cascade is implemented entirely declaratively via four Record Choice Sets, each filtered against `Product2`.

**Custom fields to add to `Product2`** (no new sObject):

- `Brand__c` (Picklist: Bryant, Mitsubishi, Carrier, Daikin, Coleman, Rinnai, Ruud, ReVent, Panasonic, Honeywell, Ecobee, Google, RGF, Broan, Tjernlund, Shoemaker, …)
- `Fuel__c` (Picklist: Electric, Gas, Dual Fuel, NA)
- `Equipment_Type__c` (Picklist: Heat Pump + Air Handler, Furnace + AC, Multi Head Ductless, 1:1 Ductless, VRF, Strip Heat, Tankless, HP HWT, Thermostat, Filter, Bath Fan, ERV, Cover, Conversion Kit, …)
- `Pricing_Mode__c` (Picklist: Cost+Markup, Labor, Fixed)
- `Bid_Role__c` (Picklist: System Equipment, System Supply, Project Labor, Project Option) — drives which screen / which datatable a Product surfaces in
- `Project_Section__c` (Picklist: Gas Piping, Bath Fan Upgrade, Permits Insurance Service, Fans Venting Misc, Tankless HWT, Bundled Add-On — nullable; null when `Bid_Role__c ≠ 'Project Option'`)
- `Tonnage__c` (Number, nullable — used to display "(2 Ton)" in the equipment dropdown)
- `Internal_Cost__c` (Currency — Doug's sheet price; the markup engine multiplies this for Cost+Markup mode, or it's the unit price for Labor / Fixed mode)
- `Upgrade_From__c` (Lookup → Product2, nullable — for bath fan upgrades; lets the converter understand the "upgrade delta" pricing semantics. The `Internal_Cost__c` on the upgrade row is *already* the delta.)

`Product2` already has `IsActive`, `Name`, `ProductCode`, `Family`, `Description` — re-use those.

**Picklist 1 — Brand** filter: `IsActive = true AND Bid_Role__c = 'System Equipment' AND Fuel__c = {!Screen.fuel}` (collected as distinct Brand values)
**Picklist 2 — Type** filter: same + `AND Brand__c = {!Screen.brand}` (collected as distinct Equipment_Type__c values)
**Picklist 3 — Equipment** filter: same + `AND Equipment_Type__c = {!Screen.type}` (one row per matching Product2)

Three filters / one shared Record Choice Set with reactive filter inputs — Salesforce supports both shapes; the design assumes the Record Choice Set form.

**Why this is conversion-safe:** the picklists are defined as standard `recordChoiceSet` flow resources with field-driven filters. The converter from POC → SFDX maps these directly to `<choiceLookup>` flow elements in the `.flow-meta.xml`. No custom logic in the cascade.

---

## 6. Data model — what gets persisted

No new sObjects. Per Matt: classifications on `Product2`, working state in flow variables, persisted records on `Quote` + `QuoteLineItem`.

**On `Product2` (custom fields added):**
- See §5.

**On `Account` (Builder defaults — FLS hidden from non-admin profiles per Bobby's guidance):**
- `Default_Equipment_Markup_Pct__c` (Percent)
- `Default_Labor_Markup_Pct__c` (Percent)

**On `Quote` (custom fields added — bid-level pricing and project info):**
- `Equipment_Markup_Pct__c` (Percent — applied to the rollup of all lines with `Pricing_Mode__c = 'Cost+Markup'`)
- `Labor_Markup_Pct__c` (Percent — applied to the rollup of all lines with `Pricing_Mode__c = 'Labor'`)
- `Plan__c` (Text)
- `Job_Number__c` (Text)
- `Sq_Ft__c` (Number)
- `Building_Type__c` (Picklist)
- `Bid_Date__c` (Date)
- `Internal_Notes__c` (Long Text)
- `Equipment_Subtotal__c`, `Equipment_Markup_Amount__c`, `Labor_Subtotal__c`, `Labor_Markup_Amount__c`, `Fixed_Subtotal__c` (Currency, formula or rollup-summary aggregating QuoteLineItems by `Pricing_Mode__c`)
- `Quote_Type__c` already exists; the new flow stamps `'Custom - Itemized v4'` so we can tell v3 and v4 bids apart in reporting.

**On `QuoteLineItem` (custom fields added — system grouping and pricing classification):**
- `Bid_System_Number__c` (Number — 1, 2, 3…; null for project-level lines)
- `Bid_System_Label__c` (Text — denormalized "Main Floor" / "Pool House" etc.)
- `Bid_System_Location__c` (Picklist — denormalized)
- `Bid_System_Fuel__c` (Picklist — denormalized)
- `Bid_System_Brand__c` (Picklist — denormalized)
- `Bid_System_Type__c` (Picklist — denormalized)
- `Bid_Role__c` (Picklist — copied from Product2 at create time for easy filtering)
- `Pricing_Mode__c` (Picklist — copied from Product2 at create time, drives which markup bucket applies)
- `Project_Section__c` (Picklist — copied from Product2 at create time, null for system lines)

The denormalization onto every line means any list view, report, or rollup can group by system without traversing a join. Yes, it's redundant; for a flat-relational-model POC the redundancy is a feature.

**Existing model — what happens to `Quote_Process__c` / `Quote_Process_Line__c`:** **deprecated** for the v4 Custom flow. The whole point of moving classifications onto Product2 is that we no longer need a separate "process template" object — the catalog *is* Product2. Three options:
- **(a) Delete both objects.** Cleanest. Breaks any seed data or list views referencing them; we'd need to scrub.
- **(b) Mark `Active__c = false` on all `Quote_Process__c` rows and leave the schema in place.** Schema-cheap; clutters the explorer.
- **(c) Keep them as a v3 fossil for diff comparison during the Friday review, scrub after sign-off.**

Recommend (c) for this week, then (a) post-Friday.

---

## 7. Pricing model

Three modes coexist. The bid-level markups apply by mode.

- **Cost+Markup** — `Internal_Cost × (1 + Quote.Equipment_Markup_Pct/100)`. Used for system equipment and Tankless/HWT units.
- **Labor** — `(qty × Internal_Cost) × (1 + Quote.Labor_Markup_Pct/100)`. Used for HP Lineset & Condensate, MISC, Furnace PVC & Condensate, Gas Pipe to Furnace, and the project-level Labor Hours line ($52/hr until Kaylee delivers the real rate table — §10.1).
- **Fixed** — `qty × Internal_Cost`. Markup never applies. Used for all project-level options that aren't Tankless (gas piping, permits, fans, bath fan upgrades, bundled add-ons).

The mode comes from `Product2.Pricing_Mode__c` and is denormalized onto `QuoteLineItem.Pricing_Mode__c` at line creation. The bid-level rollup formula on Quote groups lines by mode and applies the right multiplier.

**Bath Fan Upgrade math** is fixed-mode, but the displayed unit *is the delta*: `Panasonic_price − ReVent_price` per fan, multiplied by qty. Each upgrade-path Product2 row carries `Project_Section__c = 'Bath Fan Upgrade'`, `Pricing_Mode__c = 'Fixed'`, `Upgrade_From__c` pointing at the ReVent SKU, and `Internal_Cost__c` *already set to the delta* (e.g., $95 for the RVSX50 → FV-0511VQ1 path). No runtime subtraction.

---

## 8. Builder default markup

When Builder is selected on Screen 1:

1. Get Records on `Account` filtered to that Id, returning `Default_Equipment_Markup_Pct__c` and `Default_Labor_Markup_Pct__c`.
2. Assignment element copies those values into the screen variables `vEquipMarkupPct` and `vLaborMarkupPct`, which back the markup inputs on Screen 1.
3. The user can override per-bid; the override never writes back to the Account.

The two markup fields on Account get FLS hidden from non-admin profiles via `FieldPermissions` rows on the existing personas in `seed.json`. Admins can edit; estimators consume the value but never see it on the Builder record page.

A future pass will add a real "Builder Markup" admin page; the field-on-Account approach is the Phase-1 shape Bobby recommended on the call.

---

## 9. Implementation plan

Phased so each step is independently verifiable and the demo always boots.

**Phase 1 — schema & seed (mechanical, no UI yet)**

1. Add classification fields to `Product2`: `Brand__c`, `Fuel__c`, `Equipment_Type__c`, `Pricing_Mode__c`, `Bid_Role__c`, `Project_Section__c`, `Tonnage__c`, `Internal_Cost__c`, `Upgrade_From__c`. Follow `docs/authoring/field.md` ripple matrix — that means `FieldPermissions` rows on every existing PermissionSet that has `Product2` read.
2. Add `Account.Default_Equipment_Markup_Pct__c` and `Account.Default_Labor_Markup_Pct__c` with `inlineHelpText` and FLS hidden on non-admin permsets.
3. Add custom fields to `Quote` (bid-level pricing + project info; see §6) and `QuoteLineItem` (system grouping fields; see §6). FieldPermissions on every persona that touches Quotes.
4. Backfill `Product2` seed with classification fields populated. Seed *new* Product2 rows where Doug's sheet has SKUs we haven't seeded yet — roughly 80–120 new rows split across:
   - System Equipment: Bryant Heat Pump + Air Handler 1.5–5T, Bryant Furnace + AC 2–5T, Bryant Multi Ductless multi-zone outdoor + indoor heads, Bryant 1:1 Ductless, Bryant VRF, Mitsubishi Multi Head, Mitsubishi 1:1, Mitsubishi 4-way / 1-way Cassette
   - System Supply: HP Lineset & Condensate, MISC, Furnace PVC & Condensate, Gas Pipe to Furnace, Supplies (count), Returns (count)
   - Project Labor: Labor Hours
   - Project Options (split by Project_Section__c): Gas Piping (10 lines), Bath Fan Upgrades (4–5 paths), Permits Insurance Service (~14 lines), Fans Venting Misc (~12 lines), Tankless HWT (~9 lines), Bundled Add-Ons (~12 lines per §10.4 confirmation)
5. Run the picklist consistency script (`scripts/check_picklist_consistency.py`) — surface any new picklist values to backfill into the workbook.
6. Seed 1–2 realistic `Quote` records (with QuoteLineItem children covering 2–3 systems plus project options) so the schema explorer renders something reasonable and the v4 flow has demo state to pick up from.

**Phase 2 — flow implementation**

The current `quote-flows.jsx` registers `CreateQuoteModal`, which dispatches by `Opportunity.Type` to `CustomQuoteFlow` (6 screens). The redesign replaces the `New Construction - Custom` branch.

7. Build a new component `CustomBidFlowV4` in `engagements/wesbobs/components/`. 4 screens for the parent flow + 1 screen for the subflow. Tag every screen and substantive logic block with `// @flow-screen:` and `// @flow-decision:` comments so the converter can map back to real Screen Flow nodes.
8. Author the flow in `engagements/wesbobs/flows/Custom_Bid_Flow_v4.json` per CONVENTIONS §4. Both: the JSX renders the demo, the JSON declares the flow shape so the converter can emit `.flow-meta.xml` later. The two stay in sync — the JSON is the source of truth for a real Screen Flow build, the JSX is only the visual mimic.
9. Author the subflow in `engagements/wesbobs/flows/Configure_HVAC_System.json`.
10. Wire the dispatcher: `New Construction - Custom` → `CustomBidFlowV4` instead of `CustomQuoteFlow`. Keep `CustomQuoteFlow` in the file for now, behind a feature flag, so we can A/B both during the Friday review.
11. After Friday sign-off, retire `Quote_Process__c` / `Quote_Process_Line__c` per §6 option (a) — strip from schema, scrub seed.

**Phase 3 — verification**

12. Round-trip a real bid: pick the equivalent of Doug's "2400 sqft Custom Single Family — Mitsubishi Multi Head Ductless — Electric" sample. Confirm Screen 1 → 2 → subflow → 2 → 3 → 4 produces a `Quote` with QuoteLineItems whose Grand Total cross-checks Doug's spreadsheet within rounding. Toggle Equipment Markup % on Screen 1 and confirm only Cost+Markup lines move; Fixed lines hold steady; Labor lines move with Labor Markup %.
13. Add 8 systems to one bid. Confirm the Datatable on Screen 2 doesn't visually break, edit-then-save preserves order, Remove cascades to the system's QLIs.
14. Test zero-system path: run the flow with no systems added, confirm Screen 4 shows the warning banner, save still succeeds, resulting Quote has only project-level QuoteLineItems.
15. Persona walk per `docs/authoring/README.md` step 8 — every persona that opens a v4 Quote sees the right fields and the markup defaults are hidden where they should be.
16. Update `docs/feedback/2026-05-04-process-feature-catalog.md` to retire the 6-screen flow from the catalog and replace it with the 4-screen flow.

**Phase 4 — closed-won routing (no change required)**

The Closed-Won automation (`automations/closed-won-project.jsx`) keys off `Opportunity.Type`, not the bid model. It will continue to fire for `New Construction - Custom` whichever flow produced the bid. No change.

---

## 10. Open questions for Adam / Vern / Doug

These came out of the transcript and the screenshots, and are not 100% resolvable from what we have. Surface on the Friday call.

**10.1 Labor rate.** Doug's sheet uses a baked-in $52/hr. Adam said on the call "feels super low… that can't be right" and indicated Kaylee/Shauna would produce a real rate table broken out by Brand (Bob's vs. WES) × Division (New Construction vs. Service vs. Install) × Role (blended). **Confirmed by Matt: run with $52 for now, swap later.** Stamp Product2.Internal_Cost__c on the Labor Hours SKU at $52 with a TODO comment in the seed.

**10.2 Builder markup defaults — RESOLVED.** Markup lives on the `Quote` (bid level); the Account fields are pure defaults. **Matt confirmed (2026-05-06): two separate inputs.** Final shape on Account: `Default_Equipment_Markup_Pct__c` and `Default_Labor_Markup_Pct__c`, both Percent, both FLS-hidden from non-admin profiles. The flow defaults the two Quote-level markup inputs from these two Account fields independently when a Builder is selected on Screen 1.

**10.3 "Type" on the System tabs.** Adam's screenshot's System Rules banner reads `Equipment list filtered by Brand=Mitsubishi, Type=Multi Head Ductless, Fuel=Electric`. The v3 `System_Type__c` picklist was {Heat Pump + Air Handler, Gas Furnace + AC, Ductless Multi-Split, Ductless 1:1, Retrofit Replacement}. Doug's sheet adds VRF (R-410) as its own catalog tab. **Confirmed via web search:** VRF is genuinely distinct from multi-head ductless (centralized refrigerant distribution via branch boxes, supports heat-recovery, larger scale). Treating it as its own Equipment Type. New picklist set: `{Heat Pump + Air Handler, Furnace + AC, Multi Head Ductless, 1:1 Ductless, VRF, Strip Heat, Retrofit Replacement}`.

**10.4 Bundled Add-Ons — confirm scope.** I've drafted a list (§3 Screen 3 → Bundled Add-Ons block) drawn from Doug's "Options & Notes" tab: AC Ready w/ Linesets, Bryant 127ANA AC variants (8 SKUs), Honeywell Two Zone Control, Make Up Air, Crawl Ventilation (2 paths), Mini-Split Covers (3 sizes), Temp Air-Handler, Propane Conversion Kit. **Adam to confirm on Friday — are these the right 12 bundled add-ons, or is there a different cut?** Per Matt: "representative" is sufficient for POC, doesn't have to be exhaustive.

**10.5 Zero-system bids.** **Confirmed by Matt: no hard validation.** Screen 4 will show a warning banner when zero systems exist; save still succeeds.

**10.6 Bid vs. Quote.** **Confirmed by Matt: persists to existing `Quote` + `QuoteLineItem` with classification fields. No new sObjects.** Closed-won automation continues to fire as today (it keys off `Opportunity.Type`). Existing reporting that reads from Quote keeps working.

**10.7 Production Bid Matrix.** This redesign is for `New Construction - Custom`. The 3-screen Production Bid Matrix flow (`ProductionQuoteFlow`) is unaffected and stays. Confirm with Adam on Friday — his POC was all for Custom, but the screenshots aren't explicit.

**10.8 Per-system supply lines that happen to be Labor-priced — RESOLVED.** **Matt confirmed (2026-05-06): these stay per-system.** HP Lineset & Condensate, MISC, Furnace PVC & Condensate, Gas Pipe to Furnace — all live inside the system config subflow, persisted as `QuoteLineItem` rows with `Bid_System_Number__c` populated. They carry `Pricing_Mode__c = 'Labor'` so they roll up into the same Labor bucket as the bid-level Labor Hours line, and the Quote-level `Labor_Markup_Pct__c` applies to all of them uniformly. Only the catch-all "Labor Hours" SKU sits at bid level (`Bid_System_Number__c = NULL`, `Bid_Role__c = 'Project Labor'`).

**10.9 "Fans / Venting / Misc" full list.** Screenshot 3 has this section collapsed. Inferring from Doug's sheet (rows 56–72 of the Electric tab): DBX 1000 Dryer Box, 18×6 box Pass Through, ReVent fans (4 SKUs), Panasonic fans (3 SKUs), Broan ERV (2), Panasonic Spot ERV, MERV-13 filters, MAU w/ 8" inline fan, Combustion Air. Per Matt POC = representative; flag for Adam to red-line on Friday if anything is missing.

**10.10 Address auto-population.** Screen 1 has Address as an editable Text field, but the Builder's address lives on the Account. Should the field default-pull from `Account.BillingAddress` and let the user override (most common — many bids are built per-house at builder-supplied addresses), or stay free-text only?

---

## 11. What lands on the Friday call

Walk through this doc top-to-bottom with Adam, Vern, Pat, Shauna. Confirm the open questions in §10. After approval:

- Phase 1 (schema + seed) starts that afternoon — pure mechanical work, ~half a day.
- Phase 2 (flow build) starts after Phase 1 is verified — ~1 day for both screens including the subflow.
- Phase 3 verification and persona walk — ~half a day.
- Phase 4: schema scrub of Quote_Process__c / Quote_Process_Line__c — small, can fold into Phase 3.
- Total: ~2 working days from approval to demo-ready. Production-Builder flow stays intact across the change.
