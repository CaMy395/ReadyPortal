import express from 'express';
import moment from 'moment-timezone';

export const easternDay = now => moment(now).tz('America/New_York').format('YYYY-MM-DD');
export function plan(body, today) {
  const label = typeof body?.label === 'string' ? body.label.trim().replace(/\s+/g, ' ') : '';
  const { kind, start } = body || {};
  if (!label || label.length > 140 || !moment(start, 'YYYY-MM-DD', true).isValid() ||
      typeof start !== 'string' || start < today) return null;
  if (kind === 'hire') {
    const steps = ['Verify certification', 'Score the Ready bar skills and knowledge test', 'Confirm shadow shift completion'];
    if (![0,1,2].includes(body.step)) return null;
    return steps.slice(body.step).map((step,index) => ({ text: label + ' — ' + step, due: index === 0 ? start : null, days: 0 }));
  }
  if (!['daily','weekly','followup'].includes(kind)) return null;
  return [{ text: label, due: start, days: kind === 'daily' ? 1 : kind === 'weekly' ? 7 : 0 }];
}

export function readyRoutines(pool) {
  let initialized;
  function initialize() {
    if (!initialized) initialized = pool.query(`CREATE TABLE IF NOT EXISTS ready_routines (
      id SERIAL PRIMARY KEY, label TEXT NOT NULL, cadence INTEGER NOT NULL,
      next_due DATE NOT NULL, last_task INTEGER, active BOOLEAN NOT NULL DEFAULT true
    ); CREATE UNIQUE INDEX IF NOT EXISTS ready_active_label ON ready_routines(lower(label)) WHERE active`)
      .catch(error => { initialized = null; throw error; });
    return initialized;
  }

  async function run(action = {}, today = easternDay()) {
    await initialize();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(7142026, 203)');
      if (action.stop) await db.query('UPDATE ready_routines SET active=false WHERE id=$1', [action.stop]);
      for (const item of action.items || []) {
        if (item.days) {
          const added = await db.query(`INSERT INTO ready_routines(label,cadence,next_due)
            VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [item.text,item.days,item.due]);
          if (!added.rowCount) throw new Error('duplicate');
        } else {
          const added = await db.query(`INSERT INTO tasks(text,priority,due_date,category,completed)
            SELECT $1::text,'Medium',$2::date,'Lyn',false WHERE NOT EXISTS
            (SELECT 1 FROM tasks WHERE lower(text)=lower($1) AND completed IS NOT TRUE)`, [item.text,item.due]);
          if (!added.rowCount) throw new Error('duplicate');
        }
      }
      const due = await db.query(`SELECT id,label FROM ready_routines WHERE active AND next_due <= $1::date FOR UPDATE`, [today]);
      for (const row of due.rows) {
        const added = await db.query(`INSERT INTO tasks(text,priority,due_date,category,completed)
          SELECT $1::text,'Medium',$2::date,'Lyn',false WHERE NOT EXISTS
          (SELECT 1 FROM tasks WHERE completed IS NOT TRUE AND
          (id=(SELECT last_task FROM ready_routines WHERE id=$3) OR lower(text)=lower($1))) RETURNING id`,
          [row.label,today,row.id]);
        await db.query(`UPDATE ready_routines SET last_task=COALESCE($2,last_task),
          next_due=next_due + (1 + ($3::date-next_due)/cadence)*cadence WHERE id=$1`,
          [row.id,added.rows[0]?.id ?? null,today]);
      }
      const result = await db.query('SELECT id,label,cadence,next_due::text FROM ready_routines WHERE active ORDER BY next_due,id');
      await db.query('COMMIT');
      return result.rows;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  }

  const router = express.Router();
  router.use((req,res,next) => req.adminAccess?.fullAdmin ? next() : res.sendStatus(403));
  router.get('/', async (req,res,next) => {
    try {
      await initialize();
      res.json((await pool.query('SELECT id,label,cadence,next_due::text FROM ready_routines WHERE active ORDER BY next_due,id')).rows);
    } catch (error) { next(error); }
  });
  router.post('/', async (req,res,next) => {
    try {
      const today = easternDay();
      const items = plan(req.body,today);
      if (!items) return res.status(400).json({error:'Check the name and start date.'});
      res.json(await run({items},today));
    } catch (error) { next(error); }
  });
  router.delete('/:id', async (req,res,next) => {
    try {
      if (!/^[1-9]\d{0,8}$/.test(req.params.id)) return res.sendStatus(400);
      res.json(await run({stop:req.params.id}));
    } catch (error) { next(error); }
  });
  router.use((error,req,res,next) => {
    if (error.message === 'duplicate') return res.status(409).json({error:'An active routine or open task already exists. No changes made.'});
    console.error('Ready Ops routines:',error.code || error.name);
    res.status(500).json({error:'Unable to update Ready Ops. Refresh and try again.'});
  });
  return {router,run};
}
