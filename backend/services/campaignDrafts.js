const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (value) => EMAIL.test(value);

const limits = {
  internalName: 160, subject: 200, preheader: 250, heading: 200, message: 12000,
  imageUrl: 1000, imageAlt: 200, ctaLabel: 80, ctaUrl: 1000, mailingAddress: 400,
  requestedSendAt: 25,
};

function httpsUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {}
  throw new Error("Image and button links must be valid HTTPS URLs.");
}

export function validateDraft(body) {
  const draft = {};
  for (const [key, limit] of Object.entries(limits)) {
    const value = body?.[key] ?? "";
    if (typeof value !== "string" || value.length > limit) throw new Error(`Check the length of ${key}.`);
    draft[key] = value.trim();
  }
  if (!draft.internalName || !draft.subject) throw new Error("Internal name and subject are required.");
  draft.imageUrl = httpsUrl(draft.imageUrl);
  draft.ctaUrl = httpsUrl(draft.ctaUrl);
  if (draft.requestedSendAt && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(draft.requestedSendAt)) {
    throw new Error("Enter the requested Eastern date and time.");
  }
  return draft;
}

export function outstandingDraftFields(draft) {
  return [
    [draft.heading, "headline"], [draft.message, "message"], [draft.imageUrl, "header image"],
    [draft.imageAlt, "image description"], [draft.ctaLabel, "button label"], [draft.ctaUrl, "button URL"],
    [draft.mailingAddress, "business mailing address"],
  ].filter(([value]) => !value).map(([, label]) => label);
}

const escapeHtml = (str) => String(str || "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const breaks = (value) => escapeHtml(value).replace(/\r?\n/g, "<br>");
const logo = "https://ready-bartending-gigs-portal.onrender.com/RB_Logo_512.png";

export function renderDraft(draft, unsubscribeLink) {
  const unsubscribe = unsubscribeLink
    ? `<a href="${escapeHtml(unsubscribeLink)}" style="color:#efd5a2">Unsubscribe</a>`
    : '<span style="text-decoration:underline">Unsubscribe</span>';
  const image = draft.imageUrl
    ? `<img src="${escapeHtml(draft.imageUrl)}" alt="${escapeHtml(draft.imageAlt)}" width="598" style="display:block;width:100%;max-width:598px;height:auto;border:0">`
    : '<div style="padding:32px 16px;color:#efd5a2;font:16px Arial,sans-serif">Header image pending</div>';
  const buttonLabel = escapeHtml(draft.ctaLabel);
  const buttonStyle = "display:block;padding:13px 20px;background:#ecd09b;color:#2f101b;border-radius:5px;font:bold 16px/1.4 Arial,sans-serif;text-decoration:none;mso-padding-alt:0";
  const buttonUrl = escapeHtml(draft.ctaUrl);
  const button = draft.ctaLabel
    ? `<table role="presentation" cellspacing="0" cellpadding="0" align="center" style="margin:22px auto 10px"><tr><td align="center" bgcolor="#ecd09b" style="border-radius:5px;mso-padding-alt:13px 20px">${buttonUrl ? `<a href="${buttonUrl}" style="${buttonStyle}">${buttonLabel}</a>` : `<span style="${buttonStyle}">${buttonLabel}</span>`}</td></tr></table>`
    : "";
  const directLink = button && buttonUrl
    ? `<p style="margin:0 0 22px;color:#efd5a2;text-align:center;font:14px/1.45 Arial,sans-serif;overflow-wrap:anywhere;word-break:break-word">If the button doesn&rsquo;t open, copy this address into your browser:<br><span>${buttonUrl}</span></p>`
    : "";
  const paragraphs = draft.message.split(/\r?\n\s*\r?\n/);
  const paragraph = (value) => {
    const text = breaks(value).replace("Follow along on Instagram", '<a href="https://www.instagram.com/readybartending/" style="color:#efd5a2">Follow along on Instagram</a>');
    return `<p style="margin:0 0 16px;color:#f8ebda">${text}</p>`;
  };
  const content = paragraphs.map(paragraph);
  content.splice(Math.min(3, content.length), 0, button, directLink);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(draft.subject)}</title><style>@media only screen and (max-width:520px){.copy{padding:26px 20px!important}.headline{font-size:31px!important}}</style></head>
<body style="margin:0;background:#100d0e;color:#f8ebda">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(draft.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#100d0e"><tr><td align="center" style="padding:16px 10px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#171214" style="max-width:600px;border:1px solid #8b6f50">
<tr><td align="center" bgcolor="#100d0e" style="padding:20px"><img src="${logo}" alt="Ready Bartending" width="104" style="display:block;max-width:100%;height:auto;border:0"></td></tr>
<tr><td align="center" bgcolor="#54192b">${image}</td></tr>
<tr><td class="copy" style="padding:36px 38px;font:16px/1.65 Arial,sans-serif">
<h1 class="headline" style="margin:0 0 18px;color:#efd5a2;font:38px/1.12 Georgia,serif">${escapeHtml(draft.heading)}</h1>
${content.join("")}
</td></tr><tr><td align="center" bgcolor="#2e111d" style="padding:19px;color:#f0dccb;font:13px/1.6 Arial,sans-serif">
Ready Bartending<br>${breaks(draft.mailingAddress || "Business mailing address pending")}<br>${unsubscribe}
</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}
