import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Runs the built app in Cloudflare's local runtime. No account or network is involved. */
const url = "http://localhost:3102";
const mocks = "http://localhost:3101";
const state = mkdtempSync(path.join(tmpdir(), "mapstitch-d1-"));
const wrangler = path.resolve("node_modules/.bin/wrangler");
const env = {
  ...process.env,
  CI: "1",
  WRANGLER_SEND_METRICS: "false",
  // The project's .env may hold real settings.
  CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
};
const vars = {
  BASE_URL: url,
  ROUTE_SERVICE_URL: mocks,
  GEOCODE_BASE_URL: mocks,
  ROUTE_RATE_LIMIT_PER_MIN: "0",
  GEOCODE_RATE_LIMIT_PER_MIN: "0",
  PLAN_TEXT_RATE_LIMIT_PER_MIN: "0",
  SAVE_RATE_LIMIT_PER_MIN: "0",
};

execFileSync(
  wrangler,
  ["d1", "migrations", "apply", "DB", "--local", "--persist-to", state],
  { stdio: "inherit", env },
);
const server = spawn(
  wrangler,
  [
    "dev",
    // Keeps the AI model off, since it only runs on Cloudflare's servers.
    "--local",
    "--port",
    "3102",
    "--host",
    "localhost:3102",
    "--persist-to",
    state,
    ...Object.entries(vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
  ],
  { stdio: "inherit", env },
);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.kill(signal));
}
server.on("close", (code) => {
  rmSync(state, { recursive: true, force: true });
  process.exit(code ?? 0);
});
