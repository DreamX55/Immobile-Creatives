import { useEffect, useRef } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet.heat";

export type HeatPoint = [number, number, number]; // lat, lng, intensity

export function HeatmapLayer({ points, visible }: { points: HeatPoint[]; visible: boolean }) {
  const map = useMap();
  const layerRef = useRef<L.Layer | null>(null);

  useEffect(() => {
    if (!visible) {
      if (layerRef.current) {
        map.removeLayer(layerRef.current);
        layerRef.current = null;
      }
      return;
    }
    // (window as any) cast — leaflet.heat attaches L.heatLayer
    const heat = (L as unknown as {
      heatLayer: (pts: HeatPoint[], opts?: Record<string, unknown>) => L.Layer;
    }).heatLayer(points, {
      radius: 22,
      blur: 18,
      maxZoom: 17,
      max: 6,
      gradient: {
        0.2: "oklch(0.78 0.18 150)",
        0.4: "oklch(0.82 0.17 80)",
        0.7: "oklch(0.7 0.22 40)",
        1.0: "oklch(0.65 0.26 25)",
      },
    });
    heat.addTo(map);
    layerRef.current = heat;
    return () => {
      if (layerRef.current) {
        map.removeLayer(layerRef.current);
        layerRef.current = null;
      }
    };
  }, [map, points, visible]);

  return null;
}
