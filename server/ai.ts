import { isOnSegment, type Point } from '../shared/rules/geometry.ts';
import type { AiLevel } from '../shared/protocol.ts';
import { moveOptions, speedOf, type Accel, type Car, type MoveOption, type RaceConfig, type RaceState } from '../shared/rules/race.ts';
import { lapSteps, pointIndex, stepsToLine } from '../shared/rules/route.ts';
import { mostGain, steer, zoneAt } from '../shared/rules/steering.ts';
import { lineCrossing, pastLine, type Track } from '../shared/rules/track.ts';
import { OpenGround } from './open-ground.ts';
import { perfectMove, prepareTable, resultAfter, roundsOf } from './perfect.ts';

/** How fast each level dares to drive. */
const TOP_SPEED = { easy: 3, medium: 4, hard: Infinity } as const;

/** Remembered moves per track. The limit keeps big custom tracks from filling the memory. */
const MOVES_KEPT = 500_000;

/** What the search needs to know about a track, worked out once and reused every turn. */
class TrackMap {
  readonly track: Track;
  /** Fewest single steps from each point to the finish line, or Infinity off the track. */
  readonly toLine: number[];
  /** Single steps for one whole lap. */
  readonly lapSteps: number;
  readonly #ground: OpenGround;
  /** The most speed a car can gain in one turn. */
  readonly gain: number;
  readonly #clear = new Map<number, boolean>();
  readonly #stops = new Map<number, boolean>();

  constructor(track: Track) {
    this.track = track;
    this.toLine = stepsToLine(track);
    this.lapSteps = lapSteps(track, this.toLine);
    this.#ground = new OpenGround(track);
    const gain = mostGain(track);
    this.gain = Math.max(gain.x, gain.y);
  }

  index(p: Point): number {
    return pointIndex(this.track, p);
  }

  contains(p: Point): boolean {
    return p.x >= 0 && p.y >= 0 && p.x <= this.track.width && p.y <= this.track.height;
  }

