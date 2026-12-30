# Setup Guide

## Quick start

```bash
npm install
npm run dev
```

The app uses the FOSSGIS public walking server by default, which is for light use only. No environment variables needed. To use Geoapify instead, put `GEOAPIFY_API_KEY=...` in `.env`.

Create a plan:

```bash
curl -X POST http://localhost:3002/v1/plans \
  -H "Content-Type: application/json" \
  -d '{
    "title": "SF Afternoon",
    "stops": [
      { "name": "Sotto Mare", "lat": 37.7993, "lng": -122.4082, "note": "Ask for outdoor seating." },
      { "name": "CVS Powell", "lat": 37.7851, "lng": -122.4076, "note": "Entrance on the east side." },
      { "name": "Coit Tower", "lat": 37.8024, "lng": -122.4058 }
    ]
  }'
```

Open the returned `url` in your browser. It only works on this computer. To follow a map on your phone, use a deployed copy: phones only share their location with secure sites.

Each stop can include an optional `note` (short guidance shown on the route).

## Using your own OSRM server (optional)

Set `ROUTE_SERVICE_URL` to its address. OSRM's [quick start](https://github.com/Project-OSRM/osrm-backend#quick-start) covers running one; build it with the `foot` profile for walking routes.

```bash
ROUTE_SERVICE_URL=http://localhost:5000 npm run dev
```

## Troubleshooting

- If the route shows on a blank background, confirm requests to `tiles.openfreemap.org` are not blocked. You can use another MapLibre style with:
  ```bash
  export VITE_MAP_STYLE_LIGHT=https://example.com/style.json
  export VITE_MAP_STYLE_DARK=https://example.com/style-dark.json
  ```

- If routing fails with your own OSRM server, check that it is running and that its profile matches `ROUTE_PROFILE`.

- Place search uses the server-side `/v1/geocode` proxy. If search fails, confirm outbound HTTPS access to Geoapify (if you set a key) or Nominatim.
