import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRoute } from "wouter";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  Gps01Icon,
  PencilEdit01Icon,
} from "@hugeicons/core-free-icons";
import {
  applyBasemap,
  getBlankStyle,
  getLabelLayerId,
  releaseBasemap,
  ROUTING_ATTRIBUTION,
} from "../lib/basemap";
import StatusPage from "../components/StatusPage";
import { computeMobileSheetHeights } from "../lib/mobileSheet";
import { getEditPath } from "../lib/recentMaps";
import { decodeShareData } from "../lib/shareUrl";
import { createStopPin, getNextInPin, groupStops } from "../lib/stopPins";
import { useTheme, type Theme } from "../lib/theme";

type Stop = {
  id?: string;
  name: string;
  lat: number;
  lng: number;
  note?: string;
};

type RouteInfo = {
  geometry: {
    type: "LineString";
    coordinates: Array<[number, number]>;
  };
  distance_m?: number;
  duration_s?: number;
};

type PlanResponse = {
  slug: string;
  title: string | null;
  stops: Stop[];
  route?: RouteInfo | null;
  createdAt: string;
  expiresAt: string;
};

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

const SNAP_DISTANCE_METERS = 150;
const CONNECTOR_MIN_DISTANCE_METERS = 10;

function formatDistance(distance?: number) {
  if (!distance && distance !== 0) return null;
  if (distance < 1000) return `${Math.round(distance)} m`;
  return `${(distance / 1000).toFixed(1)} km`;
}

