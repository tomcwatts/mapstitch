import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { buildShareUrlWithData, encodeShareData } from "../shared/shareUrl";
import aiPluginTemplate from "./ai-plugin.json";
import openApiSpec from "./openapi.json";
import type { SqlDatabase } from "./db/types";
import { createGeoapifyGeocoder, createNominatimGeocoder, type Place } from "./lib/geocoding";
import { createMemoryLimiter, groupIp, type Limiter } from "./lib/limiter";
import {
  isNearHome,
  locateStops,
  MAX_PLAN_TEXT,
  readPlanLines,
  readPlanWithAi,
  type AskModel,
  type FoundStop,
  type Home,
} from "./lib/planText";
import { normalizeProfile } from "./lib/normalizeProfile";
import { createGeoapifyProvider, createOsrmProvider, createRouter } from "./lib/routing";
import {
  createCache,
  createPlanSchema,
  createPlanStore,
  stopInputSchema,
  type PlanRecord,
  type RouteInfo,
} from "./planStore";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 512 * 1024;
const MAX_ROUTE_POINTS = 20_000;

export type AppSettings = {
  /** Plain settings, as listed in .env.example. */
  env: Record<string, string | undefined>;
  name: string;
  version: string;
  db: SqlDatabase;
  getClientIp: (c: Context) => string;
  /** The visitor's rough location, guessed from their connection. */
  getHome?: (c: Context) => Home | undefined;
  /** Extra origin allowed to call the API, for the Vite dev server. */
  devOrigin?: string;
  /** Reads pasted plans. Without it, plans need one place on each line. */
  askModel?: AskModel;
  limiters?: Partial<
    Record<"routeClient" | "routeProvider" | "geocodeClient" | "planTextClient" | "saveClient", Limiter>
  >;
};

const shareRouteSchema = z
  .object({
    // Checked by hand: routes have thousands of points, and Zod is slow on each one.
    coordinates: z.custom<Array<[number, number]>>(isCoordinateList, "Expected [lng, lat] pairs"),
    distance_m: z.number().optional(),
    duration_s: z.number().optional(),
  })
  .strict();

const shareInputSchema = z
  .object({
    title: z.string().max(200).optional().nullable(),
    stops: z.array(stopInputSchema).min(1).max(50),
    route: shareRouteSchema.optional().nullable(),
    slug: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9_-]+$/)
      .optional(),
    routing: z.enum(["auto", "none"]).optional(),
    managed: z.boolean().optional(),
  })
  .strict();

const previewRouteSchema = z.object({ stops: z.array(stopInputSchema).min(2).max(50) }).strict();

const planTextSchema = z
  .object({
    text: z.string().trim().min(2).max(MAX_PLAN_TEXT),
    near: z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
      .optional(),
  })
  .strict();

const createPlanRequestSchema = createPlanSchema
  .extend({
    route: shareRouteSchema.optional().nullable(),
    routing: z.enum(["auto", "none"]).optional(),
  })
  .strict();

type RouteRequest = Pick<z.infer<typeof createPlanRequestSchema>, "stops" | "route" | "routing">;

export function logEvent(event: string, data: Record<string, unknown>) {
  console.log(JSON.stringify({ event, time: new Date().toISOString(), ...data }));
}

