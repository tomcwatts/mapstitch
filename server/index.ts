import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Context } from "hono";
import packageJson from "../package.json";
import { createApp } from "./app";
import { openSqliteDatabase } from "./db/sqlite";

const VITE_URL = "http://localhost:5173";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isProduction = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT || 3001);
const devBaseUrl = process.env.BASE_URL || VITE_URL;

// Node gives up on a connection after 250 ms by default, which is too short to
// reach a routing server on another continent.
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);

const app = createApp({
  env: {
    ...process.env,
    BASE_URL: isProduction ? process.env.BASE_URL : devBaseUrl,
    GEOAPIFY_API_KEY: readGeoapifyKey(),
  },
  name: packageJson.name,
  version: packageJson.version,
  db: openSqliteDatabase(
    process.env.PLAN_DB_PATH || path.join(root, "data/plans.db"),
    path.join(root, "migrations/0001_init.sql"),
  ),
  // Anyone can send this header, so only believe it when your own proxy adds the last entry.
  getClientIp: (c: Context) =>
    (process.env.TRUST_PROXY === "1" && c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim()) ||
    getConnInfo(c).remote.address ||
    "unknown",
  devOrigin: isProduction ? undefined : VITE_URL,
});

if (isProduction) {
  const dist = path.join(root, "dist");
  app.use(serveStatic({ root: dist }));
  app.get("*", serveStatic({ root: dist, path: "index.html" }));
} else {
  app.get("/p/:slug", (c) => c.redirect(`${devBaseUrl}/p/${c.req.param("slug")}`));
  app.get("/m/:slug", (c) => c.redirect(`${devBaseUrl}/m/${c.req.param("slug")}`));
}

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`server running on http://localhost:${port}`);
});

/**
 * In development, also look in .env. Only this key is read: the rest of that
 * file may hold production settings such as the database path.
 */
function readGeoapifyKey() {
  const fromEnv = process.env.GEOAPIFY_API_KEY?.trim();
  if (fromEnv || isProduction) return fromEnv;
  try {
    return parseEnv(fs.readFileSync(path.join(root, ".env"), "utf-8")).GEOAPIFY_API_KEY?.trim();
  } catch {
    return undefined;
  }
}
