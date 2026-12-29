// emailService.js (DROP-IN REPLACEMENT)

import nodemailer from "nodemailer";
import { appointmentMeetingHtml } from "./services/appointmentMeeting.js";
import "dotenv/config";
import path from "path";
import { submitBrevoEmail } from "./services/brevoEmail.js";
import fs from "fs";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

/* =========================================================
   Helpers: formatting
========================================================= */

async function generateTicketPDF(order) {
  return new Promise(async (resolve) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 40 });

    const buffers = [];
    doc.on("data", buffers.push.bind(buffers));
    doc.on("end", () => resolve(Buffer.concat(buffers)));

    const qrUrl = `https://readybartending.com/rb/checkin/${order.order_id}`;

    const qrImage = await QRCode.toDataURL(qrUrl);

    const qrBase64 = qrImage.replace(/^data:image\/png;base64,/, "");
    const qrBuffer = Buffer.from(qrBase64, "base64");

    doc.fontSize(22).text("Ready Bartending Event Ticket", { align: "center" });

    doc.moveDown();

    doc.fontSize(16).text(order.event_title, { align: "center" });

    doc.moveDown();

    doc.fontSize(12).text(`Name: ${order.full_name}`);
    doc.text(`Ticket: ${order.ticket_type}`);
    doc.text(`Guests: ${order.attendee_count}`);
    doc.text(`Order ID: ${order.order_id}`);

    doc.moveDown();

    doc.text(`Event Time: ${order.start_time}`);

    doc.moveDown();

    doc.image(qrBuffer, {
      fit: [200, 200],
      align: "center"
    });

    doc.moveDown();

    doc.text("Show this QR code at check-in.", {
      align: "center"
    });

    doc.end();
  });
}
const formatTime = (time) => {
  if (!time || typeof time !== "string") return "N/A";
  const [hours, minutes] = time.split(":").map(Number);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return "N/A";
  const date = new Date();
  date.setHours(hours, minutes);
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "numeric",
    hour12: true,
  }).format(date);
};

const formatDate = (date) => {
  if (!date) return "N/A";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
};

/* =========================================================
   Shared Transporters (cached)
   - ONE transporter per sending account
   - No per-function createTransport()
========================================================= */

const transporters = {};

function getTransporter(kind) {
  if (transporters[kind]) return transporters[kind];

  const make = (user, pass, label) => {
    if (!user || !pass) {
      console.warn(
        `⚠️ Missing SMTP creds for ${label}. Check your env vars: user=${Boolean(
          user
        )}, pass=${Boolean(pass)}`
      );
    }
    return nodemailer.createTransport({
      service: "gmail",
      auth: { user, pass },
      // keep this if you were seeing cert issues on Render/other hosts
      tls: { rejectUnauthorized: false },
    });
  };

  if (kind === "ADMIN") {
    transporters[kind] = make(
      process.env.ADMIN_EMAIL,
      process.env.ADMIN_PASS,
      "ADMIN"
    );
    return transporters[kind];
  }

  if (kind === "EMAIL_USER") {
    transporters[kind] = make(
      process.env.EMAIL_USER,
      process.env.EMAIL_PASS,
      "EMAIL_USER"
    );
    return transporters[kind];
  }

  if (kind === "PAY") {
    transporters[kind] = make(
      process.env.PAY_EMAIL,
      process.env.PAY_PASS,
      "PAY"
    );
    return transporters[kind];
  }

  if (kind === "MARK_USER") {
    transporters[kind] = make(
      process.env.ADMIN_EMAIL,
      process.env.ADMIN_PASS,
      "MARK_USER"
    );
    return transporters[kind];
  }

  if (kind === "FEEDBACK") {
    transporters[kind] = make(
      process.env.ADMIN_EMAIL,
      process.env.ADMIN_PASS,
      "FEEDBACK"
    );
    return transporters[kind];
  }

  throw new Error(`Unknown transporter kind: ${kind}`);
}

/* =========================================================
   Gigs: notifications
========================================================= */

const sendGigEmailNotification = async (email, gig) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: `New Gig Added: ${gig?.event_type ?? "Gig"}`,
    html: `
      <p>Hi,</p>
      <p>A new gig has been added:</p>
      <ul>
        <li><strong>Client:</strong> ${gig?.client ?? ""}</li>
        <li><strong>Date:</strong> ${gig?.date ?? ""}</li>
        <li><strong>Time:</strong> ${formatTime(gig?.time)}</li>
        <li><strong>Location:</strong> ${gig?.location ?? ""}</li>
        <li><strong>Pay:</strong> $${gig?.pay ?? ""}/hr +tips</li>
      </ul>
      <p><a href="https://ready-bartending-gigs-portal.onrender.com/">Click here to log in and claim this gig!</a></p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Email sent to ${email}: ${info.response}`);
  } catch (error) {
    console.error(`Error sending email to ${email}:`, error.message);
  }
};

const sendGigUpdateEmailNotification = async (email, oldGig, newGig) => {
  const transporter = getTransporter("EMAIL_USER");

  const relevantFields = [
    { key: "client", label: "Client" },
    { key: "event_type", label: "Event Type" },
    { key: "date", label: "Date", format: formatDate },
    { key: "time", label: "Time", format: formatTime },
    { key: "duration", label: "Duration", unit: "hours" },
    { key: "location", label: "Location" },
    { key: "position", label: "Position" },
    { key: "pay", label: "Pay", format: (v) => `$${v}/hr + tips` },
    { key: "gender", label: "Gender" },
    { key: "attire", label: "Attire" },
    { key: "indoor", label: "Indoor", format: (v) => (v ? "Yes" : "No") },
    {
      key: "approval_needed",
      label: "Approval Needed",
      format: (v) => (v ? "Yes" : "No"),
    },
    { key: "on_site_parking", label: "On-Site Parking", format: (v) => (v ? "Yes" : "No") },
    { key: "local_parking", label: "Local Parking" },
    { key: "NDA", label: "NDA Required", format: (v) => (v ? "Yes" : "No") },
    { key: "establishment", label: "Establishment" },
    {
      key: "claimed_by",
      label: "Claimed By",
      format: (v) => (Array.isArray(v) && v.length ? v.join(", ") : "None"),
    },
    { key: "staff_needed", label: "Staff Needed" },
    { key: "backup_needed", label: "Backup Needed" },
    {
      key: "backup_claimed_by",
      label: "Backup Claimed By",
      format: (v) => (Array.isArray(v) && v.length ? v.join(", ") : "None"),
    },
    { key: "needs_cert", label: "Certification", format: (v) => (v ? "Yes" : "No") },
    { key: "confirmed", label: "Confirmed", format: (v) => (v ? "Yes" : "No") },
  ];

  const changes = relevantFields
    .map(({ key, label, format, unit }) => {
      const oldValueRaw = oldGig?.[key];
      const newValueRaw = newGig?.[key];
      const oldValue = format ? format(oldValueRaw) : oldValueRaw;
      const newValue = format ? format(newValueRaw) : newValueRaw;

      if (oldValue !== newValue) {
        return {
          label,
          oldValue: oldValue ?? "N/A",
          newValue: newValue ?? "N/A",
          unit: unit || "",
        };
      }
      return null;
    })
    .filter(Boolean);

  if (changes.length === 0) {
    console.log("No relevant changes detected, email will not be sent.");
    return;
  }

  const updatedFieldsTable = changes
    .map(
      ({ label, oldValue, newValue, unit }) => `
        <tr>
          <td style="border: 1px solid #dddddd; padding: 8px;"><strong>${label}</strong></td>
          <td style="border: 1px solid #dddddd; padding: 8px;">${oldValue || "N/A"}</td>
          <td style="border: 1px solid #dddddd; padding: 8px;">${newValue || "N/A"}${
        unit ? ` ${unit}` : ""
      }</td>
        </tr>
      `
    )
    .join("");

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: `Gig Updated: ${newGig?.event_type ?? "Gig"}`,
    html: `
      <p>Hi,</p>
      <p>The following gig has been updated:</p>
      <p><strong>Client:</strong> ${newGig?.client ?? ""}</p>
      <p><strong>Event Type:</strong> ${newGig?.event_type ?? ""}</p>
      <table style="border-collapse: collapse; width: 100%;">
        <thead>
          <tr>
            <th style="border: 1px solid #dddddd; text-align: left; padding: 8px;">Field</th>
            <th style="border: 1px solid #dddddd; text-align: left; padding: 8px;">Old Value</th>
            <th style="border: 1px solid #dddddd; text-align: left; padding: 8px;">New Value</th>
          </tr>
        </thead>
        <tbody>${updatedFieldsTable}</tbody>
      </table>
      <p><a href="https://ready-bartending-gigs-portal.onrender.com/">Click here to log in and view the updates!</a></p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Email sent to ${email}: ${info.response}`);
  } catch (error) {
    console.error(`Error sending email to ${email}:`, error.message);
  }
};

const sendGigCancellationEmailNotification = async (email, gig) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: `Gig Cancelled: ${gig?.event_type ?? "Ready Bartending Gig"}`,
    html: `
      <p>Hi,</p>
      <p>This Ready Bartending gig has been cancelled. You are no longer scheduled to work this event.</p>

      <ul>
        <li><strong>Client:</strong> ${gig?.client ?? ""}</li>
        <li><strong>Event:</strong> ${gig?.event_type ?? ""}</li>
        <li><strong>Date:</strong> ${formatDate(gig?.date)}</li>
        <li><strong>Time:</strong> ${formatTime(gig?.time)}</li>
        <li><strong>Location:</strong> ${gig?.location ?? ""}</li>
        <li><strong>Position:</strong> ${gig?.position ?? ""}</li>
      </ul>

      <p>Please remove this event from your schedule.</p>
      <p>Thank you for staying ready.</p>
      <p><strong>Ready Bartending LLC</strong></p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Gig cancellation email sent to ${email}: ${info.response}`);
  } catch (error) {
    console.error(`Error sending gig cancellation email to ${email}:`, error.message);
  }
};

