import { describe, expect, it } from "vitest";
import type { Geocoder, Place } from "../../server/lib/geocoding";
import { isNearHome, locateStops, readPlanLines, readPlanWithAi } from "../../server/lib/planText";

const place = (lat: number, lng: number, extra: Partial<Place> = {}): Place => ({
  place_id: `${lat},${lng}`,
  display_name: "",
  lat: String(lat),
  lon: String(lng),
  kind: "amenity",
  match: "full_match",
  confidence: 1,
  ...extra,
});

function setup(places: Record<string, Place[]>) {
  const searches: string[] = [];
  const geocoder: Geocoder = {
    name: "test",
    maxPerSecond: 100,
    search: async ({ text }) => {
      searches.push(text);
      return places[text] ?? [];
    },
  };
  return { geocoder, searches };
}

const stop = (name: string, query = name) => ({ name, query, note: "" });
const lisbon = place(38.7, -9.1, { kind: "city" });

describe("reading a pasted plan", () => {
  it("accepts AI replies wrapped in a code block and drops empty stops", async () => {
    const reply = '```json\n{"title":"Day","area":null,"stops":[{"name":"Tate","query":"Tate","note":"9am"},{"name":""}]}\n```';
    expect(await readPlanWithAi(async () => reply, "x")).toEqual({
      title: "Day",
      area: "",
      stops: [{ name: "Tate", query: "Tate", where: "", note: "9am" }],
    });
  });

  it("rejects replies that are not a plan", async () => {
    await expect(readPlanWithAi(async () => "Whiskers twitch", "x")).rejects.toThrow();
  });

  it("tells the AI where home is, but only when it is known", async () => {
    const prompts: string[] = [];
    const ask = async (instructions: string) => {
      prompts.push(instructions);
      return '{"title":"","area":"","stops":[]}';
    };
    await readPlanWithAi(ask, "x", "Perth, Australia");
    await readPlanWithAi(ask, "x");
    expect(prompts[0]).toContain("Perth, Australia");
    expect(prompts[1]).not.toContain("lives in");
  });

  it("uses home for local plans, but not for trips", async () => {
    const reply = (kind: string) => async () =>
      JSON.stringify({ title: "", kind, area: "", stops: [
          { name: "Malaga", query: "Malaga", where: "Malaga, Spain" },
          { name: "Colosseum", query: "Colosseum", where: "Rome, Italy" },
          { name: "home", query: "", where: "" },
        ],
      });
    const local = await readPlanWithAi(reply("home"), "x", "Perth, Australia");
    expect(local).toMatchObject({ area: "Perth, Australia", stops: [{ where: "" }, { where: "" }] });
    const trip = await readPlanWithAi(reply("trip"), "x", "Perth, Australia");
    expect(trip).toMatchObject({ area: "", stops: [{ where: "Malaga, Spain" }, { where: "Rome, Italy" }] });
  });

  it("ignores home when adding to a map of somewhere else", () => {
    const perth = { lat: -31.95, lng: 115.86 };
    expect(isNearHome(perth)).toBe(true);
    expect(isNearHome(perth, { lat: -32.05, lng: 115.75 })).toBe(true);
    expect(isNearHome(perth, { lat: 52.5, lng: 13.4 })).toBe(false);
  });

  it("reads a simple list without AI", () => {
    const text = "# Saturday\n1. Tate Modern, London - free entry\n\n- 10:30 Borough Market\n9am: Monmouth Coffee\n221B Baker Street";
    expect(readPlanLines(text).stops.map(({ name, note }) => [name, note])).toEqual([
      ["Tate Modern, London", "free entry"],
      ["Borough Market", "10:30"],
      ["Monmouth Coffee", "9am"],
      ["221B Baker Street", ""],
    ]);
  });

  it("does not mistake a paragraph for a place", () => {
    expect(readPlanLines("we should meet at the station and then ".repeat(4)).stops).toEqual([]);
  });
});

