import express from "express";
import { requireAuth } from "../middleware/auth.js";
import {
  getReports,
  getReportById,
  createReport,
  updateReport,
  deleteReport,
  updateReportSection,
  openInWord
} from "../controllers/reportController.js";
import { validateReport } from "../middleware/validator.js";

const router = express.Router();

// Globally enforce authentication for all report operations
router.use(requireAuth);

// Base routes for /api/reports
router.route("/")
  .get(getReports)
  .post(validateReport, createReport);

router.route("/:id")
  .get(getReportById)
  .put(updateReport)
  .delete(deleteReport);

// Update specific section
router.put("/:id/sections/:sectionId", updateReportSection);

// Open in MS Word
router.post("/:id/open-word", openInWord);

export default router;

