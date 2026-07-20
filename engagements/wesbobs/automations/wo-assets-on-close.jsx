// @apex-equivalent: AssetCreationService.createAssetsOnWOClose(Id workOrderId)
// @invoked-from: WorkOrder after-update (Status → Completed or Closed)
// C18/Q31/Q32: On WO close, find WOLIs with Status='Installed' and create Asset records
// on the lot/child Account. Back-office action — not a screen flow.
// Hierarchy: if Parent_WOLI__c chains exist (C1), top-level WOLI → primary Asset,
// child WOLIs → sub-assets (Asset.ParentId). Otherwise flat Assets + manual re-parent.
// Asset.WorkOrder_Id__c (custom hidden Lookup) traces the originating WO (Q32).
// Asset does NOT look up to the Opportunity (Q31).
(function () {

function usdAmt(v) { return '$' + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2 }); }

registerTrigger({
  name: 'WO_Close_CreateAssets',
  object: 'WorkOrder',
  when: 'afterUpdate',
  fields: ['Status'],
  description: 'On Work Order Status → Completed or Closed: find WorkOrderLineItems with Status = Installed and create Asset records on the lot/child Account. Supports bundle hierarchy via Parent_WOLI__c (C1 field). Asset.WorkOrder_Id__c traces the originating WO (hidden field). [C18/Q31/Q32/Q34]',
  triggers: "WO Status changes to 'Completed' or 'Closed'.",
  handler: ({ org, ev }) => {
    const cur  = ev.record || {};
    // Pass 3 fix: the org event payload carries `before` (not `previous`) —
    // the old `ev.previous` read was always {}, so the transition check never
    // saw the prior Status.
    const prev = ev.before || {};

    // Only fire on the transition INTO Completed or Closed
    if (!['Completed', 'Closed'].includes(cur.Status)) return;
    if (cur.Status === prev.Status) return;
    if (['Completed', 'Closed'].includes(prev.Status)) return; // Completed→Closed is not a fresh close

    const woId      = cur.Id;
    const accountId = cur.AccountId;
    if (!accountId) {
      console.info(`[WO_CloseAssets] WO ${woId} has no AccountId — skip.`);
      return;
    }

    // Pass 3 — idempotency guard: if Assets were already generated from this
    // WO (re-open → re-close, or a double-fired event), don't duplicate them.
    const priorAssets = (org.query('Asset', { where: { WorkOrder_Id__c: woId } }) || []);
    if (priorAssets.length) {
      console.info(`[WO_CloseAssets] WO ${woId} already has ${priorAssets.length} generated Asset(s) — skip.`);
      return;
    }

    // ── Find Installed WOLIs ─────────────────────────────────────────────────
    const installedWolis = (org.query
      ? org.query('WorkOrderLineItem', { where: { WorkOrderId: woId, Status: 'Installed' } })
      : (org.list ? org.list('WorkOrderLineItem', w => w.WorkOrderId === woId && w.Status === 'Installed') : [])
    ) || [];

    if (!installedWolis.length) {
      console.info(`[WO_CloseAssets] WO ${woId} has no Installed WOLIs — no Assets to create.`);
      return;
    }

    // ── T2-9: only asset-worthy lines become Assets ─────────────────────────
    // Source of truth is the WOLI's own Is_Asset__c (editable per line). When a
    // line predates the flag (legacy/seed WOLIs leave it undefined), fall back
    // to the product's Is_Asset__c so existing demos still mint Assets.
    const isAssetWorthy = (w) => {
      if (w.Is_Asset__c === true)  return true;
      if (w.Is_Asset__c === false) return false;
      if (!w.Product2Id) return false;
      try { return org.get('Product2', w.Product2Id)?.Is_Asset__c === true; }
      catch (_) { return false; }
    };
    const assetWolis = installedWolis.filter(isAssetWorthy);
    if (!assetWolis.length) {
      console.info(`[WO_CloseAssets] WO ${woId} has Installed WOLIs but none are asset-worthy (Is_Asset__c) — no Assets to create.`);
      return;
    }

    // ── Separate top-level (no Parent_WOLI__c) from child WOLIs ─────────────
    const parentWolis = assetWolis.filter(w => !w.Parent_WOLI__c);
    const childWolis  = assetWolis.filter(w =>  !!w.Parent_WOLI__c);

    const today = new Date().toISOString().slice(0, 10);

    // Map: woliId → assetId (for hierarchy wiring)
    const woliToAsset = {};
    let primaryAssetId = null;
    let created = 0;

    // ── Create Assets for parent WOLIs ───────────────────────────────────────
    for (const woli of parentWolis) {
      const prod = woli.Product2Id
        ? (() => { try { return org.get('Product2', woli.Product2Id); } catch(_) { return null; } })()
        : null;
      const assetName = prod?.Name || woli.Subject || `Equipment — ${cur.WorkOrderNumber || woId.slice(-6)}`;

      const asset = org.create('Asset', {
        Name:             assetName,
        AccountId:        accountId,
        Brand__c:         cur.Brand__c,   // required; inherits the WO's brand (Brand__c is required on the Work Order) (which itself comes from the Opportunity)
        Product2Id:       woli.Product2Id || null,
        InstallDate:      today,
        Status:           'Installed',
        OwnerId:          cur.OwnerId || null,
        SerialNumber:     woli.Serial_Number__c || null,   // T2-8: carry the per-unit serial onto the Asset
        WorkOrder_Id__c:  woId,    // C18/Q32: hidden lookup to originating WO
        // Asset does NOT look up to the Opportunity (Q31)
      });

      woliToAsset[woli.Id] = asset.Id;
      created++;

      // Set primary asset: first parent WOLI's Asset stamps the WO.AssetId
      if (!primaryAssetId) {
        primaryAssetId = asset.Id;
        try { org.update('WorkOrder', woId, { AssetId: asset.Id }); }
        catch (e) { console.warn('[WO_CloseAssets] Could not stamp WO.AssetId:', e); }
      }

      console.info(`[WO_CloseAssets] Created Asset "${assetName}" (${asset.Id}) from WOLI ${woli.Id}`);
    }

    // ── Create sub-Assets for child WOLIs ────────────────────────────────────
    // C18/Q2: if Parent_WOLI__c/Parent_Product__c bundles exist, child WOLIs
    // become sub-Assets linked via Asset.ParentId.
    for (const woli of childWolis) {
      const prod = woli.Product2Id
        ? (() => { try { return org.get('Product2', woli.Product2Id); } catch(_) { return null; } })()
        : null;
      const assetName = prod?.Name || woli.Subject || `Component — ${cur.WorkOrderNumber || woId.slice(-6)}`;
      const parentAssetId = woliToAsset[woli.Parent_WOLI__c] || null;

      org.create('Asset', {
        Name:            assetName,
        AccountId:       accountId,
        Brand__c:        cur.Brand__c,   // required; inherits the WO's brand (Brand__c is required on the Work Order)
        Product2Id:      woli.Product2Id || null,
        ParentId:        parentAssetId,          // sub-asset hierarchy
        InstallDate:     today,
        Status:          'Installed',
        OwnerId:         cur.OwnerId || null,
        SerialNumber:    woli.Serial_Number__c || null,   // T2-8: carry the per-unit serial onto the sub-Asset
        WorkOrder_Id__c: woId,
      });

      created++;
      console.info(`[WO_CloseAssets] Created sub-Asset "${assetName}" (parent WOLI: ${woli.Parent_WOLI__c})`);
    }

    // ── Surface toast to back-office user ────────────────────────────────────
    if (typeof pushToast === 'function' && created > 0) {
      pushToast({
        kind: 'success',
        msg:  `${created} Asset${created === 1 ? '' : 's'} created on lot account from Installed WOLIs. [C18]`,
      });
    }

    console.info(`[WO_CloseAssets] WO ${woId} → ${created} Assets created (${parentWolis.length} primary, ${childWolis.length} sub-assets).`);
  },
});

})();
