/* ============================================================
   POC Cloud — metadata-driven renderers (Phase 1, read-mostly)

   Every page primitive reads from window.__POC__ (org, schema,
   layouts) and from the compat helpers defined in app.jsx.

   What's here:
     - Formatters: USD, USDk, fmtDate
     - Field renderers: one per CONVENTIONS §1.3 data type
     - Record-page building blocks: Highlights, RecordHeader,
       TabStrip, SectionGrid, RelatedList, ComponentSlot
     - Expression helpers: evalShowIf, resolveRoute
     - Component registry: registerComponent / resolveComponent

   Deliberately NOT here (Phase 2+):
     - Formula / rollup engine (schema declares them, runtime
       ignores computed values and just reads the stored number).
     - Permission gating (everyone sees everything).
     - Flow engine (flows still live as bespoke React in
       engagements/<slug>/components/).
   ============================================================ */

/* ---------- small helpers ---------- */
const { useState, useEffect, useMemo, useRef, Fragment } = React;

const ORG         = () => window.__POC__.org;
const SCHEMA      = () => window.__POC__.schema.objects;

// FIX-5 — scope specific Lookup pickers to a contextual subset. Currently: the Work
// Order's Opportunity_Floor_Plan__c picker offers only the floor plans on the WO's
// related Project (its Opportunity's OFPs). Returns a predicate (r)=>bool, or null (no
// scoping). Falls back through Project__c → PMT_Project__c.Opportunity__c → the WO's
// Opportunity_Id__c; if no related Opportunity is found, offers no plans.
function scopedLookupFilter(sobj, apiName, target, contextRecord){
  if(sobj === 'WorkOrder' && apiName === 'Opportunity_Floor_Plan__c'
     && target === 'Opportunity_Floor_Plan__c' && contextRecord){
    let oppId = null;
    try {
      if(contextRecord.Project__c){
        const p = ORG().get('PMT_Project__c', contextRecord.Project__c);
        oppId = p && p.Opportunity__c;
      }
    } catch(_){}
    if(!oppId) oppId = contextRecord.Opportunity_Id__c || null;
    if(oppId) return (ofp => ofp.Opportunity__c === oppId);
    return (() => false);   // WO has no related Project/Opportunity → no plans to pick
  }
  return null;
}
const LAYOUTS     = () => window.__POC__.layouts;
const LAYOUTS_EDIT = () => window.__POC__.layoutsEdit || {};
const MANIFEST    = () => window.__POC__.manifest;
const PERMS       = () => window.__POC__.perms;
const ACTIVE_USER = () => window.__POC__.perms?.getActiveUser() || null;

/* ---------- H.4 gate helpers ----------
   Thin wrappers around perms.can() / perms.canRecord() that are:
     - Open by default when perms isn't present (defensive — engagement
       can opt out of the module without the renderers erroring).
     - Field-aware from day one: every call-site passes the field so
       when client-specific FieldPermissions rows are added later, gating
       updates with zero renderer changes.
     - canRecord*() delegates to object-level today but will pick up
       OwnerId / sharing-rule / role-hierarchy logic when a sharing
       module lands — same recordId signature, no renderer rewrite.
*/
const canRead         = (sobj, field=null)  => PERMS() ? PERMS().can('read',   sobj, field) : true;
const canCreate       = (sobj)              => PERMS() ? PERMS().can('create', sobj)        : true;
const canEditObj      = (sobj, field=null)  => PERMS() ? PERMS().can('edit',   sobj, field) : true;
const canRecordEdit   = (sobj, id)          => PERMS() ? PERMS().canRecord('edit',   sobj, id) : true;
const canRecordDelete = (sobj, id)          => PERMS() ? PERMS().canRecord('delete', sobj, id) : true;
const canRecordRead   = (sobj, id)          => PERMS() ? PERMS().canRecord('read',   sobj, id) : true;

/* Re-render subscriber for any renderer that needs to react to
   user-switching. Installed at RecordPage / RelatedList / GenericRecordPage
   so the entire subtree reruns on active-user change. */
function usePermsLocal(){
  const [, force] = useState(0);
  useEffect(()=>{
    const p = PERMS();
    if(!p) return;
    const unsub = p.subscribe(()=> force(x=>x+1));
    return unsub;
  },[]);
}

