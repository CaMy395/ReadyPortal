import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import staffRequestsRouter, { validateSubmission } from './staffRequests.js';

const valid = { category: 'uniform', subject: 'Replacement shirt', details: 'Need a size large replacement shirt.', priority: 'normal', needed_by: '2027-01-05' };
test('submission validates required fields, choices, lengths and real dates', () => {
  assert.equal(validateSubmission(valid).neededBy, '2027-01-05');
  assert.equal(validateSubmission({ ...valid, needed_by: '' }).neededBy, null);
  for (const change of [{ category: 'unknown' }, { subject: ' ' }, { details: 'a'.repeat(3001) }, { priority: 'admin' }, { needed_by: '2027-02-30' }, { needed_by: 'abc' }]) {
    assert.throws(() => validateSubmission({ ...valid, ...change }), { status: 400 });
  }
});

test('staff request API requires current account role, isolates requests, and only full admins respond', async t => {
  const users = new Map([
    [1, { id: 1, name: 'Staff A', role: 'user', is_active: true }],
    [2, { id: 2, name: 'Staff B', role: 'user', is_active: true }],
    [3, { id: 3, name: 'Manager', role: 'admin', is_active: true }],
    [4, { id: 4, name: 'Limited', role: 'admin', admin_role_limited: true, is_active: true }],
    [5, { id: 5, role: 'student', is_active: true }],
    [6, { id: 6, role: 'user', is_active: false }],
  ]);
  const data = [];
  const pool = { query: async (sql, params = []) => {
    if (sql.startsWith('ALTER TABLE') || sql.startsWith('CREATE TABLE')) return { rows: [] };
    if (sql.startsWith('SELECT id, role')) return { rows: users.has(params[0]) ? [users.get(params[0])] : [] };
    if (sql.startsWith('SELECT r.* FROM admin_access_roles')) return { rows: [] };
    if (sql.startsWith('INSERT INTO staff_requests')) {
      const [requester_id, category, subject, details, priority, needed_by] = params;
      const row = { id: data.length + 1, requester_id, category, subject, details, priority, needed_by, status: 'submitted', response: '' };
      data.push(row); return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE staff_requests')) {
      const [status, response, handled_by, id] = params;
      const row = data.find(x => x.id === id);
      if (!row) return { rows: [], rowCount: 0 };
      Object.assign(row, { status, response, handled_by }); return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT COUNT')) return { rows: [{ open_count: data.filter(x => ['submitted','in_progress'].includes(x.status)).length }] };
    if (sql.includes('WHERE r.requester_id=$1')) return { rows: data.filter(x => x.requester_id === params[0]) };
    if (sql.includes('LEFT JOIN users')) return { rows: data.map(x => ({ ...x, requester_name: users.get(x.requester_id).name })) };
    throw new Error('Unexpected SQL');
  }};
  const secret = 'staff-requests-test';
  const auth = (sub, exp = Date.now()/1000+3600) => {
    const payload = Buffer.from(JSON.stringify({ sub, role: 'admin', exp })).toString('base64url');
    return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
  };
  const app = express(); app.use(express.json()); app.use('/api/staff-requests',staffRequestsRouter(pool,secret));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = async (path, user, method='GET', body, token) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/staff-requests${path}`, {
      method, headers: { 'Content-Type':'application/json', ...(user ? { Authorization:`Bearer ${token || auth(user)}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await call('/mine')).status, 401);
  assert.equal((await call('/mine',1,'GET',undefined,auth(1,1))).status,401);
  for (const id of [5,6,7]) assert.equal((await call('/mine',id)).status,403);
  for (const id of [1,2,4,5,6]) {
    assert.equal((await call('/admin',id)).status,403);
    assert.equal((await call('/admin/count',id)).status,403);
    assert.equal((await call('/admin/1',id,'PATCH',{status:'resolved',response:'Done'})).status,403);
  }
  assert.equal((await call('/mine',1,'POST',{...valid,subject:''})).status,400);
  const created = await call('/mine',1,'POST',{...valid,requester_id:2,status:'resolved',response:'fake'});
  assert.equal(created.status,201);
  assert.equal(data[0].requester_id,1);
  assert.equal(created.body.request.status,'submitted');
  assert.equal((await call('/mine',2)).body.requests.length,0);
  assert.equal((await call('/mine',1)).body.requests.length,1);
  assert.equal((await call('/admin',3)).body.requests[0].requester_name,'Staff A');
  assert.equal((await call('/admin/count',3)).body.openCount,1);
  assert.equal((await call('/admin/1',3,'PATCH',{status:'unknown',response:''})).status,400);
  assert.equal((await call('/admin/1',3,'PATCH',{status:'resolved',response:'Shirt ready for pickup.'})).status,200);
  assert.equal((await call('/admin/count',3)).body.openCount,0);
  assert.equal((await call('/mine',1)).body.requests[0].response,'Shirt ready for pickup.');
  assert.equal((await call('/admin/99',3,'PATCH',{status:'resolved',response:''})).status,404);
  assert.equal((await call('/mine',4,'POST',valid)).status,201);
});
