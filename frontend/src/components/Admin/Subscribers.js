import React, { useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../apiConfig';

const endpoint = API_BASE_URL + '/api/admin/subscribers';
export default function Subscribers({onChange}) {
  const [rows,setRows] = useState([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('');
  const filtered = rows.filter(row => (!status || status === row.status) &&
    (row.email + ' ' + row.source).toLowerCase().includes(search.trim().toLowerCase()));

  async function load(action,email) {
    if (busy) return;
    if (action && !window.confirm(action === 'unblock' ?
      'Allow future verified signups for ' + email + '? This will not subscribe them.' :
      (action === 'block' ? 'Stop marketing and block future signups for ' : 'Unsubscribe ') + email + '?')) return;
    setBusy(true);
    setError('');
    try {
      if (action) {
        await axios.post(endpoint,{action,email});
        await onChange();
      }
      const {data} = await axios.get(endpoint);
      setRows(data);
    } catch { setError('Could not refresh subscribers. Check the list before trying again.'); }
    finally { setBusy(false); }
  }
  return <details className="campaign-panel" onToggle={e => { if (e.currentTarget.open) load(); }}>
    <summary style={{cursor:'pointer',fontWeight:700}}>Manage email subscribers</summary>
    <p className="campaign-hint">Legacy signups predate verification. Blocking stops marketing emails and prevents new signups for that address. It does not affect bookings.</p>
    <div style={{display:'flex',flexWrap:'wrap',gap:10}}>
      <input style={{flex:'1 1 200px'}} aria-label="Search subscribers" placeholder="Search email or source" value={search} onChange={e=>setSearch(e.target.value)} />
      <select style={{width:'auto'}} aria-label="Subscription status" value={status} onChange={e=>setStatus(e.target.value)}>
        <option value="">All statuses</option>
        {['Legacy','Verified','Pending','Expired','Failed','Unsubscribed','Blocked'].map(s=><option key={s}>{s}</option>)}
      </select>
      <button type="button" disabled={busy} onClick={()=>load()}>Refresh subscribers</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <p role="status">{busy ? 'Loading…' : filtered.length + ' of ' + rows.length + ' addresses'}</p>
    <div style={{maxHeight:480,overflow:'auto'}}>
      {filtered.map(row=><article key={row.email} style={{borderTop:'1px solid #aaa6',padding:'14px 0',overflowWrap:'anywhere'}}>
        <strong>{row.email}</strong> · {row.status}
        <p className="campaign-hint">{row.source} · {row.changed_at ? new Date(row.changed_at).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET' : 'Date unavailable'}
          {row.welcome && ' · Welcome email: '+row.welcome}</p>
        {['Verified','Legacy','Pending'].includes(row.status) && <button type="button" disabled={busy} onClick={()=>load('unsubscribe',row.email)}>Unsubscribe</button>}{' '}
        <button type="button" disabled={busy} onClick={()=>load(row.status==='Blocked'?'unblock':'block',row.email)}>{row.status==='Blocked'?'Unblock':'Block'}</button>
      </article>)}
    </div>
  </details>;
}
