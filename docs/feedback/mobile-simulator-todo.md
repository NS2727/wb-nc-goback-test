# Mobile SFS Simulator — TODO + Future-Build Notes

Created in **T8.L round 7** as the central log for everything the mobile FSL simulator deliberately stubs, defers, or leaves as a no-op. The intent is a single discoverable place where a future author can pick the next layer off without spelunking through component code for stray `// TODO:` comments.

Each section is grouped by surface. When you complete one, move the entry to the bottom of the file under "## Completed" with the round identifier that landed it.

---

## Schedule home (mobile)

- **Map preview.** Static placeholder image only — no Google Maps integration. Future: interactive map with the appointment pin + current-location dot.
- **Live date.** "Thursday, Apr 30" is computed from the seeded appointment's date, not the system clock. Future: align with the dispatch console's simulated-clock concept (when one exists).
- **Multi-day view.** The home only shows today's appointments. Real FSL Mobile groups by day and supports scroll-to-tomorrow. Future round.
- **Calendar icon (top-right).** No-op for round 7. Real FSL: opens an inline calendar to navigate days. Future round.
- **"You have N Service Appointments" count.** Only counts appointments with `SchedStartTime` today AND assigned to the active user's ServiceResource. Future: also count "Available" buckets the dispatcher has tagged the tech for.

## Work Order record (mobile)

- **Tab bar — Overview, Work Plans, Details, Related.** Only Overview is built in round 7. The other three tabs render an empty state with the tab name. 
  - *Work Plans* — Future: render WorkStep records grouped by Work Plan, with status toggles. Real FSL: drives the technician's step-by-step checklist.
  - *Details* — Future: full WorkOrder field list (every field on the desktop layout, mobile-laid-out).
  - *Related* — Future: Files, Notes, Attachments, ContentDocumentLink, FeedItem (Chatter on the WO).
- **Service Report card.** Static — shows the technician name + a placeholder PDF thumbnail. Future: generate a real PDF preview from the actual completed-WO data, with tap-to-download. Tied to the existing `PdfPreviewModal` component.
- **Map preview on the SA block.** Same as Schedule home — static placeholder. Future: interactive.
- **"Get Driving Directions" link.** No-op for round 7. Future: open external maps app with the WO address as destination. Mobile native would deep-link; POC can open a new browser tab.
- **Email link.** No-op for round 7. Future: open the device's mail composer pre-filled with the contact's email.
- **WOLI progress circle.** Computed from `(completed WOLIs) / (total WOLIs) * 100%`. No animation in round 7. Future: animate on update.
- **WOLI row kebab menu — per-WOLI actions.** Only "Update Status" is wired in round 7 (invokes the single-line MobileUpdateWoliFlow variant). Future: Add Notes, Add Photo, Open Detail, etc.
- **Service Appointment count label "1/2".** Only the first SA is shown; the `/N` is computed but no swiper exists. Future: swipeable SA carousel when a WO has multiple SAs.

## Actions drawer (mobile)

- **Create a Quote action.** Wires to existing `CreateQuoteModal` from `quote-flows.jsx`, mobile-wrapped. The mobile wrapper just opens the desktop modal inside the phone shell; the modal is not actually re-shaped for mobile in round 7. Future: full mobile-native Create Quote screens.
- **View Detail (Work Order section).** Scrolls to top of the WO record screen. No real "detail mode" exists yet in round 7. Future: when the Details tab is built, "View Detail" jumps to it.
- **Open in Salesforce.** Flips viewport to desktop and navigates to the WO record page. Round 7 build is correct; flag here only to remind future authors not to refactor it away when restructuring routing.
- **View Detail (Service Appointment section).** No-op for round 7. Future: open a mobile SA detail screen.

## Service Appointment mobile actions

- **En Route.** Stamps `ServiceAppointment.En_Route_Start__c = NOW()` and `Status = "En Route"`. Round 7 OK. Future: also send a notification to the customer ("Your tech is on the way" — real FSL has the SFS_En_Route flow auto-emit a customer-facing SMS).
- **Check In.** Stamps `ServiceAppointment.Check_In_Time__c = NOW()` and `Status = "In Progress"`. Round 7 OK. Future: pre-fill `ActualStartTime`.
- **Check Out.** Stamps `ServiceAppointment.Check_Out_Time__c = NOW()` and `Status = "Completed"`. **Technician Notes prompt deferred to round 8 per Matt round-7 Q4.** Future: prompt for `Technician_Notes__c` on the WO before status flip; matches the ACCL `SFS_Mobile_Check_Out` flow.
- **Sequential gating.** Round 7 enforces En Route → Check In → Check Out ordering at the button-enabled level (only the next valid action is enabled). Future: real FSL also enforces this at the SA status-flow validation rule; mirror that when the validation-rule engine lands.

