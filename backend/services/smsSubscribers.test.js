import test from 'node:test';
import assert from 'node:assert/strict';
import {createSmsSubscribers, normalizeSignupPhone} from './smsSubscribers.js';

test('SMS signup normalizes US mobile phone input without accepting other text',()=>{
  for(const raw of ['(305) 555-0100','3055550100','+1 305-555-0100']) assert.equal(normalizeSignupPhone(raw),'13055550100');
  for(const raw of ['',null,123,'123','3055550100 ext 2','+44 20 1234 5678','0005550100']) assert.equal(normalizeSignupPhone(raw),null);
});

test('public signup requires explicit SMS consent and ignores honeypots',async()=>{
  const routes={};
  const app={post:(path,fn)=>routes[path]=fn,get:(path,fn)=>routes[path]=fn};
  const service=createSmsSubscribers({query:()=>{throw new Error('must not access DB');}},
    {consent:()=>{throw new Error('must not access DB');},notify:()=>{}});
  service.mount(app);
  function invoke(body) {
    const req={body,headers:{},ip:'test'};
    const res={code:200,set(){},status(code){this.code=code;return this;},json(content){this.content=content;return this;}};
    return routes['/api/sms-marketing-signup'](req,res).then(()=>res);
  }
  assert.equal((await invoke({phone:'3055550100',smsMarketingOptIn:false})).code,400);
  assert.equal((await invoke({phone:'3055550100',smsMarketingOptIn:'true'})).code,400);
  assert.equal((await invoke({phone:'3055550100',smsMarketingOptIn:true,website:'bot'})).code,200);
});

test('SMS signup verifies before adding to the existing campaign audience', {skip:!process.env.READY_SMS_TEST_PGLITE}, async()=>{
  // Optional local PostgreSQL-compatible integration test. No SMS provider or production DB is used.
  const {PGlite}=await import(process.env.READY_SMS_TEST_PGLITE);
  const database=new PGlite();
  const query=async(sql,params)=>{
    if (!params && sql.includes('CREATE TABLE') && sql.includes(';')) {
      await database.exec(sql);return {rows:[],rowCount:0};
    }
    const result=await database.query(sql,params);
    return {rows:result.rows,rowCount:result.rows.length || result.affectedRows || 0};
  };
  const pool={query,connect:async()=>({query,release(){}})};
  const sent=[], notifications=[];
  const service=createSmsSubscribers(pool,{consent:async()=>{},notify:()=>notifications.push(true),
    deliver:async(phone,content)=>sent.push({phone,content})});
  const token=()=>sent.at(-1).content.match(/token=([a-f0-9]{32})/)[1];
  try {
    await database.exec(`CREATE TABLE clients(id serial PRIMARY KEY,full_name text,email text unique,phone text,
      sms_opt_in boolean DEFAULT false,sms_campaign_opt_in text, sms_opt_in_at timestamptz,
      sms_opt_source text,sms_opt_updated_at timestamptz,
      email_campaign_opt_in boolean DEFAULT false);
      INSERT INTO clients(full_name,email,phone) VALUES ('Existing','existing@example.org','305-555-0100');`);
    const first='13055550100';
    const newPhone='13055550101';
    const eligible=()=>query('SELECT phone FROM clients WHERE sms_opt_in IS TRUE AND sms_campaign_opt_in IS NOT NULL');
    await service.request(first,'Website popup','ip1');
    assert.equal((await eligible()).rowCount,0);
    assert.equal(sent.length,1);
    await service.request(first,'Website popup','ip1');
    assert.equal(sent.length,1);
    assert.equal(await service.confirm('0'.repeat(32)),false);
    const firstToken=token();
    assert.equal(await service.confirm(firstToken),true);
    assert.equal(await service.confirm(firstToken),false);
    assert.equal((await eligible()).rowCount,1);
    const {rows:[existing]}=await query('SELECT * FROM clients WHERE id=1');
    assert.equal(existing.sms_campaign_opt_in,first);
    assert.equal(existing.email,'existing@example.org');
    assert.equal(existing.email_campaign_opt_in,false);
    await service.request(first,'Website popup','ip1');
    assert.equal(sent.length,1);
    await service.request(newPhone,'Signup page','ip1');
    const secondToken=token();
    assert.equal((await eligible()).rowCount,1);
    assert.equal(await service.confirm(secondToken),true);
    const {rows:[newClient]}=await query('SELECT * FROM clients WHERE email IS NULL');
    assert.equal(newClient.phone,newPhone);
    assert.equal(newClient.email_campaign_opt_in,false);
    assert.equal((await eligible()).rowCount,2);
    await query("UPDATE clients SET sms_opt_in=false,sms_campaign_opt_in=NULL WHERE id=1");
    assert.equal((await eligible()).rowCount,1);
    assert.equal(notifications.length,2);
    await service.request('13055550102','Signup page','ip2');
    await query("UPDATE marketing_sms_signups SET expires_at=now()-interval '1 minute' WHERE phone='13055550102'");
    assert.equal(await service.confirm(token()),false);
    assert.equal((await eligible()).rowCount,1);
  } finally {await database.close();}
});
