import express from 'express';
import {loadAccess, verifyAccessToken} from '../services/adminAccess.js';

const schema = new WeakMap();
const staffRoles = ['user','admin','manager'];
const isStaff = access => access && staffRoles.includes(access.accountRole);
const invalid = message => Object.assign(new Error(message), {status:400});
const reserved = new Set(['direct','truck','website','home','ready','readybartending','admin','company','unknown']);

export function normalizeRef(value) {
  if (typeof value !== 'string' || value.length>300) return null;
  let ref=value.trim();
  if (ref.startsWith('https://')) {
    try {
      const url=new URL(ref);
      if (!['readybartending.com','www.readybartending.com'].includes(url.hostname) || url.port || url.username || url.password ||
        !['/connect','/rb/connect'].includes(url.pathname.replace(/\/$/,''))) return null;
      ref=url.searchParams.get('ref') || '';
    } catch {return null;}
  }
  ref=ref.toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{1,39}$/.test(ref) && !reserved.has(ref) ? ref : null;
}
function validateHandle(raw,provider) {
  if (raw===undefined || raw===null || raw==='') return '';
  if (typeof raw!=='string' || raw.length>160) throw invalid('Enter a valid '+provider+' username.');
  let value=raw.trim();
  if (!value) return '';
  // Accept the provider's normal shared profile link as well as a public handle,
  // but never store user-supplied URLs or arbitrary redirect destinations.
  if (value.startsWith('https://')) {
    try {
      const url=new URL(value);
      if (url.username || url.password || url.port || url.search || url.hash) throw Error();
      const match=provider==='Cash App' && ['cash.app','www.cash.app'].includes(url.hostname)
        ? url.pathname.match(/^\/\$([A-Za-z0-9]+)\/?$/)
        : provider==='Venmo' && ['venmo.com','www.venmo.com'].includes(url.hostname)
        ? url.pathname.match(/^\/u\/([A-Za-z0-9_-]+)\/?$/) : null;
      if (!match) throw Error();
      value=match[1];
    } catch {throw invalid('Enter your own public '+provider+' handle or profile link.');}
  }
  const pattern=provider==='Cash App' ? /^[A-Za-z0-9]{1,20}$/ : /^[A-Za-z0-9_-]{2,30}$/;
  value=value.replace(provider==='Cash App'?/^\$/:/^@/,'');
  if (!pattern.test(value) || !/[A-Za-z]/.test(value)) throw invalid('Enter a valid '+provider+' username, not a phone number.');
  if (value.toLowerCase()==='readybartending') throw invalid('Use your own tip account, not the Ready Bartending business account.');
  return value;
}
// Zelle uses an enrolled US mobile number or email, not a payment-profile URL.
export function validateZelleContact(raw) {
  if (raw===undefined || raw===null || raw==='') return '';
  if (typeof raw!=='string' || raw.length>254) throw invalid('Enter your Zelle-enrolled US mobile number or email.');
  const value=raw.trim();
  if (!value) return '';
  if (/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/.test(value) &&
      value.split('@')[0].length<=64 && !value.includes('..')) return value;
  if (/^[+0-9(). -]+$/.test(value)) {
    let digits=value.replace(/\D/g,'');
    if (digits.length===11 && digits[0]==='1') digits=digits.slice(1);
    if (/^[2-9][0-9]{2}[2-9][0-9]{6}$/.test(digits)) return '+1'+digits;
  }
  throw invalid('Enter your Zelle-enrolled US mobile number or email, not a bank account or link.');
}
export function validateTipSubmission(body={}) {
  if (!body || body.publicConsent!==true) throw invalid('Confirm that you want your tip links displayed publicly.');
  const ref=normalizeRef(body.ref);
  if (!ref) throw invalid('Enter the referral name printed on your own Ready QR, or paste its Connect link.');
  const cash=validateHandle(body.cashApp,'Cash App'), venmo=validateHandle(body.venmo,'Venmo');
  const zelle=validateZelleContact(body.zelleContact);
  if (zelle && body.zelleConsent!==true) throw invalid('Confirm that your Zelle contact may be displayed publicly.');
  if (!cash && !venmo && !zelle) throw invalid('Add at least one tip payment method.');
  return {ref,cash,venmo,zelle};
}

