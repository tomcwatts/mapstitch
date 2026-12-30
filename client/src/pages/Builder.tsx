import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocation, useRoute } from "wouter";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Add01Icon,
  Airplane01Icon,
  Cancel01Icon,
  CenterFocusIcon,
  Delete01Icon,
  DragDropVerticalIcon,
  Gps01Icon,
  MoreHorizontalIcon,
  SearchIcon,
} from "@hugeicons/core-free-icons";
import {
  applyBasemap,
  getBlankStyle,
  releaseBasemap,
  ROUTING_ATTRIBUTION,
} from "../lib/basemap";
import PastePlanDialog, { type PlanTextResult } from "../components/PastePlanDialog";
import { computeMobileSheetHeights } from "../lib/mobileSheet";
import {
  readRecentManagedPlans,
  removeRecentManagedPlan,
  upsertRecentManagedPlan,
  type RecentManagedPlan,
} from "../lib/recentMaps";
import { createStopPin, getNextInPin, groupStops } from "../lib/stopPins";
import { useTheme, type Theme } from "../lib/theme";

type LegMode = "route" | "flight";

type BuilderStop = {
  id: string;
  lat: number;
  lng: number;
  name: string;
  note?: string;
  legMode?: LegMode;
};

type PlanResponse = {
  slug: string;
  url: string;
  title?: string | null;
  stops?: BuilderStop[];
  route?: PreviewRoute | null;
  createdAt?: string;
  updatedAt?: string;
  expiresAt?: string;
  management?: {
    url: string;
    token: string;
  };
};

type PreviewRoute = {
  geometry: {
    type: "LineString";
    coordinates: Array<[number, number]>;
  };
  distance_m?: number;
  duration_s?: number;
};

type UndoState = {
  stops: BuilderStop[];
  title: string;
  selectedId: string | null;
  message: string;
  checks: PlaceCheck[];
  /** The text behind a pasted plan, so undoing it lets them reword it. */
  pastedText?: string;
};

/** A place from a pasted plan that needs a person to look at it. */
type PlaceCheck = {
  stopId: string;
  name: string;
  note?: string;
  /** "missing" is not on the map yet. "street" is, but only roughly. */
  problem: "missing" | "street";
  /** The stops before it in the plan, nearest first, so it can be added in the right place. */
  previousIds: string[];
};

/** A saved map this page can change, and the private link that lets it. */
type EditableMap = {
  slug: string;
  url: string;
  token: string;
};

type SearchResult = {
  id: string;
  name: string;
  subtitle?: string;
  lat: number;
  lng: number;
  bbox?: [number, number, number, number];
};

type NominatimResult = {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  boundingbox?: [string, string, string, string];
};

const MAX_STOPS = 50;

const STOP_PALETTE = [
  { base: "#5C8DFF", soft: "#E7EFFF" },
  { base: "#55C6A6", soft: "#DFF7EF" },
  { base: "#F5B971", soft: "#FFF0DB" },
  { base: "#B58CFF", soft: "#EFE7FF" },
  { base: "#F28BA5", soft: "#FFE4EC" },
  { base: "#6AC7FF", soft: "#E2F3FF" },
  { base: "#F2D36B", soft: "#FFF7D9" },
  { base: "#7ED0C7", soft: "#E3F4F2" },
];

const EXAMPLE_ROUTE: { title: string; stops: Array<Omit<BuilderStop, "id">> } = {
  title: "Engelberg Mountain Day",
  stops: [
    {
      name: "Engelberg Bahnhof",
      lat: 46.819526,
      lng: 8.4026245,
      note: "Start from town and use road legs to reach valley stations.",
    },
    {
      name: "Titlis Talstation",
      lat: 46.8160291,
      lng: 8.3956065,
      note: "Walk or shuttle from Engelberg village.",
    },
    {
      name: "Trübsee",
      lat: 46.7936429,
      lng: 8.3989959,
      note: "Cable car segment.",
      legMode: "flight",
    },
    {
      name: "Klein Titlis",
      lat: 46.7701325,
      lng: 8.4249497,
      note: "Cable car segment.",
      legMode: "flight",
    },
    {
      name: "Engelberg Bahnhof",
      lat: 46.819526,
      lng: 8.4026245,
      note: "Return to town before switching mountain areas.",
      legMode: "flight",
    },
    {
      name: "Brunni-Bahnen Talstation",
      lat: 46.818755,
      lng: 8.415216,
      note: "Road leg across town.",
    },
    {
      name: "Ristis",
      lat: 46.8320946,
      lng: 8.4075794,
      note: "Cable car segment.",
      legMode: "flight",
    },
    {
      name: "Engelberg Bahnhof",
      lat: 46.819526,
      lng: 8.4026245,
      note: "Return to town before the Fürenalp side.",
      legMode: "flight",
    },
    {
      name: "Fürenalp Talstation",
      lat: 46.8017646,
      lng: 8.449212,
      note: "Road leg through the valley.",
    },
    {
      name: "Fürenalp",
      lat: 46.8013357,
      lng: 8.4684285,
      note: "Cable car segment.",
      legMode: "flight",
    },
  ],
};

