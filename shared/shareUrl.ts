export type ShareStop = {
  name: string;
  lat: number;
  lng: number;
  note?: string;
};

export type ShareRoute = {
  coordinates: Array<[number, number]>;
  distance_m?: number;
  duration_s?: number;
};

export type ShareData = {
  title?: string | null;
  stops: ShareStop[];
  route?: ShareRoute | null;
};

type SharePayload = {
  v: 1;
  t?: string;
  s: Array<[string, number, number, string?]>;
  r?: {
    c: Array<[number, number]>;
    d?: number;
    u?: number;
  };
};

const getGlobal = <T>(key: string): T | undefined =>
  typeof globalThis !== "undefined" ? ((globalThis as Record<string, unknown>)[key] as T) : undefined;

type BufferLike = {
  from: (input: string, encoding: string) => {
    toString: (encoding: string) => string;
  };
};

function base64EncodeUtf8(text: string): string {
  const bufferCtor = getGlobal<BufferLike>("Buffer");
  if (bufferCtor) {
    return bufferCtor.from(text, "utf8").toString("base64");
  }

  const encoder = new TextEncoder();
  const bytes = encoder.encode(text);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  const btoaFn = getGlobal<(data: string) => string>("btoa");
  if (!btoaFn) {
    throw new Error("Base64 encoding unavailable in this environment.");
  }
  return btoaFn(binary);
}

function base64DecodeUtf8(base64: string): string {
  const bufferCtor = getGlobal<BufferLike>("Buffer");
  if (bufferCtor) {
    return bufferCtor.from(base64, "base64").toString("utf8");
  }

  const atobFn = getGlobal<(data: string) => string>("atob");
  if (!atobFn) {
    throw new Error("Base64 decoding unavailable in this environment.");
  }
  const binary = atobFn(base64);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function base64UrlEncodeUtf8(text: string): string {
  const base64 = base64EncodeUtf8(text);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecodeUtf8(encoded: string): string {
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  return base64DecodeUtf8(padded);
}

export function encodeShareData(input: ShareData): string {
  const payload: SharePayload = {
    v: 1,
    s: input.stops.map((stop) => {
      const entry: [string, number, number, string?] = [stop.name, stop.lat, stop.lng];
      if (stop.note && stop.note.trim()) {
        entry[3] = stop.note.trim();
      }
      return entry;
    }),
  };

  const title = input.title?.trim();
  if (title) {
    payload.t = title;
  }

  if (input.route?.coordinates?.length) {
    payload.r = {
      c: input.route.coordinates,
      d: input.route.distance_m,
      u: input.route.duration_s,
    };
  }

  return base64UrlEncodeUtf8(JSON.stringify(payload));
}

export function decodeShareData(encoded: string): ShareData | null {
  let payload: SharePayload;
  try {
    payload = JSON.parse(base64UrlDecodeUtf8(encoded)) as SharePayload;
  } catch {
    return null;
  }

  if (payload.v !== 1 || !Array.isArray(payload.s)) return null;

  const stops: ShareStop[] = [];
  for (const rawStop of payload.s) {
    if (!Array.isArray(rawStop) || rawStop.length < 3) return null;
    const [name, lat, lng, note] = rawStop;
    const trimmedName = typeof name === "string" ? name.trim() : "";
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (!trimmedName || !Number.isFinite(latNum) || !Number.isFinite(lngNum)) return null;
    if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) return null;

    const stop: ShareStop = {
      name: trimmedName,
      lat: latNum,
      lng: lngNum,
    };

    if (typeof note === "string") {
      const cleanedNote = note.trim();
      if (cleanedNote) {
        stop.note = cleanedNote;
      }
    }

    stops.push(stop);
  }

  if (stops.length === 0 || stops.length > 50) return null;

  const title = typeof payload.t === "string" ? payload.t.trim() : "";
  let route: ShareRoute | null = null;

  if (payload.r && Array.isArray(payload.r.c) && payload.r.c.length > 0) {
    const coords: Array<[number, number]> = [];
    let valid = true;
    for (const coord of payload.r.c) {
      if (!Array.isArray(coord) || coord.length < 2) {
        valid = false;
        break;
      }
      const lngNum = Number(coord[0]);
      const latNum = Number(coord[1]);
      if (!Number.isFinite(lngNum) || !Number.isFinite(latNum)) {
        valid = false;
        break;
      }
      coords.push([lngNum, latNum]);
    }

    if (valid && coords.length > 0) {
      const distance = Number(payload.r.d);
      const duration = Number(payload.r.u);
      route = {
        coordinates: coords,
        distance_m: Number.isFinite(distance) ? distance : undefined,
        duration_s: Number.isFinite(duration) ? duration : undefined,
      };
    }
  }

  return {
    title: title ? title : null,
    stops,
    route,
  };
}

export function buildShareUrlWithData(baseUrl: string, dataParam: string, slug = "local"): string {
  const trimmedBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const safeSlug = encodeURIComponent(slug);
  return `${trimmedBase}/p/${safeSlug}?data=${dataParam}`;
}

export function buildShareUrl(baseUrl: string, data: ShareData, slug = "local"): string {
  return buildShareUrlWithData(baseUrl, encodeShareData(data), slug);
}
