import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPreparedDraft,isAutomaticQuote } from './intakeAutoQuotes.js';
import { createDraftApprovalService,draftReviewVersion,draftCanEdit,validateDraftForSend } from './draftQuoteApproval.js';

const base={id:91,quote_number:'AQ-42',status:'Draft',client_id:11,client_name:'Example Client',
  client_email:'example@example.invalid',client_phone:'3055550100',date:'2027-01-01',event_date:'2027-01-30',
  event_time:'19:00:00',location:'Example event address',total_amount:'200.00',deposit_amount:0,paid_in_full:false,
  items:[{name:'Bartender',quantity:1,amount:200,description:'4 hours'}]};
function fixture({fail=false,paid=0}={}){
  const quote=structuredClone(base),review={id:42,auto_quote_status:'Draft ready',auto_quote_attempted_at:null};
  const queries=[],sent=[];
  let at=new Date('2027-01-02T15:00:00Z'),failMail=fail;
  const db={query:async(sql,params)=>{
    queries.push({sql,params});
    if(sql.startsWith('SELECT * FROM quotes'))return {rows:[{...quote}],rowCount:1};
    if(sql.startsWith('SELECT id,auto_quote_status'))return {rows:[{...review}],rowCount:1};
    if(sql.startsWith('SELECT COUNT'))return {rows:[{payment_count:paid}],rowCount:1};
    if(sql.includes("SET auto_quote_status='Sending'")){review.auto_quote_status='Sending';review.auto_quote_attempted_at=at;}
    if(sql.startsWith("UPDATE quotes SET status='Pending'"))quote.status='Pending';
    if(sql.includes("SET auto_quote_status='Sent'"))review.auto_quote_status='Sent';
    return {rows:[{id:91}],rowCount:1};
  },release:()=>{}};
  const pool={query:async(sql,params)=>{
    queries.push({sql,params});
    if(sql.startsWith('SELECT auto_quote_status'))return {rows:[{...review}],rowCount:1};
    if(sql.includes("SET auto_quote_status='Delivery unconfirmed'"))review.auto_quote_status='Delivery unconfirmed';
    return {rowCount:1,rows:[]};
  },connect:async()=>db};
  const service=createDraftApprovalService(pool,{now:()=>at,sendQuoteEmail:async(email,payload)=>{
    assert.equal(review.auto_quote_status,'Sending');assert.ok(queries.some(x=>x.sql==='COMMIT'));
    sent.push({email,payload});if(failMail)throw Error('Provider uncertain');
  }});
  const approve=(overrides={})=>service.approveAndSend(91,{confirm:true,reviewVersion:draftReviewVersion(quote),...overrides});
  return {service,quote,review,queries,sent,approve,advance:()=>{at=new Date(+at+16*60*1000);failMail=false;}};
}
test('explicit approval sends reviewed saved price once, preserves Pending unpaid booking',async()=>{
  const f=fixture();
  const before=await f.service.getReview(f.quote);
  assert.equal(before.draft_can_edit,true);
  await assert.rejects(f.approve({confirm:false}),e=>e.status===400);
  assert.equal(f.sent.length,0);
  f.quote.items[0].amount=275;f.quote.total_amount='275.00';
  await assert.rejects(f.approve({reviewVersion:before.draft_review_version}),e=>e.status===409);
  assert.equal(f.sent.length,0);
  const done=await f.approve();
  assert.equal(done.status,'Sent');assert.equal(f.sent.length,1);
  assert.equal(f.sent[0].email,f.quote.client_email);assert.equal(f.sent[0].payload.total_amount,275);
  assert.equal(f.sent[0].payload.status,'Pending');assert.equal(f.sent[0].payload.amount_paid,0);
  assert.equal(f.quote.status,'Pending');assert.equal(f.review.auto_quote_status,'Sent');
  await assert.rejects(f.approve(),e=>e.status===409);
  assert.equal(f.sent.length,1);
});
test('incorrect amounts, invalid event, or recorded payments cannot be approved',async()=>{
  for(const patch of [{total_amount:'199.00'},{items:[{name:'',quantity:1,amount:200}]},{event_date:'2026-12-01'},{event_time:'later'},{client_email:'a@example.invalid,b@example.invalid'}]){
    const f=fixture();Object.assign(f.quote,patch);
    await assert.rejects(f.approve(),e=>e.status===400);
    assert.equal(f.sent.length,0);
  }
  const paid=fixture({paid:1});
  await assert.rejects(paid.approve(),e=>e.status===409);
  assert.equal(paid.sent.length,0);
});
test('uncertain SMTP freezes draft, suppresses retries until explicit checked retry window',async()=>{
  const f=fixture({fail:true});
  await assert.rejects(f.approve(),e=>e.status===503);
  assert.equal(f.sent.length,1);assert.equal(f.quote.status,'Draft');
  assert.equal(f.review.auto_quote_status,'Delivery unconfirmed');
  const review=await f.service.getReview(f.quote);assert.equal(review.draft_can_edit,false);assert.equal(review.draft_can_retry,false);
  await assert.rejects(f.approve({retryUnconfirmed:true}),e=>e.status===409);
  f.advance();
  await assert.rejects(f.approve(),e=>e.status===409);
  assert.equal((await f.service.getReview(f.quote)).draft_can_retry,true);
  assert.equal((await f.approve({retryUnconfirmed:true})).status,'Sent');assert.equal(f.sent.length,2);
});
const source = readFileSync(new URL('../app.js',import.meta.url),'utf8');
const response=()=>({code:200,body:null,status(n){this.code=n;return this;},json(v){this.body=v;return this;},send(v){this.body=v;return this;}});
function extracted(startMarker,endMarker,method,args,values) {
  const start=source.indexOf(startMarker),end=source.indexOf(endMarker,start);
  assert.ok(start>=0&&end>start);
  let callback;
  new Function('app',...args,source.slice(start,end))({[method]:(path,fn)=>{callback=fn;}},...values);
  return callback;
}
test('real approve-send route confirms approval and never sends on unconfirmed/stale request',async()=>{
  const f=fixture();
  const handler=extracted("app.post('/api/quotes/:id/approve-send'","app.post('/api/quotes/:id/reconcile-sent'",'post',['draftApproval'],[f.service]);
  let res=response();
  await handler({params:{id:91},body:{confirm:false,reviewVersion:draftReviewVersion(f.quote)}},res);
  assert.equal(res.code,400);assert.equal(f.sent.length,0);
  res=response();await handler({params:{id:91},body:{confirm:true,reviewVersion:draftReviewVersion(f.quote)}},res);
  assert.equal(res.code,200);assert.equal(f.sent.length,1);
});
test('real generic quote email route refuses an internal draft and still sends a manual quote',async()=>{
  let row={...base},sent=0;
  const handler=extracted("app.post('/api/send-quote-email'","// PATCH /api/users/:id/ack-staff-terms",'post',
    ['pool','isPreparedDraft','sendQuoteEmail'],[{query:async()=>({rowCount:1,rows:[row]})},isPreparedDraft,async()=>{sent++;}]);
  let res=response();await handler({body:{email:base.client_email,quote:{id:91}}},res);
  assert.equal(res.code,409);assert.equal(sent,0);
  row={...base,quote_number:'Q-91',status:'Pending'};
  res=response();await handler({body:{email:base.client_email,quote:{id:91}}},res);
  assert.equal(res.code,200);assert.equal(sent,1);
});
test('real draft PATCH saves edited pricing without e-mail and blocks status/payment changes',async()=>{
  const writes=[],state={auto_quote_status:'Draft ready',auto_quote_attempted_at:null};
  const db={query:async(sql,params)=>{
    if(sql.includes('SELECT id, quote_number, client_id'))return {rows:[{...base}],rowCount:1};
    if(sql.startsWith('SELECT auto_quote_status'))return {rows:[state]};
    if(sql.startsWith('SELECT COUNT'))return {rows:[{payment_count:0,amount_paid:0}]};
    if(sql.includes('UPDATE quotes'))writes.push({sql,params});
    return {rows:[{...base}],rowCount:1};
  },release:()=>{}};
  const handler=extracted("app.patch('/api/quotes/:id',","// Update quote status",'patch',
    ['pool','isPreparedDraft','draftCanEdit'],[{connect:async()=>db},isPreparedDraft,draftCanEdit]);
  let res=response();await handler({params:{id:91},body:{status:'Draft',items:[{name:'Bartender',quantity:1,amount:250}],total_amount:'250.00'}},res);
  assert.equal(res.code,200);assert.equal(writes.length,1);assert.ok(writes[0].params.includes('250.00'));
  for(const body of [{status:'Accepted'},{paid_in_full:true},{deposit_amount:100},{clientEmail:'other@example.invalid'}]){
    res=response();await handler({params:{id:91},body},res);assert.equal(res.code,409);
  }
  state.auto_quote_status='Sending';state.auto_quote_attempted_at=new Date();
  res=response();await handler({params:{id:91},body:{total_amount:'300.00'}},res);
  assert.equal(res.code,409);assert.equal(writes.length,1);
});
test('real add-payment route rejects an unsent draft before creating a ledger row',async()=>{
  const inserts=[];
  const db={query:async(sql)=>{
    if(sql.includes('FROM quotes q'))return {rowCount:1,rows:[base]};
    if(sql.includes('INSERT INTO quote_payments'))inserts.push(sql);
    return {rows:[],rowCount:1};
  },release:()=>{}};
  const handler=extracted('app.post("/api/quotes/:id/payments"','// RECALCULATE QUOTE TOTALS','post',['pool','isPreparedDraft'],[{connect:async()=>db},isPreparedDraft]);
  // Extract ends at a comment heading after the route; no provider calls occur.
  const res=response();await handler({params:{id:91},body:{amount:100}},res);
  assert.equal(res.code,409);assert.equal(inserts.length,0);
});

