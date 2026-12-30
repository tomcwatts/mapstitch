# Testing

This project uses a three-layer test stack:
- Unit tests (Vitest)
- API integration tests (Vitest + fetch)
- E2E UI tests (Playwright)

## Prerequisites

- Node.js 22.12+
- Playwright browsers installed:
  - `npx playwright install --with-deps`

## Running locally

Run the full suite (build + unit + API + E2E):

```bash
npm test
```

Run individual layers:

```bash
npm run test:unit
```

The API and browser tests need servers running. In separate terminals:

```bash
npm run build
npm run test:mocks
npm run test:serve
npm run test:api     # or test:e2e
```

## Test environment

The test runner starts a mock services server and the app in prod-like mode:

- App on Node: `http://localhost:3100`
- App in Cloudflare's local runtime: `http://localhost:3102` (no account needed)
- Mock services: `http://localhost:3101`
- Routes and geocode calls are handled by the mock server.

The API and E2E tests run against both, so the two hosts stay in step.

Environment variables used for the Node test server:
- `PORT=3100`
- `BASE_URL=http://localhost:3100`
- `ROUTE_SERVICE_URL=http://localhost:3101`
- `GEOCODE_BASE_URL=http://localhost:3101`
- `GEOCODE_CONTACT=test@example.com`
- `CORS_ORIGINS=http://localhost:3100`
- `PLAN_DB_PATH=./data/test-plans.db`

## CI

GitHub Actions runs:
1. `npm ci`
2. `npx playwright install --with-deps`
3. `npm test`
