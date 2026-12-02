import express from "express";
import { isEmail, outstandingDraftFields, renderDraft, validateDraft } from "../services/campaignDrafts.js";

export async function ensureCampaignDraftSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_campaign_drafts (
      id bigserial PRIMARY KEY,
      internal_key text UNIQUE NOT NULL,
      content jsonb NOT NULL,
      revision integer NOT NULL DEFAULT 1,
      status text NOT NULL DEFAULT 'draft',
      delivery jsonb,
      updated_at timestamptz NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS email_campaign_draft_tests (
      draft_id bigint NOT NULL REFERENCES email_campaign_drafts(id),
      revision integer NOT NULL,
      recipient text NOT NULL,
      PRIMARY KEY (draft_id, revision, recipient)
    );
    ALTER TABLE email_campaign_draft_tests
      ADD COLUMN IF NOT EXISTS outcome text,
      ADD COLUMN IF NOT EXISTS provider_status integer;
  `);
}

export async function insertCampaignDraft(pool, draft) {
  return pool.query(
    `INSERT INTO email_campaign_drafts (internal_key, content)
       VALUES ($1, $2) ON CONFLICT (internal_key) DO NOTHING
       RETURNING id, content, revision, status, delivery, updated_at`,
    [draft.internalName.normalize("NFKC").toLowerCase(), JSON.stringify(draft)]
  );
}

async function readBrevoPages(path, collection, apiKey, visit) {
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const url = new URL(`https://api.brevo.com/v3/${path}`);
    url.search = new URLSearchParams({ limit, offset, sort: "asc" });
    const response = await fetch(url, {
      headers: { "api-key": apiKey }, signal: AbortSignal.timeout(12000),
    });
    if (response.status === 204) return;
    if (!response.ok) throw new Error(`Brevo suppression check returned HTTP ${response.status}.`);
    const page = await response.json();
    if (!Array.isArray(page[collection])) throw new Error("Unexpected Brevo suppression response.");
    for (const item of page[collection]) visit(item);
    if (page[collection].length < limit || offset + limit >= page.count) return;
  }
}

async function eligibleRecipients(getAudience) {
  const clients = await getAudience("email");
  if (!clients.length) return [];
  const apiKey = process.env.BREVO_API_KEY;
  const sender = process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL;
  if (!apiKey || !sender) throw new Error("Brevo email sender is not configured.");
  const suppressed = new Set();
  const suppress = (email) => {
    if (typeof email === "string") suppressed.add(email.trim().toLowerCase());
  };
  await Promise.all([
    readBrevoPages("smtp/blockedContacts", "contacts", apiKey, (contact) => suppress(contact.email)),
    readBrevoPages("contacts", "contacts", apiKey, (contact) => {
      if (contact.emailBlacklisted === true || contact.smtpBlacklistSender?.includes(sender)) suppress(contact.email);
    }),
  ]);
  // Refresh local consent after fetching suppressions to pick up opt-outs during the lookup.
  const originallyEligible = new Set(clients.map((client) => client.email));
  return (await getAudience("email")).filter(({ email }) => originallyEligible.has(email) && !suppressed.has(email));
}

