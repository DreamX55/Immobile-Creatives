// Wrong-way detection with diversion-zone suppression and configurable params.
import { angleDiff, bearing, type LatLng } from "./geo";
import type { RoadWay } from "./osm";
import type { Vehicle } from "./simulation";

export const DEFAULT_ANGLE_THRESHOLD = 110;
export const DEFAULT_STREAK_NEEDED = 4;
export const MIN_SPEED = 2;

export type DiversionZone = {
  id: string;
  name: string;
  // simple circular zone: center + radius (meters). Easy to draw and test.
  center: LatLng;
  radiusM: number;
};

export type DetectionParams = {
  angleThreshold: number;
  streakNeeded: number;
  zones: DiversionZone[];
};

export type DetectionState = {
  streak: number;
  flagged: boolean;
  lastDelta: number;
  suppressed: boolean; // currently inside a diversion zone
};

const stateMap = new Map<string, DetectionState>();

export function getDetectionState(id: string): DetectionState {
  let s = stateMap.get(id);
  if (!s) {
    s = { streak: 0, flagged: false, lastDelta: 0, suppressed: false };
    stateMap.set(id, s);
  }
  return s;
}

export function resetDetections() { stateMap.clear(); }

function nearestSegmentBearing(way: RoadWay, pos: LatLng): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < way.nodes.length - 1; i++) {
    const a = way.nodes[i], b = way.nodes[i + 1];
    const mx = (a.lat + b.lat) / 2, my = (a.lng + b.lng) / 2;
    const d = (mx - pos.lat) ** 2 + (my - pos.lng) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return bearing(way.nodes[best], way.nodes[best + 1]);
}

// Quick equirectangular distance for small areas (fast enough per tick).
function distMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const x = ((b.lng - a.lng) * Math.PI) / 180 * Math.cos(((a.lat + b.lat) / 2 * Math.PI) / 180);
  const y = ((b.lat - a.lat) * Math.PI) / 180;
  return Math.sqrt(x * x + y * y) * R;
}

export function isInsideAnyZone(pos: LatLng, zones: DiversionZone[]): DiversionZone | null {
  for (const z of zones) {
    if (distMeters(pos, z.center) <= z.radiusM) return z;
  }
  return null;
}

export function detect(v: Vehicle, way: RoadWay, params: DetectionParams): DetectionState {
  const s = getDetectionState(v.id);
  s.suppressed = false;

  if (!way.oneway) {
    s.streak = 0; s.flagged = false; s.lastDelta = 0; return s;
  }
  if (v.speed < MIN_SPEED) return s;

  const allowed = nearestSegmentBearing(way, v.pos);
  const delta = Math.abs(angleDiff(allowed, v.heading));
  s.lastDelta = delta;

  // Diversion zone suppression — opposing flow inside an active road-works
  // zone is expected, so we don't escalate the streak.
  const zone = isInsideAnyZone(v.pos, params.zones);
  if (zone) {
    s.suppressed = true;
    s.streak = Math.max(0, s.streak - 1);
    if (s.streak === 0) s.flagged = false;
    return s;
  }

  if (delta > params.angleThreshold) {
    s.streak += 1;
    if (s.streak >= params.streakNeeded) s.flagged = true;
  } else {
    s.streak = Math.max(0, s.streak - 1);
    if (s.streak === 0) s.flagged = false;
  }
  return s;
}
