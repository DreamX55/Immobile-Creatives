// Diversion zone CRUD — used by operators to mark road-works areas where
// opposing flow should be suppressed.
import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { q } from "../db.js";
import { requireAuth, requireRole, type AuthedRequest } from "../auth.js";

const router = Router();

const zoneSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  radiusM: z.number().int().positive().max(5000),
});

// Anyone authenticated can list (riders need zones for context too).
router.get("/", requireAuth, (_req, res) => {
  const rows = q.listZones.all();
  res.json({
    zones: rows.map((r) => ({
      id: r.id,
      name: r.name,
      lat: r.lat,
      lng: r.lng,
      radiusM: r.radius_m,
      createdAt: r.created_at,
    })),
  });
});

router.post("/", requireAuth, requireRole("operator"), (req: AuthedRequest, res) => {
  const parsed = zoneSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid zone payload", issues: parsed.error.issues });
  }
  const id = `z-${randomUUID()}`;
  const name = parsed.data.name ?? `Road-works ${new Date().toLocaleTimeString()}`;
  q.insertZone.run(
    id,
    name,
    parsed.data.lat,
    parsed.data.lng,
    parsed.data.radiusM,
    req.user!.id,
  );
  res.status(201).json({
    zone: {
      id,
      name,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      radiusM: parsed.data.radiusM,
      createdAt: Date.now(),
    },
  });
});

router.delete("/:id", requireAuth, requireRole("operator"), (req, res) => {
  const info = q.deleteZone.run(req.params.id);
  res.json({ deleted: info.changes });
});

router.delete("/", requireAuth, requireRole("operator"), (_req, res) => {
  const info = q.clearZones.run();
  res.json({ deleted: info.changes });
});

export default router;
