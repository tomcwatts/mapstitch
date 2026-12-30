import { beforeAll, describe, expect, it } from "vitest";
import { fetchJson, TEST_BASE_URL, waitForOk } from "../helpers/http";

type StopInput = { name: string; lat: number; lng: number; note?: string };

describe("plans", () => {
  beforeAll(async () => {
    await waitForOk(`${TEST_BASE_URL}/healthz`);
  });

  it("creates and fetches a plan", async () => {
    const stops: StopInput[] = [
      { name: "Stop A", lat: 37.78, lng: -122.41 },
      { name: "Stop B", lat: 37.79, lng: -122.42 },
      { name: "Stop C", lat: 37.8, lng: -122.43 },
    ];

    const created = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Test Plan", stops }),
    });

    expect(created.slug).toBeDefined();
    expect(created.url).toContain(`/p/${created.slug}`);
    expect(created.management?.token).toBeDefined();
    expect(created.management?.url).toContain(`/m/${created.slug}#`);
    expect(created.stops).toHaveLength(3);
    expect(created.route?.geometry?.coordinates?.length).toBeGreaterThan(1);
    expect(created.updatedAt).toBeDefined();

    const fetched = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans/${created.slug}`);
    expect(fetched.slug).toBe(created.slug);
    expect(fetched.url).toBe(created.url);
    expect(fetched.stops).toHaveLength(3);
    expect(fetched.management).toBeUndefined();
  });

  it("manages a plan with its private token", async () => {
    const created = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Managed Plan",
        stops: [
          { id: "a", name: "Stop A", lat: 37.78, lng: -122.41 },
          { id: "b", name: "Stop B", lat: 37.79, lng: -122.42, legMode: "flight" },
        ],
        routing: "none",
      }),
    });

    const missingToken = await fetch(`${TEST_BASE_URL}/v1/plans/${created.slug}/manage`);
    expect(missingToken.status).toBe(401);

    const badToken = await fetch(`${TEST_BASE_URL}/v1/plans/${created.slug}/manage`, {
      headers: { Authorization: "Bearer bad-token" },
    });
    expect(badToken.status).toBe(403);

    const editable = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans/${created.slug}/manage`, {
      headers: { Authorization: `Bearer ${created.management.token}` },
    });
    expect(editable.slug).toBe(created.slug);
    expect(editable.management).toBeUndefined();
    expect(editable.stops[1].legMode).toBe("flight");

    const updated = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans/${created.slug}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${created.management.token}`,
      },
      body: JSON.stringify({
        title: "Updated Managed Plan",
        stops: [
          { id: "a", name: "Updated A", lat: 37.781, lng: -122.411 },
          { id: "b", name: "Updated B", lat: 37.791, lng: -122.421, legMode: "flight" },
        ],
        route: {
          coordinates: [
            [-122.411, 37.781],
            [-122.421, 37.791],
          ],
          distance_m: 2000,
        },
      }),
    });
    expect(updated.title).toBe("Updated Managed Plan");
    expect(updated.stops[1].legMode).toBe("flight");
    expect(updated.route.distance_m).toBe(2000);

    const extended = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans/${created.slug}/extend`, {
      method: "POST",
      headers: { Authorization: `Bearer ${created.management.token}` },
    });
    expect(new Date(extended.expiresAt).getTime()).toBeGreaterThanOrEqual(
      new Date(updated.expiresAt).getTime(),
    );

    const deleted = await fetchJson<any>(`${TEST_BASE_URL}/v1/plans/${created.slug}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${created.management.token}` },
    });
    expect(deleted.deleted).toBe(true);

    const afterDelete = await fetch(`${TEST_BASE_URL}/v1/plans/${created.slug}`);
    expect(afterDelete.status).toBe(404);
  });
});
