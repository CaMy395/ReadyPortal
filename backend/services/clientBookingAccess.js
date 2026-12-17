import { createHash, randomBytes } from 'node:crypto';

// Shared by link eligibility, profile rendering and submission. The client alias is c.
export const completedStaffing = `lower(trim(q.client_email))=lower(trim(c.email))
  AND lower(trim(q.client_name))=lower(trim(c.full_name)) AND lower(trim(q.status))='paid'
  AND q.event_date::date <= (now() AT TIME ZONE 'America/New_York')::date
  AND EXISTS(SELECT 1 FROM gigs g JOIN gigattendance a ON a.gig_id=g.id
    WHERE g.date::date=q.event_date::date AND lower(trim(g.client))=lower(trim(c.full_name))
    AND a.check_out_time>a.check_in_time)`;
export const returningClient = `(EXISTS(SELECT 1 FROM appointments a WHERE a.client_id=c.id
  AND a.date::date < (now() AT TIME ZONE 'America/New_York')::date
  AND (lower(trim(a.status)) IN ('confirmed','completed','finalized')
    OR (lower(trim(a.status))='pending' AND a.paid IS TRUE)))
  OR EXISTS(SELECT 1 FROM quotes q WHERE ${completedStaffing}))`;

const digest = value => createHash('sha256').update(value).digest('hex');

export function createClientBookingAccess(pool, { baseUrl }) {
  let schema;
  const ready = () => schema ??= pool.query(`
    CREATE TABLE IF NOT EXISTS client_booking_links (
      token_hash text PRIMARY KEY, client_id bigint NOT NULL, email text NOT NULL,
      expires_at timestamptz NOT NULL
    );
    ALTER TABLE client_booking_links ADD COLUMN IF NOT EXISTS express_issued timestamptz;
    CREATE TABLE IF NOT EXISTS express_profiles(
      client_id bigint PRIMARY KEY,email text NOT NULL,enabled boolean NOT NULL,business text,address text,
      elegance boolean NOT NULL DEFAULT false,enabled_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS express_requests(
      id serial PRIMARY KEY,client_id bigint NOT NULL,email text NOT NULL,full_name text,business text,
      elegance boolean NOT NULL,details jsonb NOT NULL,fingerprint text NOT NULL,status text NOT NULL DEFAULT 'Pending',
      created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(client_id,email,fingerprint));
    CREATE INDEX IF NOT EXISTS client_booking_links_expiry ON client_booking_links(expires_at);
    CREATE TABLE IF NOT EXISTS client_booking_link_limits (
      scope text NOT NULL, hour timestamptz NOT NULL, requests integer NOT NULL,
      PRIMARY KEY (scope,hour)
    );
  `).catch(error => { schema = undefined; throw error; });

  async function issue(clientId, email, minutes, express = false) {
    await ready();
    const token = randomBytes(32).toString('hex');
    const result = await pool.query(`INSERT INTO client_booking_links (token_hash,client_id,email,expires_at,express_issued)
      SELECT $1,c.id,$3,NOW() + make_interval(mins => $4),CASE WHEN $5 THEN now() END FROM clients c
      WHERE c.id=$2 AND lower(trim(c.email))=$3 RETURNING client_id`, [digest(token),clientId,email,minutes,express]);
    return result.rowCount ? `${baseUrl.replace(/\/$/, '')}/my-bookings#token=${token}` : null;
  }

  async function useAllowance(scope, limit) {
    const result = await pool.query(`INSERT INTO client_booking_link_limits(scope,hour,requests)
      VALUES ($1,date_trunc('hour',NOW()),1) ON CONFLICT(scope,hour)
      DO UPDATE SET requests=client_booking_link_limits.requests+1 WHERE client_booking_link_limits.requests<$2
      RETURNING requests`, [scope,limit]);
    return result.rowCount > 0;
  }

  async function request(email) {
    await ready();
    if (!await useAllowance('all', 120) || !await useAllowance(`email:${digest(email)}`, 3)) return null;
    const { rows } = await pool.query(`SELECT c.id,trim(c.email) AS email FROM clients c
      WHERE lower(trim(c.email))=$1 AND (EXISTS(SELECT 1 FROM appointments a WHERE a.client_id=c.id)
      OR EXISTS(SELECT 1 FROM express_profiles p WHERE p.client_id=c.id AND p.enabled AND p.email=$1)
      OR EXISTS(SELECT 1 FROM quotes q WHERE ${completedStaffing}))
      ORDER BY c.id LIMIT 2`, [email]);
    if (rows.length !== 1) return null;
    const link = await issue(rows[0].id, email, 30, true);
    return link ? { link, email: rows[0].email } : null;
  }

  async function resolve(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    await ready();
    const { rows } = await pool.query(`SELECT c.id AS client_id,c.email,c.phone,l.expires_at,l.express_issued,'booking' AS purpose
      FROM client_booking_links l JOIN clients c ON c.id=l.client_id AND lower(trim(c.email))=l.email
      WHERE l.token_hash=$1 AND l.expires_at>NOW()`, [digest(token)]);
    return rows[0] || null;
  }

  async function cleanup() {
    await ready();
    await pool.query('DELETE FROM client_booking_links WHERE expires_at<NOW()');
    await pool.query("DELETE FROM client_booking_link_limits WHERE hour<NOW() - INTERVAL '2 days'");
  }

  return { ready, issue, request, resolve, cleanup };
}
