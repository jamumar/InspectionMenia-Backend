import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { sendReportEmail, getSentReportLog, generateMailtoFallback } from "../controllers/emailController.js";

const router = express.Router();

// POST /api/reports/:id/send - Send report via Resend
router.post("/:id/send", requireAuth, sendReportEmail);

// GET /api/reports/:id/send-log - Get sent log for a report
router.get("/:id/send-log", requireAuth, getSentReportLog);

// POST /api/reports/:id/mailto - Generate mailto: fallback URL
router.post("/:id/mailto", requireAuth, generateMailtoFallback);

export default router;
