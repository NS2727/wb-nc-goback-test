// @apex-equivalent: GoBackApprovalService.stampApprovalDate(Id workOrderId)
// @invoked-from: WorkOrder after-update (Approved__c changes)
/**
 * Go-Back approval stamp (2026-07-17 process meeting decision:
 * "automate the approval date entry upon checkbox selection"; extended per Nick
 * 2026-07-18 to also record who approved).
 *
 * When a chargeable go-back WorkOrder's Approved__c is checked, stamp
 * Approval_Date__c with today's date AND Approved_By__c with the current user
 * (whoever ticked the box); when it is unchecked, clear both. Each is written
 * only when empty, so a manual override (crediting another user) is preserved.
 * The builder's authorizing contact is a separate optional field
 * (Builder_Approver__c), since one lookup cannot be both a User and a Contact.
 * Scoped to the NC_Chargeable_GoBack record type so it never touches install/
 * service WOs.
 *
 * The afterUpdate fields filter is ['Approved__c'], so the Approval_Date__c /
 * Approved_By__c writes this handler performs do not re-fire it.
 */

const GO_BACK_RT = '012000000000017';

registerTrigger({
  name: 'GoBack_Approval_Date_Stamp',
  object: 'WorkOrder',
  when: 'afterUpdate',
  fields: ['Approved__c'],
  description: 'When Approved__c is checked on a chargeable go-back, auto-stamps Approval_Date__c (today) and Approved_By__c (the current user who recorded it); clears both when unchecked. Approved_By__c stays editable so another user can be credited.',
  triggers: 'Approved__c changes on a WorkOrder.',
  handler: ({ org, ev }) => {
    const wo = ev.record || {};
    if (wo.RecordTypeId !== GO_BACK_RT) return;
    const approved = wo.Approved__c === true;
    const patch = {};
    if (approved) {
      // Stamp date + recording user, only when empty so a manual override is kept.
      if (!wo.Approval_Date__c) patch.Approval_Date__c = new Date().toISOString().slice(0, 10);
      if (!wo.Approved_By__c) {
        const uid = (org && typeof org.getActiveUserId === 'function') ? org.getActiveUserId() : null;
        if (uid) patch.Approved_By__c = uid;
      }
    } else {
      // Unchecked: clear both auto-stamped fields.
      if (wo.Approval_Date__c) patch.Approval_Date__c = null;
      if (wo.Approved_By__c)   patch.Approved_By__c = null;
    }
    if (Object.keys(patch).length) org.update('WorkOrder', wo.Id, patch);
  },
});
