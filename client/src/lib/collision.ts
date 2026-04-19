// Closest-Point-of-Approach collision prediction between user and intruder.
// We assume linear motion over the prediction horizon (a few seconds).
import type { LatLng } from "./geo";
import { haversine, toRad } from "./geo";

export type CollisionResult = {
  willCollide: boolean;
  ttcSec: number;       // time to closest approach
  cpaMeters: number;    // closest approach distance
  currentDistance: number;
};

// Convert a heading (deg) + speed (m/s) to meter/second velocity vector in
// local east/north coordinates.
function headingToVel(headingDeg: number, speedMs: number): { e: number; n: number } {
  const rad = toRad(headingDeg);
  return { e: Math.sin(rad) * speedMs, n: Math.cos(rad) * speedMs };
}

// Convert a latlng delta to local east/north meters relative to ref.
function deltaToMeters(ref: LatLng, p: LatLng): { e: number; n: number } {
  const R = 6371000;
  const e = ((p.lng - ref.lng) * Math.PI) / 180 * Math.cos((ref.lat * Math.PI) / 180) * R;
  const n = ((p.lat - ref.lat) * Math.PI) / 180 * R;
  return { e, n };
}

export function predictCollision(
  user: { pos: LatLng; heading: number; speed: number },
  other: { pos: LatLng; heading: number; speed: number },
  opts: { ttcMaxSec?: number; cpaThresholdM?: number } = {},
): CollisionResult {
  const ttcMax = opts.ttcMaxSec ?? 20;
  const cpaThresh = opts.cpaThresholdM ?? 25;

  const rel = deltaToMeters(user.pos, other.pos); // r0 = other - user
  const vU = headingToVel(user.heading, user.speed);
  const vO = headingToVel(other.heading, other.speed);
  const vR = { e: vO.e - vU.e, n: vO.n - vU.n }; // relative velocity

  const v2 = vR.e * vR.e + vR.n * vR.n;
  const currentDistance = haversine(user.pos, other.pos);

  if (v2 < 0.01) {
    return { willCollide: false, ttcSec: Infinity, cpaMeters: currentDistance, currentDistance };
  }
  // t* minimising |r0 + vR t|^2
  const t = -(rel.e * vR.e + rel.n * vR.n) / v2;
  if (t < 0) {
    // closing point already passed — they're separating
    return { willCollide: false, ttcSec: Infinity, cpaMeters: currentDistance, currentDistance };
  }
  const cx = rel.e + vR.e * t;
  const cy = rel.n + vR.n * t;
  const cpa = Math.sqrt(cx * cx + cy * cy);
  const willCollide = t <= ttcMax && cpa <= cpaThresh;
  return { willCollide, ttcSec: t, cpaMeters: cpa, currentDistance };
}
