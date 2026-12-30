import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { SqlDatabase } from "./db/types";

export const legModeSchema = z.enum(["route", "flight"]);

export const stopInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  note: z.string().max(500).optional(),
  legMode: legModeSchema.optional(),
});

export const createPlanSchema = z.object({
  title: z.string().max(200).optional(),
  stops: z.array(stopInputSchema).min(1).max(50),
});

export type StopInput = z.infer<typeof stopInputSchema>;
export type CreatePlanInput = z.infer<typeof createPlanSchema>;

export type RouteGeometry = {
  type: "LineString";
  coordinates: Array<[number, number]>;
};

export type RouteInfo = {
  geometry: RouteGeometry;
  distance_m?: number;
  duration_s?: number;
};

export type PlanRecord = {
  slug: string;
  title: string | null;
  stops: Array<StopInput & { id: string }>;
  route: RouteInfo | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
};

export type CreatedPlanRecord = PlanRecord & {
  managementToken?: string;
};

type PlanRow = {
  slug: string;
  title: string | null;
  stops_json: string;
  route_json: string | null;
  created_at: number;
  updated_at: number | null;
  expires_at: number;
};

function generateSlug(length = 8): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let slug = "";
  while (slug.length < length) {
    // Skipping the highest values keeps every character equally likely.
    const [byte] = randomBytes(1);
    if (byte < alphabet.length * 4) slug += alphabet[byte % alphabet.length];
  }
  return slug;
}

function normalizeNote(note?: string) {
  if (!note) return undefined;
  const cleaned = note.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

export function generateEditToken() {
  return randomBytes(32).toString("base64url");
}

export function hashEditToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function verifyEditTokenHash(token: string, storedHash: string | null | undefined) {
  if (!storedHash) return false;
  const actual = Buffer.from(hashEditToken(token), "hex");
  const expected = Buffer.from(storedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function normalizeStops(stops: StopInput[]) {
  return stops.map((stop, index) => ({
    ...stop,
    note: normalizeNote(stop.note),
    id: stop.id?.trim() || `${index + 1}`,
    legMode: stop.legMode,
  }));
}

function rowToPlan(row: PlanRow): PlanRecord {
  const stops = JSON.parse(row.stops_json) as Array<StopInput & { id: string }>;
  const route = row.route_json ? (JSON.parse(row.route_json) as RouteInfo) : null;
  return {
    slug: row.slug,
    title: row.title ?? null,
    stops,
    route,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at ?? row.created_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
  };
}

export type PlanStore = ReturnType<typeof createPlanStore>;

export function createPlanStore(db: SqlDatabase, ttlDays = 90) {
  const ttlMs = ttlDays * 24 * 60 * 60 * 1000;

  async function getPlan(slug: string): Promise<PlanRecord | null> {
    const row = await db.get<PlanRow>(
      `SELECT slug, title, stops_json, route_json, created_at, updated_at, expires_at
       FROM plans WHERE slug = ? AND expires_at > ?`,
      slug,
      Date.now(),
    );
    return row ? rowToPlan(row) : null;
  }

  return {
    getPlan,

    async createPlan(
      input: CreatePlanInput,
      route: RouteInfo | null,
      { managed = true }: { managed?: boolean } = {},
    ): Promise<CreatedPlanRecord> {
      const now = Date.now();
      const expiresAt = now + ttlMs;
      const title = input.title?.trim() || null;
      const stops = normalizeStops(input.stops);
      const managementToken = managed ? generateEditToken() : undefined;

      await db.run("DELETE FROM plans WHERE expires_at <= ?", now);

      let slug: string;
      let inserted: { changes: number };
      do {
        slug = generateSlug();
        inserted = await db.run(
          `INSERT INTO plans
             (slug, title, stops_json, route_json, created_at, updated_at, edit_token_hash, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (slug) DO NOTHING`,
          slug,
          title,
          JSON.stringify(stops),
          route ? JSON.stringify(route) : null,
          now,
          now,
          managementToken ? hashEditToken(managementToken) : null,
          expiresAt,
        );
      } while (inserted.changes === 0);

      return {
        slug,
        title,
        stops,
        route,
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
        managementToken,
      };
    },

    /** Reads only the token, so checking access to a large map stays cheap. */
    async checkAccess(slug: string, token: string | null) {
      const row = await db.get<{ edit_token_hash: string | null }>(
        "SELECT edit_token_hash FROM plans WHERE slug = ? AND expires_at > ?",
        slug,
        Date.now(),
      );
      if (!row) return "not_found";
      if (!token) return "missing_token";
      return verifyEditTokenHash(token, row.edit_token_hash) ? "allowed" : "denied";
    },

    async updatePlan(
      slug: string,
      input: CreatePlanInput,
      route: RouteInfo | null,
    ): Promise<PlanRecord | null> {
      const now = Date.now();
      const title = input.title?.trim() || null;
      const stops = normalizeStops(input.stops);
      const row = await db.get<Pick<PlanRow, "created_at" | "expires_at">>(
        `UPDATE plans SET title = ?, stops_json = ?, route_json = ?, updated_at = ?
         WHERE slug = ? AND expires_at > ?
         RETURNING created_at, expires_at`,
        title,
        JSON.stringify(stops),
        route ? JSON.stringify(route) : null,
        now,
        slug,
        now,
      );
      return (
        row && {
          slug,
          title,
          stops,
          route,
          createdAt: new Date(row.created_at).toISOString(),
          updatedAt: new Date(now).toISOString(),
          expiresAt: new Date(row.expires_at).toISOString(),
        }
      );
    },

    async extendPlan(slug: string) {
      const now = Date.now();
      await db.run(
        "UPDATE plans SET expires_at = ?, updated_at = ? WHERE slug = ? AND expires_at > ?",
        now + ttlMs,
        now,
        slug,
        now,
      );
      return getPlan(slug);
    },

    async deletePlan(slug: string) {
      await db.run("DELETE FROM plans WHERE slug = ?", slug);
    },
  };
}

/** Saved answers from the routing and place-search services. */
export function createCache<T>(db: SqlDatabase, ttlMs: number) {
  return {
    async get(key: string): Promise<T | null> {
      const row = await db.get<{ value_json: string }>(
        "SELECT value_json FROM cache WHERE key = ? AND expires_at > ?",
        key,
        Date.now(),
      );
      return row ? (JSON.parse(row.value_json) as T) : null;
    },
    async set(key: string, value: T) {
      const now = Date.now();
      try {
        await db.run("DELETE FROM cache WHERE expires_at <= ?", now);
        await db.run(
          "INSERT OR REPLACE INTO cache (key, value_json, expires_at) VALUES (?, ?, ?)",
          key,
          JSON.stringify(value),
          now + ttlMs,
        );
      } catch (err) {
        // The answer is still good, so a full database shouldn't stop it from being used.
        console.error("cache write failed", err instanceof Error ? err.message : err);
      }
    },
  };
}
