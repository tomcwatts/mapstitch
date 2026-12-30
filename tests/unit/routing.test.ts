import { describe, expect, it, vi } from "vitest";
import fixture from "../fixtures/geoapify-walk.json";
import {
  createGeoapifyProvider,
  createOsrmProvider,
  createRouter,
  flattenGeometry,
  type RouteProvider,
} from "../../server/lib/routing";
import { createMemoryLimiter } from "../../server/lib/limiter";
import type { RouteInfo } from "../../server/planStore";

const stops = [
  { lat: 51.5129, lng: -0.1399 },
  { lat: 51.512, lng: -0.1218 },
];
const route: RouteInfo = {
  geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] },
  distance_m: 100,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function memoryCache() {
  const map = new Map<string, RouteInfo>();
  return {
    get: async (key: string) => map.get(key) ?? null,
    set: async (key: string, value: RouteInfo) => void map.set(key, value),
  };
}

function provider(over: Partial<RouteProvider> = {}): RouteProvider {
  return {
    name: "geoapify",
    maxPerMinute: Infinity,
    cacheScope: "a",
    fetchRoute: vi.fn(async () => route),
    ...over,
  };
}

const failing = () => vi.fn(async (): Promise<RouteInfo> => Promise.reject(new Error("HTTP 500")));

describe("geoapify provider", () => {
  it("asks for a ferry-free walk and joins the legs into one line", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => json(fixture));
    const result = await createGeoapifyProvider({
      apiKey: "secret",
      profile: "foot",
      userAgent: "Test/1",
      fetchImpl,
    }).fetchRoute(stops);

    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.searchParams.get("waypoints")).toBe("51.5129,-0.1399|51.512,-0.1218");
    expect(url.searchParams.get("mode")).toBe("walk");
    expect(url.searchParams.get("avoid")).toBe("ferries");
    expect(result.geometry.type).toBe("LineString");
    expect(result.geometry.coordinates[0]).toEqual(fixture.features[0].geometry.coordinates[0][0]);
    expect(result.distance_m).toBe(fixture.features[0].properties.distance);
    expect(result.duration_s).toBe(fixture.features[0].properties.time);
  });

  it("never puts the key in an error", async () => {
    const attempt = createGeoapifyProvider({
      apiKey: "secret",
      profile: "foot",
      userAgent: "Test/1",
      fetchImpl: async () => json({}, 401),
    }).fetchRoute(stops);
    await expect(attempt).rejects.toThrow(/^HTTP 401$/);
  });

  it("drops the repeated point where two legs meet", () => {
    const geometry = { type: "MultiLineString", coordinates: [[[0, 0], [1, 1]], [[1, 1], [2, 2]]] };
    expect(flattenGeometry(geometry)?.coordinates).toEqual([[0, 0], [1, 1], [2, 2]]);
    expect(flattenGeometry(undefined)).toBeNull();
  });
});

describe("osrm provider", () => {
  it("defaults to the public walking server, capped at its policy", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
      json({ routes: [{ geometry: route.geometry, distance: 5, duration: 6 }] }),
    );
    const osrm = createOsrmProvider({ profile: "foot", userAgent: "Test/1", fetchImpl });
    expect(await osrm.fetchRoute(stops)).toEqual({
      geometry: route.geometry,
      distance_m: 5,
      duration_s: 6,
    });
    expect(fetchImpl.mock.calls[0][0]).toContain(
      "https://routing.openstreetmap.de/routed-foot/route/v1/foot/-0.1399,51.5129;",
    );
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ "User-Agent": "Test/1" });
    expect(osrm.maxPerMinute).toBe(10);
  });

  it("does not cap your own server", () => {
    const own = createOsrmProvider({ profile: "foot", userAgent: "t", serviceUrl: "http://x:5000/" });
    expect(own.maxPerMinute).toBe(Infinity);
  });
});

describe("router", () => {
  it("serves repeats from the cache without using the visitor's allowance", async () => {
    const primary = provider();
    const find = createRouter({ providers: [primary], cache: memoryCache(), clientLimitPerMinute: 1 });
    expect((await find(stops, "ip")).route).toEqual(route);
    expect((await find(stops, "ip")).route).toEqual(route);
    expect(primary.fetchRoute).toHaveBeenCalledTimes(1);
    expect((await find([...stops].reverse(), "ip")).reason).toBe("rate_limited");
    expect((await find([...stops].reverse(), "other")).route).toEqual(route);
  });

  it("falls back when the first provider fails", async () => {
    const onError = vi.fn();
    const find = createRouter({
      providers: [
        provider({ fetchRoute: failing() }),
        provider({ name: "osrm", cacheScope: "b" }),
      ],
      cache: memoryCache(),
      clientLimitPerMinute: 1,
      onError,
    });
    expect((await find(stops, "ip")).route).toEqual(route);
    expect(onError).toHaveBeenCalledWith("geoapify", "HTTP 500");
  });

  it("reports why there is no route", async () => {
    const make = (over: Partial<RouteProvider>) =>
      createRouter({ providers: [provider(over)], cache: memoryCache(), clientLimitPerMinute: 0 });
    expect((await make({ fetchRoute: failing() })(stops, "ip")).reason).toBe("routing_failed");
    expect((await make({})([stops[0]], "ip")).reason).toBe("too_few_stops");
    const capped = make({ maxPerMinute: 1 });
    await capped(stops, "ip");
    expect((await capped([...stops].reverse(), "ip")).reason).toBe("rate_limited");
  });
});

describe("minute limiter", () => {
  it("frees up after a minute", () => {
    let time = 0;
    const allow = createMemoryLimiter(10, () => time);
    expect([allow("a", 2), allow("a", 2), allow("a", 2)]).toEqual([true, true, false]);
    time = 60_001;
    expect(allow("a", 2)).toBe(true);
  });
});
