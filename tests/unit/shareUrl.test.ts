import { describe, expect, it } from "vitest";
import { decodeShareData, encodeShareData } from "../../shared/shareUrl";

describe("shareUrl encode/decode", () => {
  it("round-trips share data", () => {
    const payload = {
      title: "Sample Route",
      stops: [
        { name: "Stop A", lat: 37.78, lng: -122.41, note: "Note" },
        { name: "Stop B", lat: 37.79, lng: -122.42 },
      ],
      route: {
        coordinates: [
          [-122.41, 37.78],
          [-122.42, 37.79],
        ] as Array<[number, number]>,
        distance_m: 1200,
        duration_s: 600,
      },
    };

    const encoded = encodeShareData(payload);
    const decoded = decodeShareData(encoded);

    expect(decoded).toEqual({
      title: payload.title,
      stops: payload.stops,
      route: payload.route,
    });
  });
});
