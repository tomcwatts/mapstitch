import { beforeAll, describe, expect, it } from "vitest";
import { fetchJson, TEST_BASE_URL, waitForOk } from "../helpers/http";

describe("health", () => {
  beforeAll(async () => {
    await waitForOk(`${TEST_BASE_URL}/healthz`);
  });

  it("returns app metadata", async () => {
    const data = await fetchJson<{ status: string; name: string; version: string }>(
      `${TEST_BASE_URL}/healthz`,
    );
    expect(data.status).toBe("ok");
    expect(data.name).toBeDefined();
    expect(data.version).toBeDefined();
  });

  it("serves openapi.json", async () => {
    const data = await fetchJson<{ openapi: string }>(`${TEST_BASE_URL}/openapi.json`);
    expect(data.openapi).toBeDefined();
  });

  it("serves ai-plugin manifest", async () => {
    const data = await fetchJson<{ api: { url: string } }>(
      `${TEST_BASE_URL}/.well-known/ai-plugin.json`,
    );
    expect(data.api.url).toContain("/openapi.json");
  });
});