test('after checking prior delivery, reconcile without sending another email',async()=>{
  const f=fixture({fail:true});
  await assert.rejects(f.approve(),e=>e.status===503);
  const version=draftReviewVersion(f.quote);
  await assert.rejects(f.service.resolveSent(91,{confirm:true,reviewVersion:version}),e=>e.status===409);
  f.advance();
  await assert.rejects(f.service.resolveSent(91,{confirm:false,reviewVersion:version}),e=>e.status===400);
  assert.equal((await f.service.resolveSent(91,{confirm:true,reviewVersion:version})).status,'Sent');
  assert.equal(f.sent.length,1);assert.equal(f.quote.status,'Pending');
});

test('manual quote builder confirms recipient and amount before existing create/send endpoint',async()=>{
  const source=readFileSync(new URL('../../frontend/src/components/Admin/Quotes.js',import.meta.url),'utf8');
  const start=source.indexOf('const handleSendQuote = async () => {'),end=source.indexOf('const handleImportPackage',start);
  assert.ok(start>=0&&end>start);
  let approved=false;
  const prompts=[],requests=[];
  const quoteState={clientEmail:'example@example.invalid',items:[{unitPrice:200,quantity:2}],eventDate:'2027-02-01',eventTime:'19:00',location:'Example'};
  const handler=new Function('savingQuoteRef','setSavingQuote','quoteState','selectedClientState','alert','window','fetch','apiUrl','sessionStorage',source.slice(start,end)+'\nreturn handleSendQuote;')(
    {current:false},()=>{},quoteState,{id:11},()=>{},
    {confirm:message=>{prompts.push(message);return approved;}},
    async(url,options)=>{requests.push({url,payload:JSON.parse(options.body)});return {ok:true};},'https://example.invalid',{removeItem(){}});
  await handler();assert.equal(requests.length,0);
  approved=true;await handler();
  assert.match(prompts[1],/\$400\.00 to example@example\.invalid/);
  assert.equal(requests.length,1);assert.match(requests[0].url,/\/api\/quotes$/);
  assert.equal(requests[0].payload.total_amount,'400.00');
  assert.equal(requests[0].payload.status,'Pending');
});
