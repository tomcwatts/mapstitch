import { describe, expect, it } from "vitest";
import { simplifyLine } from "../../server/lib/simplifyLine";

describe("simplifyLine", () => {
  it("drops points on a straight line and keeps corners", () => {
    const corner: [number, number] = [-0.1, 51.51];
    expect(
      simplifyLine([[-0.1, 51.5], [-0.1, 51.505], corner, [-0.095, 51.51], [-0.09, 51.51]]),
    ).toEqual([[-0.1, 51.5], corner, [-0.09, 51.51]]);
  });

  it("keeps detours of more than a metre, including out-and-back ones", () => {
    const there: [number, number][] = [[-0.1, 51.5], [-0.1, 51.5001], [-0.1, 51.5]];
    expect(simplifyLine(there)).toEqual(there);
  });
});
