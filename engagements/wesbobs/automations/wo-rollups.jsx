/**
 * WorkOrder rollup automations (WES/Bob's, CL-13 / CL-14).
 *
 * Two SA-driven rollups onto the parent WorkOrder, both keyed off the same
 * trigger surface (ServiceAppointment afterUpdate / afterInsert / afterDelete).
 * Together they keep the WO Cover Sheet's phase grid + crew narrative live
 * without anyone having to retype anything onto the parent record.
 *
 *   Roll-1: Crew_Notes__c rollup
 *           Concatenate every child SA's Technician_Notes__c (chronological,
 *           with SA number + completion date headers) onto WO.Crew_Notes__c.
 *           Re-runs on every SA save so the office sees the cumulative crew
 *           narrative without hopping appointments.
 *
 *   Roll-2: Per-phase Completed_On__c / Completed_By__c stamping
 *           When an SA reaches Status='Completed', stamp the matching pair
 *           on the parent WO based on the SA's WorkType:
 *             Layout      → Layout_Completed_{On,By}__c
 *             Installation→ Installation_Completed_{On,By}__c
 *             Gas Piping  → Gas_Piping_Completed_{On,By}__c
 *             PVC         → PVC_Completed_{On,By}__c
 *             Low Volt    → Low_Volt_Completed_{On,By}__c
 *             Hook-Up     → Hook_Up_Completed_{On,By}__c
 *             Trim        → Trim_Completed_{On,By}__c
 *             HWT / HWT Install    → HWT_Completed_{On,By}__c
 *             Start Up / Calibration → Start_Up_Completed_{On,By}__c  (label "Start Up / Calibration")
 *             Furnace Fire Off     → Fire_Off_Completed_{On,By}__c
 *           Re-runs on every SA save so re-opens (Completed → In Progress)
 *           clear the stamp and re-completion writes the latest values.
 *
 * Why both roll up off the same trigger:
 *   - Single dispatch keeps the LastModified semantics simple — one WO write
 *     per SA save, regardless of how many rollups it touches.
 *   - The runtime trigger engine's batchActive guard short-circuits any
 *     re-entrant fires during the rollup's WO write.
 *
 * Rollup semantics (Roll-1 specifically):
 *   - Source field:  ServiceAppointment.Technician_Notes__c (LongTextArea)
 *   - Target field:  WorkOrder.Crew_Notes__c (LongTextArea, 32k)
 *   - Order:         By SA.ActualEndTime asc, then SchedStartTime asc, then
 *                    AppointmentNumber asc (stable for unscheduled SAs).
 *   - Format:        Per-SA block separated by a blank line:
 *                      [SA-00012 · Apr 12, 2026 · Layout]
 *                      <Technician_Notes__c body>
 *   - Empty source notes are skipped so the rollup doesn't fill with headers.
 *   - WO is only re-written when the computed payload differs from the
 *     stored value (avoids pointless LastModifiedDate dirty bumps).
 *
 * Out of scope:
 *   - Inline edit on Crew_Notes__c (the field is technically writable until
 *     this lands; once shipped, set field-level read-only via permissions).
 *   - History tracking on phase stamps (chatter post or feed-tracked field
 *     change feed comes later if Cover Sheet auditors want it).
 *
 * Touches: ServiceAppointment, WorkOrder.
 * See: docs/feedback/2026-04-28-poc-v2-feedback.md §CL-07 / §CL-13.
 */

/* ---------- shared helpers ---------- */

// Map a WorkType.Name (case-insensitive, trimmed) to the API name *prefix*
// for the WO phase fields. Returns null when the SA's work type isn't a
// cover-sheet phase (e.g. Rough-in, Line Set — historical types that were
// in the schema before the cover-sheet phase model landed). Those SAs roll
// up Crew_Notes__c but DO NOT stamp a phase.
//
// Names recognized by the cover sheet (per the PDF Adam shipped 2026-04-28):
//   Layout, Installation, Gas Piping, PVC, Low Volt, Hook-Up, Trim, HWT,
//   A/C Fire-Off.
// Work Type names that mean "this is the install visit — the specific phase is
// defined by Job Type." Future state: Work Type collapses to Install / New
// Construction Install and Job Type/Subtype carry the detail. Until then we read
// Work Type first and only fall through to Job Type for these.
const _INSTALL_WORK_TYPES = ['install', 'installation', 'new construction install', 'nc install'];

