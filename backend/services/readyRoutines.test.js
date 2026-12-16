import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, easternDay, readyRoutines } from './readyRoutines.js';
import pg from 'pg';
const today='2026-12-16';
test('Eastern dates and onboarding checkpoints',()=>{
  assert.equal(easternDay('2026-12-17T03:00:00Z'),today);
  const items=plan({label:'New hire',kind:'hire',step:1,start:today},today);
  assert.equal(items.length,2);
  assert.match(items[0].text,/bar skills/);
  assert.equal(items[1].due,null);
  assert.equal(plan({label:'Test',kind:'daily',start:'2026-12-15'},today),null);
});
test('recurring work is serialized and skips open tasks', {skip: !process.env.READY_TEMP_PG},async()=>{
  const pool=new pg.Pool({host:'127.0.0.1',port:55487,user:'readytest',database:'postgres',password:process.env.READY_TEMP_PG});
  try {
    await pool.query('CREATE TABLE tasks(id SERIAL PRIMARY KEY,text TEXT,category TEXT,priority TEXT,due_date DATE,completed BOOLEAN)');
    const ops=readyRoutines(pool);
    const items=plan({label:'Review calendar',kind:'weekly',start:today},today);
    const [row]=await ops.run({items},today);
    assert.equal(row.next_due,'2026-12-23');
    await assert.rejects(ops.run({items},today),/duplicate/);
    await ops.run({},'2026-12-23');
    assert.equal((await pool.query('SELECT * FROM tasks')).rowCount,1);
    await pool.query('UPDATE tasks SET completed=true');
    await Promise.all([ops.run({},'2026-12-30'),ops.run({},'2026-12-30')]);
    assert.equal((await pool.query('SELECT * FROM tasks')).rowCount,2);
    assert.deepEqual(await ops.run({stop:row.id},'2027-01-06'),[]);
    const hire=plan({label:'New hire',kind:'hire',step:1,start:today},today);
    await ops.run({items:hire},today);
    assert.equal((await pool.query('SELECT * FROM tasks')).rowCount,4);
  } finally { await pool.end(); }
});