function USD(n){
  if(n===null || n===undefined || n==='') return '—';
  const num = Number(n);
  if(isNaN(num)) return '—';
  return '$' + num.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
}
function USDk(n){
  if(n===null || n===undefined || n==='') return '—';
  const num = Number(n);
  if(isNaN(num)) return '—';
  if(Math.abs(num) >= 1000) return '$' + Math.round(num/1000).toLocaleString() + 'k';
  return '$' + num.toLocaleString();
}
function fmtDate(iso){
  if(!iso) return '—';
  // A date-only value (YYYY-MM-DD) must be parsed as LOCAL midnight. new Date(str)
  // treats it as UTC, which rolls the displayed day back one in negative-offset
  // zones (e.g. in PDT "2026-07-18" showed as "Jul 17"). Datetime strings carry a
  // real timezone, so they keep the built-in parse.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso).trim());
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(iso);
  if(isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'});
}
// Date + time formatter for DateTime fields. Branched out of fmtDate so
// page-layout values for DateTime fields actually display the time. Bare
// Date fields (no clock) still go through fmtDate. (CL fix 2026-04-30.)
function fmtDateTime(iso){
  if(!iso) return '—';
  const d = new Date(iso);
  if(isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'})
       + ', '
       + d.toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'});
}
function fmtPct(n){
  if(n===null || n===undefined || n==='') return '—';
  return Number(n).toFixed(0) + '%';
}

/* ---------- expression language ----------
   CONVENTIONS layouts use tiny expressions:
     "Type == 'Builder'"
     "SyncedQuoteId != null"
     "Status in ('Superseded','Accepted','Rejected')"
     "Quote_Type__c startsWith 'Production'"
   Supporting that is cheaper than a full parser — a handful of
   regex arms covers every layout we ship.
*/
function evalExpr(expr, scope){
  if(!expr) return true;
  const e = expr.trim();
  const trySplit = (op)=> {
    const i = e.indexOf(op);
    if(i < 0) return null;
    return [e.slice(0,i).trim(), e.slice(i+op.length).trim()];
  };

  // AND / OR
  if(e.includes(' && ')){
    return e.split(' && ').every(p => evalExpr(p, scope));
  }
  if(e.includes(' || ')){
    return e.split(' || ').some(p => evalExpr(p, scope));
  }

  // "Field in ('A','B')"
  const inMatch = e.match(/^(\S+)\s+in\s+\((.+)\)$/);
  if(inMatch){
    const left = resolveValue(inMatch[1], scope);
    const values = inMatch[2].split(',').map(s => s.trim().replace(/^['"]|['"]$/g,''));
    return values.includes(String(left));
  }

  // "Field startsWith 'X'"
  const swMatch = e.match(/^(\S+)\s+startsWith\s+['"](.+?)['"]$/);
  if(swMatch){
    const left = resolveValue(swMatch[1], scope);
    return String(left ?? '').startsWith(swMatch[2]);
  }

  for(const op of ['==', '!=']){
    const parts = trySplit(op);
    if(!parts) continue;
    const l = resolveValue(parts[0], scope);
    const r = resolveLiteral(parts[1], scope);
    return op === '==' ? l == r : l != r;
  }
  // Bare truthiness
  return Boolean(resolveValue(e, scope));
}
function resolveValue(ref, scope){
  ref = ref.trim();
  if(ref.startsWith('$')){
    // $parent.Field, $parentOpp.Field, $parentAccount.Field
    const dot = ref.indexOf('.');
    const head = ref.slice(0,dot), field = ref.slice(dot+1);
    const obj = scope[head.slice(1)];  // strip $
    return obj ? obj[field] : undefined;
  }
  return scope.record?.[ref];
}
function resolveLiteral(lit, scope){
  lit = lit.trim();
  if(lit === 'null') return null;
  if(lit === 'true') return true;
  if(lit === 'false') return false;
  if(/^['"].*['"]$/.test(lit)) return lit.slice(1,-1);
  if(/^-?\d+(\.\d+)?$/.test(lit)) return Number(lit);
  return resolveValue(lit, scope);
}
function resolveRoute(template, record){
  return (template||'').replace(/\{(\w+)\}/g, (_, key) => record?.[key] ?? '');
}

/* ---------- field renderers ---------- */
// Render text with auto-linkified URLs. Salesforce makes URLs in Task/Activity
// descriptions clickable; we mirror that. In-app record routes (#/o/<sobj>/<id>)
// become real <a href> links the hash router handles — a "regular href" — so a
// project-level Task can link straight to the Work Order it references. Link
// text IS the URL (plain-text field, no markdown — matching Salesforce).
function linkifyRichText(raw){
  const text = raw == null ? '' : String(raw);
  const parts = text.split(/(#\/[^\s).,]+|https?:\/\/[^\s).,]+)/g);
  return (
    <span style={{whiteSpace:'pre-wrap'}}>
      {parts.map((p, i) => {
        if(/^#\//.test(p))         return <a key={i} className="link" href={p}>{p}</a>;
        if(/^https?:\/\//.test(p)) return <a key={i} className="link" href={p} target="_blank" rel="noopener noreferrer">{p}</a>;
        return <React.Fragment key={i}>{p}</React.Fragment>;
      })}
    </span>
  );
}

function renderFieldValue(sobj, apiName, record){
  if(!record) return '—';
  const meta = SCHEMA()[sobj]?.fields?.[apiName];
  const raw = record[apiName];
  // Booleans ALWAYS render as a checkbox — treat null/undefined as unchecked,
  // never a dash. Must run BEFORE the null→dash short-circuit below, otherwise
  // an unset Checkbox field (e.g. Materials Staged / Site Ready) shows "—"
  // instead of an (unchecked) box. [checkbox-render fix 2026-06-16]
  {
    const _bt = meta && ((meta.type === 'Rollup' || meta.type === 'Formula') ? (meta.returnType || meta.type) : meta.type);
    if(_bt === 'Checkbox' || _bt === 'Boolean'){
      return (
        <input type="checkbox" className="fi-readonly-cb" checked={!!raw} disabled readOnly aria-label={raw ? 'true' : 'false'}/>
      );
    }
  }
  if(raw === null || raw === undefined || raw === '') return <span className="muted">—</span>;
  if(!meta){
    // Standard fields without declared meta (Id, Name, CreatedDate, OwnerId)
    if(apiName === 'OwnerId') return renderLookupValue('User', raw);
    return String(raw);
  }
  // Computed types (Rollup / Formula) carry their effective type in
  // `returnType`. Honor that so a Rollup→Currency renders as $X,XXX.XX
  // instead of plain digits, etc. Falls through to generic toString
  // when returnType is missing or unknown.
  const effectiveType = (meta.type === 'Rollup' || meta.type === 'Formula')
    ? (meta.returnType || meta.type)
    : meta.type;

  switch(effectiveType){
    case 'Currency': return USD(raw);
    case 'Number': case 'Integer':
      return Number(raw).toLocaleString();
    case 'Percent': return fmtPct(raw);
    case 'Url':
      // T-retail Item 3b — Url-type fields (e.g. sharinpix__Media_Url__c) now sometimes
      // hold a captured image as a `data:` URI instead of a real link. Detect that and
      // render a thumbnail; otherwise a multi-hundred-KB wall of base64 dumps into every
      // related-list / detail cell that shows this field. Normal URL fields (SharePoint
      // folder links etc.) fall through to the plain-hyperlink rendering, unchanged.
      if (typeof raw === 'string' && /^data:image\/(png|jpe?g);base64,/i.test(raw)) {
        return (
          <div style={{padding:'4px 0'}}>
            <img src={raw} alt="Captured photo" style={{maxWidth:'100%', maxHeight:200, background:'#fafaf9', border:'1px solid #ecebea', borderRadius:4, display:'block'}}/>
            <div style={{fontSize:10, color:'#706e6b', marginTop:4, fontStyle:'italic'}}>Inline rendering — converts to ContentVersion in real Salesforce.</div>
          </div>
        );
      }
      // Pass-3 (Hannah) — Url fields render as real hyperlinks (SharePoint
      // folder links etc.), matching Lightning Experience behavior.
      return (
        <a className="link" href={String(raw)} target="_blank" rel="noopener noreferrer"
           onClick={e => e.stopPropagation()}
           style={{wordBreak:'break-all'}}>{String(raw)}</a>
      );
    case 'Date':     return fmtDate(raw);
    case 'DateTime': return fmtDateTime(raw);
    case 'Checkbox': case 'Boolean':
      // Read-mode booleans render as a real disabled checkbox (Lightning
      // Experience convention — no glyph substitution). Click is a no-op
      // here; inline-edit mode swaps in an enabled checkbox via FieldInput.
      return (
        <input type="checkbox"
               className="fi-readonly-cb"
               checked={!!raw}
               disabled
               readOnly
               aria-label={raw ? 'true' : 'false'}/>
      );
    case 'Lookup': case 'MasterDetail':
      return renderLookupValue(
        meta.referenceTo || resolvePolymorphicTarget(sobj, apiName, record, meta),
        raw
      );
    case 'Picklist': case 'MultiselectPicklist':
      return renderPicklistValue(meta, raw);
    case 'LongTextArea': case 'TextArea':
      // T8.N Item I/J — auto-detect base64 PNG/JPG content (captured signatures
      // etc.) stored in a LongTextArea and render inline as an image. POC
      // simplification — real Salesforce stores these as ContentVersion blobs
      // linked via ContentDocumentLink. Detection-based so we don't have to
      // teach the layout spec about field-level renderers.
      if (typeof raw === 'string' && /^data:image\/(png|jpe?g);base64,/i.test(raw)) {
        return (
          <div className="signature-image-wrap" style={{padding:'4px 0'}}>
            <img src={raw} alt="Captured signature"
                 style={{maxWidth:'100%', maxHeight:200, background:'#fafaf9', border:'1px solid #ecebea', borderRadius:4, display:'block'}}/>
            <div style={{fontSize:10, color:'#706e6b', marginTop:4, fontStyle:'italic'}}>
              Inline rendering — converts to ContentVersion in real Salesforce.
            </div>
          </div>
        );
      }
      return linkifyRichText(raw);
    case 'Formula':
      // Phase 2. For now render the stored value (seed provides one).
      return String(raw);
    case 'Geolocation': {
      // Compound lat/long. Stored as {latitude, longitude}. Read mode shows
      // "lat, long" (matching the FSL Internal SLR Geolocation display).
      const lat = (raw && typeof raw === 'object') ? raw.latitude : null;
      const lng = (raw && typeof raw === 'object') ? raw.longitude : null;
      if(lat == null && lng == null) return <span className="muted">—</span>;
      return [lat, lng].filter(v => v != null && v !== '').join(', ');
    }
    default:
      return String(raw);
  }
}
function renderLookupValue(targetObj, id){
  if(!id) return <span className="muted">—</span>;
  if(!targetObj) {
    // Polymorphic lookup with no resolvable target. Render the raw ID
    // greyed out so it's visible the field has a value but the resolver
    // couldn't find a target sobj.
    return <span className="muted" title={`Polymorphic ref ${id} — no target type set`}>{id}</span>;
  }
  const rec = ORG().get(targetObj, id);
  if(!rec){
    return <span style={{color:'#ba0517'}} title={`Dangling ref to ${targetObj} ${id}`}>{id}</span>;
  }
  const nameField = nameFieldApi(targetObj);
  const label = rec[nameField] || id;
  return (
    <a className="link" onClick={()=>navigate(`#/o/${targetObj}/${id}`)}>{label}</a>
  );
}

/* ---------- polymorphic Lookup resolution ----------
   Salesforce-real WhatId/WhoId fields can point to one of several SObject
   types. Schema declares them with `polymorphicReferenceTo: [...]` instead
   of a single `referenceTo`. The runtime resolves the target sobj at
   render time by reading the sidecar Picklist whose API name is the
   lookup's API name with `Id` replaced by `Type__c` (e.g. WhatId →
   WhatType__c). If that sidecar is empty, the runtime falls back to
   matching the ID's first 3 characters against any object whose
   `keyPrefix` matches.
*/
function resolvePolymorphicTarget(sobj, apiName, record, meta){
  if(!meta || !Array.isArray(meta.polymorphicReferenceTo) || !record) return null;
  const targets = meta.polymorphicReferenceTo;
  // 1. Sidecar picklist (e.g. WhatType__c)
  const sidecarApi = apiName.replace(/Id$/, 'Type__c');
  const sidecar = record[sidecarApi];
  if(sidecar && targets.includes(sidecar)) return sidecar;
  // 2. Fallback: match keyPrefix of the ID against any candidate target.
  const id = record[apiName];
  if(typeof id === 'string' && id.length >= 3){
    const prefix = id.slice(0, 3);
    for(const t of targets){
      const tMeta = SCHEMA()[t];
      if(tMeta && tMeta.keyPrefix === prefix) return t;
    }
  }
  return null;
}
function renderPicklistValue(meta, raw){
  // Status-like picklists get a badge.
  const badgey = /status|stage/i.test(meta.label||'');
  if(!badgey) return String(raw);
  // T8.I.I — Synced gets the green pill on Quotes per Bobby. Presented is
  // moved to "warn" (yellow) so the visual hierarchy is Draft/Presented
  // (in-progress) → Synced/Accepted (green = locked-in).
  const goodVals = ['Active','Approved','Accepted','Closed Won','Won','Synced'];
  const badVals  = ['Closed Lost','Lost','Rejected','Inactive','Superseded'];
  const warnVals = ['Draft','Pending','Open','In Progress','Qualification','Prospecting','Proposal','Presented'];
  let cls = 'badge grey';
  if(goodVals.includes(raw)) cls = 'badge green';
  else if(badVals.includes(raw)) cls = 'badge red';
  else if(warnVals.includes(raw)) cls = 'badge yellow';
  return <span className={cls}>{raw}</span>;
}

/* ---------- icons ---------- */
/* Deterministic fallback palette for objects with no curated .oi-<sobj> CSS
   rule. Inline style sets --oi-hash; the .oi base rule reads it as background.
   Curated .oi-<sobj> rules in runtime/index.html still win because they set
   `background` directly (same specificity, later in the cascade). */
const OI_FALLBACK_PALETTE = [
  '#1976d2', '#388e3c', '#d32f2f', '#f57c00', '#7b1fa2', '#c2185b',
  '#0097a7', '#5d4037', '#455a64', '#fbc02d', '#689f38', '#e64a19',
  '#0288d1', '#512da8', '#00796b', '#827717', '#3f51b5', '#8e24aa',
];
function oiHashColor(name){
  let h = 5381;
  const s = String(name || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return OI_FALLBACK_PALETTE[Math.abs(h) % OI_FALLBACK_PALETTE.length];
}
function Icon({sobj, size=24}){
  const label = (SCHEMA()[sobj]?.label || sobj).replace(/[^A-Za-z]/g,'').slice(0,2).toUpperCase();
  const style = {
    width: size,
    height: size,
    fontSize: size <= 20 ? 10 : 12,
    borderRadius: size >= 40 ? 6 : 4,
    '--oi-hash': oiHashColor(sobj),
  };
  return <div className={'oi oi-'+sobj} style={style}>{label}</div>;
}

/* ---------- M.0.4: Address compound primitive ----------
   A schema field with type: "Address" is a layout shortcut. It expands to
   five flat subfields on the record using the prefix convention used by
   standard SFDC compound addresses (BillingAddress -> Billing{Street,
   City, State, PostalCode, Country}). If the compound apiName doesn't end
   in "Address" we use the apiName itself as the prefix (rare — most real
   org fields follow the suffix convention). */
const ADDRESS_SUB_LABELS = {
  Street:     'Street',
  City:       'City',
  State:      'State/Province',
  PostalCode: 'Zip / Postal Code',
  Country:    'Country',
};
function addressSubFields(apiName){
  const prefix = apiName.endsWith('Address') ? apiName.slice(0, -'Address'.length) : apiName;
  return ['Street','City','State','PostalCode','Country'].map(suffix => ({
    apiName: prefix + suffix,
    label:   ADDRESS_SUB_LABELS[suffix],
    suffix,
  }));
}
function renderAddressValue(record, apiName){
  const subs = addressSubFields(apiName);
  const street  = record[subs[0].apiName];
  const city    = record[subs[1].apiName];
  const state   = record[subs[2].apiName];
  const postal  = record[subs[3].apiName];
  const country = record[subs[4].apiName];
  const cityLine = [city, state].filter(Boolean).join(', ') + (postal ? (city || state ? ' ' : '') + postal : '');
  const lines = [street, cityLine, country].filter(s => s && String(s).trim() !== '');
  return lines;
}

/* Resolve the apiName of the record's RecordType (DeveloperName) for
   layout filtering. Returns null when the record has no RecordTypeId or
   the matching RecordType seed row can't be found. Used by SectionGrid's
   per-RT section filter. */
function sectionRtApiName(sobj, record){
  if (!record) return null;
  const rtId = record.RecordTypeId;
  if (!rtId) return null;
  try {
    const rt = ORG().get('RecordType', rtId);
    return rt && rt.DeveloperName ? rt.DeveloperName : null;
  } catch (_) { return null; }
}

/* ---------- section grid ---------- */
// FSL-mobile surface probe — 'mobile' viewport === the Field Service Mobile shell
// (window.POC_VIEWPORT). Used to hide $ fields on that surface for ALL users (no FLS;
// the POC is demoed as the System Administrator). Desktop is unaffected.
function _pocFslMobile(){
  try { return (typeof window !== 'undefined' && window.POC_VIEWPORT && window.POC_VIEWPORT.get() === 'mobile'); } catch(_) { return false; }
}
function SectionGrid({sobj, record, section, scope, editCtx, grouped}){
  // Collapsible section header (production detail look). Collapse is local;
  // edit mode is independent of collapse. Declared FIRST so the hook order is
  // stable regardless of the record-type early-returns below (Rules of Hooks).
  const [collapsed, setCollapsed] = useState(false);

  // Record-type filter (T8.A1). When a section declares
  // `recordTypes: ["NC_Production","NC_Custom",...]`, hide the section
  // unless the record's RecordTypeId resolves to one of the listed
  // apiNames. Lets a single layout file branch sections per RT
  // without authoring per-RT layouts. Hidden when:
  //   - section.recordTypes is set AND non-empty AND
  //   - record's RT apiName is NOT in the list
  if (Array.isArray(section.recordTypes) && section.recordTypes.length > 0) {
    const rtApi = sectionRtApiName(sobj, record);
    if (!rtApi || !section.recordTypes.includes(rtApi)) return null;
  }
  // Inverse record-type filter. When a section declares
  // `excludeRecordTypes: ["NC_Production","NC_Custom"]`, hide the section
  // when the record's RT apiName IS in the list. Mirrors `recordTypes`
  // but as a blacklist — used to drop the Change Order section on NC Opps.
  if (Array.isArray(section.excludeRecordTypes) && section.excludeRecordTypes.length > 0) {
    const rtApiX = sectionRtApiName(sobj, record);
    if (rtApiX && section.excludeRecordTypes.includes(rtApiX)) return null;
  }

  // G.4b — page-wide edit context (shared draft). When editCtx.editing is on,
  // every editable field renders a draft-bound FieldInput (contextRecord =
  // the shared draft) so dependent picklists recompute live, exactly like the
  // Edit modal's SectionEditGrid. When off, read cells show a pencil that
  // calls editCtx.enterEdit() to flip the WHOLE tab into edit (no per-field
  // commit). Falls back to the legacy per-field InlineEditableField when no
  // editCtx is supplied (e.g. non-RecordPage callers).
  const editing = !!editCtx?.editing;
  const onPencil = editCtx?.enterEdit;

  // Gate: filter fields by can('read', sobj, field). Cross-object fields
  // (relatedFrom) bypass the host-sobj canRead check. Field-level showIf
  // hides a cell unless the rule passes.
  const _vscope = scope || { record, parent: record };
  // FSL-mobile $ hide (all users) — fields listed in section.mobileHideFields drop on the
  // Field Service Mobile shell. Mirrors a surface-specific page layout section in real SFDC.
  const _mhSet = (_pocFslMobile() && Array.isArray(section.mobileHideFields) && section.mobileHideFields.length) ? new Set(section.mobileHideFields) : null;
  const visibleFields = (section.fields||[]).filter(f =>
    f.blank ? true :
    ((f.relatedFrom ? true : canRead(sobj, f.apiName))
    && (!f.showIf || evalExpr(f.showIf, _vscope))
    && !(_mhSet && _mhSet.has(f.apiName))));
  // If every (non-blank) field in the section is hidden, hide the section entirely.
  if(visibleFields.filter(f => !f.blank).length === 0) return null;

  const gridBody = (
    <div className={'dg ' + (editing ? 'dg-edit' : 'dg-compact')}
         style={{gridTemplateColumns: `repeat(${section.columns||2}, 1fr)`}}>
        {visibleFields.map((f, _bi) => {
          // Blank Space — intentional empty grid cell (preserves alignment).
          if (f.blank) return <div key={'__blank'+_bi} className="dg-field dg-blank" aria-hidden="true" />;
          // Cross-object reference — follow a Lookup to read the parent field.
          // Always read-only (no inline edit through a lookup).
          let effectiveSobj = sobj;
          let effectiveRecord = record;
          if (f.relatedFrom) {
            const linkMeta = SCHEMA()[sobj]?.fields?.[f.relatedFrom];
            const targetSobj = linkMeta?.referenceTo;
            const parentId = record?.[f.relatedFrom];
            if (targetSobj && parentId) {
              const parentRec = ORG().get(targetSobj, parentId);
              if (parentRec) { effectiveSobj = targetSobj; effectiveRecord = parentRec; }
            }
          }
          const meta = SCHEMA()[effectiveSobj]?.fields?.[f.apiName];
          const label = f.label || meta?.label || f.apiName;
          const helpText = meta?.inlineHelpText;
          const required = meta?.required || f.required;
          const labelEl = (
            <div className="label">
              {editing && required && !f.relatedFrom && <span className="fi-req">*</span>}
              {label}
              {helpText && (
                <span className="help-tip" title={helpText} aria-label={helpText}>&#9432;</span>
              )}
            </div>
          );

          // ----- EDIT MODE: draft-bound inputs (mirrors SectionEditGrid) -----
          // relatedFrom fields can't be edited through the lookup → stay read.
          if (editing && !f.relatedFrom) {
            const err = editCtx.errors?.[f.apiName];
            if (meta?.type === 'Address') {
              const subs = addressSubFields(f.apiName);
              return (
                <div key={f.apiName} className="dg-field fi-row addr-group">
                  {labelEl}
                  <div className="value">
                    <div className="addr-edit">
                      {subs.map((sub) => {
                        const subErr = editCtx.errors?.[sub.apiName];
                        const isStreet = sub.suffix === 'Street';
                        return (
                          <div key={sub.apiName} className={'addr-sub '+(isStreet?'addr-sub-street':'')+(subErr?' fi-err':'')}>
                            <div className="fi-sublabel">{sub.label}</div>
                            <FieldInput sobj={sobj} apiName={sub.apiName}
                                        value={editCtx.draft?.[sub.apiName]}
                                        onChange={(v) => editCtx.setField(sub.apiName, v)}
                                        layoutField={{apiName: sub.apiName}}
                                        contextRecord={editCtx.draft}
                                        autoFocus={editCtx.focusField === f.apiName && isStreet}/>
                            {subErr && <div className="fi-err-msg">{subErr}</div>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <div key={f.apiName} className={'dg-field fi-row '+(err?'fi-err':'')}>
                {labelEl}
                <div className="value">
                  <FieldInput sobj={sobj} apiName={f.apiName}
                              value={editCtx.draft?.[f.apiName]}
                              onChange={(v) => editCtx.setField(f.apiName, v)}
                              layoutField={f}
                              contextRecord={editCtx.draft}
                              recordId={record.Id}
                              autoFocus={editCtx.focusField === f.apiName}/>
                  {err && <div className="fi-err-msg">{err}</div>}
                </div>
              </div>
            );
          }

          // ----- READ MODE -----
          // Address compound — display + pencil (pencil flips the whole tab
          // into edit via onPencil, rather than the legacy per-cell editor).
          if(meta?.type === 'Address'){
            return (
              <div key={f.apiName + (f.relatedFrom || '')} className="dg-field dg-field-address">
                {labelEl}
                <AddressCompoundCell
                  sobj={effectiveSobj}
                  recordId={effectiveRecord?.Id}
                  apiName={f.apiName}
                  label={meta?.label}
                  layoutField={f}
                  relatedFrom={f.relatedFrom}
                  onPencil={onPencil}
                  forceReadOnly={!!editCtx?.readOnly}
                />
              </div>
            );
          }
          // relatedFrom fields are always read-only — render value only.
          if (f.relatedFrom) {
            return (
              <div key={f.apiName + ':' + f.relatedFrom} className="dg-field">
                {labelEl}
                <div className="value">
                  {renderFieldValue(effectiveSobj, f.apiName, effectiveRecord)}
                </div>
              </div>
            );
          }
          return (
            <div key={f.apiName} className="dg-field">
              {labelEl}
              <InlineEditableField sobj={sobj} recordId={record.Id}
                                   apiName={f.apiName}
                                   value={record[f.apiName]}
                                   meta={meta}
                                   layoutField={f}
                                   onPencil={onPencil}
                                   forceReadOnly={!!editCtx?.readOnly}/>
            </div>
          );
        })}
    </div>
  );

  // Grouped (white container, collapsible header, no inter-section gap) vs the
  // legacy standalone tile (when no editCtx — e.g. a non-RecordPage caller).
  if (grouped) {
    return (
      <div className={'detail-section' + (collapsed ? ' collapsed' : '')}>
        {section.heading && (
          <div className="ds-head" onClick={() => setCollapsed(c => !c)}>
            <span className="ds-chevron" aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="4,6 8,10 12,6"/></svg>
            </span>
            <span className="title">{section.heading}</span>
          </div>
        )}
        {!collapsed && gridBody}
      </div>
    );
  }
  return (
    <div className="tile">
      {section.heading && <div className="tile-header"><span className="title">{section.heading}</span></div>}
      {gridBody}
    </div>
  );
}

/* ============================================================
   G.4 — Record-page inline edit mode
   ============================================================
   Every SectionGrid field cell is wrapped in InlineEditableField.
   Read mode shows renderFieldValue() output with a hover-revealed
   pencil icon; double-click the value or click the pencil to swap
   to the FieldInput layer (Picklist/Lookup/Currency/…) from G.1.

   Interaction model (mirrors Salesforce Lightning detail view):
     - Pencil click OR double-click value  → enter edit
     - Enter (non-textarea)                → commit
     - Esc                                 → cancel, revert draft
     - Blur (click outside)                → commit (or revert if empty required)
     - Required-field empty + commit       → stay in edit, red border, message

   Separation (per project memory feedback_edit_mode_separation):
     - Pencil / inline clicks stay on the INLINE stream.
     - Header "Edit" buttons and row "Edit" actions keep routing
       through customActions.__openEdit → EditRecordModal (unchanged).

   Read-only gating (in priority order):
     1. Layout field declares  readOnly: true
     2. Schema meta is calculated / Formula / Rollup / AutoNumber
     3. !canEditObj(sobj, field)     — field-level perms (H.4)
     4. !canRecordEdit(sobj, id)     — record-level perms (H.4)
     When read-only, the pencil is not rendered and double-click is
     inert — same visual as before G.4.

   NOT included in this slice:
     - Lookup typeahead (G.4 reuses G.1's <select> Lookup input —
       typeahead is queued as a separate follow-up, see task #128)
     - Batch-save across multiple inline edits (per-field commit only)
     - Inline related-list row edit (row actions still route to modal)
   ============================================================ */
function InlineEditableField({sobj, recordId, apiName, value, meta, layoutField, onPencil, forceReadOnly}){
  const [isEditing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [err, setErr] = useState(null);
  const wrapRef = useRef(null);

  // Keep the draft in sync with the underlying record value when we're NOT
  // editing. If an external write lands while the user is actively editing
  // (e.g. the rollup engine refreshes a Subtotal), we preserve their draft.
  useEffect(() => {
    if (!isEditing) setDraft(value);
  }, [value, isEditing]);

  const roBySchema = isFieldReadOnly(meta, apiName, layoutField);
  const roByField  = !canEditObj(sobj, apiName);
  const roByRecord = !canRecordEdit(sobj, recordId);
  const readOnly   = forceReadOnly || roBySchema || roByField || roByRecord;

  // Read-only path — plain value, no hover affordance, no pencil.
  if (readOnly) {
    return <div className="value">{renderFieldValue(sobj, apiName, {[apiName]: value})}</div>;
  }

  const startEdit = () => {
    setDraft(value);
    setErr(null);
    setEditing(true);
  };
  const cancelEdit = () => {
    setDraft(value);
    setErr(null);
    setEditing(false);
  };
  const commitEdit = () => {
    // Required-field guard — mirror EditRecordModal's behavior so the
    // inline path has the same floor of data quality.
    const isEmpty = draft === null || draft === undefined || draft === '';
    if (meta?.required && isEmpty) {
      setErr('This field is required');
      return;
    }
    // No-op guard — don't emit an update event if nothing actually changed.
    if (draft === value || (isEmpty && (value === null || value === undefined || value === ''))) {
      setEditing(false);
      setErr(null);
      return;
    }
    // FIX-12: block re-assigning / clearing a locked Work Order floor plan.
    if (sobj === 'WorkOrder' && (apiName === 'Opportunity_Floor_Plan__c' || apiName === 'Work_Order_Floor_Plan__c')
        && window.__WOFP__ && typeof window.__WOFP__.saveBlockReason === 'function') {
      const _blk = window.__WOFP__.saveBlockReason(recordId, { [apiName]: draft });
      if (_blk) { setErr(_blk); return; }
    }
    try {
      ORG().update(sobj, recordId, { [apiName]: draft });
      setEditing(false);
      setErr(null);
    } catch (e) {
      setErr(e.message || 'Save failed');
    }
  };

  if (isEditing) {
    const isTextArea = meta?.type === 'LongTextArea' || meta?.type === 'TextArea';
    return (
      <div ref={wrapRef}
           className={'iedit ' + (err ? 'iedit-err' : '')}
           onKeyDown={(e) => {
             if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
             else if (e.key === 'Enter' && !isTextArea) { e.preventDefault(); commitEdit(); }
           }}>
        <div className="iedit-input">
          <FieldInput sobj={sobj} apiName={apiName}
                      value={draft} onChange={setDraft}
                      autoFocus layoutField={layoutField}
                      contextRecord={ORG().get(sobj, recordId)}
                      recordId={recordId}/>
        </div>
        <div className="iedit-actions">
          <button type="button" className="iedit-btn iedit-save"
                  title="Save (Enter)" onClick={commitEdit}
                  aria-label="Save">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3,8 6.5,12 13,4"/>
            </svg>
          </button>
          <button type="button" className="iedit-btn iedit-cancel"
                  title="Cancel (Esc)" onClick={cancelEdit}
                  aria-label="Cancel">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/>
              <line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/>
            </svg>
          </button>
        </div>
        {err && <div className="iedit-err-msg">{err}</div>}
      </div>
    );
  }

  // Read mode — clickable value + pencil hover affordance.
  // When onPencil is supplied (G.4b page-wide edit), the pencil / double-click
  // flips the WHOLE tab into edit mode instead of this single field. We pass
  // this field's apiName so the page-wide edit lands focus on the cell the
  // user clicked next to.
  const triggerEdit = onPencil ? () => onPencil(apiName) : startEdit;
  return (
    <div className="iedit-view" onDoubleClick={triggerEdit} title={onPencil ? 'Edit' : 'Double-click to edit'}>
      <div className="iedit-value">
        {renderFieldValue(sobj, apiName, {[apiName]: value})}
      </div>
      <button type="button" className="iedit-pencil"
              title="Edit"
              aria-label={'Edit '+(meta?.label||apiName)}
              onClick={(e)=>{ e.stopPropagation(); triggerEdit(); }}>
        <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M12.146.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-4.5 1.5a.5.5 0 0 1-.632-.632l1.5-4.5a.5.5 0 0 1 .11-.168l10-10zm1.207 1.207L3.79 10.92l-.94 2.82 2.82-.94 9.568-9.568-1.414-1.414z"/>
        </svg>
      </button>
    </div>
  );
}

/* ---------- Address compound cell with inline edit ---------------------
   Display mode: concatenated multi-line address with hover-revealed pencil.
   Edit mode (after pencil click or double-click): the 5 sub-input
   fields expand in place (Street / City / State / Postal Code / Country)
   in the same 2-col grid SectionEditGrid uses, with Save / Cancel
   buttons. Save writes all 5 subfields atomically via ORG().update;
   Cancel reverts the local draft. Mirrors Salesforce Lightning's
   "click pencil → expand compound inline" behavior — no modal pop.

   Read-only gating matches InlineEditableField: any of layoutField.readOnly,
   schema isFieldReadOnly, canEditObj on the COMPOUND, canRecordEdit. We
   don't check per-subfield perms — addresses come/go as a unit in the
   POC. relatedFrom (cross-record display) suppresses edit too.
   --------------------------------------------------------------------- */
function AddressCompoundCell({sobj, recordId, apiName, label, layoutField, relatedFrom, onPencil, forceReadOnly}){
  const [isEditing, setEditing] = useState(false);
  const subs = addressSubFields(apiName);
  const record = ORG().get(sobj, recordId);
  // Local draft of the 5 subfield values — initialized lazily on entry
  // to edit mode so external writes through ORG don't get stomped.
  const [draft, setDraft] = useState(() => {
    const d = {};
    subs.forEach(s => { d[s.apiName] = record?.[s.apiName] ?? ''; });
    return d;
  });
  const [err, setErr] = useState(null);

  const canEdit = !forceReadOnly
    && !relatedFrom
    && !layoutField?.readOnly
    && canRecordEdit(sobj, recordId)
    && canEditObj(sobj, apiName);

  // Display mode helper — the same lines renderAddressValue produces.
  const lines = renderAddressValue(record || {}, apiName);
  const isEmpty = lines.length === 0;

  const startEdit = () => {
    if (!canEdit) return;
    // Re-seed draft from current record on entry.
    const d = {};
    subs.forEach(s => { d[s.apiName] = record?.[s.apiName] ?? ''; });
    setDraft(d);
    setErr(null);
    setEditing(true);
  };
  const cancelEdit = () => {
    setErr(null);
    setEditing(false);
  };
  const commitEdit = () => {
    // Diff against record — only emit fields that actually changed so
    // we don't trip the rollup engine or audit fields needlessly.
    const diff = {};
    let anyChanged = false;
    subs.forEach(s => {
      const before = record?.[s.apiName];
      const after  = draft[s.apiName];
      const bothEmpty = (before == null || before === '') && (after == null || after === '');
      if (!bothEmpty && before !== after) {
        diff[s.apiName] = after;
        anyChanged = true;
      }
    });
    if (!anyChanged) {
      setEditing(false);
      setErr(null);
      return;
    }
    try {
      ORG().update(sobj, recordId, diff);
      setEditing(false);
      setErr(null);
    } catch (e) {
      setErr(e?.message || 'Save failed');
    }
  };

  if (isEditing) {
    return (
      <div className={'iedit addr-iedit ' + (err ? 'iedit-err' : '')}
           onKeyDown={(e) => {
             if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
             // Enter does NOT commit here (the form is multi-field; user
             // tabs through and clicks the green check) — matches the
             // textarea behavior in InlineEditableField.
           }}>
        <div className="addr-edit">
          {subs.map((sub) => {
            const subMeta = SCHEMA()[sobj]?.fields?.[sub.apiName];
            const isStreet = sub.suffix === 'Street';
            return (
              <div key={sub.apiName} className={'addr-sub ' + (isStreet ? 'addr-sub-street' : '')}>
                <div className="fi-sublabel">{sub.label}</div>
                <FieldInput
                  sobj={sobj}
                  apiName={sub.apiName}
                  value={draft[sub.apiName]}
                  onChange={(v) => setDraft(d => ({ ...d, [sub.apiName]: v }))}
                  layoutField={{ apiName: sub.apiName }}
                  contextRecord={draft}
                  recordId={recordId}
                />
              </div>
            );
          })}
        </div>
        <div className="iedit-actions addr-iedit-actions">
          <button type="button" className="iedit-btn iedit-save"
                  title="Save" onClick={commitEdit} aria-label="Save">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3,8 6.5,12 13,4"/>
            </svg>
          </button>
          <button type="button" className="iedit-btn iedit-cancel"
                  title="Cancel (Esc)" onClick={cancelEdit} aria-label="Cancel">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/>
              <line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/>
            </svg>
          </button>
        </div>
        {err && <div className="iedit-err-msg">{err}</div>}
      </div>
    );
  }

  // Read mode — multi-line concatenated address + pencil. Empty-state
  // shows a muted dash (matches renderFieldValue's null behavior).
  // onPencil (G.4b) flips the whole tab into edit instead of this cell; pass
  // the compound apiName so focus lands on this address (its Street sub-input).
  const triggerAddrEdit = onPencil ? () => onPencil(apiName) : startEdit;
  return (
    <div className={'addr-block' + (canEdit ? ' inline-editable' : '')}
         onDoubleClick={canEdit ? triggerAddrEdit : undefined}
         title={canEdit ? 'Edit' : undefined}>
      {isEmpty
        ? <span className="muted">—</span>
        : lines.map((ln, i) => <div key={i}>{ln}</div>)}
      {canEdit && (
        <button className="addr-edit-pencil"
                onClick={(e) => { e.stopPropagation(); triggerAddrEdit(); }}
                title={'Edit ' + (label || apiName)}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 20h9"/>
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
          </svg>
        </button>
      )}
    </div>
  );
}

/* ---------- highlights band ---------- */
function Highlights({sobj, record, layout, scope, actions, path}){
  const s = SCHEMA()[sobj];
  // FSL-mobile $ hide (all users) — highlights listed in layout.mobileHideHighlights drop
  // on the Field Service Mobile shell (window.POC_VIEWPORT === 'mobile'). Desktop unaffected.
  const _mhHi = (_pocFslMobile() && Array.isArray(layout?.mobileHideHighlights) && layout.mobileHideHighlights.length) ? new Set(layout.mobileHideHighlights) : null;
  const fields = (layout?.highlights || (s.compactLayout?.fields||[]).map(n=>({apiName:n})))
    .filter(f => !(_mhHi && _mhHi.has(f.apiName)));
  return (
    <div className="hl">
      <div className="hl-top">
        <Icon sobj={sobj} size={40}/>
        <div style={{flex:1}}>
          <div className="hl-crumb">
            <a onClick={(e)=>{e.preventDefault(); navigate('#/l/'+sobj);}}>{pluralLabel(sobj)}</a> › {record[nameFieldApi(sobj)]}
          </div>
          <div className="hl-title">{record[nameFieldApi(sobj)]}</div>
        </div>
        <div className="hl-actions">{actions}</div>
      </div>
      <div className="hl-fields">
        {fields
          .filter(f => f.apiName !== nameFieldApi(sobj))
          .filter(f => canRead(sobj, f.apiName))
          // T8.M Item F — Alert-variant booleans hide entirely when false.
          // Renders as a red chip when true. Other variants render normally.
          .filter(f => {
            if (f.variant !== 'alert') return true;
            const meta = s.fields?.[f.apiName];
            if (meta?.type !== 'Checkbox') return true;  // only meaningful on booleans
            return !!record[f.apiName];  // hide when false
          })
          .map(f => {
            const meta = s.fields?.[f.apiName];
            const label = f.label || meta?.label || f.apiName;
            if (f.variant === 'alert' && meta?.type === 'Checkbox') {
              return (
                <div key={f.apiName} className="hl-field">
                  <div className="hl-fl">{label}</div>
                  <div className="hl-fv"><span className="hl-alert-chip">Yes</span></div>
                </div>
              );
            }
            return (
              <div key={f.apiName} className="hl-field">
                <div className="hl-fl">{label}</div>
                <div className="hl-fv">{renderFieldValue(sobj, f.apiName, record)}</div>
              </div>
            );
          })}
      </div>
      {path && <div className="hl-path">{path}</div>}
    </div>
  );
}

/* ---------- tab strip ---------- */
function TabStrip({tabs, active, onSwitch}){
  return (
    <div className="tabs">
      {tabs.map(t => (
        <div key={t.id}
             className={'tab '+(active===t.id?'active':'')}
             onClick={()=>onSwitch(t.id)}>{t.label}</div>
      ))}
    </div>
  );
}

/* ---------- related list ---------- */
function RelatedList({sobj, record, def, scope, customActions}){
  usePermsLocal();

  // ALL hooks must be called unconditionally before any early returns.
  const [openActionFor, setOpenActionFor] = useState(null);
  // Salesforce-style preview cap: show the first N rows + a "View All" link
  // that opens the full, record-scoped related list in its own console tab
  // (mirrors prod — it never expands hundreds of rows inline). [Jun-13 review]
  useEffect(()=>{
    if(!openActionFor) return;
    const h = ()=> setOpenActionFor(null);
    window.addEventListener('mousedown', h);
    return ()=> window.removeEventListener('mousedown', h);
  },[openActionFor]);

  const targetObj = def.object;
  const targetSchema = SCHEMA()[targetObj];
  // Silently hide when the target object isn't in the engagement schema.
  // Layouts copied from the SF default template reference many objects
  // (Partner, FeedItem, OpportunityHistory, ...) that won't exist in
  // every engagement's picked set. Rendering an empty "Object X not
  // declared" card adds noise without helping anyone — drop it.
  if(!targetSchema) return null;
  // Gate: no read on the child object → hide the entire related list.
  if(!canRead(targetObj)) return null;

  // Resolve the FK on child → parent. Most lists use record.Id; some (via)
  // resolve through a different field on the parent record.
  let parentId = record.Id;
  if(def.via){
    parentId = resolveValue(def.via, scope);
  }

  // ShowIf
  if(def.showIf && !evalExpr(def.showIf, scope)) return null;

  let rows = ORG().query(targetObj, {
    where: r => r[def.relationship] === parentId,
  });
  // where clause: simple field==value / field!=value
  if(def.where){
    rows = rows.filter(r => evalExpr(def.where, {record: r, ...scope}));
  }
  // orderBy
  if(def.orderBy?.length){
    const o = def.orderBy[0];
    rows = [...rows].sort((a,b) => {
      const av = a[o.field], bv = b[o.field];
      if(av == bv) return 0;
      const cmp = av > bv ? 1 : -1;
      return o.direction === 'desc' ? -cmp : cmp;
    });
  }

  const fireRowAction = (action, row)=>{
    setOpenActionFor(null);
    if(action.handler === 'view'){ navigate('#/o/'+targetObj+'/'+row.Id); return; }
    if(action.handler === 'delete'){
      ORG().delete(targetObj, row.Id);
      pushToast({msg: targetSchema.label+' removed', kind:'info'});
      return;
    }
    if(action.handler === 'customAction' && customActions?.[action.name]){
      customActions[action.name](row);
      return;
    }
    // G.2: row-action Edit falls back to EditRecordModal for targetObj/row.Id
    const isEditLike = action.handler === 'edit'
      || (action.handler === 'noop' && action.label === 'Edit');
    if(isEditLike && customActions?.__openEdit){
      customActions.__openEdit({sobj: targetObj, id: row.Id});
      return;
    }
    if(action.handler === 'noop'){
      pushToast({msg: action.label+' — not wired up in this POC', kind:'info'});
    }
  };

  const fireNewAction = ()=>{
    if(def.newHandler === 'customAction' && customActions?.[def.newActionName]){
      customActions[def.newActionName](record);
      return;
    }
    const route = resolveRoute(def.newRoute, record);
    if(route){ navigate(route); return; }
    // G.2: fallback NewRecordModal for the child sobj, FK pre-populated
    if(customActions?.__openNew){
      const defaults = def.relationship ? {[def.relationship]: parentId} : {};
      customActions.__openNew({sobj: targetObj, defaults, onCreated: null});
      return;
    }
    pushToast({msg: 'New '+targetSchema.label+' — not wired up in this POC', kind:'info'});
  };

  // Gate: create button on a related list requires create on the child sobj.
  const showNew = def.showNew
    && (!def.newShowIf || evalExpr(def.newShowIf, scope))
    && canCreate(targetObj);
  // T8.M — Updated Type comparison to the current picklist value
  // 'New Construction - Production' (was 'Builder - Production' before the
  // schema rename). The 'ifBuilderProd' key name on the layout config is
  // kept for backward compatibility — engagement layouts that key into
  // this variant don't need updating.
  const emptyText = typeof def.emptyMessage === 'string'
    ? def.emptyMessage
    : (def.emptyMessage?.ifBuilderProd && evalExpr("$parent.Type == 'New Construction - Production'", scope))
      ? def.emptyMessage.ifBuilderProd
      : (def.emptyMessage?.else || 'No records');

  // FSL-mobile surface guard. Columns listed in `def.mobileHideFields` are dropped when
  // the active surface is the Field Service Mobile shell — for ALL users (no field-level
  // security; the POC is demoed as the System Administrator). The surface is the app
  // viewport: 'mobile' === FSL Mobile (window.POC_VIEWPORT). Desktop is unaffected, and the
  // (not-yet-wired) generic Salesforce Mobile surface is 'mobile-sf'. Declaring the hidden
  // columns on the related list itself mirrors a surface-specific related list in real SFDC.
  const _fslMobile = (() => { try { return (typeof window !== 'undefined' && window.POC_VIEWPORT && window.POC_VIEWPORT.get() === 'mobile'); } catch(_) { return false; } })();
  const _hideSet = (_fslMobile && Array.isArray(def.mobileHideFields) && def.mobileHideFields.length)
    ? new Set(def.mobileHideFields) : null;
  const fields = _hideSet ? (def.fields || []).filter(f => !_hideSet.has(typeof f === 'string' ? f : (f && f.apiName))) : (def.fields || []);

  // Footer (sum etc.) — drop summaries for hidden columns so no orphan "Subtotal" remains.
  const footer = (def.footer||[]).filter(f => !(_hideSet && _hideSet.has(f.field))).map(f => {
    if(f.kind === 'sum'){
      const sum = rows.reduce((s,r) => s + (Number(r[f.field])||0), 0);
      return {...f, value: sum};
    }
    return f;
  });

  // Preview cap (default 5, Salesforce's default; override per-list via def.previewLimit).
  const PREVIEW = Number(def.previewLimit) > 0 ? Number(def.previewLimit) : 5;
  const overCap = rows.length > PREVIEW;
  const visibleRows = overCap ? rows.slice(0, PREVIEW) : rows;

  return (
    <div className="tile">
      <div className="tile-header">
        <Icon sobj={targetObj} size={20}/>
        <span className="title">{def.label || pluralLabel(targetObj)}</span>
        <span className="count">({rows.length})</span>
        {showNew && (
          <div className="actions">
            <button className={'btn btn-sm '+(def.newVariant==='primary'?'primary':'')}
                    onClick={fireNewAction}>{def.newActionLabel || 'New'}</button>
          </div>
        )}
      </div>
      <div className="tile-body flush">
        {rows.length === 0 ? (
          <div className="rl-empty">{emptyText}</div>
        ) : (
          <table className="rl-table">
            <thead>
              <tr>
                {fields.map(f => {
                  const meta = targetSchema.fields?.[f];
                  const label = meta?.label || f;
                  const numeric = ['Currency','Number','Integer','Percent'].includes(meta?.type);
                  return <th key={f} style={{textAlign: numeric?'right':'left'}}>{label}</th>;
                })}
                {def.rowActions?.length ? <th style={{width:36}}></th> : null}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(row => {
                const isOpen = openActionFor === row.Id;
                return (
                  <tr key={row.Id}>
                    {fields.map(f => {
                      const meta = targetSchema.fields?.[f];
                      const numeric = ['Currency','Number','Integer','Percent'].includes(meta?.type);
                      const isName = f === nameFieldApi(targetObj);
                      return (
                        <td key={f} style={{textAlign: numeric?'right':'left'}}>
                          {isName
                            ? <a className="link" onClick={()=>navigate('#/o/'+targetObj+'/'+row.Id)}>{row[f]}</a>
                            : renderFieldValue(targetObj, f, row)}
                        </td>
                      );
                    })}
                    {def.rowActions?.length ? (() => {
                      // Gate: filter row actions by per-record permission.
                      //   Edit/edit-like → canRecord('edit', ...)
                      //   Delete         → canRecord('delete', ...)
                      //   View / custom  → always allowed (gated by sobj read above).
                      const rowActionsVisible = def.rowActions.filter(ra => {
                        const isEditLike = ra.handler === 'edit'
                          || (ra.handler === 'noop' && ra.label === 'Edit');
                        if(isEditLike) return canRecordEdit(targetObj, row.Id);
                        if(ra.handler === 'delete') return canRecordDelete(targetObj, row.Id);
                        return true;
                      });
                      if(rowActionsVisible.length === 0) return <td style={{width:36}}></td>;
                      return (
                        <td className="rl-row-action" style={{textAlign:'right', paddingRight:6}}>
                          <button className="rl-row-action-btn"
                                  title="Show actions"
                                  onClick={(e)=>{e.stopPropagation(); setOpenActionFor(isOpen ? null : row.Id);}}
                                  onMouseDown={(e)=>e.stopPropagation()}>
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M4 6l4 5 4-5z"/></svg>
                          </button>
                          {isOpen && (
                            <div className="rl-row-menu" onMouseDown={(e)=>e.stopPropagation()}>
                              {rowActionsVisible.map(ra => (
                                <div key={ra.label}
                                     className={'item '+(ra.danger?'danger':'')}
                                     onClick={()=>fireRowAction(ra, row)}>{ra.label}</div>
                              ))}
                            </div>
                          )}
                        </td>
                      );
                    })() : null}
                  </tr>
                );
              })}
            </tbody>
            {footer.length > 0 && (() => {
              // Place each sum under its own column (supports multiple summed
              // columns, e.g. Supplies + Returns + Line Total). The footer label
              // sits right-aligned in the cells just left of the first summed
              // column, preserving the single-sum look.
              const byField = {};
              footer.forEach(f => { if (f.field) byField[f.field] = f; });
              const cols = fields;
              const sumIdxs = cols.map((c,i)=>byField[c]?i:-1).filter(i=>i>=0);
              const minSumIdx = sumIdxs.length ? Math.min(...sumIdxs) : cols.length - 1;
              const base = {padding:'10px 12px', borderTop:'1px solid #dddbda'};
              const fmtSum = (field, val) => {
                const m = targetSchema.fields?.[field];
                return m?.type === 'Currency' ? USD(val) : (Number(val)||0).toLocaleString();
              };
              return (
              <tfoot>
                <tr>
                  {minSumIdx > 0 && (
                    <td colSpan={minSumIdx} style={{...base, textAlign:'right', fontWeight:600, color:'#3e3e3c'}}>
                      {footer[0].label}
                    </td>
                  )}
                  {cols.slice(minSumIdx).map((c) => {
                    const entry = byField[c];
                    const m = targetSchema.fields?.[c];
                    const numeric = ['Currency','Number','Integer','Percent'].includes(m?.type);
                    return (
                      <td key={c} style={{...base, textAlign: numeric?'right':'left', fontWeight:700, color: entry?'#032d60':'#3e3e3c'}}>
                        {entry ? fmtSum(c, entry.value) : ''}
                      </td>
                    );
                  })}
                  {def.rowActions?.length ? <td style={{borderTop:'1px solid #dddbda'}}></td> : null}
                </tr>
              </tfoot>
              );
            })()}
          </table>
        )}
        {overCap && def.relationship && (
          <div onClick={()=> navigate('#/rl/'+sobj+'/'+record.Id+'/'+targetObj+'/'+def.relationship)}
               style={{textAlign:'center', padding:'10px', borderTop:'1px solid #dddbda', color:'#0070d2', fontWeight:600, fontSize:'13px', cursor:'pointer'}}>
            {'View All (' + rows.length + ')'}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- header action button ---------- */
// Stateful Task "Mark Complete" button mirroring Salesforce: clicking Mark
// Complete flips to a filled "✓ Completed"; once the cursor leaves and returns,
// hovering shows "↺ Reopen". It deliberately stays "Completed" right after the
// click (cursor still on the button) — Reopen only appears on a fresh hover.
function TaskCompleteButton({ sobj, record }){
  const [hover, setHover] = useState(false);
  const [justActed, setJustActed] = useState(false);
  if(sobj && record && !canRecordEdit(sobj, record.Id)) return null;
  const isComplete = record?.Status === 'Completed';
  const showReopen = isComplete && hover && !justActed;
  const reopenTarget = () => {
    const meta = SCHEMA()['Task']?.fields?.Status;
    const vals = (meta?.picklistValues || meta?.values || []).map(v => (typeof v === 'string' ? v : v.fullName));
    return ['In Progress','Not Started','Open'].find(s => vals.includes(s)) || vals.find(s => s !== 'Completed') || 'In Progress';
  };
  const onClick = () => {
    if(!record?.Id) return;
    if(!isComplete){
      ORG().update('Task', record.Id, { Status: 'Completed' });
      setJustActed(true);  // stay "Completed" while the cursor is still on the button
      pushToast({ msg: 'Task marked complete', kind: 'success' });
    } else if(showReopen){
      ORG().update('Task', record.Id, { Status: reopenTarget() });
      setJustActed(true);
      pushToast({ msg: 'Task reopened', kind: 'info' });
    }
    // isComplete but showing "Completed" (cursor still on post-click) → no-op
  };
  const label = !isComplete ? 'Mark Complete' : (showReopen ? 'Reopen' : 'Completed');
  const icon  = showReopen ? '↺ ' : '✓ ';
  const cls   = 'btn' + (isComplete && !showReopen ? ' primary' : '');
  return (
    <button
      className={cls}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); setJustActed(false); }}
      title={!isComplete ? 'Mark this task complete' : (showReopen ? 'Reopen this task' : 'Task is complete')}
    >{icon}{label}</button>
  );
}

// Shared dispatch for a header action — used by both the inline buttons and
// the overflow ("▾ More") menu items so behavior is identical wherever an
// action lives.
function fireHeaderAction(action, {sobj, record, customActions}){
  if(action.handler === 'navigate'){
    navigate(resolveRoute(action.route, record));
    return;
  }
  if(action.handler === 'customAction' && customActions?.[action.name]){
    customActions[action.name](record);
    return;
  }
  // Delete → confirm, delete, and return to the object list.
  if(action.handler === 'delete'){
    const lbl = SCHEMA()[sobj]?.label || 'record';
    if(typeof window !== 'undefined' && typeof window.confirm === 'function'
       && !window.confirm('Delete this ' + lbl + '? This can’t be undone.')) return;
    try{
      ORG().delete(sobj, record.Id);
      pushToast({msg: lbl + ' deleted', kind:'success'});
      navigate('#/o/' + sobj);
    }catch(e){
      pushToast({msg: e?.message || 'Delete failed', kind:'error'});
    }
    return;
  }
  // Edit → fallback EditRecordModal.
  const isEditLike = action.handler === 'edit'
    || (action.handler === 'noop' && action.label === 'Edit');
  if(isEditLike && customActions?.__openEdit){
    customActions.__openEdit({});
    return;
  }
  pushToast({msg: action.label+' — not wired up in this POC', kind:'info'});
}

// Visibility gate shared by inline + overflow rendering. Mirrors Salesforce:
// honor showIf/showIfNot and hide Edit/Delete when the user lacks the
// permission on the record.
function headerActionVisible(action, sobj, record, scope){
  if(action.showIf && !evalExpr(action.showIf, scope)) return false;
  if(action.showIfNot && evalExpr(action.showIfNot, scope)) return false;
  const isEditLike = action.handler === 'edit'
    || (action.handler === 'noop' && action.label === 'Edit');
  const isDelete = action.handler === 'delete';
  if(isEditLike && sobj && !canRecordEdit(sobj, record?.Id)) return false;
  if(isDelete  && sobj && !canRecordDelete(sobj, record?.Id)) return false;
  return true;
}

// Inline SVG glyphs for icon-style header actions (action.icon).
function headerActionIcon(name){
  if(name === 'hierarchy'){
    // Account-hierarchy / org-chart glyph (top node → two child nodes).
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="2.5" width="6" height="5" rx="1"/>
        <rect x="2.5" y="16.5" width="6" height="5" rx="1"/>
        <rect x="15.5" y="16.5" width="6" height="5" rx="1"/>
        <path d="M12 7.5v3.5M5.5 16.5v-1.5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1.5"/>
      </svg>
    );
  }
  return null;
}

function HeaderActionButton({sobj, action, record, scope, customActions}){
  if(!headerActionVisible(action, sobj, record, scope)) return null;
  // Stateful Task status button (Mark Complete → Completed → Reopen-on-hover).
  if(action.handler === 'taskComplete') return <TaskCompleteButton sobj={sobj} record={record}/>;
  const fire = () => fireHeaderAction(action, {sobj, record, customActions});
  // Icon-style action (e.g. the Account Hierarchy glyph) — square icon button.
  if(action.icon){
    return (
      <button className="btn hdr-icon-btn" title={action.label} aria-label={action.label} onClick={fire}>
        {headerActionIcon(action.icon)}
      </button>
    );
  }
  const cls = 'btn' + (action.variant==='primary' ? ' primary' : '');
  return <button className={cls} onClick={fire}>{action.label}</button>;
}

/* ====================================================================
   Header action registry + in-app button editor.

   @targets model: each reusable action declares which objects it may
   appear on via a `targets` value — '*' (any object) or an array of API
   names, e.g. {name:'acctHierarchy', targets:['Account']}. This is the
   machine-readable form of the "@targets [Account, Opportunity]"
   frontmatter idea: the editor reads the catalog, filters by the current
   object's targets, and offers matches as an "Add a button" palette.

   register more from engagement code with registerHeaderAction({...}).
   ==================================================================== */
const __headerActionCatalog = [];
function registerHeaderAction(def){
  // def: {name, label, handler, route?, variant?, overflow?, targets:'*'|[obj,...]}
  if(def && def.label) __headerActionCatalog.push(def);
}
function headerActionCatalogFor(sobj){
  return __headerActionCatalog.filter(d =>
    d.targets === '*' || (Array.isArray(d.targets) && d.targets.includes(sobj)));
}
// Default catalog — the standard Lightning header actions (placeholders where
// not wired) plus object-specific entries. Demonstrates @targets: View Account
// Hierarchy only surfaces for Account.
[
  {name:'edit',         label:'Edit',                   handler:'noop',     targets:'*'},
  {name:'delete',       label:'Delete',                 handler:'delete',   targets:'*'},
  {name:'changeOwner',  label:'Change Owner',           handler:'noop',     targets:'*', overflow:true},
  {name:'sharing',      label:'Sharing',                handler:'noop',     targets:'*', overflow:true},
  {name:'printable',    label:'Printable View',         handler:'noop',     targets:'*', overflow:true},
  {name:'editLabels',   label:'Edit Labels',            handler:'noop',     targets:'*', overflow:true},
  {name:'acctHierarchy',label:'View Account Hierarchy', handler:'navigate', route:'#/c/AccountHierarchy?accountId={Id}', targets:['Account'], overflow:true},
].forEach(registerHeaderAction);

// Per-engagement, per-object override persistence (localStorage). The runtime
// already persists console state this way; button arrangements live alongside.
function _hdrOverrideKey(sobj){
  const slug = (typeof MANIFEST === 'function' ? (MANIFEST()||{}).slug : '') || 'eng';
  return 'poc:' + slug + ':hdrActions:' + sobj;
}
function getHeaderActionOverride(sobj){
  try{
    const raw = (typeof localStorage !== 'undefined') && localStorage.getItem(_hdrOverrideKey(sobj));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : null;
  }catch(e){ return null; }
}
function saveHeaderActionOverride(sobj, list){
  try{ if(typeof localStorage !== 'undefined') localStorage.setItem(_hdrOverrideKey(sobj), JSON.stringify(list)); }catch(e){}
}
function clearHeaderActionOverride(sobj){
  try{ if(typeof localStorage !== 'undefined') localStorage.removeItem(_hdrOverrideKey(sobj)); }catch(e){}
}

// Salesforce-style header action bar: most-used actions render inline as
// grouped buttons; any action flagged {"overflow": true} drops into a "▾"
// dropdown (matching prod). The caret is always present so the "Edit Buttons…"
// editor is reachable. Effective list = saved override (if any) else the
// layout's headerActions; the editor reorders / toggles inline⇄overflow /
// adds from the @targets palette / removes, persisting per engagement+object.
function HeaderActions({sobj, record, scope, customActions, actions}){
  const [open, setOpen] = React.useState(false);
  // The effective list comes straight from the layout's headerActions. Button
  // arrangement (order, Inline vs overflow, add/remove) is edited in
  // Setup → Page Layouts → Header Buttons and persisted to the layout JSON —
  // so the layout is the single source of truth (no per-browser override).
  const list = (actions||[]).filter(a => headerActionVisible(a, sobj, record, scope));
  // taskComplete is a stateful inline control — never send it to the menu.
  const inline = list.filter(a => !a.overflow || a.handler === 'taskComplete');
  const menu   = list.filter(a => a.overflow && a.handler !== 'taskComplete');
  return (
    <>
      {inline.map((a,i) => (
        <HeaderActionButton key={'in'+i} sobj={sobj} action={a} record={record} scope={scope} customActions={customActions}/>
      ))}
      {menu.length > 0 && (
        <div className="hdr-more">
          <button className="btn hdr-more-btn" title="More actions" aria-label="More actions"
                  onClick={(e)=>{e.stopPropagation(); setOpen(o=>!o);}}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor"><path d="M4 6l4 5 4-5z"/></svg>
          </button>
          {open && (
            <>
              <div className="hdr-menu-backdrop" onClick={()=>setOpen(false)}/>
              <div className="hdr-menu">
                {menu.map((a,i) => (
                  <div key={'mn'+i}
                       className={'item'+(a.handler==='delete'?' danger':'')}
                       onClick={()=>{ setOpen(false); fireHeaderAction(a, {sobj, record, customActions}); }}>
                    {a.label}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

// Button editor modal — reorder, toggle inline⇄overflow, remove, and add from
// the @targets-filtered palette. Save persists; Reset clears the override.
function HeaderButtonEditor({sobj, list, defaultList, onApply, onClose}){
  const [items, setItems] = React.useState(() => (list||[]).map(a => ({...a})));
  const keyOf = (a) => String(a.label || a.name || '').trim().toLowerCase();
  const move = (i, dir) => setItems(arr => {
    const j = i + dir; if(j < 0 || j >= arr.length) return arr;
    const next = arr.slice(); const t = next[i]; next[i] = next[j]; next[j] = t; return next;
  });
  const toggleOverflow = (i) => setItems(arr => arr.map((a,k)=> k===i ? {...a, overflow: !a.overflow} : a));
  const remove = (i) => setItems(arr => arr.filter((_,k)=> k!==i));
  const present = new Set(items.map(keyOf));
  const palette = headerActionCatalogFor(sobj).filter(c => !present.has(keyOf(c)));
  const add = (c) => setItems(arr => [...arr, {...c}]);
  const label = (typeof SCHEMA==='function' ? (SCHEMA()[sobj]?.label) : null) || sobj;
  return (
    <div className="modal-back" onMouseDown={(e)=>{ if(e.target === e.currentTarget) onClose(); }}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-head"><span className="title">Edit Buttons — {label}</span>
          <button className="modal-close" onClick={onClose}>×</button></div>
        <div className="modal-body">
          <div className="hbe-hint">Drag order with ↑/↓. “Inline” shows the button in the bar; unchecked moves it under the ▾ menu.</div>
          <div className="hbe-list">
            {items.map((a,i)=>(
              <div className="hbe-row" key={i}>
                <div className="hbe-ord">
                  <button className="hbe-mini" disabled={i===0} onClick={()=>move(i,-1)}>↑</button>
                  <button className="hbe-mini" disabled={i===items.length-1} onClick={()=>move(i,1)}>↓</button>
                </div>
                <div className="hbe-label">{a.label}{a.variant==='primary' && <span className="hbe-tag">primary</span>}</div>
                <label className="hbe-toggle"><input type="checkbox" checked={!a.overflow} onChange={()=>toggleOverflow(i)}/> Inline</label>
                <button className="hbe-remove" title="Remove" onClick={()=>remove(i)}>×</button>
              </div>
            ))}
            {items.length===0 && <div className="rl-empty">No buttons. Add from the palette below.</div>}
          </div>
          {palette.length > 0 && (
            <div className="hbe-palette">
              <div className="hbe-palette-title">Add a button (valid for {label})</div>
              {palette.map((c,i)=> <button key={i} className="btn hbe-add" onClick={()=>add(c)}>+ {c.label}</button>)}
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={()=> onApply((defaultList||[]).map(a=>({...a})), true)}>Reset to Default</button>
          <span style={{flex:1}}/>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={()=> onApply(items, false)}>Save</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- path (opportunity stage) ---------- */
function PathBar({sobj, record, pathDef, onAdvance}){
  // Process-track selection + close-stage picker [Matt 2026-06-15]. Hooks first
  // (before the early returns) to satisfy the rules of hooks.
  const [selected, setSelected] = useState(null);   // step the user clicked; null = follow current
  const [closePicker, setClosePicker] = useState(false);
  if(!pathDef) return null;
  const meta = SCHEMA()[sobj]?.fields?.[pathDef.field];
  const rawValues = meta?.picklistValues || meta?.values;
  if(!rawValues) return null;
  // Gate: if the user can't edit this record, the path renders read-only —
  // steps show progress but don't advance; no action button.
  const canAdvance = canRecordEdit(sobj, record.Id) && canEditObj(sobj, pathDef.field);
  let allStages = rawValues.map(v => typeof v === 'string' ? v : v.fullName);
  // Filter by Record Type if the field is the RT-driven process field.
  const rtAllowed = recordTypeAllowedValues(sobj, pathDef.field, record);
  if(Array.isArray(rtAllowed) && rtAllowed.length > 0){
    const set = new Set(rtAllowed);
    // Preserve order from the record type's process if defined; otherwise
    // keep the schema-declared order filtered down.
    const ordered = rtAllowed.filter(s => allStages.includes(s));
    // Ensure current value stays visible even if the RT doesn't list it.
    if(record[pathDef.field] && !set.has(record[pathDef.field])){
      ordered.push(record[pathDef.field]);
    }
    allStages = ordered;
  }
  const excluded = new Set(pathDef.excludeValues||[]);
  const visible = allStages.filter(s => !excluded.has(s));

  // Group by Stage Type: Open stages are individual steps; everything else
  // (Closed/Won, Closed/Lost) collapses into one terminal "Closed" step. Type
  // comes from the picklist value's `type` when present, else inferred by name.
  const pvByName = {};
  (rawValues || []).forEach(v => { if (v && typeof v === 'object' && v.fullName) pvByName[v.fullName] = v; });
  const isClosed = (s) => {
    const t = pvByName[s] && pvByName[s].type;
    return t ? String(t).toLowerCase() !== 'open' : /^closed/i.test(s);
  };
  const CLOSED = '__CLOSED__';
  const openStages   = visible.filter(s => !isClosed(s));
  const closedStages = visible.filter(s => isClosed(s));
  const steps = closedStages.length ? openStages.concat([CLOSED]) : openStages.slice();

  const current = record[pathDef.field];
  const currentIsClosed = isClosed(current);
  const activeStep = currentIsClosed ? CLOSED : current;
  const idxOf = (s) => steps.indexOf(s);
  const activeIdx = idxOf(activeStep);

  // Effective selection — defaults to the active step until the user clicks one.
  const sel = selected != null ? selected : activeStep;
  const selIsClosed = sel === CLOSED;

  // Button label + action keyed off the selected step (mirrors Salesforce):
  //   selected == current        → Mark Stage as Complete (advance to next)
  //   selected is another Open   → Mark as Current Stage (jump to it)
  //   selected is the Closed grp → Select Closed Stage (open the picker)
  let actionLabel = null, actionFn = null;
  if (canAdvance) {
    if (selIsClosed) {
      actionLabel = 'Select Closed Stage';
      actionFn = () => setClosePicker(true);
    } else if (sel === current) {
      actionLabel = 'Mark Stage as Complete';
      const nextStep = steps[idxOf(sel) + 1];
      actionFn = () => { setSelected(null); if (nextStep === CLOSED) setClosePicker(true); else if (nextStep) onAdvance(nextStep); };
    } else {
      actionLabel = 'Mark as Current Stage';
      actionFn = () => { setSelected(null); onAdvance(sel); };
    }
  }

  return (
    <div className="path-wrap">
      <div className="path" style={{flex:1}}>
        {steps.map(s => {
          const idx = idxOf(s);
          const base = idx < activeIdx ? 'completed' : idx === activeIdx ? 'active' : 'pending';
          const selCls = (s === sel && sel !== activeStep) ? ' selected' : '';
          return <div key={s}
                      className={'path-step ' + base + selCls}
                      style={canAdvance ? undefined : {cursor:'default'}}
                      onClick={canAdvance ? (() => setSelected(s)) : undefined}
                      title={s === CLOSED ? 'Closed (Won / Lost)' : s}>{s === CLOSED ? 'Closed' : s}</div>;
        })}
      </div>
      {canAdvance && actionLabel && (
        <button className="path-action" onClick={actionFn}>{actionLabel}</button>
      )}
      {closePicker && (
        <ClosedStagePicker
          options={closedStages}
          current={currentIsClosed ? current : ''}
          onPick={(v) => { setClosePicker(false); setSelected(null); if (v) onAdvance(v); }}
          onClose={() => setClosePicker(false)} />
      )}
    </div>
  );
}

// "Close This Opportunity" picker — choose which Closed/* stage to set when the
// path's grouped "Closed" step is selected (Closed Won / Closed Lost). [Matt 2026-06-15]
function ClosedStagePicker({ options, current, onPick, onClose }){
  const [val, setVal] = useState(current || '');
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div className="modal-head"><span className="title">Close This Opportunity</span>
          <button className="modal-close" onClick={onClose}>×</button></div>
        <div className="modal-body">
          <div style={{ fontSize: 13, fontWeight: 700, color: '#3e3e3c', marginBottom: 6 }}>Stage <span style={{ color: '#c23934' }}>*</span></div>
          <select value={val} onChange={e => setVal(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #c9c7c5', borderRadius: 4, fontSize: 14, background: '#fff' }}>
            <option value="">Select a closed stage…</option>
            {options.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!val} onClick={() => onPick(val)}>Save</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- component slot ---------- */
const __componentRegistry = {};
function registerComponent(name, fn){
  __componentRegistry[name] = fn;
}
function resolveComponent(name){
  return __componentRegistry[name] || null;
}

/* ---------- trigger shim ----------
 * Mirror of registerComponent for engagement-scoped automation files.
 * Forwards to the runtime triggers engine (initialized in index.html step 3d).
 * If automations are disabled in manifest, the engine is null and we no-op
 * with a warning — the automation file still loads cleanly so presenters
 * can flip the module on/off without code churn.
 */
function registerTrigger(spec){
  const t = (typeof window !== 'undefined' && window.__POC__ && window.__POC__.triggers) || null;
  if (!t) {
    console.warn('registerTrigger: triggers engine not initialized — skipping', spec && spec.name);
    return;
  }
  t.register(spec);
}
function ComponentSlot({name, props}){
  const Comp = resolveComponent(name);
  if(!Comp){
    return (
      <div className="tile">
        <div className="tile-header"><span className="title">{name}</span></div>
        <div className="rl-empty">Custom component <code>{name}</code> not registered.<br/>
          <span className="muted" style={{fontSize:11}}>Declared in layout, but no matching file in <code>engagements/{MANIFEST().slug}/components/</code>.</span>
        </div>
      </div>
    );
  }
  return <Comp {...props}/>;
}

/* ---------- generic RecordPage ---------- */
// Per-record open-tab memory. RecordPage stays mounted while navigating
// between records, and common tab ids (details/related/forms) stay valid
// across objects — so without this the active tab "bleeds" from one record
// to the next. Keyed by sobj:id so each record restores its own last tab.
const __recordTabMemory = {};
// G.4b — page-wide inline edit state, persisted per record so the draft
// survives navigation between console subtabs (best-effort, per Bobby's
// Jun-13 spec). Keyed by `${sobj}:${id}`. Shape: { editing, draft }.
const __recordEditMemory = {};

function RecordPage({sobj, id, customActions}){
  useOrg();
  usePermsLocal();
  // Track this open in the per-object recently-viewed-records MRU so the
  // synthesized "Recently Viewed" list view reflects real navigation.
  // lvPushRecentRecord is a global declared in app.jsx (shared script scope).
  useEffect(()=>{
    try { if(typeof lvPushRecentRecord === 'function' && ORG().get(sobj, id)) lvPushRecentRecord(sobj, id); } catch {}
  }, [sobj, id]);
  const layout = LAYOUTS()[sobj];
  const record = ORG().get(sobj, id);
  if(!record) return <div style={{padding:24}}>{sobj} not found</div>;

  // Gate: no read permission on this record → show "no access" fallback.
  // canRecordRead delegates to object-level today, will pick up sharing
  // later. Sobj-level only for now (no OwnerId logic yet).
  if(!canRecordRead(sobj, id)){
    return <NoAccessFallback sobj={sobj}/>;
  }

  // Build the expression scope used by showIf / path / cascades.
  // parentOpp resolves through both the legacy custom Opportunity__c
  // lookup and the standard OpportunityId lookup (Quote, Case, WO).
  const parentOppId = record.Opportunity__c || record.OpportunityId || record.Opportunity_Id__c || null;
  const parentOpp = parentOppId ? ORG().get('Opportunity', parentOppId) : null;
  const parentAccId = record.AccountId || parentOpp?.AccountId;
  const parentAccount = parentAccId ? ORG().get('Account', parentAccId) : null;
  const scope = {
    record, parent: record,
    parentOpp, parentAccount,
  };

  // Tabs — filter by showIf and (T8.E) by recordTypes. Default tab is the one
  // marked default, or first. Tab-level recordTypes filter mirrors the
  // section-level filter from T8.A1: when a tab declares
  // `recordTypes: ["NC_Production","NC_Custom"]`, hide the tab unless the
  // record's RT.DeveloperName is in the list. Lets a single layout file
  // expose an NC-only Cover Sheet tab without authoring a per-RT layout.
  const tabs = (layout?.tabs||[]).filter(t => {
    if (t.showIf && !evalExpr(t.showIf, scope)) return false;
    if (Array.isArray(t.recordTypes) && t.recordTypes.length > 0) {
      const rtApi = sectionRtApiName(sobj, record);
      if (!rtApi || !t.recordTypes.includes(rtApi)) return false;
    }
    return true;
  });
  const defaultTab = tabs.find(t => t.default)?.id || tabs[0]?.id;
  const tabMemKey = sobj + ':' + id;
  const [tab, setTabState] = useState(() => __recordTabMemory[tabMemKey] || defaultTab);
  // Remember the chosen tab against this record so revisiting it restores it.
  const setTab = (t) => { __recordTabMemory[tabMemKey] = t; setTabState(t); };
  // On navigating to a different record, restore that record's remembered tab
  // (or its default). Required because the component instance is reused, so
  // useState alone would keep the previous record's tab.
  useEffect(() => {
    setTabState(__recordTabMemory[tabMemKey] || defaultTab);
  }, [tabMemKey]);
  useEffect(()=>{
    // If the current tab disappears (e.g. QuoteType changed, RT filter), fall back.
    if(tabs.length && !tabs.find(t => t.id === tab)) setTab(defaultTab);
  }, [tab, defaultTab, tabs.length]);

  // ---- G.4b — page-wide inline edit (field sections only) ----------------
  // Clicking any field pencil flips ALL field sections in the active tab into
  // edit mode against ONE shared draft (so dependent picklists recompute live,
  // exactly like the Edit modal's SectionEditGrid). Related lists and embedded
  // components never enter edit. The header "Edit" action stays a SEPARATE
  // modality (its own edit layout / EditRecordModal) — unchanged here.
  // State persists per record in __recordEditMemory so it survives navigation
  // between console subtabs (best-effort). [Jun-13 spec, Bobby]
  const editKey = sobj + ':' + id;
  const [editing, setEditingState] = useState(() => !!__recordEditMemory[editKey]?.editing);
  const [draft, setDraftState] = useState(() => __recordEditMemory[editKey]?.draft || null);
  const [editErrors, setEditErrors] = useState({});
  // QoL: when edit is entered by clicking a field's pencil, remember which field
  // so the matching input auto-focuses after the read→edit flip. Not persisted —
  // focus intent is per-click only.
  const [focusField, setFocusField] = useState(null);
  const persistEdit = (ed, dr) => { __recordEditMemory[editKey] = { editing: ed, draft: dr }; };
  useEffect(() => {
    const mem = __recordEditMemory[editKey];
    setEditingState(!!mem?.editing);
    setDraftState(mem?.draft || null);
    setEditErrors({});
    setFocusField(null);
  }, [editKey]);
  const enterEdit = (ff) => {
    if (!canRecordEdit(sobj, id)) return;
    const d = { ...record };   // full copy → controlling fields present for dependent picklists
    setDraftState(d); setEditingState(true); setEditErrors({}); persistEdit(true, d);
    // ff is the clicked field's apiName when triggered from a pencil; the header
    // "Edit" action calls enterEdit() with no arg (no specific focus target).
    setFocusField(typeof ff === 'string' ? ff : null);
  };
  const setField = (api, v) => {
    setDraftState(prev => { const next = { ...(prev || {}), [api]: v }; persistEdit(true, next); return next; });
  };
  const cancelEdit = () => {
    setEditingState(false); setDraftState(null); setEditErrors({}); persistEdit(false, null);
  };
  const saveEdit = () => {
    const secFields = (tabBlocks(activeTab) || [])
      .filter(b => b.type === 'section')
      .flatMap(b => flatFieldsForSave(sobj, (b.fields || []).filter(f => !f.blank)));
    const errs = validateDraft(sobj, draft || {}, secFields);
    if (Object.keys(errs).length) { setEditErrors(errs); pushToast({ msg: 'Fix the required field(s) before saving.', kind: 'warn' }); return; }
    const diff = {};
    Object.keys(draft || {}).forEach(k => {
      const before = record[k]; const after = draft[k];
      const bothEmpty = (before == null || before === '') && (after == null || after === '');
      if (!bothEmpty && before !== after) diff[k] = after;
    });
    // FIX-12: block re-assigning / clearing a locked Work Order floor plan as a
    // validation error that keeps edit mode open (mirrors required-field behavior).
    if (sobj === 'WorkOrder' && window.__WOFP__ && typeof window.__WOFP__.saveBlockReason === 'function') {
      const _blk = window.__WOFP__.saveBlockReason(id, diff);
      if (_blk) {
        const fe = {};
        if ('Opportunity_Floor_Plan__c' in diff) fe.Opportunity_Floor_Plan__c = _blk;
        if ('Work_Order_Floor_Plan__c' in diff) fe.Work_Order_Floor_Plan__c = _blk;
        setEditErrors(fe);
        if (typeof pushValidationError === 'function') pushValidationError({ message: _blk }, { title: 'Floor plan locked', sobj: 'WorkOrder', action: 'update' });
        return;
      }
    }
    try {
      if (Object.keys(diff).length) ORG().update(sobj, id, diff);
      setEditingState(false); setDraftState(null); setEditErrors({}); persistEdit(false, null);
      pushToast({ msg: Object.keys(diff).length ? 'Record updated.' : 'No changes to save.', kind: 'success' });
    } catch (e) {
      pushToast({ msg: e?.message || 'Save failed', kind: 'error' });
    }
  };
  const editCtx = { editing, draft, setField, enterEdit, errors: editErrors, focusField };

  // Header actions — grouped inline buttons + a "▾" overflow menu (prod parity).
  const actionsEl = (
    <HeaderActions sobj={sobj} record={record} scope={scope}
                   customActions={customActions} actions={layout?.headerActions||[]}/>
  );

  // Path (Opportunity stage).
  const path = layout?.path ? (
    <PathBar sobj={sobj} record={record} pathDef={layout.path}
             onAdvance={(stage) => {
               ORG().update(sobj, id, {[layout.path.field]: stage});
               pushToast({msg: (SCHEMA()[sobj].fields[layout.path.field]?.label || 'Stage')+' updated to '+stage, kind:'info'});
             }}/>
  ) : null;

  // Tab content
  const activeTab = tabs.find(t => t.id === tab);

  return (
    <div>
      <Highlights sobj={sobj} record={record} layout={layout} scope={scope} actions={actionsEl} path={path}/>

      {/* aboveTabs slot (e.g. FloorPlan Cost Rollup) */}
      {(layout?.customComponents||[])
        .filter(c => c.slot === 'aboveTabs')
        .map((c,i) => (
          <div key={i} style={{padding:'12px 16px 0'}}>
            <ComponentSlot name={c.name} props={{record, sobj, id}}/>
          </div>
        ))}

      <TabStrip tabs={tabs} active={tab} onSwitch={setTab}/>
      <div style={{padding:16}}>
        {/* Unified blocks render — sections, related lists, and custom
            components can interleave inside any tab. Consecutive field
            SECTIONS are grouped into one white bordered container (collapsible
            headers, no gray gap between sections — production detail look,
            Jun-13). Related lists + components break the group and render as
            their own tiles, and never enter the page-wide edit mode. */}
        {(() => {
          const blocks = (tabBlocks(activeTab) || [])
            .filter(b => !(b && b.showIf && !evalExpr(b.showIf, scope)));
          const out = [];
          let group = [];
          const flush = () => {
            if (!group.length) return;
            const secs = group; group = [];
            out.push(
              <div className="detail-sections" key={'secs' + out.length}>
                {secs.map((b, j) => (
                  <SectionGrid key={j} sobj={sobj} record={record} section={b}
                               scope={scope} editCtx={editCtx} grouped/>
                ))}
              </div>
            );
          };
          blocks.forEach((b, i) => {
            if (b.type === 'section') { group.push(b); return; }
            flush();
            if (b.type === 'relatedList') {
              out.push(<RelatedList key={'rl' + i} sobj={sobj} record={record} def={b}
                                    scope={scope} customActions={customActions}/>);
            } else if (b.type === 'component') {
              out.push(<ComponentSlot key={'cs' + i} name={b.component}
                                      props={{record, sobj, id, customActions, ...(b.props || {})}}/>);
            }
          });
          flush();
          // When a tab mixes field sections with related lists/components, render
          // them on ONE contiguous white surface (production detail look — the
          // sections and interleaved related lists share a single landmass rather
          // than floating as separate cards on the gray page). Tabs that are
          // purely related lists or a single LWC keep the standalone-tile look.
          const hasSection = blocks.some(b => b.type === 'section');
          return hasSection ? <div className="record-detail">{out}</div> : out;
        })()}

        {/* Sticky Save/Cancel — only when editing AND the active tab actually
            hosts field sections. position:sticky bottom:0 → pins to the
            viewport bottom on overflow, else sits beneath the sections. */}
        {editing && (tabBlocks(activeTab) || []).some(b => b.type === 'section') && (
          <div className="inline-edit-footer">
            {Object.keys(editErrors).length > 0 &&
              <span className="inline-edit-req">Review the required field(s) above.</span>}
            <button className="btn" onClick={cancelEdit}>Cancel</button>
            <button className="btn primary" onClick={saveEdit}>Save</button>
          </div>
        )}
      </div>
    </div>
  );
}

/* Resolve a tab's content into a uniform list of block descriptors. New
   layouts can declare `tab.blocks: [{type, ...}]` directly; older
   layouts use `tab.sections` + `tab.relatedLists` + `tab.customComponents`
   and this helper synthesizes the unified list at render time. Block
   types:
     section     — { type:'section', heading, columns, fields }
     relatedList — { type:'relatedList', object, columns, label?, ... }
     component   — { type:'component', component:'<RegisteredName>',
                     label?, props? } */
function tabBlocks(tab) {
  if (!tab) return [];
  if (Array.isArray(tab.blocks) && tab.blocks.length > 0) {
    return tab.blocks;
  }
  const out = [];
  (tab.sections || []).forEach(s => {
    if (s.relatedList) {
      out.push({ type: 'relatedList', ...s.relatedList });
    } else {
      out.push({ type: 'section', ...s });
    }
  });
  (tab.relatedLists || []).forEach(rl => {
    out.push({ type: 'relatedList', ...rl });
  });
  (tab.customComponents || [])
    .filter(c => c.slot === 'tabContent')
    .forEach(c => {
      out.push({ type: 'component', component: c.name, props: c.props });
    });
  return out;
}

/* ---------- no-access fallback ---------- */
function NoAccessFallback({sobj}){
  const label = SCHEMA()[sobj]?.label || sobj;
  return (
    <div style={{padding:'64px 24px', textAlign:'center'}}>
      <div style={{fontSize:48, marginBottom:12}}>🔒</div>
      <div style={{fontSize:16, fontWeight:600, marginBottom:4}}>Insufficient access</div>
      <div style={{fontSize:13, color:'#706e6b', marginBottom:16}}>
        You don't have permission to view this {label} record.<br/>
        Contact your Salesforce administrator if you need access.
      </div>
      <button className="btn" onClick={()=>history.back()}>Go back</button>
    </div>
  );
}

/* ---------- generic fallback (objects with no layout) ---------- */
function GenericRecordPage({sobj, id}){
  useOrg();
  usePermsLocal();
  // Generic-page Edit modal state. The Edit button here was previously
  // a dead affordance — clicking did nothing. Now it falls back to the
  // EditRecordModal in the same way Details falls back to a generic
  // grid: every sobj gets a working edit path even without a layout.
  // Engagements that ship a layout get WiredRecordPage instead, which
  // has its own edit pipeline (Quick Action + inline edit + field-set
  // gates), so this only fires on objects without layouts.
  const [editOpen, setEditOpen] = React.useState(false);
  const record = ORG().get(sobj, id);
  if(!record) return <div style={{padding:24}}>{sobj} not found</div>;
  if(!canRecordRead(sobj, id)) return <NoAccessFallback sobj={sobj}/>;
  const s = SCHEMA()[sobj];
  const fields = Object.keys(s.fields||{}).filter(f => canRead(sobj, f));
  const showEdit = canRecordEdit(sobj, id);
  return (
    <div>
      <Highlights sobj={sobj} record={record} layout={null} scope={{record}}
                  actions={showEdit ? (
                    <button className="btn" onClick={()=> setEditOpen(true)}>Edit</button>
                  ) : null}/>
      <div style={{padding:16}}>
        <div className="tile">
          <div className="tile-header"><span className="title">Details</span></div>
          <div className="dg dg-compact">
            {fields.map(f => (
              <div key={f} className="dg-field">
                <div className="label">{s.fields[f]?.label || f}</div>
                <div className="value">{renderFieldValue(sobj, f, record)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {editOpen && (
        <EditRecordModal
          sobj={sobj}
          id={id}
          onClose={()=> setEditOpen(false)}
          onSaved={()=> setEditOpen(false)}
        />
      )}
    </div>
  );
}

/* ============================================================
   G.1 — Field-input layer
   ============================================================
   Generic per-type input widgets driven by schema metadata.
   These feed the layout-driven Edit/New modals (G.2) and will
   later power record-page inline edit mode (G.4).

   Conventions honored:
     - meta.type drives the widget shape (Currency → number input,
       Picklist → <select>, Lookup → <select> over ORG records, ...)
     - meta.calculated / meta.type === 'Formula' → rendered
       read-only regardless of layout
     - meta.required marks the field; the SectionEditGrid shows a
       leading red asterisk and validateDraft() enforces it
     - Layout-level overrides: a layout field can opt-in to
       readOnly by setting `"readOnly": true`

   NOT handled here (left to the modal callers):
     - autosave (callers own persistence in onSubmit)
     - cross-field dependent picklists (explicit showIf expressions
       on layout fields would be next, Phase 2)

   L.1 — Lookup typeahead combobox
     - Lookup + MasterDetail fields now delegate to LookupCombobox
       (below), an SLDS-style entity picker with typeahead, recent-
       items panel, keyboard navigation, and a selection "pill" that
       mirrors how Salesforce renders resolved Lookup values inline.
     - Polymorphic lookups (OwnerId, WhoId, WhatId) remain on the
       plain fallback path until we teach the picker to cycle across
       multiple referenceTo targets. Single-object lookups get the
       full experience.
   ============================================================ */

/* Map field meta → <input type=...> for simple scalar widgets */
function inputTypeFor(meta){
  if(!meta) return 'text';
  switch(meta.type){
    case 'Email':    return 'email';
    case 'Phone':    return 'tel';
    case 'Url':      return 'url';
    case 'Number':
    case 'Integer':
    case 'Currency':
    case 'Percent':  return 'number';
    case 'Date':     return 'date';
    case 'DateTime': return 'datetime-local';
    default:         return 'text';
  }
}

/* System-maintained audit fields. Salesforce stamps these on every
   insert/update — there's no user-facing surface where they should be
   editable, even if a layout opts them in. List is the canonical SF
   audit set; LastActivityDate is technically a rollup but listed here
   because it's grouped with audit fields in the UI. */
const AUDIT_FIELDS = new Set([
  'CreatedById', 'CreatedDate',
  'LastModifiedById', 'LastModifiedDate',
  'SystemModstamp',
  'LastActivityDate', 'LastViewedDate', 'LastReferencedDate',
]);

/* Is this field effectively read-only regardless of layout? */
function isFieldReadOnly(meta, apiName, layoutField){
  if(layoutField?.readOnly) return true;
  if(apiName === 'Id') return true;
  // Audit fields — system-maintained, never editable.
  if(AUDIT_FIELDS.has(apiName)) return true;
  if(!meta) return false;
  if(meta.calculated) return true;
  if(meta.type === 'Formula' || meta.type === 'Rollup' || meta.type === 'RollupSummary' || meta.type === 'Summary' || meta.type === 'AutoNumber') return true;
  if(meta.autoNumber) return true;
  return false;
}

/* H.4 field gate — FieldInput and SectionEditGrid call this to decide
   if the active user can *edit* this particular (sobj, field). Returns
   true = editable, false = force read-only. */
function isFieldEditDenied(sobj, apiName){
  return !canEditObj(sobj, apiName);
}

/* Normalize picklist values and apply dependent-picklist filter.
   meta.picklistValues is the canonical schema shape (per CONVENTIONS §1.2).
   meta.values is a legacy alias tolerated here for older blobs.
   K.2 — when meta.controlledBy is present AND contextRecord supplies the
   controlling field's value, filter options to just the allowed branch.
   When the controlling field is empty (e.g. new record, user hasn't
   picked Company yet), fall back to the full union so nothing disappears. */
function picklistOptions(meta, contextRecord, sobj){
  const raw = meta?.picklistValues || meta?.values || [];
  let options = raw.map(v => {
    if(typeof v === 'string') return {value: v, label: v};
    return {value: v.fullName ?? v.value, label: v.label ?? v.fullName ?? v.value};
  });
  const cb = meta?.controlledBy;
  if(cb && contextRecord){
    // Single controlling field (cb.field), or a COMPOSITE of several
    // (cb.fields, joined with '|' in declaration order) — e.g. Job Type keyed
    // by Brand + Department, Job Subtype by Brand + Department + Job Type.
    // If the controlling field(s) aren't all set yet, fall back to the full
    // union so options don't vanish on a half-filled record. [Jun-13]
    const fields = Array.isArray(cb.fields) ? cb.fields : [cb.field];
    const complete = fields.every(f => contextRecord[f] != null && contextRecord[f] !== '');
    const key = fields.map(f => contextRecord[f]).join('|');
    const allowed = (complete && cb.values) ? cb.values[key] : null;
    if(Array.isArray(allowed)){
      const allowSet = new Set(allowed);
      options = options.filter(o => allowSet.has(o.value));
    }
  }
  // Record-Type-driven filtering. If the parent object declares a
  // `recordTypes[].salesProcess` (or `leadProcess`/`supportProcess`) and
  // the field this picklist represents is the process-driven field, filter
  // the options to just the RT's allowed values.
  const rtAllowed = recordTypeAllowedValues(sobj, meta?.apiName, contextRecord);
  if(Array.isArray(rtAllowed) && rtAllowed.length > 0){
    const set = new Set(rtAllowed);
    const filtered = options.filter(o => set.has(o.value));
    // Always preserve the currently-stored value even if the RT's process
    // doesn't include it (a record migrated from another RT shouldn't go
    // null-stage just because the new RT excludes its current Stage).
    if(contextRecord && contextRecord[meta.apiName] != null && contextRecord[meta.apiName] !== ''){
      const cur = contextRecord[meta.apiName];
      if(!set.has(cur)){
        const curOpt = options.find(o => o.value === cur);
        if(curOpt) filtered.push(curOpt);
      }
    }
    options = filtered;
  }
  return options;
}

/* Return the array of picklist values allowed by the record's Record Type
   for the given field, or null if no RT filtering applies. Mapping:
     Opportunity.StageName  ← recordType.salesProcess
     Lead.Status            ← recordType.leadProcess
     Case.Status            ← recordType.supportProcess
*/
function recordTypeAllowedValues(sobj, fieldApi, contextRecord){
  if(!sobj || !fieldApi || !contextRecord) return null;
  const rtId = contextRecord.RecordTypeId;
  if(!rtId) return null;
  const objMeta = SCHEMA()[sobj];
  if(!objMeta || !Array.isArray(objMeta.recordTypes)) return null;
  // Find the RT that matches the record. Compare by the RecordType row's
  // DeveloperName since RT.Id is opaque.
  const rtRow = ORG().get('RecordType', rtId);
  const rtApi = rtRow ? rtRow.DeveloperName : null;
  const rt = rtApi
    ? objMeta.recordTypes.find(r => r.apiName === rtApi)
    : null;
  if(!rt) return null;
  // Map field → process key by sobj.
  const fieldToProcess = {
    Opportunity: { StageName: 'salesProcess' },
    Lead:        { Status:    'leadProcess' },
    Case:        { Status:    'supportProcess' },
  };
  const key = fieldToProcess[sobj]?.[fieldApi];
  if(!key) return null;
  return Array.isArray(rt[key]) ? rt[key] : null;
}

/* ============================================================
   LookupCombobox — SLDS-style Lookup typeahead (L.1)
   ============================================================
   Props:
     value            — current Lookup Id (string or null)
     onChange         — (id|null) => void
     targetObj        — SObject API name (required; caller gates for non-polymorphic)
     secondaryField   — optional field api name to surface on the row's
                        secondary line (e.g. Account → BillingCity).
                        Defaults to the record's Industry/Type-ish field
                        fallback chain below.
     autoFocus        — hint for inline-edit commit-on-open
     placeholder      — input placeholder

   UX:
     - If value resolves to a real record, render a "pill" (icon +
       name + clear ×). Click the pill to re-open and search.
     - When the input is focused with empty text, show up to 5 recent
       records of this target (pulled from ConsoleStore.workspaces).
     - Typing filters ORG().getAll(targetObj) against nameField — case-
       insensitive "starts-with" sorted first, then "contains" — capped
       at 8 hits with a "+N more" footer when truncated.
     - Arrow keys / Enter / Esc navigate + commit + close.
     - Clicking outside closes the dropdown without clearing selection.

   Recent items:
     ConsoleStore tracks opened workspaces as [{sobj, recordId}]. We
     filter to the current target, dedup, and keep the 5 most recent
     — matching how Salesforce populates "Recent Accounts / Opportunities"
     in Lightning Lookup components.
*/
// T8.K.I — `searchFields` prop extends matching beyond the targetObj's
// nameField. Pass an array of field API names (e.g. ['ShippingStreet',
// 'ShippingCity', 'BillingStreet', 'BillingCity', 'Phone']) to let users
// type into the Account lookup against addresses too. The nameField is
// always included; `starts-with` ranking still applies on the nameField
// match so name hits still bubble to the top.
// `secondaryField` accepts either a string (legacy: single field) or
// an array of strings (joined with ", " for the secondary line — useful
// for Street + City). Maps to real Salesforce "Lookup Search Fields"
// configuration on the target object's Search Layout.
// @sf-equivalent: Search Layouts → Lookup Dialogs on the targetObj.
function LookupCombobox({ value, onChange, targetObj, secondaryField, searchFields, filter, autoFocus, placeholder, allowCreate = true, createDefaults }){
  const org = ORG();
  const s = SCHEMA()[targetObj];
  const nameField = nameFieldApi(targetObj);
  const [query, setQuery]   = useState('');
  const [open,  setOpen]    = useState(false);
  const [cursor, setCursor] = useState(0);
  // T8.J — track input rect so the dropdown can use position:fixed and
  // escape any overflow:auto scrolling ancestor (e.g., modal-body).
  const [menuRect, setMenuRect] = useState(null);
  const wrapRef  = useRef(null);
  const inputRef = useRef(null);

  // Auto-focus once on mount when requested — aligns with inline-edit commit flow.
  useEffect(() => {
    if (autoFocus && inputRef.current) inputRef.current.focus();
  }, []);

  // Resolve the currently selected record (if any). Null if dangling.
  const selected = value ? org.get(targetObj, value) : null;
  const selectedLabel = selected ? (selected[nameField] || value) : '';

  // Close on outside click (mousedown so we beat onMouseDown on menu items).
  useEffect(() => {
    function onDoc(e){
      if(wrapRef.current && !wrapRef.current.contains(e.target)
         && !(e.target.closest && e.target.closest('.fi-lkc-menu'))) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  // T8.J — recompute menu rect on open / scroll / resize so the
  // position:fixed dropdown tracks the input's viewport coordinates.
  useEffect(() => {
    if (!open) { setMenuRect(null); return; }
    function recalc(){
      if (!wrapRef.current) return;
      const r = wrapRef.current.getBoundingClientRect();
      setMenuRect({ left: r.left, top: r.bottom + 2, width: r.width });
    }
    recalc();
    window.addEventListener('scroll', recalc, true);
    window.addEventListener('resize', recalc);
    return () => {
      window.removeEventListener('scroll', recalc, true);
      window.removeEventListener('resize', recalc);
    };
  }, [open]);

  // Candidate list — recents when query is empty, filtered set otherwise.
  // T8.H — optional `filter` predicate scopes candidates further (e.g.,
  // RecordType lookups filter to RTs whose SobjectType matches the host).
  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length > 0) {
      let all = org.getAll(targetObj) || [];
      if (typeof filter === 'function') all = all.filter(filter);
      // T8.K.I — extend the matched-fields set when caller declares it.
      const extraFields = Array.isArray(searchFields) ? searchFields : [];
      const matchFields = Array.from(new Set([nameField, ...extraFields]));
      const starts = [];
      const contains = [];
      for (const r of all) {
        const nameLabel = String(r[nameField] || '').toLowerCase();
        let anyMatch = false;
        for (const f of matchFields) {
          const v = String(r[f] == null ? '' : r[f]).toLowerCase();
          if (v && v.includes(q)) { anyMatch = true; break; }
        }
        if (!anyMatch) continue;
        // Name-prefix matches still bubble to the top. Address-only matches
        // sort under the "contains" bucket.
        if (nameLabel.startsWith(q)) starts.push(r);
        else contains.push(r);
      }
      // Alphabetize within each bucket for stable ordering.
      starts.sort((a,b) => String(a[nameField]||'').localeCompare(String(b[nameField]||'')));
      contains.sort((a,b) => String(a[nameField]||'').localeCompare(String(b[nameField]||'')));
      return starts.concat(contains);
    }
    // Recent: newest ConsoleStore workspace entries for this target, deduped.
    const ws = (window.ConsoleStore?.get()?.workspaces || [])
      .filter(x => x && x.sobj === targetObj && x.recordId)
      .slice()
      .reverse();
    const seen = new Set();
    const recents = [];
    for (const w of ws) {
      if (seen.has(w.recordId)) continue;
      seen.add(w.recordId);
      const rec = org.get(targetObj, w.recordId);
      if (rec && (typeof filter !== 'function' || filter(rec))) recents.push(rec);
      if (recents.length >= 5) break;
    }
    return recents;
  }, [query, targetObj, open, filter]);

  const CAP = 8;
  const shown = candidates.slice(0, CAP);
  const overflow = Math.max(0, candidates.length - CAP);

  // Keep cursor inside the shown range when the list changes.
  useEffect(() => { setCursor(0); }, [query, open]);

  function pick(rec){
    onChange(rec.Id);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  }
  function clear(e){
    e.stopPropagation();
    onChange(null);
    setQuery('');
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }
  function onKey(e){
    // IMPORTANT: we stopPropagation on every key we handle ourselves so this
    // combobox never leaks Enter/Escape/arrows to the InlineEditableField
    // wrapper above it (which would commitEdit with the stale raw-Id draft
    // or cancelEdit before the pick lands).
    if(!open){
      if(e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' '){
        e.preventDefault(); e.stopPropagation();
        setOpen(true);
      }
      return;
    }
    if(e.key === 'ArrowDown'){ e.preventDefault(); e.stopPropagation(); setCursor(c => Math.min(c+1, Math.max(0,shown.length-1))); }
    else if(e.key === 'ArrowUp'){ e.preventDefault(); e.stopPropagation(); setCursor(c => Math.max(0, c-1)); }
    else if(e.key === 'Enter'){ e.preventDefault(); e.stopPropagation(); if(shown[cursor]) pick(shown[cursor]); }
    else if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); setOpen(false); }
  }

  // Secondary-line fallback chain when no explicit secondaryField is declared.
  // We try the target's schema-declared nameField neighbors — real Salesforce
  // surfaces Account.Industry, Contact.Title, Opportunity.AccountId.Name etc.
  function resolveSecondary(r){
    // T8.K.I — `secondaryField` accepts either a string (legacy single field)
    // or an array of field API names (joined with ", " — useful for Street + City).
    if (Array.isArray(secondaryField) && secondaryField.length > 0) {
      const parts = secondaryField
        .map(f => r[f])
        .filter(v => v != null && v !== '')
        .map(v => String(v));
      if (parts.length > 0) return parts.join(', ');
    } else if (secondaryField && typeof secondaryField === 'string' && r[secondaryField] != null && r[secondaryField] !== '') {
      return String(r[secondaryField]);
    }
    // Heuristic chain: most-useful-first for common sobjs in WES/Bob's.
    const tries = ['BillingCity','City','ShippingCity','Industry','Title','Type','Status','StageName','Subject'];
    for(const k of tries){
      if(r[k] != null && r[k] !== '') return String(r[k]);
    }
    return s?.label || targetObj;
  }

  const pluralish = (s?.labelPlural) || (typeof pluralLabel === 'function' ? pluralLabel(targetObj) : targetObj);

  // Pill mode: a valid value, the menu is closed, and the user isn't typing.
  const pillMode = selected && !open && !query;

  return (
    <div className="fi-lkc" ref={wrapRef} onKeyDown={onKey}>
      {pillMode ? (
        <div className="fi-lkc-pill"
             tabIndex={0}
             onClick={() => { setOpen(true); setTimeout(() => inputRef.current?.focus(), 0); }}
             onKeyDown={(e)=>{ if(e.key==='Enter' || e.key===' '){ e.preventDefault(); e.stopPropagation(); setOpen(true); setTimeout(()=>inputRef.current?.focus(), 0);} }}
             title="Change selection"
             role="combobox" aria-expanded={open}>
          <div className={'fi-lkc-pill-icon oi-' + targetObj}>{iconInitials(targetObj)}</div>
          <div className="fi-lkc-pill-text">{selectedLabel}</div>
          <button type="button" className="fi-lkc-pill-x"
                  onClick={clear}
                  aria-label="Clear selection"
                  tabIndex={-1}
                  title="Clear">×</button>
        </div>
      ) : (
        <input
          ref={inputRef}
          className="fi-input fi-lkc-input"
          type="text"
          value={query}
          autoFocus={autoFocus}
          placeholder={placeholder || `Search ${pluralish}…`}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
        />
      )}
      {open && (
        <div className="fi-lkc-menu" role="listbox"
             style={menuRect ? {
               position: 'fixed',
               left:  menuRect.left,
               top:   menuRect.top,
               width: menuRect.width,
               right: 'auto',
             } : undefined}>
          {query.trim() === '' && shown.length > 0 && (
            <div className="fi-lkc-menu-header">Recent {pluralish}</div>
          )}
          {shown.length === 0 && (
            <div className="fi-lkc-menu-empty">
              {query.trim() === '' ? `No recent ${pluralish}` : 'No matches'}
            </div>
          )}
          {shown.map((r, i) => (
            <div key={r.Id}
                 className={'fi-lkc-item' + (i === cursor ? ' fi-lkc-item-active' : '')}
                 onMouseDown={(e) => { e.preventDefault(); pick(r); }}
                 onMouseEnter={() => setCursor(i)}
                 role="option"
                 aria-selected={i === cursor}>
              <div className={'fi-lkc-item-icon oi-' + targetObj}>{iconInitials(targetObj)}</div>
              <div className="fi-lkc-item-text">
                <div className="fi-lkc-item-primary">{r[nameField] || r.Id}</div>
                <div className="fi-lkc-item-secondary">{resolveSecondary(r)}</div>
              </div>
            </div>
          ))}
          {overflow > 0 && (
            <div className="fi-lkc-menu-footer">+{overflow} more — refine your search</div>
          )}
          {allowCreate && canCreate(targetObj) && !SCHEMA()[targetObj]?.isSetupObject && (
            <div className="fi-lkc-item" style={{borderTop:'1px solid #f3f3f2',color:'#0070d2',fontWeight:500}}
              onMouseDown={e => {
                e.preventDefault();
                setOpen(false);
                if(typeof window.__openNewRecord === 'function'){
                  // Default the new record's Owner to the current user (standard
                  // "New" behaviour) so an inline-created record is never ownerless.
                  const _uid = (org.getActiveUserId && org.getActiveUserId())
                    || (window.__POC__ && window.__POC__.manifest && window.__POC__.manifest.defaults && window.__POC__.manifest.defaults.activeUserId)
                    || null;
                  // Merge any caller-supplied create defaults (e.g. AccountId for a
                  // new Contact created inside the opportunity flow — B1) on top of
                  // the Owner default.
                  const _defs = { ...((_uid && SCHEMA()[targetObj]?.fields?.OwnerId) ? { OwnerId: _uid } : {}), ...(createDefaults || {}) };
                  window.__openNewRecord({
                    sobj: targetObj,
                    defaults: _defs,
                    onCreated: (newId) => { if(newId) onChange(newId); },
                  });
                }
              }}>
              <div className={'fi-lkc-item-icon oi-' + targetObj} style={{background:'#0070d2'}}>+</div>
              <div className="fi-lkc-item-text">
                <div className="fi-lkc-item-primary">New {(SCHEMA()[targetObj]?.label) || targetObj}</div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ============================================================
   PolymorphicLookupCombobox — type chip + LookupCombobox

   Renders the Salesforce-real polymorphic Lookup UI:

     [icon ▾] [Search Accounts… ]

   Left chip: shows the icon of the currently selected target sobj.
   Click it to open a dropdown of the polymorphicReferenceTo options
   (each row labeled by the target's pluralLabel). Picking a type
   re-scopes the inner LookupCombobox to that sobj.

   Commit semantics: when the inner LookupCombobox emits a record pick,
   we directly write *both* the polymorphic Id (e.g. WhatId) and the
   sidecar Type__c (e.g. WhatType__c) onto the record via ORG().update.
   This matches Salesforce's atomic write semantics for polymorphic
   lookups and means the InlineEditableField wrapper's commitEdit
   becomes a no-op (the value matches the saved value at that point).

   Props:
     value             — current Id (string or null)
     onChange          — (id|null) => void  — used to update the wrapper's
                         draft state for visual consistency.
     sobj              — host SObject API name (Task / Event)
     recordId          — host record Id; required so we can persist the
                         sidecar type alongside the Id.
     apiName           — the polymorphic field's API name (e.g. WhatId).
                         Sidecar is derived: WhatId → WhatType__c.
     polymorphicTargets— array of candidate target sobj API names.
     contextRecord     — full record snapshot — used to read the current
                         WhatType__c so we can pre-select the type chip.
   ============================================================ */
function PolymorphicLookupCombobox({
  value, onChange, sobj, recordId, apiName,
  polymorphicTargets, contextRecord, autoFocus, placeholder
}){
  const sidecarApi = apiName.replace(/Id$/, 'Type__c');
  // Determine the initially-selected target. Resolution order:
  //  1. The sidecar value if present and valid.
  //  2. Match the current value's keyPrefix against any candidate.
  //  3. Fall back to the first candidate.
  const initialTarget = (() => {
    const s = contextRecord ? contextRecord[sidecarApi] : null;
    if (s && polymorphicTargets.includes(s)) return s;
    if (typeof value === 'string' && value.length >= 3) {
      const prefix = value.slice(0, 3);
      for (const t of polymorphicTargets) {
        if (SCHEMA()[t]?.keyPrefix === prefix) return t;
      }
    }
    return polymorphicTargets[0];
  })();

  const [target, setTarget] = useState(initialTarget);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const wrapRef = useRef(null);

  // Close the type menu on outside click.
  useEffect(() => {
    function onDoc(e){
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setTypeMenuOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const onPickType = (newTarget) => {
    setTypeMenuOpen(false);
    if (newTarget === target) return;
    // Switching type clears the current Id (the old Id refers to a
    // different sobj). Write the cleared Id + the new sidecar type
    // atomically to ORG so the change is durable.
    setTarget(newTarget);
    if (recordId) {
      ORG().update(sobj, recordId, {
        [apiName]: null,
        [sidecarApi]: newTarget,
      });
    }
    onChange(null);
  };

  // When a record is picked from the inner LookupCombobox, persist
  // both the Id and the sidecar Type atomically.
  const onPickRecord = (id) => {
    if (recordId) {
      const patch = { [apiName]: id };
      if (id) patch[sidecarApi] = target;
      // Don't clear sidecar on null — keep the user's last type pick
      // so re-opening the editor stays scoped to the right sobj.
      ORG().update(sobj, recordId, patch);
    }
    onChange(id);
  };

  // Show the value as belonging to its actual stored type, even if
  // the user has the type chip pointed elsewhere temporarily.
  const valueSobj = (() => {
    if (!value) return target;
    const s = contextRecord ? contextRecord[sidecarApi] : null;
    if (s && polymorphicTargets.includes(s)) return s;
    if (typeof value === 'string' && value.length >= 3) {
      const prefix = value.slice(0, 3);
      for (const t of polymorphicTargets) {
        if (SCHEMA()[t]?.keyPrefix === prefix) return t;
      }
    }
    return target;
  })();

  const targetLabel = (t) => SCHEMA()[t]?.pluralLabel || pluralLabel(t);

  return (
    <div className="fi-poly-wrap" ref={wrapRef}>
      <button type="button"
              className="fi-poly-chip"
              onClick={() => setTypeMenuOpen(o => !o)}
              title={`Pick a related-to type (current: ${targetLabel(target)})`}
              aria-haspopup="listbox" aria-expanded={typeMenuOpen}>
        <div className={'fi-poly-chip-icon oi-' + target}>{iconInitials(target)}</div>
        <span className="fi-poly-chip-caret">▾</span>
      </button>
      {typeMenuOpen && (
        <div className="fi-poly-type-menu" role="listbox">
          {polymorphicTargets.map(t => (
            <div key={t}
                 className={'fi-poly-type-item' + (t === target ? ' fi-poly-type-item-active' : '')}
                 onMouseDown={(e) => { e.preventDefault(); onPickType(t); }}
                 role="option"
                 aria-selected={t === target}>
              <div className={'fi-poly-type-item-icon oi-' + t}>{iconInitials(t)}</div>
              <div className="fi-poly-type-item-text">{targetLabel(t)}</div>
            </div>
          ))}
        </div>
      )}
      <div className="fi-poly-lkc">
        <LookupCombobox
          value={value && valueSobj === target ? value : null}
          onChange={onPickRecord}
          targetObj={target}
          autoFocus={autoFocus}
          placeholder={placeholder || `Search ${targetLabel(target)}…`}/>
      </div>
    </div>
  );
}

/* Single generic field input — dispatches on meta.type.
   contextRecord (optional) — the full record draft or saved snapshot;
   used by Picklist/MultiselectPicklist to evaluate `controlledBy`
   (dependent picklist) rules. Safe to omit — falls back to full options. */
function FieldInput({sobj, apiName, value, onChange, disabled, autoFocus, layoutField, placeholder, contextRecord, recordId}){
  const meta = SCHEMA()[sobj]?.fields?.[apiName];
  // H.4 gate: if the user lacks field-level edit, force read-only.
  //   - With empty FieldPermissions (today), this inherits object-level
  //     edit — so Product2 fields go RO for Bobby, Account fields stay RW.
  //   - When FP rows are added later, this automatically becomes field-scoped.
  const permissionDenied = isFieldEditDenied(sobj, apiName);
  const ro = disabled || isFieldReadOnly(meta, apiName, layoutField) || permissionDenied;

  if(ro){
    return (
      <div className="fi-readonly">
        {renderFieldValue(sobj, apiName, {[apiName]: value})}
      </div>
    );
  }

  if(!meta){
    return (
      <input className="fi-input" type="text"
             value={value ?? ''}
             autoFocus={autoFocus}
             placeholder={placeholder || ''}
             onChange={e => onChange(e.target.value)}/>
    );
  }

  switch(meta.type){
    case 'Checkbox':
    case 'Boolean':
      return (
        <div className="fi-checkbox">
          <input type="checkbox"
                 checked={Boolean(value)}
                 onChange={e => onChange(e.target.checked)}/>
        </div>
      );

    case 'Picklist': {
      const opts = picklistOptions(meta, contextRecord, sobj);
      return (
        <select className="fi-select"
                autoFocus={autoFocus}
                value={value ?? ''}
                onChange={e => onChange(e.target.value || null)}>
          <option value="">--None--</option>
          {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }

    case 'MultiselectPicklist': {
      const opts = picklistOptions(meta, contextRecord, sobj);
      const arr = Array.isArray(value)
        ? value
        : (value ? String(value).split(';').filter(Boolean) : []);
      return (
        <select className="fi-select fi-multi" multiple
                value={arr}
                onChange={e => {
                  const sel = Array.from(e.target.selectedOptions).map(o => o.value);
                  onChange(sel.length ? sel.join(';') : null);
                }}>
          {opts.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    }

    case 'Lookup':
    case 'MasterDetail': {
      // Polymorphic Lookups (Task.WhatId, Task.WhoId, Event.WhatId/WhoId)
      // declare polymorphicReferenceTo: [...] instead of referenceTo. They
      // need a left-side type chip so the user can choose which target sobj
      // to search in. Sidecar Type__c picklist is written alongside the Id
      // when a record is picked.
      if(Array.isArray(meta.polymorphicReferenceTo) && meta.polymorphicReferenceTo.length > 0){
        return (
          <PolymorphicLookupCombobox
            value={value}
            onChange={onChange}
            sobj={sobj}
            recordId={recordId}
            apiName={apiName}
            polymorphicTargets={meta.polymorphicReferenceTo}
            contextRecord={contextRecord}
            autoFocus={autoFocus}
            placeholder={placeholder}/>
        );
      }
      const target = meta.referenceTo;
      // Missing-referenceTo fallback — plain text input so the modal flow
      // doesn't crash if a Lookup field somehow has no target declared.
      if(!target){
        return <input className="fi-input" type="text" value={value ?? ''}
                      onChange={e => onChange(e.target.value || null)}
                      placeholder="(no referenceTo on field)"/>;
      }
      // T8.H — When the target is RecordType, scope the picker to RTs
      // for the host sobj. Without this, "New ..." matches every
      // RecordType in the org (e.g. typing "New" on a WO surfaces
      // both Opportunity and WorkOrder NC RTs).
      const filter = (target === 'RecordType' && sobj)
        ? (r => r.SobjectType === sobj && r.IsActive !== false)
        : scopedLookupFilter(sobj, apiName, target, contextRecord);   // FIX-5
      return (
        <LookupCombobox
          value={value}
          onChange={onChange}
          targetObj={target}
          secondaryField={meta.lookupSecondaryField}
          filter={filter}
          autoFocus={autoFocus}
          placeholder={placeholder}/>
      );
    }

    case 'LongTextArea':
    case 'TextArea':
      return (
        <textarea className="fi-textarea"
                  rows={meta.type === 'LongTextArea' ? 5 : 3}
                  maxLength={meta.length || undefined}
                  value={value ?? ''}
                  autoFocus={autoFocus}
                  placeholder={placeholder || ''}
                  onChange={e => onChange(e.target.value)}/>
      );

    case 'Number':
    case 'Integer':
    case 'Currency':
    case 'Percent': {
      const step = meta.type === 'Integer'
        ? 1
        : (meta.scale ? Math.pow(10, -meta.scale) : 0.01);
      return (
        <input className="fi-input fi-num" type="number"
               step={step}
               value={value ?? ''}
               autoFocus={autoFocus}
               placeholder={placeholder || ''}
               onChange={e => {
                 const v = e.target.value;
                 onChange(v === '' ? null : Number(v));
               }}/>
      );
    }

    case 'Date':
      return (
        <input className="fi-input" type="date"
               value={value ? String(value).slice(0,10) : ''}
               onChange={e => onChange(e.target.value || null)}/>
      );

    case 'DateTime':
      return (
        <input className="fi-input" type="datetime-local"
               value={value ? String(value).slice(0,16) : ''}
               onChange={e => onChange(e.target.value || null)}/>
      );

    case 'Geolocation': {
      // Compound lat/long editor — two labeled numeric inputs. Value is an
      // object {latitude, longitude}; emit the whole object on each change so
      // the record stores a single compound value (no companion fields).
      const geo = (value && typeof value === 'object') ? value : {};
      const num = (v) => (v === '' ? null : Number(v));
      const emit = (patch) => {
        const next = {...geo, ...patch};
        const empty = (next.latitude == null || next.latitude === '') &&
                      (next.longitude == null || next.longitude === '');
        onChange(empty ? null : next);
      };
      return (
        <div className="geo-edit">
          <div className="geo-sub">
            <div className="fi-sublabel">Latitude</div>
            <input className="fi-input fi-num" type="number" step="0.0000000001"
                   value={geo.latitude ?? ''}
                   autoFocus={autoFocus}
                   onChange={e => emit({latitude: num(e.target.value)})}/>
          </div>
          <div className="geo-sub">
            <div className="fi-sublabel">Longitude</div>
            <input className="fi-input fi-num" type="number" step="0.0000000001"
                   value={geo.longitude ?? ''}
                   onChange={e => emit({longitude: num(e.target.value)})}/>
          </div>
        </div>
      );
    }

    default:
      return (
        <input className="fi-input"
               type={inputTypeFor(meta)}
               maxLength={meta.length || undefined}
               value={value ?? ''}
               autoFocus={autoFocus}
               placeholder={placeholder || ''}
               onChange={e => onChange(e.target.value)}/>
      );
  }
}

/* Section grid mirror — same field set as SectionGrid, rendered as
   inputs. Returns draft changes through onChange(apiName, value).

   Callers pass:
     sobj         — SObject API name
     section      — layout section ({heading, columns, fields})
     draft        — current working record (starts as {...record} or {})
     onChange     — (apiName, value) => void
     errors       — optional map of apiName → error message
*/
function SectionEditGrid({sobj, section, draft, onChange, errors}){
  // H.4 gate: hide unreadable fields. Edit-denied fields still render but
  // go disabled (FieldInput enforces it). This avoids fields vanishing
  // mid-flow in an open modal.
  const visibleFields = (section.fields||[]).filter(f => f.blank ? true : canRead(sobj, f.apiName));
  if(visibleFields.filter(f => !f.blank).length === 0) return null;
  return (
    <div className="tile">
      {section.heading && (
        <div className="tile-header"><span className="title">{section.heading}</span></div>
      )}
      <div className="dg dg-edit" style={{gridTemplateColumns: `repeat(${section.columns||2}, 1fr)`}}>
        {visibleFields.map((f, _bi) => {
          // Blank Space — empty grid cell (layout editor); preserves alignment.
          if (f.blank) return <div key={'__blank'+_bi} className="dg-field dg-blank" aria-hidden="true" />;
          const meta = SCHEMA()[sobj]?.fields?.[f.apiName];
          const label = meta?.label || f.apiName;
          const required = meta?.required || f.required;
          const err = errors?.[f.apiName];
          // M.0.4: Address compound — expand to 5 stacked sub-inputs, each
          // writing to its own flat subfield. We honor MD-style required
          // (compound.required → street required only, POC convention).
          if(meta?.type === 'Address'){
            const subs = addressSubFields(f.apiName);
            return (
              <div key={f.apiName} className="dg-field fi-row addr-group">
                <div className="label">
                  {required && <span className="fi-req">*</span>}{label}
                </div>
                <div className="value">
                  <div className="addr-edit">
                    {subs.map((sub, i) => {
                      const subMeta = SCHEMA()[sobj]?.fields?.[sub.apiName];
                      const subErr  = errors?.[sub.apiName];
                      const isStreet = sub.suffix === 'Street';
                      return (
                        <div key={sub.apiName} className={'addr-sub '+(isStreet?'addr-sub-street':'')+(subErr?' fi-err':'')}>
                          <div className="fi-sublabel">{sub.label}</div>
                          <FieldInput
                            sobj={sobj}
                            apiName={sub.apiName}
                            value={draft[sub.apiName]}
                            onChange={(v) => onChange(sub.apiName, v)}
                            layoutField={{apiName: sub.apiName}}
                            contextRecord={draft}
                          />
                          {subErr && <div className="fi-err-msg">{subErr}</div>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          }
          return (
            <div key={f.apiName} className={'dg-field fi-row '+(err?'fi-err':'')}>
              <div className="label">
                {required && <span className="fi-req">*</span>}{label}
              </div>
              <div className="value">
                <FieldInput
                  sobj={sobj}
                  apiName={f.apiName}
                  value={draft[f.apiName]}
                  onChange={(v) => onChange(f.apiName, v)}
                  layoutField={f}
                  contextRecord={draft}
                />
                {err && <div className="fi-err-msg">{err}</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* M.0.4: expand any Address compound entries in a field list into their
   5 flat subfield entries. Returns a new list with compounds replaced by
   {apiName: '<Prefix>Street'}, '<Prefix>City', etc. Non-compound entries
   pass through unchanged. Used by Edit/New modal submit + validation so
   diffs and required-checks hit the real underlying fields. */
function flatFieldsForSave(sobj, fieldList){
  const s = SCHEMA()[sobj];
  const out = [];
  (fieldList||[]).forEach(f => {
    const meta = s?.fields?.[f.apiName];
    if(meta?.type === 'Address'){
      const subs = addressSubFields(f.apiName);
      subs.forEach((sub, i) => {
        const isStreet = sub.suffix === 'Street';
        out.push({
          apiName: sub.apiName,
          // Propagate compound required → street only (SFDC convention).
          required: isStreet && (meta.required || f.required) || undefined,
        });
      });
      return;
    }
    out.push(f);
  });
  return out;
}

/* Shallow validator: required + numeric sanity. Returns {apiName: msg}. */
function validateDraft(sobj, draft, fieldList){
  const errors = {};
  const s = SCHEMA()[sobj];
  (fieldList||[]).forEach(f => {
    const meta = s?.fields?.[f.apiName];
    if(!meta) return;
    if(f.readOnly || isFieldReadOnly(meta, f.apiName, f)) return;
    const val = draft[f.apiName];
    const isEmpty = val === null || val === undefined || val === '';
    if((meta.required || f.required) && isEmpty){
      errors[f.apiName] = (meta.label || f.apiName) + ' is required';
      return;
    }
    if(!isEmpty && ['Number','Integer','Currency','Percent'].includes(meta.type)){
      if(isNaN(Number(val))) errors[f.apiName] = 'Must be a number';
    }
  });
  return errors;
}

/* Collect the ordered field list declared for Edit UX from a layout:
   sections → fields[]. Skips duplicates (first occurrence wins). */
function collectLayoutFields(layout){
  const seen = new Set();
  const out = [];
  (layout?.tabs || []).forEach(tab => {
    (tab.sections || []).forEach(s => {
      (s.fields || []).forEach(f => {
        if(!seen.has(f.apiName)){
          seen.add(f.apiName);
          out.push(f);
        }
      });
    });
  });
  return out;
}