// Map a Work Type NAME → WO phase field prefix (case-insensitive). Covers the
// current seeded Work Types (Layout, Rough-in, Line Set, Gas Pipe, Trim, …) plus
// likely aliases. Returns null when the Work Type isn't itself a phase.
function _phaseFromWorkType(workTypeName){
  switch (String(workTypeName || '').trim().toLowerCase()) {
    case 'layout':                                              return 'Layout';
    case 'rough-in': case 'rough in':                           return 'Installation';
    case 'line set': case 'lineset':
    case 'pvc': case 'pvc/line set': case 'pvc / line set':     return 'PVC';
    case 'gas pipe': case 'gas piping':                         return 'Gas_Piping';
    case 'low volt': case 'low voltage': case 'low volt wiring': return 'Low_Volt';
    case 'hook-up': case 'hook up': case 'hookup':              return 'Hook_Up';
    case 'trim':                                                return 'Trim';
    case 'hwt': case 'hwt install': case 'hot water tank': case 'water heater': return 'HWT';
    case 'start up': case 'startup': case 'start-up':
    case 'calibration': case 'calibration & start-up':          return 'Start_Up';   // Start Up / Calibration phase (field label "Start Up / Calibration")
    case 'furnace fire off': case 'fire off':
    case 'a/c fire-off': case 'ac fire-off':
    case 'a/c fire off': case 'ac fire off':                    return 'Fire_Off';      // Furnace Fire Off phase — restored, kept distinct from Start Up
    default:                                                    return null;
  }
}

// Map a Job Type picklist value → WO phase field prefix. Used when the Work Type
// is a generic Install (future state). Mirrors _phaseFromWorkType's targets.
function _phaseFromJobType(jobType){
  switch (String(jobType || '').trim().toLowerCase()) {
    case 'layout':                                    return 'Layout';
    case 'rough in': case 'rough-in':                 return 'Installation';
    case 'line set': case 'pvc': case 'pvc/line set': return 'PVC';
    case 'gas pipe': case 'gas piping':               return 'Gas_Piping';
    case 'low volt': case 'low volt wiring':          return 'Low_Volt';
    case 'hook-up': case 'hook up':                   return 'Hook_Up';
    case 'duct cleaning and trim': case 'trim':       return 'Trim';
    case 'hwt': case 'hwt install': case 'water heater': return 'HWT';
    case 'start up': case 'startup':                  return 'Start_Up';
    case 'fire off': case 'furnace fire off':         return 'Fire_Off';
    default:                                          return null;
  }
}

// Two-tier resolver: Work Type first; if the Work Type is a generic Install,
// fall through to Job Type. Returns the WO phase field prefix, or null when the
// SA maps to no cover-sheet phase (those SAs roll up Crew_Notes__c only).
function _phasePrefix(workTypeName, jobType){
  const direct = _phaseFromWorkType(workTypeName);
  if (direct) return direct;
  if (_INSTALL_WORK_TYPES.includes(String(workTypeName || '').trim().toLowerCase())) {
    return _phaseFromJobType(jobType);
  }
  return null;
}

