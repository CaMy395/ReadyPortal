import express from 'express';
import { loadAccess, verifyAccessToken } from '../services/adminAccess.js';

export const CATEGORIES = ['uniform', 'supplies', 'scheduling', 'payout', 'portal', 'training', 'other'];
export const PRIORITIES = ['normal', 'urgent'];
export const STATUSES = ['submitted', 'in_progress', 'resolved', 'declined'];
const schema = new WeakMap();

function ensureSchema(pool) {
  if (!schema.has(pool)) {
    const pending = pool.query(`CREATE TABLE IF NOT EXISTS staff_requests (
      id SERIAL PRIMARY KEY,
      requester_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      category TEXT NOT NULL CHECK (category IN ('uniform','supplies','scheduling','payout','portal','training','other')),
      subject TEXT NOT NULL,
      details TEXT NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('normal','urgent')),
      needed_by DATE,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','in_progress','resolved','declined')),
      response TEXT NOT NULL DEFAULT '',
      handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS staff_requests_requester_idx ON staff_requests(requester_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS staff_requests_status_idx ON staff_requests(status, created_at DESC);`);
    schema.set(pool, pending);
    pending.catch(() => schema.delete(pool));
  }
  return schema.get(pool);
}

function boundedText(value, min, max, label) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw Object.assign(new Error(`${label} must contain ${min}–${max} characters.`), { status: 400 });
  }
  return value.trim();
}
function invalid(message) { throw Object.assign(new Error(message), { status: 400 }); }
export function validateSubmission(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('Enter valid request details.');
  const { category, priority = 'normal', needed_by: neededBy } = body;
  if (!CATEGORIES.includes(category)) invalid('Choose a request category.');
  if (!PRIORITIES.includes(priority)) invalid('Choose a valid priority.');
  const subject = boundedText(body.subject, 3, 120, 'Subject');
  const details = boundedText(body.details, 5, 3000, 'Details');
  let date = null;
  if (neededBy !== undefined && neededBy !== null && neededBy !== '') {
    if (typeof neededBy !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(neededBy)) invalid('Choose a valid needed-by date.');
    const parsed = new Date(neededBy + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== neededBy || Number(neededBy.slice(0, 4)) < 1900) invalid('Choose a valid needed-by date.');
    date = neededBy;
  }
  return { category, priority, subject, details, neededBy: date };
}

const fields = 'r.id, r.category, r.subject, r.details, r.priority, r.needed_by::text AS needed_by, r.status, r.response, r.created_at, r.updated_at';
const staffAccount = access => access && !access.fullAdmin && ['user', 'admin'].includes(access.accountRole);

export default function staffRequestsRouter(pool, secret) {
  const router = express.Router();
  const safe = handler => async (req, res) => {
    try { await handler(req, res); }
    catch (error) {
      if (error.status === 400) return res.status(400).json({ error: error.message });
      console.error('Staff requests failed:', error.code || error.name);
      return res.status(500).json({ error: 'Unable to complete this request. Please try again.' });
    }
  };
  router.use(async (req, res, next) => {
    const identity = verifyAccessToken(req.headers.authorization, secret);
    if (!identity) return res.status(401).json({ error: 'Please sign in again.' });
    try {
      req.access = await loadAccess(pool, identity.sub);
      if (!req.access) return res.status(403).json({ error: 'Account access is unavailable.' });
      res.set('Cache-Control', 'no-store');
      next();
    } catch {
      res.status(503).json({ error: 'Unable to verify access.' });
    }
  });
  const staff = (req, res, next) => staffAccount(req.access) ? next() : res.status(403).json({ error: 'Staff access is required.' });
  const admin = (req, res, next) => req.access.fullAdmin ? next() : res.status(403).json({ error: 'Full administrator access is required.' });

  router.get('/mine', staff, safe(async (req, res) => {
    await ensureSchema(pool);
    const result = await pool.query(`SELECT ${fields} FROM staff_requests r
      WHERE r.requester_id=$1 ORDER BY r.created_at DESC, r.id DESC`, [req.access.userId]);
    res.json({ requests: result.rows });
  }));
  router.post('/mine', staff, safe(async (req, res) => {
    const data = validateSubmission(req.body);
    await ensureSchema(pool);
    const result = await pool.query(`INSERT INTO staff_requests AS r
      (requester_id, category, subject, details, priority, needed_by)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${fields}`,
      [req.access.userId, data.category, data.subject, data.details, data.priority, data.neededBy]);
    res.status(201).json({ request: result.rows[0] });
  }));
  router.get('/admin/count', admin, safe(async (_req, res) => {
    await ensureSchema(pool);
    const result = await pool.query("SELECT COUNT(*)::int AS open_count FROM staff_requests WHERE status IN ('submitted','in_progress')");
    res.json({ openCount: result.rows[0].open_count });
  }));
  router.get('/admin', admin, safe(async (_req, res) => {
    await ensureSchema(pool);
    const result = await pool.query(`SELECT ${fields}, COALESCE(NULLIF(u.name,''),u.username,'Former staff') AS requester_name
      FROM staff_requests r LEFT JOIN users u ON u.id=r.requester_id
      ORDER BY CASE WHEN r.status IN ('submitted','in_progress') THEN 0 ELSE 1 END,
        CASE WHEN r.priority='urgent' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC`);
    res.json({ requests: result.rows });
  }));
  router.patch('/admin/:id', admin, safe(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) invalid('Invalid request ID.');
    const { status, response } = req.body || {};
    if (!STATUSES.includes(status)) invalid('Choose a valid status.');
    const reply = boundedText(response, 0, 3000, 'Reply');
    await ensureSchema(pool);
    const result = await pool.query(`UPDATE staff_requests AS r SET status=$1, response=$2,
      handled_by=$3, updated_at=NOW() WHERE r.id=$4 RETURNING ${fields}`, [status, reply, req.access.userId, id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Request not found.' });
    res.json({ request: result.rows[0] });
  }));
  return router;
}
