export async function submitBrevoEmail(apiKey, payload, request = fetch) {
  const response = await request("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  if (response.ok) {
    await response.body?.cancel().catch(() => {});
    return;
  }

  const body = await response.json().catch(() => ({}));
  const error = new Error(`Brevo email request returned HTTP ${response.status}.`);
  if (response.status >= 400 && response.status < 500 && typeof body?.message === "string") {
    error.providerDetail = body.message
      .split(apiKey).join("[redacted]")
      .replace(/https?:\/\/\S+/gi, "[link]")
      .replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email address]")
      .replace(/[A-Za-z0-9._=-]{32,}/g, "[redacted]")
      .replace(/[\x00-\x1f\x7f]+/g, " ")
      .trim().slice(0, 240);
    if (/[<>{}]/.test(error.providerDetail)) delete error.providerDetail;
  }
  error.statusCode = response.status;
  throw error;
}
