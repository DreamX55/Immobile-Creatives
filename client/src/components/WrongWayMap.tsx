import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  MapContainer,
  TileLayer,
  Polyline,
  CircleMarker,
  Tooltip,
  Circle,
  useMap,
  useMapEvents,
  ZoomControl,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { fetchRoads, DEFAULT_BBOX, type RoadWay } from "@/lib/osm";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { initVehicles, stepSim, type Vehicle } from "@/lib/simulation";
import {
  detect,
  getDetectionState,
  resetDetections,
  DEFAULT_ANGLE_THRESHOLD,
  DEFAULT_STREAK_NEEDED,
  type DiversionZone,
} from "@/lib/detection";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import {
  AlertTriangle,
  Search,
  Layers,
  Construction,
  Play,
  Pause,
  RotateCcw,
  Crosshair,
  Activity,
  X,
  MapPin,
  Gauge,
  Flame,
  Cloud,
  CloudOff,
} from "lucide-react";
import { HeatmapLayer, type HeatPoint } from "./HeatmapLayer";

const CENTER: [number, number] = [
  (DEFAULT_BBOX.south + DEFAULT_BBOX.north) / 2,
  (DEFAULT_BBOX.west + DEFAULT_BBOX.east) / 2,
];

type EventRow = {
  id: string;
  time: number;
  vehicleId: string;
  delta: number;
  lat: number;
  lng: number;
  resolved: boolean;
};

type Tile = "dark" | "light" | "satellite";

const TILES: Record<Tile, { url: string; attr: string }> = {
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attr: "&copy; OpenStreetMap &copy; CARTO",
  },
  light: {
    url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
    attr: "&copy; OpenStreetMap &copy; CARTO",
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attr: "Tiles &copy; Esri",
  },
};

