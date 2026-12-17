import crypto from 'node:crypto';
import { submitBrevoEmail } from './brevoEmail.js';

const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const normalize = value => String(value || '').trim().toLowerCase();
const valid = email => email.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email);
const active = row => ['Verified','Legacy'].includes(row?.status);

export function createSubscribers(pool, { consent, unsubscribeUrl, notify, deliver = submitBrevoEmail }) {
  let schema;
  const ready = async () => {
    await consent();
    schema ||= pool.query(`
      CREATE TABLE IF NOT EXISTS marketing_subscribers (
        email text PRIMARY KEY, source text NOT NULL, status text NOT NULL,
        changed_at timestamptz, code text UNIQUE, expires timestamptz,
        welcome_at timestamptz, attempts int NOT NULL DEFAULT 0, retry_at timestamptz
      );
      CREATE TABLE IF NOT EXISTS marketing_subscriber_migrations (version integer PRIMARY KEY);
      WITH first_run AS (INSERT INTO marketing_subscriber_migrations VALUES (1)
        ON CONFLICT DO NOTHING RETURNING version)
      INSERT INTO marketing_subscribers(email,source,status,changed_at)
        SELECT lower(trim(email)), 'Earlier signup', 'Legacy', max(email_opt_in_at)
        FROM clients WHERE email_campaign_opt_in IS TRUE AND trim(email) <> ''
        AND EXISTS (SELECT 1 FROM first_run) GROUP BY lower(trim(email))
        ON CONFLICT DO NOTHING`).catch(error => { schema = null; throw error; });
    await schema;
  };

  async function transaction(fn) {
    await ready();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const result = await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  }

  const mail = (email,subject,textContent) => {
    const sender = process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL;
    if (deliver === submitBrevoEmail && (!sender || !process.env.BREVO_API_KEY)) throw new Error('Missing email provider');
    return deliver(process.env.BREVO_API_KEY, {
      sender:{name:'Ready Bartending',email:sender}, to:[{email}], subject,textContent,
    });
  };

  async function request(value,source) {
    const email = normalize(value);
    if (!valid(email)) return false;
    await ready();
    const token = crypto.randomBytes(32).toString('hex');
    const {rows} = await pool.query(`INSERT INTO marketing_subscribers AS s
      (email,source,status,changed_at,code,expires) VALUES ($1,$2,'Pending',now(),$3,now()+interval '24 hours')
      ON CONFLICT(email) DO UPDATE SET source=$2,status='Pending',changed_at=now(),code=$3,expires=excluded.expires
      WHERE s.status IN ('Unsubscribed','Failed') OR
        (s.status='Pending' AND s.changed_at < now()-interval '15 minutes')
      RETURNING email`, [email,source,digest(token)]);
    if (!rows.length) return false;
    const base = process.env.CAMPAIGN_API_URL || 'https://ready-bartending-gigs-portal.onrender.com';
    try {
      await mail(email,'Confirm your Ready Bartending email signup',
        `Confirm that you want Ready Bartending news and special offers. Open the link and select Confirm within 24 hours.\n\n${base.replace(/\/$/,'')}/api/marketing-confirm?token=${token}\n\nIf you didn’t request this, ignore this message. You won’t be subscribed.`);
    } catch (error) {
      await pool.query("UPDATE marketing_subscribers SET status='Failed',code=NULL WHERE code=$1",[digest(token)]);
      throw error;
    }
    return true;
  }

  async function activate(db,email) {
    const updated = await db.query(`UPDATE clients SET email_campaign_opt_in=true,email_opt_in_at=now()
      WHERE lower(trim(email))=$1`, [email]);
    if (!updated.rowCount) await db.query(`INSERT INTO clients(full_name,email,phone,email_campaign_opt_in,email_opt_in_at)
      VALUES ('',$1,'N/A',true,now()) ON CONFLICT(email) DO UPDATE SET email_campaign_opt_in=true,email_opt_in_at=now()`,[email]);
  }

  async function confirm(token) {
    const email = await transaction(async db => {
      const {rows} = await db.query(`UPDATE marketing_subscribers SET status='Verified',code=NULL,
        changed_at=now(),retry_at=now(),attempts=0 WHERE code=$1 AND expires>now() AND status='Pending' RETURNING email`,[digest(token)]);
      if (!rows.length) return null;
      await activate(db,rows[0].email);
      return rows[0].email;
    });
    return Boolean(email);
  }

  async function booking(db,id,value,created) {
    await ready();
    const email = normalize(value);
    if (!valid(email)) return;
    const {rows} = await db.query(`INSERT INTO marketing_subscribers AS s(email,source,status,changed_at,retry_at)
      SELECT $1,'Booking','Verified',now(),now() WHERE EXISTS(SELECT 1 FROM clients WHERE id=$2 AND lower(trim(email))=$1)
      ON CONFLICT(email) DO UPDATE SET source='Booking',status='Verified',changed_at=now(),code=NULL,retry_at=now(),attempts=0
      WHERE s.status IN ('Pending','Failed','Unsubscribed') AND s.changed_at <= $3 RETURNING email`,[email,id,created]);
    if (rows.length) await activate(db,email);
  }

  async function stop(value,block=false) {
    const email=normalize(value);
    await transaction(async db => {
      await db.query(`INSERT INTO marketing_subscribers AS s(email,source,status,changed_at)
        VALUES ($1,'Earlier signup',$2,now()) ON CONFLICT(email) DO UPDATE SET
        status=CASE WHEN s.status='Blocked' THEN 'Blocked' ELSE $2 END,
        changed_at=now(),code=NULL,retry_at=NULL`,[email,block?'Blocked':'Unsubscribed']);
      await db.query('UPDATE clients SET email_campaign_opt_in=false WHERE lower(trim(email))=$1',[email]);
    });
  }

  async function tick() {
    await ready();
    await pool.query("DELETE FROM marketing_subscribers WHERE status IN ('Pending','Failed') AND changed_at < now()-interval '7 days' AND welcome_at IS NULL");
    const {rows}=await pool.query(`UPDATE marketing_subscribers SET attempts=attempts+1,retry_at=now()+interval '10 minutes'
      WHERE email IN (SELECT email FROM marketing_subscribers WHERE status='Verified' AND welcome_at IS NULL
        AND attempts<3 AND retry_at<=now() ORDER BY retry_at LIMIT 5 FOR UPDATE SKIP LOCKED)
      RETURNING email,attempts`);
    for (const {email,attempts} of rows) {
      const current=await pool.query('SELECT status FROM marketing_subscribers WHERE email=$1',[email]);
      if (!active(current.rows[0])) continue;
      if (attempts===1) Promise.resolve(notify()).catch(()=>console.error('Subscriber notification failed'));
      try {
        await mail(email,'Welcome to Ready Bartending!',
          `Thanks for joining Ready Bartending! Look out for seasonal specials, event news and party ideas.\n\nPlanning an event? Tell us about it at https://ready-bartending-gigs-portal.onrender.com/intake-form\n\nUnsubscribe anytime: ${unsubscribeUrl({email})}`);
        await pool.query('UPDATE marketing_subscribers SET welcome_at=now(),retry_at=NULL WHERE email=$1',[email]);
      } catch { console.error('Welcome email failed on attempt',attempts); }
    }
  }

  function mount(app) {
    const admin = (req,res,next) => req.adminAccess?.fullAdmin ? next() : res.sendStatus(403);
    const handle = fn => async (req,res) => {
      res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
      try { await ready(); await fn(req,res); }
      catch (error) { console.error('Subscriber update:',error.code || error.name); res.status(500).json({error:'Could not update subscriptions.'}); }
    };
    app.get('/api/marketing-confirm',handle(async(req,res)=>{
      if (!/^[a-f0-9]{64}$/.test(String(req.query.token))) return res.sendStatus(400);
      res.type('html').send('<!doctype html><meta name="viewport" content="width=device-width"><title>Ready Bartending</title><main style="font:18px system-ui;max-width:34rem;margin:10vh auto;padding:1rem"><h1>Ready Bartending</h1><p>Subscribe to event news and special offers by email. You can unsubscribe anytime.</p><form method="post"><button style="font:inherit;padding:12px">Confirm email signup</button></form></main>');
    }));
    app.post('/api/marketing-confirm',handle(async(req,res)=>{
      const ok=typeof req.query.token==='string' && await confirm(req.query.token);
      res.status(ok?200:410).type('text').send(ok?'Thanks! Your Ready Bartending email subscription is confirmed.':'This link expired or was already used. Request a new link if needed.');
    }));
    app.get('/api/admin/subscribers',admin,handle(async(req,res)=>{
      const {rows}=await pool.query(`SELECT email,source,changed_at,
        CASE WHEN status='Pending' AND expires<now() THEN 'Expired' ELSE status END status,
        CASE WHEN welcome_at IS NOT NULL THEN 'Sent' WHEN status='Verified' THEN
          CASE WHEN attempts>=3 AND retry_at<now() THEN 'Failed' ELSE 'Queued' END END welcome
        FROM marketing_subscribers ORDER BY changed_at DESC NULLS LAST,email`);
      res.json(rows);
    }));
    app.post('/api/admin/subscribers',admin,handle(async(req,res)=>{
      const {action,email}=req.body || {};
      if (!email || !['unsubscribe','block','unblock'].includes(action)) return res.sendStatus(400);
      if (action==='unblock') await pool.query("UPDATE marketing_subscribers SET status='Unsubscribed',changed_at=now() WHERE email=$1 AND status='Blocked'",[email]);
      else await stop(email,action==='block');
      res.json({ok:true});
    }));
  }
  return { ready, request, confirm, booking, stop, tick, mount };
}
