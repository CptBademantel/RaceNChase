import { type Point, type Polygon } from './geometry.ts';

export interface Track {
  readonly id: string;
  readonly name: string;
  /** Grid size. Points run from 0 to width and 0 to height, with y pointing down. */
  readonly width: number;
  readonly height: number;
  readonly outer: Polygon;
  readonly inner: Polygon;
  /** The start/finish line, reaching from one wall to the other. */
  readonly line: readonly [Point, Point];
  /** Which way the race crosses the line. */
  readonly forward: Point;
  /** Starting points on the line, in the order players receive them. */
  readonly starts: readonly Point[];
}

/**
 * How far past the start line a point is, measured forwards. Negative means
 * behind it, and zero means exactly on it. The unit is the same for every
 * point of a track, so two results can be compared.
 */
export function pastLine(track: Track, p: Point): number {
  const [s, e] = track.line;
  const nx = -(e.y - s.y);
  const ny = e.x - s.x;
  const orientation = Math.sign(nx * track.forward.x + ny * track.forward.y);
  return ((p.x - s.x) * nx + (p.y - s.y) * ny) * orientation || 0;
}

/**
 * +1 when the move crosses the line forwards, -1 backwards and 0 otherwise.
 * A car standing on the line counts as already past it, so landing on the
 * line completes a lap and driving off it forwards does not add another.
 */
export function lineCrossing(track: Track, a: Point, b: Point): -1 | 0 | 1 {
  const before = pastLine(track, a);
  const after = pastLine(track, b);
  if (before >= 0 === after >= 0) return 0;

  // The line's extension may cut another part of the track. Only count the
  // crossing when it happens between the two ends of the line itself.
  const [s, e] = track.line;
  const den = Math.abs(before - after);
  const num = Math.abs(before);
  const lx = e.x - s.x;
  const ly = e.y - s.y;
  const along =
    ((a.x - s.x) * den + (b.x - a.x) * num) * lx + ((a.y - s.y) * den + (b.y - a.y) * num) * ly;
  if (along < 0 || along > (lx * lx + ly * ly) * den) return 0;
  return after >= 0 ? 1 : -1;
}
