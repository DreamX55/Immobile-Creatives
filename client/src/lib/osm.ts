// Fetch road network from OpenStreetMap via Overpass API.
import type { LatLng } from "./geo";

export type RoadWay = {
  id: number;
  nodes: LatLng[];
  oneway: boolean;
  name?: string;
  highway: string;
};

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// Downtown Bengaluru bbox (small area around MG Road / Cubbon Park).
export const DEFAULT_BBOX = {
  south: 12.965,
  west: 77.585,
  north: 12.985,
  east: 77.615,
};

export async function fetchRoads(bbox = DEFAULT_BBOX): Promise<RoadWay[]> {
  const query = `[out:json][timeout:25];
(
  way["highway"~"^(primary|secondary|tertiary|residential|trunk|unclassified|primary_link|secondary_link|tertiary_link)$"]
    (${bbox.south},${bbox.west},${bbox.north},${bbox.east});
);
out body geom;`;

  let lastErr: unknown;
  for (const ep of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(ep, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      const json = await res.json();
      const ways: RoadWay[] = (json.elements || [])
        .filter((e: any) => e.type === "way" && Array.isArray(e.geometry))
        .map((e: any) => ({
          id: e.id,
          nodes: e.geometry.map((g: any) => ({ lat: g.lat, lng: g.lon })),
          oneway: e.tags?.oneway === "yes" || e.tags?.junction === "roundabout",
          name: e.tags?.name,
          highway: e.tags?.highway,
        }))
        .filter((w: RoadWay) => w.nodes.length >= 2);
      return ways;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error("Overpass failed");
}