export function publicTipLinks(row) {
  if (!row || row.status!=='approved') return null;
  // Validate again at the output boundary, keeping all destinations hard-coded.
  const ref=normalizeRef(row.ref);
  if (!ref) return null;
  try {
    const cash=validateHandle(row.cash_app,'Cash App'),venmo=validateHandle(row.venmo,'Venmo');
    const zelle=validateZelleContact(row.zelle_contact);
    if (!cash && !venmo && !zelle) return null;
    return {ref,cashApp:cash?{handle:'$'+cash,url:'https://cash.app/$'+cash}:null,
      venmo:venmo?{handle:'@'+venmo,url:'https://venmo.com/u/'+venmo}:null,
      zelle:zelle?{contact:zelle}:null};
  } catch {return null;}
}

function ensureSchema(pool) {
  if(!schema.has(pool)){
    const p=pool.query(`CREATE TABLE IF NOT EXISTS staff_tip_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      ref TEXT NOT NULL, cash_app TEXT NOT NULL DEFAULT '', venmo TEXT NOT NULL DEFAULT '',
      zelle_contact TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('pending','approved','declined','disabled')),
      revision INTEGER NOT NULL DEFAULT 1, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL, approved_at TIMESTAMPTZ
    );
    ALTER TABLE staff_tip_profiles ADD COLUMN IF NOT EXISTS zelle_contact TEXT NOT NULL DEFAULT '';
    CREATE UNIQUE INDEX IF NOT EXISTS staff_tip_approved_ref_unique ON staff_tip_profiles(ref) WHERE status='approved';`);
    schema.set(pool,p);p.catch(()=>schema.delete(pool));
  }
  return schema.get(pool);
}

