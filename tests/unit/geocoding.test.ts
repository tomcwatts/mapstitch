import { describe, expect, it } from "vitest";
import { createGeoapifyGeocoder } from "../../server/lib/geocoding";

function setup(body: unknown, status = 200) {
  const urls: URL[] = [];
  const geocoder = createGeoapifyGeocoder({
    apiKey: "secret-key",
    userAgent: "Test/1",
    fetchImpl: async (url) => {
      urls.push(new URL(url));
      return Response.json(body, { status });
    },
  });
  return { geocoder, urls };
}

const tate = {
  place_id: "abc",
  formatted: "Tate Modern, Bankside, London",
  lat: 51.5074,
  lon: -0.0993,
  bbox: { lon1: -0.101, lat1: 51.506, lon2: -0.097, lat2: 51.509 },
};

describe("Geoapify place search", () => {
  it("returns places in the shape the app already uses", async () => {
    const { geocoder } = setup({ results: [tate] });
    expect(await geocoder.search({ text: "tate", limit: 5 })).toEqual([
      {
        place_id: "abc",
        display_name: "Tate Modern, Bankside, London",
        lat: "51.5074",
        lon: "-0.0993",
        boundingbox: ["51.506", "51.509", "-0.101", "-0.097"],
      },
    ]);
  });

  it("suggests nearby places while typing and searches the world otherwise", async () => {
    const { geocoder, urls } = setup({ results: [] });
    await geocoder.search({ text: "tate", limit: 5, suggest: true, near: { lat: 51.5, lng: -0.1 } });
    await geocoder.search({ text: "tate", limit: 5 });
    expect(urls.map((url) => [url.pathname, url.searchParams.get("bias")])).toEqual([
      ["/v1/geocode/autocomplete", "proximity:-0.1,51.5"],
      ["/v1/geocode/search", "countrycode:none"],
    ]);
  });

  it("does not leak the key when a request fails", async () => {
    const { geocoder } = setup({}, 401);
    await expect(geocoder.search({ text: "tate", limit: 5 })).rejects.toThrow(/^HTTP 401$/);
  });
});