// ServiceResource *Id* for the "Completed By" stamp. The phase _Completed_By__c
// fields are Lookup→ServiceResource (C9/Q36 converted them from Text), so we must
// stamp an Id — writing a Name fails lookup validation ("<name> has no seeded
// target"), which was breaking FSL Check Out. Prefer the SA's assigned resource;
// fall back to the ServiceResource backing the SA owner (ServiceResource.
// RelatedRecordId → User). Returns null when no ServiceResource resolves.
function _resolveCompletedById(org, sa){
  // AssignedResource__c is a custom lookup to ServiceResource on the SA
  // (per schema) — not the standard AssignedResource junction. Read it.
  if (sa.AssignedResource__c) {
    try {
      const resource = org.get('ServiceResource', sa.AssignedResource__c);
      if (resource && resource.Id) return resource.Id;
    } catch(_) { /* deleted / missing — fall through */ }
  }
  if (sa.OwnerId) {
    try {
      const sr = (org.list('ServiceResource', r => r.RelatedRecordId === sa.OwnerId) || [])[0];
      if (sr && sr.Id) return sr.Id;
    } catch(_) { /* fall through */ }
  }
  // Last resort: the user who completed the SA (LastModifiedById). Covers SAs
  // created via "New Appointment" (Owner = the WO's CSR owner, who has no
  // backing ServiceResource) that were completed without ever being assigned:
  // previously those stamped a date but no name.
  if (sa.LastModifiedById && sa.LastModifiedById !== sa.OwnerId) {
    try {
      const sr = (org.list('ServiceResource', r => r.RelatedRecordId === sa.LastModifiedById) || [])[0];
      if (sr && sr.Id) return sr.Id;
    } catch(_) { /* fall through */ }
  }
  return null;
}

// Pretty SA date for the Crew_Notes__c per-block header. Use ActualEndTime
// (the visit's "happened on" date) when available; fall back to SchedStart.
function _saHeaderDate(sa){
  const iso = sa.ActualEndTime || sa.SchedStartTime || sa.SchedEndTime;
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' });
}

// Stable sort for the SA list before concatenation. Earlier completed →
// earlier scheduled → earlier number. Mirrors how someone reading top-to-
// bottom would expect the cumulative narrative to flow.
function _saChronoSort(a, b){
  const ka = a.ActualEndTime || a.SchedStartTime || '9999';
  const kb = b.ActualEndTime || b.SchedStartTime || '9999';
  if (ka < kb) return -1;
  if (ka > kb) return 1;
  // Tiebreak by AppointmentNumber.
  const na = a.AppointmentNumber || '';
  const nb = b.AppointmentNumber || '';
  return na < nb ? -1 : (na > nb ? 1 : 0);
}

// Build the Crew_Notes__c payload for a given WorkOrder. Skips SAs with no
// notes at all so the rollup doesn't fill with empty headers. Each present
// note field (Job_Notes__c / Technician_Notes__c) is always prefixed with
// its field-label header; absent fields are simply omitted from the block.
// Resolve the SA's crew-lead ServiceResource NAME (for the Technician Notes
// header). Prefers AssignedResource__c; falls back to the ServiceResource
// backing the SA owner.
function _resolveResourceName(org, sa){
  if (sa.AssignedResource__c) {
    try { const r = org.get('ServiceResource', sa.AssignedResource__c); if (r && r.Name) return r.Name; } catch(_){}
  }
  if (sa.OwnerId) {
    try { const sr = (org.list('ServiceResource', r => r.RelatedRecordId === sa.OwnerId) || [])[0]; if (sr && sr.Name) return sr.Name; } catch(_){}
  }
  return null;
}
// Resolve a User NAME for the Job/Crew Notes header — who submitted them
// (last editor, else owner, else creator).
function _resolveUserName(org, sa){
  const uid = sa.LastModifiedById || sa.OwnerId || sa.CreatedById;
  if (uid) { try { const u = org.get('User', uid); if (u && u.Name) return u.Name; } catch(_){} }
  return null;
}
// "Submit timestamp" for a note block — when the SA was last saved.
function _saSubmitStamp(sa){
  const iso = sa.LastModifiedDate || sa.ActualEndTime || sa.SchedStartTime;
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month:'numeric', day:'numeric', year:'numeric' }) + ' ' +
         d.toLocaleTimeString(undefined, { hour:'numeric', minute:'2-digit' });
}

