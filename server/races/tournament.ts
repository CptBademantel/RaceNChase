import type { TimeMode } from '../../shared/rules/time.ts';
import type { Track } from '../../shared/rules/track.ts';
import type { Races } from '../races.ts';
import type { RaceRecord, Seat } from '../store.ts';
import type { RaceBook } from './book.ts';
import { freshClock } from './clock.ts';
import { ratingObstacle } from './rating.ts';
import { withoutPremove } from './seats.ts';
import { stateOf } from './state.ts';

/** What only happens to the races of a tournament. */
export class TournamentRaces {
  readonly #races: Races;
  readonly #book: RaceBook;

  constructor(races: Races, book: RaceBook) {
    this.#races = races;
    this.#book = book;
  }

  /** Puts the players of a tournament on the grid. The race starts with `begin`. */
  async create(tournament: NonNullable<RaceRecord['tournament']>, track: Track, laps: number, time: TimeMode, rated: boolean, seats: readonly Seat[]): Promise<RaceRecord> {
    const race: RaceRecord = { code: await this.#book.freeCode(), status: 'racing', track, laps, time, seats, moves: [], tournament, waiting: true, updatedAt: 0 };
    return this.#book.save({ ...race, ...freshClock(race), rated: rated && ratingObstacle(race) === null });
  }

  /** Starts a waiting tournament race without the players for whom `isHere` says no. */
  async begin(code: string, isHere: (owner: string) => boolean): Promise<RaceRecord> {
    const { waiting, ...race } = await this.#book.get(code);
    if (!waiting || race.status !== 'racing') return race;
    const seats = race.seats.map((s) => (s.owner === null || s.out || isHere(s.owner) ? s : { ...s, out: true }));
    return this.#races.playOn({ ...race, seats });
  }

  /** Takes a player out of a tournament race. A car that has already finished keeps its place. */
  async retire(code: string, owner: string): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    if (race.status !== 'racing') return race;
    const { cars } = stateOf(race);
    const seats = race.seats.map((s, i) => (s.owner === owner && cars[i]!.finishedPast === null ? { ...withoutPremove(s), out: true } : s));
    return this.#races.playOn({ ...race, seats });
  }
}
