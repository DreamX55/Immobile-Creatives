// Wrong-way event ingest + readout.
// Operators POST detected events in batches; riders GET recent events.
import { Router } from "express";
import { z } from "zod";
import { q } from "../db.js";
import { requireAuth, requireRole, type AuthedRequest } from "../auth.js";

const router = Router();

const eventSchema = z.object({
  id: z.string().min(1).max(80),
  vehicleId: z.string().min(1).max(80),
  lat: z.number().finite(),
  lng: z.number().finite(),
  deltaDeg: z.number().finite(),
  headingDeg: z.number().finite(),
  speedMs: z.number().finite().nonnegative(),
});

const ingestSchema = z.object({
  events: z.array(eventSchema).max(200).optional(),
  resolvedVehicleIds: z.array(z.string().max(80)).max(200).optional(),
});

// GET /api/events — anyone authenticated.
// ?since=<ms>   → events newer than this timestamp
// ?unresolved=1 → only currently-unresolved events
router.get("/", requireAuth, (req, res) => {
  const since = Number(req.query.since ?? 0);
  const unresolvedOnly = req.query.unresolved === "1";
  const rows = unresolvedOnly
    ? q.listUnresolvedEvents.all()
    : q.listRecentEvents.all(isFinite(since) ? since : 0);
  res.json({
    events: rows.map((r) => ({
      id: r.id,
      vehicleId: r.vehicle_id,
      lat: r.lat,
      lng: r.lng,
      deltaDeg: r.delta_deg,
      headingDeg: r.heading_deg,
      speedMs: r.speed_ms,
      resolved: r.resolved === 1,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
    })),
    serverTime: Date.now(),
  });
});

// POST /api/events — operator only. Accepts a batch of new events and/or a
// list of vehicle ids whose events should be auto-resolved (intruder no
// longer flagged client-side).
router.post("/", requireAuth, requireRole("operator"), (req: AuthedRequest, res) => {
  const parsed = ingestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid payload", issues: parsed.error.issues });
  }
  const { events = [], resolvedVehicleIds = [] } = parsed.data;

  let inserted = 0;
  let resolved = 0;

  // Run the whole batch in a single transaction for atomicity + speed.
  const tx = q.insertEvent.database.transaction(() => {
    for (const e of events) {
      const info = q.insertEvent.run(
        e.id,
        e.vehicleId,
        e.lat,
        e.lng,
        e.deltaDeg,
        e.headingDeg,
        e.speedMs,
      );
      if (info.changes > 0) inserted++;
    }
    for (const vid of resolvedVehicleIds) {
      const info = q.resolveByVehicle.run(vid);
      resolved += info.changes;
    }
  });
  tx();

  res.json({ inserted, resolved, serverTime: Date.now() });
});

// PATCH /api/events/:id/resolve — operator only.
router.patch(
  "/:id/resolve",
  requireAuth,
  requireRole("operator"),
  (req, res) => {
    const info = q.resolveEvent.run(req.params.id);
    res.json({ resolved: info.changes });
  },
);

export default router;