function formatDuration(duration?: number) {
  if (!duration && duration !== 0) return null;
  const minutes = Math.round(duration / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return `${hours}h ${remaining}m`;
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const earthRadius = 6371000;
  const dLat = toRadians(bLat - aLat);
  const dLng = toRadians(bLng - aLng);
  const lat1 = toRadians(aLat);
  const lat2 = toRadians(bLat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const haversine =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

function normalizeNote(note?: string | null) {
  if (!note) return null;
  const cleaned = note.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function buildMapsUrl(stop: Stop) {
  const coords = `${stop.lat},${stop.lng}`;
  const label = encodeURIComponent(stop.name.trim() || "Selected stop");

  if (typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)) {
    return `geo:${coords}?q=${coords}(${label})`;
  }

  return `https://maps.apple.com/?ll=${coords}&q=${label}`;
}

const LOAD_ERROR = "Couldn't load this map. Check your connection and try again.";

export default function PlanMap() {
  const [, params] = useRoute("/p/:slug");
  const slug = params?.slug;
  const dataParam =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("data")
      : null;
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [routeWarning, setRouteWarning] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(max-width: 720px)").matches;
  });
  const headerRef = useRef<HTMLDivElement | null>(null);
  const showingAllRef = useRef(true);
  const [sheetSnap, setSheetSnap] = useState<"peek" | "mid" | "full">("mid");
  const [sheetHeight, setSheetHeight] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const geolocateRef = useRef<maplibregl.GeolocateControl | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const sheetDragRef = useRef<HTMLDivElement | null>(null);
  const sheetHeightRef = useRef(0);
  const sheetHeightsRef = useRef({ peek: 0, mid: 0, full: 0 });
  const isDraggingRef = useRef(false);
  const dragStateRef = useRef({
    startY: 0,
    startHeight: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
  });
  const swipeRef = useRef<{ x: number; y: number; axis: "x" | "y" | null } | null>(null);
  const isMobileRef = useRef(false);
  const layoutHeightRef = useRef(0);
  const pinUpdatesRef = useRef<Array<(selectedIndex: number) => void>>([]);
  const segmentLayerIdsRef = useRef<Array<{ line: string; casing: string }>>([]);
  const focusStopRef = useRef<((index: number, fly: boolean) => void) | null>(null);
  const fitAllRef = useRef<(() => void) | null>(null);
  const selectedIndexRef = useRef(0);
  const { theme } = useTheme();
  const themeRef = useRef<Theme>(theme);
  const basemapReadyRef = useRef(false);

  const getToolbarOffset = () => {
    const visualHeight = window.visualViewport?.height ?? window.innerHeight;
    return Math.max(0, Math.round(window.innerHeight - visualHeight));
  };

  const stops = useMemo(() => plan?.stops ?? [], [plan]);
  const editPath = useMemo(() => (slug ? getEditPath(slug) : null), [slug]);
  const stopCount = stops.length;
  const stopPosition = stopCount > 0 ? `${selectedIndex + 1} of ${stopCount}` : "—";
  const hasNotes = useMemo(
    () => stops.some((stop) => normalizeNote(stop.note)),
    [stops],
  );
  const selectedStop = stops[selectedIndex];
  const routeMeta = useMemo(() => {
    if (!plan?.route) return null;
    const distance = formatDistance(plan.route.distance_m);
    const duration = formatDuration(plan.route.duration_s);
    if (!distance && !duration) return null;
    if (distance && duration) return `${distance} · ${duration}`;
    return distance || duration;
  }, [plan]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    selectedIndexRef.current = selectedIndex;
  }, [selectedIndex]);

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

  const showAll = () => {
    showingAllRef.current = true;
    // The open panel would hide most of the map. The map fits again once it has moved.
    if (isMobile && sheetSnap === "full") snapTo("mid");
    fitAllRef.current?.();
  };

  const selectStop = (index: number) => {
    setSelectedIndex(index);
    showingAllRef.current = false;
    focusStopRef.current?.(index, true);
  };

  // Keep the selected stop in view in the list, however it was selected.
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector(`[data-stop-index="${selectedIndex}"]`);
    if (!list || !item || sheetSnap === "peek") return;
    const listRect = list.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (itemRect.top >= listRect.top && itemRect.bottom <= listRect.bottom) return;
    // Not scrollIntoView, which can also scroll the page itself in iPhone Safari.
    list.scrollTop += itemRect.top - listRect.top;
  }, [selectedIndex, sheetSnap]);

  useEffect(() => {
    if (!plan) return;
    document.title = `${plan.title || "Untitled map"} · Mapstitch`;
    return () => {
      document.title = "Mapstitch";
    };
  }, [plan]);

  const highlightActiveSegment = (map: maplibregl.Map | null, activeStopIndex: number) => {
    if (!map) return;
    const segments = segmentLayerIdsRef.current;
    if (segments.length === 0) return;
    const activeIndex = Math.min(Math.max(activeStopIndex, 0), segments.length - 1);

    segments.forEach(({ line, casing }, index) => {
      const isActive = index === activeIndex;
      if (map.getLayer(casing)) {
        map.setPaintProperty(casing, "line-width", isActive ? 10 : 7);
        map.setPaintProperty(casing, "line-opacity", isActive ? 0.95 : 0.65);
        map.setPaintProperty(casing, "line-blur", isActive ? 0.6 : 0);
      }
      if (map.getLayer(line)) {
        map.setPaintProperty(line, "line-width", isActive ? 6.5 : 4.5);
        map.setPaintProperty(line, "line-opacity", isActive ? 1 : 0.75);
        map.setPaintProperty(line, "line-blur", isActive ? 0.5 : 0);
      }
    });

    const activeSegment = segments[activeIndex];
    const labelLayerId = getLabelLayerId(map);
    if (activeSegment?.casing && map.getLayer(activeSegment.casing)) {
      map.moveLayer(activeSegment.casing, labelLayerId);
    }
    if (activeSegment?.line && map.getLayer(activeSegment.line)) {
      map.moveLayer(activeSegment.line, labelLayerId);
    }
  };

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
      const previousPeek = sheetHeightsRef.current.peek;
      const nextHeights = computeMobileSheetHeights({
        sheet: sheetRef.current,
        peekContent: sheetDragRef.current,
        layoutHeight,
        visualHeight,
        toolbarOffset,
        midRatio: 0.38,
        minPeek: 84,
        fallbackPeekRatio: 0.12,
      });
      const peekChanged = Math.abs(previousPeek - nextHeights.peek) > 1;
      sheetHeightsRef.current = nextHeights;
      // Use isDraggingRef (not isDragging state) so this closure reads live drag
      // state without needing to re-register on every drag state change. This
      // prevents a race where isDragging=false re-runs the effect while sheetSnap
      // still holds the previous snap value, causing a spurious height update.
      if (!isDraggingRef.current) {
        if (sheetSnap === "peek") {
          if (sheetHeightRef.current === 0 || layoutChanged || peekChanged) {
            setSheetHeight(nextHeights.peek);
          }
          // Otherwise freeze peek height — ignore visualViewport jitter from taps.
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
  }, [isMobile, sheetSnap, selectedIndex, plan]);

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

  // Swiping the panel sideways changes stops. Up and down still moves or scrolls it.
  const handleSwipeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    const isFromEdge = event.clientX < 24 || event.clientX > window.innerWidth - 24;
    swipeRef.current =
      isMobile && event.isPrimary && event.pointerType !== "mouse" && !isFromEdge
        ? { x: event.clientX, y: event.clientY, axis: null }
        : null;
  };

  const handleSwipeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.axis) return;
    const dx = Math.abs(event.clientX - swipe.x);
    const dy = Math.abs(event.clientY - swipe.y);
    if (Math.max(dx, dy) > 8) swipe.axis = dx > dy ? "x" : "y";
  };

  const handleSwipeEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    swipeRef.current = null;
    if (swipe?.axis !== "x") return;
    const dx = event.clientX - swipe.x;
    if (Math.abs(dx) < 48) return;
    const next = selectedIndex + (dx < 0 ? 1 : -1);
    if (next >= 0 && next < stops.length) selectStop(next);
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
    if (swipeRef.current && swipeRef.current.axis !== "y") return;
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
    if (!isDragAllowed(event.target)) return;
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
    const localPlan = dataParam ? decodeShareData(dataParam) : null;
    if (localPlan) {
      const now = new Date().toISOString();
      setError(null);
      setPlan({
        slug: slug ?? "local",
        title: localPlan.title ?? null,
        stops: localPlan.stops,
        route: localPlan.route
          ? {
              geometry: {
                type: "LineString",
                coordinates: localPlan.route.coordinates,
              },
              distance_m: localPlan.route.distance_m,
              duration_s: localPlan.route.duration_s,
            }
          : null,
        createdAt: now,
        expiresAt: now,
      });
      setSelectedIndex(0);
      return;
    }

    if (!slug) {
      setError("This link is incomplete.");
      return;
    }

    let isMounted = true;
    setError(null);
    setPlan(null);

    fetch(`/v1/plans/${slug}`)
      .then(async (res) => {
        if (res.status === 404) {
          throw new Error("This map has expired or been deleted.");
        }
        if (!res.ok) throw new Error(LOAD_ERROR);
        return (await res.json()) as PlanResponse;
      })
      .then((data) => {
        if (!isMounted) return;
        setPlan(data);
        setSelectedIndex(0);
      })
      .catch((err) => {
        if (!isMounted) return;
        // The browser's own network errors are TypeErrors with unhelpful messages.
        setError(err instanceof Error && !(err instanceof TypeError) ? err.message : LOAD_ERROR);
      });

    return () => {
      isMounted = false;
    };
  }, [slug, dataParam]);

  useEffect(() => {
    if (!plan || stops.length === 0 || !mapContainerRef.current) return;

    setBanner(null);

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: getBlankStyle(themeRef.current),
        attributionControl: { compact: true, customAttribution: ROUTING_ATTRIBUTION },
        center: [stops[0].lng, stops[0].lat],
        zoom: 13,
      });
    } catch {
      setBanner("Map failed to initialize (WebGL may be unavailable).");
      return;
    }

    mapRef.current = map;

    const handleResize = () => map.resize();
    window.addEventListener("resize", handleResize);

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const geolocate = new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
      showUserLocation: true,
      showAccuracyCircle: true,
      fitBoundsOptions: { maxZoom: 15 },
    });
    geolocateRef.current = geolocate;
    map.addControl(geolocate, "top-right");
    geolocate.on("error", () => {
      setBanner("Location access is off. Turn it on to see your live position.");
    });
    geolocate.on("geolocate", () => {
      setBanner(null);
    });

    map.on("load", () => {
      const stopCoordinates = stops.map((stop) => [stop.lng, stop.lat] as [number, number]);
      const routeCoordinates = plan.route?.geometry?.coordinates ?? stopCoordinates;
      const palette = stops.map((_, index) => STOP_PALETTE[index % STOP_PALETTE.length]);
      const segmentIndices: number[] = [];
      const stopMatches: Array<{ nearest: [number, number]; distance: number } | null> = stops.map(
        () => null,
      );
      segmentLayerIdsRef.current = [];

      if (routeCoordinates.length > 1 && stops.length > 0) {
        let searchStart = 0;

        stops.forEach((stop, index) => {
          let bestIdx = searchStart;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let i = searchStart; i < routeCoordinates.length; i += 1) {
            const [lng, lat] = routeCoordinates[i];
            const dx = lng - stop.lng;
            const dy = lat - stop.lat;
            const dist = dx * dx + dy * dy;
            if (dist < bestDist) {
              bestDist = dist;
              bestIdx = i;
            }
          }
          segmentIndices.push(bestIdx);
          searchStart = bestIdx;
        });
      }

      if (routeCoordinates.length > 1 && stops.length > 0) {
        const routeScreen = routeCoordinates.map((coord) => map.project(coord));

        const nearestPointOnRoute = (stop: Stop) => {
          const stopPoint = map.project([stop.lng, stop.lat]);
          let bestDist = Number.POSITIVE_INFINITY;
          let bestPoint: { x: number; y: number } | null = null;

          for (let i = 0; i < routeScreen.length - 1; i += 1) {
            const start = routeScreen[i];
            const end = routeScreen[i + 1];
            const abx = end.x - start.x;
            const aby = end.y - start.y;
            const denom = abx * abx + aby * aby;
            const t =
              denom === 0
                ? 0
                : Math.max(
                    0,
                    Math.min(
                      1,
                      ((stopPoint.x - start.x) * abx + (stopPoint.y - start.y) * aby) / denom,
                    ),
                  );
            const px = start.x + t * abx;
            const py = start.y + t * aby;
            const dx = stopPoint.x - px;
            const dy = stopPoint.y - py;
            const dist = dx * dx + dy * dy;
            if (dist < bestDist) {
              bestDist = dist;
              bestPoint = { x: px, y: py };
            }
          }

          if (!bestPoint) return null;
          const snapped = map.unproject([bestPoint.x, bestPoint.y]);
          return { lng: snapped.lng, lat: snapped.lat };
        };

        stops.forEach((stop, index) => {
          const snapped = nearestPointOnRoute(stop);
          if (!snapped) return;
          stopMatches[index] = {
            nearest: [snapped.lng, snapped.lat],
            distance: distanceMeters(stop.lat, stop.lng, snapped.lat, snapped.lng),
          };
        });
      }

      const hasOffNetworkStops = stopMatches.some(
        (match) => match && match.distance > SNAP_DISTANCE_METERS,
      );
      // This is pretty unnecessary noise for the user.
      // setRouteWarning(
      //   hasOffNetworkStops
      //     ? "Some stops are off the road network. Routing connects to the nearest reachable point."
      //     : null,
      // );

      if (routeCoordinates.length > 1 && stops.length > 1) {
        const pushUnique = (coords: Array<[number, number]>, point: [number, number]) => {
          const last = coords[coords.length - 1];
          if (!last || last[0] !== point[0] || last[1] !== point[1]) {
            coords.push(point);
          }
        };

        for (let i = 0; i < stops.length - 1; i += 1) {
          const startIdx = segmentIndices[i] ?? 0;
          const endIdx = segmentIndices[i + 1] ?? startIdx;
          const segmentCoords: Array<[number, number]> = [];
          const startStop = stops[i];
          const endStop = stops[i + 1];
          const startSnap = stopMatches[i]?.nearest ?? [startStop.lng, startStop.lat];
          const endSnap = stopMatches[i + 1]?.nearest ?? [endStop.lng, endStop.lat];

          pushUnique(segmentCoords, [startStop.lng, startStop.lat]);
          pushUnique(segmentCoords, startSnap);

          if (endIdx > startIdx) {
            const routeSlice = routeCoordinates.slice(startIdx, endIdx + 1);
            routeSlice.forEach((coord) => pushUnique(segmentCoords, coord));
          }

          pushUnique(segmentCoords, endSnap);
          pushUnique(segmentCoords, [endStop.lng, endStop.lat]);

          const sourceId = `route-${i}`;
          map.addSource(sourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: segmentCoords,
              },
              properties: {},
            },
          });

          map.addLayer({
            id: `route-line-casing-${i}`,
            type: "line",
            source: sourceId,
            paint: {
              "line-color": "#ffffff",
              "line-width": 7,
              "line-opacity": 0.85,
            },
            layout: {
              "line-cap": "round",
              "line-join": "round",
            },
          });

          map.addLayer({
            id: `route-line-${i}`,
            type: "line",
            source: sourceId,
            paint: {
              "line-color": palette[i]?.base ?? "#5C8DFF",
              "line-width": 4.5,
              "line-opacity": 0.9,
            },
            layout: {
              "line-cap": "round",
              "line-join": "round",
            },
          });

          segmentLayerIdsRef.current.push({
            line: `route-line-${i}`,
            casing: `route-line-casing-${i}`,
          });
        }
      }

      const connectorFeatures = stopMatches
        .map((match, index) => {
          if (!match || match.distance <= CONNECTOR_MIN_DISTANCE_METERS) return null;
          return {
            type: "Feature" as const,
            geometry: {
              type: "LineString" as const,
              coordinates: [
                [stops[index].lng, stops[index].lat],
                match.nearest,
              ],
            },
            properties: { index },
          };
        })
        .filter((feature) => feature !== null);

      if (connectorFeatures.length > 0) {
        const connectorColor =
          themeRef.current === "dark"
            ? "rgba(226, 232, 240, 0.85)"
            : "rgba(15, 23, 42, 0.55)";
        map.addSource("route-connectors", {
          type: "geojson",
          data: {
            type: "FeatureCollection",
            features: connectorFeatures,
          },
        });
        map.addLayer({
          id: "route-connectors",
          type: "line",
          source: "route-connectors",
          paint: {
            "line-color": connectorColor,
            "line-width": 3,
            "line-dasharray": [2, 2],
          },
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
        });
      }

      pinUpdatesRef.current = [];
      groupStops(stops).forEach((indexes) => {
        const { wrapper, update } = createStopPin(indexes, STOP_PALETTE);
        update(selectedIndexRef.current);
        wrapper.addEventListener("click", () => {
          const selected = selectedIndexRef.current;
          // From the full route, the first tap opens the stop the pin already shows.
          const isFirstTap = showingAllRef.current && indexes.includes(selected);
          selectStop(isFirstTap ? selected : getNextInPin(indexes, selected));
        });
        pinUpdatesRef.current.push(update);

        const place = stops[indexes[0]];
        new maplibregl.Marker({ element: wrapper, anchor: "center" })
          .setLngLat([place.lng, place.lat])
          .addTo(map);
      });

      // On wide screens the stops panel covers one side of the map.
      const getPanelCover = () => {
        const mapRect = map.getContainer().getBoundingClientRect();
        const panel = sheetRef.current?.getBoundingClientRect();
        if (!panel) return { left: 0, right: 0 };
        const isOnRight = panel.left + panel.width / 2 > mapRect.left + mapRect.width / 2;
        return isOnRight
          ? { left: 0, right: mapRect.right - panel.left }
          : { left: panel.right - mapRect.left, right: 0 };
      };

      focusStopRef.current = (index: number, fly: boolean) => {
        const stop = stops[index];
        if (!stop) return;
        const nextCenter: [number, number] = [stop.lng, stop.lat];
        let offsetX = 0;
        let offsetY = 0;
        if (isMobileRef.current) {
          const mapRect = map.getContainer().getBoundingClientRect();
          const sheetRect = sheetRef.current?.getBoundingClientRect();
          const visibleHeight = sheetRect
            ? Math.max(120, sheetRect.top - mapRect.top)
            : mapRect.height;
          const desiredY = Math.round(visibleHeight * 0.52);
          offsetY = Math.round(desiredY - mapRect.height / 2);
        } else {
          const { left, right } = getPanelCover();
          offsetX = Math.round((left - right) / 2);
        }
        const reduceMotion =
          typeof window !== "undefined" &&
          window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const zoom = Math.max(map.getZoom(), 14);
        const offset: [number, number] = [offsetX, offsetY];
        const currentCenter = map.getCenter();
        const currentPoint = map.project(currentCenter);
        const targetPoint = map.project(new maplibregl.LngLat(nextCenter[0], nextCenter[1]));
        const distance = Math.hypot(targetPoint.x - currentPoint.x, targetPoint.y - currentPoint.y);

        if (reduceMotion) {
          map.easeTo({ center: nextCenter, zoom, duration: 0, offset });
          return;
        }

        const duration = fly
          ? Math.min(1400, Math.max(500, Math.round(distance * 2.2)))
          : Math.min(900, Math.max(350, Math.round(distance * 1.4)));

        map.stop();
        map.easeTo({
          center: nextCenter,
          zoom,
          duration,
          offset,
          easing: (t) => t * (2 - t),
          essential: true,
        });
      };

      fitAllRef.current = () => {
        const container = map.getContainer();
        const width = container.clientWidth;
        const height = container.clientHeight;
        const sheetRect = sheetRef.current?.getBoundingClientRect();
        const mapRect = container.getBoundingClientRect();
        const covered = sheetRect ? Math.max(0, mapRect.bottom - sheetRect.top) : 0;

        map.resize();

        if (routeCoordinates.length > 1) {
          const bounds = routeCoordinates.reduce(
            (b, coord) => b.extend(coord),
            new maplibregl.LngLatBounds(routeCoordinates[0], routeCoordinates[0]),
          );
          const padX = Math.min(64, Math.round(width * 0.08));
          const headerBottom = headerRef.current?.getBoundingClientRect().bottom ?? mapRect.top;
          const padTop = Math.min(headerBottom - mapRect.top + 32, Math.round(height * 0.4));
          const padBottom = isMobileRef.current
            ? Math.min(height * 0.8, covered + Math.round(height * 0.06))
            : Math.round(height * 0.12);
          const cover = isMobileRef.current ? { left: 0, right: 0 } : getPanelCover();

          map.fitBounds(bounds, {
            padding: {
              top: padTop,
              bottom: padBottom,
              left: padX + cover.left,
              right: padX + cover.right,
            },
            maxZoom: 15,
          });
        } else if (routeCoordinates.length === 1) {
          map.setCenter(routeCoordinates[0]);
          map.setZoom(14);
        }
      };

      fitAllRef.current();

      highlightActiveSegment(map, selectedIndex);

      basemapReadyRef.current = true;
      void applyBasemap(map, themeRef.current);
    });

    return () => {
      window.removeEventListener("resize", handleResize);
      basemapReadyRef.current = false;
      releaseBasemap(map);
      map.remove();
      mapRef.current = null;
      geolocateRef.current = null;
    };
  }, [plan, stops]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getLayer("route-connectors")) {
      map.setPaintProperty(
        "route-connectors",
        "line-color",
        theme === "dark" ? "rgba(226, 232, 240, 0.85)" : "rgba(15, 23, 42, 0.55)",
      );
      map.setPaintProperty("route-connectors", "line-width", 3);
    }
    if (basemapReadyRef.current) void applyBasemap(map, theme);
  }, [theme]);

  useEffect(() => {
    if (!isMobile || !mapRef.current || !fitAllRef.current) return;
    const timeout = window.setTimeout(() => {
      if (showingAllRef.current) fitAllRef.current?.();
      else focusStopRef.current?.(selectedIndexRef.current, false);
    }, 240);
    return () => window.clearTimeout(timeout);
  }, [sheetSnap, isMobile]);

  useEffect(() => {
    pinUpdatesRef.current.forEach((update) => update(selectedIndex));
  }, [selectedIndex]);

  useEffect(() => {
    if (!mapRef.current) return;
    highlightActiveSegment(mapRef.current, selectedIndex);
  }, [selectedIndex, stops.length]);

  if (error) {
    return (
      <StatusPage title="Map unavailable" message={error} />
    );
  }

  if (!plan) {
    return (
      <div className="centered-screen">
        <div className="status-card">
          <h1>Loading map…</h1>
          <p>Pulling your stops and route.</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="map-page"
      style={
        isMobile ? ({ "--sheet-height": `${sheetHeight}px` } as CSSProperties) : undefined
      }
    >
      <div ref={mapContainerRef} className="map-container" />
      <div className="map-header map-viewer-header" ref={headerRef}>
        <div className="map-card map-viewer-card">
          <h1>{plan.title || "Untitled map"}</h1>
          <p>{plan.stops.length} {plan.stops.length === 1 ? "stop" : "stops"}
            {routeMeta ? ` · ${routeMeta}` : ""}</p>
          <p className="map-attribution">
            <a href="/">Made with Mapstitch</a>
          </p>
        </div>
        <div className="map-tools-floating" role="group" aria-label="Map controls">
          <button
            className="map-tool-button"
            onClick={() => geolocateRef.current?.trigger()}
            type="button"
            aria-label="Center on me"
          >
            <HugeiconsIcon
              icon={Gps01Icon}
              size={16}
              strokeWidth={1.8}
              className="map-tool-icon"
              aria-hidden="true"
              focusable="false"
            />
            <span>Center on me</span>
          </button>
          {editPath ? (
            <a className="map-tool-button" href={editPath} aria-label="Edit map">
              <HugeiconsIcon
                icon={PencilEdit01Icon}
                size={16}
                strokeWidth={1.8}
                className="map-tool-icon"
                aria-hidden="true"
                focusable="false"
              />
              <span>Edit</span>
            </a>
          ) : null}
        </div>
      </div>

      {banner || routeWarning ? (
        <div className="map-banners">
          {banner ? (
            <div className="map-banner">
              <div className="map-banner-inner">{banner}</div>
            </div>
          ) : null}
          {routeWarning ? (
            <div className="map-banner map-banner--warning">
              <div className="map-banner-inner">{routeWarning}</div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div
        className={`map-sheet map-sheet--${sheetSnap} ${isDragging ? "is-dragging" : ""}`}
        ref={sheetRef}
        style={
          isMobile
            ? ({
                "--sheet-height": `${sheetHeight}px`,
              } as React.CSSProperties)
            : undefined
        }
        data-notes={hasNotes ? "true" : "false"}
        onPointerDownCapture={handleSwipeStart}
        onPointerMoveCapture={handleSwipeMove}
        onPointerUp={handleSwipeEnd}
        onPointerCancel={() => {
          swipeRef.current = null;
        }}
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
          aria-label="Selected stop"
        >
          <div className="map-sheet-grab">
            <span className="map-sheet-handle" />
          </div>
          <div className="map-sheet-header">
            <div className="map-sheet-title">
              <h2>Stop {stopPosition}</h2>
              <span
                className={`map-sheet-stop-name ${sheetSnap === "peek" ? "is-visible" : ""}`}
              >
                {selectedStop?.name || "Selected stop"}
              </span>
            </div>
            <div className="map-sheet-nav" role="group" aria-label="Stop navigation">
              <button
                type="button"
                className="map-nav-btn"
                onClick={() => selectStop(Math.max(0, selectedIndex - 1))}
                disabled={selectedIndex === 0}
                aria-label="Previous stop"
                data-no-drag
              >
                <HugeiconsIcon
                  icon={ArrowLeftIcon}
                  size={16}
                  strokeWidth={1.8}
                  aria-hidden="true"
                  focusable="false"
                />
              </button>
              <button
                type="button"
                className="map-nav-btn"
                onClick={() => selectStop(Math.min(stops.length - 1, selectedIndex + 1))}
                disabled={selectedIndex === stops.length - 1}
                aria-label="Next stop"
                data-no-drag
              >
                <HugeiconsIcon
                  icon={ArrowRightIcon}
                  size={16}
                  strokeWidth={1.8}
                  aria-hidden="true"
                  focusable="false"
                />
              </button>
              <button
                type="button"
                className="map-nav-btn map-nav-all"
                onClick={showAll}
                data-no-drag
              >
                All stops
              </button>
            </div>
          </div>
        </div>
        <div className="map-sheet-list map-stops-list" ref={listRef}>
          {plan.stops.map((stop, index) => {
            const note = normalizeNote(stop.note);
            const palette = STOP_PALETTE[index % STOP_PALETTE.length];
            return (
              <div
                key={`${stop.name}-${index}`}
                className={`map-stop ${index === selectedIndex ? "is-active" : ""}`}
                data-stop-index={index}
                style={
                  {
                    "--stop-color": palette.base,
                    "--stop-soft": palette.soft,
                  } as React.CSSProperties
                }
              >
                <button
                  type="button"
                  className="map-stop-main"
                  onClick={() => selectStop(index)}
                  aria-current={index === selectedIndex ? "true" : undefined}
                >
                  <span className="map-stop-index">{index + 1}</span>
                  <span className="map-stop-text">
                    <span className="map-stop-name">{stop.name}</span>
                    {note ? <span className="map-stop-note">{note}</span> : null}
                  </span>
                </button>
                {index === selectedIndex ? (
                  <a
                    className="map-stop-directions"
                    href={buildMapsUrl(stop)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${stop.name || "this stop"} in Maps`}
                  >
                    Open in Maps
                  </a>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
