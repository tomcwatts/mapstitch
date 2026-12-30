import type { StyleSpecification } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { getBlankStyle, mergeOverlays } from "../../client/src/lib/basemap";

const line = (id: string, source: string) => ({ id, type: "line" as const, source });
const label = (id: string) => ({ id, type: "symbol" as const, source: "streets" });
const empty = { type: "geojson" as const, data: { type: "FeatureCollection" as const, features: [] } };

const drawn: StyleSpecification = {
  version: 8,
  sources: { old: empty, "route-0": empty, "builder-route": empty },
  layers: [line("old-road", "old"), line("route-line-0", "route-0"), line("builder-route", "builder-route")],
};
const streets: StyleSpecification = {
  version: 8,
  sources: { streets: empty },
  layers: [line("road", "streets"), label("river-name"), line("bridge", "streets"), label("street-name"), label("place-name")],
};

describe("mergeOverlays", () => {
  it("keeps the route above every street and below the names", () => {
    const merged = mergeOverlays(drawn, streets);
    expect(merged.layers.map((layer) => layer.id)).toEqual([
      "road",
      "river-name",
      "bridge",
      "route-line-0",
      "builder-route",
      "street-name",
      "place-name",
    ]);
    expect(Object.keys(merged.sources).sort()).toEqual(["builder-route", "route-0", "streets"]);
  });

  it("keeps the route when the background falls back to blank", () => {
    const merged = mergeOverlays(drawn, getBlankStyle("dark"));
    expect(merged.layers.map((layer) => layer.id)).toEqual([
      "background",
      "route-line-0",
      "builder-route",
    ]);
  });
});
