import type { Build } from '../garage.ts';
import type { Point } from './geometry.ts';
import { crashPenalty, hitPoint, type Car, type Step } from './race.ts';
import { speedOf } from './steering.ts';
import { lineCrossing, pastLine, type Track } from './track.ts';
import type { Traits } from './traits.ts';

/** The whole way of one car from the start to the finish, short enough to save and send. */
export interface Run {
  readonly start: Point;
  /** Where each move led, as x and y. A third number marks a crash, after which the car is back where it was. */
  readonly moves: readonly (readonly number[])[];
  /** What made its car drive differently. Missing when nothing did. */
  readonly traits?: Traits;
  /** The car and upgrades that these traits come from, to show them. */
  readonly build?: Build;
}

/** How good a finished run is. */
export interface RunResult {
  readonly turns: number;
  /** How far past the line it ended, which decides between equal turns as it does in a race. */
  readonly past: number;
}

/** Below zero when the first run is better. */
export const compareRuns = (a: RunResult, b: RunResult): number => a.turns - b.turns || b.past - a.past;

export function runOf(car: Car, driven: Pick<Run, 'traits' | 'build'> = {}): Run {
  return { ...driven, start: car.path[0]!.from, moves: car.path.map(({ kind, to }) => (kind === 'crash' ? [to.x, to.y, 1] : [to.x, to.y])) };
}

/** The car of a saved run as it was after some number of turns. Without a number, at the finish. */
export function ghostCar(track: Track, run: Run, turns = Infinity): Car {
  const path: Step[] = [];
  let car: Car = { pos: run.start, vel: { x: 0, y: 0 }, laps: 0, turns: 0, missing: 0, finishedPast: null, path };
  for (const [i, [x, y, crash]] of run.moves.entries()) {
    if (car.turns >= turns) break;
    const from = car.pos;
    const to = { x: x!, y: y! };
    const vel = { x: to.x - from.x, y: to.y - from.y };
    if (crash) {
      const penalty = crashPenalty(speedOf(vel), run.traits);
      const missed = Math.min(penalty, turns - car.turns - 1);
      path.push({ kind: 'crash', from, to, hit: hitPoint(track, from, to) });
      car = { ...car, vel: { x: 0, y: 0 }, turns: car.turns + 1 + missed, missing: penalty - missed };
    } else {
      path.push({ kind: 'move', from, to });
      const finishedPast = i === run.moves.length - 1 ? pastLine(track, to) : null;
      car = { ...car, pos: to, vel, laps: car.laps + lineCrossing(track, from, to), turns: car.turns + 1, missing: 0, finishedPast };
    }
  }
  return car;
}