describe("finding the places in a plan", () => {
  it("never puts a pin on a weak match or in the wrong part of the world", async () => {
    const { geocoder } = setup({
      "Lisbon, Portugal": [lisbon],
      Viewpoint: [place(38.6, -9, { confidence: 0 })],
      "Viewpoint, Lisbon, Portugal": [place(38.7, -9.1, { match: "match_by_city_or_disrict" })],
      Alfama: [place(-33, 151)],
    });
    const stops = await locateStops(
      { title: "", area: "Lisbon, Portugal", stops: [stop("Viewpoint"), stop("Alfama")] },
      geocoder,
    );
    expect(stops.map((found) => found.lat)).toEqual([undefined, undefined]);
  });

  it("prefers the place itself and says when only its street was found", async () => {
    const street = place(38.71, -9.11, { match: "match_by_street" });
    const { geocoder } = setup({
      "Lisbon, Portugal": [lisbon],
      "Cafe, Rua A": [street],
      Cafe: [place(38.72, -9.12)],
      "Shop, Rua B": [street],
    });
    const stops = await locateStops(
      { title: "", area: "Lisbon, Portugal", stops: [stop("Cafe", "Cafe, Rua A"), stop("Shop", "Shop, Rua B")] },
      geocoder,
    );
    expect(stops).toMatchObject([{ lat: 38.72 }, { lat: 38.71, approximate: true }]);
    expect(stops[0].approximate).toBeUndefined();
  });

  it("searches each stop of a trip in its own city", async () => {
    const { geocoder, searches } = setup({
      "Malaga, Spain": [place(36.7, -4.4, { kind: "city", display_name: "Málaga, Spain" })],
      "Colosseum, Rome, Italy": [place(41.9, 12.5)],
    });
    const stops = await locateStops(
      {
        title: "",
        area: "",
        stops: [
          { ...stop("Malaga"), where: "Malaga, Spain" },
          { ...stop("Colosseum"), where: "Rome, Italy" },
        ],
      },
      geocoder,
    );
    expect(stops.map((found) => found.lat)).toEqual([36.7, 41.9]);
    expect(searches).toEqual(["Malaga, Spain", "Colosseum, Rome, Italy"]);
  });

  it("looks again when the first match is on the edge of the area", async () => {
    const { geocoder } = setup({
      "London, UK": [place(51.5, -0.12, { kind: "city" })],
      "Victoria Park": [place(51.57, 0.41)],
      "Victoria Park, London, UK": [place(51.53, -0.03)],
      "Epping Forest": [place(51.7, 0.4)],
    });
    const stops = await locateStops(
      { title: "", area: "London, UK", stops: [stop("Victoria Park"), stop("Epping Forest")] },
      geocoder,
    );
    expect(stops.map((found) => found.lat)).toEqual([51.53, 51.7]);
  });

  it("does not mistake the city itself for a place in it", async () => {
    const perth = place(-31.95, 115.86, { kind: "city", display_name: "Perth, Australia" });
    const { geocoder } = setup({ "Perth, Australia": [perth], "Brighton, Perth, Australia": [perth] });
    const stops = await locateStops({ title: "", area: "Perth, Australia", stops: [stop("Brighton")] }, geocoder);
    expect(stops[0].lat).toBeUndefined();
  });

  it("looks up a repeated place once and stays within the server's request limit", async () => {
    const { geocoder, searches } = setup({ Station: [place(1, 1)] });
    const twice = await locateStops({ title: "", area: "", stops: [stop("Station"), stop("Station")] }, geocoder);
    expect(twice.map((found) => found.lat)).toEqual([1, 1]);
    expect(searches).toEqual(["Station"]);

    searches.length = 0;
    const many = Array.from({ length: 30 }, (_, index) => stop(`Lost ${index}`, `Lost ${index}, Street`));
    await locateStops({ title: "", area: "Lisbon", stops: many }, geocoder);
    expect(searches.length).toBeLessThan(50);
  });

  it("reports an outage instead of pretending nothing was found", async () => {
    const geocoder: Geocoder = {
      name: "test",
      maxPerSecond: 100,
      search: async () => {
        throw new Error("HTTP 500");
      },
    };
    await expect(locateStops({ title: "", area: "", stops: [stop("A")] }, geocoder)).rejects.toThrow("HTTP 500");
  });
});
