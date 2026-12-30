const METRES_PER_DEGREE = 111_320;

type Point = [number, number];

/**
 * Drops points that sit within `tolerance` metres of the line without them
 * (Ramer–Douglas–Peucker). Long routes shrink several times over, and look the same.
 */
export function simplifyLine(points: Point[], tolerance = 1): Point[] {
  if (points.length < 3) return points;
  const scaleX = METRES_PER_DEGREE * Math.cos((points[0][1] * Math.PI) / 180);
  const xs = new Float64Array(points.length);
  const ys = new Float64Array(points.length);
  points.forEach(([lng, lat], i) => {
    xs[i] = lng * scaleX;
    ys[i] = lat * METRES_PER_DEGREE;
  });

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const pending = [[0, points.length - 1]];
  while (pending.length > 0) {
    const [start, end] = pending.pop()!;
    const dx = xs[end] - xs[start];
    const dy = ys[end] - ys[start];
    const lengthSquared = dx * dx + dy * dy;
    let farthest = -1;
    let farthestSquared = tolerance * tolerance;
    for (let i = start + 1; i < end; i += 1) {
      const px = xs[i] - xs[start];
      const py = ys[i] - ys[start];
      const along = lengthSquared
        ? Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSquared))
        : 0;
      const offX = px - along * dx;
      const offY = py - along * dy;
      const squared = offX * offX + offY * offY;
      if (squared > farthestSquared) {
        farthest = i;
        farthestSquared = squared;
      }
    }
    if (farthest > 0) {
      keep[farthest] = 1;
      pending.push([start, farthest], [farthest, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
