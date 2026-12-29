import { createHash } from 'node:crypto';

const clean = value => typeof value === 'string' ? value.trim() : '';
const lower = value => clean(value).toLowerCase();
const absent = value => ['', 'n/a', 'none', 'no', 'not applicable'].includes(lower(value));
const review = reason => ({ status: 'Review', reason });
const isInteger = (value, min, max) => ['string','number'].includes(typeof value) && /^(0|[1-9]\d*)$/.test(String(value)) &&
  Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
const roundMoney = value => Math.round(value * 100) / 100;
export const isAutomaticQuote = quote => /^AQ-\d+$/.test(String(quote?.quoteNumber || quote?.quote_number || ''));
export const awaitsAvailability = quote => isAutomaticQuote(quote) && Number(quote?.amount_paid || 0)<=0 && lower(quote?.status)!=='accepted';
export const validQuoteEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[A-Z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/i.test(value.trim());

const staffNames = new Map([['bartender', 'Bartender'], ['server', 'Server'], ['barback', 'Bar-Back']]);
const addonNames = new Map([['ready_bar','Ready Bar'], ['quick_bar','Quick Bar'], ['dry_ice','Dry Ice'], ['drink_toppers','Drink Toppers']]);
const itemNames = new Map([...staffNames, ...addonNames]);
const acceptableEventSuffix = /^(?:\s*[-–:]\s*|\s+)(?:birthday(?: party)?|wedding(?: reception)?|anniversary(?: party)?|baby shower|bridal shower|graduation(?: party)?|private(?: party| event)?|corporate(?: party| event)?|reunion|engagement(?: party)?|housewarming(?: party)?|celebration|dinner(?: party)?|party)$/i;
const ageClear = value => {
  const text = clean(value);
  const match = /^(\d{2})(?:\s*(?:\+|and up|and older|years and over)|\s*[-–]\s*(\d{2}))$/i.exec(text);
  return !!match && Number(match[1]) >= 21 && (!match[2] || Number(match[2]) >= Number(match[1]));
};
const dateParts = date => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const value = new Date(date + 'T00:00:00Z');
  return Number.isNaN(+value) || value.toISOString().slice(0,10) !== date ? null : value;
};
const easternDate = now => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
// The published policy does not define which special/holiday dates attract the
// holiday fee. Route the usual federal and high-demand holidays to review,
// rather than silently charging an invented calendar or omitting a possible fee.
function holidayReview(date) {
  const fixed = new Set(['01-01','02-14','06-19','07-04','10-31','11-11','12-24','12-25','12-26','12-31']);
  const m = date.getUTCMonth()+1, d = date.getUTCDate(), weekday = date.getUTCDay();
  const md = date.toISOString().slice(5,10);
  if (fixed.has(md)) return true;
  for (const delta of [-1,1]) {
    const adjacent = new Date(+date + delta * 86400000);
    if ((weekday===1 && delta===-1 && adjacent.getUTCDay()===0 || weekday===5 && delta===1 && adjacent.getUTCDay()===6)
        && fixed.has(adjacent.toISOString().slice(5,10))) return true;
  }
  // Federal floating holidays, Mother's/Father's Day, Thanksgiving weekend.
  if ((m===1 || m===2) && weekday===1 && d>=15 && d<=21 ||
      m===5 && weekday===1 && d>=25 ||
      m===9 && weekday===1 && d<=7 ||
      m===10 && weekday===1 && d>=8 && d<=14 ||
      m===5 && weekday===0 && d>=8 && d<=14 ||
      m===6 && weekday===0 && d>=15 && d<=21 ||
      m===11 && (weekday===4 && d>=22 && d<=28 || weekday===5 && d>=23 && d<=29)) return true;
  // Easter (Gregorian computus), with Good Friday and Easter Monday.
  const y=date.getUTCFullYear(), a=y%19, b=Math.floor(y/100), c=y%100, f=Math.floor((b+8)/25);
  const h=(19*a+b-Math.floor(b/4)-Math.floor((b-f+1)/3)+15)%30;
  const l=(32+2*(b%4)+2*Math.floor(c/4)-h-c%4)%7;
  const n=h+l-7*Math.floor((a+11*h+22*l)/451)+114;
  const easter=Date.UTC(y,Math.floor(n/31)-1,n%31+1);
  return [-2,0,1].includes(Math.round((+date-easter)/86400000));
}

