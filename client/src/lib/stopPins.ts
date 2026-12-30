import { getContrastText } from "./color";
import { getStopMarkerZIndex } from "./markerStack";

const SAME_PLACE_METERS = 10;
const MAX_NUMBERS = 4;

type Place = { lat: number; lng: number };
type PinColor = { base: string; soft: string };

function metersApart(a: Place, b: Place) {
  const metersPerDegree = 111_320;
  const north = (a.lat - b.lat) * metersPerDegree;
  const east = (a.lng - b.lng) * metersPerDegree * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(north, east);
}

/** Stop indexes grouped by place, so a route that returns somewhere gets one pin there. */
export function groupStops(stops: Place[]): number[][] {
  const groups: number[][] = [];
  stops.forEach((stop, index) => {
    const group = groups.find(
      (indexes) => metersApart(stops[indexes[0]], stop) <= SAME_PLACE_METERS,
    );
    if (group) group.push(index);
    else groups.push([index]);
  });
  return groups;
}

/** The numbers a pin has room for, always including the selected stop. */
export function getPinNumbers(indexes: number[], selectedIndex: number) {
  if (indexes.length <= MAX_NUMBERS) return { shown: indexes, hidden: 0 };
  const shown = indexes.slice(0, MAX_NUMBERS - 1);
  if (indexes.includes(selectedIndex) && !shown.includes(selectedIndex)) {
    shown[shown.length - 1] = selectedIndex;
  }
  return { shown, hidden: indexes.length - shown.length };
}

/** The stop to select when a pin is tapped: its first, then the next one with each tap. */
export function getNextInPin(indexes: number[], selectedIndex: number) {
  return indexes[(indexes.indexOf(selectedIndex) + 1) % indexes.length];
}

export function createStopPin(indexes: number[], palette: PinColor[]) {
  const wrapper = document.createElement("div");
  wrapper.className = "stop-marker-wrapper";
  const marker = document.createElement("div");
  marker.className = "stop-marker";
  marker.classList.toggle("is-group", indexes.length > 1);
  wrapper.appendChild(marker);

  const update = (selectedIndex: number) => {
    const isActive = indexes.includes(selectedIndex);
    const colorIndex = isActive ? selectedIndex : indexes[0];
    const color = palette[colorIndex % palette.length];
    marker.style.setProperty("--marker-color", color.base);
    marker.style.setProperty("--marker-ring", color.soft);
    marker.style.setProperty("--marker-text", getContrastText(color.base));
    wrapper.classList.toggle("is-active", isActive);
    marker.classList.toggle("is-active", isActive);
    wrapper.style.zIndex = getStopMarkerZIndex(indexes[0], isActive);

    const { shown, hidden } = getPinNumbers(indexes, selectedIndex);
    marker.replaceChildren(
      ...shown.map((index) => {
        const number = document.createElement("span");
        number.className = "stop-marker-number";
        number.classList.toggle("is-current", index === selectedIndex);
        number.textContent = String(index + 1);
        return number;
      }),
      ...(hidden > 0 ? [`+${hidden}`] : []),
    );
  };

  return { wrapper, update };
}
