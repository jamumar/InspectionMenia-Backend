import axios from "axios";
import crypto from "crypto";
import { sqliteDb, generateId, hashPassword } from "../config/sqliteDb.js";
import { createSessionToken } from "../middleware/auth.js";

const ALGORITHM = "aes-256-cbc";

// In-memory holder for completed browser-based Dropbox login
let latestDropboxLogin = null;

// optimized cache configurations
const directoryCache = new Map();
const thumbnailCache = new Map();
const CACHE_TTL = 3 * 60 * 1000; // 3 minutes

const cleanExpiredCache = () => {
  const now = Date.now();
  for (const [key, value] of directoryCache.entries()) {
    if (value.expiresAt < now) {
      directoryCache.delete(key);
    }
  }
};

// Helper: Get Encryption Key Buffer
const getEncryptionKey = () => {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    // Development fallback key
    return crypto.createHash("sha256").update("inspectsafe-dev-encryption-key-pass").digest();
  }
  if (key.length === 64) {
    return Buffer.from(key, "hex");
  }
  return crypto.createHash("sha256").update(key).digest();
};

// Helper: Encrypt
const encrypt = (text) => {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  return `${iv.toString("hex")}:${encrypted}`;
};

// Helper: Decrypt
const decrypt = (encryptedText) => {
  const key = getEncryptionKey();
  const [ivHex, encryptedHex] = encryptedText.split(":");
  if (!ivHex || !encryptedHex) {
    throw new Error("Invalid cipher text format");
  }
  const iv = Buffer.from(ivHex, "hex");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  let decrypted = decipher.update(encryptedHex, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
};

// Helper: Get active Dropbox configuration (prioritizes local SQLite settings over .env)
const getDropboxConfig = () => {
  let appKey = process.env.DROPBOX_APP_KEY || "mock_key";
  let appSecret = process.env.DROPBOX_APP_SECRET || "mock_secret";
  let redirectUri = process.env.DROPBOX_REDIRECT_URI || "http://localhost:5000/auth/dropbox/callback";

  try {
    const keyRow = sqliteDb.prepare("SELECT value FROM app_settings WHERE key = 'dropbox_app_key'").get();
    if (keyRow?.value && keyRow.value.trim()) appKey = keyRow.value.trim();

    const secretRow = sqliteDb.prepare("SELECT value FROM app_settings WHERE key = 'dropbox_app_secret'").get();
    if (secretRow?.value && secretRow.value.trim()) appSecret = secretRow.value.trim();

    const uriRow = sqliteDb.prepare("SELECT value FROM app_settings WHERE key = 'dropbox_redirect_uri'").get();
    if (uriRow?.value && uriRow.value.trim()) redirectUri = uriRow.value.trim();
  } catch (err) {
    // fallback
  }

  return { appKey, appSecret, redirectUri };
};

// Helper: Retrieve active Dropbox connection (by user UID, or practice-wide default, or latest connected)
export const getDropboxConnectionForUser = (uid) => {
  try {
    if (uid) {
      const row = sqliteDb.prepare("SELECT * FROM dropbox_connections WHERE uid = ?").get(uid);
      if (row && row.refresh_token) return row;
    }
    const defaultRow = sqliteDb.prepare("SELECT * FROM dropbox_connections WHERE uid = 'practice_default'").get();
    if (defaultRow && defaultRow.refresh_token) return defaultRow;

    return sqliteDb.prepare("SELECT * FROM dropbox_connections WHERE refresh_token IS NOT NULL ORDER BY rowid DESC LIMIT 1").get();
  } catch (e) {
    console.error("Error looking up Dropbox connection:", e);
    return null;
  }
};

// Helper: Swap refresh token for access token
const getAccessToken = async (refreshToken) => {
  const { appKey, appSecret } = getDropboxConfig();
  const params = new URLSearchParams();
  params.append("refresh_token", refreshToken);
  params.append("grant_type", "refresh_token");
  params.append("client_id", appKey);
  params.append("client_secret", appSecret);

  const response = await axios.post("https://api.dropboxapi.com/oauth2/token", params, {
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
  });
  return response.data.access_token;
};

/**
 * 1. GET /auth/dropbox
 * Start OAuth flow. Supporting ?mode=login or ?mode=link&uid=xxx.
 */
export const redirectToDropbox = async (req, res, next) => {
  try {
    const { mode = "login", uid, origin } = req.query;

    if (mode === "link" && !uid) {
      return res.status(400).json({ error: "Missing required query parameter 'uid' for link mode" });
    }

    // Pack mode, uid, and origin into a state object
    const stateObj = {
      mode,
      uid: uid || null,
      origin: origin || null,
      timestamp: Date.now()
    };

    // Encrypt the state object to avoid CSRF and preserve context
    const state = encodeURIComponent(encrypt(JSON.stringify(stateObj)));
    
    const { appKey: clientKey, redirectUri } = getDropboxConfig();

    const authorizeUrl = `https://www.dropbox.com/oauth2/authorize?client_id=${clientKey}&response_type=code&token_access_type=offline&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
    
    res.redirect(authorizeUrl);
  } catch (error) {
    next(error);
  }
};

/**
 * 2. GET /auth/dropbox/callback
 * Handle redirect from Dropbox.
 */
export const handleCallback = async (req, res, next) => {
  try {
    const { code, state, error: oauthError, error_description } = req.query;

    if (oauthError) {
      return res.status(400).send(`Dropbox OAuth Error: ${error_description || oauthError}`);
    }
    if (!code || !state) {
      return res.status(400).send("Missing authorization code or state token.");
    }

    // Recover the state object by decrypting the state token
    let stateObj;
    try {
      stateObj = JSON.parse(decrypt(decodeURIComponent(state)));
    } catch (err) {
      return res.status(400).send("Invalid OAuth state verification token.");
    }

    const { mode, uid: providedUid, origin: providedOrigin } = stateObj;

    // Exchange the Auth Code for tokens
    const { appKey, appSecret, redirectUri } = getDropboxConfig();
    const params = new URLSearchParams();
    params.append("code", code);
    params.append("grant_type", "authorization_code");
    params.append("client_id", appKey);
    params.append("client_secret", appSecret);
    params.append("redirect_uri", redirectUri);

    const tokenResponse = await axios.post("https://api.dropboxapi.com/oauth2/token", params, {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });

    const tokenData = tokenResponse.data;
    if (!tokenData.refresh_token) {
      return res.status(500).send("Dropbox did not return a refresh token. Make sure OAuth requested token_access_type=offline.");
    }

    // Fetch Dropbox user details
    const accountResponse = await axios.post(
      "https://api.dropboxapi.com/2/users/get_current_account",
      {},
      {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
      }
    );

    const account = accountResponse.data;
    const encryptedRefreshToken = encrypt(tokenData.refresh_token);

    const connectionData = {
      refreshToken: encryptedRefreshToken,
      accountId: account.account_id,
      email: account.email,
      name: account.name.display_name,
      rootNamespace: account.root_info.root_namespace_id,
      linkedAt: new Date().toLocaleDateString(),
    };

    let targetUid = providedUid || null;

    // If mode is login, find or create the user in SQLite and issue session token
    let sessionToken = null;
    let authUser = null;
    if (mode === "login" || !providedUid) {
      let user = sqliteDb.prepare("SELECT * FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM(?))").get(account.email);
      if (!user) {
        const uid = generateId();
        sqliteDb.prepare(`
          INSERT INTO users (uid, name, email, password_hash, role, status, organization, permissions)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          uid,
          account.name.display_name || "Surveyor",
          account.email.toLowerCase().trim(),
          hashPassword("dropbox-sso-" + Date.now()),
          "Senior RICS Chartered Surveyor",
          "Active",
          "InspectSafe UK Ltd",
          JSON.stringify(["view_reports", "export_pdf", "open_word"])
        );
        user = sqliteDb.prepare("SELECT * FROM users WHERE uid = ?").get(uid);
      }
      targetUid = user.uid;
      sessionToken = createSessionToken(user.uid);
      authUser = {
        uid: user.uid,
        name: user.name,
        email: user.email,
        role: user.role,
        organization: user.organization || "InspectSafe UK Ltd",
        permissions: JSON.parse(user.permissions || "[]")
      };

      // Store in memory for the desktop app to poll and retrieve
      latestDropboxLogin = {
        token: sessionToken,
        user: authUser,
        timestamp: Date.now()
      };
      console.log(`Dropbox login successful for: ${user.email} (token issued)`);
    } else {
      // mode === 'link': verify if user exists or fallback gracefully
      const existingUser = sqliteDb.prepare("SELECT uid FROM users WHERE uid = ?").get(providedUid);
      if (existingUser) {
        targetUid = existingUser.uid;
      } else {
        const userByEmail = sqliteDb.prepare("SELECT uid FROM users WHERE LOWER(TRIM(email)) = LOWER(TRIM(?))").get(account.email);
        if (userByEmail) {
          targetUid = userByEmail.uid;
        } else {
          const fallbackUser = sqliteDb.prepare("SELECT uid FROM users ORDER BY CASE WHEN role = 'Admin' THEN 1 ELSE 2 END, rowid ASC LIMIT 1").get();
          targetUid = fallbackUser ? fallbackUser.uid : (providedUid || "practice_default");
        }
      }
    }

    // Save Dropbox credentials to SQLite (both for targetUid and for practice_default firm-wide access)
    const saveConnectionRow = (uidKey) => {
      sqliteDb.prepare(`
        INSERT INTO dropbox_connections (uid, refresh_token, account_id, email, name, root_namespace, linked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(uid) DO UPDATE SET 
          refresh_token = excluded.refresh_token,
          account_id = excluded.account_id,
          email = excluded.email,
          name = excluded.name,
          root_namespace = excluded.root_namespace,
          linked_at = excluded.linked_at
      `).run(
        uidKey,
        connectionData.refreshToken,
        connectionData.accountId,
        connectionData.email,
        connectionData.name,
        connectionData.rootNamespace,
        connectionData.linkedAt
      );
    };

    if (targetUid) {
      saveConnectionRow(targetUid);
    }
    saveConnectionRow("practice_default");
    console.log(`Saved Dropbox connection in SQLite for uid: ${targetUid} and practice_default`);

    // Render beautiful success page in the user's browser
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>InspectSafe - Dropbox Authentication Successful</title>
        <style>
          body {
            margin: 0;
            padding: 20px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            background: #09090b;
            color: #f4f4f5;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            box-sizing: border-box;
          }
          .card {
            background: #16161a;
            border: 1px solid #27272a;
            padding: 44px 36px;
            border-radius: 28px;
            text-align: center;
            max-width: 440px;
            width: 100%;
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
          }
          .badge {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 64px;
            height: 64px;
            background: #0061FE;
            border-radius: 20px;
            margin-bottom: 24px;
            box-shadow: 0 10px 25px rgba(0, 97, 254, 0.35);
          }
          h1 {
            font-size: 22px;
            font-weight: 700;
            margin: 0 0 10px;
            letter-spacing: -0.02em;
          }
          p {
            color: #a1a1aa;
            font-size: 13px;
            line-height: 1.6;
            margin: 0 0 24px;
          }
          .user-pill {
            background: #202024;
            border: 1px solid #2e2e33;
            padding: 8px 16px;
            border-radius: 12px;
            display: inline-block;
            margin-bottom: 24px;
            font-size: 12px;
            color: #38bdf8;
            font-weight: 600;
          }
          .btn {
            display: block;
            width: 100%;
            background: #0061FE;
            color: #fff;
            font-weight: 600;
            font-size: 13px;
            padding: 13px 20px;
            border-radius: 14px;
            text-decoration: none;
            border: none;
            cursor: pointer;
            box-sizing: border-box;
            transition: background 0.15s;
          }
          .btn:hover { background: #0052d9; }
          .hint {
            margin-top: 18px;
            font-size: 11px;
            color: #71717a;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="badge">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 6L9 17l-5-5"/>
            </svg>
          </div>
          <h1>Signed in with Dropbox!</h1>
          <p>Authentication complete. Your session has been created and synced with the desktop application.</p>
          <div class="user-pill">${account.name.display_name} (${account.email})</div>
          <button class="btn" onclick="window.close()">Return to InspectSafe App</button>
          <div class="hint">This browser tab will close automatically in a moment...</div>
        </div>
        <script>
          setTimeout(function() {
            try { window.close(); } catch(e) {}
          }, 2500);
        </script>
      </body>
      </html>
    `);
  } catch (error) {
    console.error("Dropbox callback failed:", error.response?.data || error);
    res.status(500).send("Dropbox Authorization Failed.");
  }
};

/**
 * Polling endpoint for desktop app to pick up completed browser login
 * GET /api/dropbox/latest-login
 */
export const getLatestLogin = (req, res) => {
  if (latestDropboxLogin && (Date.now() - latestDropboxLogin.timestamp < 120000)) {
    const data = { ...latestDropboxLogin };
    latestDropboxLogin = null; // consume once
    return res.json({ authenticated: true, token: data.token, user: data.user });
  }
  return res.json({ authenticated: false });
};

/**
 * 3. GET /api/dropbox/me
 * Retrieve connected account status. Protected by requireAuth.
 */
export const getCurrentConnection = async (req, res, next) => {
  try {
    const uid = req.user?.uid;
    const row = getDropboxConnectionForUser(uid);

    if (!row) {
      return res.json({ connected: false });
    }

    res.json({
      connected: true,
      name: row.name,
      email: row.email,
      linkedAt: row.linked_at,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 4. GET /api/dropbox/files
 * Fetch directory contents. Query parameters: ?path=/Interior
 */
export const listFiles = async (req, res, next) => {
  try {
    const uid = req.user?.uid;
    const path = req.query.path || ""; // Default is root directory
    const cursor = req.query.cursor || "";
    
    cleanExpiredCache();
    const cacheKey = `${uid || "practice"}:${path}:${cursor}`;

    // Read cache only for initial listings without pagination cursor
    if (!cursor && directoryCache.has(cacheKey)) {
      const cached = directoryCache.get(cacheKey);
      if (cached.expiresAt > Date.now()) {
        console.log(`Serving cached folder list for: ${path}`);
        return res.json(cached.data);
      }
    }

    const row = getDropboxConnectionForUser(uid);

    if (!row) {
      return res.status(401).json({ error: "Dropbox account is not connected." });
    }

    // Decrypt the refresh token
    const refreshToken = decrypt(row.refresh_token);
    
    // Acquire temporary access token
    const accessToken = await getAccessToken(refreshToken);

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    };

    if (row.root_namespace) {
      headers["Dropbox-API-Path-Root"] = JSON.stringify({
        ".tag": "root",
        root: row.root_namespace,
      });
    }

    let response;
    if (cursor) {
      // Continue fetching paginated folder entries
      response = await axios.post(
        "https://api.dropboxapi.com/2/files/list_folder/continue",
        { cursor },
        { headers }
      );
    } else {
      // Initial list request with high performance threshold limit of 100
      response = await axios.post(
        "https://api.dropboxapi.com/2/files/list_folder",
        {
          path: path,
          recursive: false,
          limit: 100
        },
        { headers }
      );
    }

    const responseData = {
      success: true,
      entries: response.data.entries,
      has_more: response.data.has_more,
      cursor: response.data.cursor
    };

    // Store listing data in cache (only for non-paginated queries)
    if (!cursor) {
      directoryCache.set(cacheKey, {
        data: responseData,
        expiresAt: Date.now() + CACHE_TTL
      });
    }

    res.json(responseData);
  } catch (error) {
    console.error("Dropbox listFiles failed:", error.response?.data || error);
    res.status(500).json(error.response?.data || { error: "Failed to list folders from Dropbox" });
  }
};

/**
 * 5. POST /api/dropbox/disconnect
 * Disconnect/Unlink Dropbox account. Protected.
 */
export const disconnect = async (req, res, next) => {
  try {
    const uid = req.user?.uid;
    if (uid) {
      sqliteDb.prepare("DELETE FROM dropbox_connections WHERE uid = ?").run(uid);
    }
    sqliteDb.prepare("DELETE FROM dropbox_connections WHERE uid = 'practice_default'").run();
    directoryCache.clear();
    thumbnailCache.clear();
    res.json({
      success: true,
      message: "Dropbox connection removed successfully.",
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 6. GET /api/dropbox/view
 * Fetch a direct temporary download link from Dropbox and redirect to it.
 */
export const viewFile = async (req, res, next) => {
  try {
    const uid = req.user?.uid;
    const { path: filePath } = req.query;

    if (!filePath) {
      return res.status(400).json({ error: "Missing required query parameter: path" });
    }

    const row = getDropboxConnectionForUser(uid);

    if (!row) {
      return res.status(401).json({ error: "Dropbox account is not connected." });
    }

    // Decrypt the refresh token
    const refreshToken = decrypt(row.refresh_token);
    
    // Acquire temporary access token
    const accessToken = await getAccessToken(refreshToken);

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    };

    if (row.root_namespace) {
      headers["Dropbox-API-Path-Root"] = JSON.stringify({
        ".tag": "root",
        root: row.root_namespace,
      });
    }

    // Call Dropbox to get temporary link
    const response = await axios.post(
      "https://api.dropboxapi.com/2/files/get_temporary_link",
      {
        path: filePath,
      },
      { headers }
    );

    // Redirect the browser to the temporary link CDN url
    res.redirect(response.data.link);
  } catch (error) {
    console.error("Dropbox viewFile failed:", error.response?.data || error);
    res.status(500).json(error.response?.data || { error: "Failed to fetch file view link from Dropbox" });
  }
};

/**
 * 7. GET /api/dropbox/thumbnail
 * Stream downscaled image thumbnail from Dropbox for faster client preview loads.
 */
export const getThumbnail = async (req, res, next) => {
  try {
    const uid = req.user?.uid;
    const { path: filePath } = req.query;

    if (!filePath) {
      return res.status(400).json({ error: "Missing required query parameter: path" });
    }

    const thumbnailCacheKey = `${uid || "practice"}:${filePath}`;
    if (thumbnailCache.has(thumbnailCacheKey)) {
      console.log(`Serving cached thumbnail binary for: ${filePath}`);
      const cachedBuffer = thumbnailCache.get(thumbnailCacheKey);
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Cache-Control", "public, max-age=86400"); // 1 day browser cache
      return res.send(cachedBuffer);
    }

    const row = getDropboxConnectionForUser(uid);

    if (!row) {
      return res.status(401).json({ error: "Dropbox account is not connected." });
    }

    const refreshToken = decrypt(row.refresh_token);
    const accessToken = await getAccessToken(refreshToken);

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      "Dropbox-API-Arg": JSON.stringify({
        resource: {
          ".tag": "path",
          path: filePath
        },
        format: "jpeg",
        size: "w640h480",
        mode: "strict"
      })
    };

    if (row.root_namespace) {
      headers["Dropbox-API-Path-Root"] = JSON.stringify({
        ".tag": "root",
        root: row.root_namespace
      });
    }

    const response = await axios.post(
      "https://content.dropboxapi.com/2/files/get_thumbnail_v2",
      null,
      {
        headers,
        responseType: "arraybuffer"
      }
    );

    const buffer = Buffer.from(response.data);
    
    // Cache up to 1000 items to avoid running out of memory
    if (thumbnailCache.size < 1000) {
      thumbnailCache.set(thumbnailCacheKey, buffer);
    }

    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=86400"); // 1 day browser cache
    res.send(buffer);
  } catch (error) {
    console.error("Dropbox getThumbnail failed, falling back to redirect:", error.response?.data || error);
    // Fallback: redirect to direct viewFile using req.query.path to avoid block-scoping ReferenceError
    res.redirect(`/api/dropbox/view?path=${encodeURIComponent(req.query.path || "")}&token=${req.query.token || ""}`);
  }
};