## Inventory tab (mobile bottom-nav)

- **"On my van" view.** Round 7 shows **the regional warehouse's PIs** (not the tech's van) because vans / mobile-locations are deferred. The header label reads "Warehouse Stock" in round 7. Future: when vans are activated, the label flips to "On My Van" and the data source switches to the active user's mobile Location.
- **PIT history per PI.** Round 7: tap a PI row → see its recent transactions. Future: filter by date range, transaction type. Bulk export.
- **Manual adjust quantity.** No-op for round 7. Future: long-press a PI row to open an Adjustment input — creates a `ProductItemTransaction` with `TransactionType = Adjusted`.
- **Restock request (ProductTransfer / ProductRequest).** Deferred entirely from round 7. Future round: tap-and-hold a PI under threshold to request restock from the warehouse; spawns a ProductTransfer.
- **Search/filter.** No-op for round 7. Future: text search by product name, filter by family.

## Notifications tab (mobile bottom-nav)

- Round 7 reuses the same Notification__c store as the desktop bell. Mobile-laid-out as a full-screen list with bigger tap targets.
- **Pull-to-refresh.** No-op for round 7. Mobile shell has no gesture support yet. Future round: when MobileShell adds gesture support, wire pull-to-refresh to re-query Notification__c.
- **Notification-type filtering.** No filter dropdown in round 7. Future: tabs at the top (All / Unread / Change Orders / etc.).

## Profile tab (mobile bottom-nav)

