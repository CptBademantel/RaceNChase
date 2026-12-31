import { isOnSegment, type Point } from '../shared/rules/geometry.ts';
import type { AiLevel } from '../shared/protocol.ts';
import { moveOptions, speedOf, traitsOf, type Accel, type Car, type MoveOption, type RaceConfig, type RaceState, type Traits } from '../shared/rules/race.ts';
import { pointIndex } from '../shared/rules/route.ts';
import { mostGain, steer, zoneAt, type Steer } from '../shared/rules/steering.ts';
import type { Track } from '../shared/rules/track.ts';
import { OpenGround } from './open-ground.ts';
import { perfectMove, prepareDuel, prepareTable, resultAfter, roundsOf } from './perfect.ts';

/** How fast each level dares to drive. */
const TOP_SPEED = { easy: 3, medium: 4, hard: Infinity, perfect: Infinity } as const;

/** Remembered moves per track. The limit keeps big custom tracks from filling the memory. */
const MOVES_KEPT = 500_000;
/** Cars with different traits that are remembered per track. */
const CARS_KEPT = 16;

/** What the search needs to know about a track, worked out once and reused every turn. */
class TrackMap {
  readonly track: Track;
  readonly #ground: OpenGround;
  readonly #clear = new Map<number, boolean>();
  /** By the traits of a car, written out. */
  readonly #cars = new Map<string, CarMap>();

  constructor(track: Track) {
    this.track = track;
    this.#ground = new OpenGround(track);
  }

  index(p: Point): number {
    return pointIndex(this.track, p);
  }

  contains(p: Point): boolean {
    return p.x >= 0 && p.y >= 0 && p.x <= this.track.width && p.y <= this.track.height;
  }

