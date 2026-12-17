import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {createSubscribers} from './subscribers.js';
import express from 'express';

test('subscriber verification, audience, suppression and delivery', {skip:!process.env.READY_MAIL_TEST_PASSWORD}, async()=>{
  const db=new pg.Pool({host:'127.0.0.1',port:55489,user:'readytest',database:'postgres',password:process.env.READY_MAIL_TEST_PASSWORD});
  const sent=[];
  const service=createSubscribers(db,{consent:async()=>{},notify:()=>{},unsubscribeUrl:()=> 'https://example.org/stop',deliver:async(_,payload)=>sent.push(payload)});
  const app=express();
  app.use(express.json());
  service.mount(app);
  const server=app.listen(0,'127.0.0.1');
  try {
    await db.query("CREATE TABLE clients(id SERIAL PRIMARY KEY,email text unique,full_name text,phone text,email_campaign_opt_in boolean default false,email_opt_in_at timestamptz); INSERT INTO clients(email,email_campaign_opt_in) VALUES ('old@example.org',true)");
    await service.ready();
    await service.tick();
    assert.equal(sent.length,0);
    assert.equal(await service.request('old@example.org','Signup page'),false);
    const email='test@example.org';
    await Promise.all([service.request(email,'Signup page'),service.request(email,'Website popup')]);
    assert.equal(sent.length,1);
    const url=new URL(sent[0].textContent.match(/https?:\/\/\S+/)[0]);
    const base='http://127.0.0.1:'+server.address().port;
    const path=base+url.pathname+url.search;
    assert.equal((await fetch(base+'/api/admin/subscribers')).status,403);
    assert.equal((await fetch(path)).status,200);
    assert.equal((await db.query('SELECT * FROM clients')).rowCount,1);
    assert.equal((await fetch(path,{method:'POST'})).status,200);
    assert.equal((await fetch(path,{method:'POST'})).status,410);
    await Promise.all([service.tick(),service.tick()]);
    assert.equal(sent.length,2);
    assert.match(sent[1].textContent,/Unsubscribe/);
    await service.stop(email,true);
    assert.equal((await db.query('SELECT * FROM clients WHERE email_campaign_opt_in')).rowCount,1);
    assert.equal(await service.request(email,'Inquiry form'),false);
    await service.request('expired@example.org','Inquiry form');
    await db.query("UPDATE marketing_subscribers SET expires=now()-interval '1 hour'");
    assert.equal(await service.confirm(sent.at(-1).textContent.split('token=')[1].split('\n')[0]),false);
    await db.query("INSERT INTO clients(email) VALUES ('book@example.org')");
    await service.booking(db,3,'book@example.org',new Date());
    await service.tick();
    assert.equal(sent.at(-1).to[0].email,'book@example.org');
  } finally {server.close(); await db.end();}
});