  isClear(a: Point, b: Point): boolean {
    if (!this.contains(b)) return false;
    const key = this.index(a) * this.toLine.length + this.index(b);
    let clear = this.#clear.get(key);
    if (clear === undefined) {
      clear = this.#ground.isClear(a.x, a.y, b.x - a.x, b.y - a.y);
      if (this.#clear.size >= MOVES_KEPT) this.#clear.clear();
      this.#clear.set(key, clear);
    }
    return clear;
  }

  /** Whether a car can brake to a crawl from here without hitting a wall. */
  canStop(pos: Point, vel: Point): boolean {
    const speed = speedOf(vel);
    const zone = zoneAt(this.track, pos);
    // Oil and turbo can carry even a slow car into a wall.
    const carried = zone?.kind === 'oil' || zone?.kind === 'turbo';
    if (speed === 0 || (speed === 1 && !carried)) return true;
    const key = (this.index(pos) * 128 + vel.x + 64) * 128 + vel.y + 64;
    let result = this.#stops.get(key);
    if (result === undefined) {
      // Zones can lead a car around in a circle, which is no way to stop.
      this.#stops.set(key, false);
      result = steer(this.track, pos, vel).some(({ vel: next }) => {
        const to = { x: pos.x + next.x, y: pos.y + next.y };
        return (carried || speedOf(next) < speed) && this.isClear(pos, to) && this.canStop(to, next);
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
      speed = Math.min(speed + this.gain, topSpeed);
      steps -= speed;
      turns++;
    }
    return turns;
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
export function prepare(config: RaceConfig, level: AiLevel, time: number): boolean {
  if (level !== 'perfect') mapOf(config.track);
  return level === 'easy' || level === 'medium' || prepareTable(config, time);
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
 * route to the finish. Easy and medium stay under a top speed and search for
 * theirs, hard has no limit and reads it from the table of perfect. Other cars only
 * matter for the step right now, since they will have moved by the next one.
 */
export function chooseMove(state: RaceState, level: AiLevel): Accel {
  if (level === 'perfect') return perfectMove(state);
  const { track } = state.config;
  const car = state.cars[state.current]!;
  // Looking past the lap after this one changes nothing about the next move, but takes far longer.
  const lapsToWin = Math.min(state.config.laps, car.laps + 2);
  const options = moveOptions(state);
  const map = mapOf(track);
  const speedFor = (to: Point): number => speedOf({ x: to.x - car.pos.x, y: to.y - car.pos.y });
  // A car that is somehow above its level's limit must still be allowed to slow down.
  const topSpeed = Math.max(TOP_SPEED[level], speedOf(car.vel));
  const safe = options.filter((o) => o.kind === 'safe' && speedFor(o.to) <= topSpeed);
  const others = state.cars.filter((c, i) => i !== state.current && c.finishedPast === null);
  if (safe.length === 0) return leastBad(state, speedFor);
  const free = safe.filter((o) => cannotBeTrapped(map, car, o, others));
  const canStop = safe.filter((o) => map.canStop(o.to, { x: o.to.x - car.pos.x, y: o.to.y - car.pos.y }));
  const choices = [free, canStop].find((some) => some.length > 0) ?? safe;
  if (level === 'hard') {
    // Only the turns count, and among equally quick moves it simply takes the last one.
    // How far past the line it ends matters for the finishing move alone. Planning for that is what perfect does better.
    const results = choices.map((o) => resultAfter(state, o.to)).map((result) => (result > 0 ? roundsOf(result) : result));
    return choices[results.lastIndexOf(Math.min(...results))]!.accel;
  }

  // An A* search: nodes wait in the list for the shortest total race they could still lead to.
  const waiting: Node[][] = [];
  /** The fewest turns that reached each position, speed and lap so far. */
  const reached = new Map<number, number>();
  const keyOf = (node: Node): number => ((map.index(node.pos) * 128 + node.vel.x + 64) * 128 + node.vel.y + 64) * 16 + node.laps + 8;
  const add = (node: Node): void => {
    if (node.laps < lapsToWin) {
      const key = keyOf(node);
      if (node.turns >= (reached.get(key) ?? Infinity)) return;
      reached.set(key, node.turns);
    }
    const total = node.laps >= lapsToWin ? node.turns : node.turns + map.turnsLeft(node.pos, speedOf(node.vel), lapsToWin - node.laps, topSpeed);
    if (total !== Infinity) (waiting[total] ??= []).push(node);
  };
  const step = (pos: Point, nextVel: Point, laps: number, turns: number, first: Accel): void => {
    if (speedOf(nextVel) > topSpeed) return;
    const next = { x: pos.x + nextVel.x, y: pos.y + nextVel.y };
    if (!map.isClear(pos, next)) return;
    add({ pos: next, vel: nextVel, laps: laps + lineCrossing(track, pos, next), turns: turns + 1, first });
  };

  for (const option of choices) step(car.pos, { x: option.to.x - car.pos.x, y: option.to.y - car.pos.y }, car.laps, 0, option.accel);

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
      // A quicker way to the same spot turned up while this one was waiting.
      if (node.turns > reached.get(keyOf(node))!) continue;
      for (const { vel } of steer(track, node.pos, node.vel)) step(node.pos, vel, node.laps, node.turns, node.first);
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
  const waysOn = waysFrom(map, to, vel);
  if (others.some((other) => canCutOffSlide(map, to, vel, other))) return false;
  return others.every((other) => {
    const apart = Math.max(Math.abs(other.pos.x - to.x), Math.abs(other.pos.y - to.y));
    if (apart > speedOf(car.vel) + speedOf(other.vel) + 3 * map.gain) return true;
    const places = other.missing > 0 ? [other.pos] : [
      other.pos,
      ...steer(map.track, other.pos, other.vel).map(({ vel }) => ({ x: other.pos.x + vel.x, y: other.pos.y + vel.y })),
    ];
    return places.every((place) => waysOn.some((way) => !isOnSegment(place, to, way.to)));
  });
}

/**
 * Whether another car can get in the way of a car that slides over oil for
 * more than one turn. The first turn is checked move by move like any other.
 */
function canCutOffSlide(map: TrackMap, from: Point, vel: Point, other: Car): boolean {
  if (speedOf(vel) === 0) return false;
  let pos = { x: from.x + vel.x, y: from.y + vel.y };
  for (let turn = 2; zoneAt(map.track, pos)?.kind === 'oil' && zoneAt(map.track, from)?.kind === 'oil'; turn++) {
    const next = { x: pos.x + vel.x, y: pos.y + vel.y };
    // Everywhere the other car can be by then, walls aside.
    const change = (map.gain * turn * (turn + 1)) / 2;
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
function waysFrom(map: TrackMap, pos: Point, vel: Point): { vel: Point; to: Point }[] {
  return steer(map.track, pos, vel)
    .map(({ vel: v }) => ({ vel: v, to: { x: pos.x + v.x, y: pos.y + v.y } }))
    .filter((way) => map.isClear(pos, way.to) && map.canStop(way.to, way.vel));
}

/** With no safe way on, crash as slowly as possible, or stay slow while boxed in. */
function leastBad(state: RaceState, speedFor: (to: Point) => number): Accel {
  const rank = { safe: 0, crash: 1, blocked: 2 };
  return moveOptions(state).reduce((a, b) => (rank[a.kind] - rank[b.kind] || speedFor(a.to) - speedFor(b.to)) <= 0 ? a : b).accel;
}
