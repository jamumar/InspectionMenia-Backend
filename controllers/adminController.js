import { sqliteDb, generateId, hashPassword } from "../config/sqliteDb.js";

// 1. GET /api/admin/users
export const getUsers = async (req, res) => {
  try {
    const rows = sqliteDb.prepare("SELECT * FROM users ORDER BY created_at DESC").all();
    const users = rows.map(row => ({
      uid: row.uid,
      name: row.name,
      email: row.email,
      role: row.role,
      status: row.status,
      organization: row.organization,
      phone: row.phone,
      location: row.location,
      photoURL: row.photo_url || "",
      access: row.access,
      permissions: JSON.parse(row.permissions || "[]"),
      lastLogin: row.last_login || "Never"
    }));
    return res.json(users);
  } catch (error) {
    console.error("Admin: Failed to get users:", error);
    res.status(500).json({ error: "Failed to load users list." });
  }
};

// 2. POST /api/admin/users
export const createUser = async (req, res) => {
  try {
    const { name, email, password, role, organization, phone, location, permissions } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    // Check if email already exists
    const existing = sqliteDb.prepare("SELECT uid FROM users WHERE email = ?").get(email);
    if (existing) {
      return res.status(400).json({ error: "An account with this email already exists." });
    }

    const uid = generateId();
    const userData = {
      uid,
      name: name || email.split("@")[0],
      email,
      role: role || "Senior RICS Chartered Surveyor",
      status: "Active",
      lastLogin: "Never",
      access: role === "Admin" ? "Full access" : "Scoped access",
      permissions: permissions || ["view_reports"],
      organization: organization || "InspectSafe UK Ltd",
      phone: phone || "",
      location: location || "",
      photoURL: ""
    };

    sqliteDb.prepare(`
      INSERT INTO users (uid, name, email, password_hash, role, status, organization, phone, location, access, permissions, last_login)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uid,
      userData.name,
      email,
      hashPassword(password),
      userData.role,
      "Active",
      userData.organization,
      userData.phone,
      userData.location,
      userData.access,
      JSON.stringify(userData.permissions),
      "Never"
    );

    return res.status(201).json(userData);
  } catch (error) {
    console.error("Admin: Failed to create user:", error);
    return res.status(500).json({ error: error.message || "Failed to create user account." });
  }
};

// 3. PUT /api/admin/users/:uid
export const updateUser = async (req, res) => {
  try {
    const { uid } = req.params;
    const { name, role, status, permissions, phone, location, organization } = req.body;

    const updates = [];
    const values = [];

    if (name !== undefined) { updates.push("name = ?"); values.push(name); }
    if (role !== undefined) {
      updates.push("role = ?"); values.push(role);
      updates.push("access = ?"); values.push(role === "Admin" ? "Full access" : "Scoped access");
    }
    if (status !== undefined) { updates.push("status = ?"); values.push(status); }
    if (permissions !== undefined) { updates.push("permissions = ?"); values.push(JSON.stringify(permissions)); }
    if (phone !== undefined) { updates.push("phone = ?"); values.push(phone); }
    if (location !== undefined) { updates.push("location = ?"); values.push(location); }
    if (organization !== undefined) { updates.push("organization = ?"); values.push(organization); }

    if (updates.length > 0) {
      updates.push("updated_at = datetime('now')");
      values.push(uid);
      sqliteDb.prepare(`UPDATE users SET ${updates.join(", ")} WHERE uid = ?`).run(...values);
    }

    const user = sqliteDb.prepare("SELECT * FROM users WHERE uid = ?").get(uid);
    if (!user) {
      return res.status(404).json({ error: "User not found." });
    }

    return res.json({
      uid: user.uid,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      organization: user.organization,
      phone: user.phone,
      location: user.location,
      photoURL: user.photo_url || "",
      access: user.access,
      permissions: JSON.parse(user.permissions || "[]"),
      lastLogin: user.last_login
    });
  } catch (error) {
    console.error("Admin: Failed to update user:", error);
    res.status(500).json({ error: "Failed to update user account details." });
  }
};

// 4. PUT /api/admin/users/:uid/password
export const updateUserPassword = async (req, res) => {
  try {
    const { uid } = req.params;
    const { password } = req.body;

    if (!password || password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters long." });
    }

    // Support lookup by email if uid contains @
    let targetUid = uid;
    if (uid.includes("@")) {
      const user = sqliteDb.prepare("SELECT uid FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM(?))").get(uid);
      if (!user) {
        return res.status(404).json({ error: `No registered account found for email: ${uid}` });
      }
      targetUid = user.uid;
    }

    const hashed = hashPassword(password);
    sqliteDb.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE uid = ?")
      .run(hashed, targetUid);

    return res.json({ message: "Password updated successfully." });
  } catch (error) {
    console.error("Admin: Failed to reset password:", error);
    res.status(500).json({ error: error.message || "Failed to reset user password." });
  }
};

// 5. DELETE /api/admin/users/:uid
export const deleteUser = async (req, res) => {
  try {
    const { uid } = req.params;

    sqliteDb.prepare("DELETE FROM dropbox_connections WHERE uid = ?").run(uid);
    sqliteDb.prepare("DELETE FROM reports WHERE user_id = ?").run(uid);
    sqliteDb.prepare("DELETE FROM chat_history WHERE user_id = ?").run(uid);
    sqliteDb.prepare("DELETE FROM users WHERE uid = ?").run(uid);

    return res.json({ message: "User deleted successfully." });
  } catch (error) {
    console.error("Admin: Failed to delete user:", error);
    res.status(500).json({ error: "Failed to delete user account." });
  }
};

// 6. GET /api/admin/password-requests
export const getPasswordRequests = async (req, res) => {
  try {
    const rows = sqliteDb.prepare("SELECT * FROM password_requests ORDER BY created_at DESC").all();
    return res.json(rows);
  } catch (error) {
    console.error("Admin: Failed to get password requests:", error);
    res.status(500).json({ error: "Failed to load password requests." });
  }
};

// 7. POST /api/admin/password-requests/resolve
export const resolvePasswordRequest = async (req, res) => {
  try {
    const { requestId, action = "Resolved", newPassword } = req.body;

    if (!requestId) {
      return res.status(400).json({ error: "Request ID is required." });
    }

    const request = sqliteDb.prepare("SELECT * FROM password_requests WHERE id = ?").get(requestId);
    if (!request) {
      return res.status(404).json({ error: "Password request not found." });
    }

    // If resetting password and password is provided
    if (action === "Resolved" && newPassword) {
      const cleanEmail = request.email ? request.email.toLowerCase().trim() : "";
      const user = sqliteDb.prepare("SELECT uid FROM users WHERE LOWER(TRIM(email)) = ?").get(cleanEmail);
      const hashed = hashPassword(newPassword);

      if (user) {
        sqliteDb.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE uid = ?")
          .run(hashed, user.uid);
        console.log(`Resolved: Updated password for existing user: ${cleanEmail}`);
      } else {
        // Auto-create user account if not yet in users table
        const uid = generateId();
        sqliteDb.prepare(`
          INSERT INTO users (uid, name, email, password_hash, role, status, organization, access, permissions, last_login)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          uid,
          request.name || cleanEmail.split("@")[0],
          cleanEmail,
          hashed,
          "Senior RICS Chartered Surveyor",
          "Active",
          "InspectSafe UK Ltd",
          "Scoped access",
          JSON.stringify(["view_reports", "export_pdf", "open_word"]),
          "Never"
        );
        console.log(`Resolved: Created new user for email: ${cleanEmail}`);
      }
    }

    sqliteDb.prepare("UPDATE password_requests SET status = ?, resolved_at = datetime('now') WHERE id = ?")
      .run(action, requestId);

    return res.json({ id: requestId, ...request, status: action });
  } catch (error) {
    console.error("Admin: Failed to resolve password request:", error);
    res.status(500).json({ error: "Failed to resolve password request." });
  }
};

