import React, {useState,useEffect} from 'react';
import {useNavigate} from 'react-router-dom';
import {API_BASE_URL} from '../../apiConfig';
import items from '../../data/predefinedItems.json';
import '../expressBooking.css';

async function call(path,method='GET',body) {
  const response=await fetch(API_BASE_URL+'/api/admin/express-'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
  const data=await response.json().catch(()=>null);
  if (!response.ok || !data) throw new Error(data?.error || 'Could not load Express Booking. Check your access and refresh.');
  return data;
}
export function ExpressProfile({client}) {
  const [profile,setProfile]=useState(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [changed,setChanged]=useState(false);
  const path='profiles/'+client.id;
  const update=patch=>{setProfile({...profile,...patch}); setChanged(true); setMessage('');};
  async function action(kind) {
    if (busy || (kind==='invite' && !window.confirm('Send a private booking invitation to '+client.email+'?'))) return;
    setBusy(true);
    setMessage('');
    try {
      if (kind==='invite') {
        await call(path+'/invite','POST',{email:client.email});
        setMessage('Invitation sent to '+client.email);
      } else {
        const result=await call(path,kind==='save'?'PUT':'GET',kind==='save'?{...profile,email:client.email}:undefined);
        setProfile(result);
        setChanged(false);
        if (kind==='save') setMessage(result.enabled?'Enabled. Use a fresh private link to access the form.':'Express Booking disabled.');
      }
    } catch(error){setMessage(error.message);}
    finally {setBusy(false);}
  }
  return <details className="express-booking" onToggle={e=>{if(e.currentTarget.open && !profile) action('load');}}>
    <summary>Express Booking</summary>
    {profile && <fieldset disabled={busy}>
      <label><input type="checkbox" checked={profile.enabled} onChange={e=>update({enabled:e.target.checked})}/>Enable Express Booking</label>
      {profile.enabled && <>
        <label>Business name<input maxLength={120} value={profile.business || ''} onChange={e=>update({business:e.target.value})}/></label>
        <label>Default event address<input maxLength={300} value={profile.address || ''} onChange={e=>update({address:e.target.value})}/></label>
        <label><input type="checkbox" checked={!!profile.elegance} onChange={e=>update({elegance:e.target.checked})}/>Use Elegance staffing rates in draft quotes</label>
        <p>Private links go to {client.email}. Saving does not send an invitation.</p>
      </>}
      <button type="button" disabled={!changed} onClick={()=>action('save')}>Save settings</button>
      {profile.enabled && !changed && <button type="button" onClick={()=>action('invite')}>Email invitation</button>}
    </fieldset>}
    <p role="status">{busy?'Working…':message}</p>
  </details>;
}

export function draftFor(row) {
  const d=row.details;
  const time=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
  const minutes=(time(d.end)-time(d.start)+1440)%1440;
  const rates=items.find(item=>item.id===23)?.addOns || [];
  const lines=[];
  for(const service of d.services){
    const base={Bartender:2301,Server:2303,Barback:2305}[service.name];
    const rate=row.elegance && rates.find(r=>r.id===base);
    const add=(name,description,unitPrice,quantity)=>lines.push({name,description,unitPrice,quantity,amount:unitPrice*quantity});
    if (!rate || minutes%60 || minutes<240) add(service.name,'Review pricing',0,service.qty);
    else {
      add(rate.name,rate.description,rate.price,service.qty);
      const extra=rates.find(r=>r.id===base+1);
      if (minutes>240 && extra) add(extra.name,extra.description,extra.price,service.qty*(minutes/60-4));
    }
  }
  return {clientName:row.full_name || row.business,clientEmail:row.email,clientPhone:d.phone,quoteNumber:'Q-'+Date.now(),
    quoteDate:new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date()),
    eventDate:d.date,eventTime:d.start,location:d.address,items:lines};
}
export function ExpressQueue() {
  const navigate=useNavigate();
  const [rows,setRows]=useState([]);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  async function load(id,status) {
    setBusy(true);
    try {
      if(id) await call('requests/'+id,'PATCH',{status});
      setRows(await call('requests'));
      setMessage('');
    } catch(error){setMessage(error.message);}
    finally {setBusy(false);}
  }
  useEffect(()=>{load();},[]);
  function draft(row) {
    if(sessionStorage.getItem('preQuote') && !window.confirm('Replace your current unsaved quote draft?')) return;
    sessionStorage.setItem('preQuote',JSON.stringify(draftFor(row)));
    navigate('/admin/quotes');
  }
  return <details className="express-booking">
    <summary>Express booking requests · {message?'Unavailable':rows.filter(r=>r.status==='Pending').length+' pending'}</summary>
    <button type="button" disabled={busy} onClick={()=>load()}>Refresh requests</button>
    <p role="status">{message || 'Status changes are visible in My Bookings. They do not send messages or reserve dates.'}</p>
    {rows.map(row=>{
      const d=row.details;
      return <article key={row.id}>
        <strong>{row.business} · {d.event} · {d.guests} guests</strong>
        <p>{d.date} · {d.start}–{d.end} ET {d.end<d.start?'(next day)':''} · {d.address}</p>
        <p>{row.full_name} · {row.email} · {d.phone}</p>
        <p>{d.services.map(s=>s.qty+' × '+s.name).join(', ')}</p>
        {d.notes && <p>{d.notes}</p>}
        <label>Request status<select disabled={busy} value={row.status} onChange={e=>load(row.id,e.target.value)}>
          {['Pending','In review','Quote sent','Declined','Closed'].map(s=><option key={s}>{s}</option>)}
        </select></label>
        <p>{row.elegance?'Elegance staffing rates for whole hours from four hours. ':''}Review all prices before sending. Unpriced services start at $0.</p>
        <button type="button" onClick={()=>draft(row)}>Draft quote</button>
      </article>;
    })}
  </details>;
}
