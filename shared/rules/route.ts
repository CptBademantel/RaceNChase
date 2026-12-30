import { isOnSegment, leavesTrackAt, type Point } from './geometry.ts';
import { speedIndex, speedOf, steerTables, zoneAt } from './steering.ts';
import { lineCrossing, type Track } from './track.ts';

const NEIGHBOURS: readonly Point[] = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => ({ x, y }))).filter((n) => n.x !== 0 || n.y !== 0);

export const pointIndex = (track: Track, p: Point): number => p.y * (track.width + 1) + p.x;

/**
 * For every grid point, by `pointIndex`, the fewest single steps that take a
 * car forwards over the line, or Infinity when it cannot get there. A car can
 * always drive one step at a time, so a finite number means a real route.
 */
export function stepsToLine(track: Track): number[] {
  const { width, height, outer, inner } = track;
  const steps = new Array<number>((width + 1) * (height + 1)).fill(Infinity);
  /** Points one clear step before p, with the way that step crosses the line. */
  const before = (p: Point): { from: Point; crossing: -1 | 0 | 1 }[] =>
    NEIGHBOURS.map((n) => ({ x: p.x + n.x, y: p.y + n.y }))
      .filter((n) => n.x >= 0 && n.y >= 0 && n.x <= width && n.y <= height && leavesTrackAt(n, p, outer, inner) === null)
      .map((from) => ({ from, crossing: lineCrossing(track, from, p) }));

  let edge: Point[] = [];
  const reach = (from: Point, count: number, next: Point[]): void => {
    if (steps[pointIndex(track, from)] !== Infinity) return;
    steps[pointIndex(track, from)] = count;
    next.push(from);
  };
  // The last step always ends close to the line, so only look there.
  const [s, e] = track.line;
  for (let x = Math.max(0, Math.min(s.x, e.x) - 1); x <= Math.min(width, Math.max(s.x, e.x) + 1); x++) {
    for (let y = Math.max(0, Math.min(s.y, e.y) - 1); y <= Math.min(height, Math.max(s.y, e.y) + 1); y++) {
      for (const { from, crossing } of before({ x, y })) if (crossing === 1) reach(from, 1, edge);
    }
  }
  for (let count = 2; edge.length > 0; count++) {
    const next: Point[] = [];
    for (const p of edge) for (const { from, crossing } of before(p)) if (crossing === 0) reach(from, count, next);
    edge = next;
  }
  return steps;
}

/** The fewest single steps for one whole lap, given the result of `stepsToLine`. */
export function lapSteps(track: Track, steps: readonly number[]): number {
  // Only points between the walls count: the line's extension can cut the far side of the track.
  const onLine = steps.filter((_, i) => isOnSegment({ x: i % (track.width + 1), y: Math.floor(i / (track.width + 1)) }, ...track.line));
  return Math.min(...onLine.filter((count) => count > 1));
}

const SLOW = { x: 2, y: 2 };
const SLOW_SPEEDS: readonly Point[] = [-2, -1, 0, 1, 2].flatMap((y) => [-2, -1, 0, 1, 2].map((x) => ({ x, y })));

/**
 * Whether oil or turbos can keep a car from ever reaching the line again.
 * It tries to get home from a standstill on every point that has a route,
 * at a crawl and with crashes allowed, since every car can end up like that.
 * Pass the same map again for the same walls, so that moves are only measured once.
 */
export function canGetStuck(track: Track, steps: readonly number[], known: Map<number, boolean>): boolean {
  const { width, outer, inner } = track;
  const tables = steerTables(SLOW);
  const points = steps.flatMap((count, i) => (count === Infinity ? [] : [{ x: i % (width + 1), y: Math.floor(i / (width + 1)) }]));
  const hasRoute = (p: Point): boolean => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= track.height && steps[pointIndex(track, p)] !== Infinity;
  const isClear = (from: Point, vel: Point): boolean => {
    const key = pointIndex(track, from) * SLOW_SPEEDS.length + speedIndex(SLOW, vel.x, vel.y);
    let clear = known.get(key);
    if (clear === undefined) known.set(key, (clear = leavesTrackAt(from, { x: from.x + vel.x, y: from.y + vel.y }, outer, inner) === null));
    return clear;
  };
  /** Ways to stand somewhere, with the move that led there, from which a car gets home. */
  const home = new Uint8Array(steps.length * SLOW_SPEEDS.length);
  const waiting: { at: Point; vel: Point }[] = [];
  const mark = (at: Point, vel: Point): void => {
    const state = pointIndex(track, at) * SLOW_SPEEDS.length + speedIndex(SLOW, vel.x, vel.y);
    if (home[state]) return;
    home[state] = 1;
    waiting.push({ at, vel });
  };
  /** Marks everything that can make this move, if it stays on the track and crosses the line this way. */
  const markBefore = (to: Point, vel: Point, crossing: 0 | 1): void => {
    const from = { x: to.x - vel.x, y: to.y - vel.y };
    if (!hasRoute(from) || lineCrossing(track, from, to) !== crossing || !isClear(from, vel)) return;
    for (const before of tables(zoneAt(track, from)).before[speedIndex(SLOW, vel.x, vel.y)]!) mark(from, before);
  };
  for (const p of points) for (const vel of SLOW_SPEEDS) markBefore(p, vel, 1);
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { at, vel } = next;
    markBefore(at, vel, 0);
    if (speedOf(vel) > 0) continue;
    // A car that stands here may have crashed here.
    const { after } = tables(zoneAt(track, at));
    for (const before of SLOW_SPEEDS) {
      const crashes = after[speedIndex(SLOW, before.x, before.y)]!.some((v) => (speedOf(v) <= 2 ? !isClear(at, v) : leavesTrackAt(at, { x: at.x + v.x, y: at.y + v.y }, outer, inner) !== null));
      if (crashes) mark(at, before);
    }
  }
  return points.some((p) => !home[pointIndex(track, p) * SLOW_SPEEDS.length + speedIndex(SLOW, 0, 0)]);
}
