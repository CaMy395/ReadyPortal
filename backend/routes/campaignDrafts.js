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

  const deliver = (clients, draft, subject) => sendEmailCampaign(
    clients, subject, draft.content.message, null, unsubscribeUrl,
    { senderName: "Ready Bartending", render: (link) => renderDraft(draft.content, link) }
  );

  router.post("/:id/test", route(async (req, res) => {
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !isEmail(email)) return res.status(400).json({ error: "Enter one valid test email address." });
    const draft = await approvedDraft(req, res);
    if (!draft) return;
    const claim = await pool.query(
      `INSERT INTO email_campaign_draft_tests (draft_id, revision, recipient)
      SELECT id, revision, $3 FROM email_campaign_drafts
      WHERE id=$1 AND revision=$2 AND status='draft'
      ON CONFLICT DO NOTHING RETURNING draft_id`,
      [draft.id, draft.revision, email]
    );
    if (!claim.rowCount) return res.status(409).json({ error: "This test was already requested for this revision, or the draft has changed." });
    const stats = await deliver([{ email }], draft, `[TEST] ${draft.content.subject}`);
    res.json(stats);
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
