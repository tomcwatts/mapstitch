export const ACTIVE_STOP_MARKER_Z_INDEX = 1000;

export function getStopMarkerZIndex(index: number, isActive: boolean) {
  return String(isActive ? ACTIVE_STOP_MARKER_Z_INDEX : index + 1);
}
