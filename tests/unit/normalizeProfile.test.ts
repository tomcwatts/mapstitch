import { describe, expect, it } from "vitest";
import { normalizeProfile } from "../../server/lib/normalizeProfile";

describe("normalizeProfile", () => {
  it("maps friendly names to OSRM profiles", () => {
    expect(normalizeProfile("walking")).toBe("foot");
    expect(normalizeProfile("driving")).toBe("car");
    expect(normalizeProfile("cycling")).toBe("bike");
  });

  it("passes through unknown profiles", () => {
    expect(normalizeProfile("foot")).toBe("foot");
    expect(normalizeProfile("custom")).toBe("custom");
  });
});