export default function campaignDraftRouter(pool, getAudience, sendEmailCampaign, unsubscribeUrl) {
  const router = express.Router();
  let schema;
  const route = (handler) => async (req, res) => {
    try {
      schema ||= ensureCampaignDraftSchema(pool).catch((error) => {
        schema = undefined;
        throw error;
      });
      await schema;
      await handler(req, res);
    } catch (error) {
      console.error("Campaign draft request:", error.message);
      if (!res.headersSent) res.status(500).json({ error: "Campaign action could not be completed. Check its status before retrying." });
    }
  };

  router.param("id", (req, res, next, id) => {
    if (!/^[1-9]\d{0,17}$/.test(id)) return res.status(400).json({ error: "Invalid campaign ID." });
    next();
  });

  const columns = "id, content, revision, status, delivery, updated_at";
  async function readDraft(id) {
    const result = await pool.query(`SELECT ${columns} FROM email_campaign_drafts WHERE id = $1`, [id]);
    return result.rows[0];
  }

  router.get("/", route(async (_req, res) => {
    const result = await pool.query(`SELECT ${columns} FROM email_campaign_drafts ORDER BY updated_at DESC`);
    res.json({ drafts: result.rows });
  }));

  router.get("/connection", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const apiKey = process.env.BREVO_API_KEY;
    const sender = (process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL || "").trim();
    if (!apiKey || !sender) {
      return res.json({
        ok: false, message: !apiKey
          ? "ReadyPortal has no Brevo API key at runtime."
          : "ReadyPortal has no Brevo sender email at runtime.",
      });
    }
    try {
      const response = await fetch("https://api.brevo.com/v3/senders", {
        headers: { "api-key": apiKey }, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        const ipRestricted = /ip address|allowlist|whitelist/i.test(String(result.message || ""));
        if (response.status === 403 && !ipRestricted) {
          const mailAccess = await fetch("https://api.brevo.com/v3/smtp/blockedContacts?limit=1", {
            headers: { "api-key": apiKey }, signal: AbortSignal.timeout(10000),
          });
          await mailAccess.body?.cancel();
          if (mailAccess.ok) {
            return res.json({
              ok: true, sender,
              message: "Brevo accepted the live key for transactional email reads. This key cannot list senders, so sender status and sending still need verification.",
            });
          }
          return res.json({
            ok: false, sender,
            message: `Brevo denied the sender lookup (HTTP 403), and the transactional email check returned HTTP ${mailAccess.status}.`,
          });
        }
        const reason = ipRestricted
          ? "Brevo reports an IP restriction for this connection."
          : response.status === 401 || response.status === 403
            ? "Brevo denied access to the sender list. Check the key, its permissions, and Brevo access settings."
            : "Brevo could not return the sender list.";
        return res.json({ ok: false, sender, message: `${reason} (HTTP ${response.status})` });
      }
      const { senders } = await response.json();
      if (!Array.isArray(senders)) throw new Error("Invalid Brevo sender response.");
      const matches = senders.filter((entry) => entry.email?.trim().toLowerCase() === sender.toLowerCase());
      if (!matches.some(({ active }) => active === true)) {
        return res.json({
          ok: false, sender,
          message: matches.length ? "Brevo found this sender, but it is inactive." : "Brevo did not find this sender in the account behind the live key.",
        });
      }
      res.json({ ok: true, sender, message: "Brevo accepted the live key for the sender check and reports this sender is active. Delivery still needs a test." });
    } catch (error) {
      console.error("Brevo connection check:", error.code || error.name);
      res.json({ ok: false, sender, message: "ReadyPortal could not complete the Brevo connection check." });
    }
  });

  router.get("/audience", route(async (_req, res) => {
    try {
      res.json({ count: (await eligibleRecipients(getAudience)).length });
    } catch (error) {
      console.error("Campaign audience verification:", error.message);
      res.status(503).json({ error: "Eligible count unavailable. Could not verify Brevo suppressions." });
    }
  }));

  router.post("/", route(async (req, res) => {
    let content;
    try { content = validateDraft(req.body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const result = await insertCampaignDraft(pool, content);
    if (!result.rowCount) return res.status(409).json({ error: "A campaign with this internal name already exists." });
    res.status(201).json({ draft: result.rows[0] });
  }));

  router.put("/:id", route(async (req, res) => {
    const draft = await readDraft(req.params.id);
    if (!draft) return res.status(404).json({ error: "Campaign not found." });
    let content;
    try { content = validateDraft({ ...req.body, internalName: draft.content.internalName }); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    const result = await pool.query(
      `UPDATE email_campaign_drafts SET content=$2, revision=revision+1, updated_at=NOW()
       WHERE id=$1 AND revision=$3 AND status='draft' RETURNING ${columns}`,
      [draft.id, JSON.stringify(content), Number.isInteger(req.body.revision) ? req.body.revision : null]
    );
    if (!result.rowCount) return res.status(409).json({ error: "The draft changed. Reload it before editing." });
    res.json({ draft: result.rows[0] });
  }));

  router.get("/:id/preview", route(async (req, res) => {
    const draft = await readDraft(req.params.id);
    if (!draft) return res.status(404).json({ error: "Campaign not found." });
    res.json({
      html: renderDraft(draft.content), revision: draft.revision,
      subject: draft.content.subject, preheader: draft.content.preheader,
      outstanding: outstandingDraftFields(draft.content),
    });
  }));

  async function approvedDraft(req, res) {
    const draft = await readDraft(req.params.id);
    if (!draft) {
      res.status(404).json({ error: "Campaign not found." });
      return null;
    }
    if (draft.status !== "draft" || req.body.approvedRevision !== draft.revision) {
      res.status(409).json({ error: "Open and approve the current saved preview first." });
      return null;
    }
    const outstanding = outstandingDraftFields(draft.content);
    if (outstanding.length) {
      res.status(400).json({ error: `Complete the campaign before sending: ${outstanding.join(", ")}.` });
      return null;
    }
    return draft;
  }

  const deliver = (clients, draft, subject, reportProviderError) => sendEmailCampaign(
    clients, subject, draft.content.message, null, unsubscribeUrl,
    { senderName: "Ready Bartending", render: (link) => renderDraft(draft.content, link), reportProviderError }
  );

  router.post("/:id/test", route(async (req, res) => {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !isEmail(email)) return res.status(400).json({ error: "Enter one valid test email address." });
    const draft = await approvedDraft(req, res);
    if (!draft) return;
    if (!process.env.BREVO_API_KEY || !(process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL)) {
      return res.status(503).json({ error: "Brevo email sending is not configured. No test was submitted." });
    }
    const params = [draft.id, draft.revision, email];
    const claim = await pool.query(
      `INSERT INTO email_campaign_draft_tests (draft_id, revision, recipient, outcome)
       SELECT id, revision, $3, 'submitting' FROM email_campaign_drafts
       WHERE id=$1 AND revision=$2 AND status='draft'
       ON CONFLICT (draft_id, revision, recipient) DO UPDATE
         SET outcome='submitting', provider_status=NULL
         WHERE email_campaign_draft_tests.outcome='rejected'
       RETURNING draft_id`, params
    );
    if (!claim.rowCount) {
      const { rows } = await pool.query(
        `SELECT outcome FROM email_campaign_draft_tests
         WHERE draft_id=$1 AND revision=$2 AND recipient=$3`, params
      );
      if (!rows.length) return res.status(409).json({ error: "The draft changed. Open the current saved preview." });
      if (rows[0].outcome === "accepted") {
        return res.json({ outcome: "accepted", duplicate: true, attempted: 1, sent: 1, failed: 0 });
      }
      if (rows[0].outcome === "submitting") {
        return res.status(409).json({ error: "A test request is already recorded and its result is pending. Check Brevo before retrying." });
      }
      return res.status(409).json({
        error: "An earlier test request was recorded, but its result is unconfirmed. Check the test inbox or Brevo logs before sending another test.",
      });
    }

    let outcome = "unconfirmed";
    let providerStatus = null;
    let providerDetail = "";
    let stats;
    try {
      stats = await deliver([{ email, full_name: "Ready Bartending Test" }], draft, `[TEST] ${draft.content.subject}`, (error) => {
        const status = Number(error?.statusCode || error?.response?.statusCode);
        if (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 && status !== 409) {
          providerStatus = status;
          providerDetail = error.providerDetail || "";
        }
      });
      if (stats.sent === 1) outcome = "accepted";
      else if (providerStatus) outcome = "rejected";
    } catch (error) {
      console.error("Campaign test result unconfirmed:", error.message);
    }
    await pool.query(
      `UPDATE email_campaign_draft_tests SET outcome=$4, provider_status=$5
       WHERE draft_id=$1 AND revision=$2 AND recipient=$3`,
      [...params, outcome, providerStatus]
    );
    if (outcome === "accepted") return res.json({ ...stats, outcome });
    if (outcome === "rejected") {
      return res.status(502).json({
        error: `Brevo rejected the test (HTTP ${providerStatus}). ${providerDetail ? `Brevo reported: ${providerDetail}` : "Brevo did not provide a readable reason."}`,
      });
    }
    res.status(502).json({ error: "Brevo acceptance could not be confirmed. Check Brevo logs before retrying." });
  }));

  router.post("/:id/send", route(async (req, res) => {
    const draft = await approvedDraft(req, res);
    if (!draft) return;
    let clients;
    try { clients = await eligibleRecipients(getAudience); }
    catch (error) {
      console.error("Campaign audience verification:", error.message);
      return res.status(503).json({ error: "No emails sent. Could not verify Brevo suppressions." });
    }
    if (!clients.length) return res.status(409).json({ error: "No eligible marketing recipients. The campaign is still a draft." });
    const claim = await pool.query(
      `UPDATE email_campaign_drafts SET status='sending', updated_at=NOW()
       WHERE id=$1 AND revision=$2 AND status='draft'`,
      [draft.id, draft.revision]
    );
    if (!claim.rowCount) return res.status(409).json({ error: "This campaign changed or a send is already in progress." });
    try {
      const stats = await deliver(clients, draft, draft.content.subject);
      await pool.query(
        `UPDATE email_campaign_drafts SET status=$2, delivery=$3, updated_at=NOW() WHERE id=$1`,
        [draft.id, stats.sent ? "sent" : "failed", JSON.stringify(stats)]
      );
      res.json(stats);
    } catch (error) {
      await pool.query("UPDATE email_campaign_drafts SET status='failed', updated_at=NOW() WHERE id=$1", [draft.id]);
      throw error;
    }
  }));

  return router;
}
