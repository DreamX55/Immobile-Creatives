// Multi-vehicle GPS simulation along OSM ways, with injected wrong-way intruders.
import { bearing, interpolatePolyline, polylineLength, type LatLng } from "./geo";
import type { RoadWay } from "./osm";

export type Vehicle = {
  id: string;
  wayId: number;
  reversed: boolean;       // travels nodes in reverse order
  isWrongWay: boolean;     // ground truth: violates oneway direction
  speed: number;           // m/s
  t: number;               // [0,1] along polyline
  pos: LatLng;
  heading: number;         // deg, with GPS noise
  trueHeading: number;
  noise: number;           // bearing noise stddev in deg
};

export type SimState = {
  ways: RoadWay[];
  vehicles: Vehicle[];
  tick: number;
};

function rand(seed: { v: number }) {
  // Mulberry32
  let t = (seed.v += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function initVehicles(ways: RoadWay[], total = 30, intruders = 4, seedNum = 42): Vehicle[] {
  const seed = { v: seedNum };
  const vehicles: Vehicle[] = [];
  // Prefer longer ways for nicer playback
  const sorted = [...ways].filter(w => polylineLength(w.nodes) > 60).sort(
    (a, b) => polylineLength(b.nodes) - polylineLength(a.nodes)
  );
  if (sorted.length === 0) return [];
  const pool = sorted.slice(0, Math.max(20, Math.min(sorted.length, 80)));

  // Decide which indexes are wrong-way intruders
  const wrongIdx = new Set<number>();
  while (wrongIdx.size < Math.min(intruders, total)) {
    wrongIdx.add(Math.floor(rand(seed) * total));
  }

  for (let i = 0; i < total; i++) {
    const way = pool[Math.floor(rand(seed) * pool.length)];
    const isWrong = wrongIdx.has(i);
    // For wrong-way: on a oneway road traverse reversed; if not oneway, force reversed AND mark wrong only when oneway.
    let reversed: boolean;
    let truelyWrong: boolean;
    if (isWrong) {
      // Try to pick a oneway way for clearer wrong-way demo
      const onewayPool = pool.filter(w => w.oneway);
      const targetWay = onewayPool.length > 0 ? onewayPool[Math.floor(rand(seed) * onewayPool.length)] : way;
      reversed = true;
      truelyWrong = targetWay.oneway; // only truly wrong if oneway
      const t0 = 0.7 + rand(seed) * 0.25;
      const { pos } = interpolatePolyline(targetWay.nodes, t0);
      vehicles.push({
        id: `intruder-${i}`,
        wayId: targetWay.id,
        reversed,
        isWrongWay: truelyWrong,
        speed: 6 + rand(seed) * 6,
        t: t0,
        pos,
        heading: 0,
        trueHeading: 0,
        noise: 6 + rand(seed) * 6,
      });
    } else {
      reversed = rand(seed) < 0.5 && !way.oneway;
      const t0 = rand(seed) * 0.9;
      const { pos } = interpolatePolyline(way.nodes, t0);
      vehicles.push({
        id: `veh-${i}`,
        wayId: way.id,
        reversed,
        isWrongWay: false,
        speed: 5 + rand(seed) * 8,
        t: t0,
        pos,
        heading: 0,
        trueHeading: 0,
        noise: 4 + rand(seed) * 5,
      });
    }
  }
  return vehicles;
}

function gauss(seed: { v: number }, sigma: number) {
  // Box-Muller using mulberry32
  const u1 = Math.max(1e-9, ((seed.v = (seed.v + 0x6d2b79f5) >>> 0) % 1000) / 1000);
  const u2 = Math.max(1e-9, ((seed.v = (seed.v + 0x9e3779b9) >>> 0) % 1000) / 1000);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma;
}

export function stepSim(state: SimState, dtSec = 0.5) {
  const seed = { v: state.tick * 9301 + 49297 };
  const wayMap = new Map(state.ways.map(w => [w.id, w]));
  for (const v of state.vehicles) {
    const w = wayMap.get(v.wayId);
    if (!w) continue;
    const len = polylineLength(w.nodes);
    if (len < 1) continue;
    const dT = (v.speed * dtSec) / len;
    v.t = v.reversed ? v.t - dT : v.t + dT;
    if (v.t > 1 || v.t < 0) {
      // bounce so vehicle stays visible; flip reversed flag (still wrong-way truth unchanged for intruders)
      v.t = Math.max(0, Math.min(1, v.t));
      v.reversed = !v.reversed;
    }
    const tEval = v.reversed ? 1 - v.t : v.t;
    const nodes = v.reversed ? [...w.nodes].reverse() : w.nodes;
    const { pos, segIdx } = interpolatePolyline(nodes, tEval);
    const segA = nodes[Math.min(segIdx, nodes.length - 2)];
    const segB = nodes[Math.min(segIdx + 1, nodes.length - 1)];
    const hdg = bearing(segA, segB);
    v.pos = pos;
    v.trueHeading = hdg;
    v.heading = (hdg + gauss(seed, v.noise) + 360) % 360;
  }
  state.tick += 1;
}
