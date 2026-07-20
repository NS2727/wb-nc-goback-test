# NC Custom Bidding v4 — Phase 1–3 Shipped

**Date:** 2026-05-07
**Author:** Cirrius
**Companion docs:**
- [`2026-05-06-nc-custom-bidding-redesign.md`](./2026-05-06-nc-custom-bidding-redesign.md) — design doc, decisions locked block
- [`2026-05-05-nc-custom-bidding-current-state.md`](./2026-05-05-nc-custom-bidding-current-state.md) — v3 (legacy) state, now historical

This is the build wrap-up. The 4-screen `CustomBidFlowV4` is on disk, schema + seed are in place, the legacy 6-screen `CustomQuoteFlow` is preserved behind a feature flag for the Friday A/B. Below: what shipped, the demo path, what was verified, what's still open, and how to flip between v3 and v4.

---

## What shipped

### Phase 1 — schema + seed (seedVersion 44)

**28 new fields across 5 sObjects.**

`Product2` — classification fields driving the cascade and pricing math:
- `Fuel__c` (Picklist: Electric / Gas / Dual Fuel / NA)
- `Equipment_Type__c` (15 values incl. VRF, Multi Head Ductless, 1:1 Ductless distinct)
- `Pricing_Mode__c` (Cost+Markup / Labor / Fixed) — the three-mode pricing
- `Bid_Role__c` (System Equipment / System Supply / Project Labor / Project Option) — drives where the row surfaces in the flow
- `Project_Section__c` (6 sections — Gas Piping / Bath Fan Upgrade / Permits Insurance Service / Fans Venting Misc / Tankless HWT / Bundled Add-On)
- `Tonnage__c`, `Upgrade_From__c` (Lookup → Product2 for upgrade-delta semantics)
- Existing `Manufacturer__c` picklist + 4 new values (Carrier, Coleman, Tjernlund, RGF)

`Account` — Builder default markup defaults:
- `Default_Equipment_Markup_Pct__c`, `Default_Labor_Markup_Pct__c` (Percent, FLS-hidden non-admin, layout-gated to `Type='Builder'`)

`Opportunity` — project envelope for NC Custom (gated to `recordTypes: ["NC_Custom"]`):
- `Plan__c`, `Job_Number__c`, `Sq_Ft__c`, `Building_Type__c`

`Quote` — bid-document fields:
- `Equipment_Markup_Pct__c`, `Labor_Markup_Pct__c` (snapshot — applied at flow-save into UnitPrice, not live formulas)
- `Bid_Date__c`, `Internal_Notes__c`
- New picklist value on `Quote_Type__c`: `'Custom - Itemized v4'`
- Legacy `Markup_Percent__c` left at 0 for v4 bids (preserves retail behavior)

