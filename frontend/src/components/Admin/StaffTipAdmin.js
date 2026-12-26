import React,{useState} from 'react';
import {staffTipRequest} from '../StaffTipSettings';

export default function StaffTipAdmin(){
  const [rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[loaded,setLoaded]=useState(false);
  async function load(){
    setBusy(true);setError('');
    try{const result=await staffTipRequest('/admin');setRows(result.profiles||[]);setLoaded(true);}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function review(row,action){
    if(action==='approve'&&!window.confirm('Link QR reference "'+row.ref+'" to '+row.staff_name+'? They will manage their own payment handles.'))return;
    setBusy(true);setError('');
    try{
      await staffTipRequest('/admin/'+row.user_id,'PATCH',{revision:row.revision,action});
      const result=await staffTipRequest('/admin');setRows(result.profiles||[]);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <article className="admin-panel" id="staff-tip-reviews"><div className="admin-panel-heading"><div><span>STAFF QR</span><h2>Staff QR pairing</h2></div></div>
    <div style={{padding:'0 1rem 1rem'}}>
      <p>Match the QR reference to the staff member you gave it to, once. They manage their own tip handles afterward. Ready only tracks link clicks, not payments.</p>
      <button type="button" onClick={load} disabled={busy}>{loaded?'Refresh':'Load QR requests'}</button>
      {error&&<p role="alert">{error}</p>}
      {loaded&&!rows.length&&<p>No staff have submitted tip links yet.</p>}
      {rows.map(row=><section key={row.user_id} style={{marginTop:12,paddingTop:12,borderTop:'1px solid #9995',overflowWrap:'anywhere'}}>
        <strong>{row.staff_name}</strong>{row.username&&<small> · {row.username}</small>}
        <p>QR: <b>{row.ref}</b> · {row.status==='approved'?(row.eligible?(row.has_tip_links?'Linked · tips live':'Linked · tips off'):'Hidden (inactive)'):row.status}</p>

        <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
          {row.status==='pending'&&<><button type="button" onClick={()=>review(row,'approve')} disabled={busy||!row.eligible}>Link QR to account</button><button type="button" onClick={()=>review(row,'decline')} disabled={busy}>Decline</button></>}
          {row.status==='approved'&&<button type="button" onClick={()=>review(row,'disable')} disabled={busy}>Unlink QR</button>}
        </div>
      </section>)}
    </div>
  </article>;
}
