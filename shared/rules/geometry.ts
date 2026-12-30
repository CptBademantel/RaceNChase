/**
 * Exact geometry on the grid. Everything here works on whole numbers, so a
 * move that only touches a wall is never mistaken for one that crosses it.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Polygon = readonly Point[];

export const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

const cross = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

const knownEdges = new WeakMap<Polygon, readonly (readonly [Point, Point])[]>();

/** The sides of a polygon, remembered because the AI asks for the same walls millions of times. */
export function polygonEdges(polygon: Polygon): readonly (readonly [Point, Point])[] {
  let edges = knownEdges.get(polygon);
  if (!edges) knownEdges.set(polygon, (edges = polygon.map((p, i) => [p, polygon[(i + 1) % polygon.length]!] as const)));
  return edges;
}

/**
 * Where the point (px / scale, py / scale) lies relative to a polygon. The
 * scale lets callers ask about fractional points without rounding.
 */
export function locate(px: number, py: number, scale: number, polygon: Polygon): 'inside' | 'edge' | 'outside' {
  let inside = false;
  for (const [a, b] of polygonEdges(polygon)) {
    const ay = a.y * scale;
    const by = b.y * scale;
    // An edge entirely above or below the point says nothing about it.
    if ((ay < py && by < py) || (ay > py && by > py)) continue;
    const ax = a.x * scale;
    const bx = b.x * scale;
    const side = cross(b.x - a.x, b.y - a.y, px - ax, py - ay);
    if (
      side === 0 &&
      px >= Math.min(ax, bx) && px <= Math.max(ax, bx) &&
      py >= Math.min(ay, by) && py <= Math.max(ay, by)
    ) {
      return 'edge';
    }
    if (ay > py !== by > py && side > 0 === b.y > a.y) inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}

/** A position along a move, as the fraction num / den with den > 0. */
interface Fraction {
  num: number;
  den: number;
}

/** Every place where the move from a to b meets a wall, including both ends of a shared stretch. */
function wallContacts(a: Point, b: Point, walls: readonly Polygon[]): Fraction[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const contacts: Fraction[] = [];
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y, b.y);
  for (const wall of walls) {
    for (const [p, q] of polygonEdges(wall)) {
      // Most walls are nowhere near the move.
      if ((p.x < left && q.x < left) || (p.x > right && q.x > right) || (p.y < top && q.y < top) || (p.y > bottom && q.y > bottom)) continue;
      const ex = q.x - p.x;
      const ey = q.y - p.y;
      const den = cross(dx, dy, ex, ey);
      if (den === 0) {
        if (cross(dx, dy, p.x - a.x, p.y - a.y) !== 0) continue;
        for (const end of [p, q]) {
          const along = (end.x - a.x) * dx + (end.y - a.y) * dy;
          if (along > 0 && along < lengthSquared) contacts.push({ num: along, den: lengthSquared });
        }
        continue;
      }
      const sign = Math.sign(den);
      const size = Math.abs(den);
      const alongMove = cross(p.x - a.x, p.y - a.y, ex, ey) * sign;
      const alongWall = cross(p.x - a.x, p.y - a.y, dx, dy) * sign;
      if (alongMove > 0 && alongMove < size && alongWall >= 0 && alongWall <= size) {
        contacts.push({ num: alongMove, den: size });
      }
    }
  }
  return contacts;
}

/**
 * How far along the straight move from a to b (0 to 1) the car first leaves
 * the track, or null when the whole move stays on it. Touching a wall, or
 * driving along one, counts as staying on the track.
 */
export function leavesTrackAt(a: Point, b: Point, outer: Polygon, inner: Polygon): number | null {
  const onTrack = (x: number, y: number, scale: number): boolean =>
    locate(x, y, scale, outer) !== 'outside' && locate(x, y, scale, inner) !== 'inside';

  if (!onTrack(a.x, a.y, 1)) return 0;
  if (samePoint(a, b)) return null;

  const stops = [{ num: 0, den: 1 }, ...wallContacts(a, b, [outer, inner]), { num: 1, den: 1 }];
  stops.sort((s, t) => s.num * t.den - t.num * s.den);

  // Between two neighbouring contacts the move is entirely on or entirely off
  // the track, so testing the middle of each stretch settles the whole move.
  for (let i = 0; i + 1 < stops.length; i++) {
    const s = stops[i]!;
    const t = stops[i + 1]!;
    if (s.num * t.den === t.num * s.den) continue;
    const num = s.num * t.den + t.num * s.den;
    const den = 2 * s.den * t.den;
    if (!onTrack(a.x * den + (b.x - a.x) * num, a.y * den + (b.y - a.y) * num, den)) {
      return s.num / s.den;
    }
  }
  return null;
}

/** Whether p lies exactly on the straight line from a to b, ends included. */
export function isOnSegment(p: Point, a: Point, b: Point): boolean {
  return (
    cross(b.x - a.x, b.y - a.y, p.x - a.x, p.y - a.y) === 0 &&
    p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y)
  );
}

/** Whether two straight lines share at least one point, ends included. */
export function segmentsTouch(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point): number => Math.sign(cross(q.x - p.x, q.y - p.y, r.x - p.x, r.y - p.y));
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  return isOnSegment(c, a, b) || isOnSegment(d, a, b) || isOnSegment(a, c, d) || isOnSegment(b, c, d);
}

export const isOnWall = (p: Point, wall: Polygon): boolean => polygonEdges(wall).some(([a, b]) => isOnSegment(p, a, b));
