import { useEffect } from "react";

export default function Api() {
  useEffect(() => {
    document.title = "Mapstitch API";
    return () => {
      document.title = "Mapstitch";
    };
  }, []);

  return (
    <div className="api-page">
      <header className="api-hero">
        <div className="api-hero-card">
          <p className="api-eyebrow">Mapstitch API</p>
          <h1>Turn ordered stops into a shareable, mobile map.</h1>
          <p className="api-lede">
            Mapstitch creates multi-stop routes and share links for agents, automations, and
            humans. Use the API directly or import the OpenAPI spec to generate tools.
          </p>
          <div className="api-hero-actions">
            <a className="api-primary" href="/openapi.json" target="_blank" rel="noreferrer">
              View OpenAPI
            </a>
            <a className="api-secondary" href="/">
              Open the builder
            </a>
          </div>
        </div>
        <div className="api-hero-note">
          <div>
            <p className="api-note-title">Share links, not files.</p>
            <p className="api-note-text">
              Very short plans fit in the URL. Most maps with a route are stored for 90 days at{" "}
              <code>/p/:slug</code>.
            </p>
          </div>
          <div>
            <p className="api-note-title">Agent-ready by default.</p>
            <p className="api-note-text">
              Import <code>/openapi.json</code> or <code>/.well-known/ai-plugin.json</code> to
              auto-generate tools in GPT builders and agent frameworks.
            </p>
          </div>
        </div>
      </header>

      <section className="api-section">
        <div className="api-section-header">
          <h2>Quick start</h2>
          <p>
            Plan creation and viewing are public. Management endpoints use the per-plan
            bearer token returned with stored plans. Replace <code>mapstitch.tafg1.workers.dev</code> with
            your own host when self-hosting.
          </p>
        </div>
        <div className="api-code-grid">
          <div className="api-code-card">
            <h3>Create a share link</h3>
            <pre>
              <code>{`curl -X POST https://mapstitch.tafg1.workers.dev/v1/share \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "SF Afternoon",
    "stops": [
      { "name": "Sotto Mare", "lat": 37.7993, "lng": -122.4082 },
      { "name": "CVS Powell", "lat": 37.7851, "lng": -122.4076 },
      { "name": "Coit Tower", "lat": 37.8024, "lng": -122.4058 }
    ]
  }'`}</code>
            </pre>
          </div>
          <div className="api-code-card">
            <h3>Create a stored plan</h3>
            <pre>
              <code>{`curl -X POST https://mapstitch.tafg1.workers.dev/v1/plans \\
  -H "Content-Type: application/json" \\
  -d '{
    "title": "SF Afternoon",
    "stops": [
      { "name": "Sotto Mare", "lat": 37.7993, "lng": -122.4082 },
      { "name": "CVS Powell", "lat": 37.7851, "lng": -122.4076 },
      { "name": "Coit Tower", "lat": 37.8024, "lng": -122.4058 }
    ]
  }'`}</code>
            </pre>
          </div>
        </div>
      </section>

      <section className="api-section">
        <div className="api-section-header">
          <h2>How it works</h2>
          <p>
            <strong>Embedded share links</strong> keep everything inside the URL so plans can
            be shared instantly. If the URL exceeds the limit, the API automatically falls
            back to a stored plan with a 90-day TTL.
          </p>
        </div>
        <div className="api-info-grid">
          <div className="api-info-card">
            <h3>Embedded link</h3>
            <p>
              The response includes <code>mode: "embedded"</code> and a <code>url</code> with a
              base64-encoded <code>data</code> parameter. Opening the link requires no further API
              calls.
            </p>
          </div>
          <div className="api-info-card">
            <h3>Stored plan</h3>
            <p>
              The response includes <code>mode: "stored"</code> and a short <code>/p/:slug</code>{" "}
              URL. Stored plans expire after 90 days and can include a private edit link.
            </p>
          </div>
          <div className="api-info-card">
            <h3>Managed plan</h3>
            <p>
              Stored plan creation returns <code>management.url</code> once. Use its token as a
              bearer credential to update, extend, or delete that plan.
            </p>
          </div>
        </div>
      </section>

      <section className="api-section">
        <div className="api-section-header">
          <h2>Other endpoints</h2>
          <p>Preview routes and add geocoding to your own UI.</p>
        </div>
        <div className="api-code-grid">
          <div className="api-code-card">
            <h3>Preview a route</h3>
            <pre>
              <code>{`curl -X POST https://mapstitch.tafg1.workers.dev/v1/preview-route \\
  -H "Content-Type: application/json" \\
  -d '{
    "stops": [
      { "name": "Stop 1", "lat": 37.7993, "lng": -122.4082 },
      { "name": "Stop 2", "lat": 37.7851, "lng": -122.4076 }
    ]
  }'`}</code>
            </pre>
          </div>
          <div className="api-code-card">
            <h3>Geocode a place</h3>
            <pre>
              <code>{`curl "https://mapstitch.tafg1.workers.dev/v1/geocode?q=Coit%20Tower&limit=3"`}</code>
            </pre>
          </div>
        </div>
      </section>

      <section className="api-section">
        <div className="api-section-header">
          <h2>Agent integration</h2>
          <p>
            Import the OpenAPI spec directly or use the AI plugin manifest. No custom
            wrappers required.
          </p>
        </div>
        <div className="api-links">
          <a className="api-link-card" href="/openapi.json" target="_blank" rel="noreferrer">
            <span>OpenAPI</span>
            <p>Import in GPT Actions, LangChain, or Postman.</p>
          </a>
          <a
            className="api-link-card"
            href="/.well-known/ai-plugin.json"
            target="_blank"
            rel="noreferrer"
          >
            <span>AI plugin manifest</span>
            <p>Use in GPT builders that accept plugin manifests.</p>
          </a>
          <a className="api-link-card" href="/api.md" target="_blank" rel="noreferrer">
            <span>API Markdown</span>
            <p>Static reference for LLMs and agents.</p>
          </a>
        </div>
      </section>

      <section className="api-section">
        <div className="api-section-header">
          <h2>No-code recipes</h2>
          <p>Use HTTP request modules in Make, Zapier, or n8n.</p>
        </div>
        <div className="api-recipes">
          <div className="api-recipe">
            <h3>n8n / Make</h3>
            <ol>
              <li>HTTP Request → POST</li>
              <li>URL: <code>https://mapstitch.tafg1.workers.dev/v1/share</code></li>
              <li>Body: JSON (same as the curl example)</li>
              <li>Use the returned <code>url</code> in a message step</li>
            </ol>
          </div>
          <div className="api-recipe">
            <h3>Zapier (Webhooks)</h3>
            <ol>
              <li>Webhook → POST</li>
              <li>Custom Request: JSON payload with stops</li>
              <li>Send the <code>url</code> in Gmail/Slack/Notion</li>
            </ol>
          </div>
        </div>
      </section>

      <section className="api-section api-section--tight">
        <div className="api-section-header">
          <h2>Limits and dependencies</h2>
        </div>
        <ul className="api-limits">
          <li>1–50 stops per request.</li>
          <li>Routes are walking routes from Geoapify, with OSRM as a backup. Turn routing off with <code>routing: "none"</code>.</li>
          <li>Each visitor can search for 30 places and save 20 maps a minute.</li>
        </ul>
      </section>
    </div>
  );
}
