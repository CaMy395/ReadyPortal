import crypto from 'node:crypto';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const tokenPattern = /^[a-f0-9]{32}$/;
export const smsConsentText = 'I agree to receive recurring automated marketing texts from Ready Bartending at the number provided. Consent is not required to purchase. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.';
export function normalizeSignupPhone(value) {
  if (typeof value !== 'string' || value.length > 40 || !/^[+()\d\s.-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  const normalized = digits.length === 10 ? '1' + digits : digits;
  return /^1[2-9]\d{2}[2-9]\d{6}$/.test(normalized) ? normalized : null;
}

async function sendVerification(phone, content) {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error('Missing SMS provider');
  const response = await fetch('https://api.brevo.com/v3/transactionalSMS/send', {
    method: 'POST',
    headers: {'api-key': key, 'Content-Type': 'application/json'},
    body: JSON.stringify({sender:process.env.BREVO_SMS_SENDER || 'ReadyBart',
      recipient:phone, type:'transactional', organisationPrefix:'Ready Bartending', content}),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('SMS verification rejected');
}

export function createSmsSubscribers(pool, {consent, notify, deliver=sendVerification,
  baseUrl='https://www.readybartending.com'} = {}) {
  let schema;
  async function ready() {
    await consent();
    schema ||= pool.query(`
      CREATE TABLE IF NOT EXISTS marketing_sms_signups (
        phone text PRIMARY KEY, source text NOT NULL, consent_text text NOT NULL,
        status text NOT NULL, requested_at timestamptz NOT NULL,
        confirmed_at timestamptz, token_hash text UNIQUE, expires_at timestamptz
      );
      CREATE TABLE IF NOT EXISTS marketing_sms_signup_attempts (
        id bigserial PRIMARY KEY, address_hash text NOT NULL, attempted_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS marketing_sms_signup_attempts_time_idx ON marketing_sms_signup_attempts(attempted_at);
    `).catch(error => {schema=undefined; throw error;});
    await schema;
  }

  async function transaction(fn) {
    await ready();
    const db=await pool.connect();
    try {
      await db.query('BEGIN');
      const result=await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {db.release();}
  }
  // All requests for one number use the same canonical phone, while the existing
  // client/audience model remains the single source of truth for marketing consent.
  const matchingPhone = "regexp_replace(COALESCE(phone,''), '[^0-9]', '', 'g') IN ($1, substr($1,2))";
  async function request(phone,source,address) {
    const token=crypto.randomBytes(16).toString('hex');
    const hash=digest(token);
    const result=await transaction(async db=>{
      // Serialize only short signup reservations; external delivery is outside this transaction.
      await db.query('SELECT pg_advisory_xact_lock(704119321)');
      await db.query("DELETE FROM marketing_sms_signup_attempts WHERE attempted_at < now()-interval '1 day'");
      const existing=await db.query(`SELECT 1 FROM clients WHERE ${matchingPhone}
        AND sms_opt_in IS TRUE AND sms_campaign_opt_in=$1 LIMIT 1`,[phone]);
      if (existing.rowCount) return 'already';
      const pending=await db.query("SELECT status FROM marketing_sms_signups WHERE phone=$1 AND requested_at>now()-interval '24 hours' AND status IN ('Pending','Failed')",[phone]);
      if (pending.rowCount) return pending.rows[0].status==='Pending'?'already':'limited';
      const {rows:[limits]}=await db.query(`SELECT count(*)::int total,
        count(*) FILTER (WHERE address_hash=$1 AND attempted_at>now()-interval '1 hour')::int address
        FROM marketing_sms_signup_attempts`,[digest(address)]);
      if (limits.total>=50 || limits.address>=5) return 'limited';
      await db.query('INSERT INTO marketing_sms_signup_attempts(address_hash) VALUES ($1)',[digest(address)]);
      await db.query(`INSERT INTO marketing_sms_signups(phone,source,consent_text,status,requested_at,token_hash,expires_at)
        VALUES ($1,$2,$3,'Pending',now(),$4,now()+interval '24 hours')
        ON CONFLICT(phone) DO UPDATE SET source=excluded.source,consent_text=excluded.consent_text,
        status='Pending',requested_at=now(),token_hash=excluded.token_hash,expires_at=excluded.expires_at`,
        [phone,source,smsConsentText,hash]);
      return 'reserved';
    });
    if (result==='limited') return {limited:true};
    if (result==='already') return {ok:true};
    try {
      await deliver(phone, 'Confirm marketing texts: '+baseUrl.replace(/\/$/,'')+
        '/api/sms-marketing-confirm?token='+token+' Ignore if not requested.');
    } catch (error) {
      await pool.query("UPDATE marketing_sms_signups SET status='Failed',token_hash=NULL WHERE token_hash=$1",[hash]);
      throw error;
    }
    return {ok:true};
  }

  async function confirm(token) {
    if (typeof token !== 'string' || !tokenPattern.test(token)) return false;
    const phone=await transaction(async db=>{
      await db.query('SELECT pg_advisory_xact_lock(704119321)');
      const {rows}=await db.query(`UPDATE marketing_sms_signups SET status='Verified',token_hash=NULL,
        confirmed_at=now() WHERE token_hash=$1 AND status='Pending' AND expires_at>now() RETURNING phone`,[digest(token)]);
      if (!rows.length) return null;
      const phone=rows[0].phone;
      const updated=await db.query(`UPDATE clients SET sms_opt_in=true,sms_campaign_opt_in=$1,
        sms_opt_in_at=now(),sms_opt_source='verified-website-signup',sms_opt_updated_at=now()
        WHERE ${matchingPhone}`,[phone]);
      if (!updated.rowCount) await db.query(`INSERT INTO clients(full_name,email,phone,sms_opt_in,sms_campaign_opt_in,
        sms_opt_in_at,sms_opt_source,sms_opt_updated_at) VALUES ('',NULL,$1,true,$1,now(),'verified-website-signup',now())`,[phone]);
      return phone;
    });
    if (phone) Promise.resolve().then(notify).catch(()=>console.error('SMS signup notification failed'));
    return Boolean(phone);
  }

  async function cleanup() {
    await ready();
    await pool.query("DELETE FROM marketing_sms_signups WHERE status IN ('Pending','Failed') AND requested_at<now()-interval '7 days'");
    await pool.query("DELETE FROM marketing_sms_signup_attempts WHERE attempted_at<now()-interval '1 day'");
  }

  function mount(app) {
    const handle=fn=>async(req,res)=>{
      res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
      try {await fn(req,res);}
      catch (error) {console.error('SMS signup:',error.code || error.name);res.status(503).json({error:'Could not process the text signup. Please try again later.'});}
    };
    app.post('/api/sms-marketing-signup',handle(async(req,res)=>{
      const phone=normalizeSignupPhone(req.body?.phone);
      if (!phone || req.body?.smsMarketingOptIn!==true) return res.status(400).json({error:'Enter a valid US mobile number and agree to marketing texts.'});
      if (req.body.website) return res.json({ok:true});
      const address=String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',').pop().trim();
      const result=await request(phone,req.body.source==='popup'?'Website popup':'Signup page',address);
      if(result.limited) return res.status(429).json({error:'Please check for an earlier confirmation text or try again tomorrow.'});
      return res.json({ok:true});
    }));
    app.get('/api/sms-marketing-confirm',handle(async(req,res)=>{
      if(typeof req.query.token!=='string'||!tokenPattern.test(req.query.token)) return res.sendStatus(400);
      res.type('html').send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ready Bartending text signup</title><main style="font:18px system-ui;max-width:34rem;margin:10vh auto;padding:1rem"><h1>Ready Bartending</h1><p>'+smsConsentText+'</p><p><a href="/rb/privacy-policy#marketing-texts">Privacy policy and text terms</a></p><form method="post"><button style="font:inherit;padding:12px">Confirm text signup</button></form></main>');
    }));
    app.post('/api/sms-marketing-confirm',handle(async(req,res)=>{
      const ok=await confirm(req.query.token);
      res.status(ok?200:410).type('text').send(ok?'Thanks! Your Ready Bartending text subscription is confirmed.':'This link expired or was already used. Request a new link if needed.');
    }));
  }
  return {ready,request,confirm,cleanup,mount};
}