// 8. GET /api/admin/settings
export const getAdminSettings = async (req, res) => {
  try {
    const rows = sqliteDb.prepare("SELECT * FROM app_settings").all();
    const settings = {};
    rows.forEach(row => { settings[row.key] = row.value; });

    // Fallbacks from environment variables if not yet set in database
    if (!settings.anthropic_api_key && process.env.ANTHROPIC_API_KEY) {
      settings.anthropic_api_key = process.env.ANTHROPIC_API_KEY;
    }
    if (!settings.dropbox_app_key && process.env.DROPBOX_APP_KEY) {
      settings.dropbox_app_key = process.env.DROPBOX_APP_KEY;
    }
    if (!settings.dropbox_app_secret && process.env.DROPBOX_APP_SECRET) {
      settings.dropbox_app_secret = process.env.DROPBOX_APP_SECRET;
    }
    if (!settings.dropbox_redirect_uri && process.env.DROPBOX_REDIRECT_URI) {
      settings.dropbox_redirect_uri = process.env.DROPBOX_REDIRECT_URI;
    }

    return res.json(settings);
  } catch (error) {
    console.error("Admin: Failed to get settings:", error);
    res.status(500).json({ error: "Failed to load settings." });
  }
};

// 9. POST /api/admin/settings
export const updateAdminSettings = async (req, res) => {
  try {
    const updates = req.body; // { key: value, key: value, ... }

    const stmt = sqliteDb.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);

    const updateMany = sqliteDb.transaction((entries) => {
      for (const [key, value] of entries) {
        stmt.run(key, String(value));
      }
    });

    updateMany(Object.entries(updates));

    // Return all settings
    const rows = sqliteDb.prepare("SELECT * FROM app_settings").all();
    const settings = {};
    rows.forEach(row => { settings[row.key] = row.value; });

    return res.json(settings);
  } catch (error) {
    console.error("Admin: Failed to update settings:", error);
    res.status(500).json({ error: "Failed to save settings." });
  }
};
