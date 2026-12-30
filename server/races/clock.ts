import { TIME_LIMITS, type TimeLimit } from '../../shared/rules/time.ts';
import type { Clock, RaceRecord } from '../store.ts';
import { stateOf } from './state.ts';

export const limitOf = (race: RaceRecord): TimeLimit | null => TIME_LIMITS[race.time ?? 'none'];

/** Full clocks for a new race, or nothing without a time limit. */
export function freshClock(race: RaceRecord): { clock?: Clock } {
  const limit = limitOf(race);
  return limit ? { clock: { left: race.seats.map(() => limit.start * 1000), idle: 0, expired: [] } } : {};
}

/** The clocks that tick right now. Only in memory, so whatever stops the server has to save them first. */
export class TickingClocks {
  /** When the ticking clock of each race started, by race code. */
  readonly #since = new Map<string, number>();

  has(race: RaceRecord): boolean {
    return this.#since.has(race.code);
  }

  codes(): string[] {
    return [...this.#since.keys()];
  }

  start(race: RaceRecord): void {
    this.#since.set(race.code, performance.now());
  }

  stop(race: RaceRecord): void {
    this.#since.delete(race.code);
  }

  /** The time left by seat right now. */
  left(race: RaceRecord): number[] {
    const since = this.#since.get(race.code);
    const left = [...(race.clock?.left ?? [])];
    if (since !== undefined) {
      const { current } = stateOf(race);
      left[current] = Math.max(0, left[current]! - (performance.now() - since));
    }
    return left;
  }
}
