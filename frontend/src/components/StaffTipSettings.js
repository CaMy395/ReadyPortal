import React, {useEffect,useState} from 'react';
import {API_BASE_URL} from '../apiConfig';

export async function staffTipRequest(path,method='GET',body) {
  const token=localStorage.getItem('internalAuthToken');
  const response=await fetch(API_BASE_URL+'/api/staff-tips'+path,{method,
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||'Could not update tip settings.');
  return result;
}

export default function StaffTipSettings() {
  const [profile,setProfile]=useState(null),[ref,setRef]=useState(''),[cashApp,setCashApp]=useState(''),[venmo,setVenmo]=useState('');
  const [consent,setConsent]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  function apply(value) {
    setProfile(value);
    setRef(value?.ref||'');setCashApp(value?.cash_app?'$'+value.cash_app:'');setVenmo(value?.venmo?'@'+value.venmo:'');
    setConsent(false);
  }
  useEffect(()=>{
    let active=true;
    staffTipRequest('/mine').then(({profile})=>{if(active)apply(profile);})
      .catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[]);
  async function save(e){
    e.preventDefault();if(busy||!consent)return;
    setBusy(true);setError('');setNotice('');
    try{
      const {profile:value}=await staffTipRequest('/mine','PUT',{ref,cashApp,venmo,publicConsent:consent});
      apply(value);setNotice(value.status==='approved'?'Your tip links are live.':'Submitted. Ready will pair your existing QR with your staff account once. Then you can manage your tips yourself.');
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function disable(){
    setBusy(true);setError('');setNotice('');
    try{const {profile:value}=await staffTipRequest('/mine','DELETE');apply(value);setNotice('Personal tip links are no longer active.');}
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <section className="profile-card" id="profile-tips">
    <h3>My QR &amp; tip links</h3>
    <p>Use your existing Ready QR code for referrals and optional tips sent directly to an account you own. Ready pairs the QR reference with your account once. You are responsible for entering and updating your own correct payment handles.</p>
    {loading ? <p>Loading tip settings…</p> : <>
      {profile&&<p role="status"><strong>Status: {profile.status==='approved'?(profile.cash_app||profile.venmo?'Live':'QR linked · tips off'):profile.status==='pending'?'Awaiting QR pairing':profile.status==='declined'?'Not approved': 'Not active'}</strong>
        {profile.status==='approved'&&<> · <a href={'https://www.readybartending.com/connect?ref='+encodeURIComponent(profile.ref)} target="_blank" rel="noopener noreferrer" style={{color:'#e5bf77'}}>Open my QR page</a></>}
      </p>}
      <form onSubmit={save}>
        <div className="profile-fields">
          <label>My QR referral name or link<input value={ref} onChange={e=>setRef(e.target.value)} placeholder="e.g. your QR name (after ref=)" maxLength={300} required disabled={busy||profile?.status==='approved'}/></label>
          <label>Cash App $Cashtag (optional)<input value={cashApp} onChange={e=>setCashApp(e.target.value)} placeholder="$YourCashtag" maxLength={160} autoComplete="off" disabled={busy}/></label>
          <label>Venmo @username (optional)<input value={venmo} onChange={e=>setVenmo(e.target.value)} placeholder="@YourUsername" maxLength={160} autoComplete="off" disabled={busy}/></label>
        </div>
        <label className="notification-option" style={{marginTop:16}}>
          <input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={busy} />
          <span>I own these accounts, they are eligible to receive tips under the payment provider's rules, and I am responsible for making sure the handles are correct. I agree to display my handles and links publicly on my Ready QR page.</span>
        </label>
        <p style={{fontSize:13}}>Only share public payment handles, not phone numbers, passwords, or bank details. Once your QR is linked, changes to your payment handles take effect immediately. Changing your QR reference requires pairing again. Guests complete their payment in Cash App or Venmo.</p>
        <button type="submit" className="profile-primary" disabled={busy||!consent||!ref.trim()||(!cashApp.trim()&&!venmo.trim())}>{busy?'Saving…':profile?.status==='approved'?'Save tip links':'Connect my QR & tip links'}</button>
        {profile&&['pending','approved','declined'].includes(profile.status)&&(profile.status!=='approved'||profile.cash_app||profile.venmo)&& <button type="button" style={{marginLeft:8,marginTop:8}} onClick={disable} disabled={busy}>Disable personal tips</button>}
      </form>
    </>}
    {error&&<p className="error" role="alert">{error}</p>}
    {notice&&<p className="success" role="status">{notice}</p>}
  </section>;
}
