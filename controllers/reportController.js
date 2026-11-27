import { sqliteDb, generateId } from "../config/sqliteDb.js";

/**
 * @desc    Get all reports for the logged-in user
 * @route   GET /api/reports
 * @access  Private
 */
export const getReports = async (req, res) => {
  try {
    const userId = req.user.uid;
    const rows = sqliteDb.prepare("SELECT * FROM reports WHERE user_id = ? ORDER BY updated_at DESC").all(userId);
    
    const reports = rows.map(row => ({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      address: row.address,
      date: row.date,
      status: row.status,
      isImported: !!row.is_imported,
      sourceFileName: row.source_file_name,
      userProfile: JSON.parse(row.user_profile_json || "{}"),
      sections: JSON.parse(row.sections_json || "{}")
    }));

    return res.json(reports);
  } catch (error) {
    console.error("Failed to get reports:", error);
    res.status(500).json({ error: "Failed to load reports list." });
  }
};

/**
 * @desc    Get single report by ID
 * @route   GET /api/reports/:id
 * @access  Private
 */
export const getReportById = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id } = req.params;

    const row = sqliteDb.prepare("SELECT * FROM reports WHERE id = ? AND user_id = ?").get(id, userId);

    if (!row) {
      return res.status(404).json({ error: "Report not found" });
    }

    return res.json({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      address: row.address,
      date: row.date,
      status: row.status,
      isImported: !!row.is_imported,
      sourceFileName: row.source_file_name,
      userProfile: JSON.parse(row.user_profile_json || "{}"),
      sections: JSON.parse(row.sections_json || "{}")
    });
  } catch (error) {
    console.error("Failed to get report by ID:", error);
    res.status(500).json({ error: "Failed to fetch report details." });
  }
};

/**
 * @desc    Create a new report
 * @route   POST /api/reports
 * @access  Private
 */
