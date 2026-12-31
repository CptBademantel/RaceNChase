import { locate, type Point } from './geometry.ts';
import type { Track, Zone } from './track.ts';
import { NO_TRAITS, STRONG_FROM, type Traits } from './traits.ts';

/** A change of speed: -1, 0 or +1 in each direction. Some cars can also brake by two in one of them. */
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
 * The traits of a car come on top, and always leave it at least one way on.
 */
export function steerIn(zone: Zone | null, vel: Point, traits: Traits = NO_TRAITS): Steer[] {
  const speed = speedOf(vel);
  const slows = traits.grip ? null : zone?.kind;
  const strength = traits.strongTurbo && speed >= STRONG_FROM ? 2 : 1;
  const push = zone?.kind === 'turbo' ? { x: zone.push.x * strength, y: zone.push.y * strength } : { x: 0, y: 0 };
  // A car that stands still in oil can set off, or it would never get out.
  const accels = slows === 'oil' && speed > 0 ? KEEP : speed >= (traits.brakeFrom ?? Infinity) ? [...ACCELS, ...hardBrakes(vel)] : ACCELS;
  let ways = accels.map((accel) => ({ accel, vel: { x: vel.x + push.x + accel.x, y: vel.y + push.y + accel.y } }));
  if (slows === 'gravel') {
    // Gravel makes a car brake every turn until it crawls.
    const most = Math.max(speed - 1, 1);
    ways = ways.filter((way) => speedOf(way.vel) <= most);
  }
  if (speed >= (traits.straightFrom ?? Infinity)) {
    const straight = ways.filter(({ accel }) => accel.x === 0 || accel.y === 0);
    // A car that slides diagonally into gravel can only get slower by braking both ways.
    if (straight.length > 0) ways = straight;
  }
  if (traits.topSpeed !== undefined) {
    const most = Math.max(traits.topSpeed, Math.min(...ways.map((way) => speedOf(way.vel))));
    ways = ways.filter((way) => speedOf(way.vel) <= most);
  }
  return ways;
}

/** The ways to brake by two squares without going backwards. */
const hardBrakes = (vel: Point): Accel[] => [
  ...(Math.abs(vel.x) >= 2 ? [{ x: -2 * Math.sign(vel.x), y: 0 }] : []),
  ...(Math.abs(vel.y) >= 2 ? [{ x: 0, y: -2 * Math.sign(vel.y) }] : []),
];

export const steer = (track: Track, pos: Point, vel: Point, traits?: Traits): Steer[] => steerIn(zoneAt(track, pos), vel, traits);

/** The most speed a car can gain per turn in each direction. */
export function mostGain(track: Track, { strongTurbo }: Traits = NO_TRAITS): Point {
  const pushes = (track.zones ?? []).flatMap((z) => (z.kind === 'turbo' ? [z.push] : []));
  const pushed = strongTurbo ? 3 : 2;
  return { x: pushes.some((p) => p.x !== 0) ? pushed : 1, y: pushes.some((p) => p.y !== 0) ? pushed : 1 };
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
export function steerTables(max: Point, traits?: Traits): (zone: Zone | null) => SteerTable {
  const tables = new Map<Zone | null, SteerTable>();
  return (zone) => {
    let table = tables.get(zone);
    if (!table) {
      const after: Point[][] = [];
      const before: Point[][] = Array.from({ length: (2 * max.x + 1) * (2 * max.y + 1) }, () => []);
      for (let y = -max.y; y <= max.y; y++) {
        for (let x = -max.x; x <= max.x; x++) {
          const next = steerIn(zone, { x, y }, traits).map((s) => s.vel);
          after.push(next);
          for (const v of next) if (Math.abs(v.x) <= max.x && Math.abs(v.y) <= max.y) before[speedIndex(max, v.x, v.y)]!.push({ x, y });
        }
      }
      tables.set(zone, (table = { after, before }));
    }
    return table;
  };
}
