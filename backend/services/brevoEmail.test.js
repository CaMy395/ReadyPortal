import assert from "node:assert/strict";
import test from "node:test";
import { submitBrevoEmail } from "./brevoEmail.js";

test("submits a single authenticated JSON request and preserves a Brevo rejection status", async () => {
  const email = { sender: { email: "sender@example.com" }, to: [{ email: "inbox@example.com" }], subject: "Test" };
  let calls = 0;
  await assert.rejects(submitBrevoEmail("test-key", email, async (url, options) => {
    calls++;
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["api-key"], "test-key");
    assert.deepEqual(JSON.parse(options.body), email);
    return Response.json({ message: "Brevo returned confidential details" }, { status: 403 });
  }), (error) => error.statusCode === 403 && error.message === "Brevo email request returned HTTP 403.");
  assert.equal(calls, 1);
  await submitBrevoEmail("test-key", email, async () => Response.json({ messageId: "test" }, { status: 201 }));
});

test("never retries when Brevo acceptance is unknown", async () => {
  let calls = 0;
  await assert.rejects(submitBrevoEmail("test-key", {}, async () => {
    calls++;
    throw new Error("connection timed out");
  }), /timed out/);
  assert.equal(calls, 1);
});
