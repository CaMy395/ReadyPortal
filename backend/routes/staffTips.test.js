import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import staffTipsRouter,{normalizeRef,validateTipSubmission,publicTipLinks,validateZelleContact} from './staffTips.js';

test('validate only staff QR names and public payment handles; reject external URLs and missing consent',()=>{
  assert.equal(normalizeRef('https://readybartending.com/connect?ref=Sample'), 'sample');
  assert.equal(normalizeRef('https://www.readybartending.com/rb/connect?ref=another'), 'another');
  for (const ref of ['truck','direct','readybartending','../../admin','https://readybartending.com.attacker.example/connect?ref=sample','https://readybartending.com/admin?ref=sample','javascript:alert(1)'])assert.equal(normalizeRef(ref),null);
  const data=validateTipSubmission({ref:'sample',cashApp:'https://cash.app/$SampleTip',venmo:'@sample-tip',publicConsent:true});
  assert.deepEqual(data,{ref:'sample',cash:'SampleTip',venmo:'sample-tip',zelle:''});
  for(const input of [{...data,publicConsent:false},{ref:'sample',cashApp:'https://cash.app.evil.example/$sample',publicConsent:true},
    {ref:'sample',venmo:'https://venmo.com/u/something?redirect=evil',publicConsent:true},
    {ref:'sample',cashApp:'$readybartending',publicConsent:true},{ref:'sample',cashApp:'3055550100',publicConsent:true},{ref:'sample',publicConsent:true}]) assert.throws(()=>validateTipSubmission(input));
  assert.equal(publicTipLinks({ref:'sample',cash_app:'SampleTip',status:'pending'}),null);
  assert.deepEqual(publicTipLinks({ref:'sample',cash_app:'SampleTip',venmo:'sample-tip',status:'approved'}),{
    ref:'sample',cashApp:{handle:'$SampleTip',url:'https://cash.app/$SampleTip'},venmo:{handle:'@sample-tip',url:'https://venmo.com/u/sample-tip'},zelle:null
  });
});

