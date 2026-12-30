import { createHash } from 'node:crypto';
import { isPreparedDraft,validQuoteEmail } from './intakeAutoQuotes.js';

const text = value => typeof value === 'string' ? value.trim() : '';
const dateOnly = value => value instanceof Date ? value.toISOString().slice(0,10) : String(value || '').slice(0,10);
const reviewDate = now => new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const RETRY_WAIT_MS=15*60*1000;
const failure=(status,message)=>Object.assign(new Error(message),{status});
const parseItems = value => {
  if(typeof value==='string') {try{return JSON.parse(value);}catch{return null;}}
  return value;
};
const cents = raw => {
  if(!['string','number'].includes(typeof raw) || !/^-?\d+(?:\.\d{1,2})?$/.test(String(raw))) return null;
  const n=Number(raw);
  return Number.isFinite(n)&&Math.abs(n)<=25000?Math.round(n*100):null;
};

// This is an optimistic review version, not an authentication token. It
// compares exactly the saved recipient, pricing, date, items and details
// the administrator saw with the locked persisted row at the send boundary.
export function draftReviewVersion(quote) {
  const items=parseItems(quote.items);
  const data=[String(quote.id),String(quote.quote_number),String(quote.client_id),quote.client_name,quote.client_email,
    quote.client_phone,dateOnly(quote.date),dateOnly(quote.event_date),String(quote.event_time||''),quote.location,
    String(quote.total_amount),Array.isArray(items)?items.map(i=>[i.name,i.description,String(i.quantity),String(i.amount)]):null];
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}
export function draftCanEdit(row) {
  return !!row && !row.auto_quote_attempted_at && ['Draft ready','Review'].includes(row.auto_quote_status);
}
export function draftCanRetry(row,now=new Date()) {
  const attempted=+new Date(row?.auto_quote_attempted_at||0);
  return !!row?.auto_quote_attempted_at && Number.isFinite(attempted) && now.getTime()-attempted>=RETRY_WAIT_MS
    && ['Sending','Delivery unconfirmed'].includes(row.auto_quote_status);
}
export function validateDraftForSend(quote,now=new Date()) {
  if(!isPreparedDraft(quote)) throw failure(409,'This quote is not an unsent draft.');
  if(!validQuoteEmail(quote.client_email)||!text(quote.client_name)||!text(quote.location)||/^tbd$/i.test(text(quote.location))) throw failure(400,'Check the recipient and event location before sending.');
  const date=dateOnly(quote.event_date), parsed=new Date(date+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(+parsed)||parsed.toISOString().slice(0,10)!==date||date<reviewDate(now)||
     !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(String(quote.event_time||''))) throw failure(400,'Review the event date and time before sending.');
  if(quote.paid_in_full||Number(quote.deposit_amount||0)!==0)throw failure(409,'Draft already contains a payment; check it before sending.');
  const items=parseItems(quote.items),total=cents(quote.total_amount);
  if(!Array.isArray(items)||items.length<1||items.length>100||total===null||total<=0)throw failure(400,'Enter a positive, complete quote total.');
  let sum=0;
  for(const item of items){
    const price=cents(item?.amount),qty=Number(item?.quantity);
    if(!text(item?.name)||text(item.name).length>200||price===null||!Number.isInteger(qty)||qty<1||qty>500)throw failure(400,'Check each item name, quantity and line amount.');
    sum+=price;
  }
  if(sum!==total)throw failure(400,'Quote line amounts must equal the saved total. Edit and save, then review again.');
  return {items,total:total/100};
}

