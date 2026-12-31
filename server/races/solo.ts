import { MAX_LAPS } from '../../shared/rules/race.ts';
import type { TimeMode } from '../../shared/rules/time.ts';
import { withZones, type ZoneKind } from '../../shared/rules/track.ts';
import { UserError } from '../errors.ts';
import { bestRun } from '../runs.ts';
import type { RaceRecord, RunRecord, Store } from '../store.ts';
import type { Tracks } from '../tracks.ts';
import type { RaceBook } from './book.ts';
import { withBuilds } from './builds.ts';
import { freshClock } from './clock.ts';
import { seated, seatsFor } from './seats.ts';

const SOLO_LIFETIME = 7 * 24 * 60 * 60 * 1000;

export const ghostOf = (run: RunRecord | null, driver: string): Pick<RaceRecord, 'ghost'> => (run ? { ghost: { name: run.name, friend: run.owner !== driver, run: run.run } } : {});

/** Races of one car, alone or against a ghost. */
export class SoloRaces {
  readonly #store: Store;
  readonly #tracks: Tracks;
  readonly #book: RaceBook;

  constructor(store: Store, tracks: Tracks, book: RaceBook) {
    this.#store = store;
    this.#tracks = tracks;
    this.#book = book;
  }

  /** Starts a race of one car right away, against the best run of `rival` or against nobody. */
  async create(token: string, trackId: string, laps: number, time: TimeMode, zones: readonly ZoneKind[], name: string, rival: string | null, traits = false): Promise<RaceRecord> {
    const track = withZones(await this.#tracks.get(trackId), zones);
    if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
    const run = rival === null ? null : await bestRun(this.#store, rival, track, laps, traits);
    if (rival !== null && !run) throw new UserError('There is no best run to race against yet.');
    await this.#store.races.deleteSoloBefore(Date.now() - SOLO_LIFETIME);
    const seats = seated([], await seatsFor(this.#store, [name], token));
    const race: RaceRecord = { code: await this.#book.freeCode(), status: 'racing', track, laps, ...(traits && { cars: 'own' }), time, solo: true, ...ghostOf(run, token), seats, moves: [], updatedAt: 0 };
    return this.#book.save({ ...(await withBuilds(this.#store, race)), ...freshClock(race) });
  }
}
