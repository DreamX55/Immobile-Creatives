// Shared singleton simulation so the rider view and the operator dashboard
// observe the same vehicle world simultaneously. Auto-loads OSM, ticks forward,
// and exposes a tiny subscribe API for React components.
import { fetchRoads, type RoadWay } from "./osm";
import { initVehicles, stepSim, type Vehicle } from "./simulation";

type Listener = () => void;

class SimWorld {
  ways: RoadWay[] = [];
  vehicles: Vehicle[] = [];
  tick = 0;
  ready = false;
  intruders = 4;
  speed = 1;
  private listeners = new Set<Listener>();
  private timer: number | null = null;
  private loadPromise: Promise<void> | null = null;

  ensureLoaded() {
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = fetchRoads().then((w) => {
      this.ways = w;
      this.vehicles = initVehicles(w, 30, this.intruders);
      this.ready = true;
      this.start();
      this.emit();
    });
    return this.loadPromise;
  }

  setIntruders(n: number) {
    this.intruders = n;
    if (!this.ready) return;
    this.vehicles = initVehicles(this.ways, 30, n, 42 + n);
    this.tick = 0;
    this.emit();
  }

  setSpeed(s: number) { this.speed = s; }

  reseed(seed = Math.floor(Math.random() * 1e6)) {
    if (!this.ready) return;
    this.vehicles = initVehicles(this.ways, 30, this.intruders, seed);
    this.tick = 0;
    this.emit();
  }

  start() {
    if (this.timer != null) return;
    this.timer = window.setInterval(() => {
      stepSim({ ways: this.ways, vehicles: this.vehicles, tick: this.tick }, 0.5 * this.speed);
      this.tick += 1;
      this.emit();
    }, 250);
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() { for (const l of this.listeners) l(); }
}

export const simWorld = new SimWorld();