export function createApp(settings: AppSettings) {
  const { env, db, limiters = {} } = settings;
  const getClientIp = (c: Context) => groupIp(settings.getClientIp(c));
  const configuredBaseUrl = env.BASE_URL?.replace(/\/+$/, "");
  const maxShareUrlLength = positiveNumber(env.MAX_SHARE_URL_LENGTH, 1800);
  const plans = createPlanStore(db, positiveNumber(env.PLAN_TTL_DAYS, 90));

  const userAgent = `Mapstitch/${settings.version}`;
  const profile = normalizeProfile(env.ROUTE_PROFILE || "foot");
  const geoapifyKey = env.GEOAPIFY_API_KEY?.trim();
  const osrm = createOsrmProvider({ profile, userAgent, serviceUrl: env.ROUTE_SERVICE_URL });
  const findRoute = createRouter({
    providers: geoapifyKey
      ? [
          createGeoapifyProvider({
            apiKey: geoapifyKey,
            profile,
            userAgent,
            baseUrl: env.GEOAPIFY_BASE_URL,
          }),
          osrm,
        ]
      : [osrm],
    cache: createCache<RouteInfo>(db, 30 * DAY_MS),
    clientLimitPerMinute: Number(env.ROUTE_RATE_LIMIT_PER_MIN || "30"),
    allowClient: limiters.routeClient,
    allowProvider: limiters.routeProvider,
    onError: (provider, message) => logEvent("routing_error", { provider, message }),
  });

  const contact = env.GEOCODE_CONTACT?.trim();
  const geocoder = geoapifyKey
    ? createGeoapifyGeocoder({ apiKey: geoapifyKey, userAgent, baseUrl: env.GEOAPIFY_BASE_URL })
    : createNominatimGeocoder({
        userAgent: contact ? `${userAgent} (${contact})` : userAgent,
        baseUrl: env.GEOCODE_BASE_URL,
      });
  const geocodeCache = createCache<Place[]>(
    db,
    positiveNumber(env.GEOCODE_CACHE_TTL_MS, DAY_MS),
  );
  const geocodeLimit = Number(env.GEOCODE_RATE_LIMIT_PER_MIN || "30");
  const planTextLimit = Number(env.PLAN_TEXT_RATE_LIMIT_PER_MIN || "5");
  const allowPlanText = limiters.planTextClient ?? createMemoryLimiter();
  const saveLimit = Number(env.SAVE_RATE_LIMIT_PER_MIN || "20");
  const allowSave = limiters.saveClient ?? createMemoryLimiter();
  const allowGeocode = limiters.geocodeClient ?? createMemoryLimiter();

  const allowedOrigins = new Set(
    [...(env.CORS_ORIGINS || "").split(","), configuredBaseUrl, settings.devOrigin]
      .map((origin) => origin?.trim())
      .filter((origin): origin is string => Boolean(origin))
      .map(normalizeOrigin),
  );

  const getBaseUrl = (c: Context) => {
    if (configuredBaseUrl) return configuredBaseUrl;
    const url = new URL(c.req.url);
    const proto = c.req.header("x-forwarded-proto") || url.protocol.replace(":", "");
    return `${proto}://${c.req.header("x-forwarded-host") || url.host}`;
  };

  async function resolveRoute(c: Context, { stops, route, routing }: RouteRequest) {
    if (route) return { route: toRouteInfo(route), failed: false };
    if (routing === "none" || stops.length < 2) return { route: null, failed: false };
    const found = await findRoute(stops, getClientIp(c));
    return { route: found.route, failed: !found.route };
  }

  /** The response to send if the caller is saving maps too quickly. */
  async function refuseSave(c: Context): Promise<Response | undefined> {
    if (await allowSave(`save:${getClientIp(c)}`, saveLimit)) return undefined;
    return c.json({ error: "Too many maps saved at once. Wait a minute, then try again." }, 429);
  }

  function serializePlan(c: Context, plan: PlanRecord) {
    return {
      slug: plan.slug,
      url: `${getBaseUrl(c)}/p/${plan.slug}`,
      title: plan.title,
      stops: plan.stops,
      route: plan.route,
      createdAt: plan.createdAt,
      updatedAt: plan.updatedAt,
      expiresAt: plan.expiresAt,
    };
  }

  const serializeManagement = (c: Context, slug: string, token?: string) =>
    token ? { url: `${getBaseUrl(c)}/m/${slug}#${token}`, token } : undefined;

  const planNotFound = (c: Context) => c.json({ error: "Plan not found" }, 404);

  /** The response to send if the caller may not manage this plan. */
  async function refuseAccess(c: Context, slug: string): Promise<Response | undefined> {
    const token = getBearerToken(c.req.header("authorization"));
    switch (await plans.checkAccess(slug, token)) {
      case "not_found":
        return planNotFound(c);
      case "missing_token":
        return c.json({ error: "Missing management token" }, 401);
      case "denied":
        return c.json({ error: "Invalid management token" }, 403);
    }
  }

  const app = new Hono();

  app.onError((err, c) => {
    logEvent("server_error", { path: c.req.path, message: err.message });
    return c.json({ error: "Something went wrong" }, 500);
  });

  app.use(async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && (allowedOrigins.has("*") || allowedOrigins.has(normalizeOrigin(origin)))) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Vary", "Origin");
      c.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    await next();
  });

  app.use(
    "/v1/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "Request too large" }, 413),
    }),
  );

  app.get("/healthz", (c) =>
    c.json({
      status: "ok",
      name: settings.name,
      version: settings.version,
      time: new Date().toISOString(),
    }),
  );

  app.get("/openapi.json", (c) => c.json(openApiSpec));

  app.get("/.well-known/ai-plugin.json", (c) =>
    c.json({
      ...aiPluginTemplate,
      api: { ...aiPluginTemplate.api, url: `${getBaseUrl(c)}/openapi.json` },
    }),
  );

  app.get("/v1/geocode", async (c) => {
    const text = (c.req.query("q") ?? "").trim().slice(0, 200);
    const requested = Number(c.req.query("limit") ?? NaN);
    const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 10) : 5;
    const suggest = c.req.query("suggest") === "1";
    const near = parseNear(c.req.query("near"));

    if (text.length < 2) return c.json({ error: "Query too short" }, 400);

    if (!(await allowGeocode(`geocode:${getClientIp(c)}`, geocodeLimit))) {
      return c.json({ error: "Rate limit exceeded" }, 429);
    }

    const query = { text, limit, suggest, near };
    const key = `geocode:${geocoder.name}:${JSON.stringify({ ...query, text: text.toLowerCase() })}`;
    const cached = await geocodeCache.get(key);
    if (cached) return c.json(cached);

    let places: Place[];
    try {
      places = await geocoder.search(query);
    } catch (err) {
      logEvent("geocoding_error", {
        provider: geocoder.name,
        message: err instanceof Error ? err.message : "unknown error",
      });
      return c.json({ error: "Geocoding failed" }, 502);
    }
    await geocodeCache.set(key, places);
    return c.json(places);
  });

  /** Turns pasted text into stops. The text is never stored or logged. */
  app.post("/v1/plan-text", async (c) => {
    const parsed = planTextSchema.safeParse(await readJson(c));
    if (!parsed.success) return invalidInput(c, parsed.error);

    if (!(await allowPlanText(`plan-text:${getClientIp(c)}`, planTextLimit))) {
      return c.json({ error: "Rate limit exceeded" }, 429);
    }

    const { text } = parsed.data;
    const visitorHome = settings.getHome?.(c);
    const home = visitorHome && isNearHome(visitorHome, parsed.data.near) ? visitorHome : undefined;
    let outline = readPlanLines(text);
    let reader = "lines";
    if (settings.askModel) {
      try {
        outline = await readPlanWithAi(settings.askModel, text, home?.name);
        reader = "ai";
      } catch (err) {
        // Usually the free daily allowance. A simple list still works without AI.
        const message = err instanceof z.ZodError || err instanceof SyntaxError ? "bad reply" : String(err);
        logEvent("plan_text_error", { message: message.slice(0, 200) });
      }
    }

    // With AI, a plan without an area is a trip through several countries, so home is no guide.
    const near = parsed.data.near ?? (reader === "lines" ? home : undefined);
    let stops: FoundStop[];
    try {
      stops = await locateStops(outline, geocoder, near);
    } catch (err) {
      logEvent("geocoding_error", {
        provider: geocoder.name,
        message: err instanceof Error ? err.message : "unknown error",
      });
      return c.json({ error: "Geocoding failed" }, 502);
    }
    const found = stops.filter((stop) => stop.lat !== undefined).length;
    logEvent("plan_text_read", { reader, stops: stops.length, found });
    return c.json({ title: outline.title, area: outline.area, stops, reader });
  });

  app.post("/v1/share", async (c) => {
    const parsed = shareInputSchema.safeParse(await readJson(c));
    if (!parsed.success) return invalidInput(c, parsed.error);

    const tooMany = await refuseSave(c);
    if (tooMany) return tooMany;

    const { slug = "local", title, stops, managed } = parsed.data;
    const { route, failed } = await resolveRoute(c, parsed.data);
    const data = encodeShareData({
      title: title ?? null,
      stops,
      route: route && {
        coordinates: route.geometry.coordinates,
        distance_m: route.distance_m,
        duration_s: route.duration_s,
      },
    });
    const url = buildShareUrlWithData(getBaseUrl(c), data, slug);
    const routed = Boolean(route);
    const routing_failed = failed || undefined;

    if (managed || url.length > maxShareUrlLength) {
      const reason = managed ? undefined : "url_too_long";
      const plan = await plans.createPlan({ title: title ?? undefined, stops }, route, {
        managed: Boolean(managed),
      });
      logEvent("share_created", {
        mode: "stored",
        routed,
        reason: reason ?? "managed",
        stops: stops.length,
      });
      return c.json(
        {
          slug: plan.slug,
          data,
          url: `${getBaseUrl(c)}/p/${plan.slug}`,
          mode: "stored",
          routed,
          reason,
          routing_failed,
          management: serializeManagement(c, plan.slug, plan.managementToken),
        },
        201,
      );
    }

    const reason = failed ? "routing_failed" : undefined;
    logEvent("share_created", { mode: "embedded", routed, reason, stops: stops.length });
    return c.json({ slug, data, url, mode: "embedded", routed, reason, routing_failed }, 201);
  });

  app.post("/v1/preview-route", async (c) => {
    const parsed = previewRouteSchema.safeParse(await readJson(c));
    if (!parsed.success) return invalidInput(c, parsed.error);

    const { route, reason } = await findRoute(parsed.data.stops, getClientIp(c));
    if (reason === "rate_limited") return c.json({ error: "Rate limit exceeded" }, 429);
    if (!route) return c.json({ error: "Routing failed" }, 424);
    return c.json({ route });
  });

  app.post("/v1/plans", async (c) => {
    const parsed = createPlanRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) return invalidInput(c, parsed.error);

    const tooMany = await refuseSave(c);
    if (tooMany) return tooMany;

    const { route, failed } = await resolveRoute(c, parsed.data);
    const plan = await plans.createPlan(parsed.data, route);
    const routing_failed = failed || undefined;
    logEvent("plan_created", { routed: Boolean(route), routing_failed, stops: plan.stops.length });
    return c.json(
      {
        ...serializePlan(c, plan),
        management: serializeManagement(c, plan.slug, plan.managementToken),
        routing_failed,
      },
      201,
    );
  });

  app.get("/v1/plans/:slug", async (c) => {
    const plan = await plans.getPlan(c.req.param("slug"));
    return plan ? c.json(serializePlan(c, plan)) : planNotFound(c);
  });

  app.get("/v1/plans/:slug/manage", async (c) => {
    const slug = c.req.param("slug");
    const refusal = await refuseAccess(c, slug);
    if (refusal) return refusal;
    const plan = await plans.getPlan(slug);
    return plan ? c.json(serializePlan(c, plan)) : planNotFound(c);
  });

  app.put("/v1/plans/:slug", async (c) => {
    const slug = c.req.param("slug");
    const refusal = await refuseAccess(c, slug);
    if (refusal) return refusal;

    const parsed = createPlanRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) return invalidInput(c, parsed.error);

    const tooMany = await refuseSave(c);
    if (tooMany) return tooMany;

    const { route, failed } = await resolveRoute(c, parsed.data);
    const plan = await plans.updatePlan(slug, parsed.data, route);
    if (!plan) return planNotFound(c);

    const routing_failed = failed || undefined;
    logEvent("plan_updated", {
      slug: plan.slug,
      routed: Boolean(route),
      routing_failed,
      stops: plan.stops.length,
    });
    return c.json({ ...serializePlan(c, plan), routing_failed });
  });

  app.post("/v1/plans/:slug/extend", async (c) => {
    const slug = c.req.param("slug");
    const refusal = await refuseAccess(c, slug);
    if (refusal) return refusal;
    const plan = await plans.extendPlan(slug);
    return plan ? c.json(serializePlan(c, plan)) : planNotFound(c);
  });

  app.delete("/v1/plans/:slug", async (c) => {
    const slug = c.req.param("slug");
    const refusal = await refuseAccess(c, slug);
    if (refusal) return refusal;
    await plans.deletePlan(slug);
    logEvent("plan_deleted", { slug });
    return c.json({ deleted: true });
  });

  app.all("/v1/*", (c) => c.json({ error: "Not found" }, 404));

  return app;
}

