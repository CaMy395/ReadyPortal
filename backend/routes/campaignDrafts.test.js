import express from "express";
import { once } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import campaignDraftRouter from "./campaignDrafts.js";
import { avrcGrandReveal } from "../services/avrcGrandReveal.js";

test("saved drafts need the current complete preview and test and bulk sends can each be claimed only once", async (t) => {
  const draft = { id: "1", revision: 1, status: "draft", content: { ...avrcGrandReveal } };
  const attemptsByInbox = new Map([["older@example.com", null]]);
  const pool = {
    async query(sql, params) {
      if (sql.startsWith("SELECT outcome")) {
        return { rows: attemptsByInbox.has(params[2]) ? [{ outcome: attemptsByInbox.get(params[2]) }] : [] };
      }
      if (sql.startsWith("SELECT")) return { rows: [{ ...draft }] };
      if (sql.includes("INSERT INTO email_campaign_draft_tests")) {
        const recipient = params[2];
        const unclaimed = !attemptsByInbox.has(recipient) || attemptsByInbox.get(recipient) === "rejected";
        if (unclaimed) attemptsByInbox.set(recipient, "submitting");
        return { rowCount: Number(unclaimed) };
      }
      if (sql.includes("UPDATE email_campaign_draft_tests")) {
        attemptsByInbox.set(params[2], params[3]);
        return { rowCount: 1 };
      }
      if (sql.includes("SET status='sending'")) {
        if (draft.status !== "draft") return { rowCount: 0 };
        draft.status = "sending";
        return { rowCount: 1 };
      }
      if (sql.includes("SET status=$2")) draft.status = "sent";
      return { rowCount: 1 };
    },
  };
  const delivered = [];
  const audience = [
    { email: "subscribed@example.com" },
    { email: "blocked@example.com" },
    { email: "unsubscribed@example.com" },
  ];
  const originalFetch = globalThis.fetch;
  const priorKey = process.env.BREVO_API_KEY;
  const priorSender = process.env.BREVO_FROM_EMAIL;
  process.env.BREVO_API_KEY = "test-only";
  process.env.BREVO_FROM_EMAIL = "sender@example.com";
  let senderError = null;
  let denyTransactionalRead = false;
  globalThis.fetch = async (url, params) => {
    const path = new URL(url).pathname;
    if (path === "/v3/senders") {
      if (senderError) return Response.json({ message: senderError.message }, { status: senderError.status });
      return Response.json({ senders: [{ email: "SENDER@example.com", active: true }] });
    }
    if (path === "/v3/smtp/blockedContacts") {
      if (denyTransactionalRead) return Response.json({}, { status: 403 });
      return Response.json({ contacts: [{ email: "BLOCKED@example.com" }], count: 1 });
    }
    if (path === "/v3/contacts") {
      return Response.json({ contacts: [{ email: "unsubscribed@example.com", emailBlacklisted: true }], count: 1 });
    }
    return originalFetch(url, params);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (priorKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = priorKey;
    if (priorSender === undefined) delete process.env.BREVO_FROM_EMAIL;
    else process.env.BREVO_FROM_EMAIL = priorSender;
  });
  const app = express();
  app.use(express.json());
  app.use(campaignDraftRouter(pool, async () => audience, async (recipients, subject, _message, _link, _unused, options) => {
    if (recipients[0]?.email === "retry@example.com" && !pool.rejectedOnce) {
      pool.rejectedOnce = true;
      options.reportProviderError({ statusCode: 400, providerDetail: "Sender is not verified" });
      return { attempted: 1, sent: 0, failed: 1 };
    }
    delivered.push({ recipients, subject });
    return { attempted: recipients.length, sent: recipients.length, failed: 0 };
  }, () => "https://example.com/unsubscribe"));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = () => fetch(base + "/connection").then((res) => res.json());
  assert.equal((await health()).ok, true);
  senderError = { status: 401, message: "Unrecognised IP address" };
  assert.match((await health()).message, /IP restriction.*401/);
  senderError = { status: 403, message: "Access denied for resource" };
  const restrictedHealth = await health();
  assert.equal(restrictedHealth.ok, true);
  assert.match(restrictedHealth.message, /sender status and sending still need verification/);
  assert.doesNotMatch(restrictedHealth.message, /blocked@example.com/);
  denyTransactionalRead = true;
  assert.equal((await health()).ok, false);
  denyTransactionalRead = false;
  senderError = null;
  assert.equal(delivered.length, 0);
  const preview = await fetch(base + "/1/preview").then((res) => res.json());
  assert.equal(preview.revision, 1);
  assert.deepEqual(preview.outstanding, ["header image", "button URL", "business mailing address"]);
  const post = (path, body) => fetch(base + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post("/1/send", { approvedRevision: 1 })).status, 400);
  assert.equal(delivered.length, 0);
  Object.assign(draft.content, {
    imageUrl: "https://example.com/flyer.jpg", ctaUrl: "https://www.instagram.com/reel/example/",
    mailingAddress: "123 Main Street",
  });
  assert.equal((await post("/1/test", { approvedRevision: 2, email: "owner@example.com" })).status, 409);
  assert.equal((await post("/1/test", { approvedRevision: 1, email: "owner@example.com" })).status, 200);
  const duplicate = await post("/1/test", { approvedRevision: 1, email: "OWNER@example.com" });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);
  const older = await post("/1/test", { approvedRevision: 1, email: "older@example.com" });
  assert.equal(older.status, 409);
  assert.match((await older.json()).error, /unconfirmed/);
  const rejected = await post("/1/test", { approvedRevision: 1, email: "retry@example.com" });
  assert.equal(rejected.status, 502);
  assert.match((await rejected.json()).error, /HTTP 400.*Sender is not verified/);
  assert.equal((await post("/1/test", { approvedRevision: 1, email: "retry@example.com" })).status, 200);
  assert.deepEqual(await fetch(base + "/audience").then((res) => res.json()), { count: 1 });
  const attempts = await Promise.all([post("/1/send", { approvedRevision: 1 }), post("/1/send", { approvedRevision: 1 })]);
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
  assert.deepEqual(delivered, [
    { recipients: [{ email: "owner@example.com", full_name: "Ready Bartending Test" }], subject: `[TEST] ${draft.content.subject}` },
    { recipients: [{ email: "retry@example.com", full_name: "Ready Bartending Test" }], subject: `[TEST] ${draft.content.subject}` },
    { recipients: [{ email: "subscribed@example.com" }], subject: draft.content.subject },
  ]);
});
