import { describe, expect, it } from "vitest";
import { generateEditToken, hashEditToken } from "../../server/planStore";

describe("management tokens", () => {
  it("generates random URL-safe tokens and stable hashes", () => {
    const first = generateEditToken();
    const second = generateEditToken();

    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(first.length).toBeGreaterThan(30);
    expect(second).not.toBe(first);
    expect(hashEditToken(first)).toBe(hashEditToken(first));
    expect(hashEditToken(second)).not.toBe(hashEditToken(first));
  });
});