  isClear(a: Point, b: Point): boolean {
    if (!this.contains(b)) return false;
    const key = this.index(a) * (this.track.width + 1) * (this.track.height + 1) + this.index(b);
    let clear = this.#clear.get(key);
    if (clear === undefined) {
      clear = this.#ground.isClear(a.x, a.y, b.x - a.x, b.y - a.y);
      if (this.#clear.size >= MOVES_KEPT) this.#clear.clear();
      this.#clear.set(key, clear);
    }
    return clear;
  }

  /** The map as a car with these traits sees it. */
  forCar(traits: Traits): CarMap {
    const key = JSON.stringify(traits);
    let car = this.#cars.get(key);
    if (!car) {
      if (this.#cars.size >= CARS_KEPT) this.#cars.clear();
      this.#cars.set(key, (car = new CarMap(this, traits)));
    }
    return car;
  }
}

/** What the search needs to know about a track that depends on the car. */
class CarMap {
  readonly map: TrackMap;
  readonly #traits: Traits;
  /** The most speed the car can gain in one turn. */
  readonly gain: number;
  readonly #stops = new Map<number, boolean>();

  constructor(map: TrackMap, traits: Traits) {
    this.map = map;
    this.#traits = traits;
    const gain = mostGain(map.track, traits);
    this.gain = Math.max(gain.x, gain.y);
  }

  /** Whether oil gets hold of the car. */
  get slides(): boolean {
    return !this.#traits.grip;
  }

  steer(pos: Point, vel: Point): Steer[] {
    return steer(this.map.track, pos, vel, this.#traits);
  }

  /** Whether a car can brake to a crawl from here without hitting a wall. */
  canStop(pos: Point, vel: Point): boolean {
    const speed = speedOf(vel);
    const zone = zoneAt(this.map.track, pos);
    // Oil and turbo can carry even a slow car into a wall.
    const carried = (zone?.kind === 'oil' && this.slides) || zone?.kind === 'turbo';
    if (speed === 0 || (speed === 1 && !carried)) return true;
    const key = (this.map.index(pos) * 128 + vel.x + 64) * 128 + vel.y + 64;
    let result = this.#stops.get(key);
    if (result === undefined) {
      // Zones can lead a car around in a circle, which is no way to stop.
      this.#stops.set(key, false);
      result = this.steer(pos, vel).some(({ vel: next }) => {
        const to = { x: pos.x + next.x, y: pos.y + next.y };
        return (carried || this.#isSlower(next, vel)) && this.map.isClear(pos, to) && this.canStop(to, next);
      });
      this.#stops.set(key, result);
    }
    return result;
  }

  /** A car that cannot brake across and down at once gets slower one way after the other. */
  #isSlower(next: Point, vel: Point): boolean {
    return speedOf(next) < speedOf(vel) || (this.#traits.straightFrom !== undefined && Math.abs(next.x) + Math.abs(next.y) < Math.abs(vel.x) + Math.abs(vel.y));
  }
}

const maps = new Map<string, TrackMap>();
const MAPS_KEPT = 4;

function mapOf(track: Track): TrackMap {
  const key = JSON.stringify(track);
  let map = maps.get(key);
  if (!map) {
    if (maps.size >= MAPS_KEPT) maps.delete(maps.keys().next().value!);
    maps.set(key, (map = new TrackMap(track)));
  }
  return map;
}

/**
 * Works ahead on everything a level needs to know about a race before its
 * first move, for about this many milliseconds. Returns whether it is finished.
 */
export function prepare(config: RaceConfig, player: number, level: AiLevel, time: number): boolean {
  if (level === 'perfect') return prepareDuel(config, player, time);
  mapOf(config.track);
  return prepareTable(config, player, TOP_SPEED[level], time);
}

/**
 * Picks a move for the car whose turn it is: the first step of the quickest
 * route to the finish, as fast as the level dares. Other cars only matter for
 * the step right now, since they will have moved by the next one.
 */
export function chooseMove(state: RaceState, level: AiLevel): Accel {
  if (level === 'perfect') return perfectMove(state);
  const car = state.cars[state.current]!;
  const options = moveOptions(state);
  const trackMap = mapOf(state.config.track);
  const map = trackMap.forCar(traitsOf(state.config, state.current));
  const topSpeed = TOP_SPEED[level];
  const speedFor = (to: Point): number => speedOf({ x: to.x - car.pos.x, y: to.y - car.pos.y });
  const safe = options.filter((o) => o.kind === 'safe' && speedFor(o.to) <= topSpeed);
  const others = state.cars.flatMap((other, i) => (i === state.current || other.finishedPast !== null ? [] : [{ car: other, map: trackMap.forCar(traitsOf(state.config, i)) }]));
  if (safe.length === 0) return leastBad(state, speedFor, ({ to }) => map.canStop(to, { x: to.x - car.pos.x, y: to.y - car.pos.y }));
  const free = safe.filter((o) => cannotBeTrapped(map, car, o, others));
  const canStop = safe.filter((o) => map.canStop(o.to, { x: o.to.x - car.pos.x, y: o.to.y - car.pos.y }));
  const choices = [free, canStop].find((some) => some.length > 0) ?? safe;
  // Only the turns count, and among equally quick moves hard simply takes the last one.
  // How far past the line it ends matters for the finishing move alone. Planning for that is what perfect does better.
  const results = choices.map((o) => resultAfter(state, o.to, topSpeed)).map((result) => (result > 0 ? roundsOf(result) : result));
  const quickest = choices.filter((_, i) => results[i] === Math.min(...results));
  if (level === 'hard') return quickest.at(-1)!.accel;
  // The careful levels keep as many ways on open as they can, and give up speed for that where others could trap them.
  const careful = free.length > 0 ? quickest : choices;
  const ways = careful.map((o) => openWays(map, car, o));
  return careful[ways.lastIndexOf(Math.max(...ways))]!.accel;
}

/** How many ways on a move leaves, other cars aside. */
const openWays = (map: CarMap, car: Car, { to }: MoveOption): number =>
  waysFrom(map, to, { x: to.x - car.pos.x, y: to.y - car.pos.y }).length;

/** Another car in the race, with the map as that car sees it. */
interface Other {
  readonly car: Car;
  readonly map: CarMap;
}

/**
 * Whether the car still has a way on next turn wherever a nearby car goes in
 * between. Without this check a fast AI following another car can find its
 * only safe point taken and be forced into a wall.
 */
function cannotBeTrapped(map: CarMap, car: Car, option: MoveOption, others: readonly Other[]): boolean {
  const { to } = option;
  const vel = { x: to.x - car.pos.x, y: to.y - car.pos.y };
  const waysOn = waysFrom(map, to, vel);
  if (others.some((other) => canCutOffSlide(map, to, vel, other))) return false;
  return others.every(({ car: other, map: theirs }) => {
    const apart = Math.max(Math.abs(other.pos.x - to.x), Math.abs(other.pos.y - to.y));
    if (apart > speedOf(car.vel) + speedOf(other.vel) + map.gain + 2 * theirs.gain) return true;
    const places = other.missing > 0 ? [other.pos] : [
      other.pos,
      ...theirs.steer(other.pos, other.vel).map(({ vel }) => ({ x: other.pos.x + vel.x, y: other.pos.y + vel.y })),
    ];
    return places.every((place) => waysOn.some((way) => !isOnSegment(place, to, way.to)));
  });
}

/**
 * Whether another car can get in the way of a car that slides over oil for
 * more than one turn. The first turn is checked move by move like any other.
 */
function canCutOffSlide(map: CarMap, from: Point, vel: Point, { car: other, map: theirs }: Other): boolean {
  if (speedOf(vel) === 0 || !map.slides) return false;
  const { track } = map.map;
  let pos = { x: from.x + vel.x, y: from.y + vel.y };
  for (let turn = 2; zoneAt(track, pos)?.kind === 'oil' && zoneAt(track, from)?.kind === 'oil'; turn++) {
    const next = { x: pos.x + vel.x, y: pos.y + vel.y };
    // Everywhere the other car can be by then, walls aside.
    const change = (theirs.gain * turn * (turn + 1)) / 2;
    const meets = (['x', 'y'] as const).every((key) => {
      const middle = other.pos[key] + other.vel[key] * turn;
      return Math.max(pos[key], next[key]) >= middle - change && Math.min(pos[key], next[key]) <= middle + change;
    });
    if (meets) return true;
    pos = next;
  }
  return false;
}

/** The moves from here that still leave room to brake. */
function waysFrom(map: CarMap, pos: Point, vel: Point): { vel: Point; to: Point }[] {
  return map.steer(pos, vel)
    .map(({ vel: v }) => ({ vel: v, to: { x: pos.x + v.x, y: pos.y + v.y } }))
    .filter((way) => map.map.isClear(pos, way.to) && map.canStop(way.to, way.vel));
}

/** With no way on that is safe and slow enough, brake where there is room for it, or crash as slowly as possible, or stay slow while boxed in. */
function leastBad(state: RaceState, speedFor: (to: Point) => number, canStop: (option: MoveOption) => boolean): Accel {
  const kinds = { safe: 1, crash: 2, blocked: 3 };
  const rank = (o: MoveOption): number => (o.kind === 'safe' && canStop(o) ? 0 : kinds[o.kind]);
  return moveOptions(state).reduce((a, b) => (rank(a) - rank(b) || speedFor(a.to) - speedFor(b.to)) <= 0 ? a : b).accel;
}