export default function staffTipsRouter(pool,secret) {
  const router=express.Router();
  const fields='user_id,ref,cash_app,venmo,zelle_contact,status,revision,updated_at,approved_at';
  const safe=fn=>async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{await fn(req,res);}
    catch(e){
      if(e.status===400)return res.status(400).json({error:e.message});
      if(e.code==='23505')return res.status(409).json({error:'This QR is already assigned to an approved staff member. Verify ownership before reassigning.'});
      console.error('Staff tip settings:',e.code||e.name);
      res.status(500).json({error:'Could not update tip settings. Please try again.'});
    }
  };
  router.get('/public',safe(async(req,res)=>{
    const ref=normalizeRef(req.query.ref);
    if(!ref)return res.json({tips:null});
    await ensureSchema(pool);
    const {rows}=await pool.query(`SELECT p.ref,p.cash_app,p.venmo,p.zelle_contact,p.status FROM staff_tip_profiles p
      JOIN users u ON u.id=p.user_id WHERE p.ref=$1 AND p.status='approved' AND u.is_active IS TRUE
      AND u.role IN ('user','admin','manager')`,[ref]);
    res.json({tips:publicTipLinks(rows[0])});
  }));
  router.use(async(req,res,next)=>{
    res.set('Cache-Control','no-store');
    const identity=verifyAccessToken(req.headers.authorization,secret);
    if(!identity)return res.status(401).json({error:'Please sign in again.'});
    try{
      req.access=await loadAccess(pool,identity.sub);
      if(!req.access)return res.status(403).json({error:'Account access is unavailable.'});
      next();
    }catch{return res.status(503).json({error:'Unable to verify account access.'});}
  });
  const staff=(req,res,next)=>isStaff(req.access)?next():res.status(403).json({error:'Staff access is required.'});
  const admin=(req,res,next)=>req.access.fullAdmin?next():res.status(403).json({error:'Full administrator access is required.'});
  router.get('/mine',staff,safe(async(req,res)=>{
    await ensureSchema(pool);
    const {rows}=await pool.query(`SELECT ${fields} FROM staff_tip_profiles WHERE user_id=$1`,[req.access.userId]);
    res.json({profile:rows[0]||null});
  }));
  router.put('/mine',staff,safe(async(req,res)=>{
    const {ref,cash,venmo,zelle}=validateTipSubmission(req.body);
    await ensureSchema(pool);
    const {rows}=await pool.query(`INSERT INTO staff_tip_profiles AS p(user_id,ref,cash_app,venmo,zelle_contact,status)
      VALUES($1,$2,$3,$4,$5,'pending')
      ON CONFLICT(user_id) DO UPDATE SET ref=excluded.ref,cash_app=excluded.cash_app,venmo=excluded.venmo,
      zelle_contact=CASE WHEN $6::boolean OR p.ref<>excluded.ref THEN excluded.zelle_contact ELSE p.zelle_contact END,
      status=CASE WHEN p.status='approved' AND p.ref=excluded.ref THEN 'approved' ELSE 'pending' END,
      approved_by=CASE WHEN p.status='approved' AND p.ref=excluded.ref
        THEN p.approved_by ELSE NULL END,
      approved_at=CASE WHEN p.status='approved' AND p.ref=excluded.ref
        THEN p.approved_at ELSE NULL END,
      revision=p.revision+1,updated_at=NOW() RETURNING ${fields}`,[req.access.userId,ref,cash,venmo,zelle,Object.hasOwn(req.body,'zelleContact')]);
    res.json({profile:rows[0]});
  }));
  router.delete('/mine',staff,safe(async(req,res)=>{
    await ensureSchema(pool);
    const {rows}=await pool.query(`UPDATE staff_tip_profiles SET status=CASE WHEN status='approved' THEN 'approved' ELSE 'disabled' END,cash_app='',venmo='',zelle_contact='',revision=revision+1,
      updated_at=NOW() WHERE user_id=$1 RETURNING ${fields}`,[req.access.userId]);
    res.json({profile:rows[0]||null});
  }));
  router.get('/admin',admin,safe(async(_req,res)=>{
    await ensureSchema(pool);
    const {rows}=await pool.query(`SELECT p.user_id,p.ref,p.status,p.revision,p.updated_at,p.approved_at, (p.cash_app<>'' OR p.venmo<>'' OR p.zelle_contact<>'') AS has_tip_links,
      COALESCE(NULLIF(u.name,''),u.username,'Staff member') AS staff_name,u.username,
      (u.is_active IS TRUE AND u.role IN ('user','admin','manager')) AS eligible
      FROM staff_tip_profiles p JOIN users u ON u.id=p.user_id
      ORDER BY CASE WHEN p.status='pending' THEN 0 WHEN p.status='approved' THEN 1 ELSE 2 END,p.updated_at DESC`);
    res.json({profiles:rows});
  }));
  router.patch('/admin/:id',admin,safe(async(req,res)=>{
    const id=Number(req.params.id),revision=req.body?.revision,action=req.body?.action;
    if(!Number.isSafeInteger(id)||id<1||id>2147483647||!Number.isSafeInteger(revision)||revision<1||
      !['approve','decline','disable'].includes(action))throw invalid('Invalid review request.');
    await ensureSchema(pool);
    const status=action==='approve'?'approved':action==='decline'?'declined':'disabled';
    // Approval links a specific QR reference to its authenticated staff account.
    // After pairing, the staff member is responsible for their own payment handles.
    const {rows}=await pool.query(`UPDATE staff_tip_profiles AS p SET status=$3,
      approved_by=CASE WHEN $3='approved' THEN $4::integer ELSE NULL END,
      approved_at=CASE WHEN $3='approved' THEN NOW() ELSE NULL END,
      revision=p.revision+1,updated_at=NOW()
      FROM users u WHERE p.user_id=$1 AND p.revision=$2 AND u.id=p.user_id
      AND (($3='approved' AND p.status='pending' AND u.is_active IS TRUE AND u.role IN ('user','admin','manager'))
        OR ($3='declined' AND p.status='pending') OR ($3='disabled' AND p.status IN ('pending','approved')))
      RETURNING p.user_id,p.ref,p.status,p.revision,p.updated_at,p.approved_at`,
      [id,revision,status,req.access.userId]);
    if(!rows.length)return res.status(409).json({error:'The request changed or the staff account is inactive. Refresh and review again.'});
    res.json({profile:rows[0]});
  }));
  return router;
}