function getRate(catalog, name, description) {
  const matches = (catalog?.addOns || []).filter(a => a.name === name &&
    (description === undefined || a.description === description));
  if (matches.length !== 1) return null;
  const price = matches[0].price;
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
}
function tierFor(catalog, prefix, guests) {
  return catalog.filter(row => typeof row.name === 'string' && row.name.startsWith(prefix))
    .map(row => ({ row, guests: Number(row.name.match(/\((\d+) Guests\)/)?.[1]) }))
    .filter(entry => Number.isInteger(entry.guests) && entry.guests >= guests)
    .sort((a,b)=>a.guests-b.guests)[0];
}

export function planIntakeQuote(input, { publicPackages, quoteCatalog, now = new Date(), roundTripMiles } = {}) {
  const p = input || {};
  // Old clients did not see the clarified duration/transport questions. Preserve
  // their inquiries for manual review; never infer what they meant.
  if (p.autoQuoteVersion !== 1) return review('Quote options not confirmed on current form');
  const service = clean(p.service), type = clean(p.eventType);
  const pkg = Object.hasOwn(publicPackages || {}, service) ? publicPackages[service] : null;
  const staffing = service === 'Event Staffing';
  if (!staffing && !pkg) return review('Custom or unpriced service');
  if (!(type === service || type.startsWith(service) && acceptableEventSuffix.test(type.slice(service.length)))) return review('Custom event instructions');
  if (!validQuoteEmail(p.email) || lower(p.email) !== lower(p.confirmEmail) ||
      !clean(p.fullName) || clean(p.fullName).length > 120 || !/^[\d()+. -]{7,40}$/.test(clean(p.phone))) return review('Contact details need confirmation');
  if (p.addressTbd !== false || lower(p.eventState) !== 'fl' || !clean(p.eventStreet) || !clean(p.eventCity) ||
      !/^\d{5}(?:-\d{4})?$/.test(clean(p.eventZip)) || clean(p.eventLocation).length > 300) return review('Event location or travel requires review');
  const date = dateParts(clean(p.date)), today = dateParts(easternDate(now));
  if (!date || !today || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clean(p.time)) || (+date - +today) < 7*86400000) return review('Short-notice or invalid event date');
  if (holidayReview(date)) return review('Holiday or special-date pricing requires review');
  if (!isInteger(p.guestCount,1,250) || !isInteger(p.eventDuration,4,12)) return review('Guest count or service duration needs review');
  const guests = Number(p.guestCount), hours = Number(p.eventDuration);
  if (pkg && (guests > pkg.guests || hours !== pkg.serviceHours)) return review('Selected package guest capacity or service hours do not match');
  if (pkg && (!ageClear(p.ageRange) || lower(p.openBar) !== 'yes')) return review('Alcohol service details need confirmation');
  if (p.additionalPrepTime !== false || p.ndaRequired !== false || p.foodCatering !== false ||
      p.bartendingLicenseRequired !== false || p.insuranceRequired !== false || p.liquorLicenseRequired !== false ||
      p.indoorsEvent !== true || lower(p.onSiteParking) !== 'yes' || lower(p.genderMatters) !== 'no' ||
      !['formal','casual','sexy'].includes(lower(p.staffAttire)) || !['home','venue'].includes(lower(p.homeOrVenue)) ||
      !absent(p.additionalComments) || /elegance|latoya diah/i.test([p.venueName,p.eventLocation,p.referral].map(clean).join(' '))) {
    return review('Special venue, staffing, licensing or event requirements');
  }
  if (!Array.isArray(p.addons) || p.addons.length > 12 ||
      !Array.isArray(p.locationFeatures) || !p.locationFeatures.length) return review('Add-on or venue details need review');
  const chosen = new Map();
  for (const item of p.addons) {
    const key = item?.key;
    if (!itemNames.has(key) || chosen.has(key) || !isInteger(item.qty,1,25) ||
      (item.name !== undefined && lower(item.name).replace(/[-\s]/g,'') !== lower(itemNames.get(key)).replace(/[-\s]/g,''))) return review('Unknown, duplicate, or unpriced add-on');
    // Ignore prices/amounts supplied by the browser completely.
    chosen.set(key,Number(item.qty));
  }
  if (staffing && ![...staffNames.keys()].some(key => chosen.has(key))) return review('Select a priced staff role');
  const staffTier = tierFor(quoteCatalog || [],'Event Staffing ',guests);
  if (!staffTier) return review('No standard staffing rate found');
  if (staffing && /at least 4 staff/i.test(staffTier.row.description || '') &&
      [...staffNames.keys()].reduce((sum,key)=>sum+(chosen.get(key)||0),0)<4) return review('Staffing minimum needs review');

  const lines = [];
  const add = (name, description, unitPrice, quantity) => {
    if (typeof unitPrice !== 'number' || !Number.isFinite(unitPrice) || unitPrice <=0) return false;
    lines.push({name,description,unitPrice,quantity,amount:roundMoney(unitPrice*quantity)});
    return true;
  };
  if (pkg) {
    const description = 'Standard package • up to '+pkg.guests+' guests • '+pkg.serviceHours+' service hours, plus included setup and breakdown'
      +(pkg.tier==='premium'?' • premium bar and beverage package':' • basic beverage package; mobile bar not included');
    if (!add(service,description,pkg.price,1)) return review('Package price needs review');
  }
  for (const [key, name] of staffNames) {
    if (!chosen.has(key)) continue;
    const qty = chosen.get(key);
    if (!add(name,'4 hours of service'+(pkg?' (additional staff)':''),getRate(staffTier.row,name,'4 hours'),qty)) return review('Staffing rate unavailable');
    if (hours>4 && !add(name,'Extra hour(s)',getRate(staffTier.row,name,'Extra hour(s)'),qty*(hours-4))) return review('Extra staffing hour rate unavailable');
  }

  const customTier = tierFor(quoteCatalog || [],'Custom Package ',pkg ? pkg.guests : guests);
  const rentals = (quoteCatalog || []).find(row=>row.name==='Rentals');
  const barCount = (chosen.get('ready_bar')||0)+(chosen.get('quick_bar')||0);
  const needsBar = pkg?.tier==='premium' || barCount>0;
  // Mobile inventory, multiple bars and two-vehicle delivery require review.
  if (barCount && hours!==4) return review('Mobile bar rental duration requires review');
  if (barCount > 1 || pkg?.tier==='premium' && (barCount>0 || pkg.guests>=200)) return review('Mobile bar inventory or transport needs review');
  if (needsBar && !['yes','no'].includes(p.separateBarTransport)) return review('Mobile bar drop-off/pick-up not confirmed');
  if (pkg?.tier==='basic' && !barCount && !p.locationFeatures.includes('Built-in Bar')) return review('Basic package requires a usable bar or mobile-bar add-on');
  for (const [key,name] of addonNames) {
    if (!chosen.has(key)) continue;
    const qty=chosen.get(key);
    let rate;
    if (key==='ready_bar' || key==='quick_bar') rate=getRate(rentals,name);
    else {
      if (key==='drink_toppers' && (qty!==1 || !customTier || (pkg && customTier.guests!==pkg.guests))) return review('Drink topper quantity or guest tier requires review');
      rate=getRate(customTier?.row,name);
    }
    if (!add(name,key==='drink_toppers'?'For up to '+customTier.guests+' guests':'',rate,qty)) return review('Add-on price unavailable');
  }
  if (needsBar && p.separateBarTransport==='yes' &&
      !add('Bar Drop-off / Pick-up','Separate mobile bar transport',getRate(customTier?.row,'Bar Drop-off / Pick-up'),1)) return review('Bar transport rate unavailable');
  if (lines.length === 0 || lines.length > 20) return review('Quote line items need review');
  const total=roundMoney(lines.reduce((sum,line)=>sum+line.amount,0));
  if (!(total>0 && total<=25000)) return review('Quote total requires review');
  if (roundTripMiles === undefined) return {status:'Verify travel', lines, total};
  if (typeof roundTripMiles !== 'number' || !Number.isFinite(roundTripMiles) || roundTripMiles<0 || roundTripMiles>25) {
    return review('Travel fee or mileage needs review');
  }
  return {status:'Eligible',lines,total};
}

