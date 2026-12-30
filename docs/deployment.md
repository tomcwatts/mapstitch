# Deployment Guide

## Recommended: Cloudflare (free)

On the Workers Free plan, going over a daily limit makes requests fail until midnight UTC. It does not
start charging. Don't upgrade to the paid plan if you want to keep that guarantee.

| Free plan limit | Amount |
|-----------------|--------|
| API requests | 100,000 a day (pages and other files are unlimited) |
| Computing time | 10 ms per request |
| Database | 500 MB, 100,000 rows written a day |

1. Sign in: `npx wrangler login`
2. Create the database, and replace the `database_id` in `wrangler.jsonc` with the one it prints:
   `npx wrangler d1 create mapstitch`
3. In `wrangler.jsonc`, change `routes` to a domain in your Cloudflare account, or delete it to use the free
   `workers.dev` address
4. Create the tables: `npx wrangler d1 migrations apply DB --remote`
5. Build and deploy: `npm run build && npx wrangler deploy`
6. Add your free Geoapify key: `npx wrangler secret put GEOAPIFY_API_KEY`

Links use whichever address the site is opened on. To fix them to one domain, add
`"vars": { "BASE_URL": "https://your-domain.com" }` to `wrangler.jsonc`. Rate limits are set there too.

To try it locally with no account: `npm run build`, then
`npx wrangler d1 migrations apply DB --local` and `npx wrangler dev --local`. Pasted plans only read simple
lists this way, because the AI runs on Cloudflare. Put local settings in `.dev.vars`;
without that file, Wrangler reads `.env`.

## Running on your own server

The same app runs on Node, and needs:

- **Node.js 22.12+**
- **Persistent disk** — SQLite database file at `PLAN_DB_PATH` (default `./data/plans.db`). Losing it loses every saved map.
- **Outbound HTTPS** — for routing and place search

A single instance with 256-512MB RAM is enough.

Run `npm install` and `npm run build`, then:

```bash
TRUST_PROXY=1 BASE_URL=https://your-domain.com npm start
```

One process serves both the site and the API, on port 3001 unless you set `PORT`. Put it behind something that
handles HTTPS, such as Caddy or nginx: phones only share their location with secure sites.

### Settings

Set these as real environment variables. The server only reads `.env` in development.

| Setting | What it does |
|---------|--------------|
| `BASE_URL` | Your site's address, used in shared links |
| `GEOAPIFY_API_KEY` | Better routes and place search. Recommended for a public site |
| `TRUST_PROXY` | Set to `1` behind a proxy, so rate limits apply to each visitor. Leave it off if visitors connect directly |
| `PLAN_DB_PATH` | Where to keep the database (default `./data/plans.db`) |
| `GEOCODE_CONTACT` | Your email, which Nominatim asks for if you don't use Geoapify |

[`.env.example`](../.env.example) lists the rest. "Paste your plan" only reads simple lists here, with one place on
each line, because the AI runs on Cloudflare.

### Docker

```bash
docker build -t mapstitch .
docker run -p 8080:8080 -v mapstitch-data:/app/data -e BASE_URL=https://your-domain.com mapstitch
```

## Where routes come from

The first of these that is set up is used, and routes are cached for 30 days:

| Option | Cost | Limits | Setup |
|--------|------|--------|-------|
| **Geoapify** (recommended for a public site) | Free plan | 3,000 credits a day, one per leg | Set `GEOAPIFY_API_KEY` |
| **Your own [OSRM](https://github.com/Project-OSRM/osrm-backend) server** | A server to run it | The regions you load | Set `ROUTE_SERVICE_URL` |
| **FOSSGIS public OSRM** (default) | Free | About 10 requests a minute, no guarantees | None |

If Geoapify fails, the app falls back to OSRM. Both Geoapify and FOSSGIS require the credits shown on the map.
