// @apex-equivalent: NotificationService.notifyWOCompleted(Id workOrderId)
// @invoked-from: WorkOrder after-update (Status → Completed)
//
// T8.L Item M — Notify the WO Owner when the Work Order itself flips to
// Completed (typically after the last SA + last WOLI close).

(function () {

function emitCompleted(wo) {
  if (typeof window === 'undefined' || typeof window.notify !== 'function') return;
  const recipientId = wo.OwnerId || null;
  if (!recipientId) return;
  window.notify({
    Recipient__c:         recipientId,
    Title__c:             `Work Order Completed — WO ${wo.WorkOrderNumber || wo.Id.slice(-8)}`,
    Body__c:              (wo.Subject || 'Work Order') + ' marked complete.',
    Notification_Type__c: 'Work Order Completed',
    Target_Object__c:     'WorkOrder',
    Target_Record_Id__c:  wo.Id,
  });
}

registerTrigger({
  name:        'Notification_WO_Completed',
  object:      'WorkOrder',
  when:        'afterUpdate',
  description: "When a Work Order Status flips to Completed, notify the Owner.",
  triggers:    "WO Status changes to Completed.",
  handler: ({ ev }) => {
    const cur  = ev.record  || {};
    const prev = ev.previous || {};
    if (cur.Status !== 'Completed') return;
    if (prev.Status === 'Completed') return;
    emitCompleted(cur);
  },
});

})();