const sendGigPromotionEmailNotification = async (email, gig) => {
  if (!email) throw new Error('Promoted staff member has no email address.');
  const transporter = getTransporter('EMAIL_USER');
  const date = gig?.date instanceof Date
    ? gig.date.toISOString().slice(0, 10)
    : String(gig?.date || '').slice(0, 10);
  return transporter.sendMail({
    from: process.env.EMAIL_USER,
    to: email,
    subject: `You are now main staff: ${gig?.event_type || 'Ready Bartending gig'}`,
    text: [
      'Hi,',
      '',
      'A main staff member unclaimed this gig. You were first in the backup queue and have been moved to main staff.',
      '',
      `Client: ${gig?.client || 'N/A'}`,
      `Event: ${gig?.event_type || 'N/A'}`,
      `Date: ${date || 'N/A'}`,
      `Time: ${formatTime(gig?.time)}`,
      `Location: ${gig?.location || 'N/A'}`,
      `Position: ${gig?.position || 'N/A'}`,
      '',
      'Please log in to the Ready Portal to review your gig: https://ready-bartending-gigs-portal.onrender.com/',
    ].join('\n'),
  });
};

/* =========================================================
   Quotes (PDF)
========================================================= */

// normalize quote keys once
function normalizeQuote(quote = {}) {
  let payments = quote.payments ?? [];

  if (typeof payments === "string") {
    try {
      payments = JSON.parse(payments);
    } catch {
      payments = [];
    }
  }

  const amountPaidFromPayments = Array.isArray(payments)
    ? payments.reduce((sum, p) => sum + Number(p.amount || 0), 0)
    : 0;

  const amountPaid = Number(quote.amount_paid ?? amountPaidFromPayments ?? 0);

  const totalAmount = Number(quote.total_amount ?? quote.totalAmount ?? 0);

  const balanceDue = Number(
    quote.balance_due ?? Math.max(totalAmount - amountPaid, 0)
  );

  return {
    ...quote,

    quoteNumber:
      (typeof quote.quoteNumber === "string" && quote.quoteNumber.trim()) ||
      (typeof quote.quote_number === "string" && quote.quote_number.trim()) ||
      quote.id ||
      quote.quote_id ||
      `Q-${Date.now()}`,

    quoteDate: quote.quoteDate ?? quote.quote_date ?? quote.date,
    eventDate: quote.eventDate ?? quote.event_date,
    eventTime: quote.eventTime ?? quote.event_time,

    clientName: quote.clientName ?? quote.client_name,
    clientEmail: quote.clientEmail ?? quote.client_email,
    clientPhone: quote.clientPhone ?? quote.client_phone,

    total_amount: totalAmount,
    bill_to_organization: quote.bill_to_organization ?? quote.billToOrganization,
    bill_to_contact: quote.bill_to_contact ?? quote.billToContact,

    items: Array.isArray(quote.items) ? quote.items : [],

    deposit_amount: quote.deposit_amount ?? 0,
    deposit_date: quote.deposit_date ?? null,
    paid_in_full: Boolean(quote.paid_in_full),

    location: quote.location ?? "",

    payments,
    amount_paid: amountPaid,
    balance_due: balanceDue,
  };
}


// ✅ DROP-IN: replace your ENTIRE generateQuotePDF with this version
// Keeps your existing layout but fixes:
// 1) Deposit logic (25% min $100)
// 2) Blank/extra page gaps (proper table pagination)
// 3) Cleaner totals + footer policy

// ✅ FULL DROP-IN generateQuotePDF (NO forced page 2, no weird spacing, headers only where needed)
// Paste this whole function in place of your current generateQuotePDF.
// Assumes you already have: normalizeQuote() and PDFDocument imported.

