# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project Overview

Mapstitch is an AI-first mobile map app that converts an ordered list of stops into a shareable, mobile-friendly map with live GPS location tracking. Plans are created via API (designed for AI agents) and viewed in a mobile web UI.

## Commands

```bash
npm run dev          # Start both client (port 5173) and server (port 3002) concurrently
npm run dev:client   # Vite dev server only (port 5173)
npm run dev:server   # Node server with tsx watch (port 3002)
npm run build        # Build React app to dist/
npm start            # Production server (NODE_ENV=production)
npm run typecheck    # TypeScript checks
npm test             # Full test suite (build + unit + API + E2E)
npm run test:unit    # Vitest unit tests
npm run test:api     # Vitest API integration tests
npm run test:e2e     # Playwright E2E tests
```

Tests run against local mock services and a prod-like server. See `docs/testing.md` for details.

Quick start:
```bash
npx playwright install --with-deps
npm test
```

## Environment Variables

All optional — the app runs with sensible defaults out of the box (`npm install && npm run dev`). See `.env.example` for the full list.

Key overrides:
- `GEOAPIFY_API_KEY` — Use Geoapify for routing (OSRM as fallback) and place search (default: unset, which uses Nominatim for search)
- `ROUTE_SERVICE_URL` — OSRM endpoint (default: FOSSGIS `https://routing.openstreetmap.de/routed-<profile>`)
- `BASE_URL` — Base URL for shareable links (default: `http://localhost:5173` in dev)
- `ROUTE_PROFILE` — Routing mode: `walking`/`driving`/`cycling` (default: `walking`)
- `PLAN_DB_PATH` — SQLite file path (default: `./data/plans.db`)

## Architecture

**Monorepo with two apps sharing one `package.json`:**

- **`client/`** — React 19 + Vite 7 frontend. Wouter for routing, MapLibre GL for maps. Pages: Builder (`/`, and `/m/:slug` for editing a saved map), PlanMap (`/p/:slug`, the shared map) and Api (`/api`). All state via React hooks, no external state management. CSS is in `client/src/index.css` (mobile-first, optimized for iPhone with safe-area-inset).
- **`server/`** — Hono API shared by two hosts. `app.ts` has every route; `worker.ts` runs it on Cloudflare (D1 database, settings in `wrangler.jsonc`) and `index.ts` runs it on Node (SQLite file). `planStore.ts` stores plans, `lib/` has routing, place search and rate limits. The database schema is in `migrations/`.
- **`docs/`** — `setup.md` for local setup, `deployment.md` for hosting and `testing.md` for tests.

**Data flow:** `POST /v1/plans` → Zod validation → route from Geoapify or OSRM → database insert → returns slug + shareable URL. Client fetches plan at `/v1/plans/:slug` and renders map with route polyline and numbered markers.

**Pasted plans:** `POST /v1/plan-text` → AI picks out names and notes (`server/lib/planText.ts`) → each place is looked up → stops. The AI never supplies coordinates, and the text is never stored or logged. Without Cloudflare's AI, it reads one place per line.

**Key conventions:**
- TypeScript strict mode everywhere. Base config in `tsconfig.base.json`, extended by `client/tsconfig.json` and `server/tsconfig.json` (Bundler module resolution).
- Zod for all input validation (schemas in `server/planStore.ts`).
- SQLite stores stops/route as JSON text columns. Plans auto-expire via TTL (default 90 days).
- Vite proxies `/v1` requests to the Node server in dev.
- Slug-based plan identifiers (8-char alphanumeric), not UUIDs.
- No ORM — plain SQL through the small `SqlDatabase` interface in `server/db/`.
- Anything imported by `server/app.ts` must also run on Cloudflare: no file system, and under 10 ms of computing time per request.