// Visit-type label for a note header. Favors the SA's Work Type NAME; when the
// Work Type is a generic Install (future state — _INSTALL_WORK_TYPES), falls
// through to Job Type. Never returns blank (so the header always has a type).
function _noteTypeLabel(org, sa){
  let wtName = '';
  if (sa.WorkTypeId) {
    try { wtName = (org.get('WorkType', sa.WorkTypeId)?.Name || '').trim(); } catch(_) {}
  }
  const jt = (sa.Job_Type__c || '').trim();
  const isInstall = _INSTALL_WORK_TYPES.includes(wtName.toLowerCase());
  if (wtName && !isInstall) return wtName;   // favor Work Type name
  if (jt) return jt;                          // Install (or no Work Type) → Job Type
  return wtName || 'Appointment';             // never blank
}

// T2-7 — Build a per-SA-field notes rollup for a WorkOrder. Bobby (6/26) wants
// the crew (back-office → crew) notes and the technician notes kept in SEPARATE
// WO fields, NOT mixed into one block. So this generic builder concatenates a
// single SA note field across the WO's appointments, chronological, each block
// headed "-------- [SA# - VisitType] --------" then "[Label - Who - When]".
//   srcField 'Job_Notes__c'        → WO.Crew_Notes__c        (who = submitting User)
//   srcField 'Technician_Notes__c' → WO.Technician_Notes__c  (who = crew-lead Resource)
// SAs with no note in that field are skipped so the rollup doesn't fill with
// empty headers.
function _buildNotesRollup(org, woId, srcField, headerLabel){
  const sas = org.list('ServiceAppointment', s => s.WorkOrderId === woId);
  sas.sort(_saChronoSort);

  const blocks = [];
  for (const sa of sas) {
    const body = (sa[srcField] || '').trim();
    if (!body) continue;

    const typeLabel = _noteTypeLabel(org, sa);
    const stamp     = _saSubmitStamp(sa);
    const saNum     = sa.AppointmentNumber || sa.Id;
    const gHeader   = typeLabel ? (saNum + ' - ' + typeLabel) : saNum;
    const who = srcField === 'Technician_Notes__c'
      ? (_resolveResourceName(org, sa) || '—')   // crew-lead ServiceResource
      : (_resolveUserName(org, sa) || '—');       // submitting back-office User
    blocks.push('-------- [' + gHeader + '] --------\n[' + headerLabel + ' - ' + who + ' - ' + stamp + ']\n' + body);
  }

  return blocks.join('\n\n');
}

// Compute the desired phase-stamp patch for a WorkOrder by walking every
// child SA. The latest Completed SA per phase wins (so re-running a phase
// updates the stamp). Returns a partial object containing only the phase
// columns whose desired value differs from what's already on the WO.
function _buildPhaseStampPatch(org, wo){
  const sas = org.list('ServiceAppointment', s => s.WorkOrderId === wo.Id);

  // For each phase prefix, find the latest Completed SA (by ActualEndTime
  // desc, falling back to SchedStartTime, then AppointmentNumber).
  // Phases without a completed SA → null/null on the patch (cleared if
  // they were previously stamped, e.g. someone reverted Status).
  const PHASES = ['Layout','Installation','Gas_Piping','PVC','Low_Volt','Hook_Up','Trim','HWT','Fire_Off','Start_Up'];

  const desired = {};
  for (const phase of PHASES) {
    desired[phase + '_Completed_On__c'] = null;
    desired[phase + '_Completed_By__c'] = null;
  }

  for (const sa of sas) {
    if (sa.Status !== 'Completed') continue;
    const wtName = (() => {
      if (!sa.WorkTypeId) return null;
      try { return org.get('WorkType', sa.WorkTypeId)?.Name; } catch(_) { return null; }
    })();
    const phase = _phasePrefix(wtName, sa.Job_Type__c);
    if (!phase) continue;

    const onKey = phase + '_Completed_On__c';
    const byKey = phase + '_Completed_By__c';
    const stampOn = sa.ActualEndTime || sa.SchedEndTime || sa.LastModifiedDate;
    if (!stampOn) continue;

    // Latest wins.
    if (!desired[onKey] || stampOn > desired[onKey]) {
      desired[onKey] = stampOn;
      desired[byKey] = _resolveCompletedById(org, sa);
    }
  }

  // Project onto a patch containing only changed keys.
  const patch = {};
  for (const k of Object.keys(desired)) {
    const cur = wo[k] ?? null;
    const tgt = desired[k] ?? null;
    if (cur !== tgt) patch[k] = tgt;
  }
  return patch;
}

