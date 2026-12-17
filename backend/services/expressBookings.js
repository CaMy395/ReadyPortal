import {completedStaffing, returningClient} from './clientBookingAccess.js';
import moment from 'moment-timezone';
import {createHash} from 'node:crypto';

const clean = (v,max) => typeof v === 'string' && v.trim().length <= max ? v.trim() : '';
const zone = 'America/New_York';
// An explicit setting (including disabled) takes precedence over automatic access.
const eligible = `FROM clients c LEFT JOIN express_profiles p
  ON p.client_id=c.id AND p.email=lower(trim(c.email))
  WHERE c.id=$1 AND lower(trim(c.email))=lower(trim($2))
    AND NOT EXISTS(SELECT 1 FROM clients other WHERE other.id<>c.id AND lower(trim(other.email))=lower(trim(c.email)))
    AND CASE WHEN p.client_id IS NULL THEN ${returningClient}
             ELSE p.enabled AND p.enabled_at<=$3 END`;
const fields = 'id,details,status,created_at';
export function parseRequest(input,now=new Date()) {
  const {date,start,end,guests,services} = input || {};
  if (![date,start,end].every(v=>typeof v==='string') || !Number.isInteger(guests) || guests<1 || guests>50000 ||
      !Array.isArray(services) || !services.length || services.length>25) return null;
  const begin=moment.tz(date+' '+start,'YYYY-MM-DD HH:mm',true,zone);
  const finish=moment.tz(date+' '+end,'YYYY-MM-DD HH:mm',true,zone);
  if (!begin.isValid() || !finish.isValid() || begin.valueOf()<=now.valueOf() || start===end ||
      begin.format('HH:mm')!==start || finish.format('HH:mm')!==end) return null;
  const items=services.map(s=>({name:clean(s?.name,80),qty:s?.qty}));
  if (items.some(s=>!s.name || !Number.isInteger(s.qty) || s.qty<1 || s.qty>500)) return null;
  const event=clean(input.event,120),address=clean(input.address,300),phone=clean(input.phone,40);
  if (!event || !address || !phone || (input.notes && !clean(input.notes,1000))) return null;
  return {date,start,end,event,address,phone,guests,services:items,notes:clean(input.notes,1000)};
}

export function previousStaffing(row) {
  let items=row.items;
  if (typeof items==='string') {
    try { items=JSON.parse(items); } catch { return null; }
  }
  if (!Array.isArray(items)) return null;
  const names=new Map([['bartender','Bartender'],['server','Server'],['barback','Barback'],['helpstaff','Help Staff']]);
  const selected=new Map();
  for (const item of items) {
    const name=names.get(String(item?.name || '').toLowerCase().replace(/[ -]/g,''));
    const qty=Number(item?.quantity);
    if (!name || !Number.isInteger(qty) || qty<1 || qty>500 || /extra|additional|overtime/i.test(item.description || '')) continue;
    selected.set(name,Math.max(qty,selected.get(name) || 0));
  }
  if (!selected.size) return null;
  const time=moment.utc(String(row.event_time || '').replace(/\s/g,''),['h:mma','h:mmA','HH:mm:ss','HH:mm'],true);
  return {date:row.date,start:time.isValid()?time.format('HH:mm'):'',services:[...selected].map(([name,qty])=>({name,qty}))};
}

