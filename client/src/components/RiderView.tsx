import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useSyncExternalStore,
} from "react";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Polyline,
  Tooltip,
  Circle,
  useMapEvents,
  useMap,
  ZoomControl,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { simWorld } from "@/lib/simWorld";
import { DEFAULT_BBOX } from "@/lib/osm";
import { haversine, bearing, type LatLng } from "@/lib/geo";
import { detect, getDetectionState } from "@/lib/detection";
import { predictCollision } from "@/lib/collision";
import { startAlertBeep, stopAlertBeep, unlockAudio } from "@/lib/beep";
import { useAuth } from "@/lib/auth";
import { api, type WrongWayEvent } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import {
  Search,
  MapPin,
  Navigation,
  AlertTriangle,
  LogOut,
  Crosshair,
  Volume2,
  VolumeX,
  Loader2,
  X,
  Play,
  Square,
  Radio,
} from "lucide-react";

// Distance from a point to the segment a-b in meters (planar near point).
function distPointToSegmentM(p: LatLng, a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toM = (ll: LatLng) => {
    const x =
      ((ll.lng - a.lng) * Math.PI) / 180 *
      Math.cos((a.lat * Math.PI) / 180) *
      R;
    const y = ((ll.lat - a.lat) * Math.PI) / 180 * R;
    return { x, y };
  };
  const A = { x: 0, y: 0 };
  const B = toM(b);
  const P = toM(p);
  const ABx = B.x - A.x,
    ABy = B.y - A.y;
  const APx = P.x - A.x,
    APy = P.y - A.y;
  const len2 = ABx * ABx + ABy * ABy || 1;
  let t = (APx * ABx + APy * ABy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = A.x + ABx * t,
    cy = A.y + ABy * t;
  const dx = P.x - cx,
    dy = P.y - cy;
  return Math.sqrt(dx * dx + dy * dy);
}

const CENTER: [number, number] = [
  (DEFAULT_BBOX.south + DEFAULT_BBOX.north) / 2,
  (DEFAULT_BBOX.west + DEFAULT_BBOX.east) / 2,
];

type SearchResult = { display_name: string; lat: string; lon: string };

export function RiderView() {
  // Subscribe to shared sim state so map re-renders each tick.
  useSyncExternalStore(
    (cb) => simWorld.subscribe(cb),
    () => simWorld.tick,
    () => 0,
  );
  useEffect(() => {
    void simWorld.ensureLoaded();
  }, []);

  const { user, role, signOut } = useAuth();
  const [me, setMe] = useState<LatLng | null>(null);
  const [meHeading, setMeHeading] = useState(0);
  const [destination, setDestination] = useState<LatLng | null>(null);
  const [destLabel, setDestLabel] = useState<string>("");
  const [pickingMe, setPickingMe] = useState(false);
  const [pickingDest, setPickingDest] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [radius, setRadius] = useState(300);
  const [muted, setMuted] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const lastMePos = useRef<LatLng | null>(null);

  // Ride state
  const [riding, setRiding] = useState(false);
  const [rideProgress, setRideProgress] = useState(0);
  const rideStart = useRef<LatLng | null>(null);
  const notifiedIds = useRef<Set<string>>(new Set());

  // Server-backed city alerts (polled from backend — populated by operators).
  const [cityAlerts, setCityAlerts] = useState<WrongWayEvent[]>([]);
  const [cityAlertsErr, setCityAlertsErr] = useState<string | null>(null);

  // Request browser notification permission once.
  useEffect(() => {
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission().catch(() => {});
    }
  }, []);

  // Geolocation → fallback to map click if denied / outside sim bbox.
  const tryGeolocate = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoError("No GPS available — tap the map to set your location.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const inBox =
          p.lat >= DEFAULT_BBOX.south &&
          p.lat <= DEFAULT_BBOX.north &&
          p.lng >= DEFAULT_BBOX.west &&
          p.lng <= DEFAULT_BBOX.east;
        if (inBox) setMe(p);
        else {
          setMe({ lat: CENTER[0], lng: CENTER[1] });
          setGeoError(
            "GPS is outside the demo area — placed you in downtown Bengaluru. Tap the map to move.",
          );
        }
      },
      () => {
        setLocating(false);
        setGeoError("GPS denied — tap the map to set your location.");
        setPickingMe(true);
      },
      { enableHighAccuracy: true, timeout: 6000 },
    );
  }, []);

  useEffect(() => {
    tryGeolocate();
  }, [tryGeolocate]);

  // Heading from movement between samples.
  useEffect(() => {
    if (!me) return;
    const last = lastMePos.current;
    if (last && (last.lat !== me.lat || last.lng !== me.lng)) {
      const d = haversine(last, me);
      if (d > 1) setMeHeading(bearing(last, me));
    }
    lastMePos.current = me;
  }, [me]);

  // --- Poll city alerts from backend every 3s (unresolved only) ---
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const r = await api.listEvents({ unresolved: true });
        if (cancelled) return;
        setCityAlerts(r.events);
        setCityAlertsErr(null);
      } catch (e) {
        if (cancelled) return;
        setCityAlertsErr(
          e instanceof Error ? e.message : "Could not reach alerts server",
        );
      }
    };
    void poll();
    const iv = window.setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(iv);
    };
  }, []);

  // Destination search via Nominatim.
  const doSearch = useCallback(async () => {
    if (!searchQ.trim()) return;
    setSearching(true);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&viewbox=${DEFAULT_BBOX.west},${DEFAULT_BBOX.north},${DEFAULT_BBOX.east},${DEFAULT_BBOX.south}&bounded=0&q=${encodeURIComponent(searchQ)}`;
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const json = (await res.json()) as SearchResult[];
      setSearchResults(json);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }, [searchQ]);

  // Run detection on every vehicle in the shared sim.
  const params = { angleThreshold: 110, streakNeeded: 4, zones: [] };
  const wayMap = useMemo(
    () => new Map(simWorld.ways.map((w) => [w.id, w])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [simWorld.ways.length],
  );
  for (const v of simWorld.vehicles) {
    const w = wayMap.get(v.wayId);
    if (w) detect(v, w, params);
  }

  // Route from OSRM.
  const [routePath, setRoutePath] = useState<LatLng[]>([]);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeDistanceM, setRouteDistanceM] = useState(0);
  const [routeDurationS, setRouteDurationS] = useState(0);

  useEffect(() => {
    if (!me || !destination) {
      setRoutePath([]);
      setRouteDistanceM(0);
      setRouteDurationS(0);
      setRouteError(null);
      return;
    }
    let cancelled = false;
    setRouteLoading(true);
    setRouteError(null);
    const url = `https://router.project-osrm.org/route/v1/driving/${me.lng},${me.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
    fetch(url)
      .then((r) => r.json())
      .then(
        (j: {
          routes?: {
            geometry: { coordinates: [number, number][] };
            distance: number;
            duration: number;
          }[];
        }) => {
          if (cancelled) return;
          const route = j.routes?.[0];
          if (!route) {
            setRoutePath([{ lat: me.lat, lng: me.lng }, destination]);
            setRouteDistanceM(haversine(me, destination));
            setRouteDurationS(haversine(me, destination) / 8);
            setRouteError("No road route — using straight line");
          } else {
            const pts = route.geometry.coordinates.map(([lng, lat]) => ({
              lat,
              lng,
            }));
            setRoutePath(pts);
            setRouteDistanceM(route.distance);
            setRouteDurationS(route.duration);
          }
        },
      )
      .catch(() => {
        if (cancelled) return;
        setRoutePath([{ lat: me.lat, lng: me.lng }, destination]);
        setRouteDistanceM(haversine(me, destination));
        setRouteDurationS(haversine(me, destination) / 8);
        setRouteError("Routing service unreachable — using straight line");
      })
      .finally(() => {
        if (!cancelled) setRouteLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    destination?.lat,
    destination?.lng,
    rideStart.current?.lat,
    rideStart.current?.lng,
    riding ? null : me?.lat,
    riding ? null : me?.lng,
  ]);

  const meSpeed = riding ? 10 : me && destination ? 8 : 0;
  const meHeadingForCollision =
    me && destination ? bearing(me, destination) : meHeading;

  const distToRoute = useCallback(
    (p: LatLng): number => {
      if (routePath.length < 2) return Infinity;
      let min = Infinity;
      for (let i = 0; i < routePath.length - 1; i++) {
        const d = distPointToSegmentM(p, routePath[i], routePath[i + 1]);
        if (d < min) min = d;
      }
      return min;
    },
    [routePath],
  );

  const nearby = useMemo(() => {
    if (!me)
      return [] as {
        v: (typeof simWorld.vehicles)[number];
        dist: number;
        cpa: ReturnType<typeof predictCollision>;
        corridorM: number;
      }[];
    return simWorld.vehicles
      .filter((v) => getDetectionState(v.id).flagged)
      .map((v) => {
        const dist = haversine(me, v.pos);
        const cpa = predictCollision(
          { pos: me, heading: meHeadingForCollision, speed: meSpeed },
          { pos: v.pos, heading: v.trueHeading, speed: v.speed },
        );
        const corridorM = riding ? distToRoute(v.pos) : Infinity;
        return { v, dist, cpa, corridorM };
      })
      .filter((x) => {
        if (riding) return x.dist <= radius && x.corridorM <= 80;
        return x.dist <= radius;
      })
      .sort((a, b) => a.dist - b.dist);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, radius, simWorld.tick, meHeadingForCollision, meSpeed, riding, distToRoute]);

  // Imminent collision only while riding.
  const imminent = riding
    ? nearby
        .filter((x) => x.cpa.willCollide)
        .sort((a, b) => a.cpa.ttcSec - b.cpa.ttcSec)[0]
    : undefined;

  // Browser notifications for newly detected wrong-way vehicles while riding.
  useEffect(() => {
    if (!riding) return;
    if (
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    for (const n of nearby) {
      if (notifiedIds.current.has(n.v.id)) continue;
      notifiedIds.current.add(n.v.id);
      try {
        new Notification("⚠ Wrong-way vehicle ahead", {
          body: `${Math.round(n.dist)}m away on your route${
            n.cpa.willCollide ? ` · impact in ${n.cpa.ttcSec.toFixed(1)}s` : ""
          }`,
          tag: `ww-${n.v.id}`,
        });
      } catch {
        /* ignore */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearby.length, riding]);

  useEffect(() => {
    if (imminent && !muted) startAlertBeep();
    else stopAlertBeep();
    return () => stopAlertBeep();
  }, [imminent, muted]);

  const distanceToDest =
    routeDistanceM || (me && destination ? haversine(me, destination) : 0);
  const etaMin =
    routeDurationS > 0 ? routeDurationS / 60 : distanceToDest / 8 / 60;

  // Animate user along snapped route polyline.
  useEffect(() => {
    if (!riding || routePath.length < 2) return;
    const segLens: number[] = [];
    let total = 0;
    for (let i = 0; i < routePath.length - 1; i++) {
      const l = haversine(routePath[i], routePath[i + 1]);
      segLens.push(l);
      total += l;
    }
    if (total < 1) return;
    const speedMs = 10;
    const tickMs = 250;
    const dProg = (speedMs * (tickMs / 1000)) / total;
    const id = window.setInterval(() => {
      setRideProgress((p) => {
        const np = Math.min(1, p + dProg);
        let target = np * total;
        for (let i = 0; i < segLens.length; i++) {
          if (target <= segLens[i]) {
            const f = segLens[i] === 0 ? 0 : target / segLens[i];
            const a = routePath[i],
              b = routePath[i + 1];
            setMe({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f });
            break;
          }
          target -= segLens[i];
        }
        if (np >= 1) setRiding(false);
        return np;
      });
    }, tickMs);
    return () => window.clearInterval(id);
  }, [riding, routePath]);

  const startRide = useCallback(async () => {
    if (!me || !destination || routePath.length < 2) return;
    await unlockAudio();
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      try {
        await Notification.requestPermission();
      } catch {
        /* ignore */
      }
    }
    rideStart.current = me;
    notifiedIds.current.clear();
    setRideProgress(0);
    setRiding(true);
  }, [me, destination, routePath.length]);

  const stopRide = useCallback(() => {
    setRiding(false);
    setRideProgress(0);
    rideStart.current = null;
  }, []);

  return (
    <div
      className={`relative h-screen w-screen overflow-hidden bg-background text-foreground ${
        pickingMe || pickingDest ? "cursor-crosshair" : ""
      }`}
    >
      <MapContainer
        center={CENTER}
        zoom={15}
        style={{
          height: "100%",
          width: "100%",
          background: "oklch(0.18 0.02 250)",
        }}
        zoomControl={false}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap &copy; CARTO"
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />
        <ZoomControl position="bottomright" />
        <MapClick
          enabled={pickingMe || pickingDest}
          onClick={(lat, lng) => {
            if (pickingMe) {
              setMe({ lat, lng });
              setPickingMe(false);
              setGeoError(null);
            } else if (pickingDest) {
              setDestination({ lat, lng });
              setDestLabel(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
              setPickingDest(false);
            }
          }}
        />
        <FollowPos pos={me} />

        {me && (
          <Circle
            center={[me.lat, me.lng]}
            radius={radius}
            pathOptions={{
              color: imminent
                ? "oklch(0.65 0.26 25)"
                : "oklch(0.78 0.18 150)",
              weight: 1.5,
              fillColor: imminent
                ? "oklch(0.65 0.26 25)"
                : "oklch(0.78 0.18 150)",
              fillOpacity: 0.08,
              dashArray: "4 4",
            }}
          />
        )}

        {routePath.length >= 2 && (
          <>
            <Polyline
              positions={routePath.map((p) => [p.lat, p.lng] as [number, number])}
              pathOptions={{
                color: "oklch(0.18 0.02 250)",
                weight: 9,
                opacity: 0.55,
              }}
            />
            <Polyline
              positions={routePath.map((p) => [p.lat, p.lng] as [number, number])}
              pathOptions={{
                color: "oklch(0.78 0.18 150)",
                weight: 5,
                opacity: 0.95,
              }}
            />
          </>
        )}

        {me && (
          <CircleMarker
            center={[me.lat, me.lng]}
            radius={9}
            pathOptions={{
              color: "white",
              fillColor: "oklch(0.78 0.18 150)",
              fillOpacity: 1,
              weight: 3,
            }}
          >
            <Tooltip permanent direction="top" offset={[0, -10]}>
              You
            </Tooltip>
          </CircleMarker>
        )}

        {destination && (
          <CircleMarker
            center={[destination.lat, destination.lng]}
            radius={8}
            pathOptions={{
              color: "white",
              fillColor: "oklch(0.7 0.18 60)",
              fillOpacity: 1,
              weight: 3,
            }}
          >
            <Tooltip permanent direction="top" offset={[0, -10]}>
              {destLabel || "Destination"}
            </Tooltip>
          </CircleMarker>
        )}

        {nearby.map(({ v, dist, cpa }) => (
          <CircleMarker
            key={v.id}
            center={[v.pos.lat, v.pos.lng]}
            radius={cpa.willCollide ? 11 : 6}
            pathOptions={{
              color: cpa.willCollide
                ? "oklch(0.65 0.26 25)"
                : "oklch(0.82 0.17 80)",
              fillColor: cpa.willCollide
                ? "oklch(0.65 0.26 25)"
                : "oklch(0.82 0.17 80)",
              fillOpacity: 0.95,
              weight: cpa.willCollide ? 4 : 1.5,
              className: cpa.willCollide ? "ww-pulse" : undefined,
            }}
          >
            {cpa.willCollide ? (
              <Tooltip
                permanent
                direction="top"
                offset={[0, -10]}
                className="ww-collide-tip"
              >
                <div className="text-xs font-bold">
                  ⚠ {cpa.ttcSec.toFixed(1)}s
                </div>
              </Tooltip>
            ) : (
              <Tooltip direction="top" offset={[0, -8]}>
                <div className="text-xs">
                  <div className="font-semibold">⚠ Wrong-way vehicle</div>
                  <div>{Math.round(dist)}m away</div>
                </div>
              </Tooltip>
            )}
          </CircleMarker>
        ))}
      </MapContainer>

      {/* TOP: Search */}
      <div className="pointer-events-none absolute left-1/2 top-4 z-[1000] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2">
        <Card
          className="pointer-events-auto overflow-hidden shadow-2xl backdrop-blur-md"
          style={{ background: "oklch(0.23 0.025 252 / 0.95)" }}
        >
          <div className="flex items-center gap-2 px-3 py-2.5">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void doSearch();
              }}
              placeholder="Search destination (e.g. MG Road, Cubbon Park)…"
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            {searching && (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            )}
            {searchQ && !searching && (
              <button
                onClick={() => {
                  setSearchQ("");
                  setSearchResults([]);
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setPickingDest(true);
                setSearchResults([]);
              }}
            >
              <MapPin className="mr-1 h-3.5 w-3.5" /> Pick on map
            </Button>
          </div>
          {searchResults.length > 0 && (
            <ul className="max-h-64 overflow-auto border-t border-border/60">
              {searchResults.map((r, i) => (
                <li
                  key={i}
                  className="cursor-pointer px-3 py-2 text-sm hover:bg-secondary/40"
                  onClick={() => {
                    setDestination({
                      lat: parseFloat(r.lat),
                      lng: parseFloat(r.lon),
                    });
                    setDestLabel(r.display_name);
                    setSearchResults([]);
                    setSearchQ(r.display_name.split(",")[0]);
                  }}
                >
                  <div className="line-clamp-2">{r.display_name}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* TOP-LEFT: who am I */}
      <div className="pointer-events-none absolute left-4 top-24 z-[1000]">
        <Card
          className="pointer-events-auto px-3 py-2 text-xs shadow-xl"
          style={{ background: "oklch(0.23 0.025 252 / 0.92)" }}
        >
          <div className="flex items-center gap-2">
            <Badge variant="outline">{role ?? "rider"}</Badge>
            <span className="text-muted-foreground">{user?.email}</span>
            <button
              onClick={() => void signOut()}
              className="text-muted-foreground hover:text-destructive"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </Card>
      </div>

      {/* TOP-LEFT UNDER who-am-i: city alerts from backend */}
      <div className="pointer-events-none absolute left-4 top-[72px] z-[1000] w-[260px]">
        <Card
          className="pointer-events-auto overflow-hidden text-xs shadow-xl"
          style={{ background: "oklch(0.23 0.025 252 / 0.92)" }}
        >
          <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
            <span className="flex items-center gap-1.5 font-semibold">
              <Radio
                className="h-3.5 w-3.5"
                style={{
                  color: cityAlertsErr
                    ? "var(--danger)"
                    : cityAlerts.length > 0
                      ? "var(--danger)"
                      : "var(--safe)",
                }}
              />
              City alerts
            </span>
            <Badge
              variant="outline"
              className="font-mono text-[10px]"
              style={{
                color:
                  cityAlerts.length > 0 ? "var(--danger)" : undefined,
                borderColor:
                  cityAlerts.length > 0 ? "var(--danger)" : undefined,
              }}
            >
              {cityAlerts.length}
            </Badge>
          </div>
          <div className="max-h-32 overflow-auto">
            {cityAlertsErr ? (
              <div className="px-3 py-2 text-[11px] text-destructive">
                {cityAlertsErr}
              </div>
            ) : cityAlerts.length === 0 ? (
              <div className="px-3 py-2 text-[11px] text-muted-foreground">
                No active wrong-way reports city-wide.
              </div>
            ) : (
              <ul className="divide-y divide-border/60">
                {cityAlerts.slice(0, 6).map((e) => (
                  <li key={e.id} className="px-3 py-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[11px]">
                        ⚠ {e.vehicleId}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {new Date(e.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      Δ {e.deltaDeg.toFixed(0)}° · {e.lat.toFixed(3)},{" "}
                      {e.lng.toFixed(3)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      {/* TOP-RIGHT controls */}
      <div className="pointer-events-none absolute right-4 top-4 z-[1000] flex flex-col gap-2">
        <Button
          size="sm"
          variant="outline"
          className="pointer-events-auto shadow-xl"
          onClick={tryGeolocate}
          disabled={locating}
        >
          {locating ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Crosshair className="mr-1 h-3.5 w-3.5" />
          )}
          My location
        </Button>
        <Button
          size="sm"
          variant={pickingMe ? "destructive" : "outline"}
          className="pointer-events-auto shadow-xl"
          onClick={() => setPickingMe((p) => !p)}
        >
          <MapPin className="mr-1 h-3.5 w-3.5" />
          {pickingMe ? "Cancel" : "Set on map"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="pointer-events-auto shadow-xl"
          onClick={async () => {
            await unlockAudio();
            setMuted((m) => !m);
          }}
        >
          {muted ? (
            <VolumeX className="h-3.5 w-3.5" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
        </Button>
      </div>

      {geoError && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-[1001] -translate-x-1/2">
          <Card
            className="pointer-events-auto px-3 py-1.5 text-xs shadow-xl"
            style={{
              background: "oklch(0.82 0.17 80)",
              color: "oklch(0.15 0.02 250)",
            }}
          >
            {geoError}
          </Card>
        </div>
      )}

      {(pickingMe || pickingDest) && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-[1001] -translate-x-1/2">
          <Card
            className="pointer-events-auto px-3 py-1.5 text-xs shadow-xl"
            style={{
              background: "oklch(0.7 0.18 60)",
              color: "oklch(0.15 0.02 250)",
            }}
          >
            {pickingMe
              ? "Tap the map to set your current location"
              : "Tap the map to set your destination"}
          </Card>
        </div>
      )}

      {imminent && (
        <div className="pointer-events-none absolute left-1/2 top-[88px] z-[1002] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2">
          <Card
            className="pointer-events-auto overflow-hidden border-0 p-0 shadow-2xl"
            style={{
              background: "var(--gradient-danger)",
              animation: "pulse-danger 1.4s infinite",
            }}
          >
            <div className="flex items-center gap-3 p-3 text-white">
              <AlertTriangle
                className="h-7 w-7 flex-shrink-0"
                style={{ animation: "blink 0.8s infinite" }}
              />
              <div className="flex-1">
                <div className="text-sm font-bold uppercase tracking-wide">
                  Collision risk!
                </div>
                <div className="text-xs opacity-95">
                  Wrong-way vehicle approaching ·{" "}
                  {Math.round(imminent.cpa.cpaMeters)}m closest pass
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-3xl font-bold leading-none">
                  {imminent.cpa.ttcSec.toFixed(1)}s
                </div>
                <div className="text-[10px] uppercase opacity-90">
                  to impact
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* BOTTOM: trip + nearby */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 z-[1000] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2">
        <Card
          className="pointer-events-auto overflow-hidden shadow-2xl"
          style={{ background: "var(--gradient-panel)" }}
        >
          {destination ? (
            <div className="flex items-center gap-3 px-4 py-3">
              <Navigation
                className={`h-5 w-5 ${riding ? "text-[oklch(0.78_0.18_150)]" : "text-primary"}`}
              />
              <div className="flex-1 min-w-0">
                <div className="truncate text-sm font-semibold">
                  {riding ? "Navigating to " : ""}
                  {destLabel || "Destination"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {routeLoading
                    ? "Finding road route…"
                    : routeError
                      ? routeError
                      : `${(distanceToDest / 1000).toFixed(2)} km · ~${etaMin.toFixed(0)} min via roads`}
                  {riding && ` · ${Math.round(rideProgress * 100)}% complete`}
                </div>
              </div>
              {!riding ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => void startRide()}
                    disabled={!me || routeLoading || routePath.length < 2}
                    style={{
                      background: "oklch(0.78 0.18 150)",
                      color: "oklch(0.15 0.02 250)",
                    }}
                  >
                    {routeLoading ? (
                      <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="mr-1 h-3.5 w-3.5" />
                    )}
                    Start
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setDestination(null);
                      setDestLabel("");
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="destructive" onClick={stopRide}>
                  <Square className="mr-1 h-3.5 w-3.5" /> End
                </Button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 px-4 py-3 text-sm text-muted-foreground">
              <Navigation className="h-5 w-5" />
              Search or pick a destination above to start a trip
            </div>
          )}
          {riding && (
            <div className="h-1 w-full bg-border/40">
              <div
                className="h-full transition-[width] duration-300"
                style={{
                  width: `${rideProgress * 100}%`,
                  background: "oklch(0.78 0.18 150)",
                }}
              />
            </div>
          )}
          <div className="border-t border-border/60 px-4 py-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] uppercase tracking-wider text-muted-foreground">
              <span>Alert radius</span>
              <span className="font-mono normal-case tracking-normal text-foreground">
                {radius} m
              </span>
            </div>
            <Slider
              value={[radius]}
              min={100}
              max={1000}
              step={50}
              onValueChange={(v) => setRadius(v[0])}
            />
          </div>
          <div className="max-h-44 overflow-auto border-t border-border/60">
            {nearby.length === 0 ? (
              <div className="px-4 py-3 text-center text-xs text-muted-foreground">
                No wrong-way vehicles within {radius}m. Stay safe.
              </div>
            ) : (
              <ul className="divide-y divide-border/60">
                {nearby.map(({ v, dist, cpa }) => (
                  <li
                    key={v.id}
                    className="flex items-center gap-3 px-4 py-2 text-xs"
                    style={{
                      background: cpa.willCollide
                        ? "oklch(0.65 0.26 25 / 0.18)"
                        : undefined,
                    }}
                  >
                    <AlertTriangle
                      className="h-4 w-4 flex-shrink-0"
                      style={{
                        color: cpa.willCollide
                          ? "var(--danger)"
                          : "var(--warning)",
                      }}
                    />
                    <div className="flex-1">
                      <div className="font-medium">{v.id}</div>
                      <div className="text-muted-foreground">
                        {Math.round(dist)}m away ·{" "}
                        {cpa.cpaMeters < 200
                          ? `CPA ${Math.round(cpa.cpaMeters)}m`
                          : "no path overlap"}
                      </div>
                    </div>
                    {cpa.willCollide && (
                      <Badge
                        style={{
                          background: "oklch(0.65 0.26 25)",
                          color: "white",
                        }}
                      >
                        {cpa.ttcSec.toFixed(1)}s
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

function MapClick({
  enabled,
  onClick,
}: {
  enabled: boolean;
  onClick: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(e) {
      if (enabled) onClick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function FollowPos({ pos }: { pos: LatLng | null }) {
  const map = useMap();
  const firstRef = useRef(true);
  useEffect(() => {
    if (!pos) return;
    if (firstRef.current) {
      map.setView([pos.lat, pos.lng], 16);
      firstRef.current = false;
    }
    void L;
  }, [pos, map]);
  return null;
}