export function createDraftApprovalService(pool,{sendQuoteEmail,now=()=>new Date()}) {
  const getReview = async quote => {
    if(!isPreparedDraft(quote))return {};
    const {rows}=await pool.query('SELECT auto_quote_status,auto_quote_reason,auto_quote_attempted_at FROM intake_forms WHERE auto_quote_id=$1 LIMIT 1',[quote.id]);
    const row=rows[0];
    return {draft_review_version:draftReviewVersion(quote),draft_review_status:row?.auto_quote_status||'Review',
      draft_review_reason:row?.auto_quote_reason||'Check linked intake before approval',
      draft_can_edit:draftCanEdit(row),draft_can_retry:draftCanRetry(row,now())};
  };
  async function approveAndSend(id,{confirm,reviewVersion,retryUnconfirmed=false}={}) {
    if(confirm!==true||typeof reviewVersion!=='string'||!/^[a-f0-9]{64}$/.test(reviewVersion))throw failure(400,'Review the saved quote and confirm approval before sending.');
    let quote,review,validated;
    const db=await pool.connect();
    try{
      await db.query('BEGIN');
      const result=await db.query('SELECT * FROM quotes WHERE id=$1 FOR UPDATE',[id]);
      quote=result.rows[0];
      if(!quote)throw failure(404,'Quote not found.');
      if(!isPreparedDraft(quote))throw failure(409,'This draft has already been released or is not eligible for approval.');
      const state=await db.query('SELECT id,auto_quote_status,auto_quote_reason,auto_quote_attempted_at FROM intake_forms WHERE auto_quote_id=$1 FOR UPDATE',[id]);
      if(state.rows.length!==1)throw failure(409,'A linked intake record is required before releasing a prepared draft.');
      review=state.rows[0];
      const current=now();
      if(!draftCanEdit(review) && !(retryUnconfirmed===true&&draftCanRetry(review,current)))throw failure(409,'A send may already be in progress or delivered. Check the sent mailbox before retrying.');
      if(reviewVersion!==draftReviewVersion(quote))throw failure(409,'The saved quote changed. Refresh, review the latest quote and approve again.');
      validated=validateDraftForSend(quote,current);
      const ledger=await db.query('SELECT COUNT(*)::int AS payment_count FROM quote_payments WHERE quote_id=$1',[id]);
      if(Number(ledger.rows[0]?.payment_count||0)>0)throw failure(409,'Draft has recorded payments; review them before sending.');
      // The durable state is claimed before SMTP; a duplicate tap or crash
      // cannot cause an automatic second send, and edits stay frozen.
      await db.query("UPDATE intake_forms SET auto_quote_status='Sending',auto_quote_reason='Reviewed send in progress; do not send another quote',auto_quote_attempted_at=now() WHERE id=$1",[review.id]);
      await db.query('COMMIT');
    }catch(error){
      await db.query('ROLLBACK').catch(()=>{});
      throw error;
    }finally{db.release();}

    try {
      // Only the explicit, authenticated approval route may pass a reviewed
      // draft as Pending to the existing mailer. No payment is recorded.
      await sendQuoteEmail(quote.client_email,{...quote,status:'Pending',items:validated.items,total_amount:validated.total,amount_paid:0,balance_due:validated.total});
    }catch(error){
      await pool.query("UPDATE intake_forms SET auto_quote_status='Delivery unconfirmed',auto_quote_reason='Check the Sent mailbox before explicitly retrying; do not create another quote' WHERE id=$1 AND auto_quote_status='Sending'",[review.id]).catch(()=>{});
      throw failure(503,'Quote delivery could not be confirmed. Check Sent mail before any retry.');
    }

    const finished=await pool.connect();
    try{
      await finished.query('BEGIN');
      const update=await finished.query("UPDATE quotes SET status='Pending' WHERE id=$1 AND status='Draft' AND quote_number=$2 RETURNING id",[id,quote.quote_number]);
      if(update.rowCount!==1)throw Error('Draft changed before finalizing send');
      await finished.query("UPDATE intake_forms SET auto_quote_status='Sent',auto_quote_reason='Reviewed quote emailed; client acceptance and booking still pending' WHERE id=$1 AND auto_quote_status='Sending'",[review.id]);
      await finished.query('COMMIT');
    }catch(error){
      await finished.query('ROLLBACK').catch(()=>{});
      // SMTP may already have succeeded. Never resend on this error.
      throw failure(503,'Quote email was accepted but the status could not be saved. Check Sent mail before any retry.');
    }finally{finished.release();}
    return {status:'Sent',quoteNumber:quote.quote_number};
  }
  async function resolveSent(id,{confirm,reviewVersion}={}) {
    // Manual reconciliation only after owner verifies the previous send in
    // Sent mail. No mail provider is invoked here.
    if(confirm!==true||typeof reviewVersion!=='string'||!/^[a-f0-9]{64}$/.test(reviewVersion))throw failure(400,'Confirm the reviewed quote was actually sent before reconciling it.');
    const db=await pool.connect();
    try{
      await db.query('BEGIN');
      const result=await db.query('SELECT * FROM quotes WHERE id=$1 FOR UPDATE',[id]);
      const quote=result.rows[0];
      if(!quote||!isPreparedDraft(quote))throw failure(409,'Only an unresolved draft can be reconciled.');
      const state=await db.query('SELECT id,auto_quote_status,auto_quote_reason,auto_quote_attempted_at FROM intake_forms WHERE auto_quote_id=$1 FOR UPDATE',[id]);
      if(state.rows.length!==1||!draftCanRetry(state.rows[0],now()))throw failure(409,'Wait for the previous send attempt to settle and check Sent mail.');
      if(reviewVersion!==draftReviewVersion(quote))throw failure(409,'The saved quote changed. Refresh and review again.');
      const update=await db.query("UPDATE quotes SET status='Pending' WHERE id=$1 AND status='Draft' AND quote_number=$2 RETURNING id",[id,quote.quote_number]);
      if(update.rowCount!==1)throw failure(409,'Draft changed.');
      await db.query("UPDATE intake_forms SET auto_quote_status='Sent',auto_quote_reason='Reviewed quote marked sent after Ready verified prior delivery' WHERE id=$1",[state.rows[0].id]);
      await db.query('COMMIT');
      return {status:'Sent',quoteNumber:quote.quote_number};
    }catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}
    finally{db.release();}
  }
  return {getReview,approveAndSend,resolveSent};
}
