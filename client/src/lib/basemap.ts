import type maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import type { Theme } from "./theme";

const env = import.meta.env;

const STYLE_URLS: Record<Theme, string> = {
  light: env.VITE_MAP_STYLE_LIGHT || "https://tiles.openfreemap.org/styles/positron",
  dark: env.VITE_MAP_STYLE_DARK || "https://tiles.openfreemap.org/styles/dark",
};

const BACKGROUND: Record<Theme, string> = { light: "#f2f3f0", dark: "#0c0c0c" };

/** Map data credits come from the map style. Both routing services require theirs. */
export const ROUTING_ATTRIBUTION =
  'Routes: <a href="https://www.geoapify.com/" target="_blank" rel="noopener">Powered by Geoapify</a>, ' +
  '<a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">OSRM</a>';

const parseTileUrls = (value?: string) =>
  (value ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);

/** Optional picture tiles, for anyone who would rather use their own tile server. */
function getRasterStyle(theme: Theme): StyleSpecification | null {
  const themed =
    theme === "dark"
      ? env.VITE_TILE_URLS_DARK || env.VITE_TILE_URL_DARK
      : env.VITE_TILE_URLS_LIGHT;
  const tiles = parseTileUrls(themed || env.VITE_TILE_URLS || env.VITE_TILE_URL);
  if (tiles.length === 0) return null;
  return {
    version: 8,
    sources: {
      basemap: {
        type: "raster",
        tiles,
        tileSize: 256,
        attribution:
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      },
    },
    layers: [{ id: "basemap", type: "raster", source: "basemap" }],
  };
}

/** Starting style. It needs no network, so the route and stops never wait for the map. */
export function getBlankStyle(theme: Theme): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [
      { id: "background", type: "background", paint: { "background-color": BACKGROUND[theme] } },
    ],
  };
}

const isOverlay = (id: string) => /^(builder-)?route/.test(id);

/** Where labels begin, so routes can sit above streets but below their names. */
function firstLabelIndex(layers: StyleSpecification["layers"]) {
  let index = layers.length;
  while (index > 0 && layers[index - 1].type === "symbol") index -= 1;
  return index;
}

export function mergeOverlays(
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
): StyleSpecification {
  if (!previous) return next;
  const overlaySources = Object.entries(previous.sources).filter(([id]) => isOverlay(id));
  const overlayLayers = previous.layers.filter((layer) => isOverlay(layer.id));
  const split = firstLabelIndex(next.layers);
  return {
    ...next,
    sources: { ...next.sources, ...Object.fromEntries(overlaySources) },
    layers: [...next.layers.slice(0, split), ...overlayLayers, ...next.layers.slice(split)],
  };
}

/** Id of the first label above the overlays, for map.moveLayer. */
export function getLabelLayerId(map: maplibregl.Map): string | undefined {
  const { layers } = map.getStyle();
  return layers[firstLabelIndex(layers)]?.id;
}

const styleRequests = new Map<string, Promise<StyleSpecification>>();

function loadStyle(theme: Theme): Promise<StyleSpecification> {
  const raster = getRasterStyle(theme);
  if (raster) return Promise.resolve(raster);
  const url = STYLE_URLS[theme];
  const existing = styleRequests.get(url);
  if (existing) return existing;
  const request = fetch(url).then((response) => {
    if (!response.ok) throw new Error(`Map style failed (${response.status})`);
    return response.json() as Promise<StyleSpecification>;
  });
  styleRequests.set(url, request);
  request.catch(() => styleRequests.delete(url));
  return request;
}

const latestRequest = new WeakMap<maplibregl.Map, symbol>();

/** Call before map.remove(), so a style still loading is dropped. */
export function releaseBasemap(map: maplibregl.Map) {
  latestRequest.delete(map);
}

/** Puts the background for this theme under whatever is already drawn. */
export async function applyBasemap(map: maplibregl.Map, theme: Theme) {
  const request = Symbol(theme);
  latestRequest.set(map, request);
  let style: StyleSpecification;
  try {
    style = await loadStyle(theme);
  } catch (error) {
    console.warn("Map background unavailable", error);
    style = getBlankStyle(theme);
  }
  // The theme changed again, or the map was removed, while this was loading.
  if (latestRequest.get(map) !== request) return;
  map.setStyle(style, { transformStyle: mergeOverlays });
}
