# Wrong-Way Watch

Real-time wrong-way driver detection **beyond highway ramps** — an operator's
traffic-control dashboard plus a rider-facing alert app, built on simulated
GPS traces against OpenStreetMap road geometry.

Built for the MIT-Mahe / Harman Automotive hackathon prompt *"Wrong-Way
Driver Detection beyond Ramps"*. The detector doesn't need ramp cameras — it
compares each vehicle's heading against the allowed direction of the OSM way
it's on, debounces GPS noise, and suppresses opposing flow inside operator-
defined road-works zones.

---

## What's inside

```
wrong-way-watch/
├── client/         Vite + React 19 + TanStack Router + Leaflet + Tailwind v4
│   └── src/
│       ├── components/   WrongWayMap (operator), RiderView, shadcn UI
│       ├── lib/          simulation, detection, collision (CPA/TTC), osm, geo, api
│       └── routes/       /, /login, /operator  (file-based routing)
│
└── server/         Node + Express + SQLite + JWT + bcrypt
    └── src/
        ├── db.ts         Schema + prepared statements (WAL mode)
        ├── auth.ts       bcrypt + JWT + requireAuth/requireRole middleware
        └── routes/       auth.ts, events.ts, zones.ts  (all zod-validated)
```

Everything runs locally. No cloud dependencies, no account to create — just
Node and npm.

---

## Quick start

```bash
# Requires Node ≥ 20
npm run install:all      # installs root + client + server
npm run dev              # runs server on :4000 and client on :5173 concurrently
```

Then open <http://localhost:5173>. On the login page, click **Demo Operator**
or **Demo Rider** — accounts are auto-seeded on first click.

### Separately, if you prefer two terminals

```bash
# terminal 1
cd server && npm install && npm run dev

# terminal 2
cd client && npm install && npm run dev
```

### Configuration

Copy `.env.example` to `.env` (or split it into `server/.env` and
`client/.env`) and override what you need. Defaults work out-of-the-box.

---

## How detection works

1. **Snap** each GPS sample to the nearest OSM way segment.
2. **Compute** the segment's bearing in the *allowed* direction.
3. **Delta** Δ = |heading − allowed|. Flag if Δ > threshold (default 110°).
4. **Debounce** — require a streak of ≥ N consecutive violating samples to
   filter GPS noise.
5. **Gate** on minimum speed (≥ 2 m/s) and on `oneway=yes` tags — two-way
   streets are ignored.
6. **Suppress** inside operator-placed diversion zones, where opposing flow
   is expected during road works.

Collision risk for the rider uses a **Closest-Point-of-Approach** (CPA)
calculation in local East-North meters, producing a time-to-closest-pass
and a closest-pass distance. The rider gets a pulsing banner + WebAudio beep
+ browser notification whenever CPA < 25 m and TTC < 20 s.

---

## API surface

All routes are under `/api`, all JSON.

| Method | Path | Auth | Notes |
|---|---|---|---|
| `POST` | `/api/auth/signup` | public | `{email, password, role, displayName?}` → `{token, user}` |
| `POST` | `/api/auth/login`  | public | `{email, password}` → `{token, user}` |
| `GET`  | `/api/auth/me`     | bearer | current user |
| `GET`  | `/api/events`      | bearer | `?since=<ms>&unresolved=1` |
| `POST` | `/api/events`      | operator | `{events?[], resolvedVehicleIds?[]}` — batched |
| `PATCH`| `/api/events/:id/resolve` | operator | |
| `GET`  | `/api/zones`       | bearer | list diversion zones |
| `POST` | `/api/zones`       | operator | `{name?, lat, lng, radiusM}` |
| `DELETE`| `/api/zones/:id`  | operator | remove one |
| `DELETE`| `/api/zones`      | operator | clear all |
| `GET`  | `/api/health`      | public | counts + uptime |

Tokens are JWT, stored by the client in `localStorage` under key `ww.token`.

---

## What each UI feature is really doing

| UI feature | Backing logic |
|---|---|
| Login / signup (rider / operator) | `POST /api/auth/signup` + `/login`, JWT persisted to `localStorage` |
| Role-gated routing | `GET /api/auth/me` on boot; `AuthGate` redirects anonymous users to `/login` and wrong-role users to their home |
| Operator: OSM road load | Overpass API direct from the browser (no proxy) |
| Operator: vehicle simulation | Mulberry32-seeded client-side sim that walks each vehicle along its polyline with GPS noise |
| Operator: angle/streak sliders | Hot-reloaded into the detector every tick |
| Operator: place diversion zone | `POST /api/zones` — **persisted across reloads** |
| Operator: zone list / clear all | `DELETE /api/zones/:id` and `DELETE /api/zones` |
| Operator: events panel + sparkline | Local detection; events **ingested to `/api/events`** in batches of up to 200 every 1.5 s |
| Operator: heatmap + decay slider | Coarse 25 m grid bucketing with configurable decay rate; rendered via leaflet.heat |
| Operator: sync indicator (bottom-left) | Shows cloud / cloud-off based on last `POST /api/events` result |
| Rider: geolocation / map-click fallback | `navigator.geolocation` with bbox check and picker fallback |
| Rider: destination search | Nominatim direct |
| Rider: road-snapped route | OSRM public demo server direct |
| Rider: ride animation + progress bar | Polyline segment walk at 10 m/s |
| Rider: collision alerts | CPA/TTC math + `startAlertBeep` + `new Notification(...)` |
| Rider: city alerts feed (top-left) | Polls `GET /api/events?unresolved=1` every 3 s — populated by any connected operator |
| Sign out | Clears JWT, redirects to `/login` |

---

## Scripts reference

```bash
# Root
npm run install:all    # install all workspaces
npm run dev            # run server + client concurrently
npm run build          # build client for production
npm run start          # run server in production mode (uses built SQLite schema)
npm run clean          # wipe node_modules + build output + SQLite file

# Server only
npm --workspace server run dev      # tsx watch
npm --workspace server run build    # tsc typecheck
npm --workspace server run clean    # drop the SQLite file

# Client only
npm --workspace client run dev      # vite
npm --workspace client run build    # tsc + vite build
npm --workspace client run preview  # serve the production build
```

---

## Troubleshooting

- **`better-sqlite3` fails to install** — you need a recent Node (≥ 20) with
  prebuilt binaries. If you see a `node-gyp` compile error, install build
  tools (`xcode-select --install` on macOS, `build-essential` + `python3`
  on Debian/Ubuntu) and re-run `npm install`.
- **CORS error in the browser** — the server defaults to allowing
  `http://localhost:5173`. If you change the client port, set
  `CLIENT_ORIGIN` in `.env` accordingly.
- **Demo buttons fail** — make sure the server is running. The demo login
  tries `POST /login`, and on failure falls back to `POST /signup` to seed
  the account.
- **OSM / Overpass / OSRM timeouts** — these are third-party services with
  rate limits. The client retries Overpass across two endpoints and falls
  back to a straight-line route if OSRM is unreachable.

---

## License

MIT
