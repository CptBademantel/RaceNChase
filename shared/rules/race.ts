import { isOnSegment, leavesTrackAt, samePoint, type Point } from './geometry.ts';
import { speedOf, steer, type Accel } from './steering.ts';
import { lineCrossing, pastLine, type Track } from './track.ts';
import { crashPenalty, NO_TRAITS, type Traits } from './traits.ts';

/** For a race with others. Racing against a saved run takes only one. */
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const MAX_LAPS = 5;

export interface RaceConfig {
  readonly track: Track;
  readonly laps: number;
  readonly players: number;
  /** The starting point of the first car, counted from 0. Only somebody who drives alone can have another one than 0. */
  readonly firstStart?: number;
  /** What makes each car drive differently, by player. Missing when they all drive the same. */
  readonly traits?: readonly Traits[];
}

export const traitsOf = (config: RaceConfig, player: number): Traits => config.traits?.[player] ?? NO_TRAITS;

export { ACCELS, speedOf, type Accel } from './steering.ts';
export { crashPenalty, type Traits } from './traits.ts';

export type OptionKind = 'safe' | 'crash' | 'blocked';

export interface MoveOption {
  readonly accel: Accel;
  readonly to: Point;
  readonly kind: OptionKind;
}

export interface Step {
  readonly kind: 'move' | 'crash';
  readonly from: Point;
  /** Where the car was heading. After a crash it is back at `from`. */
  readonly to: Point;
  /** For a crash, the place where the car hit the wall. */
  readonly hit?: Point;
}

export interface Car {
  readonly pos: Point;
  readonly vel: Point;
  /** Forward line crossings minus backward ones. */
  readonly laps: number;
  readonly turns: number;
  /** Turns this car still has to miss after a crash. */
  readonly missing: number;
  /** How far past the line the car ended its finishing move, or null while racing. */
  readonly finishedPast: number | null;
  readonly path: readonly Step[];
}

export type RaceEvent =
  | { readonly type: 'crash'; readonly player: number; readonly speed: number; readonly missing: number }
  | { readonly type: 'missed'; readonly player: number; readonly left: number }
  | { readonly type: 'lap'; readonly player: number; readonly laps: number }
  | { readonly type: 'finish'; readonly player: number };

export interface RaceState {
  readonly config: RaceConfig;
  readonly cars: readonly Car[];
  readonly current: number;
  readonly round: number;
  /** Empty until the race is over. More than one entry is a draw. */
  readonly winners: readonly number[];
  /** What happened between the previous choice and this one. */
  readonly events: readonly RaceEvent[];
}

/** Where a move into a wall ends. A car that crashes into others stays where it is. */
export function hitPoint(track: Track, from: Point, to: Point): Point {
  const at = leavesTrackAt(from, to, track.outer, track.inner) ?? 0;
  return { x: from.x + (to.x - from.x) * at, y: from.y + (to.y - from.y) * at };
}

export const isOver = (state: RaceState): boolean => state.winners.length > 0;

export function startRace(config: RaceConfig): RaceState {
  const { players, laps, track, firstStart = 0 } = config;
  if (!Number.isInteger(players) || players < 1 || players > Math.min(MAX_PLAYERS, track.starts.length - firstStart)) {
    throw new Error(`Unsupported number of players: ${players}`);
  }
  if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new Error(`Unsupported number of laps: ${laps}`);
  return {
    config,
    cars: track.starts.slice(firstStart, firstStart + players).map((pos) => ({
      pos,
      vel: { x: 0, y: 0 },
      laps: 0,
      turns: 0,
      missing: 0,
      finishedPast: null,
      path: [],
    })),
    current: 0,
    round: 1,
    winners: [],
    events: [],
  };
}

/**
 * Every way to go on for a car: nine, fewer on oil and gravel, and others for a car with traits. This is the one place that knows what a wall
 * and other cars do to a move. The AI brings its own way to look for walls, since it has already measured them.
 */
export function waysOn(track: Track, pos: Point, vel: Point, others: readonly Point[], hitsWall: (to: Point, vel: Point) => boolean, traits?: Traits): MoveOption[] {
  const options = steer(track, pos, vel, traits).map(({ accel, vel: next }): MoveOption => {
    const to = { x: pos.x + next.x, y: pos.y + next.y };
    return { accel, to, kind: hitsWall(to, next) ? 'crash' : others.some((o) => isOnSegment(o, pos, to)) ? 'blocked' : 'safe' };
  });
  // Fully boxed in by other cars: the car runs into them, so the race cannot get stuck.
  return options.every((o) => o.kind === 'blocked') ? options.map((o) => ({ ...o, kind: 'crash' })) : options;
}