function createStopId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `stop-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Unsaved work in this tab, so a refresh or the back button doesn't lose it.
const DRAFT_KEY = "mapstitch-draft";

type Draft = {
  title: string;
  stops: BuilderStop[];
  createdMap: EditableMap | null;
  shareResult: PlanResponse | null;
  checks?: PlaceCheck[];
};

function readDraft(): Draft | null {
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
    return draft && Array.isArray(draft.stops) ? draft : null;
  } catch {
    return null;
  }
}

function writeDraft(draft: Draft) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage can be full or turned off. The editor still works without it.
  }
}

/** The private part of an edit link, after the #. */
function readTokenFromAddress() {
  const raw = window.location.hash.replace(/^#/, "");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing was stored.
  }
}

function startNewMap() {
  clearDraft();
  window.location.assign("/");
}

function formatDistance(distance?: number) {
  if (!distance && distance !== 0) return null;
  if (distance < 1000) return `${Math.round(distance)} m`;
  return `${(distance / 1000).toFixed(1)} km`;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function countStops(count: number) {
  return `${count} ${count === 1 ? "stop" : "stops"}`;
}

/** Start near the visitor, guessed from their clock so there's no need to ask for a location. */
function getStartingView(): { center: [number, number]; zoom: number } {
  const region = Intl.DateTimeFormat().resolvedOptions().timeZone?.split("/")[0] ?? "";
  const latitudes: Record<string, number> = {
    Africa: 5,
    America: 25,
    Asia: 25,
    Australia: -26,
    Europe: 47,
    Pacific: -20,
  };
  const winter = new Date(new Date().getFullYear(), 0, 1).getTimezoneOffset();
  return { center: [-winter / 4, latitudes[region] ?? 25], zoom: 2.4 };
}

function formatDuration(duration?: number) {
  if (!duration && duration !== 0) return null;
  const minutes = Math.round(duration / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return `${hours}h ${remaining}m`;
}

function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return earthRadiusKm * c;
}

type RouteSegment = {
  type: LegMode;
  stops: BuilderStop[];
};

function getLegMode(stop: BuilderStop): LegMode {
  return stop.legMode ?? "route";
}

function buildStopsKey(stops: BuilderStop[]) {
  return stops
    .map((stop) => `${stop.id}:${stop.lat}:${stop.lng}:${getLegMode(stop)}`)
    .join("|");
}

function splitRouteSegments(stops: BuilderStop[]): RouteSegment[] {
  if (stops.length < 2) return [];
  const segments: RouteSegment[] = [];
  let current: BuilderStop[] = [stops[0]];

  for (let i = 1; i < stops.length; i += 1) {
    const stop = stops[i];
    if (getLegMode(stop) === "flight") {
      if (current.length >= 2) {
        segments.push({ type: "route", stops: current });
      }
      segments.push({ type: "flight", stops: [stops[i - 1], stop] });
      current = [stop];
    } else {
      current = [...current, stop];
    }
  }

  if (current.length >= 2) {
    segments.push({ type: "route", stops: current });
  }

  return segments;
}

function pushUniqueCoord(
  coords: Array<[number, number]>,
  coord: [number, number],
) {
  const last = coords[coords.length - 1];
  if (!last || last[0] !== coord[0] || last[1] !== coord[1]) {
    coords.push(coord);
  }
}

function buildStraightRoute(stops: BuilderStop[]): PreviewRoute | null {
  if (stops.length < 2) return null;
  const coordinates = stops.map((stop) => [stop.lng, stop.lat] as [number, number]);
  let totalDistance = 0;
  for (let i = 1; i < stops.length; i += 1) {
    totalDistance +=
      haversineDistanceKm(
        { lat: stops[i - 1].lat, lng: stops[i - 1].lng },
        { lat: stops[i].lat, lng: stops[i].lng },
      ) * 1000;
  }
  return {
    geometry: { type: "LineString", coordinates },
    distance_m: Number.isFinite(totalDistance) ? totalDistance : undefined,
  };
}

function getToolbarOffset() {
  if (typeof window === "undefined") return 0;
  const visualHeight = window.visualViewport?.height ?? window.innerHeight;
  return Math.max(0, Math.round(window.innerHeight - visualHeight));
}

export default function Builder() {
  const [, setLocation] = useLocation();
  const [isManageRoute, manageParams] = useRoute("/m/:slug");
  const manageSlug = isManageRoute ? (manageParams?.slug ?? null) : null;
  const isEditMode = Boolean(manageSlug);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapReadyRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const addModeRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  const stopsRef = useRef<BuilderStop[]>([]);
  const titleRef = useRef("");
  const pendingFitRef = useRef<{ box?: SearchResult["bbox"] } | null>(null);
  const stopCountRef = useRef(0);
  const undoTimeoutRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewKeyRef = useRef("");
  const searchAbortRef = useRef<AbortController | null>(null);
  const reorderRef = useRef({
    id: null as string | null,
    startIndex: -1,
    pointerId: 0,
  });
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const geolocateRef = useRef<maplibregl.GeolocateControl | null>(null);
  const sheetDragRef = useRef<HTMLDivElement | null>(null);
  const sheetHeightRef = useRef(0);
  const sheetHeightsRef = useRef({ peek: 0, mid: 0, full: 0 });
  const isDraggingRef = useRef(false);
  const sheetSnapRef = useRef<"peek" | "mid" | "full">("mid");
  const dragStateRef = useRef({
    startY: 0,
    startHeight: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });
  const isMobileRef = useRef(false);
  const layoutHeightRef = useRef(0);
  const { theme } = useTheme();
  const themeRef = useRef<Theme>(theme);

  const [draft] = useState(() => (isEditMode ? null : readDraft()));
  const [title, setTitle] = useState(draft?.title ?? "");
  const [stops, setStops] = useState<BuilderStop[]>(draft?.stops ?? []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shareResult, setShareResult] = useState<PlanResponse | null>(
    draft?.shareResult ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isExtending, setIsExtending] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [editCopyState, setEditCopyState] = useState<"idle" | "copied" | "error">(
    "idle",
  );
  const [shareState, setShareState] = useState<"idle" | "error">("idle");
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [undoVisible, setUndoVisible] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [createdMap, setCreatedMap] = useState<EditableMap | null>(
    draft?.createdMap ?? null,
  );
  const [addMode, setAddMode] = useState(false);
  const [previewRoute, setPreviewRoute] = useState<PreviewRoute | null>(null);
  const [previewStatus, setPreviewStatus] = useState<"idle" | "loading" | "error">(
    "idle",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchStatus, setSearchStatus] = useState<"idle" | "loading" | "error">(
    "idle",
  );
  // The last search that finished, so "no places found" never shows while still typing.
  const [searchedQuery, setSearchedQuery] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(max-width: 720px)").matches;
  });
  const [sheetSnap, setSheetSnap] = useState<"peek" | "mid" | "full">("mid");
  const [sheetHeight, setSheetHeight] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [managementToken, setManagementToken] = useState(() =>
    isEditMode ? readTokenFromAddress() : "",
  );
  const [manageLoadStatus, setManageLoadStatus] = useState<"idle" | "loading" | "error">(
    isEditMode ? "loading" : "idle",
  );
  const [recentPlans, setRecentPlans] = useState<RecentManagedPlan[]>(() =>
    readRecentManagedPlans(),
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [checks, setChecks] = useState<PlaceCheck[]>(draft?.checks ?? []);
  const checksRef = useRef(checks);
  // The missing place being searched for, so the result takes its spot in the plan.
  const [resolving, setResolving] = useState<PlaceCheck | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const stopsWithMeta = useMemo(
    () =>
      stops.map((stop, index) => ({
        ...stop,
        index,
        palette: STOP_PALETTE[index % STOP_PALETTE.length],
      })),
    [stops],
  );

  const stopCount = stops.length;
  const routeMeta = useMemo(() => {
    if (!previewRoute) return null;
    const distance = formatDistance(previewRoute.distance_m);
    const duration = formatDuration(previewRoute.duration_s);
    if (!distance && !duration) return null;
    if (distance && duration) return `${distance} · ${duration}`;
    return distance || duration;
  }, [previewRoute]);
  const hasFlightLegs = useMemo(
    () => stops.some((stop, index) => index > 0 && getLegMode(stop) === "flight"),
    [stops],
  );
  // The map being changed: the one in the private link, or the one just created here.
  const editableMap = useMemo<EditableMap | null>(() => {
    if (!isEditMode) return createdMap;
    if (!manageSlug || !managementToken) return null;
    return {
      slug: manageSlug,
      url: `${window.location.origin}/m/${manageSlug}#${managementToken}`,
      token: managementToken,
    };
  }, [createdMap, isEditMode, manageSlug, managementToken]);
  const isSavedMap = isEditMode || createdMap !== null;

  const createRecentPlanEntry = (
    plan: PlanResponse,
    management: { url: string; token: string },
  ): RecentManagedPlan => ({
    slug: plan.slug,
    url: plan.url,
    manageUrl: management.url,
    title: plan.title ?? null,
    stops: plan.stops?.length ?? stops.length,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
    expiresAt: plan.expiresAt,
  });
  const buildRouteForStops = async (
    targetStops: BuilderStop[],
    signal: AbortSignal,
  ): Promise<PreviewRoute | null> => {
    if (targetStops.length < 2) return null;

    const normalizedStops = targetStops.map((stop, index) => ({
      ...stop,
      name: stop.name?.trim() || `Stop ${index + 1}`,
      note: stop.note?.trim() || undefined,
    }));

    const payloadById = new Map(
      normalizedStops.map((stop) => [
        stop.id,
        {
          name: stop.name,
          lat: stop.lat,
          lng: stop.lng,
          note: stop.note,
        },
      ]),
    );

    const segments = splitRouteSegments(normalizedStops);
    if (segments.length === 0) return null;

    const coordinates: Array<[number, number]> = [];
    let totalDistance = 0;
    let totalDuration = 0;
    let hasDistance = false;
    let hasDuration = true;

    const fetchSegment = async (segmentStops: BuilderStop[]) => {
      const segmentPayload = segmentStops.map((stop) => {
        const payload = payloadById.get(stop.id);
        return (
          payload ?? {
            name: stop.name,
            lat: stop.lat,
            lng: stop.lng,
            note: stop.note,
          }
        );
      });

      const response = await fetch("/v1/preview-route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stops: segmentPayload }),
        signal,
      });

      if (!response.ok) {
        throw new Error("Routing failed");
      }

      const payload = (await response.json()) as { route?: PreviewRoute | null };
      if (!payload.route) {
        throw new Error("Routing failed");
      }
      return payload.route;
    };

    for (const segment of segments) {
      if (signal.aborted) {
        throw new Error("Aborted");
      }

      if (segment.type === "flight") {
        const [start, end] = segment.stops;
        if (!start || !end) continue;
        pushUniqueCoord(coordinates, [start.lng, start.lat]);
        pushUniqueCoord(coordinates, [end.lng, end.lat]);
        totalDistance +=
          haversineDistanceKm(
            { lat: start.lat, lng: start.lng },
            { lat: end.lat, lng: end.lng },
          ) * 1000;
        hasDistance = true;
        hasDuration = false;
        continue;
      }

      const route = await fetchSegment(segment.stops);
      route.geometry.coordinates.forEach((coord) => {
        pushUniqueCoord(coordinates, coord);
      });
      if (Number.isFinite(route.distance_m)) {
        totalDistance += route.distance_m ?? 0;
        hasDistance = true;
      }
      if (Number.isFinite(route.duration_s)) {
        totalDuration += route.duration_s ?? 0;
      } else {
        hasDuration = false;
      }
    }

    if (coordinates.length < 2) return null;

    return {
      geometry: { type: "LineString", coordinates },
      distance_m: hasDistance ? totalDistance : undefined,
      duration_s: hasDuration ? totalDuration : undefined,
    };
  };

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.toolbar = "blend";
    document.documentElement.classList.add("map-scroll-lock");
    document.body.classList.add("map-scroll-lock");

    const updateToolbarOffset = () => {
      const offset = getToolbarOffset();
      document.documentElement.style.setProperty("--toolbar-offset", `${offset}px`);
    };

    updateToolbarOffset();
    window.addEventListener("resize", updateToolbarOffset);
    window.visualViewport?.addEventListener("resize", updateToolbarOffset);

    return () => {
      delete document.documentElement.dataset.toolbar;
      document.documentElement.classList.remove("map-scroll-lock");
      document.body.classList.remove("map-scroll-lock");
      document.documentElement.style.removeProperty("--toolbar-offset");
      window.removeEventListener("resize", updateToolbarOffset);
      window.visualViewport?.removeEventListener("resize", updateToolbarOffset);
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)");
    const update = () => {
      setIsMobile(media.matches);
      isMobileRef.current = media.matches;
    };
    update();
    if (media.addEventListener) {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener(update);
    return () => media.removeListener(update);
  }, []);

  useEffect(() => {
    if (isMobile) {
      setSheetSnap("mid");
      return;
    }
    setSheetSnap("full");
  }, [isMobile]);

  useEffect(() => {
    sheetHeightRef.current = sheetHeight;
  }, [sheetHeight]);

  useEffect(() => {
    sheetSnapRef.current = sheetSnap;
  }, [sheetSnap]);

  useEffect(() => {
    if (!isMobile) {
      setSheetHeight(0);
      return;
    }

    const computeHeights = () => {
      const layoutHeight = window.innerHeight;
      const visualHeight = window.visualViewport?.height ?? layoutHeight;
      const toolbarOffset = getToolbarOffset();
      const prevLayoutHeight = layoutHeightRef.current;
      const layoutChanged = prevLayoutHeight !== layoutHeight;
      if (layoutChanged) {
        layoutHeightRef.current = layoutHeight;
      }
      // An open stop needs room for its fields and buttons.
      const midRatio = selectedId ? 0.52 : stops.length > 0 ? 0.45 : 0.38;
      const previousPeek = sheetHeightsRef.current.peek;
      const nextHeights = computeMobileSheetHeights({
        sheet: sheetRef.current,
        peekContent: sheetDragRef.current,
        layoutHeight,
        visualHeight,
        toolbarOffset,
        midRatio,
        minPeek: 84,
        fallbackPeekRatio: 0.1,
      });
      const peekChanged = Math.abs(previousPeek - nextHeights.peek) > 1;
      sheetHeightsRef.current = nextHeights;
      if (!isDraggingRef.current) {
        if (sheetSnap === "peek") {
          if (sheetHeightRef.current === 0 || layoutChanged || peekChanged) {
            setSheetHeight(nextHeights.peek);
          }
        } else {
          setSheetHeight(sheetHeightsRef.current[sheetSnap]);
        }
      }
    };

    computeHeights();

    window.addEventListener("resize", computeHeights);
    window.visualViewport?.addEventListener("resize", computeHeights);

    return () => {
      window.removeEventListener("resize", computeHeights);
      window.visualViewport?.removeEventListener("resize", computeHeights);
    };
  }, [addMode, isEditMode, isMobile, selectedId, sheetSnap, stops.length, title]);

  const isDragAllowed = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return true;
    return !target.closest("button") && !target.closest("[data-no-drag]");
  };

  useEffect(() => {
    const dragZone = sheetDragRef.current;
    if (!dragZone) return;

    const handleTouchStart = (event: TouchEvent) => {
      if (!isMobileRef.current) return;
      if (!isDragAllowed(event.target)) return;
      if (event.touches.length === 0) return;
      event.preventDefault();
      beginDrag(event.touches[0].clientY);
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (!isDraggingRef.current) return;
      if (event.touches.length === 0) return;
      event.preventDefault();
      updateDrag(event.touches[0].clientY);
    };

    const handleTouchEnd = () => {
      endDrag();
    };

    dragZone.addEventListener("touchstart", handleTouchStart, { passive: false });
    dragZone.addEventListener("touchmove", handleTouchMove, { passive: false });
    dragZone.addEventListener("touchend", handleTouchEnd);
    dragZone.addEventListener("touchcancel", handleTouchEnd);

    return () => {
      dragZone.removeEventListener("touchstart", handleTouchStart);
      dragZone.removeEventListener("touchmove", handleTouchMove);
      dragZone.removeEventListener("touchend", handleTouchEnd);
      dragZone.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, []);

  const snapTo = (target: "peek" | "mid" | "full") => {
    const height = sheetHeightsRef.current[target];
    sheetHeightRef.current = height;
    setSheetHeight(height);
    setSheetSnap(target);
  };

  const beginDrag = (clientY: number) => {
    if (!isMobileRef.current) return;
    isDraggingRef.current = true;
    setIsDragging(true);
    dragStateRef.current = {
      startY: clientY,
      startHeight: sheetHeightRef.current,
      lastY: clientY,
      lastTime: performance.now(),
      velocity: 0,
    };
  };

  const updateDrag = (clientY: number) => {
    if (!isDraggingRef.current) return;
    const { peek, full } = sheetHeightsRef.current;
    const delta = clientY - dragStateRef.current.startY;
    const next = Math.min(full, Math.max(peek, dragStateRef.current.startHeight - delta));

    const now = performance.now();
    const dt = now - dragStateRef.current.lastTime;
    if (dt > 0) {
      const dy = clientY - dragStateRef.current.lastY;
      dragStateRef.current.velocity = dy / dt;
      dragStateRef.current.lastY = clientY;
      dragStateRef.current.lastTime = now;
    }

    sheetHeightRef.current = next;
    setSheetHeight(next);
  };

  const endDrag = () => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    const { peek, mid, full } = sheetHeightsRef.current;
    const current = sheetHeightRef.current;
    const velocity = dragStateRef.current.velocity;
    const snaps: Array<["peek" | "mid" | "full", number]> = [
      ["peek", peek],
      ["mid", mid],
      ["full", full],
    ];

    const sorted = snaps.sort((a, b) => a[1] - b[1]);
    const nearestIndex = sorted.reduce((prevIndex, next, index) => {
      const prev = sorted[prevIndex];
      return Math.abs(next[1] - current) < Math.abs(prev[1] - current) ? index : prevIndex;
    }, 0);

    let targetIndex = nearestIndex;
    if (Math.abs(velocity) > 0.55) {
      if (velocity < 0) {
        targetIndex = Math.min(sorted.length - 1, nearestIndex + 1);
      } else {
        targetIndex = Math.max(0, nearestIndex - 1);
      }
    }

    snapTo(sorted[targetIndex]?.[0] ?? "mid");
  };

  const handleSheetPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isMobile) return;
    if (!isDragAllowed(event.target)) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    beginDrag(event.clientY);
  };

  const handleSheetPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    event.preventDefault();
    updateDrag(event.clientY);
  };

  const handleSheetPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    event.preventDefault();
    event.currentTarget.releasePointerCapture(event.pointerId);
    endDrag();
  };

  const handleSheetTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!isMobile) return;
    event.preventDefault();
  };

  const handleSheetTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    event.preventDefault();
  };

  const handleSheetTouchEnd = () => {
    endDrag();
  };

  useEffect(() => {
    addModeRef.current = addMode;
  }, [addMode]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    stopsRef.current = stops;
  }, [stops]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  useEffect(() => {
    checksRef.current = checks;
  }, [checks]);

  useEffect(() => {
    if (!isEditMode) {
      setManagementToken("");
      setManageLoadStatus("idle");
      return undefined;
    }

    const readToken = () => setManagementToken(readTokenFromAddress());

    readToken();
    window.addEventListener("hashchange", readToken);
    return () => window.removeEventListener("hashchange", readToken);
  }, [isEditMode, manageSlug]);

  useEffect(() => {
    if (!isEditMode || !manageSlug) return;

    if (!managementToken) {
      setManageLoadStatus("error");
      setError("This edit link is incomplete. Open the full private link you saved.");
      return;
    }

    let isMounted = true;
    setManageLoadStatus("loading");
    setError(null);

    fetch(`/v1/plans/${manageSlug}/manage`, {
      headers: {
        Authorization: `Bearer ${managementToken}`,
      },
    })
      .then(async (response) => {
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            throw new Error("This private edit link is invalid or expired.");
          }
          throw new Error("This map has expired or been deleted.");
        }
        return (await response.json()) as PlanResponse;
      })
      .then((plan) => {
        if (!isMounted) return;
        const loadedStops = (plan.stops ?? []).map((stop, index) => ({
          id: stop.id || `${index + 1}`,
          name: stop.name?.trim() || `Stop ${index + 1}`,
          lat: stop.lat,
          lng: stop.lng,
          note: stop.note,
          legMode: stop.legMode,
        }));

        if (loadedStops.length === 0) {
          throw new Error("This map has no stops to edit.");
        }

        setTitle(plan.title ?? "");
        pendingFitRef.current = {};
        setStops(loadedStops);
        setSelectedId(null);
        setShareResult(null);
        setCopyState("idle");
        setEditCopyState("idle");
        setShareState("idle");
        setAddMode(false);
        setPreviewRoute(plan.route ?? null);
        previewKeyRef.current = buildStopsKey(loadedStops);
        setPreviewStatus("idle");
        setManageLoadStatus("idle");

        const manageUrl = `${window.location.origin}/m/${plan.slug}#${managementToken}`;
        setRecentPlans((current) =>
          upsertRecentManagedPlan(
            current,
            createRecentPlanEntry(plan, {
              url: manageUrl,
              token: managementToken,
            }),
          ),
        );
      })
      .catch((err) => {
        if (!isMounted) return;
        setManageLoadStatus("error");
        setError(err instanceof Error ? err.message : "Couldn't load this map. Check your connection and try again.");
      });

    return () => {
      isMounted = false;
    };
  }, [isEditMode, manageSlug, managementToken]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: getBlankStyle(themeRef.current),
        attributionControl: { compact: true, customAttribution: ROUTING_ATTRIBUTION },
        ...(stops.length > 0
          ? {
              bounds: stops.reduce(
                (bounds, stop) => bounds.extend([stop.lng, stop.lat]),
                new maplibregl.LngLatBounds(),
              ),
              fitBoundsOptions: { padding: 64, maxZoom: 15 },
            }
          : getStartingView()),
      });
    } catch {
      console.warn("Map failed to initialize (WebGL may be unavailable)");
      return;
    }

    mapRef.current = map;

    const handleResize = () => map.resize();
    window.addEventListener("resize", handleResize);

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    // Shows where you are without following you, so the map stays still while you add stops.
    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 10_000 },
    });
    geolocateRef.current = geolocate;
    map.addControl(geolocate, "top-right");
    geolocate.on("geolocate", () => setError(null));
    geolocate.on("error", (event) => {
      setError(
        event.code === 1
          ? "Location access is off. Allow it in your browser to see where you are."
          : "Couldn't find your location. Try again.",
      );
    });

    map.on("mousedown", () => {
      setSearchOpen(false);
      setMenuOpen(false);
    });

    map.on("click", (event) => {
      if (!addModeRef.current) return;

      if (stopsRef.current.length >= MAX_STOPS) {
        setError(`Stop limit reached (${MAX_STOPS}).`);
        return;
      }

      const id = createStopId();
      const { lat, lng } = event.lngLat.wrap();
      addStop({ id, lat, lng, name: "", note: "", legMode: "route" }, "Stop added.");
      setSelectedId(id);
    });

    map.on("load", () => {
      mapReadyRef.current = true;
      setMapReady(true);
      map.addSource("builder-route", {
        type: "geojson",
        data: {
          type: "Feature",
          geometry: { type: "LineString", coordinates: [] },
          properties: {},
        },
      });

      map.addLayer({
        id: "builder-route-shadow",
        type: "line",
        source: "builder-route",
        paint: {
          "line-color": "rgba(255,255,255,0.92)",
          "line-width": 7,
          "line-opacity": 0.9,
          "line-dasharray": [2.2, 2.2],
        },
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
      });

      map.addLayer({
        id: "builder-route",
        type: "line",
        source: "builder-route",
        paint: {
          "line-color": "#5C8DFF",
          "line-width": 4,
          "line-opacity": 0.9,
          "line-dasharray": [2.2, 2.2],
        },
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
      });

      void applyBasemap(map, themeRef.current);
    });

    return () => {
      window.removeEventListener("resize", handleResize);
      mapReadyRef.current = false;
      releaseBasemap(map);
      map.remove();
      mapRef.current = null;
      geolocateRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (mapReadyRef.current) void applyBasemap(map, theme);
  }, [theme]);

  const updatePreviewLine = () => {
    const map = mapRef.current;
    if (!map || !mapReadyRef.current) return;
    const source = map.getSource("builder-route") as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    const coords =
      previewRoute?.geometry.coordinates ??
      stops.map((stop) => [stop.lng, stop.lat] as [number, number]);
    const lineCoords = coords.length >= 2 ? coords : [];

    source.setData({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: lineCoords,
      },
      properties: {},
    });

    const dash = previewRoute ? [1, 0] : [2.2, 2.2];
    if (map.getLayer("builder-route-shadow")) {
      map.setPaintProperty("builder-route-shadow", "line-dasharray", dash);
    }
    if (map.getLayer("builder-route")) {
      map.setPaintProperty("builder-route", "line-dasharray", dash);
    }
  };

  useEffect(() => {
    updatePreviewLine();
  }, [stops, previewRoute, mapReady]);

  useEffect(() => {
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];
    const map = mapRef.current;
    if (!map) return;

    const selectedIndex = stops.findIndex((stop) => stop.id === selectedId);
    groupStops(stops).forEach((indexes) => {
      const ids = indexes.map((index) => stops[index].id);
      const { wrapper, update } = createStopPin(indexes, STOP_PALETTE);
      wrapper.classList.add("builder-stop-marker");
      update(selectedIndex);
      wrapper.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });
      wrapper.addEventListener("click", (event) => {
        event.stopPropagation();
        selectStop(stops[getNextInPin(indexes, selectedIndex)].id, true);
      });

      const place = stops[indexes[0]];
      const marker = new maplibregl.Marker({ element: wrapper, draggable: true, anchor: "center" })
        .setLngLat([place.lng, place.lat])
        .addTo(map);
      // A pin moves every stop it stands for.
      marker.on("dragend", () => {
        const { lng, lat } = marker.getLngLat();
        setStops((prev) =>
          prev.map((entry) => (ids.includes(entry.id) ? { ...entry, lng, lat } : entry)),
        );
      });

      markersRef.current.push(marker);
    });
  }, [stops, selectedId]);

  useEffect(() => {
    if (selectedId && !stops.some((stop) => stop.id === selectedId)) {
      setSelectedId(null);
    }
  }, [selectedId, stops]);

  const isFirstContentRef = useRef(true);
  useEffect(() => {
    // A restored map has not changed since it was saved.
    if (isFirstContentRef.current) {
      isFirstContentRef.current = false;
      if (stops.length > 0) pendingFitRef.current = {};
      return;
    }
    setShareResult(null);
    setCopyState("idle");
    setEditCopyState("idle");
  }, [stops, title]);

  useEffect(() => {
    if (isEditMode) return;
    writeDraft({
      title,
      stops,
      createdMap,
      shareResult: shareResult ? { ...shareResult, route: undefined } : null,
      checks,
    });
  }, [isEditMode, title, stops, createdMap, shareResult, checks]);

  useEffect(() => {
    if (!pendingFitRef.current || stops.length === 0) return;
    // Wait for the sheet to settle, so the stops end up in the visible part of the map.
    const timeout = window.setTimeout(() => {
      const box = pendingFitRef.current?.box;
      pendingFitRef.current = null;
      fitAllStops(box);
    }, 260);
    return () => window.clearTimeout(timeout);
  }, [stops, isMobile, addMode]);

  useEffect(() => {
    const list = listRef.current;
    const wasAdded = stops.length > stopCountRef.current && stopCountRef.current > 0;
    stopCountRef.current = stops.length;
    if (list && wasAdded && !pendingFitRef.current?.box) list.scrollTop = list.scrollHeight;
  }, [stops.length]);

  useEffect(() => {
    const list = listRef.current;
    const row = selectedId
      ? list?.querySelector<HTMLElement>(`[data-stop-id="${CSS.escape(selectedId)}"]`)
      : null;
    if (!list || !row) return;
    // Scroll only the list. scrollIntoView can also shift the whole page on iPhones.
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const isVisible = rowRect.top >= listRect.top && rowRect.bottom <= listRect.bottom;
    if (!isVisible) list.scrollTop += rowRect.top - listRect.top;
  }, [selectedId, sheetHeight]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
      } else if (menuRef.current?.contains(event.target as Node)) {
        return;
      }
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (previewTimerRef.current) {
      window.clearTimeout(previewTimerRef.current);
    }
    previewAbortRef.current?.abort();

    if (stops.length < 2) {
      setPreviewRoute(null);
      setPreviewStatus("idle");
      previewKeyRef.current = "";
      return;
    }

    const key = buildStopsKey(stops);
    setPreviewRoute(null);
    setPreviewStatus("loading");
    const controller = new AbortController();
    previewAbortRef.current = controller;
    previewTimerRef.current = window.setTimeout(async () => {
      try {
        const route = await buildRouteForStops(stops, controller.signal);
        if (controller.signal.aborted) return;
        setPreviewRoute(route);
        previewKeyRef.current = key;
        setPreviewStatus("idle");
      } catch (err) {
        if (controller.signal.aborted) return;
        setPreviewStatus("error");
        setPreviewRoute(null);
        previewKeyRef.current = "";
      }
    }, 800);

    return () => {
      if (previewTimerRef.current) {
        window.clearTimeout(previewTimerRef.current);
      }
      controller.abort();
    };
  }, [stops]);

  useEffect(() => {
    if (!searchQuery.trim()) setResolving(null);
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      setSearchedQuery(null);
      setSearchStatus("idle");
      return;
    }

    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
    }

    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearchStatus("loading");

    const timeout = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: searchQuery.trim(), limit: "5", suggest: "1" });
      const map = mapRef.current;
      // Once zoomed in on a region, prefer places around it.
      if (map && map.getZoom() >= 6) {
        const { lat, lng } = map.getCenter().wrap();
        params.set("near", `${lat.toFixed(1)},${lng.toFixed(1)}`);
      }
      const url = `/v1/geocode?${params}`;

      try {
        const response = await fetch(url, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Search failed");
        }

        const data = (await response.json()) as NominatimResult[];
        if (controller.signal.aborted) return;

        const results = data
          .map((item): SearchResult | null => {
            const [main, ...rest] = item.display_name.split(",");
            const south = Number(item.boundingbox?.[0]);
            const north = Number(item.boundingbox?.[1]);
            const west = Number(item.boundingbox?.[2]);
            const east = Number(item.boundingbox?.[3]);
            const lat = Number(item.lat);
            const lng = Number(item.lon);

            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
              return null;
            }

            const bbox =
              Number.isFinite(south) &&
              Number.isFinite(north) &&
              Number.isFinite(west) &&
              Number.isFinite(east)
                ? ([west, south, east, north] as [number, number, number, number])
                : undefined;

            return {
              id: String(item.place_id),
              name: main?.trim() || item.display_name,
              subtitle: rest.join(",").trim() || undefined,
              lat,
              lng,
              bbox,
            };
          })
          .filter((result): result is SearchResult => result !== null);
        const wanted = searchQuery.trim().toLowerCase();
        const isExact = (result: SearchResult) => result.name.toLowerCase() === wanted;
        results.sort((a, b) => Number(isExact(b)) - Number(isExact(a)));

        setSearchResults(results);
        setSearchedQuery(searchQuery.trim());
        setSearchStatus("idle");
        setSearchOpen(true);
      } catch (err) {
        if (controller.signal.aborted) return;
        setSearchResults([]);
        setSearchStatus("error");
      }
    }, 350);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [searchQuery]);

  const focusStop = (stop: BuilderStop, fly: boolean) => {
    const map = mapRef.current;
    if (!map) return;


    let offsetX = 0;
    let offsetY = 0;

    if (isMobile && sheetRef.current) {
      const mapRect = map.getContainer().getBoundingClientRect();
      const sheetRect = sheetRef.current.getBoundingClientRect();
      const visibleHeight = Math.max(120, sheetRect.top - mapRect.top);
      const desiredY = Math.round(visibleHeight * 0.52);
      offsetY = Math.round(desiredY - mapRect.height / 2);
    } else if (panelRef.current) {
      const mapRect = map.getContainer().getBoundingClientRect();
      const panelRect = panelRef.current.getBoundingClientRect();
      const covered = Math.max(0, mapRect.right - panelRect.left);
      offsetX = -Math.round(covered / 2);
    }

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const zoom = map.getZoom();
    const center: [number, number] = [stop.lng, stop.lat];
    const offset: [number, number] = [offsetX, offsetY];

    if (reduceMotion) {
      map.easeTo({ center, zoom, duration: 0, offset });
      return;
    }

    if (fly) {
      map.easeTo({
        center,
        zoom,
        duration: 700,
        offset,
        easing: (t) => t * (2 - t),
        essential: true,
      });
      return;
    }

    map.easeTo({
      center,
      zoom,
      duration: 0,
      offset,
      essential: true,
    });
  };

  const selectStop = (id: string, fly: boolean) => {
    setSelectedId(id);
    if (addModeRef.current) return;
    if (isMobileRef.current && sheetSnapRef.current === "peek") {
      snapTo("mid");
    }
    const stop = stops.find((entry) => entry.id === id);
    if (stop) {
      focusStop(stop, fly);
    }
  };

  const showMyLocation = () => {
    const geolocate = geolocateRef.current;
    const mapRect = mapRef.current?.getContainer().getBoundingClientRect();
    if (!geolocate || !mapRect) return;

    // Center on the part of the map that the stops panel leaves visible.
    const sheetRect = sheetRef.current?.getBoundingClientRect();
    const panelRect = panelRef.current?.getBoundingClientRect();
    geolocate.options.fitBoundsOptions = {
      maxZoom: 15,
      padding: {
        top: 0,
        left: 0,
        right: panelRect ? Math.max(0, mapRect.right - panelRect.left) : 0,
        bottom: sheetRect ? Math.max(0, mapRect.bottom - sheetRect.top) : 0,
      },
    };
    if (!geolocate.trigger()) setError("Your browser can't share its location with this page.");
  };

  const fitAllStops = (box?: SearchResult["bbox"]) => {
    const map = mapRef.current;
    if (!map) return;

    const coords: Array<[number, number]> = box
      ? [
          [box[0], box[1]],
          [box[2], box[3]],
        ]
      : [
          ...stops.map((stop) => [stop.lng, stop.lat] as [number, number]),
          ...(previewRoute?.geometry.coordinates ?? []),
        ];

    if (coords.length === 0) return;

    const bounds = coords.reduce(
      (acc, coord) => acc.extend(coord),
      new maplibregl.LngLatBounds(coords[0], coords[0]),
    );

    const container = map.getContainer();
    const width = container.clientWidth;
    const height = container.clientHeight;

    let padTop = Math.min(120, Math.round(height * 0.12));
    let padBottom = Math.min(180, Math.round(height * 0.22));
    let padLeft = Math.min(64, Math.round(width * 0.08));
    let padRight = padLeft;

    if (isMobile && sheetRef.current) {
      const sheetRect = sheetRef.current.getBoundingClientRect();
      const mapRect = container.getBoundingClientRect();
      const covered = Math.max(0, mapRect.bottom - sheetRect.top);
      padBottom = Math.min(height * 0.8, covered + Math.max(72, Math.round(height * 0.08)));
    } else if (panelRef.current) {
      const panelRect = panelRef.current.getBoundingClientRect();
      const mapRect = container.getBoundingClientRect();
      const covered = Math.max(0, mapRect.right - panelRect.left);
      padRight = Math.max(80, covered + 32);
      padBottom = Math.max(padBottom, 120);
    }

    // Keep stops clear of the search bar and map buttons, unless that leaves no room for the route.
    const markerRoom = 32;
    const mapRect = container.getBoundingClientRect();
    const toolsRect = toolsRef.current?.getBoundingClientRect();
    let coveredTop = (searchRef.current?.getBoundingClientRect().bottom ?? mapRect.top) - mapRect.top;
    if (toolsRect && isMobile) {
      padLeft = Math.max(padLeft, toolsRect.right - mapRect.left + markerRoom);
    } else if (toolsRect) {
      coveredTop = Math.max(coveredTop, toolsRect.bottom - mapRect.top);
    }
    padTop = Math.max(padTop, Math.min(coveredTop + markerRoom, height - padBottom - 140));

    map.fitBounds(bounds, {
      padding: {
        top: padTop,
        bottom: padBottom,
        left: padLeft,
        right: padRight,
      },
      maxZoom: 15,
      duration: 800,
    });
  };

  const triggerUndo = (next: Omit<UndoState, "checks">) => {
    setNotice(null);
    setUndoState({ ...next, checks: checksRef.current });
    setUndoVisible(true);
    if (undoTimeoutRef.current) {
      window.clearTimeout(undoTimeoutRef.current);
    }
    undoTimeoutRef.current = window.setTimeout(() => {
      setUndoVisible(false);
    }, 4000);
  };

  const handleUndo = () => {
    if (!undoState) return;
    setStops(undoState.stops);
    setTitle(undoState.title);
    setSelectedId(undoState.selectedId);
    setChecks(undoState.checks);
    if (undoState.pastedText) setPasteText(undoState.pastedText);
    setUndoVisible(false);
  };

  const addStop = (stop: BuilderStop, message: string) => {
    setError(null);
    triggerUndo({
      stops: stopsRef.current,
      title: titleRef.current,
      selectedId: selectedIdRef.current,
      message,
    });
    setStops((prev) => [...prev, stop]);
  };

  const enterAddMode = () => {
    if (stops.length >= MAX_STOPS) {
      setError(`Stop limit reached (${MAX_STOPS}).`);
      return;
    }
    setError(null);
    setAddMode(true);
    if (isMobile) {
      snapTo("peek");
    }
  };

  const exitAddMode = () => {
    setAddMode(false);
    if (isMobile) {
      // The sheet is about to rise over stops placed low on the map.
      pendingFitRef.current = {};
      snapTo("mid");
    }
  };

  const removeStop = (id: string) => {
    if (stops.length === 0) return;
    const snapshot = {
      stops,
      title,
      selectedId,
      message: "Stop removed.",
    };

    triggerUndo(snapshot);

    setStops((prev) => prev.filter((stop) => stop.id !== id));
    dismissCheck(id);
    if (selectedId === id) {
      setSelectedId(null);
    }
  };

  const clearStops = () => {
    if (stops.length === 0) return;
    const snapshot = {
      stops,
      title,
      selectedId,
      message: "All stops removed.",
    };

    triggerUndo(snapshot);

    setStops([]);
    setChecks([]);
    setSelectedId(null);
    setError(null);
  };

  const dismissCheck = (stopId: string) => {
    setChecks((prev) => prev.filter((check) => check.stopId !== stopId));
  };

  const updateStop = (id: string, change: Partial<BuilderStop>) => {
    setStops((prev) => prev.map((stop) => (stop.id === id ? { ...stop, ...change } : stop)));
  };

  const handleLoadExample = () => {
    const exampleStops = EXAMPLE_ROUTE.stops.map((stop) => ({
      ...stop,
      id: createStopId(),
    }));

    pendingFitRef.current = {};
    setStops(exampleStops);
    setTitle(EXAMPLE_ROUTE.title);
    setChecks([]);
    setSelectedId(null);
    setShareResult(null);
    setCopyState("idle");
    setShareState("idle");
    setError(null);
    setAddMode(false);
    if (isMobile) {
      snapTo("mid");
    }
  };

  /** Where to look for a pasted plan that doesn't name a city. */
  const getPlanArea = () => {
    if (stops.length > 0) return { lat: stops[0].lat, lng: stops[0].lng };
    const map = mapRef.current;
    if (!map || map.getZoom() < 6) return undefined;
    const { lat, lng } = map.getCenter().wrap();
    return { lat, lng };
  };

  const handlePlanRead = (result: PlanTextResult, pastedText: string) => {
    const room = MAX_STOPS - stops.length;
    const planned = result.stops.slice(0, room).map((stop) => ({ ...stop, id: createStopId() }));
    const earlierIds = stops.map((stop) => stop.id);
    const added = planned.flatMap((stop): BuilderStop[] =>
      stop.lat === undefined || stop.lng === undefined
        ? []
        : [
            {
              id: stop.id,
              name: stop.name,
              lat: stop.lat,
              lng: stop.lng,
              note: stop.note ?? "",
              legMode: "route",
            },
          ],
    );
    const newChecks = planned.flatMap((stop, index): PlaceCheck[] => {
      const problem = stop.lat === undefined ? "missing" : stop.approximate ? "street" : null;
      if (!problem) return [];
      const previousIds = [...earlierIds, ...planned.slice(0, index).map(({ id }) => id)].reverse();
      return [{ stopId: stop.id, name: stop.name, note: stop.note, problem, previousIds }];
    });

    setPasteOpen(false);
    setError(
      result.stops.length > room ? `Only the first ${room} places fit. A map holds ${MAX_STOPS}.` : null,
    );
    const place = result.area?.split(",")[0].trim();
    const message = `Added ${countStops(added.length)}${place ? ` around ${place}` : ""}.`;
    triggerUndo({ stops, title, selectedId, message, pastedText });
    setPasteText("");
    pendingFitRef.current = {};
    setStops([...stops, ...added]);
    setChecks([...checks, ...newChecks]);
    if (!title.trim()) setTitle(result.title);
    setSelectedId(null);
    setAddMode(false);
    if (isMobile) snapTo("mid");
  };

  const handleCheck = (check: PlaceCheck) => {
    if (check.problem === "street") {
      dismissCheck(check.stopId);
      selectStop(check.stopId, true);
      return;
    }
    setResolving(check);
    setSearchQuery(check.name);
    setSearchOpen(true);
    searchInputRef.current?.focus();
  };

  const handlePublish = async () => {
    if (stops.length === 0 || isPublishing) return;
    if (isEditMode && !editableMap) {
      setError("This edit link is incomplete. Open the full private link you saved.");
      return;
    }

    setError(null);
    setIsPublishing(true);
    setCopyState("idle");
    setEditCopyState("idle");
    setShareState("idle");

    try {
      const routeKey = buildStopsKey(stops);
      let routePayload: PreviewRoute | null = null;
      if (stops.length >= 2) {
        if (previewRoute && previewStatus === "idle" && previewKeyRef.current === routeKey) {
          routePayload = previewRoute;
        } else {
          try {
            routePayload = await buildRouteForStops(stops, new AbortController().signal);
          } catch {
            routePayload = hasFlightLegs ? buildStraightRoute(stops) : null;
          }
        }
      }

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (editableMap) {
        headers.Authorization = `Bearer ${editableMap.token}`;
      }

      const response = await fetch(editableMap ? `/v1/plans/${editableMap.slug}` : "/v1/plans", {
        method: editableMap ? "PUT" : "POST",
        headers,
        body: JSON.stringify({
          title: title.trim() || undefined,
          stops: stops.map((stop, index) => ({
            id: stop.id,
            name: stop.name?.trim() || `Stop ${index + 1}`,
            lat: stop.lat,
            lng: stop.lng,
            note: stop.note?.trim() || undefined,
            legMode: index > 0 ? stop.legMode : undefined,
          })),
          route: routePayload
            ? {
                coordinates: routePayload.geometry.coordinates,
                distance_m: routePayload.distance_m,
                duration_s: routePayload.duration_s,
              }
            : undefined,
          routing: !routePayload && hasFlightLegs ? "none" : undefined,
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setError(payload?.error ?? "Couldn't save this map. Try again.");
        return;
      }

      const payload = (await response.json()) as PlanResponse;
      const management = payload.management ?? editableMap;
      setShareResult(payload);
      setAddMode(false);
      if (isMobile) snapTo("mid");
      // The home page may still hold an older copy of this map.
      if (isEditMode && readDraft()?.createdMap?.slug === payload.slug) clearDraft();
      if (!isEditMode && payload.management) {
        setCreatedMap({ slug: payload.slug, ...payload.management });
      }

      if (management) {
        setRecentPlans((current) =>
          upsertRecentManagedPlan(
            current,
            createRecentPlanEntry(
              {
                ...payload,
                stops,
              },
              management,
            ),
          ),
        );
      }
    } catch {
      setError(
        "Couldn't save this map. Check your connection and try again.",
      );
    } finally {
      setIsPublishing(false);
    }
  };

  const handleCopy = async () => {
    if (!shareResult?.url) return;
    try {
      await navigator.clipboard.writeText(shareResult.url);
      setCopyState("copied");
      window.setTimeout(() => setCopyState("idle"), 2000);
    } catch {
      setCopyState("error");
    }
  };

  const handleCopyEditLink = async () => {
    if (!editableMap) return;
    try {
      await navigator.clipboard.writeText(editableMap.url);
      setEditCopyState("copied");
      window.setTimeout(() => setEditCopyState("idle"), 2000);
    } catch {
      setEditCopyState("error");
    }
  };

  const handleShare = async () => {
    if (!shareResult?.url) return;
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
      return;
    }

    try {
      await navigator.share({
        title: shareResult.title ?? title ?? "Mapstitch map",
        text: "Mapstitch route map",
        url: shareResult.url,
      });
      setShareState("idle");
    } catch (err) {
      // Closing the share menu is a choice, not a failure.
      const cancelled = err instanceof DOMException && err.name === "AbortError";
      setShareState(cancelled ? "idle" : "error");
    }
  };

  const handleOpen = () => {
    const slug = shareResult?.slug ?? editableMap?.slug;
    if (!slug) return;
    setLocation(`/p/${slug}`);
  };

  const handleExtendPlan = async () => {
    if (!editableMap || isExtending) return;
    setIsExtending(true);
    setError(null);

    try {
      const response = await fetch(`/v1/plans/${editableMap.slug}/extend`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${editableMap.token}`,
        },
      });

      if (!response.ok) {
        throw new Error("Extend failed");
      }

      const payload = (await response.json()) as PlanResponse;
      setRecentPlans((current) =>
        upsertRecentManagedPlan(current, createRecentPlanEntry(payload, editableMap)),
      );
      setShareResult((current) =>
        current ? { ...current, expiresAt: payload.expiresAt } : current,
      );
      setNotice(
        payload.expiresAt
          ? `This map will now stay online until ${formatDate(payload.expiresAt)}.`
          : "This map will now stay online for longer.",
      );
    } catch {
      setError("Couldn't extend this map. Check your connection and try again.");
    } finally {
      setIsExtending(false);
    }
  };

  const handleDeletePlan = async () => {
    if (!editableMap || isDeleting) return;
    const shouldDelete = window.confirm(
      "Delete this map? The public link will stop working immediately.",
    );
    if (!shouldDelete) return;

    setIsDeleting(true);
    setError(null);

    try {
      const response = await fetch(`/v1/plans/${editableMap.slug}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${editableMap.token}`,
        },
      });

      if (!response.ok) {
        throw new Error("Delete failed");
      }

      setRecentPlans((current) => removeRecentManagedPlan(current, editableMap.slug));
      startNewMap();
    } catch {
      setError("Couldn't delete this map. Check your connection and try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSearchSelect = (result: SearchResult) => {
    searchAbortRef.current?.abort();
    setSearchStatus("idle");
    setSearchQuery("");
    setSearchResults([]);
    setSearchOpen(false);
    searchInputRef.current?.blur();

    if (stops.length >= MAX_STOPS) {
      setError(`Stop limit reached (${MAX_STOPS}).`);
      return;
    }

    if (resolving) {
      const stop: BuilderStop = {
        id: resolving.stopId,
        lat: result.lat,
        lng: result.lng,
        name: resolving.name,
        note: resolving.note ?? "",
        legMode: "route",
      };
      const previousId = resolving.previousIds.find((id) => stops.some((entry) => entry.id === id));
      const position = stops.findIndex((entry) => entry.id === previousId) + 1;
      triggerUndo({ stops, title, selectedId, message: `Added ${stop.name}.` });
      pendingFitRef.current = {};
      setStops([...stops.slice(0, position), stop, ...stops.slice(position)]);
      dismissCheck(stop.id);
      setResolving(null);
      setSelectedId(null);
      setAddMode(false);
      if (isMobile) snapTo("mid");
      return;
    }

    // A first stop has no route to frame, so show the place itself: a street or a whole city.
    pendingFitRef.current = { box: stops.length === 0 ? result.bbox : undefined };
    addStop(
      {
        id: createStopId(),
        lat: result.lat,
        lng: result.lng,
        name: result.name,
        note: "",
        legMode: "route",
      },
      `Added ${result.name}.`,
    );
    setSelectedId(null);
    setAddMode(false);
    if (isMobile) snapTo("mid");
  };

  const handleOpenRecentPlan = (plan: RecentManagedPlan) => {
    window.location.assign(plan.manageUrl);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    // Results can still be from what was typed a moment ago.
    if (searchResults.length > 0 && searchedQuery === searchQuery.trim()) {
      handleSearchSelect(searchResults[0]);
    }
  };

  const updateReorder = (clientY: number) => {
    const container = listRef.current;
    if (!container) return;

    const items = Array.from(
      container.querySelectorAll<HTMLElement>("[data-stop-id]"),
    );

    if (items.length === 0) return;

    const nextIndex = items.findIndex((item) => {
      const rect = item.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });

    const targetIndex = nextIndex === -1 ? items.length : nextIndex;
    setDragOverIndex(targetIndex);
  };

  const finishReorder = () => {
    const { id, startIndex } = reorderRef.current;
    if (!id || dragOverIndex === null || dragOverIndex === startIndex) {
      setDraggingId(null);
      setDragOverIndex(null);
      reorderRef.current = { id: null, startIndex: -1, pointerId: 0 };
      document.body.style.removeProperty("user-select");
      return;
    }

    setStops((prev) => {
      const next = [...prev];
      const [moved] = next.splice(startIndex, 1);
      const targetIndex =
        dragOverIndex > startIndex ? Math.max(0, dragOverIndex - 1) : dragOverIndex;
      next.splice(targetIndex, 0, moved);
      return next;
    });

    setDraggingId(null);
    setDragOverIndex(null);
    reorderRef.current = { id: null, startIndex: -1, pointerId: 0 };
    document.body.style.removeProperty("user-select");
  };

  const handleReorderKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    const target = index + step;
    if (step === 0) return;
    event.preventDefault();
    if (target < 0 || target >= stops.length) return;
    setStops((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleReorderPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    id: string,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startIndex = stops.findIndex((stop) => stop.id === id);
    if (startIndex < 0) return;

    reorderRef.current = { id, startIndex, pointerId: event.pointerId };
    setDraggingId(id);
    setDragOverIndex(startIndex);
    document.body.style.userSelect = "none";
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleReorderPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingId) return;
    if (event.pointerId !== reorderRef.current.pointerId) return;
    updateReorder(event.clientY);
  };

  const handleReorderPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!draggingId) return;
    if (event.pointerId !== reorderRef.current.pointerId) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    finishReorder();
  };


  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";
  // Anything entered before the saved map arrives would be replaced by it.
  const isLoadingMap = manageLoadStatus === "loading";

  const copyLinkButton = (
    <button className={canShare ? "builder-secondary" : "builder-primary"} onClick={handleCopy}>
      {copyState === "copied" ? "Copied" : "Copy link"}
    </button>
  );

  const publishSection = shareResult ? (
    <div className="builder-publish">
      <div className="builder-result-header">
        <div>
          <strong role="status">{isEditMode ? "Changes saved" : "Your map is ready"}</strong>
          {shareResult.expiresAt ? (
            <p className="builder-panel-meta">Online until {formatDate(shareResult.expiresAt)}</p>
          ) : null}
        </div>
        {editableMap ? (
          <button className="builder-text-btn" onClick={handleCopyEditLink}>
            {editCopyState === "copied" ? "Copied" : "Copy private edit link"}
          </button>
        ) : null}
      </div>
      <div className="builder-result-actions">
        {canShare ? (
          <button className="builder-primary" onClick={handleShare}>
            Share
          </button>
        ) : null}
        {copyLinkButton}
        <button className="builder-secondary" onClick={handleOpen}>
          Open map
        </button>
      </div>
      {shareState === "error" ? (
        <p className="builder-hint">Sharing didn't work. Copy the link instead.</p>
      ) : null}
      {copyState === "error" ? <p className="builder-hint">Copy this link: {shareResult.url}</p> : null}
      {editCopyState === "error" && editableMap ? (
        <p className="builder-hint">Copy this link: {editableMap.url}</p>
      ) : null}
    </div>
  ) : stops.length > 0 ? (
    <div className="builder-publish">
      <button
        className="builder-primary"
        onClick={handlePublish}
        disabled={isPublishing || isLoadingMap || (isEditMode && !editableMap)}
      >
        {isPublishing ? <span className="builder-spinner" aria-hidden="true" /> : null}
        {isSavedMap
          ? isPublishing
            ? "Saving"
            : "Save changes"
          : isPublishing
            ? "Creating link"
            : "Create share link"}
      </button>
    </div>
  ) : null;

  const routeStatus =
    previewStatus === "loading"
      ? "Finding route…"
      : previewStatus === "error"
        ? "Route unavailable"
        : routeMeta;

  const panelHeading = (
    <div className="builder-heading">
      {addMode ? (
        <strong className="builder-heading-prompt">Tap the map to add a stop</strong>
      ) : (
        <input
          className="builder-title-inline"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onFocus={() => {
            if (isMobile) snapTo("full");
          }}
          placeholder={isLoadingMap ? "" : "Name your map"}
          disabled={isLoadingMap}
          aria-label="Map name"
          data-no-drag
        />
      )}
      {isLoadingMap ? (
        <p className="builder-panel-meta">Loading map…</p>
      ) : stopCount > 0 ? (
        <p className="builder-panel-meta">
          {countStops(stopCount)}
          {routeStatus ? ` · ${routeStatus}` : ""}
        </p>
      ) : null}
    </div>
  );

  const headerActionButton = (
    <button
      className="builder-header-action"
      onClick={addMode ? exitAddMode : enterAddMode}
      disabled={isLoadingMap}
      data-no-drag
    >
      {addMode ? null : <Icon icon={Add01Icon} />}
      {addMode ? "Done" : "Add stop"}
    </button>
  );

  const stopList = (
    <div
      className={`builder-stops map-stops-list ${draggingId ? "is-reordering" : ""}`}
      ref={listRef}
    >
      {stopCount === 0 && !isEditMode ? (
        <div className="builder-empty">
          <button className="builder-primary" onClick={() => setPasteOpen(true)} type="button">
            Paste your plan
          </button>
          <p>Or search for a place, or choose Add stop and tap the map.</p>
          {!isSavedMap ? (
            <button className="builder-text-btn" onClick={handleLoadExample} type="button">
              Try an example route
            </button>
          ) : null}
        </div>
      ) : null}
      {checks.length > 0 ? (
        <section className="builder-checks" aria-label="Places to check">
          {checks.map((check) => (
            <div className="builder-check" key={check.stopId}>
              <button className="builder-check-main" type="button" onClick={() => handleCheck(check)}>
                <strong>{check.name}</strong>
                <span>
                  {check.problem === "missing"
                    ? "Not found. Tap to search for it."
                    : "Only the street was found. Tap to check the pin."}
                </span>
              </button>
              <button
                className="builder-check-dismiss"
                type="button"
                onClick={() => dismissCheck(check.stopId)}
                aria-label={`Dismiss ${check.name}`}
              >
                <Icon icon={Cancel01Icon} />
              </button>
            </div>
          ))}
        </section>
      ) : null}
      {stopsWithMeta.map((stop) => {
        const isActive = stop.id === selectedId;
        const number = stop.index + 1;
        const note = stop.note?.trim();
        const isFlight = stop.index > 0 && getLegMode(stop) === "flight";
        const isDragging = draggingId !== null;
        const dropClass = !isDragging
          ? ""
          : dragOverIndex === stop.index
            ? "is-drop-before"
            : dragOverIndex === stopCount && number === stopCount
              ? "is-drop-after"
              : "";

        return (
          <div
            key={stop.id}
            className={`builder-stop-row ${isActive ? "is-active" : ""} ${
              draggingId === stop.id ? "is-dragging" : ""
            } ${dropClass}`}
            data-stop-id={stop.id}
            style={
              {
                "--stop-color": stop.palette.base,
                "--stop-soft": stop.palette.soft,
              } as CSSProperties
            }
          >
            {isActive ? (
              <>
                <button
                  className="builder-stop-chip"
                  onClick={() => setSelectedId(null)}
                  aria-label={`Close stop ${number}`}
                  aria-expanded="true"
                >
                  {number}
                </button>
                <div className="builder-stop-fields">
                  <input
                    className="builder-stop-input"
                    value={stop.name}
                    onChange={(event) => updateStop(stop.id, { name: event.target.value })}
                    onFocus={() => {
                      if (isMobile) snapTo("full");
                    }}
                    placeholder={`Stop ${number}`}
                    aria-label={`Name for stop ${number}`}
                  />
                  <textarea
                    className="builder-stop-input"
                    rows={1}
                    value={stop.note ?? ""}
                    onChange={(event) => updateStop(stop.id, { note: event.target.value })}
                    onFocus={() => {
                      if (isMobile) snapTo("full");
                    }}
                    placeholder="Add a note"
                    aria-label={`Note for stop ${number}`}
                  />
                  <div className="builder-stop-actions">
                    {stop.index > 0 ? (
                      <button
                        className="builder-stop-action"
                        onClick={() =>
                          updateStop(stop.id, { legMode: isFlight ? "route" : "flight" })
                        }
                        aria-pressed={isFlight}
                      >
                        <Icon icon={Airplane01Icon} />
                        Fly here
                      </button>
                    ) : null}
                    <button
                      className="builder-stop-action"
                      onClick={() => removeStop(stop.id)}
                      aria-label={`Remove stop ${number}`}
                    >
                      <Icon icon={Delete01Icon} />
                      Remove
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <button
                className="builder-stop-main"
                onClick={() => selectStop(stop.id, true)}
                aria-expanded="false"
              >
                <span className="builder-stop-chip">{number}</span>
                <span className="builder-stop-text">
                  <span className="builder-stop-label">{stop.name.trim() || `Stop ${number}`}</span>
                  {note ? <span className="builder-stop-note-preview">{note}</span> : null}
                </span>
                {isFlight ? <Icon icon={Airplane01Icon} label="Arrive by air" /> : null}
              </button>
            )}
            <button
              className="builder-stop-handle"
              aria-label={`Reorder stop ${number}. Drag, or use the up and down arrow keys.`}
              onPointerDown={(event) => handleReorderPointerDown(event, stop.id)}
              onPointerMove={handleReorderPointerMove}
              onPointerUp={handleReorderPointerUp}
              onPointerCancel={handleReorderPointerUp}
              onKeyDown={(event) => handleReorderKeyDown(event, stop.index)}
            >
              <Icon icon={DragDropVerticalIcon} />
            </button>
          </div>
        );
      })}
    </div>
  );

  const runMenuAction = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  const menu = menuOpen ? (
    <div className="builder-menu">
      {editableMap ? (
        <>
          <button type="button" onClick={runMenuAction(handleOpen)}>
            View shared map
          </button>
          <button
            type="button"
            onClick={runMenuAction(() => {
              void navigator.clipboard
                .writeText(editableMap.url)
                .then(() => setNotice("Edit link copied. Keep it private."))
                .catch(() => setNotice(`Copy this link: ${editableMap.url}`));
            })}
          >
            Copy private edit link
          </button>
          <button type="button" onClick={runMenuAction(handleExtendPlan)}>
            Keep online for longer
          </button>
        </>
      ) : null}
      {stopCount > 0 && stopCount < MAX_STOPS && !isLoadingMap ? (
        <button type="button" onClick={runMenuAction(() => setPasteOpen(true))}>
          Paste more places
        </button>
      ) : null}
      {isSavedMap ? (
        <button type="button" onClick={runMenuAction(startNewMap)}>
          New map
        </button>
      ) : null}
      {stopCount > 0 ? (
        <button type="button" onClick={runMenuAction(clearStops)}>
          Remove all stops
        </button>
      ) : null}
      <a href="/api">API docs</a>
      {editableMap ? (
        <button
          type="button"
          className="builder-menu-danger"
          onClick={runMenuAction(handleDeletePlan)}
        >
          Delete map
        </button>
      ) : null}
      {recentPlans.length > 0 ? (
        <section aria-labelledby="recent-maps">
          <h2 id="recent-maps">Recent maps</h2>
          {recentPlans.map((plan) => (
            <button
              key={plan.slug}
              type="button"
              onClick={runMenuAction(() => handleOpenRecentPlan(plan))}
            >
              <span>{plan.title || "Untitled map"}</span>
              <small>
                {countStops(plan.stops)}
                {plan.expiresAt ? ` · until ${formatDate(plan.expiresAt)}` : ""}
              </small>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  ) : null;

  const searchMessage =
    searchStatus === "loading"
      ? "Searching…"
      : searchStatus === "error"
        ? "Search isn't working right now. You can still tap the map."
        : searchedQuery !== null && searchedQuery === searchQuery.trim()
          ? "No places found."
          : null;
  const showResults = searchOpen && (searchResults.length > 0 || searchMessage !== null);

  return (
    <div
      className={`map-page builder-page ${addMode ? "is-adding" : ""}`}
      style={
        isMobile ? ({ "--sheet-height": `${sheetHeight}px` } as CSSProperties) : undefined
      }
    >
      <div className="map-container builder-map" ref={mapContainerRef} />

      <div className="map-header builder-header">
        <div className="builder-bar" ref={searchRef}>
          <h1 className="builder-wordmark">Mapstitch</h1>
          <div className="builder-search" role="search">
            <Icon icon={SearchIcon} className="builder-search-icon" />
            <input
              ref={searchInputRef}
              className="builder-search-input"
              value={searchQuery}
              disabled={isLoadingMap}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              onFocus={() => {
                setSearchOpen(true);
                setMenuOpen(false);
              }}
              onBlur={() => {
                window.setTimeout(() => setSearchOpen(false), 120);
              }}
              placeholder="Search for a place to add"
              aria-label="Search for a place"
              autoComplete="off"
              enterKeyHint="search"
            />
          </div>
          <div className="builder-menu-anchor" ref={menuRef}>
            <button
              className="builder-menu-button"
              onClick={() => setMenuOpen((open) => !open)}
              type="button"
              aria-label="Menu"
              aria-expanded={menuOpen}
            >
              <Icon icon={MoreHorizontalIcon} size={20} />
            </button>
            {menu}
          </div>
          {showResults ? (
            <div className="builder-search-results" role="listbox">
              {searchMessage && searchResults.length === 0 ? (
                <div className="builder-search-message" role="status">
                  {searchMessage}
                </div>
              ) : null}
              {searchResults.map((result) => (
                <button
                  key={result.id}
                  className="builder-search-item"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    handleSearchSelect(result);
                  }}
                  type="button"
                >
                  <span className="builder-search-text">
                    <span>{result.name}</span>
                    {result.subtitle ? (
                      <span className="builder-search-meta">{result.subtitle}</span>
                    ) : null}
                  </span>
                  <Icon icon={Add01Icon} />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {!(isMobile && sheetSnap === "full") ? (
          <div
            className="map-tools-floating builder-tools"
            ref={toolsRef}
            role="group"
            aria-label="Map controls"
          >
            <button
              className="map-tool-button"
              onClick={showMyLocation}
              type="button"
              aria-label="Center on me"
            >
              <Icon icon={Gps01Icon} className="map-tool-icon" />
              <span>Center on me</span>
            </button>
            {stopCount > 0 ? (
              <button
                className="map-tool-button"
                onClick={() => fitAllStops()}
                type="button"
                aria-label="All stops"
              >
                <Icon icon={CenterFocusIcon} className="map-tool-icon" />
                <span>All stops</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <div className="builder-toast is-error" role="alert">
            {error}
          </div>
        ) : notice ? (
          <div className="builder-toast" role="status">
            {notice}
          </div>
        ) : undoVisible && undoState ? (
          <div className="builder-toast" role="status">
            <span>{undoState.message}</span>
            <button className="builder-text-btn" onClick={handleUndo}>
              Undo
            </button>
          </div>
        ) : null}
      </div>

      {isMobile ? (
        <div
          className={`map-sheet builder-sheet map-sheet--${sheetSnap} ${
            isDragging ? "is-dragging" : ""
          }`}
          ref={sheetRef}
          data-snap={sheetSnap}
        >
          <div
            className="map-sheet-drag"
            ref={sheetDragRef}
            onPointerDown={handleSheetPointerDown}
            onPointerMove={handleSheetPointerMove}
            onPointerUp={handleSheetPointerUp}
            onPointerCancel={handleSheetPointerUp}
            onTouchStart={handleSheetTouchStart}
            onTouchMove={handleSheetTouchMove}
            onTouchEnd={handleSheetTouchEnd}
            onTouchCancel={handleSheetTouchEnd}
            role="group"
            aria-label="Resize panel"
          >
            <div className="map-sheet-grab">
              <span className="map-sheet-handle" />
            </div>
            <div className="builder-panel-header">
              {panelHeading}
              {headerActionButton}
            </div>
          </div>
          <div className="builder-sheet-body">
            {stopList}
            {publishSection}
          </div>
        </div>
      ) : (
        <aside className="builder-panel" ref={panelRef}>
          <div className="builder-panel-header">
            {panelHeading}
            {headerActionButton}
          </div>
          {stopList}
          {publishSection}
        </aside>
      )}

      {pasteOpen ? (
        <PastePlanDialog
          getNear={getPlanArea}
          initialText={pasteText}
          onClose={() => setPasteOpen(false)}
          onRead={handlePlanRead}
        />
      ) : null}
    </div>
  );
}

type IconProps = {
  icon: IconSvgElement;
  size?: number;
  className?: string;
  label?: string;
};

function Icon({ icon, size = 16, className, label }: IconProps) {
  return (
    <HugeiconsIcon
      icon={icon}
      size={size}
      strokeWidth={1.8}
      className={className}
      focusable="false"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    />
  );
}
