import { locate, type Point } from './geometry.ts';
import type { Track, Zone } from './track.ts';

/** A change of speed: -1, 0 or +1 in each direction. */
export type Accel = Point;

export const ACCELS: readonly Accel[] = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => ({ x, y })));
const KEEP: readonly Accel[] = ACCELS.filter((a) => a.x === 0 && a.y === 0);

export const speedOf = (v: Point): number => Math.max(Math.abs(v.x), Math.abs(v.y));

export interface Steer {
  readonly accel: Accel;
  /** The speed of the move that this change leads to. */
  readonly vel: Point;
}

const UNKNOWN = -2;
/** For each track the zone of every grid point, looked up once and remembered because the AI keeps asking. */
const known = new WeakMap<Track, Int8Array>();

/**
 * The zone a point lies in, or null. The edge belongs to the zone, and where
 * zones overlap the last one counts, which is also the one drawn on top.
 */
export function zoneAt(track: Track, p: Point): Zone | null {
  const { zones, width, height } = track;
  if (!zones || zones.length === 0 || p.x < 0 || p.y < 0 || p.x > width || p.y > height) return null;
  let points = known.get(track);
  if (!points) known.set(track, (points = new Int8Array((width + 1) * (height + 1)).fill(UNKNOWN)));
  const index = p.y * (width + 1) + p.x;
  if (points[index] === UNKNOWN) points[index] = zones.findLastIndex((z) => locate(p.x, p.y, 1, z.area) !== 'outside');
  return zones[points[index]!] ?? null;
}

/**
 * Every way to steer a car that stands in this zone at the start of its turn.
 * This is the one place that knows what zones do. Nothing else about a move
 * matters: driving through a zone without ending a turn in it has no effect.
 *
 * Oil and gravel only ever take choices away, so neither can make a car faster.
 */
export function steerIn(zone: Zone | null, vel: Point): Steer[] {
  const push = zone?.kind === 'turbo' ? zone.push : { x: 0, y: 0 };
  // A car that stands still in oil can set off, or it would never get out.
  const accels = zone?.kind === 'oil' && speedOf(vel) > 0 ? KEEP : ACCELS;
  const ways = accels.map((accel) => ({ accel, vel: { x: vel.x + push.x + accel.x, y: vel.y + push.y + accel.y } }));
  if (zone?.kind !== 'gravel') return ways;
  // Gravel makes a car brake every turn until it crawls.
  const most = Math.max(speedOf(vel) - 1, 1);
  return ways.filter((way) => speedOf(way.vel) <= most);
}

export const steer = (track: Track, pos: Point, vel: Point): Steer[] => steerIn(zoneAt(track, pos), vel);

/** The most speed a car can gain per turn in each direction. */
export function mostGain(track: Track): Point {
  const pushes = (track.zones ?? []).flatMap((z) => (z.kind === 'turbo' ? [z.push] : []));
  return { x: pushes.some((p) => p.x !== 0) ? 2 : 1, y: pushes.some((p) => p.y !== 0) ? 2 : 1 };
}

/** What steering does in one kind of place, for all speeds up to a limit, forwards and backwards in time. */
export interface SteerTable {
  /** By speed: the speeds of the moves a car can make next. */
  readonly after: readonly (readonly Point[])[];
  /** By the speed of a move: the speeds a car can have had before it. */
  readonly before: readonly (readonly Point[])[];
}

/** Numbers all speeds up to a limit. */
export const speedIndex = (max: Point, vx: number, vy: number): number => (vy + max.y) * (2 * max.x + 1) + vx + max.x;

/** Steering tables per zone, made when first needed. Null stands for plain track. */
export function steerTables(max: Point): (zone: Zone | null) => SteerTable {
  const tables = new Map<Zone | null, SteerTable>();
  return (zone) => {
    let table = tables.get(zone);
    if (!table) {
      const after: Point[][] = [];
      const before: Point[][] = Array.from({ length: (2 * max.x + 1) * (2 * max.y + 1) }, () => []);
      for (let y = -max.y; y <= max.y; y++) {
        for (let x = -max.x; x <= max.x; x++) {
          const next = steerIn(zone, { x, y }).map((s) => s.vel);
          after.push(next);
          for (const v of next) if (Math.abs(v.x) <= max.x && Math.abs(v.y) <= max.y) before[speedIndex(max, v.x, v.y)]!.push({ x, y });
        }
      }
      tables.set(zone, (table = { after, before }));
    }
    return table;
  };
}
