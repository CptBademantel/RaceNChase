import { isOnSegment, leavesTrackAt, type Point } from '../shared/rules/geometry.ts';
import type { AiLevel } from '../shared/protocol.ts';
import { ACCELS, moveOptions, speedOf, type Accel, type Car, type MoveOption, type RaceState } from '../shared/rules/race.ts';
import { lineCrossing, pastLine, type Track } from '../shared/rules/track.ts';

/** How fast each level dares to drive. Hard has no limit and takes the quickest route there is. */
const TOP_SPEED: Record<AiLevel, number> = { easy: 3, medium: 4, hard: Infinity };

/** What the search needs to know about a track, worked out once and reused every turn. */
class TrackMap {
  readonly track: Track;
  /** Fewest single steps from each point to the finish line, or Infinity off the track. */
  readonly toLine: number[];
  /** Single steps for one whole lap. */
  readonly lapSteps: number;
  readonly #clear = new Map<number, boolean>();
  readonly #stops = new Map<number, boolean>();

  constructor(track: Track) {
    this.track = track;
    const size = (track.width + 1) * (track.height + 1);
    this.toLine = new Array<number>(size).fill(Infinity);

    let edge: Point[] = [];
    const reach = (from: Point, steps: number, next: Point[]): void => {
      const i = this.index(from);
      if (this.toLine[i] !== Infinity) return;
      this.toLine[i] = steps;
      next.push(from);
    };
    const neighbours = (p: Point): Point[] =>
      ACCELS.map((a) => ({ x: p.x + a.x, y: p.y + a.y })).filter((n) => this.contains(n) && this.isClear(n, p));
    for (let x = 0; x <= track.width; x++) {
      for (let y = 0; y <= track.height; y++) {
        const p = { x, y };
        for (const from of neighbours(p)) if (lineCrossing(track, from, p) === 1) reach(from, 1, edge);
      }
    }
    for (let steps = 2; edge.length > 0; steps++) {
      const next: Point[] = [];
      for (const p of edge) {
        for (const from of neighbours(p)) if (lineCrossing(track, from, p) === 0) reach(from, steps, next);
      }
      edge = next;
    }
    const onLine = this.toLine.filter((_, i) => pastLine(track, this.#point(i)) === 0);
    this.lapSteps = Math.min(...onLine.filter((steps) => steps > 1));
  }

  index(p: Point): number {
    return p.y * (this.track.width + 1) + p.x;
  }

  contains(p: Point): boolean {
    return p.x >= 0 && p.y >= 0 && p.x <= this.track.width && p.y <= this.track.height;
  }

  isClear(a: Point, b: Point): boolean {
    if (!this.contains(b)) return false;
    const key = this.index(a) * this.toLine.length + this.index(b);
    let clear = this.#clear.get(key);
    if (clear === undefined) {
      clear = leavesTrackAt(a, b, this.track.outer, this.track.inner) === null;
      this.#clear.set(key, clear);
    }
    return clear;
  }

  /** Whether a car can brake to a crawl from here without hitting a wall. */
  canStop(pos: Point, vel: Point): boolean {
    const speed = speedOf(vel);
    if (speed <= 1) return true;
    const key = (this.index(pos) * 128 + vel.x + 64) * 128 + vel.y + 64;
    let result = this.#stops.get(key);
    if (result === undefined) {
      result = ACCELS.some((a) => {
        const next = { x: vel.x + a.x, y: vel.y + a.y };
        const to = { x: pos.x + next.x, y: pos.y + next.y };
        return speedOf(next) < speed && this.isClear(pos, to) && this.canStop(to, next);
      });
      this.#stops.set(key, result);
    }
    return result;
  }

  /** A number of turns that the rest of the race takes at the very least. */
  turnsLeft(pos: Point, speed: number, lapsLeft: number, topSpeed: number): number {
    let steps = this.toLine[this.index(pos)]! + (lapsLeft - 1) * this.lapSteps;
    let turns = 0;
    while (steps > 0) {
      speed = Math.min(speed + 1, topSpeed);
      steps -= speed;
      turns++;
    }
    return turns;
  }

  #point(i: number): Point {
    return { x: i % (this.track.width + 1), y: Math.floor(i / (this.track.width + 1)) };
  }
}

const maps = new Map<string, TrackMap>();
const MAPS_KEPT = 8;

function mapOf(track: Track): TrackMap {
  const key = JSON.stringify(track);
  let map = maps.get(key);
  if (!map) {
    if (maps.size >= MAPS_KEPT) maps.delete(maps.keys().next().value!);
    maps.set(key, (map = new TrackMap(track)));
  }
  return map;
}

interface Node {
  readonly pos: Point;
  readonly vel: Point;
  readonly laps: number;
  readonly turns: number;
  /** The choice this turn that leads here. */
  readonly first: Accel;
}

/**
 * Picks a move for the car whose turn it is: the first step of the quickest
 * route to the finish that stays under the level's top speed. Other cars only
 * matter for the step right now, since they will have moved by the next one.
 */
export function chooseMove(state: RaceState, level: AiLevel): Accel {
  const { track } = state.config;
  const car = state.cars[state.current]!;
  // Looking past the lap after this one changes nothing about the next move, but takes far longer.
  const lapsToWin = Math.min(state.config.laps, car.laps + 2);
  const options = moveOptions(state);
  const map = mapOf(track);
  const speedFor = (to: Point): number => speedOf({ x: to.x - car.pos.x, y: to.y - car.pos.y });
  // A car that is somehow above its level's limit must still be allowed to slow down.
  const topSpeed = Math.max(TOP_SPEED[level], speedOf(car.vel));

  // An A* search: nodes wait in the list for the shortest total race they could still lead to.
  const waiting: Node[][] = [];
  const seen = new Set<number>();
  const add = (node: Node): void => {
    const total = node.laps >= lapsToWin ? node.turns : node.turns + map.turnsLeft(node.pos, speedOf(node.vel), lapsToWin - node.laps, topSpeed);
    if (total !== Infinity) (waiting[total] ??= []).push(node);
  };
  const step = (pos: Point, vel: Point, laps: number, turns: number, accel: Accel, first: Accel): void => {
    const nextVel = { x: vel.x + accel.x, y: vel.y + accel.y };
    if (speedOf(nextVel) > topSpeed) return;
    const next = { x: pos.x + nextVel.x, y: pos.y + nextVel.y };
    if (!map.isClear(pos, next)) return;
    add({ pos: next, vel: nextVel, laps: laps + lineCrossing(track, pos, next), turns: turns + 1, first });
  };

  const safe = options.filter((o) => o.kind === 'safe');
  const others = state.cars.filter((c, i) => i !== state.current && c.finishedPast === null);
  const roomy = safe.filter((o) => cannotBeTrapped(map, car, o, others));
  for (const option of roomy.length > 0 ? roomy : safe) step(car.pos, car.vel, car.laps, 0, option.accel, option.accel);

  for (let total = 0; total < waiting.length; total++) {
    const list = waiting[total] ?? [];
    let best: Node | null = null;
    // The list can grow while it is being worked through.
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      if (node.laps >= lapsToWin) {
        // Among equally quick finishes the one farthest past the line wins the race.
        if (!best || pastLine(track, node.pos) > pastLine(track, best.pos)) best = node;
        continue;
      }
      const key = ((map.index(node.pos) * 128 + node.vel.x + 64) * 128 + node.vel.y + 64) * 16 + node.laps + 8;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const accel of ACCELS) step(node.pos, node.vel, node.laps, node.turns, accel, node.first);
    }
    if (best) return best.first;
  }
  return leastBad(state, speedFor);
}

