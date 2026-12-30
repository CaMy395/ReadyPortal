import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntakeQuoteReviewNotifier, quoteReviewNotification } from './intakeQuoteReviewPush.js';

function fixture({sendFails=false,claimFails=false}={}) {
  const claims=new Set(),ids=new Set(),queries=[],sent=[];
  const db={query:async(sql,params)=>{
    queries.push([sql,params]);
    if(sql.startsWith('INSERT INTO intake_quote_review_push_alerts')){
      if(claimFails)throw Error('Database unavailable');
      if(ids.has(params[0])||claims.has(params[1])||claims.size>=40)return {rowCount:0,rows:[]};
      ids.add(params[0]);claims.add(params[1]);return {rowCount:1,rows:[{intake_id:params[0]}]};
    }
    return {rows:[],rowCount:0};
  },release:()=>{}};
  const pool={query:async(sql,params)=>{queries.push([sql,params]);return {rows:[]};},connect:async()=>db};
  const notifier=createIntakeQuoteReviewNotifier(pool,{send:async payload=>{sent.push(payload);if(sendFails)throw Error('Provider unavailable');return 1;}});
  return {notifier,queries,sent};
}
const form={email:'private@example.invalid',date:'2027-02-10',time:'17:00',eventLocation:'Private home address',
  service:'Event Staffing',guestCount:'25',eventDuration:'4',addons:[{key:'bartender',qty:1}],additionalComments:'Private details'};
const call=(notifier,intakeId,status='Review',patch={})=>notifier.notify({intakeId,form:{...form,...patch},quoteResult:{status,reason:'private client reason'}});
test('prepared drafts, manual review and uncertain delivery push generic content after durable claim',async()=>{
  const f=fixture();
  assert.equal(await call(f.notifier,1,'Sent'),0);assert.equal(f.queries.length,0);
  assert.equal(await call(f.notifier,2,'Draft ready'),1);
  assert.equal(await call(f.notifier,4,'Review',{time:'19:00'}),1);
  assert.equal(await call(f.notifier,3,'Delivery unconfirmed',{time:'18:00'}),1);
  const payload=quoteReviewNotification(2);
  assert.deepEqual(f.sent[0],payload);
  assert.equal(payload.url,'/admin/intake-forms');
  assert.ok(!/private|example|address|bartender|2027-02-10/.test(JSON.stringify(f.sent)));
  const insert=f.queries.find(([sql])=>sql.startsWith('INSERT INTO intake_quote_review_push_alerts'));
  assert.match(insert[0],/ON CONFLICT DO NOTHING/);
  assert.match(insert[0],/<40/);
  assert.match(insert[1][1],/^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(insert[1]).includes(form.email));
  assert.ok(f.queries.some(([sql])=>sql.includes('pg_advisory_xact_lock')));
  assert.ok(f.queries.some(([sql])=>sql==='COMMIT'));
});
test('same intake ID, exact repeated form, and global limit suppress duplicate delivery',async()=>{
  const f=fixture();
  assert.equal(await call(f.notifier,1),1);
  assert.equal(await call(f.notifier,1,'Review',{time:'18:00'}),0);
  assert.equal(await call(f.notifier,2),0);
  for(let i=3;i<=41;i++) assert.equal(await call(f.notifier,i,'Review',{additionalComments:'variant '+i}),1);
  assert.equal(await call(f.notifier,42,'Review',{additionalComments:'over limit'}),0);
  assert.equal(f.sent.length,40);
});
test('failed claims send nothing and uncertain push is not retried',async()=>{
  const db=fixture({claimFails:true});
  await assert.rejects(call(db.notifier,1));
  assert.equal(db.sent.length,0);
  const provider=fixture({sendFails:true});
  await assert.rejects(call(provider.notifier,1));
  assert.equal(await call(provider.notifier,1),0);
  assert.equal(provider.sent.length,1);
});
