export async function submitBrevoEmail(apiKey, payload, request = fetch) {
  const response = await request("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  await response.body?.cancel().catch(() => {});
  if (response.ok) return;
  const error = new Error(`Brevo email request returned HTTP ${response.status}.`);
  error.statusCode = response.status;
  throw error;
}