export function WrongWayMap() {
  const [ways, setWays] = useState<RoadWay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, force] = useState(0);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [intruders, setIntruders] = useState(4);
  const [tile, setTile] = useState<Tile>("dark");
  const [showOneway, setShowOneway] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [heatDecay, setHeatDecay] = useState(0.95);
  const [angleThreshold, setAngleThreshold] = useState(DEFAULT_ANGLE_THRESHOLD);
  const [streakNeeded, setStreakNeeded] = useState(DEFAULT_STREAK_NEEDED);
  const [zones, setZones] = useState<DiversionZone[]>([]);
  const [zoneRadius, setZoneRadius] = useState(80);
  const [placingZone, setPlacingZone] = useState(false);
  const [followId, setFollowId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [history, setHistory] = useState<number[]>([]);
  const [panel, setPanel] = useState<"events" | "controls" | "logic">("events");
  const [serverSync, setServerSync] = useState<"idle" | "ok" | "error">("idle");
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);

  const vehiclesRef = useRef<Vehicle[]>([]);
  const wayMapRef = useRef<Map<number, RoadWay>>(new Map());
  const tickRef = useRef(0);
  const prevFlaggedRef = useRef<Set<string>>(new Set());
  const heatBucketsRef = useRef<Map<string, HeatPoint>>(new Map());
  const [heatPoints, setHeatPoints] = useState<HeatPoint[]>([]);

  // Event/resolve queues waiting to be sent to backend.
  const pendingEventsRef = useRef<
    Array<{
      id: string;
      vehicleId: string;
      lat: number;
      lng: number;
      deltaDeg: number;
      headingDeg: number;
      speedMs: number;
    }>
  >([]);
  const pendingResolvedRef = useRef<string[]>([]);

  // --- Load OSM + seed sim + fetch persisted zones from server ---
  useEffect(() => {
    let cancelled = false;
    fetchRoads()
      .then((w) => {
        if (cancelled) return;
        setWays(w);
        wayMapRef.current = new Map(w.map((x) => [x.id, x]));
        vehiclesRef.current = initVehicles(w, 30, intruders);
        resetDetections();
      })
      .catch((e) => setError(String(e)));

    // Pull previously-saved diversion zones from backend.
    api
      .listZones()
      .then((r) => {
        if (cancelled) return;
        setZones(
          r.zones.map((z) => ({
            id: z.id,
            name: z.name,
            center: { lat: z.lat, lng: z.lng },
            radiusM: z.radiusM,
          })),
        );
      })
      .catch(() => { /* non-fatal */ });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ways) return;
    vehiclesRef.current = initVehicles(ways, 30, intruders, 42 + intruders);
    resetDetections();
    setEvents([]);
    setHistory([]);
    heatBucketsRef.current.clear();
    setHeatPoints([]);
    prevFlaggedRef.current = new Set();
    pendingEventsRef.current = [];
    pendingResolvedRef.current = [];
    force((x) => x + 1);
  }, [intruders, ways]);

  // --- Simulation + detection tick ---
  useEffect(() => {
    if (!running || !ways) return;
    const iv = window.setInterval(() => {
      stepSim(
        { ways, vehicles: vehiclesRef.current, tick: tickRef.current },
        0.5 * speed,
      );
      tickRef.current += 1;
      const params = { angleThreshold, streakNeeded, zones };
      const newlyFlagged: EventRow[] = [];
      const stillFlagged = new Set<string>();
      for (const v of vehiclesRef.current) {
        const w = wayMapRef.current.get(v.wayId);
        if (!w) continue;
        const s = detect(v, w, params);
        if (s.flagged) {
          stillFlagged.add(v.id);
          const key = `${v.pos.lat.toFixed(4)},${v.pos.lng.toFixed(4)}`;
          const bucket = heatBucketsRef.current.get(key);
          if (bucket) bucket[2] = Math.min(10, bucket[2] + 0.4);
          else heatBucketsRef.current.set(key, [v.pos.lat, v.pos.lng, 1]);
          if (!prevFlaggedRef.current.has(v.id)) {
            const eid = `${v.id}-${Date.now()}`;
            newlyFlagged.push({
              id: eid,
              time: Date.now(),
              vehicleId: v.id,
              delta: s.lastDelta,
              lat: v.pos.lat,
              lng: v.pos.lng,
              resolved: false,
            });
            // Queue server ingest.
            pendingEventsRef.current.push({
              id: eid,
              vehicleId: v.id,
              lat: v.pos.lat,
              lng: v.pos.lng,
              deltaDeg: s.lastDelta,
              headingDeg: v.heading,
              speedMs: v.speed,
            });
          }
        }
      }
      const resolved = [...prevFlaggedRef.current].filter(
        (x) => !stillFlagged.has(x),
      );
      if (resolved.length) {
        for (const vid of resolved) pendingResolvedRef.current.push(vid);
      }
      if (resolved.length || newlyFlagged.length) {
        setEvents((prev) => {
          const next = [...newlyFlagged, ...prev].slice(0, 60);
          return next.map((e) =>
            resolved.includes(e.vehicleId) && !e.resolved
              ? { ...e, resolved: true }
              : e,
          );
        });
      }
      prevFlaggedRef.current = stillFlagged;
      setHistory((h) => [...h.slice(-59), stillFlagged.size]);

      if (heatDecay < 1) {
        const factor = Math.pow(heatDecay, 0.25);
        for (const [k, p] of heatBucketsRef.current) {
          p[2] *= factor;
          if (p[2] < 0.05) heatBucketsRef.current.delete(k);
        }
      }
      if (tickRef.current % 4 === 0) {
        setHeatPoints(Array.from(heatBucketsRef.current.values()));
      }
      force((x) => x + 1);
    }, 250);
    return () => window.clearInterval(iv);
  }, [running, ways, speed, angleThreshold, streakNeeded, zones, heatDecay]);

  // --- Periodic flush of pending events/resolutions to backend ---
  useEffect(() => {
    const flush = async () => {
      if (
        pendingEventsRef.current.length === 0 &&
        pendingResolvedRef.current.length === 0
      ) {
        return;
      }
      const evts = pendingEventsRef.current.splice(
        0,
        pendingEventsRef.current.length,
      );
      const res = pendingResolvedRef.current.splice(
        0,
        pendingResolvedRef.current.length,
      );
      try {
        await api.ingestEvents({
          events: evts.length ? evts : undefined,
          resolvedVehicleIds: res.length ? res : undefined,
        });
        setServerSync("ok");
        setLastSyncAt(Date.now());
      } catch {
        setServerSync("error");
        // Re-queue so we retry next tick.
        pendingEventsRef.current.unshift(...evts);
        pendingResolvedRef.current.unshift(...res);
      }
    };
    const iv = window.setInterval(() => void flush(), 1500);
    return () => window.clearInterval(iv);
  }, []);

  const stats = useMemo(() => {
    const flagged = vehiclesRef.current.filter(
      (v) => getDetectionState(v.id).flagged,
    );
    const truth = vehiclesRef.current.filter((v) => v.isWrongWay);
    const tp = flagged.filter((v) => v.isWrongWay).length;
    const fp = flagged.filter((v) => !v.isWrongWay).length;
    const suppressed = vehiclesRef.current.filter(
      (v) => getDetectionState(v.id).suppressed,
    ).length;
    return {
      flagged: flagged.length,
      truth: truth.length,
      tp,
      fp,
      suppressed,
      total: vehiclesRef.current.length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickRef.current]);

  const filteredVehicles = useMemo(() => {
    if (!search.trim()) return vehiclesRef.current;
    const q = search.toLowerCase();
    return vehiclesRef.current.filter((v) => v.id.toLowerCase().includes(q));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, tickRef.current]);

  const handleAddZone = useCallback(
    async (lat: number, lng: number) => {
      setPlacingZone(false);
      // Optimistic local add, server-persisted. Rollback on failure.
      const tempId = `tmp-${Date.now()}`;
      const optimistic: DiversionZone = {
        id: tempId,
        name: `Road-works ${zones.length + 1}`,
        center: { lat, lng },
        radiusM: zoneRadius,
      };
      setZones((s) => [...s, optimistic]);
      try {
        const r = await api.createZone({
          name: optimistic.name,
          lat,
          lng,
          radiusM: zoneRadius,
        });
        setZones((s) =>
          s.map((z) =>
            z.id === tempId
              ? {
                  id: r.zone.id,
                  name: r.zone.name,
                  center: { lat: r.zone.lat, lng: r.zone.lng },
                  radiusM: r.zone.radiusM,
                }
              : z,
          ),
        );
      } catch {
        setZones((s) => s.filter((z) => z.id !== tempId));
      }
    },
    [zones.length, zoneRadius],
  );

  const removeZone = useCallback(async (id: string) => {
    setZones((s) => s.filter((x) => x.id !== id));
    try {
      await api.deleteZone(id);
    } catch { /* already removed locally */ }
  }, []);

  const clearAllZones = useCallback(async () => {
    setZones([]);
    try {
      await api.clearZones();
    } catch { /* no-op */ }
  }, []);

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center p-6 text-destructive">
        Failed to load OSM road data: {error}
      </div>
    );
  }
  if (!ways) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-background text-muted-foreground">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        <div>Loading OpenStreetMap road network for downtown Bengaluru…</div>
      </div>
    );
  }

  return (
    <div
      className={`relative h-screen w-screen overflow-hidden bg-background text-foreground ${
        placingZone ? "cursor-crosshair" : ""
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
        <TileLayer attribution={TILES[tile].attr} url={TILES[tile].url} />
        <ZoomControl position="bottomright" />
        <ClickCapture
          enabled={placingZone}
          onClick={(lat, lng) => void handleAddZone(lat, lng)}
        />
        <FollowVehicle
          vehicle={
            followId
              ? vehiclesRef.current.find((v) => v.id === followId) ?? null
              : null
          }
        />
        <HeatmapLayer points={heatPoints} visible={showHeatmap} />

        {showOneway &&
          ways.map((w) => (
            <Polyline
              key={w.id}
              positions={w.nodes.map((n) => [n.lat, n.lng] as [number, number])}
              pathOptions={{
                color: w.oneway ? "oklch(0.7 0.18 60)" : "oklch(0.55 0.04 250)",
                weight: w.oneway ? 2.4 : 1.4,
                opacity: w.oneway ? 0.65 : 0.32,
              }}
            />
          ))}

        {zones.map((z) => (
          <Circle
            key={z.id}
            center={[z.center.lat, z.center.lng]}
            radius={z.radiusM}
            pathOptions={{
              color: "oklch(0.82 0.17 80)",
              fillColor: "oklch(0.82 0.17 80)",
              fillOpacity: 0.18,
              weight: 2,
              dashArray: "6 6",
            }}
          />
        ))}

        {filteredVehicles.map((v) => {
          const det = getDetectionState(v.id);
          const isFollow = v.id === followId;
          const color = det.flagged
            ? "oklch(0.65 0.26 25)"
            : det.suppressed
              ? "oklch(0.82 0.17 80)"
              : v.isWrongWay
                ? "oklch(0.78 0.13 80)"
                : "oklch(0.78 0.18 150)";
          return (
            <CircleMarker
              key={v.id}
              center={[v.pos.lat, v.pos.lng]}
              radius={isFollow ? 10 : det.flagged ? 8 : 5}
              pathOptions={{
                color,
                fillColor: color,
                fillOpacity: 0.92,
                weight: isFollow ? 3 : det.flagged ? 3 : 1,
              }}
              eventHandlers={{ click: () => setFollowId(v.id) }}
            >
              <Tooltip direction="top" offset={[0, -6]} opacity={0.95}>
                <div className="text-xs">
                  <div className="font-semibold">{v.id}</div>
                  <div>heading {v.heading.toFixed(0)}°</div>
                  <div>Δ road {det.lastDelta.toFixed(0)}°</div>
                  <div>streak {det.streak}</div>
                  {det.suppressed && (
                    <div style={{ color: "var(--warning)" }}>
                      in diversion zone
                    </div>
                  )}
                  <div>truth: {v.isWrongWay ? "wrong-way" : "ok"}</div>
                </div>
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>

      {/* Top search bar */}
      <div className="pointer-events-none absolute left-1/2 top-4 z-[1000] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2">
        <Card
          className="pointer-events-auto flex items-center gap-2 px-3 py-2 shadow-2xl backdrop-blur-md"
          style={{ background: "oklch(0.23 0.025 252 / 0.92)" }}
        >
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vehicle id (e.g. intruder-3)…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <div className="mx-1 h-5 w-px bg-border" />
          <Badge
            className="font-mono"
            style={{
              background:
                stats.flagged > 0
                  ? "oklch(0.65 0.26 25)"
                  : "oklch(0.28 0.03 252)",
              color: "white",
            }}
          >
            <AlertTriangle className="mr-1 h-3 w-3" />
            {stats.flagged}
          </Badge>
        </Card>
      </div>

      {/* Top-right: layer / tile controls */}
      <div className="pointer-events-none absolute right-4 top-4 z-[1000] flex flex-col gap-2">
        <Card
          className="pointer-events-auto flex flex-col gap-1 p-1 shadow-xl"
          style={{ background: "oklch(0.23 0.025 252 / 0.92)" }}
        >
          <TileBtn active={tile === "dark"} onClick={() => setTile("dark")} label="Dark" />
          <TileBtn active={tile === "light"} onClick={() => setTile("light")} label="Light" />
          <TileBtn active={tile === "satellite"} onClick={() => setTile("satellite")} label="Sat" />
        </Card>
        <Card
          className="pointer-events-auto flex flex-col gap-2 p-2 text-xs shadow-xl"
          style={{ background: "oklch(0.23 0.025 252 / 0.92)" }}
        >
          <label className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5" /> Roads
            </span>
            <Switch checked={showOneway} onCheckedChange={setShowOneway} />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5" style={{ color: "var(--danger)" }} />
              Heatmap
            </span>
            <Switch checked={showHeatmap} onCheckedChange={setShowHeatmap} />
          </label>
        </Card>
      </div>

      {/* Place diversion zone */}
      <div className="pointer-events-none absolute right-4 top-44 z-[1000]">
        <Button
          size="sm"
          variant={placingZone ? "destructive" : "default"}
          className="pointer-events-auto shadow-xl"
          onClick={() => setPlacingZone((p) => !p)}
        >
          <Construction className="mr-1.5 h-4 w-4" />
          {placingZone ? "Cancel" : "Place diversion"}
        </Button>
      </div>

      {/* KPI strip */}
      <div className="pointer-events-none absolute left-4 top-20 z-[1000] grid w-72 grid-cols-2 gap-2">
        <KPI
          label="Vehicles"
          value={stats.total}
          icon={<MapPin className="h-3.5 w-3.5" />}
        />
        <KPI
          label="Flagged"
          value={stats.flagged}
          danger={stats.flagged > 0}
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
        <KPI label="True positive" value={stats.tp} accent="safe" />
        <KPI
          label="False positive"
          value={stats.fp}
          accent={stats.fp > 0 ? "warn" : undefined}
        />
        <KPI
          label="Suppressed (zone)"
          value={stats.suppressed}
          accent="warn"
          icon={<Construction className="h-3.5 w-3.5" />}
        />
        <KPI label="Sim tick" value={tickRef.current} mono />
      </div>

      {/* Sparkline */}
      <div className="pointer-events-none absolute left-4 top-[330px] z-[1000] w-72">
        <Card
          className="pointer-events-auto p-3"
          style={{ background: "var(--gradient-panel)" }}
        >
          <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Activity className="h-3 w-3" /> Flagged over time
            </span>
            <span className="font-mono">{history.at(-1) ?? 0}</span>
          </div>
          <Sparkline data={history} />
        </Card>
      </div>

      {/* Side panel */}
      <div className="pointer-events-none absolute bottom-4 right-4 z-[1000] w-[340px]">
        <Card
          className="pointer-events-auto overflow-hidden shadow-2xl"
          style={{ background: "var(--gradient-panel)" }}
        >
          <Tabs value={panel} onValueChange={(v) => setPanel(v as typeof panel)}>
            <TabsList className="grid w-full grid-cols-3 rounded-none bg-transparent">
              <TabsTrigger value="events">Events</TabsTrigger>
              <TabsTrigger value="controls">Controls</TabsTrigger>
              <TabsTrigger value="logic">Logic</TabsTrigger>
            </TabsList>

            <TabsContent value="events" className="m-0 p-0">
              <ScrollArea className="h-[300px]">
                {events.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No wrong-way events yet. They'll appear here in real time.
                  </div>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {events.map((e) => (
                      <li
                        key={e.id}
                        className="cursor-pointer px-3 py-2 text-xs transition-colors hover:bg-secondary/40"
                        onClick={() => setFollowId(e.vehicleId)}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className="font-semibold"
                            style={{
                              color: e.resolved
                                ? "var(--muted-foreground)"
                                : "var(--danger)",
                            }}
                          >
                            {e.resolved ? "✓" : "⚠"} {e.vehicleId}
                          </span>
                          <span className="font-mono text-muted-foreground">
                            {new Date(e.time).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="mt-0.5 text-muted-foreground">
                          Δ {e.delta.toFixed(0)}° · {e.lat.toFixed(4)},{" "}
                          {e.lng.toFixed(4)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </ScrollArea>
            </TabsContent>

            <TabsContent value="controls" className="m-0 space-y-4 p-4 text-xs">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={running ? "destructive" : "default"}
                  className="flex-1"
                  onClick={() => setRunning((r) => !r)}
                >
                  {running ? (
                    <Pause className="mr-1 h-3.5 w-3.5" />
                  ) : (
                    <Play className="mr-1 h-3.5 w-3.5" />
                  )}
                  {running ? "Pause" : "Play"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (!ways) return;
                    vehiclesRef.current = initVehicles(
                      ways,
                      30,
                      intruders,
                      Math.floor(Math.random() * 1e6),
                    );
                    resetDetections();
                    setEvents([]);
                    setHistory([]);
                    heatBucketsRef.current.clear();
                    setHeatPoints([]);
                    prevFlaggedRef.current = new Set();
                    pendingEventsRef.current = [];
                    pendingResolvedRef.current = [];
                    force((x) => x + 1);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
                {followId && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setFollowId(null)}
                  >
                    <Crosshair className="mr-1 h-3.5 w-3.5" /> Unfollow
                  </Button>
                )}
              </div>

              <SliderRow
                label="Sim speed"
                value={speed}
                min={0.2}
                max={4}
                step={0.1}
                suffix="×"
                onChange={setSpeed}
              />
              <SliderRow
                label="Intruders injected"
                value={intruders}
                min={0}
                max={8}
                step={1}
                onChange={setIntruders}
              />
              <SliderRow
                label="Angle threshold"
                value={angleThreshold}
                min={60}
                max={170}
                step={5}
                suffix="°"
                onChange={setAngleThreshold}
              />
              <SliderRow
                label="Streak required"
                value={streakNeeded}
                min={1}
                max={10}
                step={1}
                onChange={setStreakNeeded}
              />
              <SliderRow
                label="New zone radius"
                value={zoneRadius}
                min={20}
                max={300}
                step={10}
                suffix="m"
                onChange={setZoneRadius}
              />
              <div>
                <div className="mb-1 flex justify-between">
                  <span className="text-muted-foreground">Heatmap decay</span>
                  <span className="font-mono">
                    {heatDecay >= 1
                      ? "persistent"
                      : `${Math.round(heatDecay * 100)}%/s`}
                  </span>
                </div>
                <Slider
                  value={[heatDecay]}
                  min={0.5}
                  max={1}
                  step={0.01}
                  onValueChange={(v) => setHeatDecay(v[0])}
                />
                <div className="mt-1 text-[10px] text-muted-foreground">
                  Lower = recent hotspots only · Higher = persistent accumulation
                </div>
              </div>

              {zones.length > 0 && (
                <div>
                  <div className="mb-1 flex items-center justify-between text-muted-foreground">
                    <span>Diversion zones ({zones.length})</span>
                    <button
                      className="text-destructive hover:underline"
                      onClick={() => void clearAllZones()}
                    >
                      clear all
                    </button>
                  </div>
                  <ul className="space-y-1">
                    {zones.map((z) => (
                      <li
                        key={z.id}
                        className="flex items-center justify-between rounded-md border border-border/60 px-2 py-1"
                      >
                        <span className="flex items-center gap-1.5">
                          <Construction
                            className="h-3 w-3"
                            style={{ color: "var(--warning)" }}
                          />
                          {z.name} · {z.radiusM}m
                        </span>
                        <button
                          onClick={() => void removeZone(z.id)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </TabsContent>

            <TabsContent
              value="logic"
              className="m-0 space-y-3 p-4 text-xs text-muted-foreground"
            >
              <div className="text-sm font-semibold text-foreground">
                Detection model
              </div>
              <ol className="ml-4 list-decimal space-y-1.5">
                <li>Snap GPS to nearest OSM way segment.</li>
                <li>Compute segment bearing in the allowed direction.</li>
                <li>Δ = |heading − allowed|; flag if Δ &gt; {angleThreshold}°.</li>
                <li>Require streak ≥ {streakNeeded} samples (debounce GPS noise).</li>
                <li>Ignore speed &lt; 2 m/s; only oneway roads.</li>
                <li>
                  <strong className="text-foreground">
                    Suppress inside diversion zones
                  </strong>{" "}
                  — opposing flow is expected during road works.
                </li>
              </ol>
              <div className="rounded-md border border-border/60 p-2">
                <div className="font-semibold text-foreground">Legend</div>
                <LegendDot color="oklch(0.78 0.18 150)" label="Normal vehicle" />
                <LegendDot
                  color="oklch(0.78 0.13 80)"
                  label="Reversed on two-way (not flagged)"
                />
                <LegendDot
                  color="oklch(0.65 0.26 25)"
                  label="Flagged wrong-way"
                />
                <LegendDot
                  color="oklch(0.82 0.17 80)"
                  label="Inside diversion zone — suppressed"
                />
                <div className="mt-1 flex items-center gap-2">
                  <span
                    className="inline-block h-[2px] w-6"
                    style={{ background: "oklch(0.7 0.18 60)" }}
                  />
                  <span>Oneway road</span>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </Card>
      </div>

      {/* Bottom-left title + sync indicator */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-[1000]">
        <Card
          className="pointer-events-auto px-3 py-2 text-xs shadow-xl"
          style={{ background: "oklch(0.23 0.025 252 / 0.92)" }}
        >
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-primary" />
            <div className="flex-1">
              <div className="font-semibold">Wrong-Way Watch · Operator</div>
              <div className="text-muted-foreground">
                OSM · downtown Bengaluru · {ways.length} ways ·{" "}
                {ways.filter((w) => w.oneway).length} oneway
              </div>
            </div>
            <SyncChip state={serverSync} at={lastSyncAt} />
            <OperatorSignOut />
          </div>
        </Card>
      </div>

      {placingZone && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-[1001] -translate-x-1/2">
          <Card
            className="pointer-events-auto px-3 py-1.5 text-xs shadow-xl"
            style={{
              background: "oklch(0.82 0.17 80)",
              color: "oklch(0.15 0.02 250)",
            }}
          >
            Click on the map to place a {zoneRadius}m road-works diversion zone
          </Card>
        </div>
      )}
    </div>
  );
}

function ClickCapture({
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

function FollowVehicle({ vehicle }: { vehicle: Vehicle | null }) {
  const map = useMap();
  useEffect(() => {
    if (!vehicle) return;
    map.panTo([vehicle.pos.lat, vehicle.pos.lng], { animate: true, duration: 0.4 });
  }, [vehicle?.pos.lat, vehicle?.pos.lng, map, vehicle]);
  return null;
}

function TileBtn({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-secondary"
      }`}
    >
      {label}
    </button>
  );
}