const generateLegacyQuotePDF = (quote) =>
  new Promise((resolve) => {
    const q = normalizeQuote(quote);
    const doc = new PDFDocument({ size: "LETTER", margin: 30 });

    const buffers = [];
    doc.on("data", buffers.push.bind(buffers));
    doc.on("end", () => resolve(Buffer.concat(buffers)));

    // ------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------
    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const contentW = right - left;

    const pageBottomY = () => doc.page.height - doc.page.margins.bottom;

    const addPage = () => {
      doc.addPage();
      // keep top spacing consistent
      doc.moveDown(0.15);
    };

    // ------------------------------------------------------------
    // Policy (your final rules)
    // ------------------------------------------------------------
    const termsLines = [
      "Quotes are valid for 7 days unless otherwise stated.",
      "Deposit to secure date: 25% of total (minimum $100). Deposit is non-refundable unless invoice states otherwise.",
      "Remaining balance due no later than 7 days before the event start time, unless paid in full.",
      "Overtime: 30-minute grace period. Time beyond 30 minutes is billed at $100/hr, prorated.",
      "Travel / parking / special location fees (if applicable) are listed on the quote or invoice.",
      "Reschedules: 1 courtesy reschedule if requested at least 72 hours prior (subject to availability). Additional reschedules may incur a fee.",
      "Cancellations: deposit is non-refundable. Cancellations within 72 hours may incur additional charges based on staffing/prep completed.",
      "Client is responsible for alcohol and legal compliance unless alcohol service is explicitly included on the quote.",
    ];

    // ------------------------------------------------------------
    // Header
    // ------------------------------------------------------------
    doc.fontSize(18).font("Helvetica-Bold").text("Ready Bartending LLC.", { align: "center" });
    doc.fontSize(10).font("Helvetica").text("1030 NW 200th Terrace, Miami, FL 33169", {
      align: "center",
    });
    doc.moveDown(1.0);

    // ------------------------------------------------------------
    // Quote Details
    // ------------------------------------------------------------
    doc.fontSize(12).font("Helvetica-Bold").text(`Quote #: ${q.quoteNumber || "N/A"}`);
    doc
      .fontSize(10)
      .font("Helvetica")
      .text(
        `Quote Date: ${q.quoteDate ? new Date(q.quoteDate).toLocaleDateString("en-US") : "TBD"}`
      );
    doc.text(`Event Date: ${q.eventDate ? new Date(q.eventDate).toLocaleDateString("en-US") : "TBD"}`);
    doc.text(`Event Time: ${q.eventTime ?? "TBD"}`);
    doc.text(`Location: ${q.location || "TBD"}`);
    doc.moveDown(0.7);

    // ------------------------------------------------------------
    // Bill To
    // ------------------------------------------------------------
    doc.fontSize(10).font("Helvetica-Bold").text("Bill To:", { underline: true });
    doc.font("Helvetica").text(`Client: ${q.clientName || ""}`);
    doc.text(`Email: ${q.clientEmail || ""}`);
    doc.text(`Phone: ${q.clientPhone || ""}`);
    if (q.entity_type === "business") {
      doc.text(`Organization: ${q.bill_to_organization || ""}`);
      doc.text(`Attention: ${q.bill_to_contact || ""}`);
    }
    doc.moveDown(0.55);

    // ------------------------------------------------------------
    // Items Table (tight spacing, page breaks only when needed)
    // ------------------------------------------------------------
    const items = Array.isArray(q.items) ? q.items : [];
    let subtotal = 0;

    doc.fontSize(11).font("Helvetica-Bold").text("Items:", { underline: true });
    doc.moveDown(0.05); // ✅ minimal gap under title

    // Table columns
    const columnWidths = { qty: 45, item: 120, desc: 240, unit: 80, amount: 85 };
    const colX = {
      qty: left,
      item: left + columnWidths.qty,
      desc: left + columnWidths.qty + columnWidths.item,
      unit: left + columnWidths.qty + columnWidths.item + columnWidths.desc,
      amount:
        left + columnWidths.qty + columnWidths.item + columnWidths.desc + columnWidths.unit,
    };
    const tableWidth =
      columnWidths.qty +
      columnWidths.item +
      columnWidths.desc +
      columnWidths.unit +
      columnWidths.amount;

    const drawRowBox = (y, h) => {
      doc.rect(colX.qty, y, tableWidth, h).stroke();
      doc.moveTo(colX.item, y).lineTo(colX.item, y + h).stroke();
      doc.moveTo(colX.desc, y).lineTo(colX.desc, y + h).stroke();
      doc.moveTo(colX.unit, y).lineTo(colX.unit, y + h).stroke();
      doc.moveTo(colX.amount, y).lineTo(colX.amount, y + h).stroke();
    };

    const drawTableHeader = () => {
      const headerH = 18;
      // If header can't fit, add page (only if needed)
      if (doc.y + headerH + 4 > pageBottomY()) addPage();

      const y = doc.y;
      doc.font("Helvetica-Bold").fontSize(9);
      drawRowBox(y, headerH);

      doc.text("QTY", colX.qty + 6, y + 4, { width: columnWidths.qty - 12 });
      doc.text("ITEM", colX.item + 6, y + 4, { width: columnWidths.item - 12 });
      doc.text("DESCRIPTION", colX.desc + 6, y + 4, { width: columnWidths.desc - 12 });
      doc.text("UNIT", colX.unit + 6, y + 4, { width: columnWidths.unit - 12, align: "right" });
      doc.text("AMOUNT", colX.amount + 6, y + 4, {
        width: columnWidths.amount - 12,
        align: "right",
      });

      doc.font("Helvetica").fontSize(9);
      doc.y = y + headerH + 2; // ✅ tight spacing after header
    };

    if (!items.length) {
      doc.font("Helvetica").fontSize(10).text("No items listed.");
      doc.moveDown(0.4);
    } else {
      drawTableHeader();

      for (const item of items) {
        const quantity = Number.isNaN(Number(item?.quantity)) ? 1 : Number(item.quantity);
        const unitPrice = Number.isNaN(Number(item?.unitPrice)) ? 0 : Number(item.unitPrice);
        const amount = Number.isNaN(Number(item?.amount))
          ? quantity * unitPrice
          : Number(item.amount);

        subtotal += amount;

        const name = item?.name ?? "";
        const desc = item?.description ?? "";

        doc.font("Helvetica").fontSize(9);
        const nameHeight = doc.heightOfString(name, { width: columnWidths.item - 12 });
        const descHeight = doc.heightOfString(desc, { width: columnWidths.desc - 12 });

        // ✅ tight row sizing
        const rowH = Math.max(16, Math.max(nameHeight, descHeight) + 6);

        // Page break ONLY if the next row doesn't fit
        if (doc.y + rowH + 2 > pageBottomY()) {
          addPage();
          drawTableHeader();
        }

        const y = doc.y;
        drawRowBox(y, rowH);

        doc.text(String(quantity), colX.qty + 6, y + 3, { width: columnWidths.qty - 12 });
        doc.text(name, colX.item + 6, y + 3, { width: columnWidths.item - 12 });
        doc.text(desc, colX.desc + 6, y + 3, { width: columnWidths.desc - 12 });

        doc.text(`$${unitPrice.toFixed(2)}`, colX.unit + 6, y + 3, {
          width: columnWidths.unit - 12,
          align: "right",
        });
        doc.text(`$${amount.toFixed(2)}`, colX.amount + 6, y + 3, {
          width: columnWidths.amount - 12,
          align: "right",
        });

        doc.y = y + rowH + 2; // ✅ minimal gap between line items
      }

      doc.moveDown(0.2);
    }

    // ------------------------------------------------------------
    // Totals + Footer (measure first, then only add page if needed)
    // ------------------------------------------------------------
    const totalAmount = Number(q.total_amount || subtotal);

    let payments = q.payments || [];

if (typeof payments === "string") {
  try {
    payments = JSON.parse(payments);
  } catch {
    payments = [];
  }
}

    const amountPaid = Number(q.amount_paid || 0);
    const remaining = Math.max(Number(q.balance_due ?? totalAmount - amountPaid), 0);

    // --- Footer sizing (so we don't force page 2 unless needed) ---
    const labelX = 390;
    const valueWidth = 160;

    // Terms box measure
    const termsTitle = "TERMS & POLICIES";
    const termsText = termsLines.map((l) => `• ${l}`).join("\n");

    const boxPadding = 8;
    const radius = 8;

    doc.font("Helvetica-Bold").fontSize(9);
    const termsTitleH = doc.heightOfString(termsTitle, { width: contentW - boxPadding * 2 });

    doc.font("Helvetica").fontSize(8);
    const termsTextH = doc.heightOfString(termsText, {
      width: contentW - boxPadding * 2,
      lineGap: 2,
    });

    const termsBoxH = boxPadding + termsTitleH + 6 + termsTextH + boxPadding;

    const payBoxH = 52;
    const closingH = 24;
    const totalsH = 60;

    const neededForTotalsAndFooter =
      6 + totalsH + 10 + termsBoxH + 10 + payBoxH + 10 + closingH + 6;

    // If totals + footer won’t fit, THEN we add a new page
    if (doc.y + neededForTotalsAndFooter > pageBottomY()) {
      addPage();
    }

    // ------------------------------------------------------------
    // Totals
    // ------------------------------------------------------------
    const writeLine = (label, value, bold = false) => {
      doc
        .font(bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(10)
        .text(`${label}: $${value}`, labelX, doc.y, { width: valueWidth, align: "right" });
    };

    doc.moveDown(0.35);
    writeLine("Total", totalAmount.toFixed(2), true);
    writeLine("Amount Paid", amountPaid.toFixed(2), true);
    writeLine("Balance Due", remaining.toFixed(2), true);

    if (remaining <= 0) {
      doc.font("Helvetica-Bold").fontSize(10).text("PAID IN FULL", labelX, doc.y, {
        width: valueWidth,
        align: "right",
      });
    }

    doc.moveDown(0.6);

    // ------------------------------------------------------------
    // Terms box (styled)
    // ------------------------------------------------------------
    const termsY = doc.y;
    doc.roundedRect(left, termsY, contentW, termsBoxH, radius).stroke();

    doc.font("Helvetica-Bold").fontSize(9).text(termsTitle, left + boxPadding, termsY + boxPadding, {
      width: contentW - boxPadding * 2,
    });

    doc.font("Helvetica").fontSize(8).text(termsText, left + boxPadding, termsY + boxPadding + termsTitleH + 6, {
      width: contentW - boxPadding * 2,
      lineGap: 2,
    });

    doc.y = termsY + termsBoxH + 10;

    // ------------------------------------------------------------
    // Payment options box (3 columns, styled)
    // ------------------------------------------------------------
    const payTitle = "PAYMENT OPTIONS";
    const payItems = [
      { title: "Square", body: "Reply to this email to accept the quote" },
      { title: "Zelle", body: "readybarpay@gmail.com" },
    ];

    const colGap = 10;
    const colW = (contentW - colGap * 2 - boxPadding * 2) / 3;

    const payY = doc.y;
    doc.roundedRect(left, payY, contentW, payBoxH, radius).stroke();

    doc.font("Helvetica-Bold").fontSize(9).text(payTitle, left + boxPadding, payY + 8, {
      width: contentW - boxPadding * 2,
    });

    doc.font("Helvetica").fontSize(8);
    payItems.forEach((p, i) => {
      const x = left + boxPadding + i * (colW + colGap);
      doc.font("Helvetica-Bold").text(p.title, x, payY + 24, { width: colW });
      doc.font("Helvetica").text(p.body, x, payY + 36, { width: colW });
    });

    doc.y = payY + payBoxH + 10;

    // ------------------------------------------------------------
    // Closing
    // ------------------------------------------------------------
    doc.font("Helvetica-Bold").fontSize(10).text("Thank you for your business!", { align: "right" });
    doc.font("Helvetica").fontSize(9).text("Ready Bartending LLC.", { align: "right" });

    doc.end();
  });


const generateQuotePDF = (quote) =>
  new Promise((resolve, reject) => {
    const q = normalizeQuote(quote);
    const awaitingAvailability = /^AQ-\d+$/.test(String(q.quoteNumber)) && Number(q.amount_paid || 0) <= 0;
    const doc = new PDFDocument({
      size: "LETTER",
      margin: 42,
      info: {
        Title: `Ready Bartending Quote ${q.quoteNumber || ""}`,
        Author: "Ready Bartending LLC.",
      },
    });
    const buffers = [];
    doc.on("data", buffers.push.bind(buffers));
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);

    const left = 42;
    const right = doc.page.width - 42;
    const contentWidth = right - left;
    const pageBottom = () => doc.page.height - 42;
    const colors = {
      burgundy: "#760015",
      dark: "#51000E",
      gold: "#D5A64A",
      ink: "#241F20",
      muted: "#766B6E",
      blush: "#FAF3F5",
      line: "#E8DADD",
      green: "#22734C",
      white: "#FFFFFF",
    };
    const money = (value) => `$${(Number(value) || 0).toFixed(2)}`;
    const showDate = (value) => (value ? formatDate(value) : "To be confirmed");
    const showTime = (value) => (value ? formatTime(value) : "To be confirmed");

    const drawFooter = () => {
      doc.font("Helvetica").fontSize(7.5).fillColor(colors.muted).text(
        "READY BARTENDING LLC.  |  1030 NW 200th Terrace, Miami, FL 33169",
        left,
        pageBottom() - 16,
        { width: contentWidth, align: "center", lineBreak: false }
      );
    };

    const drawContinuationHeader = () => {
      doc.rect(0, 0, doc.page.width, 54).fill(colors.dark);
      doc.font("Helvetica-Bold").fontSize(13).fillColor(colors.white)
        .text("READY BARTENDING", left, 19, { lineBreak: false });
      doc.font("Helvetica").fontSize(8).fillColor("#E7BCC5").text(
        `QUOTE #${q.quoteNumber || "N/A"}  |  CONTINUED`,
        right - 190,
        21,
        { width: 190, align: "right", lineBreak: false }
      );
      doc.y = 76;
    };

    const addPage = () => {
      drawFooter();
      doc.addPage();
      drawContinuationHeader();
    };

    const ensureSpace = (height) => {
      if (doc.y + height > pageBottom() - 18) addPage();
    };

    const sectionTitle = (title) => {
      ensureSpace(30);
      const y = doc.y;
      doc.rect(left, y + 3, 4, 14).fill(colors.gold);
      doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.burgundy)
        .text(title.toUpperCase(), left + 12, y + 4, { characterSpacing: 1.1 });
      doc.y = y + 27;
    };

    // Branded header
    doc.rect(0, 0, doc.page.width, 132).fill(colors.dark);
    doc.rect(0, 126, doc.page.width, 6).fill(colors.gold);
    doc.font("Helvetica-Bold").fontSize(20).fillColor(colors.white)
      .text("READY BARTENDING", left, 33, { characterSpacing: 1.4, lineBreak: false });
    doc.font("Helvetica").fontSize(8).fillColor("#E7BCC5").text(
      "PROFESSIONAL SERVICE. MEMORABLE EXPERIENCES.",
      left,
      61,
      { characterSpacing: 1.25, lineBreak: false }
    );
    doc.font("Helvetica-Bold").fontSize(25).fillColor(colors.white)
      .text("QUOTE", right - 190, 31, { width: 190, align: "right", lineBreak: false });
    doc.font("Helvetica").fontSize(9).fillColor("#F1DCE1")
      .text(`#${q.quoteNumber || "N/A"}`, right - 190, 65, {
        width: 190,
        align: "right",
        lineBreak: false,
      });
    doc.font("Helvetica").fontSize(8.5).fillColor("#E7BCC5")
      .text("Ready Bartending LLC.  |  Miami, Florida", left, 98, { lineBreak: false });
    doc.y = 157;

    // Client and event cards
    const cardGap = 14;
    const cardWidth = (contentWidth - cardGap) / 2;
    const cardY = doc.y;
    const cardHeight = 116;
    doc.roundedRect(left, cardY, cardWidth, cardHeight, 8)
      .fillAndStroke(colors.blush, colors.line);
    doc.roundedRect(left + cardWidth + cardGap, cardY, cardWidth, cardHeight, 8)
      .fillAndStroke(colors.white, colors.line);

    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.burgundy)
      .text("PREPARED FOR", left + 16, cardY + 15, { characterSpacing: 1 });
    doc.font("Helvetica-Bold").fontSize(13).fillColor(colors.ink)
      .text(q.clientName || "Client", left + 16, cardY + 34, { width: cardWidth - 32 });
    doc.font("Helvetica").fontSize(8.5).fillColor(colors.muted)
      .text(q.clientEmail || "", left + 16, cardY + 56, { width: cardWidth - 32 });
    doc.text(q.clientPhone || "", left + 16, cardY + 72, { width: cardWidth - 32 });
    if (q.entity_type === "business" && q.bill_to_organization) {
      doc.text(q.bill_to_organization, left + 16, cardY + 88, { width: cardWidth - 32 });
    }

    const eventX = left + cardWidth + cardGap + 16;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.burgundy)
      .text("EVENT DETAILS", eventX, cardY + 15, { characterSpacing: 1 });
    doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.ink)
      .text(showDate(q.eventDate), eventX, cardY + 34, { width: cardWidth - 32 });
    doc.font("Helvetica").fontSize(8.5).fillColor(colors.muted)
      .text(showTime(q.eventTime), eventX, cardY + 52, { width: cardWidth - 32 });
    doc.text(q.location || "Location to be confirmed", eventX, cardY + 70, {
      width: cardWidth - 32,
      height: 32,
      ellipsis: true,
    });
    doc.y = cardY + cardHeight + 17;
    doc.font("Helvetica").fontSize(8).fillColor(colors.muted)
      .text(`QUOTE DATE  ${showDate(q.quoteDate)}`, left, doc.y, {
        width: contentWidth,
        align: "right",
        characterSpacing: 0.45,
      });
    doc.y += 20;

    // Services table
    sectionTitle("Services & Pricing");
    const widths = { quantity: 45, service: 145, description: 265 };
    widths.amount = contentWidth - widths.quantity - widths.service - widths.description;
    const columns = {
      quantity: left,
      service: left + widths.quantity,
      description: left + widths.quantity + widths.service,
      amount: left + widths.quantity + widths.service + widths.description,
    };
    const drawTableHeader = () => {
      ensureSpace(29);
      const y = doc.y;
      doc.roundedRect(left, y, contentWidth, 27, 5).fill(colors.burgundy);
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor(colors.white);
      doc.text("QTY", columns.quantity + 9, y + 9, { width: widths.quantity - 18 });
      doc.text("SERVICE", columns.service + 9, y + 9, { width: widths.service - 18 });
      doc.text("DESCRIPTION", columns.description + 9, y + 9, { width: widths.description - 18 });
      doc.text("AMOUNT", columns.amount + 6, y + 9, { width: widths.amount - 15, align: "right" });
      doc.y = y + 27;
    };

    const items = Array.isArray(q.items) ? q.items : [];
    let subtotal = 0;
    if (!items.length) {
      doc.roundedRect(left, doc.y, contentWidth, 42, 5).fillAndStroke(colors.blush, colors.line);
      doc.font("Helvetica").fontSize(9).fillColor(colors.muted)
        .text("No services listed.", left + 14, doc.y + 15);
      doc.y += 50;
    } else {
      drawTableHeader();
      items.forEach((item, index) => {
        const quantity = Number.isNaN(Number(item?.quantity)) ? 1 : Number(item.quantity);
        const unitPrice = Number.isNaN(Number(item?.unitPrice)) ? 0 : Number(item.unitPrice);
        const amount = Number.isNaN(Number(item?.amount)) ? quantity * unitPrice : Number(item.amount);
        subtotal += amount;
        const name = item?.name ?? "";
        const description = item?.description ?? "";
        doc.font("Helvetica").fontSize(8.5);
        const nameHeight = doc.heightOfString(name, { width: widths.service - 18 });
        const descriptionHeight = doc.heightOfString(description, { width: widths.description - 18 });
        const rowHeight = Math.max(34, Math.max(nameHeight, descriptionHeight) + 18);
        if (doc.y + rowHeight > pageBottom() - 18) {
          addPage();
          sectionTitle("Services & Pricing (continued)");
          drawTableHeader();
        }
        const y = doc.y;
        doc.rect(left, y, contentWidth, rowHeight).fill(index % 2 ? colors.blush : colors.white);
        doc.moveTo(left, y + rowHeight).lineTo(right, y + rowHeight)
          .lineWidth(0.6).stroke(colors.line);
        doc.font("Helvetica").fontSize(8.5).fillColor(colors.ink)
          .text(String(quantity), columns.quantity + 9, y + 11, { width: widths.quantity - 18 });
        doc.font("Helvetica-Bold").text(name || "Service", columns.service + 9, y + 11, {
          width: widths.service - 18,
        });
        doc.font("Helvetica").fillColor(colors.muted)
          .text(description, columns.description + 9, y + 11, { width: widths.description - 18 });
        doc.font("Helvetica-Bold").fillColor(colors.ink)
          .text(money(amount), columns.amount + 6, y + 11, {
            width: widths.amount - 15,
            align: "right",
          });
        doc.y = y + rowHeight;
      });
      doc.y += 8;
    }

    // Totals
    const totalAmount = Number(q.total_amount || subtotal);
    const amountPaid = Number(q.amount_paid || 0);
    const remaining = Math.max(Number(q.balance_due ?? totalAmount - amountPaid), 0);
    ensureSpace(105);
    const totalsWidth = 250;
    const totalsX = right - totalsWidth;
    const totalsY = doc.y + 4;
    doc.roundedRect(totalsX, totalsY, totalsWidth, 94, 8)
      .fillAndStroke(colors.blush, colors.line);
    const totalLine = (label, value, y, strong = false, color = colors.ink) => {
      doc.font(strong ? "Helvetica-Bold" : "Helvetica").fontSize(strong ? 10 : 8.5)
        .fillColor(strong ? color : colors.muted).text(label, totalsX + 16, y, { width: 105 });
      doc.font("Helvetica-Bold").fontSize(strong ? 12 : 9.5).fillColor(color)
        .text(value, totalsX + 121, y, { width: 113, align: "right" });
    };
    totalLine("QUOTE TOTAL", money(totalAmount), totalsY + 15);
    totalLine("AMOUNT PAID", money(amountPaid), totalsY + 37);
    doc.moveTo(totalsX + 16, totalsY + 58).lineTo(totalsX + totalsWidth - 16, totalsY + 58)
      .lineWidth(0.8).stroke(colors.line);
    totalLine(
      remaining <= 0 ? "PAYMENT STATUS" : awaitingAvailability ? "IF BOOKED" : "BALANCE DUE",
      remaining <= 0 ? "PAID IN FULL" : money(remaining),
      totalsY + 69,
      true,
      remaining <= 0 ? colors.green : colors.burgundy
    );
    doc.y = totalsY + 112;

    // Terms and payment details
    const terms = [
      ...(awaitingAvailability ? ["This automated quote is subject to Ready Bartending confirming availability, event details and any applicable special fees. This quote does not hold your date. Please wait for our confirmation before making payment."] : []),
      "Quotes are valid for 7 days unless otherwise stated.",
      "Deposit to secure date: 25% of total (minimum $100). Deposit is non-refundable unless invoice states otherwise.",
      "Remaining balance is due no later than 7 days before the event start time, unless paid in full.",
      "Overtime includes a 30-minute grace period; additional time is billed at $100/hr, prorated.",
      "Travel, parking, and special location fees apply only when listed on the quote or invoice.",
      "One courtesy reschedule is available with at least 72 hours notice, subject to availability.",
      "Cancellations within 72 hours may incur charges based on staffing or preparation completed.",
      "Client is responsible for alcohol and legal compliance unless alcohol service is explicitly included.",
    ];
    doc.font("Helvetica").fontSize(7.7);
    const termsText = terms.map((term) => `•  ${term}`).join("\n");
    const termsHeight = doc.heightOfString(termsText, { width: contentWidth - 28, lineGap: 2.5 }) + 26;
    ensureSpace(termsHeight + 108);
    sectionTitle("Terms & Policies");
    const termsY = doc.y;
    doc.roundedRect(left, termsY, contentWidth, termsHeight, 8)
      .fillAndStroke("#FCFAFA", colors.line);
    doc.font("Helvetica").fontSize(7.7).fillColor(colors.muted)
      .text(termsText, left + 14, termsY + 13, { width: contentWidth - 28, lineGap: 2.5 });
    doc.y = termsY + termsHeight + 12;

    ensureSpace(68);
    const paymentY = doc.y;
    doc.roundedRect(left, paymentY, contentWidth, 56, 8).fill(colors.dark);
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.gold)
      .text("PAYMENT OPTIONS", left + 16, paymentY + 12, { characterSpacing: 1 });
    if (awaitingAvailability) {
      doc.font("Helvetica-Bold").fontSize(9).fillColor(colors.white)
        .text("Reply to your email so Ready can confirm availability before payment.", left + 16, paymentY + 30, {width: contentWidth - 32});
    } else {
      doc.font("Helvetica-Bold").fontSize(9).fillColor(colors.white)
        .text("Square", left + 16, paymentY + 30);
      doc.font("Helvetica").fontSize(8).fillColor("#E7DDE0")
        .text("Reply to your quote email to accept", left + 62, paymentY + 30);
      doc.font("Helvetica-Bold").fontSize(9).fillColor(colors.white)
        .text("Zelle", left + 300, paymentY + 30);
      doc.font("Helvetica").fontSize(8).fillColor("#E7DDE0")
        .text("readybarpay@gmail.com", left + 342, paymentY + 30);
    }
    doc.y = paymentY + 70;
    doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.burgundy)
      .text("Thank you for choosing Ready Bartending.", left, doc.y, {
        width: contentWidth,
        align: "right",
      });
    drawFooter();
    doc.end();
  });

