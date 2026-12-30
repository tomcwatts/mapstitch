import { beforeAll, describe, expect, it } from "vitest";
import { TEST_BASE_URL, waitForOk } from "../helpers/http";

describe("request handling", () => {
  beforeAll(async () => {
    await waitForOk(`${TEST_BASE_URL}/healthz`);
  });

  it("rejects malformed JSON", async () => {
    const response = await fetch(`${TEST_BASE_URL}/v1/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{nope",
    });
    expect(response.status).toBe(400);
  });

  it("rejects routes with malformed coordinates", async () => {
    for (const coordinates of [[], [[1]], [[1, "2"]], [[1, 2, 3]], "nope"]) {
      const response = await fetch(`${TEST_BASE_URL}/v1/plans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stops: [{ name: "A", lat: 1, lng: 2 }],
          route: { coordinates },
        }),
      });
      expect(response.status).toBe(400);
    }
  });

  it("rejects oversized routes and stop ids", async () => {
    const stop = { name: "A", lat: 1, lng: 2 };
    for (const body of [
      { stops: [stop], route: { coordinates: Array(20_001).fill([1, 2]) } },
      { stops: [{ ...stop, id: "x".repeat(65) }] },
    ]) {
      const response = await fetch(`${TEST_BASE_URL}/v1/plans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
  });

  it("returns JSON errors for unknown plans and API paths", async () => {
    for (const path of ["/v1/plans/missing1", "/v1/nothing"]) {
      const response = await fetch(`${TEST_BASE_URL}${path}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toHaveProperty("error");
    }
  });

  it("only lets allowed websites call the API from a browser", async () => {
    const allowOrigin = async (origin: string) =>
      (
        await fetch(`${TEST_BASE_URL}/v1/plans`, { method: "OPTIONS", headers: { Origin: origin } })
      ).headers.get("access-control-allow-origin");
    expect(await allowOrigin(TEST_BASE_URL)).toBe(TEST_BASE_URL);
    expect(await allowOrigin("https://example.com")).toBeNull();
  });

  it("serves the app at shared map links", async () => {
    const response = await fetch(`${TEST_BASE_URL}/p/anything`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<div id="root">');
  });
});
