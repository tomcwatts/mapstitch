import { beforeAll, describe, expect, it } from "vitest";
import { fetchJson, TEST_BASE_URL, waitForOk } from "../helpers/http";

describe("geocode", () => {
  beforeAll(async () => {
    await waitForOk(`${TEST_BASE_URL}/healthz`);
  });

  it("returns results", async () => {
    const results = await fetchJson<any[]>(
      `${TEST_BASE_URL}/v1/geocode?q=Golden%20Gate%20Bridge&limit=1`,
    );
    expect(Array.isArray(results)).toBe(true);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].display_name).toContain("Golden Gate Bridge");
  });
});
