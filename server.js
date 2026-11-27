import "dotenv/config";
import express from "express";
import cors from "cors";
import morgan from "morgan";

// Import SQLite initialization (must be before controllers to ensure schema exists)
import "./config/sqliteDb.js";

import reportRoutes from "./routes/reportRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import dropboxRoutes from "./routes/dropboxRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import emailRoutes from "./routes/emailRoutes.js";
import { loginUser, logoutUser } from "./middleware/auth.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";

const app = express();

// HTTP Request Logger Middleware
if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
} else {
  app.use(morgan("combined"));
}

// Global middlewares - allow all origins for desktop app (local use only)
app.use(cors({
  origin: true,
  credentials: true
}));
app.use(express.json({ limit: "50mb" })); // Increased limit for DOCX attachments in emails

// Auth endpoints (public)
app.post("/api/auth/login", loginUser);
app.post("/api/auth/logout", logoutUser);

// API Base Endpoints (protected)
app.use("/api/reports", reportRoutes);
app.use("/api/reports", emailRoutes); // Email routes are nested under reports
app.use("/api/chat", chatRoutes);
app.use("/api/user", userRoutes);
app.use("/api/admin", adminRoutes);
app.use("/", dropboxRoutes);

// Health check endpoints
app.get(["/", "/api/health"], (req, res) => {
  res.json({ 
    status: "healthy", 
    message: "InspectSafe API Server is running",
    mode: process.env.NODE_ENV || "production",
    version: "2.0.0",
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// Middleware for handling undefined routes (404)
app.use(notFound);

// Middleware for intercepting all application exceptions (500)
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || "0.0.0.0";

app.listen(PORT, HOST, () => {
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`  🛡️  InspectSafe API Server v2.0.0`);
  console.log(`  📡  Running on http://${HOST}:${PORT}`);
  console.log(`  💾  Data stored in SQLite database`);
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`);
});