export function expressBookings(pool,access,invite) {
  const route=fn=>async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try {
      if (req.path.toLowerCase().startsWith('/api/admin/') && !req.adminAccess?.fullAdmin) return res.sendStatus(403);
      await access.ready();
      await fn(req,res);
    } catch(error) {
      console.error('Express booking:',error.code || error.name);
      res.status(500).json({error:'Unable to complete this action. Refresh and try again.'});
    }
  };
  async function profile(link) {
    if (!link?.express_issued) return null;
    const {rows}=await pool.query(`SELECT p.business,COALESCE(p.address,'') AS address,p.client_id IS NULL AS standard ${eligible}`,[link.client_id,link.email,link.express_issued]);
    if (!rows.length) return null;
    const requests=await pool.query(`SELECT ${fields} FROM express_requests WHERE client_id=$1 AND email=lower(trim($2))
      ORDER BY id DESC LIMIT 50`,[link.client_id,link.email]);
    const previous=await pool.query(`SELECT q.event_date::date::text AS date,q.event_time,q.items FROM quotes q
      JOIN clients c ON c.id=$1 AND lower(trim(c.email))=lower(trim(q.client_email))
      WHERE lower(trim(q.client_email))=lower(trim($2)) AND ${completedStaffing}
      ORDER BY q.event_date DESC,q.id DESC LIMIT 10`,[link.client_id,link.email]);
    return {...rows[0],requests:requests.rows,previous:previous.rows.map(previousStaffing).filter(Boolean)};
  }
  function mount(app) {
    const path='/api/admin/express-profiles/:id';
    app.get(path,route(async(req,res)=>{
      const {rows}=await pool.query(`SELECT p.business,p.address,COALESCE(p.enabled,false) AS enabled,p.elegance,
        p.client_id IS NULL AS automatic,${returningClient} AS qualifies
        FROM clients c LEFT JOIN express_profiles p ON p.client_id=c.id AND p.email=lower(trim(c.email)) WHERE c.id=$1`,[req.params.id]);
      res.json(rows[0] || {enabled:false});
    }));
    app.delete(path,route(async(req,res)=>{
      await pool.query('DELETE FROM express_profiles WHERE client_id=$1 AND email=lower(trim($2))',[req.params.id,req.body?.email]);
      res.json({ok:true});
    }));
    app.put(path,route(async(req,res)=>{
      const {enabled,business,address,elegance,email}=req.body || {};
      if (typeof enabled!=='boolean' || (enabled && (!clean(address,300) || !clean(business,120) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) {
        return res.status(400).json({error:'A booking email, business name and venue address are required.'});
      }
      const saved=await pool.query(`INSERT INTO express_profiles(client_id,email,enabled,business,address,elegance)
        SELECT id,lower(trim(email)),$2,$3,$4,$5 FROM clients WHERE id=$1 AND lower(trim(email))=lower(trim($6))
        AND (SELECT count(*) FROM clients WHERE lower(trim(email))=lower(trim($6)))=1
        ON CONFLICT(client_id) DO UPDATE SET email=excluded.email,enabled=excluded.enabled,
        business=excluded.business,address=excluded.address,elegance=excluded.elegance,enabled_at=now()
        RETURNING business,address,enabled,elegance`,[req.params.id,enabled,clean(business,120),clean(address,300),elegance===true,email]);
      if (!saved.rowCount) return res.status(409).json({error:'Check that this email belongs to exactly one client.'});
      res.json(saved.rows[0]);
    }));
    app.post(path+'/invite',route(async(req,res)=>{
      const {rows}=await pool.query(`SELECT p.email FROM express_profiles p JOIN clients c ON p.client_id=c.id
        WHERE p.client_id=$1 AND p.enabled AND p.email=lower(trim(c.email)) AND p.email=lower(trim($2))`,[req.params.id,req.body?.email]);
      if (!rows.length) return res.sendStatus(409);
      const destination=await access.request(rows[0].email);
      if (!destination) return res.status(429).json({error:'Check the client email or try again later. Link requests are limited.'});
      await invite(destination.email,destination.link);
      res.json({ok:true});
    }));
    app.post('/api/client-bookings/express',route(async(req,res)=>{
      const link=await access.resolve(req.body?.token);
      if (!link?.express_issued) return res.status(403).json({error:'Request a new link from My Bookings.'});
      const details=parseRequest(req.body?.details);
      if (!details) return res.status(400).json({error:'Check the future event time, venue, guest count and services.'});
      const fingerprint=createHash('sha256').update(JSON.stringify(details)).digest('hex');
      const result=await pool.query(`INSERT INTO express_requests(client_id,email,full_name,business,elegance,details,fingerprint)
        SELECT c.id,lower(trim(c.email)),c.full_name,COALESCE(p.business,NULLIF(trim(c.full_name),''),c.email),
        COALESCE(p.elegance,false),$4,$5 ${eligible}
        AND (SELECT count(*) FROM express_requests WHERE client_id=$1 AND created_at>now()-interval '1 hour')<15
        ON CONFLICT(client_id,email,fingerprint) DO NOTHING RETURNING ${fields}`,
        [link.client_id,link.email,link.express_issued,details,fingerprint]);
      if (!result.rowCount) return res.status(409).json({error:'Check My Bookings for an existing request or request a fresh link. No duplicate was added.'});
      res.status(201).json(result.rows[0]);
    }));
    app.get('/api/admin/express-requests',route(async(req,res)=>{
      const {rows}=await pool.query("SELECT id,business,email,full_name,elegance,details,status,created_at FROM express_requests ORDER BY (status='Pending') DESC,id DESC");
      res.json(rows);
    }));
    app.patch('/api/admin/express-requests/:id',route(async(req,res)=>{
      if (!['Pending','In review','Quote sent','Declined','Closed'].includes(req.body?.status)) return res.sendStatus(400);
      const result=await pool.query('UPDATE express_requests SET status=$2 WHERE id=$1 RETURNING status',[req.params.id,req.body.status]);
      if (!result.rowCount) return res.sendStatus(404);
      res.json(result.rows[0]);
    }));
  }
  return {mount,profile};
}