const digest = s => createHash('sha256').update(s).digest('hex');
export const contactMatches = (client,p) => !!client?.id && lower(client.email)===lower(p.email) &&
  lower(client.full_name)===lower(p.fullName) && String(client.phone||'').replace(/\D/g,'')===String(p.phone||'').replace(/\D/g,'');

// Lazily migrate only the existing intake table and a small, bounded rate-limit
// table. The base intake submission does not depend on the new schema or mail.
export function createIntakeAutoQuoter(pool, {publicPackages, quoteCatalog, drivingMiles, sendQuoteEmail,enabled=true}) {
  let schema;
  const ready = () => schema ??= pool.query(
    "ALTER TABLE intake_forms ADD COLUMN IF NOT EXISTS auto_quote_id bigint, ADD COLUMN IF NOT EXISTS auto_quote_status text, ADD COLUMN IF NOT EXISTS auto_quote_reason text;" +
    "CREATE TABLE IF NOT EXISTS intake_auto_quote_limits (scope text NOT NULL, hour timestamptz NOT NULL, requests integer NOT NULL, PRIMARY KEY(scope,hour));"
  ).catch(err=>{schema=undefined;throw err;});
  const mark = (id,status,reason) => pool.query('UPDATE intake_forms SET auto_quote_status=$2, auto_quote_reason=$3 WHERE id=$1',[id,status,reason||null]);
  async function reserveAllowance(scope,limit) {
    const result=await pool.query(
      "INSERT INTO intake_auto_quote_limits(scope,hour,requests) VALUES ($1,date_trunc('hour',now()),1) " +
      "ON CONFLICT(scope,hour) DO UPDATE SET requests=intake_auto_quote_limits.requests+1 WHERE intake_auto_quote_limits.requests<$2 RETURNING requests",
      [scope,limit]);
    return result.rowCount===1;
  }
  async function process({intakeId,client,form}) {
    let quote;
    try {
      await ready();
      const prior=await pool.query('SELECT auto_quote_id,auto_quote_status,auto_quote_reason FROM intake_forms WHERE id=$1',[intakeId]);
      if (prior.rows[0]?.auto_quote_id) return {status:prior.rows[0].auto_quote_status||'Delivery unconfirmed',reason:prior.rows[0].auto_quote_reason||'Check linked quote',quoteNumber:'AQ-'+intakeId};
      const reject=async reason=>{await mark(intakeId,'Review',reason);return review(reason);};
      if (!enabled) return reject('Automatic quotes disabled; review inquiry');
      if (!contactMatches(client,form)) return reject('Contact differs from existing client details');
      let plan=planIntakeQuote(form,{publicPackages,quoteCatalog});
      if (plan.status!=='Verify travel') return reject(plan.reason);
      await pool.query("UPDATE intake_forms SET auto_quote_status='Checking pricing',auto_quote_reason='Automatic quote check in progress; refresh before drafting' WHERE id=$1 AND auto_quote_id IS NULL",[intakeId]);
      // Also cap distance lookups before invoking the provider. Delete expired
      // rate-limit buckets to keep the table bounded.
      await pool.query("DELETE FROM intake_auto_quote_limits WHERE hour < now()-interval '2 days'");
      if (!await reserveAllowance('all',40) || !await reserveAllowance('email:'+digest(lower(form.email)),3)) return reject('Automatic quote allowance reached; review inquiry');
      const origin='1030 NW 200th Terrace, Miami, FL 33169';
      let miles;
      try {
        const distances=await Promise.all([drivingMiles(origin,form.eventLocation),drivingMiles(form.eventLocation,origin)]);
        if (distances.every(n=>typeof n==='number' && Number.isFinite(n) && n>=0)) miles=distances[0]+distances[1];
      } catch { /* review rather than guessing travel */ }
      plan=planIntakeQuote(form,{publicPackages,quoteCatalog,roundTripMiles:miles===undefined?null:miles});
      if (plan.status!=='Eligible') return reject(plan.reason);
      const db=await pool.connect();
      try {
        await db.query('BEGIN');
        // Serialize same-recipient reservations across processes; one pending quote
        // per recipient/event date, even if a retry changes add-ons or event time.
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['intake-autoquote:'+lower(form.email)]);
        const state=await db.query('SELECT auto_quote_id,auto_quote_status,auto_quote_reason FROM intake_forms WHERE id=$1 FOR UPDATE',[intakeId]);
        if (!state.rowCount || state.rows[0].auto_quote_id) {
          await db.query('ROLLBACK');
          return {status:state.rows[0]?.auto_quote_status||'Delivery unconfirmed',reason:state.rows[0]?.auto_quote_reason||'Check linked quote'};
        }
        const existing=await db.query('SELECT id FROM quotes WHERE (client_id=$1 OR lower(trim(client_email))=$2) AND event_date::date=$3::date LIMIT 1',[client.id,lower(form.email),form.date]);
        if (existing.rowCount) {
          await db.query("UPDATE intake_forms SET auto_quote_status='Review',auto_quote_reason='A quote already exists for this email and event date; check before sending another' WHERE id=$1",[intakeId]);
          await db.query('COMMIT');
          return review('A quote already exists for this email and event date; check before sending another');
        }
        const quoteNumber='AQ-'+intakeId;
        const date=easternDate(new Date());
        const inserted=await db.query(
          "INSERT INTO quotes(client_id,date,total_amount,status,quote_number,client_name,client_email,client_phone,event_date,event_time,location,items,deposit_amount,paid_in_full) "+
          "VALUES($1,$2,$3,'Pending',$4,$5,$6,$7,$8,$9,$10,$11,0,false) RETURNING id",
          [client.id,date,plan.total,quoteNumber,clean(form.fullName),lower(form.email),clean(form.phone),form.date,form.time,form.eventLocation,JSON.stringify(plan.lines)]);
        quote={ id:inserted.rows[0].id, quoteNumber,quoteDate:date,clientName:clean(form.fullName),clientEmail:lower(form.email),
          clientPhone:clean(form.phone),eventDate:form.date,eventTime:form.time,location:form.eventLocation,items:plan.lines,total_amount:plan.total,
          status:'Pending',deposit_amount:0,paid_in_full:false,amount_paid:0,balance_due:plan.total };
        await db.query("UPDATE intake_forms SET auto_quote_id=$2,auto_quote_status='Delivery unconfirmed',auto_quote_reason='Check the saved quote before resending' WHERE id=$1",
          [intakeId,quote.id]);
        await db.query('COMMIT');
      } catch(error) {
        await db.query('ROLLBACK').catch(()=>{});
        throw error;
      } finally { db.release(); }

      // At most one automatic SMTP attempt, after durable commit. A crash or
      // uncertain SMTP result remains visible for review; do not auto-retry.
      try {
        await sendQuoteEmail(quote.clientEmail,quote);
        await mark(intakeId,'Sent','Quote emailed; availability and booking still pending');
        return {status:'Sent',reason:'Quote emailed; availability and booking still pending',quoteNumber:quote.quoteNumber};
      } catch {
        await mark(intakeId,'Delivery unconfirmed','Check the saved quote and resend manually if needed').catch(()=>{});
        return {status:'Delivery unconfirmed',reason:'Check the saved quote and resend manually if needed',quoteNumber:quote.quoteNumber};
      }
    } catch(error) {
      console.error('Automatic intake quote:',error.code||error.name);
      const reason=quote?'Check the saved quote and email delivery before retrying':'Automatic quote could not be prepared; review this inquiry';
      await mark(intakeId,quote?'Delivery unconfirmed':'Review',reason).catch(()=>{});
      return {status:quote?'Delivery unconfirmed':'Review',reason};
    }
  }
  return {process};
}