const escapeEmailHtml = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const formatQuoteCurrency = (value) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(Number(value) || 0);

const buildQuoteEmailHtml = (quote) => {
  const q = normalizeQuote(quote);
  const total = Number(q.total_amount || 0);
  const amountPaid = Number(q.amount_paid || 0);
  const balanceDue = Math.max(Number(q.balance_due ?? total - amountPaid), 0);
  const isPaid = balanceDue <= 0;
  const awaitingAvailability = /^AQ-\d+$/.test(String(q.quoteNumber)) && amountPaid <= 0;

  const quoteNumber = escapeEmailHtml(q.quoteNumber || "N/A");
  const clientName = escapeEmailHtml(q.clientName || "there");
  const eventDate = escapeEmailHtml(formatDate(q.eventDate));
  const eventTime = escapeEmailHtml(formatTime(q.eventTime));
  const location = escapeEmailHtml(q.location || "To be confirmed");
  const quoteDate = escapeEmailHtml(formatDate(q.quoteDate));

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f4f1f2;font-family:Arial,Helvetica,sans-serif;color:#241f20;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Quote ${quoteNumber} from Ready Bartending is attached.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f4f1f2;">
      <tr>
        <td align="center" style="padding:28px 12px;">
          <table role="presentation" width="620" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:620px;background:#ffffff;border:1px solid #e7dadd;border-radius:16px;overflow:hidden;box-shadow:0 10px 30px rgba(54,16,25,.08);">
            <tr>
              <td style="padding:32px 34px;background:#760015;background:linear-gradient(135deg,#5d0716,#8b0018);color:#ffffff;">
                <div style="font-size:12px;font-weight:bold;letter-spacing:1.8px;text-transform:uppercase;color:#e7bcc5;">Ready Bartending LLC.</div>
                <h1 style="margin:8px 0 6px;font-size:28px;line-height:1.15;color:#ffffff;">Your quote is ready</h1>
                <div style="font-size:14px;line-height:1.5;color:#f4dfe3;">Quote #${quoteNumber} &nbsp;&bull;&nbsp; ${quoteDate}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:30px 34px 12px;">
                <p style="margin:0 0 10px;font-size:17px;line-height:1.55;">Hi ${clientName},</p>
                <p style="margin:0;color:#665b5e;font-size:15px;line-height:1.65;">Thank you for considering Ready Bartending. We prepared the attached quote for your event. Here is a quick summary for easy reference.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 34px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border:1px solid #eadfe1;border-radius:12px;background:#fdfafb;">
                  <tr>
                    <td style="padding:18px 20px;border-bottom:1px solid #eadfe1;">
                      <div style="margin-bottom:5px;color:#8b0018;font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">Event date</div>
                      <div style="font-size:15px;font-weight:bold;line-height:1.45;">${eventDate}${eventTime !== "N/A" ? ` at ${eventTime}` : ""}</div>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:18px 20px;">
                      <div style="margin-bottom:5px;color:#8b0018;font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;">Location</div>
                      <div style="font-size:15px;line-height:1.45;">${location}</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 34px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;background:#faf3f5;border:1px solid #ead5da;border-radius:12px;">
                  <tr>
                    <td style="padding:16px 18px;color:#6f6265;font-size:13px;">Quote total</td>
                    <td align="right" style="padding:16px 18px;font-size:16px;font-weight:bold;">${formatQuoteCurrency(total)}</td>
                  </tr>
                  <tr>
                    <td style="padding:0 18px 16px;color:#6f6265;font-size:13px;">Amount paid</td>
                    <td align="right" style="padding:0 18px 16px;font-size:15px;font-weight:bold;">${formatQuoteCurrency(amountPaid)}</td>
                  </tr>
                  <tr>
                    <td style="padding:15px 18px;border-top:1px solid #e3cdd2;color:#760015;font-size:14px;font-weight:bold;">${isPaid ? "Payment status" : awaitingAvailability ? "If booked" : "Balance due"}</td>
                    <td align="right" style="padding:15px 18px;border-top:1px solid #e3cdd2;color:${isPaid ? "#22734c" : "#760015"};font-size:19px;font-weight:bold;">${isPaid ? "PAID IN FULL" : formatQuoteCurrency(balanceDue)}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 34px 30px;">
                <div style="padding:18px 20px;border-left:4px solid #d5a64a;background:#fff9ec;border-radius:8px;color:#574b3b;font-size:14px;line-height:1.6;"><strong style="color:#342a20;">Your detailed quote is attached as a PDF.</strong><br>${awaitingAvailability ? "This quote is subject to availability and event details. It does not reserve your date. Reply to confirm availability and receive payment instructions before paying." : "Reply to this email with any questions or when you are ready to move forward."}</div>
                <p style="margin:24px 0 0;font-size:15px;line-height:1.6;">We look forward to helping make your event exceptional.</p>
                <p style="margin:12px 0 0;font-size:15px;line-height:1.6;"><strong>Ready Bartending LLC.</strong><br><span style="color:#776b6e;">Professional service. Memorable experiences.</span></p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:18px 24px;background:#241f20;color:#cfc5c7;font-size:11px;line-height:1.6;">1030 NW 200th Terrace, Miami, FL 33169</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const sendQuoteEmail = async (recipientEmail, quote) => {
  const transporter = getTransporter("PAY");
  const q = normalizeQuote(quote);
  const awaitingAvailability = /^AQ-\d+$/.test(String(q.quoteNumber)) && Number(q.amount_paid || 0) <= 0;

  const pdfBuffer = await generateQuotePDF(q);

  const mailOptions = {
    from: process.env.PAY_EMAIL,
    to: recipientEmail,
    ...(awaitingAvailability && process.env.EMAIL_USER ? {replyTo:process.env.EMAIL_USER} : {}),
    subject: `Your Ready Bartending Quote #${q.quoteNumber || "RB"}`,
    text: `Hi ${q.clientName || "there"},\n\nYour Ready Bartending quote #${q.quoteNumber || "N/A"} is attached as a PDF.\n\nTotal: ${formatQuoteCurrency(q.total_amount)}\nAmount paid: ${formatQuoteCurrency(q.amount_paid)}\n${awaitingAvailability ? "If booked" : "Balance due"}: ${formatQuoteCurrency(q.balance_due)}\n\n${awaitingAvailability ? "This quote is subject to availability and event details. It does not reserve your date. Reply to confirm availability and receive payment instructions before paying." : "Reply to this email with any questions or when you are ready to move forward."}\n\nReady Bartending LLC.`,
    html: buildQuoteEmailHtml(q),
    attachments: [
      {
        filename: `Quote-${q.quoteNumber || q.quote_number || "RB"}.pdf`,
        content: pdfBuffer,
      },
    ],
  };

  await transporter.sendMail(mailOptions);
};

