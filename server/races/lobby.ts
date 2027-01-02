import type { AiLevel, CarColor, RaceSetup, WatchMode } from '../../shared/protocol.ts';
import type { Build } from '../../shared/garage.ts';
import type { CarRules } from '../../shared/upgrades.ts';
import { MIN_PLAYERS } from '../../shared/rules/race.ts';
import type { TimeMode } from '../../shared/rules/time.ts';
import { withZones, type ZoneKind } from '../../shared/rules/track.ts';
import { accountOf } from '../accounts.ts';
import { UserError } from '../errors.ts';
import type { RaceRecord, Store } from '../store.ts';
import type { Tracks } from '../tracks.ts';
import { aiName } from './ai-names.ts';
import type { RaceBook } from './book.ts';
import { checkBuild, randomBuild, withBuilds } from './builds.ts';
import { freshClock } from './clock.ts';
import { ratingObstacle } from './rating.ts';
import { colorOf, requireHost, roomFor, seated, seatsFor } from './seats.ts';
import { canBeRated, checkLaps, setUp } from './setup.ts';

const LOBBY_LIFETIME = 24 * 60 * 60 * 1000;

/** Everything that happens to a race before it starts. */
export class Lobby {
  readonly #store: Store;
  readonly #tracks: Tracks;
  readonly #book: RaceBook;

  constructor(store: Store, tracks: Tracks, book: RaceBook) {
    this.#store = store;
    this.#tracks = tracks;
    this.#book = book;
  }

  async create(token: string, trackId: string, laps: number, time: TimeMode, zones: readonly ZoneKind[], names: readonly string[], rated = false, cars: CarRules = 'same'): Promise<RaceRecord> {
    const track = withZones(await this.#tracks.get(trackId), zones);
    checkLaps(laps);
    const old = Date.now() - LOBBY_LIFETIME;
    await this.#store.races.deleteLobbiesBefore(old);
    await this.#store.tournaments.deleteLobbiesBefore(old);
    const seats = await seatsFor(this.#store, names, token);
    const race: RaceRecord = { code: await this.#book.freeCode(), status: 'lobby', track, zones, laps, ...(cars !== 'same' && { cars }), time, rated: rated && canBeRated(token, time, cars), seats: [], moves: [], updatedAt: 0 };
    if (seats.length > roomFor(race)) throw new UserError('That is too many players for this track.');
    return this.#book.save({ ...race, seats: seated([], seats) });
  }

  async join(token: string, code: string, names: readonly string[]): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    if (race.status !== 'lobby') throw new UserError(`That race has already started.${(race.watch ?? 'everyone') === 'everyone' ? ' You can still watch it.' : ''}`);
    const account = accountOf(token);
    if (account !== null && race.seats.some((s) => s.account === account)) throw new UserError('You are already in this race.');
    const seats = await seatsFor(this.#store, names, token);
    const room = roomFor(race);
    if (seats.length > room) {
      throw new UserError(room === 0 ? 'That race is full.' : `There is room for ${room} more ${room === 1 ? 'player' : 'players'}.`);
    }
    return this.#book.save({ ...race, seats: seated(race.seats, seats) });
  }

  /** Gives up this device's seats before the start. Returns null when nobody is left and the race is gone. */
  async leave(token: string, code: string): Promise<RaceRecord | null> {
    const race = await this.#book.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    const seats = race.seats.filter((s) => s.owner !== token);
    if (seats.some((s) => s.owner !== null)) return this.#book.save({ ...race, seats });
    await this.#store.races.delete(race.code);
    return null;
  }

  async addAi(token: string, code: string, level: AiLevel): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (roomFor(race) === 0) throw new UserError('That race is full.');
    return this.#book.save({ ...race, seats: seated(race.seats, [{ name: aiName(race.seats), owner: null, ai: level, ...(race.cars && { build: randomBuild() }) }]) });
  }

  async removeAi(token: string, code: string, seat: number): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (!race.seats[seat]?.ai) throw new UserError('That AI car is already gone.');
    return this.#book.save({ ...race, seats: race.seats.filter((_, i) => i !== seat) });
  }

  /** An AI car gives up its color and takes the player's old one. Between people the first to pick keeps it. */
  async setColor(token: string, code: string, seat: number, color: CarColor): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats[seat]?.owner !== token) throw new UserError('That is not your car.');
    const old = colorOf(race.seats, seat);
    const holder = race.seats.findIndex((_, i) => i !== seat && colorOf(race.seats, i) === color);
    if (holder >= 0 && !race.seats[holder]!.ai) throw new UserError(`${race.seats[holder]!.name} already has that color.`);
    return this.#book.save({ ...race, seats: race.seats.map((s, i) => (i === seat ? { ...s, color } : i === holder ? { ...s, color: old } : s)) });
  }

  /** Puts a car together for this race alone, when everyone can take any car. */
  async setBuild(token: string, code: string, seat: number, build: Build): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats[seat]?.owner !== token) throw new UserError('That is not your car.');
    if (race.cars !== 'all') throw new UserError('In this race everyone drives the car from their garage.');
    checkBuild(build, null);
    return this.#book.save({ ...race, seats: race.seats.map((s, i) => (i === seat ? { ...s, build } : s)) });
  }

  async setWatch(token: string, code: string, watch: WatchMode): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    return this.#book.save({ ...race, watch });
  }

  setUp(token: string, code: string, setup: RaceSetup): Promise<RaceRecord> {
    return setUp(this.#book, this.#tracks, token, code, setup);
  }

  async start(token: string, code: string): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats.length < MIN_PLAYERS) throw new UserError(`A race needs at least ${MIN_PLAYERS} players.`);
    return this.#book.save({ ...(await withBuilds(this.#store, race)), ...freshClock(race), rated: race.rated === true && ratingObstacle(race) === null, status: 'racing' });
  }
}
