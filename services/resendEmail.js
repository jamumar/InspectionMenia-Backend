import { getSetting } from "../config/sqliteDb.js";

/**
 * Send an email using the Resend API.
 * 
 * @param {Object} params
 * @param {string} params.to - Recipient email address
 * @param {string} params.subject - Email subject
 * @param {string} params.html - HTML body of the email
 * @param {string} [params.text] - Plain text fallback
 * @param {Array} [params.attachments] - Array of { filename, content (base64 string) }
 * @returns {Promise<Object>} Resend API response
 */
export async function sendEmailWithResend({ to, subject, html, text, attachments = [] }) {
  const apiKey = getSetting("resend_api_key");

  if (!apiKey) {
    throw new Error("RESEND_API_KEY_NOT_CONFIGURED");
  }

  const senderEmail = getSetting("resend_sender_email") || "reports@inspectsafe.local";
  const senderName = getSetting("resend_sender_name") || "InspectSafe Reports";

  const payload = {
    from: `${senderName} <${senderEmail}>`,
    to: Array.isArray(to) ? to : [to],
    subject,
    html,
  };

  if (text) {
    payload.text = text;
  }

  if (attachments.length > 0) {
    payload.attachments = attachments.map(att => ({
      filename: att.filename,
      content: att.content, // base64 encoded string
    }));
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json();

  if (!response.ok) {
    const errorMsg = data.message || data.error || JSON.stringify(data);
    throw new Error(`Resend API Error (${response.status}): ${errorMsg}`);
  }

  return data;
}

/**
 * Generate a professional HTML email template for report delivery.
 */
export function generateReportEmailHtml({ reportName, address, surveyorName, coverNote, companyName }) {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
    </head>
    <body style="margin:0;padding:0;background:#f4f4f5;font-family:'Segoe UI',Roboto,Arial,sans-serif;">
      <div style="max-width:600px;margin:40px auto;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.08);">
        
        <!-- Header -->
        <div style="background:linear-gradient(135deg,#1e293b 0%,#0f172a 100%);padding:28px 32px;text-align:left;">
          <h1 style="margin:0;font-size:20px;color:#ffffff;font-weight:700;letter-spacing:0.02em;">
            🛡️ InspectSafe
          </h1>
          <p style="margin:8px 0 0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.15em;font-weight:600;">
            RICS Level 3 Building Survey Report
          </p>
        </div>

        <!-- Body -->
        <div style="padding:32px;">
          <h2 style="margin:0 0 8px;font-size:18px;color:#1e293b;font-weight:700;">
            ${reportName}
          </h2>
          <p style="margin:0 0 20px;font-size:13px;color:#64748b;">
            Property: ${address}
          </p>

          ${coverNote ? `
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px 20px;margin-bottom:24px;">
            <p style="margin:0;font-size:13px;color:#334155;line-height:1.6;">
              ${coverNote.replace(/\n/g, "<br>")}
            </p>
          </div>
          ` : ""}

          <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 24px;">
            Please find the attached inspection report for your review. This report has been prepared in accordance with RICS standards by a qualified chartered surveyor.
          </p>

          <div style="border-top:1px solid #e2e8f0;padding-top:20px;">
            <p style="margin:0;font-size:12px;color:#64748b;">
              Prepared by: <strong style="color:#1e293b;">${surveyorName}</strong>
            </p>
            ${companyName ? `
            <p style="margin:4px 0 0;font-size:12px;color:#64748b;">
              ${companyName}
            </p>
            ` : ""}
          </div>
        </div>

        <!-- Footer -->
        <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 32px;text-align:center;">
          <p style="margin:0;font-size:10px;color:#94a3b8;">
            Sent via InspectSafe Desktop Application • Powered by Resend
          </p>
        </div>

      </div>
    </body>
    </html>
  `;
}