/* =========================================================
   Auth Emails: Reset + Registration (shared ADMIN transporter)
========================================================= */

const sendResetEmail = (email, resetLink) => {
  const transporter = getTransporter("ADMIN");

  const mailOptions = {
    from: `"Ready Portal" <${process.env.ADMIN_EMAIL}>`,
    to: email,
    subject: "Password Reset Request",
    html: `
      <h3>Password Reset</h3>
      <p>Click the link below to reset your password:</p>
      <a href="${resetLink}">${resetLink}</a>
    `,
  };

  transporter.sendMail(mailOptions, (error, info) => {
    if (error) console.error("Error sending reset email:", error);
    else console.log("Reset email sent:", info.response);
  });
};

const sendRegistrationEmail = (recipient, username, name) => {
  const transporter = getTransporter("ADMIN");

  const mailOptions = {
    from: `"Ready Portal" <${process.env.ADMIN_EMAIL}>`,
    to: recipient,
    subject: "Welcome to Our Platform!",
    html: `
      <p>Hello ${name},</p>
      <p>Welcome to our platform! Your account has been created successfully.</p>
      <p><strong>Username:</strong> ${username}</p>
      <p><strong>Email:</strong> ${recipient}</p>
      <p>Thank you for registering with us.</p>
      <p>Best regards,</p>
      <p>Your Team</p>
    `,
  };

  transporter.sendMail(mailOptions, (error, info) => {
    if (error) console.error("Error sending registration email:", error);
    else console.log("Registration email sent:", info.response);
  });
};

/* =========================================================
   Intake / Forms (EMAIL_USER transporter)
========================================================= */

