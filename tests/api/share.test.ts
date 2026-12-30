import { beforeAll, describe, expect, it } from "vitest";
import { fetchJson, TEST_BASE_URL, waitForOk } from "../helpers/http";

describe("share", () => {
  beforeAll(async () => {
    await waitForOk(`${TEST_BASE_URL}/healthz`);
  });

  it("creates a share link", async () => {
    const payload = {
      title: "Shared Plan",
      stops: [
        { name: "Stop A", lat: 37.78, lng: -122.41 },
        { name: "Stop B", lat: 37.79, lng: -122.42 },
      ],
    };

    const created = await fetchJson<any>(`${TEST_BASE_URL}/v1/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    expect(created.url).toContain("/p/");
    expect(created.slug).toBeDefined();
    expect(created.routed).toBe(true);
    expect(created.mode).toBe("embedded");
    expect(created.management).toBeUndefined();
  });

  it("forces a stored editable share link when managed is true", async () => {
    const payload = {
      title: "Managed Shared Plan",
      managed: true,
      stops: [
        { name: "Stop A", lat: 37.78, lng: -122.41 },
        { name: "Stop B", lat: 37.79, lng: -122.42 },
      ],
    };

    const created = await fetchJson<any>(`${TEST_BASE_URL}/v1/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    expect(created.mode).toBe("stored");
    expect(created.url).toContain(`/p/${created.slug}`);
    expect(created.management?.token).toBeDefined();
    expect(created.management?.url).toContain(`/m/${created.slug}#`);

    const editable = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans/${created.slug}/manage`, {
      headers: { Authorization: `Bearer ${created.management.token}` },
    });
    expect(editable.title).toBe("Managed Shared Plan");
  });

  it("stores long default share links without edit management", async () => {
    const longNote = "x".repeat(500);
    const stops = Array.from({ length: 50 }, (_, index) => ({
      name: `Stop ${index + 1}`,
      lat: 37 + index * 0.001,
      lng: -122 - index * 0.001,
      note: longNote,
    }));

    const created = await fetchJson<any>(`${TEST_BASE_URL}/v1/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Long Shared Plan",
        stops,
        routing: "none",
      }),
    });

    expect(created.mode).toBe("stored");
    expect(created.reason).toBe("url_too_long");
    expect(created.management).toBeUndefined();

    const managedFetch = await fetch(`${TEST_BASE_URL}/v1/plans/${created.slug}/manage`, {
      headers: { Authorization: "Bearer any-token" },
    });
    expect(managedFetch.status).toBe(403);
  });
});
