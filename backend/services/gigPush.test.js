import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import fs from 'node:fs';
import { createGigPush, gigNotification } from './gigPush.js';

function subscription(id) {
  const ecdh = crypto.createECDH('prime256v1');
  return { endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, keys: { p256dh: ecdh.generateKeys().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
}
function fixture(includeAdmin = false) {
  const queries = [], sent = [];
  const staff = subscription('staff'), student = subscription('student'), expired = subscription('expired');
  const rows = [ { role: 'user', subscription: staff, endpoint: staff.endpoint }, { role: 'student', subscription: student, endpoint: student.endpoint }, { role: 'user', subscription: expired, endpoint: expired.endpoint } ];
  if (includeAdmin) {const admin=subscription('admin');rows.push({role:'admin',subscription:admin,endpoint:admin.endpoint});}
  const pool = { query: async (sql, params) => {
    queries.push([sql, params]);
    if (sql.startsWith('SELECT s.endpoint')) return { rows };
    return { rows: [] };
  } };
  const sender = { sendNotification: async (sub, payload, options) => {
    if (sub.endpoint.endsWith('/expired')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
    sent.push({ sub, payload: JSON.parse(payload), options });
  } };
  const service = createGigPush(pool, { initialize: async () => ({ public_key: 'public', private_key: 'private' }) }, 'test-secret', sender);
  return { service, queries, sent, staff };
}
test('new gigs notify eligible opted-in staff and remove expired devices', async () => {
  const { service, sent, queries } = fixture();
  assert.equal(await service.send({ id: 42, position: 'Bartender', date: '2026-10-12', time: '17:00:00', pay: 25, client_email: 'private@example.com' }), 1);
  assert.equal(sent[0].payload.url, '/user');
  assert.equal(sent[0].payload.body, 'Bartender · 2026-10-12 · 17:00 · $25/hr');
  assert.ok(!JSON.stringify(sent).includes('private@example.com'));
  assert.equal(sent[0].options.TTL, 86400);
  const sql = queries.find(([sql]) => sql.startsWith('SELECT s.endpoint'))[0];
  assert.match(sql, /u.is_active IS DISTINCT FROM false/);
  assert.match(sql, /s.auth_epoch=\$1/);
  assert.match(sql, /staff_gig_push_logouts/);
  assert.ok(!sql.includes('expires_at>NOW()')); // Device opt-in survives session expiry.
  assert.ok(queries.some(([sql]) => sql === 'DELETE FROM staff_gig_push_subscriptions WHERE endpoint=$1'));
});
test('students receive server gigs and test pushes use the student gigs page', async () => {
  const { service, sent } = fixture();
  assert.equal(await service.send({ id: 43, position: 'Server' }), 2);
  assert.equal(sent[1].payload.url, '/student/gigs');
  assert.equal(gigNotification({}, 'admin').url, '/admin/upcoming-gigs');
});
test('subscriptions bind to the authenticated user and logout prevents late saves', async () => {
  const { service, staff, queries } = fixture();
  await service.save(7, 'private-session', staff);
  const save = queries.find(([sql]) => sql.startsWith('INSERT INTO staff_gig_push_subscriptions'));
  assert.equal(save[1][1], 7);
  assert.notEqual(save[1][3], 'private-session');
  assert.match(save[0], /NOT EXISTS\(SELECT 1 FROM staff_gig_push_logouts/);
  await service.removeSession(7, 'private-session', 12345);
  const removed = queries.find(([sql]) => sql.includes('WHERE user_id=$1 AND session_hash=$2'));
  assert.deepEqual(removed[1], [7, save[1][3]]);
  await service.cleanup();
  const cleanup = queries.at(-1)[0];
  assert.match(cleanup, /DELETE FROM staff_gig_push_subscriptions s USING staff_gig_push_logouts/);
  assert.ok(cleanup.indexOf('DELETE FROM staff_gig_push_subscriptions') < cleanup.indexOf('DELETE FROM staff_gig_push_logouts'));
});
test('gig worker displays pushes and only opens known portal pages', async () => {
  const handlers = {}, shown = [], opened = [];
  vm.runInNewContext(fs.readFileSync(new URL('../../frontend/public/staff-gig-push-sw.js', import.meta.url), 'utf8'), {
    URL, clients: { matchAll: async () => [], openWindow: async url => opened.push(url) },
    self: { location: { origin: 'https://readybartending.com' }, addEventListener: (name, fn) => { handlers[name] = fn; },
      skipWaiting() {}, clients: { claim() {} }, registration: { showNotification: async (...args) => shown.push(args) } },
  });
  let pending;
  handlers.push({ data: { json: () => ({ title: 'New gig', url: '/student/gigs' }) }, waitUntil: p => { pending = p; } });
  await pending;
  assert.equal(shown[0][1].data.url, '/student/gigs');
  handlers.push({ data: { json: () => ({ title:'Ready quote needs review',url:'/admin/intake-forms' }) }, waitUntil: p=>{pending=p;} });
  await pending;
  assert.equal(shown[1][1].data.url, '/admin/intake-forms');
  for (const url of ['/student/gigs', '/admin/intake-forms', 'https://evil.test', '/admin/live-visitors?private=secret']) {
    handlers.notificationclick({ notification: { data: { url }, close() {} }, waitUntil: p => { pending = p; } });
    await pending;
  }
  assert.deepEqual(opened, ['https://readybartending.com/student/gigs', 'https://readybartending.com/admin/intake-forms', 'https://readybartending.com/user', 'https://readybartending.com/user']);
  assert.equal(handlers.fetch, undefined);
});

test('quote review pushes go only to subscribed admins, preserve existing subscriber gating and accept no staff redirect',async()=>{
  const f=fixture(true);
  const payload={title:'Ready quote needs review',body:'Open Ready Portal to review it.',tag:'ready-quote-review-42',url:'/admin/intake-forms'};
  assert.equal(await f.service.send({}, {kind:'quote_reviews',payload}),1);
  assert.equal(f.sent[0].sub.endpoint.endsWith('/admin'),true);
  assert.deepEqual(f.sent[0].payload,payload);
  const [sql,params]=f.queries.find(([sql])=>sql.startsWith('SELECT s.endpoint'));
  assert.match(sql,/u.role='admin'/);
  assert.match(sql,/WHEN 'quote_reviews' THEN COALESCE/);
  assert.match(sql,/WHEN 'email_subscribers' THEN EXISTS/);
  assert.match(sql,/p.email_subscribers IS TRUE/);
  assert.match(sql,/staff_gig_push_logouts/);
  assert.equal(params[4],'quote_reviews');
  assert.equal(await f.service.send({}, {kind:'email_subscribers',payload:{title:'New subscriber',url:'/admin/email-campaign'}}),1);
  assert.equal(f.sent[1].payload.url,'/admin/email-campaign');
  await assert.rejects(f.service.send({}, {kind:'quote_reviews'}),/payload required/);
});
test('quote review preference defaults on for opted-in admins and omission preserves saved value',async()=>{
  const f=fixture();
  assert.equal((await f.service.preferences(42)).quote_reviews,true);
  await f.service.updatePreferences(42,{new_gigs:true,gig_reminders:true,clock_in_reminders:true,quote_reviews:false});
  const first=f.queries.find(([sql])=>sql.startsWith('INSERT INTO staff_notification_preferences'));
  assert.equal(first[1][5],false);
  assert.match(first[0],/quote_reviews=COALESCE\(\$6::boolean,staff_notification_preferences.quote_reviews\)/);
  await f.service.updatePreferences(42,{new_gigs:true,gig_reminders:true,clock_in_reminders:true});
  assert.equal(f.queries.filter(([sql])=>sql.startsWith('INSERT INTO staff_notification_preferences')).at(-1)[1][5],null);
});

test('only admins can write quote review preference through authenticated preferences route',async()=>{
  const source=fs.readFileSync(new URL('../routes/gigPush.js',import.meta.url),'utf8')
    .replace(/^import .*?\n/gm,'').replace('export default function gigPushRouter','function gigPushRouter');
  const handlers={},middleware=[];
  const express={Router:()=>({use:fn=>middleware.push(fn),get(){},post(){},delete(){},put:(p,fn)=>handlers[p]=fn})};
  const factory=new Function('express','verifyAccessToken','validSubscription',source+'\nreturn gigPushRouter;')(express,()=>({sub:7}),()=>true);
  let role='user';
  const pool={query:async()=>({rows:[{id:7,role,is_active:true}]})};
  const writes=[];
  const service={isLoggedOut:async()=>false,updatePreferences:async(id,values)=>{writes.push({id,values});return values;}};
  factory(pool,'secret',{service});
  const response=()=>({statusCode:200,body:null,set(){},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;},sendStatus(n){this.statusCode=n;return this;}});
  const body={new_gigs:true,gig_reminders:true,clock_in_reminders:true,quote_reviews:false};
  for(role of ['user','student','admin']) {
    const req={headers:{authorization:'Bearer fake'},path:'/preferences',body};
    const res=response();let authorized=false;
    await middleware[0](req,res,()=>{authorized=true;});
    assert.equal(authorized,true);await handlers['/preferences'](req,res);
    assert.equal(res.statusCode,role==='admin'?200:400);
  }
  assert.deepEqual(writes,[{id:7,values:body}]);
});