const sendIntakeFormEmail = async (formData) => {
  const transporter = getTransporter("EMAIL_USER");
  const sender = `"Ready Bartending" <${process.env.EMAIL_USER}>`;

  const mailOptions = {
    from: sender,
    to: process.env.EMAIL_USER,
    replyTo: formData.email,
    subject: formData.autoQuoteResult?.status === 'Sent' ? "New Client Intake — Automatic Quote Sent" : "New Client Intake — Quote Review Needed",
    html: `
      <h3>New Client Intake Form Submission</h3>
      <p><strong>Quote status:</strong> ${escapeEmailHtml(formData.autoQuoteResult?.status || 'Review')} — ${escapeEmailHtml(formData.autoQuoteResult?.reason || 'Review this inquiry')}${formData.autoQuoteResult?.quoteNumber ? ' ('+escapeEmailHtml(formData.autoQuoteResult.quoteNumber)+')' : ''}</p> 
      <p><strong>Full Name:</strong> ${formData.fullName}</p>
      <p><strong>Email:</strong> ${formData.email}</p>
      <p><strong>Phone:</strong> ${formData.phone}</p>
      <p><strong>Date:</strong> ${formData.date}</p>
      <p><strong>Time:</strong> ${formatTime(formData.time)}</p>
      <p><strong>Entity Type:</strong> ${formData.entityType}</p>
      <p><strong>Business Name:</strong> ${formData.businessName || "N/A"}</p>
      <p><strong>First-Time Booking:</strong> ${formData.firstTimeBooking ? "Yes" : "No"}</p>
      <p><strong>Event Type:</strong> ${formData.eventType}</p>
      <p><strong>Age Range:</strong> ${formData.ageRange}</p>
      <p><strong>Event Name:</strong> ${formData.eventName}</p>
      <p><strong>Event Location:</strong> ${formData.eventLocation}</p>
      <p><strong>Gender Preference:</strong> ${
        formData.genderMatters ? formData.preferredGender : "No preference"
      }</p>
      <p><strong>Open Bar:</strong> ${formData.openBar ? "Yes" : "No"}</p>
      <p><strong>Facilities:</strong> ${formData.locationFeatures?.join(", ") || "None"}</p>
      <p><strong>Staff Attire:</strong> ${formData.staffAttire}</p>
      <p><strong>Event Duration:</strong> ${formData.eventDuration}</p>
      <p><strong>On-Site Parking:</strong> ${formData.onSiteParking ? "Yes" : "No"}</p>
      <p><strong>Local Parking:</strong> ${formData.localParking ? "Yes" : "No"}</p>
      <p><strong>Additional Prep Time:</strong> ${formData.additionalPrepTime ? "Yes" : "No"}</p>
      <p><strong>NDA Required:</strong> ${formData.ndaRequired ? "Yes" : "No"}</p>
      <p><strong>Food Catering:</strong> ${formData.foodCatering ? "Yes" : "No"}</p>
      <p><strong>Guest Count:</strong> ${formData.guestCount}</p>
      <p><strong>Home or Venue:</strong> ${formData.homeOrVenue}</p>
      <p><strong>Venue Name:</strong> ${formData.venueName || "N/A"}</p>
      <p><strong>Bartending License Required:</strong> ${
        formData.bartendingLicenseRequired ? "Yes" : "No"
      }</p>
      <p><strong>Insurance Required:</strong> ${formData.insuranceRequired ? "Yes" : "No"}</p>
      <p><strong>Liquor License Required:</strong> ${formData.liquorLicenseRequired ? "Yes" : "No"}</p>
      <p><strong>Indoors Event:</strong> ${formData.indoorsEvent ? "Yes" : "No"}</p>
      <p><strong>Budget:</strong> ${formData.budget}</p>
      <p><strong>Add-ons:</strong> ${formData.addons?.join(", ") || "None"}</p>
      <p><strong>How Heard:</strong> ${formData.howHeard}</p>
      <p><strong>Referral:</strong> ${formData.referral || "None"}</p>
      <p><strong>Referral Details:</strong> ${formData.referralDetails || "None"}</p>
      <p><strong>Additional Comments:</strong> ${formData.additionalComments || "None"}</p>
    `,
  };

  const yesNo = (value) => {
    if (value === true || String(value).toLowerCase() === "yes") return "Yes";
    if (value === false || String(value).toLowerCase() === "no") return "No";
    return value || "Not provided";
  };
  const answer = (value, fallback = "Not provided") =>
    escapeEmailHtml(value == null || value === "" ? fallback : value);
  const details = [
    ["Name", formData.fullName],
    ["Email", formData.email],
    ["Phone", formData.phone],
    ["Event date", formData.date ? formatDate(formData.date) : "Not provided"],
    ["Event time", formData.time ? formatTime(formData.time) : "Not provided"],
    ["Event type", formData.eventType],
    ["Event name", formData.eventName],
    ["Event location", formData.eventLocation],
    ["Entity type", formData.entityType],
    ["Business name", formData.businessName || "N/A"],
    ["First-time booking", yesNo(formData.firstTimeBooking)],
    ["Age range", formData.ageRange],
    ["Guest count", formData.guestCount],
    ["Event duration", formData.eventDuration],
    ["Home or venue", formData.homeOrVenue],
    ["Venue name", formData.venueName || "N/A"],
    ["Gender preference", yesNo(formData.genderMatters) === "Yes" ? formData.preferredGender : "No preference"],
    ["Open bar", yesNo(formData.openBar)],
    ["Location facilities", Array.isArray(formData.locationFeatures) ? formData.locationFeatures.join(", ") : "None"],
    ["Staff attire", formData.staffAttire],
    ["On-site parking", yesNo(formData.onSiteParking)],
    ["Local parking", yesNo(formData.localParking)],
    ["Additional prep time", yesNo(formData.additionalPrepTime)],
    ["NDA required", yesNo(formData.ndaRequired)],
    ["Food catering", yesNo(formData.foodCatering)],
    ["Bartending license required", yesNo(formData.bartendingLicenseRequired)],
    ["Insurance required", yesNo(formData.insuranceRequired)],
    ["Liquor license required", yesNo(formData.liquorLicenseRequired)],
    ["Indoor event", yesNo(formData.indoorsEvent)],
    ["Budget", formData.budget],
    ["Add-ons", Array.isArray(formData.addons) ? formData.addons.join(", ") : "None"],
    ["How you heard about us", formData.howHeard],
    ["Referral", formData.referral || "None"],
    ["Referral details", formData.referralDetails || "None"],
    ["Additional comments", formData.additionalComments || "None"],
  ];
  const detailRows = details.map(([label, value], index) => `
    <tr>
      <td style="padding:11px 13px;border-bottom:1px solid #eadfe1;background:${index % 2 ? "#fdfafb" : "#ffffff"};color:#766b6e;font-size:12px;font-weight:bold;vertical-align:top;width:34%;">${answer(label)}</td>
      <td style="padding:11px 13px;border-bottom:1px solid #eadfe1;background:${index % 2 ? "#fdfafb" : "#ffffff"};color:#241f20;font-size:13px;line-height:1.5;vertical-align:top;">${answer(value)}</td>
    </tr>`).join("");

  const clientMailOptions = {
    from: sender,
    to: String(formData.email || "").trim(),
    replyTo: process.env.EMAIL_USER,
    subject: "We Received Your Ready Bartending Inquiry",
    text: `Hi ${formData.fullName || "there"},\n\nWe received your Ready Bartending inquiry. A copy of your submission is included below for your records.\n\n${details.map(([label, value]) => `${label}: ${value || "Not provided"}`).join("\n")}\n\n${formData.autoQuoteResult?.status === 'Sent' ? 'Your standard quote was sent separately. Please wait for us to confirm availability before making payment.' : 'Our team will review your request and follow up with you.'}\n\nReady Bartending LLC.`,
    html: `<!doctype html>
      <html lang="en">
        <body style="margin:0;padding:0;background:#f4f1f2;font-family:Arial,Helvetica,sans-serif;color:#241f20;">
          <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your Ready Bartending inquiry was received successfully.</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f4f1f2;">
            <tr><td align="center" style="padding:28px 12px;">
              <table role="presentation" width="620" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:620px;background:#fff;border:1px solid #e7dadd;border-radius:16px;overflow:hidden;">
                <tr><td style="padding:30px 34px;background:#5d0716;color:#fff;">
                  <div style="font-size:11px;font-weight:bold;letter-spacing:1.7px;color:#e7bcc5;">READY BARTENDING LLC.</div>
                  <h1 style="margin:8px 0 5px;font-size:26px;line-height:1.2;color:#fff;">We received your inquiry</h1>
                  <div style="color:#f4dfe3;font-size:14px;">Your submission is safely in our hands.</div>
                </td></tr>
                <tr><td style="padding:28px 34px 12px;">
                  <p style="margin:0 0 10px;font-size:17px;">Hi ${answer(formData.fullName, "there")},</p>
                  <p style="margin:0;color:#665b5e;font-size:14px;line-height:1.65;">Thank you for contacting Ready Bartending. ${formData.autoQuoteResult?.status === 'Sent' ? 'Your standard quote was sent separately. Please wait for us to confirm availability before making payment.' : 'Our team will review your event details and follow up with you.'} Below is a copy of what you submitted for your records.</p>
                </td></tr>
                <tr><td style="padding:12px 34px 22px;">
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border:1px solid #eadfe1;border-radius:10px;overflow:hidden;border-collapse:separate;border-spacing:0;">${detailRows}</table>
                </td></tr>
                <tr><td style="padding:0 34px 30px;">
                  <div style="padding:16px 18px;border-left:4px solid #d5a64a;background:#fff9ec;border-radius:8px;color:#574b3b;font-size:13px;line-height:1.6;"><strong>Need to correct something?</strong><br>Reply directly to this email and let us know.</div>
                </td></tr>
                <tr><td align="center" style="padding:17px 24px;background:#241f20;color:#cfc5c7;font-size:11px;">1030 NW 200th Terrace, Miami, FL 33169</td></tr>
              </table>
            </td></tr>
          </table>
        </body>
      </html>`,
  };

  const [adminResult, clientResult] = await Promise.allSettled([
    transporter.sendMail(mailOptions),
    transporter.sendMail(clientMailOptions),
  ]);

  if (adminResult.status === "fulfilled") {
    console.log(`Intake admin email sent: ${adminResult.value.response}`);
  } else {
    console.error(`Error sending intake admin email: ${adminResult.reason?.message || adminResult.reason}`);
  }

  if (clientResult.status === "fulfilled") {
    console.log(`Intake client confirmation sent: ${clientResult.value.response}`);
  } else {
    console.error(`Error sending intake client confirmation: ${clientResult.reason?.message || clientResult.reason}`);
  }
};

const sendCraftsFormEmail = async (formData) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.ADMIN_EMAIL,
    to: process.env.EMAIL_USER,
    subject: "New Crafts and Cocktails Form Submission",
    html: `
      <h3>New Crafts and Cocktails Form Submission</h3>
      <p><strong>Full Name:</strong> ${formData.fullName}</p>
      <p><strong>Email:</strong> ${formData.email}</p>
      <p><strong>Phone:</strong> ${formData.phone}</p>
      <p><strong>Guest Count:</strong> ${formData.guestCount}</p>
      <p><strong>Order Total:</strong> $${Number(formData.calculatedOrderTotal || 0).toFixed(2)}</p>
      <p><strong>Payment status:</strong> Inquiry only — no payment verified.</p>
      <p><strong>Payment preference:</strong> ${formData.depositOnly ? `Deposit of $${Number(formData.depositAmount || 0).toFixed(2)} (remaining $${Math.max(0, Number(formData.calculatedOrderTotal || 0) - Number(formData.depositAmount || 0)).toFixed(2)})` : 'Full payment selected'}</p>
      <p><strong>Guest Contacts:</strong> ${Array.isArray(formData.guestDetails) && formData.guestDetails.length ? formData.guestDetails.map((g, i) => `Guest ${i + 2}: ${[g.fullName, g.email, g.phone].filter(Boolean).join(' | ')}`).join('<br>') : 'None provided'}</p>
      <p><strong>Add-ons:</strong> ${
        Array.isArray(formData.addons)
          ? formData.addons
              .map((a) =>
                typeof a === "string"
                  ? a
                  : `${a.name} (x${a.quantity || 1} @ $${a.price || 0})`
              )
              .join(", ")
          : "None"
      }</p>
      <p><strong>How Heard:</strong> ${formData.howHeard}</p>
      <p><strong>Referral:</strong> ${formData.referral || "None"}</p>
      <p><strong>Referral Details:</strong> ${formData.referralDetails || "None"}</p>
      <p><strong>Additional Comments:</strong> ${formData.additionalComments || "None"}</p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Crafts form email sent: ${info.response}`);
  } catch (error) {
    console.error(`Error sending crafts form email: ${error.message}`);
  }
};

