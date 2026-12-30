import { describe, expect, it } from "vitest";
import { ACTIVE_STOP_MARKER_Z_INDEX, getStopMarkerZIndex } from "../../client/src/lib/markerStack";

describe("marker stacking", () => {
  it("draws the selected marker above later overlapping markers", () => {
    expect(Number(getStopMarkerZIndex(0, true))).toBe(ACTIVE_STOP_MARKER_Z_INDEX);
    expect(Number(getStopMarkerZIndex(11, false))).toBeLessThan(
      ACTIVE_STOP_MARKER_Z_INDEX,
    );
  });

  it("keeps inactive markers in stop order", () => {
    expect(getStopMarkerZIndex(0, false)).toBe("1");
    expect(getStopMarkerZIndex(11, false)).toBe("12");
  });
});