/**
 * Whether the car still has a way on next turn wherever a nearby car goes in
 * between. Without this check a fast AI following another car can find its
 * only safe point taken and be forced into a wall.
 */
function cannotBeTrapped(map: TrackMap, car: Car, option: MoveOption, others: readonly Car[]): boolean {
  const { to } = option;
  const vel = { x: to.x - car.pos.x, y: to.y - car.pos.y };
  const waysOn = ACCELS
    .map((a) => ({ x: vel.x + a.x, y: vel.y + a.y }))
    .map((v) => ({ vel: v, to: { x: to.x + v.x, y: to.y + v.y } }))
    .filter((way) => map.isClear(to, way.to) && map.canStop(way.to, way.vel));
  return others.every((other) => {
    const places = other.missing > 0 ? [other.pos] : [
      other.pos,
      ...ACCELS.map((a) => ({ x: other.pos.x + other.vel.x + a.x, y: other.pos.y + other.vel.y + a.y })),
    ];
    return places.every((place) => waysOn.some((way) => !isOnSegment(place, to, way.to)));
  });
}

/** With no safe way on, crash as slowly as possible, or stay slow while boxed in. */
function leastBad(state: RaceState, speedFor: (to: Point) => number): Accel {
  const rank = { safe: 0, crash: 1, blocked: 2 };
  return moveOptions(state).reduce((a, b) => (rank[a.kind] - rank[b.kind] || speedFor(a.to) - speedFor(b.to)) <= 0 ? a : b).accel;
}
