import { createHash } from 'node:crypto';

// Durable, bounded deduplication for a public intake form. Keep only a hash
// of the matching request, not its client details, and use a generic push.
const reviewStates = new Set(['Draft ready','Review','Delivery unconfirmed']);
const clean = value => typeof value === 'string' ? value.trim().toLowerCase().slice(0,500) : '';
const safeIntakeId = value => /^[1-9]\d{0,17}$/.test(String(value));
function fingerprint(form = {}) {
  const addons = Array.isArray(form.addons) ? form.addons.slice(0,30).map(item =>
    typeof item === 'string' ? clean(item) : [clean(item?.key),clean(item?.name),String(item?.qty ?? '').slice(0,20)].join(':')).sort() : [];
  const parts = [form.email,form.date,form.time,form.eventLocation,form.service,form.eventType,
    form.eventDuration,form.guestCount,form.additionalComments].map(value=>
      typeof value==='number'?String(value):clean(value));
  return createHash('sha256').update(JSON.stringify([...parts,addons])).digest('hex');
}

export function quoteReviewNotification(intakeId) {
  return {title:'Ready quote needs review',body:'A new event inquiry or prepared draft needs your review. Open Ready Portal.',
    tag:'ready-quote-review-'+intakeId,url:'/admin/intake-forms'};
}

export function createIntakeQuoteReviewNotifier(pool,{send}) {
  let schema;
  const ready=()=>schema ??= pool.query(
    "CREATE TABLE IF NOT EXISTS intake_quote_review_push_alerts ("+
    "intake_id bigint PRIMARY KEY, fingerprint text NOT NULL, hour timestamptz NOT NULL, "+
    "created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(fingerprint,hour)); "+
    "CREATE INDEX IF NOT EXISTS intake_quote_review_push_hour ON intake_quote_review_push_alerts(hour);"
  ).catch(error=>{schema=undefined;throw error;});

  async function notify({intakeId,form,quoteResult}) {
    if (!reviewStates.has(quoteResult?.status) || !safeIntakeId(intakeId)) return 0;
    await ready();
    const db=await pool.connect();
    let claimed=false;
    try {
      await db.query('BEGIN');
      // Serialize claims across processes so duplicate submissions or abuse
      // cannot create unlimited lock-screen notifications. Every inquiry is
      // still saved and emailed even if this additional push is suppressed.
      await db.query("SELECT pg_advisory_xact_lock(hashtext('ready-quote-review-push'))");
      await db.query("DELETE FROM intake_quote_review_push_alerts WHERE created_at < now()-interval '7 days'");
      const result=await db.query(
        "INSERT INTO intake_quote_review_push_alerts(intake_id,fingerprint,hour) "+
        "SELECT $1,$2,date_trunc('hour',now()) WHERE "+
        "(SELECT count(*) FROM intake_quote_review_push_alerts WHERE hour=date_trunc('hour',now()))<40 "+
        "ON CONFLICT DO NOTHING RETURNING intake_id",[intakeId,fingerprint(form)]);
      claimed=result.rowCount===1;
      await db.query('COMMIT');
    } catch(error) {
      await db.query('ROLLBACK').catch(()=>{});
      throw error;
    } finally {db.release();}
    if (!claimed) return 0;
    // At-most-once push attempt; an uncertain provider result is not retried.
    return send(quoteReviewNotification(intakeId));
  }
  return {notify};
}
