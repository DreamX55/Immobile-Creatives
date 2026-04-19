// SQLite database layer. Creates tables on first run, exposes prepared
// statements for hot paths (auth lookups, event ingest, zones).
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = process.env.DB_PATH || "./data/wrong-way-watch.db";

// Ensure ./data exists before sqlite tries to open a file in it.
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    email      TEXT    NOT NULL UNIQUE,
    pw_hash    TEXT    NOT NULL,
    role       TEXT    NOT NULL CHECK (role IN ('operator', 'rider')),
    display_name TEXT,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
  );

  CREATE TABLE IF NOT EXISTS diversion_zones (
    id         TEXT    PRIMARY KEY,
    name       TEXT    NOT NULL,
    lat        REAL    NOT NULL,
    lng        REAL    NOT NULL,
    radius_m   INTEGER NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
  );

  CREATE TABLE IF NOT EXISTS wrong_way_events (
    id          TEXT    PRIMARY KEY,
    vehicle_id  TEXT    NOT NULL,
    lat         REAL    NOT NULL,
    lng         REAL    NOT NULL,
    delta_deg   REAL    NOT NULL,
    heading_deg REAL    NOT NULL,
    speed_ms    REAL    NOT NULL,
    resolved    INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
    resolved_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_events_created ON wrong_way_events(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_events_unresolved ON wrong_way_events(resolved, created_at DESC);
`);

export type UserRow = {
  id: number;
  email: string;
  pw_hash: string;
  role: "operator" | "rider";
  display_name: string | null;
  created_at: number;
};

export type ZoneRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radius_m: number;
  created_by: number | null;
  created_at: number;
};

export type EventRow = {
  id: string;
  vehicle_id: string;
  lat: number;
  lng: number;
  delta_deg: number;
  heading_deg: number;
  speed_ms: number;
  resolved: number;
  created_at: number;
  resolved_at: number | null;
};

// --- Prepared statements (re-used across requests) ---

export const q = {
  userByEmail: db.prepare<string, UserRow>(
    `SELECT * FROM users WHERE email = ?`,
  ),
  userById: db.prepare<number, UserRow>(
    `SELECT * FROM users WHERE id = ?`,
  ),
  insertUser: db.prepare(
    `INSERT INTO users (email, pw_hash, role, display_name)
     VALUES (?, ?, ?, ?)`,
  ),

  listZones: db.prepare<[], ZoneRow>(
    `SELECT * FROM diversion_zones ORDER BY created_at DESC`,
  ),
  insertZone: db.prepare(
    `INSERT INTO diversion_zones (id, name, lat, lng, radius_m, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ),
  deleteZone: db.prepare(`DELETE FROM diversion_zones WHERE id = ?`),
  clearZones: db.prepare(`DELETE FROM diversion_zones`),

  listRecentEvents: db.prepare<number, EventRow>(
    `SELECT * FROM wrong_way_events
     WHERE created_at >= ?
     ORDER BY created_at DESC
     LIMIT 200`,
  ),
  listUnresolvedEvents: db.prepare<[], EventRow>(
    `SELECT * FROM wrong_way_events
     WHERE resolved = 0
     ORDER BY created_at DESC
     LIMIT 200`,
  ),
  insertEvent: db.prepare(
    `INSERT OR IGNORE INTO wrong_way_events
     (id, vehicle_id, lat, lng, delta_deg, heading_deg, speed_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ),
  resolveEvent: db.prepare(
    `UPDATE wrong_way_events
     SET resolved = 1, resolved_at = strftime('%s','now') * 1000
     WHERE id = ? AND resolved = 0`,
  ),
  resolveByVehicle: db.prepare(
    `UPDATE wrong_way_events
     SET resolved = 1, resolved_at = strftime('%s','now') * 1000
     WHERE vehicle_id = ? AND resolved = 0`,
  ),
};
