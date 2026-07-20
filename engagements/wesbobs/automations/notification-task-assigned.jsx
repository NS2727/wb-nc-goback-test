// @apex-equivalent: NotificationService.notifyTaskAssigned(Id taskId)
// @invoked-from: Task after-insert
//
// Jun-13 — A lot of automations create Tasks (QC, scheduling, billing, etc.)
// but the bell never moved. Generate a Notification for the assignee whenever a
// Task is created & assigned, so the bell reflects work landing on someone.
// Per-user visibility + the "Show All Notifications" Demo Control are handled by
// the notification layer (window.notify + the bell's recipient filter).

(function () {

function emit(task) {
  if (typeof window === 'undefined' || typeof window.notify !== 'function') return;
  // Queue (Group) owners are skipped — the bell is per-user, so a queue Id
  // wouldn't increment any one person's count. User assignees get the notice.
  if (task.OwnerType__c === 'Group') return;
  const recipientId = task.OwnerId || null;
  if (!recipientId) return;
  const due = task.ActivityDate ? ' · due ' + String(task.ActivityDate).slice(0, 10) : '';
  window.notify({
    Recipient__c:         recipientId,
    Title__c:             'New Task: ' + (task.Subject || '(no subject)'),
    Body__c:              (task.Description ? String(task.Description).slice(0, 140) : 'A task has been assigned to you.') + due,
    Notification_Type__c: 'Task Assigned',
    Target_Object__c:     'Task',
    Target_Record_Id__c:  task.Id,
  });
}

registerTrigger({
  name:        'Notification_Task_Assigned',
  object:      'Task',
  when:        'afterInsert',
  description: 'When a Task is created, notify its assignee (User owner) so the bell reflects new work. Queue-owned tasks are skipped (the bell is per-user). [Jun-13]',
  triggers:    'Task insert.',
  handler: ({ ev }) => { emit(ev.record || {}); },
});

})();
