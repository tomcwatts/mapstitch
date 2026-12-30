# Mapstitch

[![Tests](https://github.com/tomcwatts/mapstitch/actions/workflows/tests.yml/badge.svg)](https://github.com/tomcwatts/mapstitch/actions/workflows/tests.yml)

**Turn a list of stops into a map you can follow on your phone.**

Give Mapstitch an ordered list of places. It draws the walking route between them and gives you a link. Whoever opens it sees the route, your notes for each stop, and where they are right now. No app and no account.

**[Try it live →](https://mapstitch.tafg1.workers.dev)**

<p align="center">
  <img src="docs/images/share-light.webp" width="270" alt="A shared map of a London walk on a phone: six numbered stops joined by a route, with a list of stops and notes below" />
  &nbsp;&nbsp;
  <img src="docs/images/share-dark.webp" width="270" alt="The same map in dark mode, zoomed in on the second stop" />
</p>

## What it does

- **Paste your plan.** Drop in a message, a note or an itinerary. AI picks out the places and puts them on the map in order. Names like "Malaga" are looked for near you first, unless the plan is for somewhere else.
- **Follow along live.** Your location moves along the route as you walk.
- **Share with a link.** Maps are kept for 90 days, and you can extend them.
- **Edit later.** Every map you publish on the site comes with a private link for changing or deleting it.
- **Made for AI agents.** Creating a map takes one API call with no key, so an assistant can turn an itinerary into a map.

<p align="center">
  <img src="docs/images/builder-desktop.webp" width="800" alt="The map editor on a desktop, with a London route and a panel for editing stops" />
</p>

## Run it yourself

You need Node.js 22.12 or newer. There is nothing to configure and no key to get.

```bash
npm install
npm run dev
```

Open http://localhost:5173.

Out of the box, routes and place search come from free community servers meant for light use. Pasting a plan works with a simple list, one place on each line; reading messier text uses Cloudflare's AI, so it needs the Cloudflare version. For a real site, add a free [Geoapify](https://www.geoapify.com/pricing) key to a file called `.env`. It also makes search work as you type:

```bash
GEOAPIFY_API_KEY=your-key
```

## Make a map from code

```bash
curl -X POST https://mapstitch.tafg1.workers.dev/v1/share \
  -H "Content-Type: application/json" \
  -d '{
    "title": "SF Afternoon",
    "stops": [
      { "name": "Ferry Building", "lat": 37.7955, "lng": -122.3937, "note": "Coffee first." },
      { "name": "Coit Tower", "lat": 37.8024, "lng": -122.4058 },
      { "name": "Washington Square", "lat": 37.8008, "lng": -122.4101, "note": "Picnic on the grass." }
    ]
  }'
```

Open the `url` in the response. Maps like this one are kept for 90 days. Add `"managed": true` to get a private link for changing or deleting it. See the [API guide](client/public/api.md) for everything else, or point an agent at [`/openapi.json`](https://mapstitch.tafg1.workers.dev/openapi.json). For Claude Code, this repo includes a [ready-made agent](.claude/agents/mapstitch-map-maker.md) that turns itineraries into maps.

## How it works

```mermaid
graph LR
  Phone["Phone or browser"] --> API["Mapstitch API"]
  Agent["AI agent"] --> API
  API --> DB[("SQLite / Cloudflare D1")]
  API -- "pasted plans" --> AI["Cloudflare Workers AI"]
  API --> Geoapify["Geoapify<br/>routes and search"]
  API -. "if Geoapify fails" .-> OSRM["OSRM<br/>routes"]
  Phone --> Tiles["OpenFreeMap<br/>map background"]
```

React, MapLibre GL and TypeScript in the browser; Hono on the server. The same server code runs on Cloudflare Workers and on Node, and every API and browser test runs against both.

- **AI reads, but never guesses locations.** It only picks out names and notes. Each place is then looked up, and weak matches are shown as "not found" instead of getting a wrong pin.
- **One bad provider doesn't break routing.** Routes fall back to a second service and are cached for 30 days.
- **It runs on a free plan.** Each request has to finish within 10 ms of computing time, so route lines are simplified to within a metre before they are stored.
- **The map doesn't depend on its background.** The route and stops still appear if the map service is down.

## Deploy

Mapstitch runs on Cloudflare's free plan, which stops at its limits instead of billing you. The [deployment guide](docs/deployment.md) covers that and running it on your own server.

## Development

```bash
npm test             # everything: build, types, unit, API and browser tests
npm run test:unit    # just the quick ones
```

Browser tests need a one-time `npx playwright install`. More in [docs/testing.md](docs/testing.md) and [docs/setup.md](docs/setup.md).

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Map background by [OpenFreeMap](https://openfreemap.org) and [OpenMapTiles](https://openmaptiles.org). Routes powered by [Geoapify](https://www.geoapify.com) and [OSRM](https://project-osrm.org).

## Contributing

Ideas, bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE)
