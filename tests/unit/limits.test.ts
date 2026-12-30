import { describe, expect, it } from "vitest";
import { createApp } from "../../server/app";
import type { SqlDatabase } from "../../server/db/types";
import { groupIp } from "../../server/lib/limiter";

const db: SqlDatabase = {
  get: async () => null,
  run: async () => ({ changes: 1 }),
};

describe("saving limits", () => {
  it("limits how many maps each visitor can save, however they send the route", async () => {
    const app = createApp({
      env: { SAVE_RATE_LIMIT_PER_MIN: "2" },
      name: "test",
      version: "0",
      db,
      getClientIp: (c) => c.req.header("test-ip") ?? "",
    });
    const save = async (path: string, ip: string) => {
      const response = await app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "test-ip": ip },
        body: JSON.stringify({ stops: [{ name: "A", lat: 1, lng: 2 }], routing: "none" }),
      });
      return response.status;
    };
    expect(await save("/v1/plans", "1.1.1.1")).toBe(201);
    expect(await save("/v1/share", "1.1.1.1")).toBe(201);
    expect(await save("/v1/plans", "1.1.1.1")).toBe(429);
    expect(await save("/v1/share", "1.1.1.1")).toBe(429);
    expect(await save("/v1/plans", "2.2.2.2")).toBe(201);
  });

  it("treats one IPv6 network as one visitor", () => {
    expect(groupIp("2001:db8:1:2:aaaa::1")).toBe(groupIp("2001:db8:1:2:bbbb:c:d:e"));
    expect(groupIp("2001:db8:1:2::1")).not.toBe(groupIp("2001:db8:1:3::1"));
    expect(groupIp("1.2.3.4")).toBe("1.2.3.4");
    expect(groupIp("::ffff:1.2.3.4")).toBe("::ffff:1.2.3.4");
  });
});