/** Invalid JSON becomes undefined, which the schemas then reject. */
const readJson = (c: Context): Promise<unknown> => c.req.json().catch(() => undefined);

const invalidInput = (c: Context, error: z.ZodError) =>
  c.json({ error: "Invalid input", details: z.flattenError(error) }, 400);

function toRouteInfo(route: z.infer<typeof shareRouteSchema>): RouteInfo {
  return {
    geometry: { type: "LineString", coordinates: route.coordinates },
    distance_m: route.distance_m,
    duration_s: route.duration_s,
  };
}

function isCoordinateList(value: unknown) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_ROUTE_POINTS &&
    value.every(
      (point) =>
        Array.isArray(point) &&
        point.length === 2 &&
        Number.isFinite(point[0]) &&
        Number.isFinite(point[1]),
    )
  );
}

/** Rounded to about 10 km, so nearby searches share cached answers. */
function parseNear(value?: string) {
  const [lat, lng] = (value ?? "").split(",").map((part) => (part.trim() ? Number(part) : NaN));
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return undefined;
  return { lat: Number(lat.toFixed(1)), lng: Number(lng.toFixed(1)) };
}

function getBearerToken(header?: string) {
  const [scheme, token] = (header ?? "").split(/\s+/, 2);
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

function normalizeOrigin(value: string) {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return value;
  }
}

function positiveNumber(value: string | undefined, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}
