import packageJson from "../package.json";
import { createApp } from "./app";
import { createD1Database, type D1Binding } from "./db/d1";
import { createCloudflareModel, type AiBinding } from "./lib/cloudflareAi";
import {
  createCloudflareLimiter,
  createMemoryLimiter,
  type Limiter,
  type RateLimitBinding,
} from "./lib/limiter";

type Bindings = {
  DB: D1Binding;
  ROUTE_LIMITER: RateLimitBinding;
  GEOCODE_LIMITER: RateLimitBinding;
  OSRM_LIMITER: RateLimitBinding;
  PLAN_TEXT_LIMITER: RateLimitBinding;
  SAVE_LIMITER: RateLimitBinding;
  AI: AiBinding;
};

/** Cloudflare's guess from the visitor's connection. Any part can be missing. */
type VisitorLocation = {
  city?: string;
  region?: string;
  country?: string;
  latitude?: string;
  longitude?: string;
};

let app: ReturnType<typeof createApp> | undefined;

/** Cloudflare's entry point. It serves the built site itself; only API calls reach this. */
export default {
  fetch(request: Request, env: Bindings & Record<string, unknown>) {
    app ??= build(env);
    return app.fetch(request);
  },
};

function build(env: Bindings & Record<string, unknown>) {
  const settings = Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
  const allowOsrm = createCloudflareLimiter(env.OSRM_LIMITER);
  const allowOther = createMemoryLimiter();
  const routeProvider: Limiter = (name, limit) =>
    name === "osrm" ? allowOsrm(name, limit) : allowOther(name, limit);

  return createApp({
    env: settings,
    name: packageJson.name,
    version: packageJson.version,
    db: createD1Database(env.DB),
    getClientIp: (c) => c.req.header("cf-connecting-ip") || "unknown",
    getHome: (c) => readHome((c.req.raw as Request & { cf?: VisitorLocation }).cf),
    askModel: createCloudflareModel(env.AI),
    limiters: {
      routeClient: createCloudflareLimiter(env.ROUTE_LIMITER),
      geocodeClient: createCloudflareLimiter(env.GEOCODE_LIMITER),
      planTextClient: createCloudflareLimiter(env.PLAN_TEXT_LIMITER),
      saveClient: createCloudflareLimiter(env.SAVE_LIMITER),
      routeProvider,
    },
  });
}

function readHome(location?: VisitorLocation) {
  const { city, region, country, latitude, longitude } = location ?? {};
  if (!city || !country || !latitude || !longitude) return undefined;
  const countryName = new Intl.DisplayNames(["en"], { type: "region" }).of(country) ?? country;
  return {
    name: [city, region, countryName].filter(Boolean).join(", "),
    lat: Number(latitude),
    lng: Number(longitude),
  };
}
