// @apex-equivalent: NotificationService.notifySADispatched(Id serviceAppointmentId)
// @invoked-from: ServiceAppointment after-update (Status → Dispatched)
//
// T8.L Item M — Notification feed-up. Emits a Notification__c row
// addressed to the Assigned Resource user when an SA flips into
// Dispatched. Honors the demo-menu visibility flag via the notify()
// helper exposed by app.jsx.

(function () {

function recipientForSA(sa) {
  // Resolve AssignedResource__c → ServiceResource → User.
  const srId = sa.AssignedResource__c;
  if (!srId) return null;
  const sr = ORG().get('ServiceResource', srId);
  if (!sr || !sr.RelatedRecordId) return null;
  return sr.RelatedRecordId;
}

function emitDispatched(sa) {
  const userId = recipientForSA(sa);
  if (!userId) return;
  if (typeof window === 'undefined' || typeof window.notify !== 'function') return;
  window.notify({
    Recipient__c:         userId,
    Title__c:             `Appointment Dispatched — ${sa.AppointmentNumber || sa.Id.slice(-6)}`,
    Body__c:              (sa.Subject || 'Service Appointment').slice(0, 160),
    Notification_Type__c: 'Service Appointment Dispatched',
    Target_Object__c:     'ServiceAppointment',
    Target_Record_Id__c:  sa.Id,
  });
}

registerTrigger({
  name:        'Notification_SA_Dispatched',
  object:      'ServiceAppointment',
  when:        'afterUpdate',
  description: "When SA Status transitions to 'Dispatched', notify the Assigned Resource user via the bell.",
  triggers:    "SA Status changes to Dispatched.",
  handler: ({ ev }) => {
    const cur = ev.record  || {};
    const prev = ev.previous || {};
    if (cur.Status !== 'Dispatched') return;
    if (prev.Status === 'Dispatched') return;
    emitDispatched(cur);
  },
});

})();
