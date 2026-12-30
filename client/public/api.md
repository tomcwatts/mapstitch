# Mapstitch API

Mapstitch turns ordered stops into a shareable, mobile-friendly map with live GPS. Plan creation and viewing are public; plan management uses a per-plan bearer token returned when a stored plan is created.

## Quick start

### Create a share link

```bash
curl -X POST https://mapstitch.tafg1.workers.dev/v1/share \
  -H "Content-Type: application/json" \
  -d '{
    "title": "SF Afternoon",
    "stops": [
      { "name": "Sotto Mare", "lat": 37.7993, "lng": -122.4082 },
      { "name": "CVS Powell", "lat": 37.7851, "lng": -122.4076 },
      { "name": "Coit Tower", "lat": 37.8024, "lng": -122.4058 }
    ]
  }'
```

### Create a stored plan

```bash
curl -X POST https://mapstitch.tafg1.workers.dev/v1/plans \
  -H "Content-Type: application/json" \
  -d '{
    "title": "SF Afternoon",
    "stops": [
      { "name": "Sotto Mare", "lat": 37.7993, "lng": -122.4082 },
      { "name": "CVS Powell", "lat": 37.7851, "lng": -122.4076 },
      { "name": "Coit Tower", "lat": 37.8024, "lng": -122.4058 }
    ]
  }'
```

## How it works

- **Embedded share links** keep everything inside the URL (`mode: "embedded"`). Opening the link requires no API calls.
- Routes are added for you. Send `"routing": "none"` for straight lines, or your own as `"route": { "coordinates": [[lng, lat], ...], "distance_m": 1200, "duration_s": 900 }`.
- If the URL is too long, the API falls back to a **stored plan** (`mode: "stored"`) with a 90-day TTL. Most maps with a route are stored. Add `"managed": true` to be able to change or delete one later.
- **Managed plans** include `management.url` once at creation time. Use that token as a bearer credential to update, extend, or delete the plan.

## Other endpoints

### Preview a route

```bash
curl -X POST https://mapstitch.tafg1.workers.dev/v1/preview-route \
  -H "Content-Type: application/json" \
  -d '{
    "stops": [
      { "name": "Stop 1", "lat": 37.7993, "lng": -122.4082 },
      { "name": "Stop 2", "lat": 37.7851, "lng": -122.4076 }
    ]
  }'
```

### Geocode a place

```bash
curl "https://mapstitch.tafg1.workers.dev/v1/geocode?q=Coit%20Tower&limit=3"
```

## Agent integration

- OpenAPI spec: https://mapstitch.tafg1.workers.dev/openapi.json
- AI plugin manifest: https://mapstitch.tafg1.workers.dev/.well-known/ai-plugin.json

## No-code recipes

**n8n / Make**
1. HTTP Request → POST
2. URL: `https://mapstitch.tafg1.workers.dev/v1/share`
3. Body: JSON (same as the curl example)
4. Use the returned `url` in a message step

**Zapier (Webhooks)**
1. Webhook → POST
2. Custom Request: JSON payload with stops
3. Send the `url` in Gmail/Slack/Notion

## Limits and dependencies

- 1–50 stops per request.
- Routes are walking routes from Geoapify, with OSRM as a backup. Turn routing off with `routing: "none"`.
- Each visitor can search for 30 places and save 20 maps a minute.
- "Paste your plan" on the site uses a small shared AI allowance, so it isn't part of the public API. Agents can read the plan themselves and send the stops.
