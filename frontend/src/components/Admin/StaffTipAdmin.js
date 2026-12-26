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
    if(action==='approve'&&!window.confirm('Confirm that '+row.staff_name+' owns the QR reference "'+row.ref+'" and has verified these payment handles. Publish them to the public QR page?'))return;
    setBusy(true);setError('');
    try{
      await staffTipRequest('/admin/'+row.user_id,'PATCH',{revision:row.revision,action});
      const result=await staffTipRequest('/admin');setRows(result.profiles||[]);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <article className="admin-panel" id="staff-tip-reviews"><div className="admin-panel-heading"><div><span>STAFF QR</span><h2>Personal tip approvals</h2></div></div>
    <div style={{padding:'0 1rem 1rem'}}>
      <p>Match each request to the QR you gave that staff member and verify their payment handles before publishing. Personal tips go to the stated provider; click counts are not payment records.</p>
      <button type="button" onClick={load} disabled={busy}>{loaded?'Refresh':'Load tip requests'}</button>
      {error&&<p role="alert">{error}</p>}
      {loaded&&!rows.length&&<p>No staff have submitted tip links yet.</p>}
      {rows.map(row=><section key={row.user_id} style={{marginTop:12,paddingTop:12,borderTop:'1px solid #9995',overflowWrap:'anywhere'}}>
        <strong>{row.staff_name}</strong>{row.username&&<small> · {row.username}</small>}
        <p>QR: <b>{row.ref}</b> · {row.status==='approved'?(row.eligible?'Live':'Hidden (inactive)'):row.status}</p>
        {row.cash_app&&<p>Cash App: <b>{'$'+row.cash_app}</b></p>}
        {row.venmo&&<p>Venmo: <b>@{row.venmo}</b></p>}
        <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
          {row.status==='pending'&&<><button type="button" onClick={()=>review(row,'approve')} disabled={busy||!row.eligible}>Approve &amp; publish</button><button type="button" onClick={()=>review(row,'decline')} disabled={busy}>Decline</button></>}
          {row.status==='approved'&&<button type="button" onClick={()=>review(row,'disable')} disabled={busy}>Disable</button>}
        </div>
      </section>)}
    </div>
  </article>;
}
