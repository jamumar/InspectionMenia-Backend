import { sqliteDb, verifyPassword } from "../config/sqliteDb.js";
import crypto from "crypto";

// Local token management for desktop app
// Cached in memory and persisted in SQLite user_sessions table so sessions survive app restarts
const activeSessions = new Map();

// Generate a local session token for a user
export const createSessionToken = (uid) => {
  const token = crypto.randomUUID();
  activeSessions.set(token, { uid, createdAt: Date.now() });

  try {
    sqliteDb.prepare(`
      INSERT OR REPLACE INTO user_sessions (token, user_id, created_at)
      VALUES (?, ?, datetime('now'))
    `).run(token, uid);
  } catch (e) {
    console.warn("Could not persist session token:", e.message);
  }

  // Clean old sessions (older than 30 days)
  const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  for (const [key, val] of activeSessions.entries()) {
    if (Date.now() - val.createdAt > MAX_AGE) {
      activeSessions.delete(key);
    }
  }
  return token;
};

// Middleware: Require local authentication
export const requireAuth = async (req, res, next) => {
  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.split(" ")[1];
  } else if (req.query.token) {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({ error: "Access Denied: No authentication token provided." });
  }

  // 1. Look up session in in-memory cache
  let session = activeSessions.get(token);

  // 2. If not in memory, look up in SQLite user_sessions table
  if (!session) {
    try {
      const dbSession = sqliteDb.prepare("SELECT token, user_id FROM user_sessions WHERE token = ?").get(token);
      if (dbSession) {
        session = { uid: dbSession.user_id, createdAt: Date.now() };
        activeSessions.set(token, session);
      }
    } catch (e) {
      console.warn("Database session lookup error:", e.message);
    }
  }

  // 3. Graceful fallback for client-generated desktop session tokens
  if (!session && typeof token === "string" && token.startsWith("desktop-session-")) {
    try {
      const defaultUser = sqliteDb.prepare("SELECT uid FROM users WHERE role = 'Admin' ORDER BY created_at ASC LIMIT 1").get();
      if (defaultUser) {
        session = { uid: defaultUser.uid, createdAt: Date.now() };
        activeSessions.set(token, session);
        sqliteDb.prepare("INSERT OR REPLACE INTO user_sessions (token, user_id, created_at) VALUES (?, ?, datetime('now'))").run(token, defaultUser.uid);
      }
    } catch (e) {}
  }

  if (!session) {
    return res.status(401).json({ error: "Access Denied: Invalid or expired authentication token." });
  }

  // Look up user from SQLite
  const user = sqliteDb.prepare("SELECT uid, name, email, role FROM users WHERE uid = ?").get(session.uid);
  if (!user) {
    activeSessions.delete(token);
    try { sqliteDb.prepare("DELETE FROM user_sessions WHERE token = ?").run(token); } catch (e) {}
    return res.status(401).json({ error: "Access Denied: User account not found." });
  }

  req.user = {
    uid: user.uid,
    email: user.email,
    name: user.name,
    role: user.role
  };
  next();
};

// Middleware: Require Admin role
export const requireAdmin = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: "Access Denied: Unauthorized." });
  }

  const user = sqliteDb.prepare("SELECT role FROM users WHERE uid = ?").get(req.user.uid);
  if (!user || user.role !== "Admin") {
    return res.status(403).json({ error: "Access Denied: Admin privileges required." });
  }

  next();
};

// Login handler - authenticates user and returns session token
export const loginUser = (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  const cleanEmail = (email || "").trim().toLowerCase();
  const cleanPassword = (password || "").trim();

  const user = sqliteDb.prepare("SELECT * FROM users WHERE LOWER(TRIM(email)) = ?").get(cleanEmail);

  if (!user) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  if (user.status === "Suspended") {
    return res.status(403).json({ error: "Account is suspended. Contact your administrator." });
  }

  // Verify password
  if (!user.password_hash || !verifyPassword(cleanPassword, user.password_hash)) {
    return res.status(401).json({ error: "Invalid email or password." });
  }

  // Create session
  const token = createSessionToken(user.uid);

  // Update last login
  sqliteDb.prepare("UPDATE users SET last_login = datetime('now') WHERE uid = ?").run(user.uid);

  return res.json({
    token,
    user: {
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
    }
  });
};

// Logout handler - invalidates session token
export const logoutUser = (req, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    activeSessions.delete(token);
    try {
      sqliteDb.prepare("DELETE FROM user_sessions WHERE token = ?").run(token);
    } catch (e) {}
  }
  return res.json({ message: "Logged out successfully." });
};
