// @apex-equivalent: NotificationService.notifySACompleted(Id serviceAppointmentId)
// @invoked-from: ServiceAppointment after-update (Status → Completed)
//
// T8.L Item M — Notify the parent Work Order's Owner (typically the
// CSR or sales rep) when a Service Appointment is marked Completed
// from the field.

(function () {

function emitCompleted(sa) {
  if (typeof window === 'undefined' || typeof window.notify !== 'function') return;
  const wo = sa.WorkOrderId ? ORG().get('WorkOrder', sa.WorkOrderId) : null;
  const recipientId = wo && wo.OwnerId ? wo.OwnerId : null;
  if (!recipientId) return;
  window.notify({
    Recipient__c:         recipientId,
    Title__c:             `Appointment Completed — ${sa.AppointmentNumber || sa.Id.slice(-6)}`,
    Body__c:              (sa.Subject || 'Service Appointment') + ' marked complete by the tech.',
    Notification_Type__c: 'Service Appointment Completed',
    Target_Object__c:     'ServiceAppointment',
    Target_Record_Id__c:  sa.Id,
  });
}

registerTrigger({
  name:        'Notification_SA_Completed',
  object:      'ServiceAppointment',
  when:        'afterUpdate',
  description: "When an SA flips to Completed, notify the parent Work Order's Owner.",
  triggers:    "SA Status changes to Completed.",
  handler: ({ ev }) => {
    const cur  = ev.record  || {};
    const prev = ev.previous || {};
    if (cur.Status !== 'Completed') return;
    if (prev.Status === 'Completed') return;
    emitCompleted(cur);
  },
});

})();
