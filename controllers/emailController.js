import { sqliteDb, generateId } from "../config/sqliteDb.js";
import { sendEmailWithResend, generateReportEmailHtml } from "../services/resendEmail.js";

/**
 * @desc    Send a report via Resend email
 * @route   POST /api/reports/:id/send
 * @access  Private
 */
export const sendReportEmail = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id } = req.params;
    const { recipientEmail, subject, coverNote, attachmentBase64, attachmentFilename, format } = req.body;

    if (!recipientEmail) {
      return res.status(400).json({ error: "Recipient email is required." });
    }

    // Verify report exists and belongs to user
    const report = sqliteDb.prepare("SELECT * FROM reports WHERE id = ? AND user_id = ?").get(id, userId);
    if (!report) {
      return res.status(404).json({ error: "Report not found." });
    }

    const reportName = report.name;
    const address = report.address;
    const userProfile = JSON.parse(report.user_profile_json || "{}");
    const surveyorName = userProfile.name || req.user.name || "Surveyor";

    // Get company name from user profile
    const userRow = sqliteDb.prepare("SELECT organization FROM users WHERE uid = ?").get(userId);
    const companyName = userRow?.organization || "InspectSafe UK Ltd";

    // Build email
    const emailSubject = subject || `RICS Level 3 Survey Report - ${reportName}`;
    const emailHtml = generateReportEmailHtml({
      reportName,
      address,
      surveyorName,
      coverNote: coverNote || "",
      companyName
    });

    const attachments = [];
    if (attachmentBase64 && attachmentFilename) {
      attachments.push({
        filename: attachmentFilename,
        content: attachmentBase64
      });
    }

    const logId = generateId();
    
    try {
      const resendResult = await sendEmailWithResend({
        to: recipientEmail,
        subject: emailSubject,
        html: emailHtml,
        attachments
      });

      // Log successful send
      sqliteDb.prepare(`
        INSERT INTO sent_reports_log (id, report_id, recipient_email, subject, cover_note, format, status, sent_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(logId, id, recipientEmail, emailSubject, coverNote || "", format || "docx", "Sent");

      return res.json({
        success: true,
        message: `Report sent successfully to ${recipientEmail}`,
        resendId: resendResult.id,
        logId
      });

    } catch (sendError) {
      const errorMsg = sendError.message || "Unknown send error";
      
      // Log failed send
      sqliteDb.prepare(`
        INSERT INTO sent_reports_log (id, report_id, recipient_email, subject, cover_note, format, status, error_message, sent_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(logId, id, recipientEmail, emailSubject, coverNote || "", format || "docx", "Failed", errorMsg);

      // Check if it's a configuration issue
      if (errorMsg.includes("RESEND_API_KEY_NOT_CONFIGURED")) {
        return res.status(400).json({ 
          error: "Resend API key is not configured. Ask your Admin to set it up in Admin Console → Settings.",
          fallback: "mailto"
        });
      }

      return res.status(500).json({ 
        error: `Failed to send email: ${errorMsg}`,
        fallback: "mailto"
      });
    }

  } catch (error) {
    console.error("Send report email failed:", error);
    res.status(500).json({ error: "Failed to send report email." });
  }
};

/**
 * @desc    Get sent reports log for a specific report
 * @route   GET /api/reports/:id/send-log
 * @access  Private
 */
export const getSentReportLog = async (req, res) => {
  try {
    const { id } = req.params;
    const rows = sqliteDb.prepare("SELECT * FROM sent_reports_log WHERE report_id = ? ORDER BY sent_at DESC").all(id);
    return res.json(rows);
  } catch (error) {
    console.error("Failed to get sent reports log:", error);
    res.status(500).json({ error: "Failed to load sent reports history." });
  }
};

/**
 * @desc    Generate mailto: fallback URL
 * @route   POST /api/reports/:id/mailto
 * @access  Private
 */
export const generateMailtoFallback = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id } = req.params;
    const { recipientEmail, subject, coverNote } = req.body;

    const report = sqliteDb.prepare("SELECT name, address FROM reports WHERE id = ? AND user_id = ?").get(id, userId);
    if (!report) {
      return res.status(404).json({ error: "Report not found." });
    }

    const emailSubject = subject || `RICS Level 3 Survey Report - ${report.name}`;
    const emailBody = coverNote || `Please find attached the RICS Level 3 Building Survey report for ${report.name} at ${report.address}.`;

    const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail || "")}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`;

    return res.json({ mailtoUrl });
  } catch (error) {
    console.error("Failed to generate mailto fallback:", error);
    res.status(500).json({ error: "Failed to generate email link." });
  }
};