/* ---------- Roll-1 + Roll-2 dispatch ---------- */

// Single handler for both rollups. Triggered by SA save/delete; resolves
// the parent WO and rewrites Crew_Notes__c + phase stamps in one update.
function _rollupToWO(org, woId){
  if (!woId) return;
  let wo;
  try { wo = org.get('WorkOrder', woId); }
  catch(_) { return; /* WO already deleted — nothing to roll up */ }

  // T2-7 — two SEPARATE rollups: crew (back-office) notes and technician notes.
  const desiredCrewNotes = _buildNotesRollup(org, woId, 'Job_Notes__c', 'Crew Notes');
  const desiredTechNotes = _buildNotesRollup(org, woId, 'Technician_Notes__c', 'Technician Notes');
  const phasePatch       = _buildPhaseStampPatch(org, wo);

  const patch = { ...phasePatch };
  // '' and null both render as empty on the layout — treat them as equal so
  // we don't dirty the WO when there are simply no notes yet.
  if ((wo.Crew_Notes__c || '') !== desiredCrewNotes) {
    patch.Crew_Notes__c = desiredCrewNotes || null;
  }
  if ((wo.Technician_Notes__c || '') !== desiredTechNotes) {
    patch.Technician_Notes__c = desiredTechNotes || null;
  }

  if (Object.keys(patch).length === 0) return;
  org.update('WorkOrder', woId, patch);
  console.info(
    `[WO_Rollups] WO ${woId} (${wo.WorkOrderNumber}) — ` +
    `${'Crew_Notes__c' in patch ? 'crew notes refreshed; ' : ''}` +
    `${Object.keys(phasePatch).length} phase stamp${Object.keys(phasePatch).length === 1 ? '' : 's'} updated.`
  );
}

registerTrigger({
  name: 'WO_Rollups_FromSA',
  object: 'ServiceAppointment',
  when: 'afterUpdate',
  // Rollup-relevant fields. We don't list WorkOrderId here because a parent
  // re-parent would need to roll up BOTH the old and new WO — handled in
  // afterInsert/afterDelete via separate hooks.
  fields: ['Status', 'Job_Notes__c', 'Technician_Notes__c', 'ActualEndTime', 'WorkTypeId', 'AssignedResource__c'],
  description: 'Rolls up Service Appointment phase data (Status, Job/Technician Notes, ActualEndTime, WorkType, Assigned Resource) onto the parent Work Order so the WO record page shows current installation state without drilling into each SA.',
  triggers: 'Status / Job_Notes__c / Technician_Notes__c / ActualEndTime / WorkTypeId / AssignedResource__c changes on a Service Appointment.',
  handler: ({ org, ev }) => {
    const sa = ev.record || {};
    _rollupToWO(org, sa.WorkOrderId);
  },
});

registerTrigger({
  name: 'WO_Rollups_FromSA_Insert',
  object: 'ServiceAppointment',
  when: 'afterInsert',
  description: 'On Service Appointment insert, refreshes WO rollup fields so the parent WO immediately reflects the new SA without waiting for an edit on it.',
  triggers: 'Service Appointment record is created.',
  handler: ({ org, ev }) => {
    const sa = ev.record || {};
    _rollupToWO(org, sa.WorkOrderId);
  },
});

registerTrigger({
  name: 'WO_Rollups_FromSA_Delete',
  object: 'ServiceAppointment',
  when: 'afterDelete',
  description: 'On Service Appointment delete, refreshes WO rollup fields so a removed SA stops contributing to the parent WO\'s aggregates.',
  triggers: 'Service Appointment record is deleted.',
  handler: ({ org, ev }) => {
    const sa = ev.record || {};
    _rollupToWO(org, sa.WorkOrderId);
  },
});