/** The destinations of a car as things stand now. Without a player, of the car whose turn it is. */
export function moveOptions(state: RaceState, player = state.current): MoveOption[] {
  if (isOver(state)) return [];
  const { track } = state.config;
  const { pos, vel } = state.cars[player]!;
  // A car that has finished has left the track and blocks nobody.
  const others = state.cars.filter((c, i) => i !== player && c.finishedPast === null).map((c) => c.pos);
  return waysOn(track, pos, vel, others, (to) => leavesTrackAt(pos, to, track.outer, track.inner) !== null, traitsOf(state.config, player));
}

/** Whether a car that is not up now will get another turn, as far as anyone can tell. */
export function movesLater(state: RaceState, player: number): boolean {
  const car = state.cars[player]!;
  if (isOver(state) || player === state.current || car.finishedPast !== null) return false;
  const lastRound = state.cars.some((c) => c.finishedPast !== null);
  return !lastRound || (player > state.current && car.missing === 0);
}

/** What the current car does when nobody steers: it keeps its speed, or slows down when another car or gravel rules that out. */
export function rollOn(state: RaceState): Accel {
  const { pos } = state.cars[state.current]!;
  const speed = ({ to }: MoveOption): number => speedOf({ x: to.x - pos.x, y: to.y - pos.y });
  const free = moveOptions(state).filter((o) => o.kind !== 'blocked');
  const straight = free.find((o) => o.accel.x === 0 && o.accel.y === 0);
  const slowest = free.filter((o) => o.kind === 'safe').sort((a, b) => speed(a) - speed(b))[0];
  return (straight ?? slowest ?? free[0]!).accel;
}

/** Plays one choice for the current car and moves on to the next player who can choose. */
export function playMove(state: RaceState, accel: Accel): RaceState {
  const option = moveOptions(state).find((o) => samePoint(o.accel, accel));
  if (!option || option.kind === 'blocked') throw new Error('That move is not available');

  const { track, laps: lapsToWin } = state.config;
  const player = state.current;
  const car = state.cars[player]!;
  const { to } = option;
  const vel = { x: to.x - car.pos.x, y: to.y - car.pos.y };
  const cars = [...state.cars];
  const events: RaceEvent[] = [];

  if (option.kind === 'crash') {
    const speed = speedOf(vel);
    const missing = crashPenalty(speed, traitsOf(state.config, player));
    cars[player] = {
      ...car,
      vel: { x: 0, y: 0 },
      turns: car.turns + 1,
      missing,
      path: [...car.path, { kind: 'crash', from: car.pos, to, hit: hitPoint(track, car.pos, to) }],
    };
    events.push({ type: 'crash', player, speed, missing });
  } else {
    const crossing = lineCrossing(track, car.pos, to);
    const laps = car.laps + crossing;
    const finished = laps >= lapsToWin;
    cars[player] = {
      ...car,
      pos: to,
      vel,
      laps,
      turns: car.turns + 1,
      finishedPast: finished ? pastLine(track, to) : null,
      path: [...car.path, { kind: 'move', from: car.pos, to }],
    };
    if (finished) events.push({ type: 'finish', player });
    else if (crossing > 0 && laps > 0) events.push({ type: 'lap', player, laps });
  }

  let current = player;
  let round = state.round;
  for (;;) {
    current++;
    if (current === cars.length) {
      const best = Math.max(...cars.map((c) => c.finishedPast ?? -1));
      if (best >= 0) {
        const winners = cars.flatMap((c, i) => (c.finishedPast === best ? [i] : []));
        return { ...state, cars, current: player, round, winners, events };
      }
      current = 0;
      round++;
    }
    const next = cars[current]!;
    if (next.missing === 0) break;
    cars[current] = { ...next, missing: next.missing - 1, turns: next.turns + 1 };
    events.push({ type: 'missed', player: current, left: next.missing - 1 });
  }
  return { ...state, cars, current, round, events };
}

/** Rebuilds a race from its list of choices. Undo and saved races both use this. */
export function replay(config: RaceConfig, moves: readonly Accel[]): RaceState {
  return moves.reduce(playMove, startRace(config));
}
