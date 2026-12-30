import { requestJson, type FetchLike } from "./http";

/** The parts of a Nominatim result that the app and API clients use. */
export type Place = {
  place_id: string | number;
  display_name: string;
  lat: string;
  lon: string;
  /** South, north, west, east. */
  boundingbox?: [string, string, string, string];
  /** Geoapify only: what was found, how it matched, and how sure it is from 0 to 1. */
  kind?: string;
  match?: string;
  confidence?: number;
};

export type GeocodeQuery = {
  text: string;
  limit: number;
  /** True while someone is still typing. */
  suggest?: boolean;
  /** Prefer places around here. */
  near?: { lat: number; lng: number };
};

export type Geocoder = {
  name: string;
  /** The most searches the service allows each second. */
  maxPerSecond: number;
  search: (query: GeocodeQuery) => Promise<Place[]>;
};

export function createGeoapifyGeocoder(options: {
  apiKey: string;
  userAgent: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): Geocoder {
  const { apiKey, userAgent, fetchImpl = fetch } = options;
  const base = (options.baseUrl || "https://api.geoapify.com").replace(/\/+$/, "");
  return {
    name: "geoapify",
    maxPerSecond: 5,
    async search({ text, limit, suggest, near }) {
      const params = new URLSearchParams({
        text,
        limit: String(limit),
        format: "json",
        // Without a bias, results lean towards wherever this server happens to be.
        bias: near ? `proximity:${near.lng},${near.lat}` : "countrycode:none",
        apiKey,
      });
      const endpoint = suggest ? "autocomplete" : "search";
      const data = await requestJson(fetchImpl, `${base}/v1/geocode/${endpoint}?${params}`, userAgent);
      if (!Array.isArray(data?.results)) throw new Error("no results in response");
      return data.results.map((item: any): Place => {
        const box = item.bbox;
        return {
          place_id: item.place_id ?? `${item.lat},${item.lon}`,
          display_name: item.formatted,
          lat: String(item.lat),
          lon: String(item.lon),
          boundingbox: box
            ? [String(box.lat1), String(box.lat2), String(box.lon1), String(box.lon2)]
            : undefined,
          kind: item.result_type,
          match: item.rank?.match_type,
          confidence: item.rank?.confidence,
        };
      });
    },
  };
}

export function createNominatimGeocoder(options: {
  userAgent: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): Geocoder {
  const { userAgent, fetchImpl = fetch } = options;
  const base = (options.baseUrl || "https://nominatim.openstreetmap.org").replace(/\/+$/, "");
  return {
    name: "nominatim",
    // The public server allows one. Your own can take more.
    maxPerSecond: options.baseUrl ? 5 : 1,
    async search({ text, limit }) {
      const params = new URLSearchParams({
        q: text,
        format: "json",
        limit: String(limit),
        addressdetails: "0",
        dedupe: "1",
      });
      const data = await requestJson(fetchImpl, `${base}/search?${params}`, userAgent);
      if (!Array.isArray(data)) throw new Error("no results in response");
      return data.map(({ place_id, display_name, lat, lon, boundingbox }) => ({
        place_id,
        display_name,
        lat,
        lon,
        boundingbox,
      }));
    },
  };
}