test('Zelle is opt-in, validates a contact rather than a URL, and supports Zelle-only tips',()=>{
  assert.equal(validateZelleContact('(305) 555-0100'),'+13055550100');
  assert.equal(validateZelleContact('staff@example.test'),'staff@example.test');
  for(const invalid of ['https://example.test','1234','+44 20 1234 5678','staff@localhost','<script>','+130555501001234'])assert.throws(()=>validateZelleContact(invalid));
  const submission={ref:'sample',zelleContact:'staff@example.test',publicConsent:true};
  assert.throws(()=>validateTipSubmission(submission));
  assert.equal(validateTipSubmission({...submission,zelleConsent:true}).zelle,'staff@example.test');
  assert.deepEqual(publicTipLinks({ref:'sample',zelle_contact:'staff@example.test',status:'approved'}),
    {ref:'sample',cashApp:null,venmo:null,zelle:{contact:'staff@example.test'}});
});
test('protected routes require the account and owner review; only linked active staff links are public',
  {skip:!process.env.READY_TIPS_TEST_PGLITE},async()=>{
    const {PGlite}=await import(process.env.READY_TIPS_TEST_PGLITE);
    const db=new PGlite();
    const query=async(sql,args)=>{
      if(!args&&sql.includes('CREATE TABLE')&&sql.includes(';')){await db.exec(sql);return {rows:[],rowCount:0};}
      const {rows,affectedRows}=await db.query(sql,args);
      return {rows,rowCount:rows.length||affectedRows||0};
    };
    const secret='isolated-test-secret';
    const app=express();app.use(express.json());app.use('/api/staff-tips',staffTipsRouter({query},secret));
    const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    function bearer(id){
      const payload=Buffer.from(JSON.stringify({sub:id,exp:Date.now()/1000+1000})).toString('base64url');
      return 'Bearer '+payload+'.'+crypto.createHmac('sha256',secret).update(payload).digest('base64url');
    }
    async function call(path,method='GET',id,body){
      const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/staff-tips'+path,{method,headers:{'Content-Type':'application/json',...(id?{Authorization:bearer(id)}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
      return {status:r.status,data:await r.json()};
    }
    try{
      await db.exec(`CREATE TABLE users(id integer PRIMARY KEY,name text,username text,role text,is_active boolean);
        INSERT INTO users VALUES (1,'Owner','owner','admin',true),(2,'Person A','workerA','user',true),(3,'Person B','workerB','user',true),(4,'Student','student','student',true);
        CREATE TABLE staff_tip_profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id), ref TEXT NOT NULL, cash_app TEXT NOT NULL DEFAULT '', venmo TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), approved_by INTEGER REFERENCES users(id), approved_at TIMESTAMPTZ);
        `);
      const submission={ref:'worker-a',cashApp:'$WorkerA',venmo:'@worker-a',publicConsent:true};
      assert.equal((await call('/mine')).status,401);
      assert.equal((await call('/mine','PUT',4,submission)).status,403);
      assert.equal((await call('/admin','GET',2)).status,403);
      assert.equal((await call('/mine','PUT',2,{...submission,publicConsent:false})).status,400);
      const made=await call('/mine','PUT',2,{...submission,user_id:3,status:'approved'});
      assert.equal(made.status,200);assert.equal(made.data.profile.user_id,2);assert.equal(made.data.profile.status,'pending');
      assert.equal((await call('/public?ref=worker-a')).data.tips,null);
      assert.equal((await call('/mine','GET',3)).data.profile,null);
      const revision=made.data.profile.revision;
      assert.equal((await call('/admin/2','PATCH',2,{action:'approve',revision})).status,403);
      const edited=await call('/mine','PUT',2,{...submission,cashApp:'$WorkerAUpdated'});
      assert.equal((await call('/admin/2','PATCH',1,{action:'approve',revision})).status,409);
      assert.equal((await call('/admin/2','PATCH',1,{action:'approve',revision:edited.data.profile.revision})).status,200);
      const live=(await call('/public?ref=WORKER-A')).data.tips;
      assert.deepEqual(live,{ref:'worker-a',cashApp:{handle:'$WorkerAUpdated',url:'https://cash.app/$WorkerAUpdated'},venmo:{handle:'@worker-a',url:'https://venmo.com/u/worker-a'},zelle:null});
      const duplicate=(await call('/mine','PUT',3,{...submission,cashApp:'$WorkerB'})).data.profile;
      assert.equal((await call('/admin/3','PATCH',1,{action:'approve',revision:duplicate.revision})).status,409);
      await db.query('UPDATE users SET is_active=false WHERE id=2');
      assert.equal((await call('/public?ref=worker-a')).data.tips,null);
      await db.query('UPDATE users SET is_active=true WHERE id=2');
      const changed=(await call('/mine','PUT',2,{...submission,cashApp:'$NewHandle'})).data.profile;
      assert.equal(changed.status,'approved');assert.equal((await call('/public?ref=worker-a')).data.tips.cashApp.handle,'$NewHandle');
      const zelleOnly={ref:'worker-a',zelleContact:'staff@example.test',publicConsent:true};
      assert.equal((await call('/mine','PUT',2,zelleOnly)).status,400);
      const zelleSaved=await call('/mine','PUT',2,{...zelleOnly,zelleConsent:true});
      assert.equal(zelleSaved.data.profile.status,'approved');
      assert.deepEqual((await call('/public?ref=worker-a')).data.tips,{ref:'worker-a',cashApp:null,venmo:null,zelle:{contact:'staff@example.test'}});
      assert.equal((await call('/admin','GET',1)).data.profiles.find(p=>p.user_id===2).has_tip_links,true);
      assert.equal(JSON.stringify((await call('/admin','GET',1)).data).includes('staff@example.test'),false);
      assert.equal(JSON.stringify((await call('/mine','GET',3)).data).includes('staff@example.test'),false);
      const legacy=await call('/mine','PUT',2,submission);
      assert.equal(legacy.data.profile.zelle_contact,'staff@example.test');
      const removed=await call('/mine','PUT',2,{...submission,zelleContact:'',zelleConsent:false});
      assert.equal(removed.data.profile.zelle_contact,'');
      assert.equal((await call('/public?ref=worker-a')).data.tips.zelle,null);
      await call('/mine','PUT',2,{...zelleOnly,zelleConsent:true});
      const stopped=await call('/mine','DELETE',2);
      assert.equal(stopped.data.profile.status,'approved');assert.equal(stopped.data.profile.cash_app,'');assert.equal(stopped.data.profile.zelle_contact,'');assert.equal((await call('/public?ref=worker-a')).data.tips,null);
      const again=await call('/mine','PUT',2,submission);assert.equal(again.data.profile.status,'approved');assert.ok((await call('/public?ref=worker-a')).data.tips);
      const wrong=await call('/mine','PUT',2,{...submission,ref:'another-code'});assert.equal(wrong.data.profile.status,'pending');assert.equal((await call('/public?ref=worker-a')).data.tips,null);
    }finally{server.close();await db.close();}
});
