import { sqliteDb, hashPassword } from "../config/sqliteDb.js";

// Helper to get default profile fields
const getDefaultProfile = (uid, email, displayName) => ({
  uid,
  name: displayName || (email ? email.split("@")[0] : "Inspector"),
  email: email || "inspector@inspectsafe.ai",
  role: "Senior RICS Chartered Surveyor",
  organization: "InspectSafe UK Ltd",
  phone: "+44 (20) 7946 0192",
  location: "London, United Kingdom",
  photoURL: ""
});

// GET /api/user/profile
export const getUserProfile = async (req, res) => {
  try {
    const uid = req.user.uid;
    
    const user = sqliteDb.prepare("SELECT * FROM users WHERE uid = ?").get(uid);

    if (!user) {
      const defaultProfile = getDefaultProfile(uid, req.user.email, req.user.name);
      return res.json(defaultProfile);
    }

    return res.json({
      uid: user.uid,
      name: user.name,
      email: user.email,
      role: user.role,
      organization: user.organization,
      phone: user.phone,
      location: user.location,
      photoURL: user.photo_url || "",
      status: user.status,
      access: user.access,
      permissions: JSON.parse(user.permissions || "[]")
    });
  } catch (error) {
    console.error("Error fetching user profile:", error);
    res.status(500).json({ error: "Failed to fetch user profile details" });
  }
};

// POST /api/user/profile
export const updateUserProfile = async (req, res) => {
  try {
    const uid = req.user.uid;
    const { name, phone, location, role, organization } = req.body;

    const updates = [];
    const values = [];

    if (name !== undefined) { updates.push("name = ?"); values.push(name); }
    if (phone !== undefined) { updates.push("phone = ?"); values.push(phone); }
    if (location !== undefined) { updates.push("location = ?"); values.push(location); }
    if (role !== undefined) { updates.push("role = ?"); values.push(role); }
    if (organization !== undefined) { updates.push("organization = ?"); values.push(organization); }

    if (updates.length > 0) {
      updates.push("updated_at = datetime('now')");
      values.push(uid);
      sqliteDb.prepare(`UPDATE users SET ${updates.join(", ")} WHERE uid = ?`).run(...values);
    }

    const user = sqliteDb.prepare("SELECT * FROM users WHERE uid = ?").get(uid);
    return res.json({
      uid: user.uid,
      name: user.name,
      email: user.email,
      role: user.role,
      organization: user.organization,
      phone: user.phone,
      location: user.location,
      photoURL: user.photo_url || "",
      status: user.status,
      access: user.access,
    });
  } catch (error) {
    console.error("Error updating user profile:", error);
    res.status(500).json({ error: "Failed to update user profile details" });
  }
};

// POST /api/user/avatar
export const uploadAvatar = async (req, res) => {
  try {
    const uid = req.user.uid;
    const { avatarData } = req.body; // Expects "data:image/...;base64,..."

    if (!avatarData) {
      return res.status(400).json({ error: "No avatar image data provided." });
    }

    sqliteDb.prepare("UPDATE users SET photo_url = ?, updated_at = datetime('now') WHERE uid = ?")
      .run(avatarData, uid);

    return res.json({ photoURL: avatarData });
  } catch (error) {
    console.error("Error uploading avatar:", error);
    res.status(500).json({ error: "Failed to save avatar to profile" });
  }
};

// POST /api/user/forgot-password (Public)
export const submitForgotPasswordRequest = async (req, res) => {
  try {
    let { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: "Email is required." });
    }

    const cleanEmail = email.toLowerCase().trim();
    // Look up if user already exists to use their real display name
    const existingUser = sqliteDb.prepare("SELECT name FROM users WHERE LOWER(TRIM(email)) = ?").get(cleanEmail);
    const name = existingUser?.name || cleanEmail.split("@")[0];
    const avatar = name.substring(0, 2).toUpperCase();
    
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const dateStr = now.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    const timestampStr = `${dateStr}, ${timeStr}`;

    // Check if there is already a Pending request for this email
    const existingReq = sqliteDb.prepare("SELECT id FROM password_requests WHERE LOWER(TRIM(email)) = ? AND status = 'Pending'").get(cleanEmail);
    if (existingReq) {
      sqliteDb.prepare("UPDATE password_requests SET timestamp = ?, created_at = ? WHERE id = ?")
        .run(timestampStr, now.toISOString(), existingReq.id);
      return res.json({
        message: "Password reset request updated successfully.",
        request: {
          id: existingReq.id,
          name,
          email: cleanEmail,
          timestamp: timestampStr,
          status: "Pending",
          avatar,
          createdAt: now.toISOString()
        }
      });
    }

    const id = `req_${Date.now()}`;
    const requestData = {
      id,
      name,
      email: cleanEmail,
      timestamp: timestampStr,
      status: "Pending",
      avatar,
      createdAt: now.toISOString()
    };

    sqliteDb.prepare(`
      INSERT INTO password_requests (id, name, email, timestamp, status, avatar, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, name, cleanEmail, timestampStr, "Pending", avatar, now.toISOString());

    return res.json({ message: "Password reset request submitted successfully.", request: requestData });
  } catch (error) {
    console.error("Error submitting forgot password request:", error);
    res.status(500).json({ error: "Failed to submit password reset request." });
  }
};
