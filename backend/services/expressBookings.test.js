import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import pg from 'pg';
import {createClientBookingAccess} from './clientBookingAccess.js';
import {expressBookings,parseRequest,previousStaffing} from './expressBookings.js';

const details={date:'2035-12-21',start:'20:00',end:'01:00',guests:80,address:'Venue',event:'Dinner',phone:'5555555555',services:[{name:'Server',qty:2}]};
test('validate requests, overnight events and previous staff',()=>{
  assert.equal(parseRequest(details).end,'01:00');
  for(const patch of [{start:'20:61'},{date:'2020-01-01'},{guests:0},{services:[]},{services:[{name:'Server',qty:-1}]}]) assert.equal(parseRequest({...details,...patch}),null);
  const job=previousStaffing({event_time:'1:00 PM',items:[{name:'Server',quantity:'2'},{name:'Server',quantity:4,description:'Extra hours'}]});
  assert.equal(job.start,'13:00');
  assert.deepEqual(job.services,details.services);
});

test('opt-in, private access, booking, review and revocation',{skip:!process.env.READY_EXPRESS_TEST_PASSWORD},async()=>{
  const pool=new pg.Pool({host:'127.0.0.1',port:55490,user:'readytest',database:'postgres',password:process.env.READY_EXPRESS_TEST_PASSWORD});
  const app=express();
  app.use(express.json());
  app.use((req,res,next)=>{req.adminAccess={fullAdmin:req.headers.admin==='test'};next();});
  const access=createClientBookingAccess(pool,{baseUrl:'https://example.org'});
  const invitations=[];
  const desk=expressBookings(pool,access,(...args)=>invitations.push(args));
  desk.mount(app);
  const server=app.listen(0,'127.0.0.1');
  const email='venue@example.org';
  const client={email,business:'Venue',address:'Venue',enabled:true,elegance:true};
  const api=(path,method='GET',body,admin='test')=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method,headers:{admin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const profile='admin/express-profiles/1';
  try {
    await pool.query(`CREATE TABLE clients(id int,email text,full_name text,phone text);
      INSERT INTO clients VALUES (1,'venue@example.org','Test Client','5555555555'),(2,'other@example.org','Other','123');
      CREATE TABLE appointments(client_id int);
      CREATE TABLE quotes(id int,client_email text,client_name text,event_date date,event_time text,items jsonb,status text);
      INSERT INTO quotes VALUES(1,'venue@example.org','Test Client','2025-01-01','1:00pm','[{"name":"Server","quantity":2}]','Paid');
      CREATE TABLE gigs(id int,client text,date date);
      INSERT INTO gigs VALUES(1,'Test Client','2025-01-01');
      CREATE TABLE gigattendance(gig_id int,check_in_time timestamp,check_out_time timestamp);
      INSERT INTO gigattendance VALUES(1,now()-interval '1 hour',now());`);
    assert.equal(await access.request(email),null);
    assert.equal((await api(profile,'PUT',client,'no')).status,403);
    assert.equal((await api(profile,'PUT',client)).status,200);
    assert.equal(invitations.length,0);
    assert.equal((await api(profile+'/invite','POST',{email})).status,200);
    const token=invitations[0][1].split('#token=')[1];
    const link=await access.resolve(token);
    assert.equal((await desk.profile(link)).previous[0].start,'13:00');
    const submit=token=>api('client-bookings/express','POST',{details,token,client_id:2},'no');
    assert.equal((await submit('bad')).status,403);
    assert.equal((await submit(token)).status,201);
    assert.equal((await submit(token)).status,409);
    assert.equal((await api('admin/express-requests','GET',undefined,'no')).status,403);
    const [row]=await (await api('admin/express-requests')).json();
    assert.equal(row.email,email);
    assert.equal(row.status,'Pending');
    assert.equal((await api('admin/express-requests/1','PATCH',{status:'In review'})).status,200);
    assert.equal((await desk.profile(link)).requests[0].status,'In review');
    assert.equal((await pool.query('SELECT * FROM appointments')).rowCount,0);
    await api(profile,'PUT',{...client,enabled:false});
    assert.equal(await desk.profile(link),null);
    assert.notEqual((await submit(token)).status,201);
  } finally { server.close(); await pool.end(); }
});
