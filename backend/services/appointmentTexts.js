import { randomBytes } from 'node:crypto';
import moment from 'moment-timezone';

const zone = 'America/New_York';

function appointmentStart(appointment) {
  const day = appointment.date instanceof Date
    ? appointment.date.toISOString().slice(0, 10) : String(appointment.date).slice(0, 10);
  const start = moment.tz(`${day} ${appointment.time}`, ['YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm'], true, zone);
  return start.isValid() ? start.toDate() : null;
}

export function createAppointmentTexts(pool, { baseUrl, enableEmailOffers, fetcher = fetch }) {
  let schema;
  const ready = () => schema ??= pool.query(`
    CREATE TABLE IF NOT EXISTS appointment_text_preferences (
      appointment_id bigint PRIMARY KEY, client_id bigint NOT NULL, token text UNIQUE NOT NULL,
      recipient text, offers_email text,
      starts_at timestamptz, created_at timestamptz NOT NULL DEFAULT NOW(),
      activated_at timestamptz, disabled_at timestamptz, cancelled_at timestamptz,
      version integer NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS appointment_text_jobs (
      appointment_id bigint NOT NULL REFERENCES appointment_text_preferences(appointment_id),
      version integer NOT NULL, kind text NOT NULL, due_at timestamptz NOT NULL,
      status text NOT NULL DEFAULT 'pending', PRIMARY KEY (appointment_id,version,kind)
    );
    CREATE INDEX IF NOT EXISTS appointment_text_jobs_due ON appointment_text_jobs(due_at) WHERE status='pending';
  `).catch(error => { schema = undefined; throw error; });

  const tokenUrl = token => `${baseUrl.replace(/\/$/, '')}/appointment-texts/${token}`;
  async function transaction(work) {
    await ready();
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }

  async function enqueue(db, row, kind) {
    if (!row.recipient || !row.activated_at || row.disabled_at) return;
    if (kind) await db.query(`INSERT INTO appointment_text_jobs (appointment_id,version,kind,due_at)
      VALUES ($1,$2,$3,NOW()) ON CONFLICT DO NOTHING`, [row.appointment_id, row.version, kind]);
    if (kind !== 'cancelled') {
      await db.query(`INSERT INTO appointment_text_jobs (appointment_id,version,kind,due_at)
        SELECT $1,$2,'reminder',$3::timestamptz - INTERVAL '24 hours'
        WHERE $3::timestamptz > NOW() + INTERVAL '24 hours' ON CONFLICT DO NOTHING`,
      [row.appointment_id, row.version, row.starts_at]);
    }
  }

  async function register(appointment, { clientId, recipient, offersEmail }) {
    if ((!recipient && !offersEmail) || !baseUrl) return null;
    await ready();
    const token = randomBytes(24).toString('hex');
    const { rows } = await pool.query(`INSERT INTO appointment_text_preferences
      (appointment_id,client_id,token,recipient,offers_email,starts_at) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (appointment_id) DO NOTHING RETURNING token`,
    [appointment.id, clientId, token, recipient, offersEmail, appointmentStart(appointment)]);
    return rows[0] ? tokenUrl(rows[0].token) : null;
  }

  async function inspect(token) {
    if (!/^[a-f0-9]{48}$/.test(token)) return null;
    await ready();
    const { rows } = await pool.query(`SELECT activated_at,disabled_at,cancelled_at,recipient IS NOT NULL AS has_texts,offers_email IS NOT NULL AS email_offers
      FROM appointment_text_preferences WHERE token=$1`, [token]);
    return rows[0] || null;
  }

  async function confirm(token) {
    return transaction(async db => {
      const { rows } = await db.query(`UPDATE appointment_text_preferences SET activated_at=NOW()
        WHERE token=$1 AND activated_at IS NULL AND disabled_at IS NULL AND cancelled_at IS NULL
          AND created_at > NOW() - INTERVAL '7 days' RETURNING *`, [token]);
      const row = rows[0];
      if (!row) return false;
      if (row.offers_email) await enableEmailOffers(db, row.client_id, row.offers_email, row.created_at);
      if (row.starts_at && row.starts_at > new Date()) await enqueue(db, row, 'confirmed');
      return true;
    });
  }

  async function disable(token) {
    await ready();
    await pool.query('UPDATE appointment_text_preferences SET disabled_at=NOW() WHERE token=$1 AND disabled_at IS NULL', [token]);
  }

  async function change(appointment, { cancelled = false, notify = true, changedClient = false } = {}) {
    return transaction(async db => {
      const { rows } = await db.query(`UPDATE appointment_text_preferences SET version=version+1,
        starts_at=CASE WHEN $3 THEN starts_at ELSE $2 END,
        cancelled_at=CASE WHEN $3 THEN NOW() ELSE cancelled_at END,
        disabled_at=CASE WHEN $4 THEN NOW() ELSE disabled_at END
        WHERE appointment_id=$1 AND cancelled_at IS NULL RETURNING *`, [appointment.id, appointmentStart(appointment), cancelled, changedClient]);
      if (rows[0]) await enqueue(db, rows[0], cancelled ? 'cancelled' : notify ? 'rescheduled' : null);
    });
  }

  async function tick() {
    const key = process.env.BREVO_API_KEY;
    const sender = process.env.BREVO_APPOINTMENT_SMS_SENDER || process.env.BREVO_SMS_SENDER || 'ReadyBart';
    if (!key || !baseUrl) return;
    await ready();
    const { rows } = await pool.query(`WITH next AS (
      SELECT j.appointment_id,j.version,j.kind FROM appointment_text_jobs j
      JOIN appointment_text_preferences p USING (appointment_id,version)
      WHERE j.status='pending' AND j.due_at<=NOW() AND p.disabled_at IS NULL
        AND ((j.kind='cancelled' AND p.cancelled_at IS NOT NULL)
          OR (p.cancelled_at IS NULL AND p.starts_at>NOW()))
      ORDER BY j.due_at LIMIT 10 FOR UPDATE OF j SKIP LOCKED
    ) UPDATE appointment_text_jobs j SET status='sending'
      FROM next n, appointment_text_preferences p
      WHERE (j.appointment_id,j.version,j.kind)=(n.appointment_id,n.version,n.kind)
        AND p.appointment_id=j.appointment_id
      RETURNING j.appointment_id,j.version,j.kind,p.recipient,p.starts_at,p.token`);
    for (const job of rows) {
      let status = 'failed';
      try {
        const state = await pool.query(`SELECT 1 FROM appointment_text_preferences WHERE appointment_id=$1 AND version=$2 AND disabled_at IS NULL`,
          [job.appointment_id, job.version]);
        if (!state.rowCount) {
          status = 'skipped';
        } else {
          const when = moment(job.starts_at).tz(zone).format('MMM D [at] h:mm A [ET]');
          const summary = job.kind === 'reminder' ? `Reminder: your appointment is ${when}.`
            : `Your appointment ${job.kind === 'cancelled' ? 'was canceled' : `is ${job.kind} for ${when}`}.`;
          const response = await fetcher('https://api.brevo.com/v3/transactionalSMS/send', {
            method: 'POST', headers: { 'api-key': key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ sender, recipient: job.recipient, type: 'transactional', organisationPrefix: 'Ready Bartending',
              content: `${summary} Manage texts: ${tokenUrl(job.token)}` }),
            signal: AbortSignal.timeout(15000),
          });
          status = response.ok ? 'sent' : 'failed';
          if (!response.ok) console.error('Appointment text rejected:', response.status, job.appointment_id);
        }
      } catch (error) {
        console.error('Appointment text delivery uncertain:', job.appointment_id, error.name);
      }
      await pool.query('UPDATE appointment_text_jobs SET status=$4 WHERE appointment_id=$1 AND version=$2 AND kind=$3',
        [job.appointment_id, job.version, job.kind, status]);
    }
  }

  return { register, inspect, confirm, disable, change, tick };
}