const sendMixNSipFormEmail = async (formData) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.ADMIN_EMAIL,
    to: process.env.EMAIL_USER,
    subject: "New Mix N Sip Form Submission",
    html: `
      <h3>New Mix N Sip Form Submission</h3>
      <p><strong>Full Name:</strong> ${formData.fullName}</p>
      <p><strong>Email:</strong> ${formData.email}</p>
      <p><strong>Phone:</strong> ${formData.phone}</p>
      <p><strong>Guest Count:</strong> ${formData.guestCount}</p>
      <p><strong>Order Total:</strong> $${Number(formData.calculatedOrderTotal || 0).toFixed(2)}</p>
      <p><strong>Payment status:</strong> Inquiry only — no payment verified.</p>
      <p><strong>Payment preference:</strong> ${formData.depositOnly ? `Deposit of $${Number(formData.depositAmount || 0).toFixed(2)} (remaining $${Math.max(0, Number(formData.calculatedOrderTotal || 0) - Number(formData.depositAmount || 0)).toFixed(2)})` : 'Full payment selected'}</p>
      <p><strong>Guest Contacts:</strong> ${Array.isArray(formData.guestDetails) && formData.guestDetails.length ? formData.guestDetails.map((g, i) => `Guest ${i + 2}: ${[g.fullName, g.email, g.phone].filter(Boolean).join(' | ')}`).join('<br>') : 'None provided'}</p>
      <p><strong>Add-ons:</strong> ${
        Array.isArray(formData.addons)
          ? formData.addons
              .map((a) =>
                typeof a === "string"
                  ? a
                  : `${a.name} (x${a.quantity || 1} @ $${a.price || 0})`
              )
              .join(", ")
          : "None"
      }</p>
      <p><strong>How Heard:</strong> ${formData.howHeard}</p>
      <p><strong>Referral:</strong> ${formData.referral || "None"}</p>
      <p><strong>Referral Details:</strong> ${formData.referralDetails || "None"}</p>
      <p><strong>Additional Comments:</strong> ${formData.additionalComments || "None"}</p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Mix N Sip form email sent: ${info.response}`);
  } catch (error) {
    console.error(`Error sending Mix N Sip form email: ${error.message}`);
  }
};

const sendBartendingInquiryEmail = async (formData) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: formData.email,
    subject: `Bartending Course Inquiry - ${formData.setSchedule}`,
    html: `
      <h3>Bartending Course Inquiry</h3>
      <p><strong>Full Name:</strong> ${formData.fullName}</p>
      <p><strong>Email:</strong> ${formData.email}</p>
      <p><strong>Phone:</strong> ${formData.phone}</p>
      <p><strong>Are you at least 18 years old?:</strong> ${formData.isAdult}</p>
      <p><strong>Do you have any experience?:</strong> ${formData.experience}</p>
      <p><strong>Which upcoming class would you like to enroll? (All classes are Saturdays 11AM-2:00PM):</strong> ${formData.setSchedule}</p>
      <p><strong>Referral:</strong> ${formData.referral}</p>
      <p><strong>Referral Details:</strong> ${formData.referralDetails || "None"}</p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Course form email sent: ${info.response}`);
  } catch (error) {
    console.error(`Error sending course form email: ${error.message}`);
  }
};

const sendBartendingClassesEmail = async (formData) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.ADMIN_EMAIL,
    to: process.env.EMAIL_USER,
    subject: "Bartending Classes Inquiry",
    html: `
      <h3>Bartending Classes Inquiry</h3>
      <p><strong>Requested appointment (Eastern):</strong> ${formData.preferredDate || 'Not selected'} ${formData.preferredTime || ''}</p>
      <p><strong>Full Name:</strong> ${formData.fullName}</p>
      <p><strong>Email:</strong> ${formData.email}</p>
      <p><strong>Phone:</strong> ${formData.phone}</p>
      <p><strong>Are you at least 18 years old?:</strong> ${formData.isAdult}</p>
      <p><strong>Do you have any experience?:</strong> ${formData.experience}</p>
      <p><strong>How many classes do you want to book?:</strong> ${formData.classCount}</p>
      <p><strong>Referral:</strong> ${formData.referral}</p>
      <p><strong>Referral Details:</strong> ${formData.referralDetails || "None"}</p>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Bar Class form email sent: ${info.response}`);
  } catch (error) {
    console.error(`Error sending bar class form email: ${error.message}`);
  }
};

const sendPaymentEmail = async (email, link) => {
  const transporter = getTransporter("EMAIL_USER");

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: "Payment Link",
    html: `<p>Please complete your payment using the following link:</p><a href="${link}" target="_blank">${link}</a>`,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log(`Payment link sent to ${email}`);
  } catch (error) {
    console.error(`Error sending payment link to ${email}:`, error.message);
  }
};

/* =========================================================
   Appointments (EMAIL_USER transporter)
========================================================= */

const sendAppointmentEmail = async ({
  title,
  email,
  full_name,
  date,
  time,
  end_time,
  description,
  preferencesLink,
  bookingLink,
}) => {
  const transporter = getTransporter("EMAIL_USER");
  const schedulingEmail = "readybartending.schedule@gmail.com";
  const privateLinks = [
    bookingLink && `<p><a href="${bookingLink}">View my booking</a></p>`,
    preferencesLink && `<p><a href="${preferencesLink}">Confirm your booking communication choices</a></p>`,
  ].filter(Boolean).join('');

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: privateLinks ? email : [email, schedulingEmail],
    subject: `Appointment Confirmation: ${title}`,
    html: `
      <p>Hello ${full_name},</p>
      <p>Your appointment has been scheduled. If you need to cancel or reschedule, please reply to this email.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li><strong>Title:</strong> ${title}</li>
        <li><strong>Date:</strong> ${formatDate(date)}</li>
        <li><strong>Time:</strong> ${formatTime(time)} - ${end_time ? formatTime(end_time) : "TBD"}</li>
        <li><strong>Description:</strong> ${description || "No additional details"}</li>
      </ul>

      ${appointmentMeetingHtml(title)}

      ${privateLinks}

      <p>Thank you!</p>
      <p>Best regards,<br>Your Team</p>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    if (privateLinks && email.toLowerCase() !== schedulingEmail) {
      await transporter.sendMail({ ...mailOptions, to: schedulingEmail, html: mailOptions.html.replace(privateLinks, '') });
    }
    console.log(`Appointment email sent to ${email}`);
  } catch (error) {
    console.error(`Error sending appointment email to ${email}:`, error.message);
  }
};

export const sendExpressInvite = (email,link) => getTransporter('EMAIL_USER').sendMail({
  from: process.env.EMAIL_USER, to: email, subject:'Your Ready Bartending Express Booking invitation',
  text: 'Request your next event using your saved venue and contact details. Open your private link within 30 minutes: '+link+
    '\n\nBookmark this page for future requests: https://ready-bartending-gigs-portal.onrender.com/my-bookings'+
    '\nEnter your booking email for a fresh private link. Requests are subject to availability and quote approval.',
});

const sendClientBookingLinkEmail = (email, link) => getTransporter('EMAIL_USER').sendMail({
  from: process.env.EMAIL_USER,
  to: email,
  subject: 'Your Ready Bartending booking link',
  text: `Use this private link to view your bookings: ${link}\n\nIt expires in 30 minutes. If you did not request it, you can ignore this email.`,
});

const sendRescheduleEmail = async ({
  title,
  email,
  full_name,
  new_date,
  new_time,
  end_time,
  description,
}) => {
  const transporter = getTransporter("EMAIL_USER");
  const schedulingEmail = "readybartending.schedule@gmail.com";

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: [email, schedulingEmail],
    subject: `Appointment Confirmation: ${title}`,
    html: `
      <p>Hello ${full_name},</p>
      <p>Your appointment has been rescheduled. If you need to cancel or reschedule, please reply to this email.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li><strong>Title:</strong> ${title}</li>
        <li><strong>Date:</strong> ${new_date}</li>
        <li><strong>Time:</strong> ${formatTime(new_time)} - ${end_time ? formatTime(end_time) : "TBD"}</li>
        <li><strong>Description:</strong> ${description || "No additional details"}</li>
      </ul>

      ${appointmentMeetingHtml(title)}

      <p>Thank you!</p>
      <p>Best regards,<br>Your Team</p>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log(`Reschedule email sent to ${email}`);
  } catch (error) {
    console.error(`Error sending reschedule email to ${email}:`, error.message);
  }
};

const sendCancellationEmail = async ({
  title,
  email,
  full_name,
  date,
  time,
  end_time,
  description,
}) => {
  const transporter = getTransporter("EMAIL_USER");
  const schedulingEmail = "readybartending.schedule@gmail.com";

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: [email, schedulingEmail],
    subject: `Appointment Cancellation: ${title}`,
    html: `
      <p>Hello ${full_name},</p>
      <p>We regret to inform you that your appointment has been cancelled. Please see the details below:</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li><strong>Title:</strong> ${title}</li>
        <li><strong>Date:</strong> ${formatDate(date)}</li>
        <li><strong>Time:</strong> ${formatTime(time)} - ${end_time ? formatTime(end_time) : "TBD"}</li>
        <li><strong>Description:</strong> ${description || "No additional details"}</li>
      </ul>
      <p>If you have any questions or would like to reschedule, please contact us.</p>
      <p>Thank you!</p>
      <p>Best regards,<br>Your Team</p>
    `,
  };

  try {
    await transporter.sendMail(mailOptions);
    console.log(`Cancellation email sent to ${email}`);
  } catch (error) {
    console.error(`Error sending cancellation email to ${email}:`, error.message);
  }
};

/* =========================================================
   Brevo Campaign (unchanged)
========================================================= */
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sendEmailCampaign = async (clients, subject, message, imageFile, unsubscribeUrl, options = {}) => {
  const stats = { attempted: clients.length, sent: 0, failed: 0 };
  if (!clients.length) return stats;
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_FROM_EMAIL || process.env.BREVO_SENDER_EMAIL;
  if (!apiKey || !senderEmail) throw new Error("Email provider is not configured.");

  const logFile = path.join(process.cwd(), "campaign_log.txt");
  const safeMessage = message.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/\r?\n/g, "<br/>");
  const attachment = imageFile?.buffer && imageFile?.originalname
    ? [{ name: imageFile.originalname, content: imageFile.buffer.toString("base64") }]
    : undefined;

  for (const client of clients) {
    const rawLink = unsubscribeUrl(client);
    const link = rawLink.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    let logEntry;
    try {
      await submitBrevoEmail(apiKey, {
        sender: { name: options.senderName || process.env.BREVO_FROM_NAME || "Ready Bartending", email: senderEmail },
        to: [{ email: client.email, name: client.full_name?.trim() || "Ready Bartending Client" }],
        subject,
        htmlContent: options.render ? options.render(rawLink) : `<div style="font-family:Arial,sans-serif"><p>${safeMessage}</p>
          <p><a href="${link}">Unsubscribe from marketing emails</a></p></div>`,
        attachment,
      });
      stats.sent++;
      logEntry = `Email sent to ${client.email}`;
    } catch (error) {
      stats.failed++;
      if (options.reportProviderError) options.reportProviderError(error);
      logEntry = `FAILED to send to ${client.email}`;
      console.error("Brevo campaign email:", error?.message || error);
    }

    try {
      await fs.promises.appendFile(logFile, `[${new Date().toISOString()}] ${logEntry}\n`);
    } catch (error) {
      console.error("Campaign email log:", error?.message || error);
    }
    await pause(150);
  }
  return stats;
};

