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
    const cars = state.cars.map((car, player) => ({ player, past: car.finishedPast, left: this.#stepsLeft(car, state.config.laps) }));
    const compare = (a: (typeof cars)[number], b: (typeof cars)[number]): number =>
      (b.past ?? -1) - (a.past ?? -1) || (a.past === null ? a.left - b.left : 0);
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
