/* ============================================================
   OfpEquipmentSheet — Equipment sheet tile rendered as the
   "Floor Plan Sheet" tab on an Opportunity_Floor_Plan__c page.

   Two stacked sections:
     1. Equipment grid — 8 click-to-edit fields that store the
        text values stamped by snapshotFpToOfp at create time.
     2. Subtotals strip — 3-up Equipment / Labor+Supplies /
        Total Per Lot numbers pulled directly from the OFP record.

   Props: {record}  — the OFP record (slot contract)
   ============================================================ */

function _OfpInlineField({sobj, id, field, placeholder}){
  useOrg();
  const rec = org.get(sobj, id);
  const [editing, setEditing] = React.useState(false);
  const [val, setVal] = React.useState(rec?.[field] ?? '');
  React.useEffect(() => { setVal(rec?.[field] ?? ''); }, [id, field, rec?.[field]]);
  if(!rec) return null;
  if(!editing){
    return (
      <div
        onClick={() => setEditing(true)}
        style={{cursor:'pointer',padding:'2px 4px',borderRadius:3,minHeight:18}}
        onMouseEnter={e => e.currentTarget.style.background = '#f3f9ff'}
        onMouseLeave={e => e.currentTarget.style.background = ''}
      >
        {rec[field] || <span className="muted">{placeholder || 'Click to edit'}</span>}
      </div>
    );
  }
  const save = () => {
    org.update(sobj, id, {[field]: val});
    setEditing(false);
    pushToast({msg: field.replace(/__c$/, '').replace(/_/g, ' ') + ' updated', kind: 'info'});
  };
  return (
    <div style={{display:'flex',gap:4}}>
      <input
        value={val}
        onChange={e => setVal(e.target.value)}
        autoFocus
        style={{flex:1,padding:'4px 6px',border:'1px solid #1b96ff',borderRadius:3,fontSize:13}}
        onKeyDown={e => { if(e.key === 'Enter') save(); if(e.key === 'Escape'){ setVal(rec[field] || ''); setEditing(false); } }}
      />
      <button className="btn btn-sm primary" onClick={save}>Save</button>
      <button className="btn btn-sm" onClick={() => { setVal(rec[field] || ''); setEditing(false); }}>Cancel</button>
    </div>
  );
}

function OfpEquipmentSheet({record}){
  useOrg();
  const rec = record;
  if(!rec?.Id) return null;

  // Equipment fields — label + OFP field API name.
  const rows = [
    ['Heat Pump / Outdoor Unit', 'Primary_Heat_Pump__c'],
    ['Furnace',                  'Primary_Furnace__c'],
    ['Coil',                     'Primary_Coil__c'],
    ['Air Handler',              'Primary_Air_Handler__c'],
    ['Water Heater',             'Water_Heater__c'],
    ['Gas Piping',               'Gas_Piping__c'],
    ['Jumper Duct',              'Jumper_Duct__c'],
    ['Thermostat',               'Thermostat__c'],
  ];

  return (
    <div className="tile">
      <div className="tile-header">
        <span className="title">Equipment Sheet</span>
        <span className="count">Per-lot configuration · snapshot from Floor Plan</span>
      </div>
      <div style={{padding:12}}>
        <div style={{display:'grid',gridTemplateColumns:'180px 1fr',gap:'8px 16px',fontSize:13}}>
          {rows.map(([label, field]) => (
            <React.Fragment key={field}>
              <div style={{fontWeight:600,color:'#3e3e3c',padding:'8px 0',borderBottom:'1px solid #f3f3f3'}}>{label}</div>
              <div style={{padding:'6px 0',borderBottom:'1px solid #f3f3f3'}}>
                <_OfpInlineField sobj="Opportunity_Floor_Plan__c" id={rec.Id} field={field}/>
              </div>
            </React.Fragment>
          ))}
        </div>
        <div style={{marginTop:16,display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:16,paddingTop:12,borderTop:'1px solid #dddbda'}}>
          <div>
            <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>EQUIPMENT SUBTOTAL</div>
            <div style={{fontSize:18,fontWeight:700,color:'#032d60'}}>{USD(rec.Equipment_Subtotal__c)}</div>
          </div>
          <div>
            <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>LABOR + SUPPLIES</div>
            <div style={{fontSize:18,fontWeight:700,color:'#032d60'}}>{USD(rec.Labor_Subtotal__c)}</div>
          </div>
          <div>
            <div style={{fontSize:11,color:'#706e6b',fontWeight:600,letterSpacing:.3}}>TOTAL PER LOT</div>
            <div style={{fontSize:18,fontWeight:700,color:'#04844b'}}>{USD(rec.Total_Per_Lot__c)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

registerComponent('OfpEquipmentSheet', OfpEquipmentSheet);
