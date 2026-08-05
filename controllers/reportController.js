import { db } from "../config/firebase.js";
import { createDefaultSections } from "../models/mockData.js";

// Helper: check if Firestore is active
const isDbActive = () => !!db;

/**
 * @desc    Get all reports for the logged-in user
 * @route   GET /api/reports
 * @access  Private
 */
export const getReports = async (req, res) => {
  try {
    const userId = req.user.uid;
    
    if (!isDbActive()) {
      return res.json([]);
    }

    const snapshot = await db.collection("reports").where("userId", "==", userId).get();
    const reportsList = [];
    snapshot.forEach((doc) => {
      reportsList.push({ id: doc.id, ...doc.data() });
    });

    return res.json(reportsList);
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

    if (!isDbActive()) {
      return res.status(404).json({ error: "Report not found" });
    }

    const docRef = db.collection("reports").doc(id);
    const doc = await docRef.get();

    if (!doc.exists || doc.data().userId !== userId) {
      return res.status(404).json({ error: "Report not found" });
    }

    return res.json({ id: doc.id, ...doc.data() });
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

    const newReport = {
      userId,
      name,
      address,
      date: new Date().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }),
      status: "Draft",
      isImported: !!isImported,
      sourceFileName: sourceFileName || null,
      userProfile: {
        name: surveyorName || req.user.name || "Surveyor",
        role: "Senior Inspector",
        initials: (surveyorName || req.user.name || "Surveyor").split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()
      },
      sections: sections || createDefaultSections()
    };

    if (!isDbActive()) {
      return res.status(201).json({ id: `rep_${Date.now()}`, ...newReport });
    }

    const docRef = await db.collection("reports").add(newReport);
    return res.status(201).json({ id: docRef.id, ...newReport });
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

    if (!isDbActive()) {
      return res.json({ id, ...updateData });
    }

    const docRef = db.collection("reports").doc(id);
    const doc = await docRef.get();

    if (!doc.exists || doc.data().userId !== userId) {
      return res.status(404).json({ error: "Report not found or access denied." });
    }

    // Exclude userId and id from update fields to prevent tampering
    const { userId: _, id: __, ...sanitizedUpdate } = updateData;

    await docRef.set(sanitizedUpdate, { merge: true });
    
    const updatedDoc = await docRef.get();
    return res.json({ id: updatedDoc.id, ...updatedDoc.data() });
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

    if (!isDbActive()) {
      return res.json({ message: "Report removed successfully (Mock)" });
    }

    const docRef = db.collection("reports").doc(id);
    const doc = await docRef.get();

    if (!doc.exists || doc.data().userId !== userId) {
      return res.status(404).json({ error: "Report not found" });
    }

    await docRef.delete();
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

    if (!isDbActive()) {
      return res.json({ id, sectionId, fields, content, status });
    }

    const docRef = db.collection("reports").doc(id);
    const doc = await docRef.get();

    if (!doc.exists || doc.data().userId !== userId) {
      return res.status(404).json({ error: "Report not found" });
    }

    const report = doc.data();
    const section = report.sections[sectionId];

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

    await docRef.update({
      [`sections.${sectionId}`]: updatedSection
    });

    return res.json(updatedSection);
  } catch (error) {
    console.error("Failed to update report section:", error);
    res.status(500).json({ error: "Failed to save section updates." });
  }
};
