import { describe, expect, it } from "vitest";
import { getNextInPin, getPinNumbers, groupStops } from "../../client/src/lib/stopPins";

const station = { lat: 46.819526, lng: 8.4025 };
const lake = { lat: 46.7936, lng: 8.39 };

describe("stop pins", () => {
  it("gives a place visited again a single pin", () => {
    expect(groupStops([station, lake, { ...station }, station])).toEqual([[0, 2, 3], [1]]);
  });

  it("keeps neighbors apart", () => {
    // About 22 meters north.
    expect(groupStops([station, { ...station, lat: station.lat + 0.0002 }])).toEqual([[0], [1]]);
  });

  it("steps through a pin's stops and wraps around", () => {
    expect(getNextInPin([0, 4, 7], 2)).toBe(0);
    expect(getNextInPin([0, 4, 7], 0)).toBe(4);
    expect(getNextInPin([0, 4, 7], 7)).toBe(0);
  });

  it("shortens long pins without hiding the selected stop", () => {
    expect(getPinNumbers([0, 1, 2, 3], -1)).toEqual({ shown: [0, 1, 2, 3], hidden: 0 });
    expect(getPinNumbers([0, 1, 2, 3, 4, 5], 5)).toEqual({ shown: [0, 1, 5], hidden: 3 });
  });
});