- **Switch User.** Mirrors desktop avatar menu's UserPicker. Round 7 OK.
- **Settings / Logout.** No-op for round 7. Future: log-out flip to a "demo locked" screen, settings → notification preferences (when Item M's per-user preferences land).
- **Active timesheet card.** No-op for round 7. Future: show the running TimeSheet/TimeSheetEntry from `SFS_Mobile_Timesheet_Expense` flow.

## Mobile Shell primitive

- **Status bar — fixed time "12:39".** Matches the screenshot for demo stability. Future: option to show live clock under a `liveClock` prop.
- **Status bar — signal/wifi/battery glyphs.** Static. No connection-state simulation. Future: add a "low battery / no signal" demo mode for FSL offline-mode demos.
- **Pull-to-refresh.** Not built. Future capability — coordinate with mobile bottom-nav usage.
- **Native-style modal sheets.** Round 7 uses standard React modals lifted into the phone outline. Future: a `MobileSheet` primitive that slides up from the bottom with rubber-band scroll behavior (matches iOS sheet semantics).
- **Swipeable tabs.** Round 7 tabs are tap-only. Future: horizontal swipe between Schedule/Inventory/Notifications/Profile.
- **Sidebar drawer.** Not built. Future: hamburger or swipe-from-left drawer for "less common" actions.
- **Safe-area padding.** Round 7 uses a fixed 24px bottom inset to mimic an iPhone home-indicator gutter. Future: detect actual device safe-area-inset CSS variables when running in a real mobile browser.

## Viewport infrastructure

- **Tablet viewport.** Not modeled in round 7. The `viewport` enum has just `desktop | mobile`. Future: add `tablet` for the iPad-driven sales walkthrough Adam mentioned (T8.K round-6 §415).
- **Kiosk viewport.** Not modeled. Future: a self-service kiosk form factor for retail-front desktops (if WES/Bob's adds front-counter selfserve).
- **Per-viewport theming.** Round 7 mobile uses the SFS-orange color palette. Future passes may need to support different mobile palettes per engagement.

## Inventory — van locations (deferred from round 7)

When this section activates, do the following in one commit:

1. Restore the seed records `LOC-003 — Van 14 (Will Saleh)` and `LOC-004 — Van 22 (<Tech>)` with `LocationType = Van`, `IsMobile = true`, `IsInventoryLocation = true`, and `Service_Resource__c → corresponding ServiceResource`.
2. Seed PI rows at each van with QuantityOnHand 1–3 per Equipment Product2.
3. Remove the `[T8.L deferred]` tags from `Location.IsMobile` and `Location.Service_Resource__c` descriptions in `schema.json`.
4. Update Item J's automation (`woli-status-consumed.jsx`) to resolve the consuming Location as "the active user's van" instead of "the regional warehouse." Keep the warehouse fallback for users without a van.
5. Update the Inventory tab label in `FieldServiceMobileApp.jsx` from "Warehouse Stock" to "On My Van."
6. Add a verification step: complete a WOLI on mobile → check that PI on the tech's van is decremented (not the warehouse).

## Change Order — paths deliberately not modeled

- **THR Damages & Discount path** (Path 4 of THR). Not modeled in round 7. Future: when WES/Bob's defines damage/discount semantics and a Damage/Discount PriceBookEntry seeding strategy.
- **THR Decrease-Scope Reduce path** (Path 2 partial — Reduce sub-branch). Not modeled in round 7 — only Decrease-Scope Remove. Future: when reducing-vs-removing distinction becomes a real Bob's workflow.
- **Running-User-Profile gating** on all paths. Round 7 opens all paths to any logged-in user. Future: when WES/Bob's profile model is finalized, mirror the THR pattern of profile-based path gating.
- **CSR queue resolution** for Notifications. Round 7 hard-codes recipient = Ken Bell. Future: queue model + queue-membership-based recipient.
- **"New Quote Needed = Yes" branch — full automation.** Round 7 surfaces guidance only ("use the standard quote process on the cloned Opp"). Future: full automation from cloned Opp → quote → close-won → new WO → schedule.

---

## Completed

### T8.L round 7 — landed

- **MobileShell primitive** (`runtime/mobile-shell.jsx`): device frame, status bar with fixed time, body slot, bottom-nav slot, home-indicator pill. Engagement-agnostic.
- **Viewport store + hydration**: `viewport` enum (`desktop | mobile`) persisted via `?mobile=1` URL param + `localStorage['poccloud.viewport']`. Synchronous boot helper in `runtime/index.html` sets `body.vp-mobile` before React's first paint.
- **Viewport toggle in GlobalHeader**: laptop/phone icon button in the right cluster.
- **Hide-desktop-chrome CSS rules** (in `runtime/index.html`): launcher, app badge, omnisearch, help icon, ConsoleNav, right Activities rail all hide via `body.vp-mobile` selectors.
- **FieldServiceMobileApp** (`engagements/wesbobs/components/FieldServiceMobileApp.jsx`): Schedule home (orange band, static map placeholder, today's SAs), WO record screen (Overview wired; Work Plans / Details / Related render empty-state placeholders), Actions drawer with 6 WO actions + 4 SA actions, Inventory tab (Warehouse Stock — vans deferred), Notifications tab, Profile tab.
- **MobileUpdateWoliFlow**: loop-screen pattern mirroring `SFS_Mobile_Update_WOLI` flow metadata. Triggers inventory consumption on Completed status.
- **MobileChangeOrderRequest**: single-screen text-entry form. Flips `WorkOrder.Change_Order_Needed__c` + `Change_Order_Info__c`, emits Notification__c to Ken Bell (configured via `manifest.notificationDefaults.changeOrderRecipientId`).
- **SA mobile actions En Route / Check In / Check Out** with timestamp stamping (`En_Route_Start__c`, `Check_In_Time__c`, `Check_Out_Time__c`).
- **Notification bell** + dropdown panel in GlobalHeader. Demo-menu visibility flag (Regular / Allow Self-Notification / Show All Notifications) in AvatarMenu.
- **Inventory model**: Location, ProductItem, ProductConsumed, ProductItemTransaction objects (standard SFS with `Restrict` delete-constraints), seeded with 2 warehouses + 164 ProductItems for Equipment products.
- **Inventory consumption automation** (`woli-status-consumed.jsx`): WOLI Status → Completed creates ProductConsumed + PIT and decrements ProductItem.QuantityOnHand. Idempotent.
- **Notification feed-up**: SA Dispatched, SA Completed, WO Completed automations emit Notification__c rows.
- **Desktop ChangeOrderDesktopFlow**: three paths (Substitute / Increase Scope / Decrease Scope-Remove) wired to a "Change Order" header action on WO record pages.
- **ProductRequired (planned demand)**: standard SFS object, seeded on 3 demo WOs, surfaced as related list.

### Still no-op'd in T8.L (call out during demo if asked)

- Schedule home: map preview, calendar icon, multi-day view
- WO record: Work Plans / Details / Related tabs (placeholder empty-state)
- WO record: Service Report PDF preview (static thumbnail), Get Driving Directions, Email link
- Actions drawer: Add WOLI, Create a Quote, SA View Detail (3 of 10 still placeholders)
- SA actions: Check Out → Technician Notes prompt deferred to round 8
- Inventory tab: still "Warehouse Stock" (vans deferred — `Location.IsMobile` field present but no van seeds)
- Inventory tab: manual adjust quantity, restock request, search/filter
- Notifications tab: pull-to-refresh, type-filter tabs
- Profile tab: settings, logout, active timesheet card
- MobileShell: live clock, gesture support, native modal sheets, swipeable tabs, sidebar drawer
- Viewport: tablet and kiosk variants
- Change Order: Damages/Discount path, Decrease-Reduce path, Running-User-Profile gating, full "New Quote Needed = Yes" automation (round 7 surfaces guidance only)
