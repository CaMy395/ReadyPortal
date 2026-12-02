import test from "node:test";
import assert from "node:assert/strict";
import { outstandingDraftFields, renderDraft, validateDraft } from "./campaignDrafts.js";
import { avrcGrandReveal } from "./avrcGrandReveal.js";

test("the Christmas draft has its copy and blocks all sending until approved assets are added", () => {
  const draft = validateDraft(avrcGrandReveal);
  assert.deepEqual(outstandingDraftFields(draft), ["header image", "button URL", "business mailing address"]);
  const html = renderDraft(draft);
  assert.match(html, /Watch the Grand Reveal/);
  assert.doesNotMatch(html, /copy this address/);
  assert.match(html, /31 days of sips, surprises and a little Grinch mischief!/);
  assert.doesNotMatch(html, /GRINCH100|Patrón|href="[^"]*campaign-unsubscribe/);
});

test("preview and delivery use the same escaped email markup and only delivery includes a live unsubscribe link", () => {
  const draft = validateDraft({
    ...avrcGrandReveal, imageUrl: "https://example.com/flyer.jpg", ctaUrl: "https://www.instagram.com/reel/example/",
    mailingAddress: "123 Main St\nMiami, FL", heading: "<script>alert(1)</script>",
  });
  assert.deepEqual(outstandingDraftFields(draft), []);
  const html = renderDraft(draft, "https://example.com/unsubscribe?token=123");
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /href="https:\/\/www\.instagram\.com\/reel\/example\/"/);
  assert.match(html, /href="https:\/\/example\.com\/unsubscribe\?token=123"/);
  assert.match(html, /href="https:\/\/www\.instagram\.com\/reel\/example\/" style="display:block;padding:13px 20px/);
  assert.match(html, /copy this address into your browser:<br><span>https:\/\/www\.instagram\.com\/reel\/example\/<\/span>/);
  assert.match(html, /123 Main St<br>Miami, FL/);
  assert.throws(() => validateDraft({ ...draft, ctaUrl: "javascript:alert(1)" }), /HTTPS/);
});
