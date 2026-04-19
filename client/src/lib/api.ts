// Typed wrappers for backend API calls. Centralises base URL, auth header,
// and error handling.
const API_BASE =
  (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ||
  "http://localhost:4000";

const TOKEN_KEY = "ww.token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(tok: string | null) {
  try {
    if (tok) localStorage.setItem(TOKEN_KEY, tok);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export type AppRole = "operator" | "rider";

export type Me = {
  id: number;
  email: string;
  role: AppRole;
  displayName: string | null;
};

export type WrongWayEvent = {
  id: string;
  vehicleId: string;
  lat: number;
  lng: number;
  deltaDeg: number;
  headingDeg: number;
  speedMs: number;
  resolved: boolean;
  createdAt: number;
  resolvedAt: number | null;
};

export type ServerZone = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
  createdAt: number;
};

async function request<T>(
  path: string,
  opts: RequestInit = {},
  auth = true,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (auth) {
    const t = getToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) {
    const msg =
      (body && typeof body === "object" && "error" in body
        ? (body as { error: string }).error
        : undefined) || `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, body);
  }
  return body as T;
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(msg: string, status: number, body: unknown) {
    super(msg);
    this.status = status;
    this.body = body;
  }
}

export const api = {
  base: API_BASE,

  // --- Auth ---
  async signup(email: string, password: string, role: AppRole, displayName?: string) {
    const data = await request<{ token: string; user: Me }>(
      "/api/auth/signup",
      {
        method: "POST",
        body: JSON.stringify({ email, password, role, displayName }),
      },
      false,
    );
    setToken(data.token);
    return data.user;
  },
  async login(email: string, password: string) {
    const data = await request<{ token: string; user: Me }>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false,
    );
    setToken(data.token);
    return data.user;
  },
  async me(): Promise<Me | null> {
    if (!getToken()) return null;
    try {
      const r = await request<{ user: Me }>("/api/auth/me");
      return r.user;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setToken(null);
        return null;
      }
      throw e;
    }
  },
  signOut() {
    setToken(null);
  },

  // --- Events ---
  async listEvents(opts: { since?: number; unresolved?: boolean } = {}) {
    const params = new URLSearchParams();
    if (opts.since) params.set("since", String(opts.since));
    if (opts.unresolved) params.set("unresolved", "1");
    return request<{ events: WrongWayEvent[]; serverTime: number }>(
      `/api/events${params.toString() ? `?${params}` : ""}`,
    );
  },
  async ingestEvents(payload: {
    events?: Array<{
      id: string;
      vehicleId: string;
      lat: number;
      lng: number;
      deltaDeg: number;
      headingDeg: number;
      speedMs: number;
    }>;
    resolvedVehicleIds?: string[];
  }) {
    return request<{ inserted: number; resolved: number; serverTime: number }>(
      "/api/events",
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  // --- Zones ---
  async listZones() {
    return request<{ zones: ServerZone[] }>("/api/zones");
  },
  async createZone(zone: { name?: string; lat: number; lng: number; radiusM: number }) {
    return request<{ zone: ServerZone }>("/api/zones", {
      method: "POST",
      body: JSON.stringify(zone),
    });
  },
  async deleteZone(id: string) {
    return request<{ deleted: number }>(`/api/zones/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
  async clearZones() {
    return request<{ deleted: number }>("/api/zones", { method: "DELETE" });
  },
};
