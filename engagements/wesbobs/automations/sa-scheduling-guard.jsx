/* ============================================================
   sa-scheduling-guard.jsx — SUPERSEDED / INERT (not registered in manifest.json).

   An earlier pass implemented the Service-Appointment scheduling rule imperatively via a
   code-registered validation function. That approach was rolled back in favor of the
   declarative validation-rule engine (schema `validationRules` + errorConditionFormula in
   `_validate`), which matches real Salesforce and exports to SF metadata. The scheduling
   rule now lives as a declarative validation rule on the ServiceAppointment object in
   schema.json. This file is intentionally empty and can be deleted.
   ============================================================ */
