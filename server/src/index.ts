// Express bootstrap — wires DB, routes, CORS, JSON middleware, health check.
import "dotenv/config";
import express from "express";
import cors from "cors";
import authRoutes from "./routes/auth.js";
import eventRoutes from "./routes/events.js";
import zoneRoutes from "./routes/zones.js";
import { db } from "./db.js";

const app = express();
const PORT = Number(process.env.PORT || 4000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";

app.use(
  cors({
    origin: CLIENT_ORIGIN.split(",").map((s) => s.trim()),
    credentials: false,
  }),
);
app.use(express.json({ limit: "256kb" }));

// Structured request log (method, path, status, ms).
app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => {
    const ms = Date.now() - started;
    // eslint-disable-next-line no-console
    console.log(
      `[${new Date().toISOString()}] ${req.method} ${req.originalUrl} → ${res.statusCode} (${ms}ms)`,
    );
  });
  next();
});

app.get("/api/health", (_req, res) => {
  const users = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  const events = db.prepare("SELECT COUNT(*) AS n FROM wrong_way_events").get() as { n: number };
  const zones = db.prepare("SELECT COUNT(*) AS n FROM diversion_zones").get() as { n: number };
  res.json({
    status: "ok",
    time: new Date().toISOString(),
    counts: { users: users.n, events: events.n, zones: zones.n },
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/events", eventRoutes);
app.use("/api/zones", zoneRoutes);

// 404 for unknown /api routes (so the client can distinguish routing bugs
// from server errors).
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Unknown API route" });
});

// Generic error handler.
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    // eslint-disable-next-line no-console
    console.error("Unhandled error:", err);
    res.status(500).json({ error: err.message || "Internal server error" });
  },
);

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`\n  Wrong-Way Watch API listening on http://localhost:${PORT}`);
  // eslint-disable-next-line no-console
  console.log(`  Accepting CORS from: ${CLIENT_ORIGIN}`);
  // eslint-disable-next-line no-console
  console.log(`  Health check: http://localhost:${PORT}/api/health\n`);
});
