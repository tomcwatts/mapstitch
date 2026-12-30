import { createHash } from "node:crypto";
import type { RouteGeometry, RouteInfo } from "../planStore";
import { requestJson, type FetchLike } from "./http";
import { createMemoryLimiter, type Limiter } from "./limiter";
import { simplifyLine } from "./simplifyLine";

export type RoutePoint = { lat: number; lng: number };

export type RouteProvider = {
  name: "geoapify" | "osrm";
  /** Upstream requests allowed per minute, across all users of this server. */
  maxPerMinute: number;
  /** Identifies the backend and profile, so cached routes never cross between them. */
  cacheScope: string;
  fetchRoute: (stops: RoutePoint[]) => Promise<RouteInfo>;
};

export type RouteCache = {
  get: (key: string) => Promise<RouteInfo | null>;
  set: (key: string, route: RouteInfo) => Promise<void>;
};

export type RouteResult =
  | { route: RouteInfo; reason?: undefined }
  | { route: null; reason: "too_few_stops" | "rate_limited" | "routing_failed" };

/** FOSSGIS community servers. Policy: about 10 requests/minute per application. */
const PUBLIC_OSRM_HOST = "https://routing.openstreetmap.de";
const PUBLIC_OSRM_MAX_PER_MINUTE = 10;

const GEOAPIFY_MODES: Record<string, string> = {
  foot: "walk",
  car: "drive",
  bike: "bicycle",
};

export function createOsrmProvider(options: {
  profile: string;
  userAgent: string;
  serviceUrl?: string;
  fetchImpl?: FetchLike;
}): RouteProvider {
  const { profile, userAgent, serviceUrl, fetchImpl = fetch } = options;
  const base = (serviceUrl || `${PUBLIC_OSRM_HOST}/routed-${profile}`).replace(/\/+$/, "");

  return {
    name: "osrm",
    maxPerMinute: base.startsWith(PUBLIC_OSRM_HOST) ? PUBLIC_OSRM_MAX_PER_MINUTE : Infinity,
    cacheScope: `osrm:${base}:${profile}`,
    async fetchRoute(stops) {
      const coords = stops.map((stop) => `${stop.lng},${stop.lat}`).join(";");
      const data = await requestJson(
        fetchImpl,
        `${base}/route/v1/${profile}/${coords}?overview=full&geometries=geojson&steps=false`,
        userAgent,
      );
      const route = data?.routes?.[0];
      if (!route?.geometry) throw new Error("no route in response");
      return {
        geometry: route.geometry,
        distance_m: route.distance,
        duration_s: route.duration,
      };
    },
  };
}

export function createGeoapifyProvider(options: {
  apiKey: string;
  profile: string;
  userAgent: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): RouteProvider {
  const { apiKey, profile, userAgent, fetchImpl = fetch } = options;
  const mode = GEOAPIFY_MODES[profile];
  if (!mode) throw new Error(`Geoapify does not support ROUTE_PROFILE "${profile}"`);
  const base = (options.baseUrl || "https://api.geoapify.com").replace(/\/+$/, "");

  return {
    name: "geoapify",
    maxPerMinute: 120,
    cacheScope: `geoapify:${mode}`,
    async fetchRoute(stops) {
      const params = new URLSearchParams({
        waypoints: stops.map((stop) => `${stop.lat},${stop.lng}`).join("|"),
        mode,
        apiKey,
      });
      // Without this, a stop near a river can send walkers onto a ferry.
      if (mode === "walk") params.set("avoid", "ferries");
      const data = await requestJson(fetchImpl, `${base}/v1/routing?${params}`, userAgent);
      const feature = data?.features?.[0];
      const geometry = flattenGeometry(feature?.geometry);
      if (!geometry) throw new Error("no route in response");
      return {
        geometry,
        distance_m: feature.properties?.distance,
        duration_s: feature.properties?.time,
      };
    },
  };
}

/** Geoapify returns one line per leg; plans store a single continuous line. */
export function flattenGeometry(geometry: any): RouteGeometry | null {
  const lines: number[][][] =
    geometry?.type === "MultiLineString"
      ? geometry.coordinates
      : geometry?.type === "LineString"
        ? [geometry.coordinates]
        : [];
  const coordinates: Array<[number, number]> = [];
  for (const [lng, lat] of lines.flat()) {
    const last = coordinates[coordinates.length - 1];
    if (!last || last[0] !== lng || last[1] !== lat) coordinates.push([lng, lat]);
  }
  return coordinates.length >= 2 ? { type: "LineString", coordinates } : null;
}

export function routeCacheKey(scope: string, stops: RoutePoint[]) {
  // Five decimals is about one metre.
  const points = stops.map((stop) => `${stop.lat.toFixed(5)},${stop.lng.toFixed(5)}`).join("|");
  return createHash("sha256").update(`${scope}|${points}`).digest("hex");
}

/** Tries each provider in order. Cached routes cost nothing and skip every limit. */
export function createRouter(options: {
  providers: RouteProvider[];
  cache: RouteCache;
  clientLimitPerMinute: number;
  allowClient?: Limiter;
  allowProvider?: Limiter;
  onError?: (provider: string, message: string) => void;
}) {
  const { providers, cache, clientLimitPerMinute, onError } = options;
  const allowClient = options.allowClient ?? createMemoryLimiter();
  const allowProvider = options.allowProvider ?? createMemoryLimiter();

  return async function route(stops: RoutePoint[], clientId: string): Promise<RouteResult> {
    if (stops.length < 2) return { route: null, reason: "too_few_stops" };

    let clientChecked = false;
    let attempted = false;
    for (const provider of providers) {
      const key = routeCacheKey(provider.cacheScope, stops);
      const cached = await cache.get(key);
      if (cached) return { route: cached };

      if (!clientChecked) {
        if (!(await allowClient(clientId, clientLimitPerMinute))) {
          return { route: null, reason: "rate_limited" };
        }
        clientChecked = true;
      }
      if (!(await allowProvider(provider.name, provider.maxPerMinute))) continue;

      attempted = true;
      let found: RouteInfo;
      try {
        found = await provider.fetchRoute(stops);
      } catch (err) {
        onError?.(provider.name, err instanceof Error ? err.message : "unknown error");
        continue;
      }
      const { geometry } = found;
      const route = {
        ...found,
        geometry: { ...geometry, coordinates: simplifyLine(geometry.coordinates) },
      };
      await cache.set(key, route);
      return { route };
    }
    return { route: null, reason: attempted ? "routing_failed" : "rate_limited" };
  };
}