// =========================================================
// ✅ Feedback Request Email (main business account)
// =========================================================
const sendFeedbackRequestEmail = async ({
  email,
  clientName,
  feedbackLink,
  eventType,
  eventDate,
}) => {
  const transporter = getTransporter("FEEDBACK");

  const safeName = clientName ? String(clientName).trim() : "";
  const safeEvent = eventType ? String(eventType).trim() : "your event";

  let dateLine = "";
  try {
    if (eventDate) {
      const d = new Date(eventDate);
      if (!Number.isNaN(d.getTime())) {
        dateLine = d.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
        });
      }
    }
  } catch {}

  const subject = "Thank you for choosing Ready Bartending";

  const plainText = `Hi${safeName ? ` ${safeName}` : ""},

Thank you again for choosing Ready Bartending for ${safeEvent}${dateLine ? ` on ${dateLine}` : ""}.

We hope everything went smoothly. When you have a moment, we would really appreciate your feedback here:

${feedbackLink}

Thank you,
Ready Bartending LLC
Miami Gardens, FL
https://readybartending.com`;

  const mailOptions = {
    from: `"Ready Bartending" <${process.env.ADMIN_EMAIL}>`,
    replyTo: process.env.ADMIN_EMAIL,
    to: email,
    subject,
    text: plainText,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111;">
        <p>Hi${safeName ? ` ${safeName}` : ""},</p>

        <p>
          Thank you again for choosing <strong>Ready Bartending</strong>
          for ${safeEvent}${dateLine ? ` on ${dateLine}` : ""}.
        </p>

        <p>
          We hope everything went smoothly. When you have a moment,
          we would really appreciate your feedback.
        </p>

        <p style="margin: 18px 0;">
          <a href="${feedbackLink}"
             style="display:inline-block;padding:12px 18px;border-radius:8px;background:#111;color:#fff;text-decoration:none;font-weight:700;">
            Share Feedback
          </a>
        </p>

        <p style="font-size:13px;color:#555;">
          If the button does not work, copy and paste this link into your browser:<br>
          <a href="${feedbackLink}" style="color:#111;">${feedbackLink}</a>
        </p>

        <p style="margin-top:22px;">
          Thank you,<br>
          <strong>Ready Bartending LLC</strong><br>
          Miami Gardens, FL<br>
          <a href="https://readybartending.com" style="color:#111;">readybartending.com</a>
        </p>
      </div>
    `,
  };

  try {
    const result = await transporter.sendMail(mailOptions);
    console.log(`✅ Feedback request email accepted by mail server`);
    return result;
  } catch (error) {
    console.error(
      `❌ Error sending feedback request email to ${email}:`,
      error?.message || error
    );
    throw error;
  }
};

/* =========================================================
   Event Ticket Confirmation
========================================================= */

const sendEventTicketEmail = async ({
  email,
  full_name,
  event_title,
  session_label,
  start_time,
  ticket_type,
  attendee_count,
  amount_paid,
  flyer_url,
  order_id,
}) => {
  const transporter = getTransporter("EMAIL_USER");

  const eventDate = formatDate(start_time);

  const eventTime = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(start_time));

  const qrPayload = `https://readybartending.com/api/events/checkin/${order_id}`;

  const ticketPdf = await generateTicketPDF({
    order_id,
    full_name,
    event_title,
    ticket_type,
    attendee_count,
    start_time
  });
  
  const qrCodeBuffer = await QRCode.toBuffer(qrPayload, {
    type: "png",
    margin: 2,
    width: 300,
    color: {
      dark: "#000000",
      light: "#FFFFFF",
    },
  });

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: `Reservation Confirmed – ${event_title}`,
    html: `
      <div style="font-family: Arial, sans-serif; background:#111; color:#fff; padding:30px;">
        
        <h2 style="color:#ffeb77;">Reservation Confirmed</h2>

        <p>Hello ${full_name || "Guest"},</p>

        ${
          flyer_url
            ? `
          <div style="margin: 20px 0;">
            <img
              src="${flyer_url}"
              alt="${event_title}"
              style="max-width:100%; border-radius:12px; display:block;"
            />
          </div>
        `
            : ""
        }

        <p>Your spot has been reserved for:</p>

        <h3 style="margin-top:10px;">${event_title}</h3>

        <p><strong>Date:</strong> ${eventDate}</p>
        <p><strong>Time:</strong> ${eventTime}</p>
        ${session_label ? `<p><strong>Session:</strong> ${session_label}</p>` : ""}
        <p><strong>Ticket:</strong> ${ticket_type || "General Admission"}</p>
        <p><strong>Guests:</strong> ${attendee_count}</p>
        <p><strong>Amount Paid:</strong> $${Number(amount_paid || 0).toFixed(2)}</p>

        <div style="margin: 28px 0; text-align:center;">
          <p style="margin-bottom:10px; color:#ffeb77; font-weight:bold;">Your Ticket QR Code</p>
          <img
            src="cid:event-ticket-qr"
            alt="QR Ticket"
            style="width:180px; height:180px; display:block; margin:0 auto; background:#fff; padding:10px; border-radius:10px;"
          />
        </div>

        <hr style="margin:20px 0; border-color:#444;">

        <p style="font-size:14px;">
          Please save this email and have your QR code ready at check-in.
        </p>

        <p style="margin-top:20px;">
          Cheers,<br>
          <strong>Ready Bartending</strong>
        </p>
        

      </div>
    `,
    attachments: [
  {
    filename: `ticket-${order_id}.pdf`,
    content: ticketPdf,
    contentType: "application/pdf",
  },
  {
    filename: `qr-${order_id}.png`,
    content: qrCodeBuffer,
    cid: "event-ticket-qr",
    contentType: "image/png",
  }
]
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`Event confirmation email sent to ${email}: ${info.response}`);
  } catch (error) {
    console.error(`Error sending event confirmation email to ${email}:`, error.message);
  }
};


/* =========================================================
   Ready Training Institute Certificate Delivery
========================================================= */

const sendTrainingCertificateEmail = async ({
  email,
  studentName,
  courseName,
  certificateNumber,
  verificationUrl,
  pdfBuffer,
}) => {
  if (!email) {
    throw new Error("Student email is required.");
  }

  if (!pdfBuffer) {
    throw new Error("Certificate PDF buffer is required.");
  }

  const transporter = getTransporter("EMAIL_USER");
  const safeStudentName =
    String(studentName || "Graduate").trim() || "Graduate";

  const safeCourseName =
    String(courseName || "Ready Training Institute Certification").trim();

  const safeCertificateNumber =
    String(certificateNumber || "RTI-Certificate").trim();

  const safeFileName =
    `${safeCertificateNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;

  const mailOptions = {
    from: `"Ready Training Institute" <${process.env.EMAIL_USER}>`,
    replyTo: process.env.EMAIL_USER,
    to: email,
    subject: "Congratulations! Your Ready Training Institute Certificate",
    text: [
      `Congratulations, ${safeStudentName}!`,
      "",
      `You have successfully completed ${safeCourseName} through Ready Training Institute.`,
      "",
      `Certificate Number: ${safeCertificateNumber}`,
      "",
      "Your official certificate is attached as a PDF.",
      "",
      `Verification Link: ${verificationUrl}`,
      "",
      "Ready Training Institute",
      "A Division of Ready Bartending LLC",
      "https://readybartending.com",
    ].join("\n"),
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.65;color:#222;max-width:650px;margin:auto;">
        <h2 style="color:#9b0000;">Congratulations, ${safeStudentName}!</h2>

        <p>
          You have successfully completed
          <strong>${safeCourseName}</strong>
          through Ready Training Institute.
        </p>

        <p>Your official certificate is attached as a PDF.</p>

        <p>
          <strong>Certificate Number:</strong><br />
          ${safeCertificateNumber}
        </p>

        <p>
          Employers and other authorized parties may verify your credential
          by scanning the QR code on the certificate or using the link below:
        </p>

        <p>
          <a href="${verificationUrl}">${verificationUrl}</a>
        </p>

        <p>Congratulations on your achievement!</p>

        <p>
          <strong>Ready Training Institute</strong><br />
          A Division of Ready Bartending LLC<br />
          <a href="https://readybartending.com">readybartending.com</a>
        </p>
      </div>
    `,
    attachments: [
      {
        filename: safeFileName,
        content: pdfBuffer,
        contentType: "application/pdf",
      },
    ],
  };

  const info = await transporter.sendMail(mailOptions);

  console.log(
    `Training certificate emailed to ${email}: ${info.response || info.messageId}`
  );

  return info;
};

/* =========================================================
   Exports (single, clean)
========================================================= */

export {
  // gigs
  sendGigEmailNotification,
  sendGigUpdateEmailNotification,
  sendGigCancellationEmailNotification,
  sendGigPromotionEmailNotification,

  // events
  sendEventTicketEmail,

  // training certificates
  sendTrainingCertificateEmail,

  // quotes
  sendQuoteEmail,
  generateQuotePDF,

  // auth
  sendResetEmail,
  sendRegistrationEmail,

  // forms
  sendIntakeFormEmail,
  sendCraftsFormEmail,
  sendMixNSipFormEmail,
  sendBartendingInquiryEmail,
  sendBartendingClassesEmail,
  sendPaymentEmail,
  sendFeedbackRequestEmail,

  // appointments
  sendAppointmentEmail,
  sendClientBookingLinkEmail,
  sendRescheduleEmail,
  sendCancellationEmail,

  // campaigns
  sendEmailCampaign,
};