function KPI({
  label,
  value,
  icon,
  danger,
  accent,
  mono,
}: {
  label: string;
  value: number;
  icon?: React.ReactNode;
  danger?: boolean;
  accent?: "safe" | "warn";
  mono?: boolean;
}) {
  const color = danger
    ? "oklch(0.65 0.26 25)"
    : accent === "safe"
      ? "oklch(0.78 0.18 150)"
      : accent === "warn"
        ? "oklch(0.82 0.17 80)"
        : "var(--foreground)";
  return (
    <Card
      className="px-2.5 py-2 shadow-lg backdrop-blur-md"
      style={{
        background: "oklch(0.23 0.025 252 / 0.92)",
        boxShadow: danger ? "var(--shadow-glow-danger)" : undefined,
      }}
    >
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        {icon}
        {label}
      </div>
      <div
        className={`text-lg font-semibold leading-tight ${mono ? "font-mono" : ""}`}
        style={{ color }}
      >
        {value}
      </div>
    </Card>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="mb-1 flex justify-between">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono">
          {value}
          {suffix ?? ""}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => onChange(v[0])}
      />
    </div>
  );
}

function Sparkline({ data }: { data: number[] }) {
  const w = 280,
    h = 40,
    pad = 2;
  if (data.length < 2) {
    return <svg width={w} height={h} />;
  }
  const max = Math.max(1, ...data);
  const step = (w - pad * 2) / Math.max(1, data.length - 1);
  const points = data
    .map((v, i) => {
      const x = pad + i * step;
      const y = h - pad - (v / max) * (h - pad * 2);
      return `${x},${y}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} className="block">
      <defs>
        <linearGradient id="spark" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="oklch(0.65 0.26 25)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="oklch(0.65 0.26 25)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polyline
        points={`${pad},${h - pad} ${points} ${w - pad},${h - pad}`}
        fill="url(#spark)"
        stroke="none"
      />
      <polyline
        points={points}
        fill="none"
        stroke="oklch(0.65 0.26 25)"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span
        className="inline-block h-3 w-3 rounded-full"
        style={{ background: color }}
      />
      <span>{label}</span>
    </div>
  );
}

function SyncChip({
  state,
  at,
}: {
  state: "idle" | "ok" | "error";
  at: number | null;
}) {
  const color =
    state === "ok"
      ? "oklch(0.78 0.18 150)"
      : state === "error"
        ? "oklch(0.65 0.26 25)"
        : "var(--muted-foreground)";
  const label =
    state === "ok"
      ? `synced${at ? ` ${new Date(at).toLocaleTimeString()}` : ""}`
      : state === "error"
        ? "sync error — retrying"
        : "idle";
  const Icon = state === "error" ? CloudOff : Cloud;
  return (
    <span
      className="flex items-center gap-1 text-[10px] tracking-wide"
      style={{ color }}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" />
    </span>
  );
}

function OperatorSignOut() {
  const { signOut, user } = useAuth();
  return (
    <button
      onClick={() => void signOut()}
      title={user?.email}
      className="ml-2 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-destructive"
    >
      Sign out
    </button>
  );
}