export const createReport = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { name, address, surveyorName, companyName, isImported, sourceFileName, sections } = req.body;

    const id = generateId();
    const date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
    
    const userProfile = {
      name: surveyorName || req.user.name || "Surveyor",
      role: "Senior Inspector",
      initials: (surveyorName || req.user.name || "Surveyor").split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()
    };

    const defaultSections = sections || {};

    sqliteDb.prepare(`
      INSERT INTO reports (id, user_id, name, address, date, status, is_imported, source_file_name, user_profile_json, sections_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, userId, name, address || "", date, "Draft",
      isImported ? 1 : 0,
      sourceFileName || null,
      JSON.stringify(userProfile),
      JSON.stringify(defaultSections)
    );

    return res.status(201).json({
      id,
      userId,
      name,
      address: address || "",
      date,
      status: "Draft",
      isImported: !!isImported,
      sourceFileName: sourceFileName || null,
      userProfile,
      sections: defaultSections
    });
  } catch (error) {
    console.error("Failed to create report:", error);
    res.status(500).json({ error: "Failed to create new report." });
  }
};

/**
 * @desc    Update a report
 * @route   PUT /api/reports/:id
 * @access  Private
 */
export const updateReport = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id } = req.params;
    const updateData = req.body;

    const existing = sqliteDb.prepare("SELECT * FROM reports WHERE id = ? AND user_id = ?").get(id, userId);

    if (!existing) {
      return res.status(404).json({ error: "Report not found or access denied." });
    }

    // Merge update fields
    const name = updateData.name || existing.name;
    const address = updateData.address || existing.address;
    const date = updateData.date || existing.date;
    const status = updateData.status || existing.status;
    const isImported = updateData.isImported !== undefined ? (updateData.isImported ? 1 : 0) : existing.is_imported;
    const sourceFileName = updateData.sourceFileName !== undefined ? updateData.sourceFileName : existing.source_file_name;
    const userProfile = updateData.userProfile ? JSON.stringify(updateData.userProfile) : existing.user_profile_json;
    const sections = updateData.sections ? JSON.stringify(updateData.sections) : existing.sections_json;

    sqliteDb.prepare(`
      UPDATE reports 
      SET name = ?, address = ?, date = ?, status = ?, is_imported = ?, source_file_name = ?, user_profile_json = ?, sections_json = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?
    `).run(name, address, date, status, isImported, sourceFileName, userProfile, sections, id, userId);

    return res.json({
      id,
      userId,
      name,
      address,
      date,
      status,
      isImported: !!isImported,
      sourceFileName,
      userProfile: JSON.parse(userProfile),
      sections: JSON.parse(sections)
    });
  } catch (error) {
    console.error("Failed to update report:", error);
    res.status(500).json({ error: "Failed to save report updates." });
  }
};

/**
 * @desc    Delete a report
 * @route   DELETE /api/reports/:id
 * @access  Private
 */
export const deleteReport = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id } = req.params;

    const existing = sqliteDb.prepare("SELECT id FROM reports WHERE id = ? AND user_id = ?").get(id, userId);
    if (!existing) {
      return res.status(404).json({ error: "Report not found" });
    }

    sqliteDb.prepare("DELETE FROM reports WHERE id = ? AND user_id = ?").run(id, userId);
    return res.json({ message: "Report removed successfully" });
  } catch (error) {
    console.error("Failed to delete report:", error);
    res.status(500).json({ error: "Failed to delete report." });
  }
};

/**
 * @desc    Update a specific section within a report
 * @route   PUT /api/reports/:id/sections/:sectionId
 * @access  Private
 */
export const updateReportSection = async (req, res) => {
  try {
    const userId = req.user.uid;
    const { id, sectionId } = req.params;
    const { fields, content, photoEvidenceOnly, aiImages, photoImages, status, isEdited } = req.body;

    const row = sqliteDb.prepare("SELECT * FROM reports WHERE id = ? AND user_id = ?").get(id, userId);
    if (!row) {
      return res.status(404).json({ error: "Report not found" });
    }

    const sections = JSON.parse(row.sections_json || "{}");
    const section = sections[sectionId];

    if (!section) {
      return res.status(404).json({ error: `Section ${sectionId} not found in this report` });
    }

    const updatedSection = {
      ...section,
      photoEvidenceOnly: photoEvidenceOnly !== undefined ? photoEvidenceOnly : section.photoEvidenceOnly,
      aiImages: aiImages || section.aiImages || [],
      photoImages: photoImages || section.photoImages || [],
      isEdited: isEdited !== undefined ? isEdited : section.isEdited,
    };

    if (fields) {
      updatedSection.fields = { ...section.fields, ...fields };
    }
    if (content) {
      updatedSection.content = content;
    }

    if (status) {
      updatedSection.status = status;
    } else {
      let hasValues = false;
      let allFilled = true;

      if (updatedSection.fields) {
        hasValues = Object.values(updatedSection.fields).some(val => val && val.trim() !== "");
        allFilled = Object.values(updatedSection.fields).every(val => val && val.trim() !== "");
      } else if (updatedSection.content) {
        hasValues = Array.isArray(updatedSection.content)
          ? updatedSection.content.some(p => p && p.trim() !== "")
          : updatedSection.content.trim() !== "";
        allFilled = hasValues;
      }

      if (!hasValues) {
        updatedSection.status = "Empty";
      } else if (allFilled) {
        updatedSection.status = "Completed";
      } else {
        updatedSection.status = "In Progress";
      }
    }

    sections[sectionId] = updatedSection;

    sqliteDb.prepare("UPDATE reports SET sections_json = ?, updated_at = datetime('now') WHERE id = ?")
      .run(JSON.stringify(sections), id);

    return res.json(updatedSection);
  } catch (error) {
    console.error("Failed to update report section:", error);
    res.status(500).json({ error: "Failed to save section updates." });
  }
};

/**
 * @desc    Save temporary DOCX file and open directly in MS Word or system default app
 * @route   POST /api/reports/:id/open-word
 * @access  Private
 */
export const openInWord = async (req, res) => {
  try {
    const { docxBase64, filename } = req.body;
    if (!docxBase64) {
      return res.status(400).json({ error: "DOCX data is required." });
    }

    const { exec } = await import("child_process");
    const os = (await import("os")).default;
    const path = (await import("path")).default;
    const fs = (await import("fs")).default;

    const safeName = (filename || "InspectSafe_Report").replace(/[^a-zA-Z0-9_-]/g, "_") + ".docx";
    const tempDir = os.tmpdir();
    const filePath = path.join(tempDir, safeName);

    const buffer = Buffer.from(docxBase64, "base64");
    fs.writeFileSync(filePath, buffer);

    // Platform-specific command to open document in default application (MS Word)
    let openCmd;
    if (process.platform === "win32") {
      openCmd = `start "" "${filePath}"`;
    } else if (process.platform === "darwin") {
      openCmd = `open "${filePath}"`;
    } else {
      openCmd = `xdg-open "${filePath}"`;
    }

    exec(openCmd, (err) => {
      if (err) {
        console.warn("Failed to launch system app for DOCX:", err);
        return res.status(500).json({
          error: "Could not open MS Word automatically. Please download and open manually.",
          filePath
        });
      }
      return res.json({
        success: true,
        message: "Report opened in MS Word / default document viewer.",
        filePath
      });
    });
  } catch (error) {
    console.error("Error opening in MS Word:", error);
    res.status(500).json({ error: "Failed to open document in external viewer." });
  }
};

