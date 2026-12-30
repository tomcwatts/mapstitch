import { beforeAll, describe, expect, it } from "vitest";
import { TEST_BASE_URL, waitForOk } from "../helpers/http";

const post = (body: unknown) =>
  fetch(`${TEST_BASE_URL}/v1/plan-text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("plan text", () => {
  beforeAll(async () => {
    await waitForOk(`${TEST_BASE_URL}/healthz`);
  });

  it("still reads a simple list when there is no AI", async () => {
    const response = await post({ text: "- 9:00 Tate Modern\n- Nowhere Cafe - try the cake" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      title: "",
      area: "",
      reader: "lines",
      stops: [
        { name: "Tate Modern", note: "9:00", lat: 37.7749, lng: -122.4194 },
        { name: "Nowhere Cafe", note: "try the cake" },
      ],
    });
  });

  it("rejects empty and oversized text", async () => {
    expect((await post({ text: " " })).status).toBe(400);
    expect((await post({ text: "a".repeat(6001) })).status).toBe(400);
  });
});
