// MarkAssetReplaced — set an existing Asset's Status to 'Replaced'.
//
// Diagram (FS Combined Retail Process V2 — service completion): "If they were
// servicing existing assets that were replaced, they mark those assets as
// Replaced." Asset.Status already includes 'Replaced'; nothing set it before.
//
// Launched from the Asset record page header action "Mark Replaced". Sets
// Status -> 'Replaced' and appends a dated note to the Asset Description (no new
// schema field needed). Idempotent-friendly (warns if already Replaced).
//
// @salesforce-equivalent: QuickAction / ScreenFlow (MarkAssetReplaced)
// @invoked-from: Asset record page — "Mark Replaced" header action button

(function () {

function MarkAssetReplaced({ record, sobj, id, onClose }) {
  useOrg();
  const asset = record || (id ? ORG().get('Asset', id) : null);
  if (!asset) return null;

  const already = asset.Status === 'Replaced';
  const [notes, setNotes] = React.useState('');
  const [step, setStep] = React.useState('form'); // 'form' | 'done'

  function submit() {
    // Local date (not toISOString, which is UTC and rolls to tomorrow on an
    // evening run) so the appended note reflects the day the tech marked it.
    const _n = new Date();
    const today = `${_n.getFullYear()}-${String(_n.getMonth() + 1).padStart(2, '0')}-${String(_n.getDate()).padStart(2, '0')}`;
    const note = `[${today}] Marked Replaced` + (notes ? `: ${notes}` : '');
    const desc = asset.Description ? (asset.Description + '\n' + note) : note;
    ORG().update('Asset', asset.Id, { Status: 'Replaced', Description: desc });
    setStep('done');
    pushToast({ msg: `${asset.Name || 'Asset'} marked Replaced.`, kind: 'success' });
  }

  const inp = { width:'100%', padding:'8px 10px', border:'1px solid #c9c7c5', borderRadius:4, fontSize:13, boxSizing:'border-box', fontFamily:'inherit' };
  const lbl = { fontSize:12, fontWeight:600, color:'#3e3e3c', display:'block', marginBottom:4 };

  return (
    <div style={{position:'fixed', inset:0, background:'rgba(0,0,0,.42)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:9000}}
         onClick={()=>onClose&&onClose()}>
      <div style={{background:'#fff', borderRadius:8, width:460, maxWidth:'92vw', maxHeight:'88vh', overflow:'auto', boxShadow:'0 8px 32px rgba(0,0,0,.3)'}}
           onClick={e=>e.stopPropagation()}>
        <div style={{padding:'16px 24px', borderBottom:'1px solid #ecebea', fontSize:16, fontWeight:700, color:'#080707'}}>
          Mark Asset Replaced
        </div>

        {step === 'form' && (
          <>
            <div style={{padding:'18px 24px'}}>
              <div style={{fontSize:13, color:'#3e3e3c', marginBottom:14}}>
                Mark <strong>{asset.Name || 'this asset'}</strong> as <strong>Replaced</strong>?
                {' '}Current status: <strong>{asset.Status || '—'}</strong>.
              </div>
              {already && (
                <div style={{padding:'8px 10px', marginBottom:14, background:'#fef5e7', border:'1px solid #f5c97a', borderRadius:4, fontSize:12, color:'#8a6d3b'}}>
                  This asset is already marked Replaced.
                </div>
              )}
              <label style={lbl}>Notes (optional)</label>
              <textarea style={{...inp, minHeight:64, resize:'vertical'}} value={notes}
                        placeholder="e.g., Replaced under warranty; old unit removed."
                        onChange={e=>setNotes(e.target.value)} />
              <div style={{fontSize:11, color:'#706e6b', marginTop:6}}>
                Sets Status to “Replaced” and appends a dated note to the Asset description.
              </div>
            </div>
            <div style={{display:'flex', gap:10, padding:'12px 24px 20px', borderTop:'1px solid #ecebea'}}>
              <button className="btn" onClick={()=>onClose&&onClose()}>Cancel</button>
              <div style={{flex:1}}/>
              <button className="btn primary" onClick={submit}>Mark Replaced</button>
            </div>
          </>
        )}

        {step === 'done' && (
          <>
            <div style={{padding:'24px', textAlign:'center'}}>
              <div style={{width:60, height:60, margin:'4px auto 16px', borderRadius:'50%', background:'#5cb85c', display:'flex', alignItems:'center', justifyContent:'center', color:'#fff', fontSize:30, fontWeight:700}}>✓</div>
              <div style={{fontSize:15, fontWeight:600, color:'#080707', marginBottom:4}}>{asset.Name || 'Asset'} marked Replaced</div>
              <div style={{fontSize:12, color:'#706e6b'}}>Status is now “Replaced.”</div>
            </div>
            <div style={{display:'flex', padding:'12px 24px 20px', borderTop:'1px solid #ecebea'}}>
              <div style={{flex:1}}/>
              <button className="btn primary" onClick={()=>onClose&&onClose()}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

registerComponent('MarkAssetReplaced', MarkAssetReplaced);

})();
