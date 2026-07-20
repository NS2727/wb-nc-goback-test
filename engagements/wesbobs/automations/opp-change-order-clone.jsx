/**
 * NC Change Order clone (R2-19, WES/Bob's).
 *
 * Registers window.__ncCreateChangeOrder(oppId): deep-clones a Closed-Won NC
 * Opportunity + its floor-plan family into a NEW opportunity for a post-signature
 * change order, then returns the new opp Id.
 *
 *   - Opportunity TYPE is set to "Change Order" (CC-5, Bobby 2026-07-08) so the clone is
 *     identifiable as a change order. The RECORD TYPE is preserved (NC_Production/NC_Custom);
 *     layout is RecordType-driven (CC-6), so setting Type does not disturb the NC layout.
 *   - New opp StageName reset to the first stage ('New'); Parent_Opportunity__c = source.
 *   - Deep-copies the OFP family: Opportunity_Floor_Plan__c + Opp_FP_System__c
 *     (+ Opp_FP_System_Option__c) + Opp_FP_Project_Option__c.
 *   - Files / ContentDocuments are NOT copied (would drag the old signed contracts in).
 *   - On the new opp's Closed Won, closed-won-project.jsx spawns a fresh Project
 *     (one Opportunity = one Project).
 *
 * Not a trigger — just registers the helper the "Change Order" header action calls.
 */
(function () {
  // System/audit fields never copied when cloning a record (OwnerId is intentionally
  // kept so the change order inherits the source owner).
  var SYS_SKIP = { Id: 1, CreatedDate: 1, CreatedById: 1, LastModifiedDate: 1, LastModifiedById: 1, SystemModstamp: 1 };

  function _copy(rec, overrides) {
    var out = {};
    Object.keys(rec || {}).forEach(function (k) { if (!SYS_SKIP[k]) out[k] = rec[k]; });
    return Object.assign(out, overrides || {});
  }

  function _cloneOfpFamily(org, srcOfp, newOppId) {
    var newOfp = org.create('Opportunity_Floor_Plan__c', _copy(srcOfp, {
      Opportunity__c: newOppId,
      PMT_Project__c: null,   // the change order gets its own Project on its Closed Won
    }));
    (org.list('Opp_FP_System__c', function (s) { return s.Opportunity_Floor_Plan__c === srcOfp.Id; }) || []).forEach(function (sys) {
      var newSys = org.create('Opp_FP_System__c', _copy(sys, { Opportunity_Floor_Plan__c: newOfp.Id }));
      (org.list('Opp_FP_System_Option__c', function (o) { return o.Opp_FP_System__c === sys.Id; }) || []).forEach(function (so) {
        org.create('Opp_FP_System_Option__c', _copy(so, { Opp_FP_System__c: newSys.Id, Opportunity_Floor_Plan__c: newOfp.Id }));
      });
    });
    (org.list('Opp_FP_Project_Option__c', function (p) { return p.Opportunity_Floor_Plan__c === srcOfp.Id; }) || []).forEach(function (plo) {
      org.create('Opp_FP_Project_Option__c', _copy(plo, { Opportunity_Floor_Plan__c: newOfp.Id }));
    });
    return newOfp.Id;
  }

  window.__ncCreateChangeOrder = function (oppId) {
    var org = window.__POC__ && window.__POC__.org;
    if (!org || !oppId) return null;
    var src = null; try { src = org.get('Opportunity', oppId); } catch (_) {}
    if (!src) return null;

    // New change-order opportunity — Type set to "Change Order" (CC-5); record type
    // preserved (copied from src); stage reset; parent linked; closed-won provenance
    // cleared so it reads as a fresh open opp. Files NOT copied.
    var newOpp = org.create('Opportunity', _copy(src, {
      Name: (src.Name || 'Opportunity') + ' — Change Order',
      Type: 'Change Order',
      StageName: 'New',
      Parent_Opportunity__c: src.Id,
      Project__c: null,
      SyncedQuoteId: null,
    }));

    var ofps = org.list('Opportunity_Floor_Plan__c', function (o) { return o.Opportunity__c === src.Id; }) || [];
    ofps.forEach(function (o) { _cloneOfpFamily(org, o, newOpp.Id); });

    if (typeof window.pushToast === 'function') {
      window.pushToast({ kind: 'success', msg: 'Change order created: ' + newOpp.Name + ' — ' + ofps.length + ' floor plan' + (ofps.length === 1 ? '' : 's') + ' copied' });
    }
    return newOpp.Id;
  };
})();
