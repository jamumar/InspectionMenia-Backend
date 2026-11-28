import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";

// Determine data directory based on OS or environment variable
const getDataDir = () => {
  if (process.env.DATA_DIR) {
    return process.env.DATA_DIR;
  }
  const appName = "InspectSafe";
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), appName);
  } else if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", appName);
  } else {
    // Linux / Cloud container (Render, Railway, Docker, etc.)
    if (fs.existsSync("/data")) {
      return "/data";
    }
    return path.join(process.cwd(), "data");
  }
};

const DATA_DIR = getDataDir();

// Ensure directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  console.log(`Created InspectSafe data directory: ${DATA_DIR}`);
}

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "inspectsafe.db");
console.log(`SQLite database path: ${DB_PATH}`);

// Initialize database connection
const sqliteDb = new Database(DB_PATH);

// Enable WAL mode for better concurrent read performance
sqliteDb.pragma("journal_mode = WAL");
sqliteDb.pragma("foreign_keys = ON");

// ─── Schema Migration ───────────────────────────────────────────────

sqliteDb.exec(`
  CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT 'Inspector',
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT 'Senior RICS Chartered Surveyor',
    status TEXT NOT NULL DEFAULT 'Active',
    organization TEXT DEFAULT 'InspectSafe UK Ltd',
    phone TEXT DEFAULT '',
    location TEXT DEFAULT '',
    photo_url TEXT DEFAULT '',
    access TEXT DEFAULT 'Scoped access',
    permissions TEXT DEFAULT '["view_reports"]',
    last_login TEXT DEFAULT 'Never',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    address TEXT DEFAULT '',
    date TEXT DEFAULT '',
    status TEXT DEFAULT 'Draft',
    is_imported INTEGER DEFAULT 0,
    source_file_name TEXT,
    user_profile_json TEXT DEFAULT '{}',
    sections_json TEXT DEFAULT '{}',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    sender TEXT NOT NULL DEFAULT 'user',
    text TEXT NOT NULL,
    timestamp TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS password_requests (
    id TEXT PRIMARY KEY,
    name TEXT DEFAULT '',
    email TEXT NOT NULL,
    timestamp TEXT DEFAULT '',
    status TEXT DEFAULT 'Pending',
    avatar TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    resolved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(uid) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sent_reports_log (
    id TEXT PRIMARY KEY,
    report_id TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    subject TEXT DEFAULT '',
    cover_note TEXT DEFAULT '',
    format TEXT DEFAULT 'docx',
    status TEXT DEFAULT 'Sent',
    sent_at TEXT DEFAULT (datetime('now')),
    error_message TEXT
  );

  CREATE TABLE IF NOT EXISTS dropbox_connections (
    uid TEXT PRIMARY KEY,
    refresh_token TEXT,
    account_id TEXT,
    email TEXT,
    name TEXT,
    root_namespace TEXT,
    linked_at TEXT
  );
`);

// Safe migration: remove legacy FOREIGN KEY constraint on dropbox_connections if present
try {
  const tableRow = sqliteDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='dropbox_connections'").get();
  if (tableRow && tableRow.sql && tableRow.sql.toUpperCase().includes("FOREIGN KEY")) {
    sqliteDb.pragma("foreign_keys = OFF");
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS dropbox_connections_clean (
        uid TEXT PRIMARY KEY,
        refresh_token TEXT,
        account_id TEXT,
        email TEXT,
        name TEXT,
        root_namespace TEXT,
        linked_at TEXT
      );
      INSERT OR IGNORE INTO dropbox_connections_clean SELECT uid, refresh_token, account_id, email, name, root_namespace, linked_at FROM dropbox_connections;
      DROP TABLE dropbox_connections;
      ALTER TABLE dropbox_connections_clean RENAME TO dropbox_connections;
    `);
    sqliteDb.pragma("foreign_keys = ON");
    console.log("[SQLite] Migrated dropbox_connections table to remove foreign key restriction.");
  }
} catch (migErr) {
  console.warn("[SQLite] Migration check for dropbox_connections:", migErr.message);
}

// ─── Helper: Generate UUID ─────────────────────────────────────────

export const generateId = () => crypto.randomUUID();

// ─── Helper: Hash password (simple bcrypt-like with crypto) ────────

export const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return `${salt}:${hash}`;
};

export const verifyPassword = (password, storedHash) => {
  try {
    if (!storedHash || typeof storedHash !== "string") return false;
    // Allow direct match if stored as plain text fallback
    if (storedHash === password) return true;
    if (!storedHash.includes(":")) return false;
    const [salt, hash] = storedHash.split(":");
    const testHash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
    return hash === testHash;
  } catch (e) {
    return false;
  }
};

// ─── Seed Default Admin User ────────────────────────────────────────

// ─── Seed Default Users ────────────────────────────────────────────

const seedDefaultUsers = () => {
  const defaultAccounts = [
    {
      email: "admin@inspectsafe.co.uk",
      name: "Admin",
      password: "admin123",
      role: "Admin",
      access: "Full access",
      permissions: JSON.stringify(["view_reports", "manage_users", "delete_records", "export_pdf", "open_word"])
    },
    {
      email: "admin@inspectsafe.local",
      name: "Admin",
      password: "admin123",
      role: "Admin",
      access: "Full access",
      permissions: JSON.stringify(["view_reports", "manage_users", "delete_records", "export_pdf", "open_word"])
    },
    {
      email: "surveyor@inspectsafe.co.uk",
      name: "Senior Surveyor",
      password: "surveyor123",
      role: "Senior RICS Chartered Surveyor",
      access: "Scoped access",
      permissions: JSON.stringify(["view_reports", "export_pdf", "open_word"])
    },
    {
      email: "surveyor@inspectsafe.local",
      name: "Senior Surveyor",
      password: "surveyor123",
      role: "Senior RICS Chartered Surveyor",
      access: "Scoped access",
      permissions: JSON.stringify(["view_reports", "export_pdf", "open_word"])
    },
    {
      email: "umar2491812@gmail.com",
      name: "Admin (Umar)",
      password: "lockno88",
      role: "Admin",
      access: "Full access",
      permissions: JSON.stringify(["view_reports", "manage_users", "delete_records", "export_pdf", "open_word"])
    }
  ];

  for (const acc of defaultAccounts) {
    const existing = sqliteDb.prepare("SELECT uid, password_hash FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM(?))").get(acc.email);
    const hash = hashPassword(acc.password);
    if (!existing) {
      const uid = generateId();
      sqliteDb.prepare(`
        INSERT INTO users (uid, name, email, password_hash, role, status, organization, access, permissions)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uid,
        acc.name,
        acc.email.toLowerCase().trim(),
        hash,
        acc.role,
        "Active",
        "InspectSafe UK Ltd",
        acc.access,
        acc.permissions
      );
      console.log(`Seeded user: ${acc.email} (${acc.role})`);
    } else if (!existing.password_hash) {
      // Only set initial password if account has no password yet (never overwrite custom/reset passwords!)
      sqliteDb.prepare("UPDATE users SET password_hash = ? WHERE uid = ?").run(hash, existing.uid);
    }
  }
};

seedDefaultUsers();

// ─── Setting Helpers ────────────────────────────────────────────────

export const getSetting = (key) => {
  const row = sqliteDb.prepare("SELECT value FROM app_settings WHERE key = ?").get(key);
  return row ? row.value : null;
};

export const setSetting = (key, value) => {
  sqliteDb.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value);
};

export { sqliteDb, DATA_DIR, DB_PATH };
export default sqliteDb;
