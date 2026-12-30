import type { Car, RaceState } from './race.ts';
import { lapSteps, pointIndex, stepsToLine } from './route.ts';
import type { Track } from './track.ts';

export interface Standing {
  readonly player: number;
  /** 1 for the leader. Cars that are level share a place. */
  readonly place: number;
  /** How much of the race is done, from 0 to 1. */
  readonly progress: number;
}

/** Works out who is ahead. Make one per track and reuse it, since measuring the track takes a moment. */
export class Standings {
  readonly #track: Track;
  readonly #toLine: number[];
  readonly #lap: number;

  constructor(track: Track) {
    this.#track = track;
    this.#toLine = stepsToLine(track);
    this.#lap = lapSteps(track, this.#toLine);
  }

  /** All cars, the leader first. */
  of(state: RaceState): Standing[] {
    const total = this.#lap * state.config.laps;
    const cars = state.cars.map((car, player) => ({ player, past: car.finishedPast, turns: car.turns, left: this.#stepsLeft(car, state.config.laps) }));
    const compare = (a: (typeof cars)[number], b: (typeof cars)[number]): number =>
      // Cars that race each other finish in the same round, but the ghost of a saved run may be done earlier.
      a.past !== null && b.past !== null ? a.turns - b.turns || b.past - a.past
        : a.past !== null ? -1 : b.past !== null ? 1 : a.left - b.left;
    return [...cars].sort(compare).map((car) => ({
      player: car.player,
      place: 1 + cars.filter((other) => compare(other, car) < 0).length,
      progress: car.past !== null ? 1 : Math.min(Math.max(1 - car.left / total, 0), 0.99),
    }));
  }

  /** The shortest way to the finish, counted in single steps. */
  #stepsLeft(car: Car, laps: number): number {
    const toLine = this.#toLine[pointIndex(this.#track, car.pos)]!;
    // In a dead-end nook the way back is unknown, so count it as a full lap.
    return (toLine === Infinity ? this.#lap : toLine) + (laps - car.laps - 1) * this.#lap;
  }
}

/** Who has won when some cars are out. Such a car rolls on by itself and may still be the first across the line. */
export function winnersWithout(isOut: (player: number) => boolean, state: RaceState, standings: () => Standings): readonly number[] {
  if (!state.winners.some(isOut)) return state.winners;
  const left = standings().of(state).filter((s) => !isOut(s.player));
  return left.filter((s) => s.place === left[0]!.place).map((s) => s.player);
}
