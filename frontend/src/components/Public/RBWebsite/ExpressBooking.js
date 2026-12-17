import React, { useState } from 'react';
import { API_BASE_URL } from '../../../apiConfig';
import '../../expressBooking.css';

const choices=['Bartender','Server','Barback','Help Staff','Mobile Bar','Full Bar Package','Bounce House','Bounce House - Slide','Popcorn Machine','Cotton Candy Machine','Snow Cone Machine','Other'];
export default function ExpressBooking({client,token,past}) {
  const profile=client.express;
  const history=past.filter(b=>!['cancelled','canceled'].includes(String(b.status).toLowerCase()));
  const [requests,setRequests]=useState(profile.requests);
  const [draft,setDraft]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  function start(previous={}) {
    setMessage('');
    setDraft({address:profile.address,phone:client.phone==='N/A'?'':client.phone || '',event:'',guests:'',start:'',end:'',services:[],...previous,date:'',notes:''});
  }
  const field=(name,label,type='text',options={})=><label>{label}
    <input type={type} required value={draft[name]} onChange={e=>setDraft({...draft,[name]:e.target.value})} {...options}/>
  </label>;
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    if (!draft.services.length) return setMessage('Select at least one service.');
    setBusy(true);
    setMessage('');
    try {
      const response=await fetch(API_BASE_URL+'/api/client-bookings/express',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({token,details:{...draft,guests:Number(draft.guests)}})});
      const row=await response.json();
      if (!response.ok) throw new Error(row.error || 'Unable to submit. Refresh to check your requests.');
      setRequests([row,...requests]);
      setDraft(null);
      setMessage('Request received. We’ll review availability and pricing. Your date is not reserved yet.');
    } catch(error) {setMessage(error.message);}
    finally {setBusy(false);}
  }
  return <section className="client-pref-section express-booking">
    <small>EXPRESS BOOKING</small>
    <h2>{profile.standard ? "Plan your next event" : profile.business}</h2>
    <p>{client.full_name} · {client.email}</p>
    {!draft ? <>
      {profile.address && <p>{profile.address}</p>}
      <button type="button" className="express-primary" onClick={()=>start()}>Request new booking</button>
      {requests.length>0 && <button type="button" onClick={()=>start(requests[0].details)}>Repeat last request</button>}
      {requests.map(({id,details,status})=><article key={id}>
        <strong>{details.event} · {details.date}</strong>
        <p>{status} · {details.start}–{details.end} ET · {details.guests} guests</p>
        <p>{details.services.map(s=>s.qty+' × '+s.name).join(', ')}</p>
        <button type="button" onClick={()=>start(details)}>Book again</button>
      </article>)}
      {profile.previous?.length>0 && <article>
        <strong>Repeat staffing from a completed event</strong>
        <p>Choose a past date to copy staff and start time. Review quantities and enter the new event details.</p>
        {profile.previous.map((job,i)=><button type="button" key={i} onClick={()=>start({...job,event:'Event staffing'})}>
          {job.date} · {job.services.map(s=>s.qty+' × '+s.name).join(', ')}
        </button>)}
      </article>}
      {history.length>0 && <details><summary>Start from a past appointment</summary>
        <p>Check the times and choose services for the new date.</p>
        {history.map(b=><button key={b.id} type="button" onClick={()=>start({event:(b.title || '').slice(0,120),start:(b.time || '').slice(0,5),end:(b.end_time || '').slice(0,5)})}>{b.date} · {b.title}</button>)}
      </details>}
    </> : <form onSubmit={submit}>
      <fieldset disabled={busy}>
        {field('event','Event type or name','text',{maxLength:120})}
        {field('address','Event address','text',{maxLength:300})}
        {field('phone','Contact phone','tel',{maxLength:40})}
        <div className="express-grid">
          {field('date','Event date','date',{min:new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date())})}
          {field('guests','Guests','number',{min:1,max:50000})}
          {field('start','Start (ET)','time')}
          {field('end','End (ET)','time')}
        </div>
        {draft.end && draft.end<draft.start && <p>Ends the following day.</p>}
        <h3>Services and quantities</h3>
        {choices.map(name=>{
          const item=draft.services.find(s=>s.name===name);
          const update=qty=>setDraft({...draft,services:[...draft.services.filter(s=>s.name!==name),...(qty?[{name,qty}]:[])]});
          return <div className="express-option" key={name}>
            <label><input type="checkbox" checked={!!item} onChange={e=>update(e.target.checked?1:0)}/> {name}</label>
            {item && <input type="number" aria-label={name+' quantity'} min="1" max="500" required value={item.qty || ''} onChange={e=>setDraft({...draft,services:draft.services.map(s=>s===item?{name,qty:Number(e.target.value)}:s)})}/>}
          </div>;
        })}
        <label>Notes or other services<textarea maxLength={1000} required={draft.services.some(s=>s.name==='Other')} value={draft.notes} onChange={e=>setDraft({...draft,notes:e.target.value})}/></label>
        <p>Changes apply to this request only. We’ll confirm availability and pricing separately.</p>
        <button className="express-primary" type="submit">{busy?'Submitting…':'Submit booking request'}</button>
        <button type="button" onClick={()=>setDraft(null)}>Cancel</button>
      </fieldset>
    </form>}
    <p role="status">{message}</p>
  </section>;
}