`QuoteLineItem` — system grouping + cost anchor:
- `Internal_Cost__c` (cost basis, copied from Product2.Unit_Price__c at flow-save) — anchor for any future "edit markup" feature without forcing flow re-run
- `System_Number__c`, `System_Label__c`, `System_Location__c`, `System_Fuel__c`, `System_Manufacturer__c`, `System_Equipment_Type__c` (full denormalization per Matt's #3)
- `Bid_Role__c`, `Pricing_Mode__c`, `Project_Section__c` (copied from Product2 for downstream reporting)

**Seed adds.**

220 Product2 records (76 new from Doug's sheet + 125 backfilled with classifications). Coverage: Bryant Heat Pump 1.5–5T (Electric), Bryant Furnace + AC 2–5T (Gas), Bryant Multi/1:1 Ductless, **Bryant VRF (3 SKUs at 6/8/10 ton)**, **Mitsubishi Multi Head + 1:1 Ductless (8 SKUs)**, ReVent + Panasonic bath fans, 4 bath fan upgrade-delta rows with `Upgrade_From__c` set, 10 gas piping, 14 permits/insurance/service, 9 tankless/HWT, 13 bundled add-ons (AC Ready, Honeywell Two Zone, Make Up Air, Crawl Ventilation, Mini-Split Covers, Temp Air-Handler, Propane Conversion Kit, etc.), 7 system supply lines (HP Lineset, MISC, Furnace PVC, Gas Pipe to Furnace, Supplies/Returns counts), 1 catch-all Project Labor SKU at $52/hr.

4 Builder accounts stamped with default markup 70%/70% (KB Home, Lennar Seattle, D.R. Horton Pacific, Toll Brothers WA).

1 NC Custom Opportunity (`006000000000006` Toll Brothers — Sammamish Estate) with the new Plan/Job#/Sq Ft/Building Type populated.

1 demo Quote (`0Q0000000000005` — Custom Bid v4 Q-1004) with 24 QuoteLineItems across 3 systems plus project options. Subtotal = GrandTotal = $41,151.90.

6 FieldPermissions rows hiding the markup defaults from Standard User / Sales Rep / CSR.

### Phase 2 — flow component + dispatcher

**`manifest.json`** — `featureFlags.ncCustomBidV4: true`. Flip to `false` to fall back to the legacy 6-screen `CustomQuoteFlow`.

**`engagements/wesbobs/components/quote-flows.jsx`** — 1598 lines, 89KB. New additions:
- `v4UnitPrice`, `v4LineSubtotal`, `v4BidTotals` — single source of truth for the three-mode pricing math
- `BidTotalsSidebar` — persistent right-column widget showing live totals on every screen
- `CustomBidFlowV4` — orchestrator
- `Screen1ProjectInfo`, `Screen2Systems`, `ConfigHvacSystemSubflow`, `Screen3ProjectOptions`, `Screen4Review`
- `CreateQuoteModal` dispatcher updated with null-safe feature flag check (`!!(window.__POC__ && window.__POC__.manifest && window.__POC__.manifest.featureFlags && window.__POC__.manifest.featureFlags.ncCustomBidV4)`)
- Legacy `ProductionQuoteFlow` + `CustomQuoteFlow` + `CustomFlowLineTable` preserved unchanged

**`engagements/wesbobs/flows/Custom_Bid_Flow_v4.json`** — conversion-target metadata for the parent flow. Real Salesforce node vocabulary (`screen`, `assignment`, `decision`, `subflow`, `apexAction`). Pre-load Get Records elements for each Project_Section__c bucket. Apex action stub `CustomBidV4Service.saveBid` for the build phase.

**`engagements/wesbobs/flows/Configure_HVAC_System.json`** — subflow metadata. Reactive Record Choice Sets with formula filters drive the cascade (Fuel → Manufacturer → Equipment Type → Selected Equipment). Output `outputSystem` DTO returned to the parent.

### Phase 3 — verification

Programmatic walk-through against the seeded Toll Brothers bid:

| Check | Result |
|---|---|
| Sum of QLI TotalPrice = Quote.Subtotal | ✓ $41,151.90 = $41,151.90 |
| Cost+Markup mode at 70% applies | ✓ $15,788 → $26,839.60 (markup +$11,051.60) |
| Labor mode at 70% applies | ✓ $6,219 → $10,572.30 (markup +$4,353.30) |
| Fixed mode never marked up | ✓ $3,740 → $3,740.00 (markup $0) |
| System grouping integrity | ✓ System #1 / #2 / #3 fields denormalized correctly across all lines |
| All QLIs have `Internal_Cost__c` stamped | ✓ 24/24 |
| Markup defaults hidden from non-admin profiles | ✓ Standard User / Sales Rep / CSR all show HIDDEN |
| Account "Builder Bid Defaults" section gated `Type='Builder'` | ✓ |
| Quote layout v4 sections gated on `Quote_Type__c='Custom - Itemized v4'` | ✓ |
| Zero-system path warning banner | ✓ Screen4Review renders warning when `vSystems.length === 0` |
| 8+ system support | ✓ No hardcoded cap; `vSystems.map()` iterates any count |
| Cascade resets downstream picks on Fuel change | ✓ `setVSystemFuel` clears Manufacturer/Type/Equipment |
| Edit preserves systemNumber, deep-clones to prevent mutation | ✓ |
| Remove uses immutable filter, clears selection | ✓ |
| Save Bid stamps Quote_Type__c='Custom - Itemized v4' + Status='Draft' | ✓ |

---

## Demo walkthrough — what to click on Friday

1. Open `runtime/index.html?engagement=wesbobs` (or the configured demo URL).
2. Switch persona to **Sales Rep** (avatar menu — confirms FLS hide is working).
3. Navigate to Account → **Toll Brothers WA** — confirm the **Builder Bid Defaults** section is *not* visible (FLS hide for Sales Rep).
4. Switch persona to **System Administrator** — open Toll Brothers WA again — confirm the section IS visible with 70% / 70% defaults.
5. Open Opportunity → **Toll Brothers — Sammamish Estate (Custom Bid v4 demo)** — confirm the new "NC Custom Project Details" section shows Plan: Estate-8400, Job #: 2026-0142, Sq Ft: 8400, Building Type: Custom Single Family.
6. Click the **Quotes** related list — open `Q-1004` — confirm the v4 layout sections render: NC Bid Markups (v4) at 70%/70%, Internal Notes section visible, Quote_Type__c shows "Custom - Itemized v4", Status = Draft.
7. Open the QuoteLineItems related list — confirm 24 lines, denormalized System_* fields populated on each, Pricing_Mode__c shown per line.

To exercise the FLOW (not just the saved record):

8. From the Opp, click **Create Quote** → because the feature flag is on, V4 launches.
9. Screen 1: confirm Plan/Job#/Sq Ft auto-populate from Opp; Markup defaults are 70%/70% from Toll Brothers.
10. Screen 2: empty datatable. Click `+ Add System`. Subflow opens.
11. Subflow: Fuel = Electric → Manufacturer cascade shows Bryant + Mitsubishi (etc.). Pick Mitsubishi → Type narrows to Multi Head Ductless / 1:1 Ductless. Pick Multi Head Ductless → Selected Equipment shows the 5 MXZ outdoor SKUs.
12. Save System → return to Screen 2 with the new system in the table.
13. Add 1–2 more systems. Confirm Edit + Remove behave correctly.
14. Screen 3: scroll the 6 sections, set qty on a few rows, set Project Labor Hours.
15. Screen 4: review the totals breakdown, confirm the totals sidebar shows the same numbers as the body summary, click Save Bid.
16. Toast: "Custom Bid v4 saved as Draft. Click Sync to Opportunity on the Quote when ready."
17. Find the new Quote on the Opp's Quotes related list — click into it → click the **Sync to Opportunity** header action (existing T8.G/T8.I.I behavior) → Status flips green to Synced.

To A/B back to legacy: edit `engagements/wesbobs/manifest.json` → `featureFlags.ncCustomBidV4: false`. Reload. Same Create Quote action now launches the legacy 6-screen `CustomQuoteFlow` instead.

---

## Open questions still pending Adam answers

These are the §10 items from the redesign doc that didn't get resolved during the build — they don't block the demo but need answers for the production cutover:

- **§10.1 Labor rate** — $52/hr placeholder pending Kaylee's blended rate table (Brand × Division × Role)
- **§10.4 Bundled Add-Ons** — I seeded 13 from Doug's Options & Notes tab; Adam to red-line the list
- **§10.7 Production Bid Matrix** — confirm v4 doesn't change the Production flow (it shouldn't; we left ProductionQuoteFlow untouched)
- **§10.9 Fans / Venting / Misc** — full list confirmation
- **§10.10 Address auto-population** — confirm address pre-pull from `Account.Shipping*` is the right default behavior

---

## Known gaps / future work

1. **Apex stub.** Per CONVENTIONS §7, the v4 save flow declares `@apex-equivalent: CustomBidV4Service.saveBid` in the JSX header comment. The actual Apex class isn't authored — the JSX runtime simulates the save. Build phase task: emit the Apex skeleton from the comment + flow JSON.
2. **Field Tech FLS** — the markup defaults are hidden from Sales Rep / Standard User / CSR via FieldPermissions, but Field Tech has no FieldPermissions row (visible by default). In practice Field Tech doesn't have ObjectPermissions on Account, so they can't see the field anyway, but a defensive FLS hide would be cleaner.
3. **Quote_Process__c / Quote_Process_Line__c retirement** — kept in schema for v3/v4 A/B per Matt's #4. Future cleanup task once the legacy flow is fully retired.
4. **Cost on Product2 vs Internal_Cost on QuoteLineItem** — the existing `Product2.Unit_Price__c` semantically holds cost-pre-markup in the existing NC flows (the field's schema description says "list price" but the flows treat it as cost). Future tidy-up: rename `Product2.Unit_Price__c` semantically or add a parallel `Internal_Cost__c` if PricebookEntry isn't going to absorb the role.
5. **Mitsubishi Manufacturer__c data quality** — `Manufacturer__c` picklist has some seeded garbage values from earlier reconciliation passes ("50", "200", "Duct", etc.). The cascade filter `Bid_Role__c = 'System Equipment'` excludes those polluted rows, so they don't surface in the demo flow. But picklist hygiene should be cleaned up — flag for the picklist consistency check pass.

---

## Files touched (summary)

```
engagements/wesbobs/manifest.json                          (+ featureFlags + seedVersion bump)
engagements/wesbobs/schema.json                            (+ 28 fields, picklist value adds)
engagements/wesbobs/seed.json                              (+ 76 Product2 + 1 Opp + 1 Quote + 24 QLIs + 6 FieldPermissions; backfill on 125 Product2)
engagements/wesbobs/layouts/Account.json                   (+ Builder Bid Defaults section)
engagements/wesbobs/layouts/Opportunity.json               (+ NC Custom Project Details section)
engagements/wesbobs/layouts/Quote.json                     (+ Bid Date in Details, NC Bid Markups read-only section, Internal Notes section)
engagements/wesbobs/components/quote-flows.jsx             (+ V4 component + helpers + dispatcher feature-flag wire — net +900 lines)
engagements/wesbobs/flows/Custom_Bid_Flow_v4.json          NEW
engagements/wesbobs/flows/Configure_HVAC_System.json       NEW
docs/feedback/2026-05-06-nc-custom-bidding-redesign.md     (updated through the iteration)
docs/feedback/2026-05-07-picklist-consistency.md           AUTO (regenerated by scripts/check_picklist_consistency.py)
docs/feedback/2026-05-07-nc-custom-bidding-v4-shipped.md   THIS DOC
```
