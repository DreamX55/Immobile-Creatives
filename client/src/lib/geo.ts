// Geographic helpers — bearings, distances, projection onto polylines.
export type LatLng = { lat: number; lng: number };

const R = 6371000; // earth radius m

export function toRad(d: number) { return (d * Math.PI) / 180; }
export function toDeg(r: number) { return (r * 180) / Math.PI; }

export function haversine(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Initial bearing from a -> b in degrees [0, 360).
export function bearing(a: LatLng, b: LatLng): number {
  const φ1 = toRad(a.lat), φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Smallest signed difference b - a in [-180, 180].
export function angleDiff(a: number, b: number): number {
  let d = ((b - a + 540) % 360) - 180;
  return d;
}

// Interpolate along a polyline by fraction t in [0,1] of total length.
export function interpolatePolyline(pts: LatLng[], t: number): { pos: LatLng; segIdx: number } {
  if (pts.length < 2) return { pos: pts[0], segIdx: 0 };
  const segLens = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = haversine(pts[i], pts[i + 1]);
    segLens.push(l); total += l;
  }
  let target = t * total;
  for (let i = 0; i < segLens.length; i++) {
    if (target <= segLens[i]) {
      const f = segLens[i] === 0 ? 0 : target / segLens[i];
      return {
        pos: {
          lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * f,
          lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * f,
        },
        segIdx: i,
      };
    }
    target -= segLens[i];
  }
  return { pos: pts[pts.length - 1], segIdx: pts.length - 2 };
}

export function polylineLength(pts: LatLng[]): number {
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) s += haversine(pts[i], pts[i + 1]);
  return s;
}
