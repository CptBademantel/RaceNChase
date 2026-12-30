import { randomInt } from 'node:crypto';
import { CAR_COLORS, MAX_NAME_LENGTH, type AiLevel, type CarColor, type InviteView, type RaceSummary, type RaceView, type WatchMode } from '../shared/protocol.ts';
import {
  isOver, MAX_LAPS, MAX_PLAYERS, MIN_PLAYERS, moveOptions, movesLater, playMove, replay, rollOn, startRace,
  type Accel, type RaceConfig, type RaceState,
} from '../shared/rules/race.ts';
import { rateRace, type RatedMode, type Rating } from '../shared/rules/rating.ts';
import { samePoint } from '../shared/rules/geometry.ts';
import { Standings } from '../shared/rules/standings.ts';
import { MISSED_TURNS_ALLOWED } from '../shared/rules/tournament.ts';
import { TIME_LIMITS, type TimeLimit, type TimeMode } from '../shared/rules/time.ts';
import { withZones, type Track, type ZoneKind } from '../shared/rules/track.ts';
import { accountOf } from './accounts.ts';
import { UserError } from './errors.ts';
import { bestRun, saveBestRuns } from './runs.ts';
import type { Clock, RaceRecord, RunRecord, Seat, Store } from './store.ts';
import type { Tracks } from './tracks.ts';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LISTED_RACES = 30;
const LOBBY_LIFETIME = 24 * 60 * 60 * 1000;
const SOLO_LIFETIME = 7 * LOBBY_LIFETIME;

/** After this many rounds in which every person ran out of time, the clock waits for someone to come back. */
const IDLE_ROUNDS = 3;

const roomFor = (race: RaceRecord): number => Math.min(MAX_PLAYERS, race.track.starts.length) - race.seats.length;

/** Whoever races a ghost starts from the same point, since that can be worth a turn. */
function firstStartOf({ ghost, track }: RaceRecord): number {
  return ghost ? Math.max(track.starts.findIndex((p) => samePoint(p, ghost.run.start)), 0) : 0;
}

const configOf = (race: RaceRecord): RaceConfig => ({
  track: race.track,
  laps: race.laps,
  players: race.seats.length,
  firstStart: firstStartOf(race),
});

function stateOf(race: RaceRecord): RaceState {
  const state = replay(configOf(race), race.moves);
  return race.walkover ? { ...state, winners: race.walkover } : state;
}

/**
 * The last move made by a person: who made it, and its place in the list.
 * Players miss turns, so the race has to be replayed to know whose move is whose.
 */
function lastHumanMove(race: RaceRecord): { owner: string; index: number } | null {
  let state = startRace(configOf(race));
  let last: { owner: string; index: number } | null = null;
  race.moves.forEach((accel, index) => {
    const owner = race.seats[state.current]!.owner;
    if (owner !== null) last = { owner, index };
    state = playMove(state, accel);
  });
  return last;
}

/** The host is the first person in the race. */
const hostOf = (race: RaceRecord): string | null => race.seats.find((s) => s.owner !== null)?.owner ?? null;

const limitOf = (race: RaceRecord): TimeLimit | null => TIME_LIMITS[race.time ?? 'none'];

/** Full clocks for a new race, or nothing without a time limit. */
function freshClock(race: RaceRecord): { clock?: Clock } {
  const limit = limitOf(race);
  return limit ? { clock: { left: race.seats.map(() => limit.start * 1000), idle: 0, expired: [] } } : {};
}

/** Whether a device has a seat in the race. */
export const playsIn = (race: RaceRecord, token: string | null): boolean => token !== null && race.seats.some((s) => s.owner === token);

/**
 * A lobby is open to everyone who could still join it. After that the host's choice decides who may look.
 * `friends` are the owners that the one who asks is friends with.
 */
export function mayWatch(race: RaceRecord, token: string, friends: ReadonlySet<string>): boolean {
  if (race.status === 'lobby' || playsIn(race, token)) return true;
  if (race.watch === 'friends') return race.seats.some((s) => s.owner !== null && friends.has(s.owner));
  return race.watch !== 'nobody';
}

const withoutPremove = ({ premove: _, premoveLost: __, ...seat }: Seat): Seat => seat;

const same = (a: Accel, b: Accel): boolean => a.x === b.x && a.y === b.y;

/** What the AI needs to know to make its move. */
/** What the AI can get ready for before it is up. */
export interface AiAhead {
  readonly config: RaceConfig;
  readonly level: AiLevel;
}

export interface AiTurn extends AiAhead {
  readonly moves: readonly Accel[];
  /** Whether a person still drives in this race. Without one there is no need to move slowly enough to follow. */
  readonly withPeople: boolean;
}

/** The AI levels among these players, each one once. */
export const levelsOf = (players: readonly { readonly ai?: AiLevel }[]): AiLevel[] => [...new Set(players.flatMap((p) => p.ai ?? []))];

function toSeats(names: readonly string[], owner: string): Seat[] {
  if (names.length === 0) throw new UserError('Add at least one player.');
  return names.map((raw) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) throw new UserError('Every player needs a name.');
    if (name.length > MAX_NAME_LENGTH) throw new UserError(`Names can have at most ${MAX_NAME_LENGTH} characters.`);
    return { name, owner };
  });
}

/** Why a race cannot be rated with the cars in it, or null when it can. Every car has to be an account on a device of its own. */
function ratingObstacle(race: RaceRecord): string | null {
  const seat = race.seats.find((s) => s.account === undefined);
  if (!seat) return null;
  return seat.ai ? 'Not rated, because there is an AI car in it.' : `Not rated, because ${seat.name} plays as a guest.`;
}

const ghostOf = (run: RunRecord | null, driver: string): Pick<RaceRecord, 'ghost'> => (run ? { ghost: { name: run.name, friend: run.owner !== driver, run: run.run } } : {});

/** Ends a race in which at most one car is left. */
function withWalkover(race: RaceRecord): RaceRecord {
  const left = race.seats.flatMap((s, i) => (s.out ? [] : [i]));
  if (race.status !== 'racing' || race.solo || left.length > 1) return race;
  const { waiting: _, ...rest } = race;
  return { ...rest, status: 'over', walkover: left };
}

const colorOf = (seats: readonly Seat[], i: number): CarColor => seats[i]!.color ?? CAR_COLORS[i]!;

/** Adds seats and gives each the first color that is still free. */
function seated(seats: readonly Seat[], added: readonly Seat[]): Seat[] {
  const result = [...seats];
  for (const seat of added) {
    const taken = result.map((_, i) => colorOf(result, i));
    result.push({ ...seat, color: CAR_COLORS.find((c) => !taken.includes(c))! });
  }
  return result;
}

/**
 * All race actions. Every one checks who is asking and saves the result. They read a race, change it and
 * save it again, so only one may run at a time. live.ts sees to that.
 */
export class Races {
  readonly #store: Store;
  readonly #tracks: Tracks;
  /** When the ticking clock of each race started, by race code. Only in memory, so a restart pauses every clock. */
  readonly #ticking = new Map<string, number>();

  constructor(store: Store, tracks: Tracks) {
    this.#store = store;
    this.#tracks = tracks;
  }

  async get(code: string): Promise<RaceRecord> {
    const race = await this.#store.races.find(code.toUpperCase());
    if (!race) throw new UserError('There is no race with that code.');
    return race;
  }

  async create(token: string, trackId: string, laps: number, time: TimeMode, zones: readonly ZoneKind[], names: readonly string[], rated = false): Promise<RaceRecord> {
    const track = withZones(await this.#tracks.get(trackId), zones);
    if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
    const old = Date.now() - LOBBY_LIFETIME;
    await this.#store.races.deleteLobbiesBefore(old);
    await this.#store.tournaments.deleteLobbiesBefore(old);
    const seats = await this.seatsFor(names, token);
    const race: RaceRecord = { code: await this.freeCode(), status: 'lobby', track, laps, time, rated: rated && time !== 'none' && accountOf(token) !== null, seats: [], moves: [], updatedAt: 0 };
    if (seats.length > roomFor(race)) throw new UserError('That is too many players for this track.');
    return this.#save({ ...race, seats: seated([], seats) });
  }

  /** Starts a race of one car right away, against the best run of `rival` or against nobody. */
  async solo(token: string, trackId: string, laps: number, time: TimeMode, zones: readonly ZoneKind[], name: string, rival: string | null): Promise<RaceRecord> {
    const track = withZones(await this.#tracks.get(trackId), zones);
    if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
    const run = rival === null ? null : await bestRun(this.#store, rival, track, laps);
    if (rival !== null && !run) throw new UserError('There is no best run to race against yet.');
    await this.#store.races.deleteSoloBefore(Date.now() - SOLO_LIFETIME);
    const seats = seated([], await this.seatsFor([name], token));
    const race: RaceRecord = { code: await this.freeCode(), status: 'racing', track, laps, time, solo: true, ...ghostOf(run, token), seats, moves: [], updatedAt: 0 };
    return this.#save({ ...race, ...freshClock(race) });
  }

  async join(token: string, code: string, names: readonly string[]): Promise<RaceRecord> {
    const race = await this.get(code);
    if (race.status !== 'lobby') throw new UserError(`That race has already started.${(race.watch ?? 'everyone') === 'everyone' ? ' You can still watch it.' : ''}`);
    const account = accountOf(token);
    if (account !== null && race.seats.some((s) => s.account === account)) throw new UserError('You are already in this race.');
    const seats = await this.seatsFor(names, token);
    const room = roomFor(race);
    if (seats.length > room) {
      throw new UserError(room === 0 ? 'That race is full.' : `There is room for ${room} more ${room === 1 ? 'player' : 'players'}.`);
    }
    return this.#save({ ...race, seats: seated(race.seats, seats) });
  }

  /** The seats of one device. When it is logged in, the first seat is the account itself. */
  async seatsFor(names: readonly string[], owner: string): Promise<Seat[]> {
    const id = accountOf(owner);
    const account = id === null ? null : await this.#store.accounts.find(id);
    if (!account) return toSeats(names, owner);
    const [own, ...guests] = toSeats(names.length === 0 ? [] : [account.name, ...names.slice(1)], owner);
    return [{ ...own!, account: account.id }, ...guests];
  }

  /** Asks a friend into the lobby. The caller makes sure that they are friends. */
  async invite(token: string, code: string, from: string, account: number): Promise<void> {
    const race = await this.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (!race.seats.some((s) => s.owner === token)) throw new UserError('Join the race before you invite others.');
    if (race.seats.some((s) => s.account === account)) throw new UserError('They are already in this race.');
    if (roomFor(race) === 0) throw new UserError('That race is full.');
    if (race.invites?.some((i) => i.account === account)) return;
    await this.#save({ ...race, invites: [...(race.invites ?? []), { account, from }] });
  }

  async declineInvite(account: number, code: string): Promise<void> {
    const race = await this.#store.races.find(code);
    if (race?.status !== 'lobby' || !race.invites) return;
    await this.#save({ ...race, invites: race.invites.map((i) => (i.account === account ? { ...i, declined: true } : i)) });
  }

  /** The lobbies an account is invited to and can still join. */
  async invitesFor(account: number): Promise<InviteView[]> {
    return (await this.#store.races.inviting(account)).flatMap((race) => {
      const invite = race.invites?.find((i) => i.account === account && !i.declined);
      if (!invite || roomFor(race) === 0 || race.seats.some((s) => s.account === account)) return [];
      return [{ code: race.code, from: invite.from, tournament: null, trackName: race.track.name, laps: race.laps, time: race.time ?? 'none' }];
    });
  }

  /** Gives up this device's seats before the start. Returns null when nobody is left and the race is gone. */
  async leave(token: string, code: string): Promise<RaceRecord | null> {
    const race = await this.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    const seats = race.seats.filter((s) => s.owner !== token);
    if (seats.some((s) => s.owner !== null)) return this.#save({ ...race, seats });
    await this.#store.races.delete(race.code);
    return null;
  }

  async addAi(token: string, code: string, level: AiLevel): Promise<RaceRecord> {
    const race = await this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (roomFor(race) === 0) throw new UserError('That race is full.');
    const base = `${level[0]!.toUpperCase()}${level.slice(1)} AI`;
    let name = base;
    for (let n = 2; race.seats.some((s) => s.name === name); n++) name = `${base} ${n}`;
    return this.#save({ ...race, seats: seated(race.seats, [{ name, owner: null, ai: level }]) });
  }

  async removeAi(token: string, code: string, seat: number): Promise<RaceRecord> {
    const race = await this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (!race.seats[seat]?.ai) throw new UserError('That AI car is already gone.');
    return this.#save({ ...race, seats: race.seats.filter((_, i) => i !== seat) });
  }

  /** An AI car gives up its color and takes the player's old one. Between people the first to pick keeps it. */
  async setColor(token: string, code: string, seat: number, color: CarColor): Promise<RaceRecord> {
    const race = await this.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats[seat]?.owner !== token) throw new UserError('That is not your car.');
    const old = colorOf(race.seats, seat);
    const holder = race.seats.findIndex((_, i) => i !== seat && colorOf(race.seats, i) === color);
    if (holder >= 0 && !race.seats[holder]!.ai) throw new UserError(`${race.seats[holder]!.name} already has that color.`);
    return this.#save({ ...race, seats: race.seats.map((s, i) => (i === seat ? { ...s, color } : i === holder ? { ...s, color: old } : s)) });
  }

  async setWatch(token: string, code: string, watch: WatchMode): Promise<RaceRecord> {
    const race = await this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    return this.#save({ ...race, watch });
  }

  async start(token: string, code: string): Promise<RaceRecord> {
    const race = await this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats.length < MIN_PLAYERS) throw new UserError(`A race needs at least ${MIN_PLAYERS} players.`);
    return this.#save({ ...race, ...freshClock(race), rated: race.rated === true && ratingObstacle(race) === null, status: 'racing' });
  }

  async move(token: string, code: string, turn: number, accel: Accel): Promise<RaceRecord> {
    return this.#play(code, turn, accel, token);
  }

  /** Plans the next move of the device's car, or drops the plan. Nobody else gets to see it. */
  async premove(token: string, code: string, step: number, accel: Accel | null): Promise<RaceRecord> {
    const race = await this.get(code);
    if (race.status !== 'racing' || race.waiting) throw new UserError('This race is not running.');
    const mine = race.seats.flatMap((s, i) => (s.owner === token ? [i] : []));
    const seat = mine[0];
    if (seat === undefined || mine.length > 1) throw new UserError('Planning ahead needs a device with one player.');
    const state = stateOf(race);
    if (state.cars[seat]!.path.length !== step) return race;
    // The turn came while the message was on its way.
    if (state.current === seat) return accel ? this.#play(code, race.moves.length, accel, token) : race;
    if (accel && (race.seats[seat]!.out || !movesLater(state, seat))) throw new UserError('Your car has no more turns in this race.');
    const option = moveOptions(state, seat).find((o) => accel !== null && same(o.accel, accel));
    if (accel && !option) throw new UserError('That is not one of your moves.');
    const crash = option?.kind === 'crash';
    return this.#save({ ...race, seats: race.seats.map((s, i) => (i !== seat ? s : { ...withoutPremove(s), ...(accel && { premove: { accel, crash } }) })) });
  }

  /**
   * Starts or pauses the clock of the current car. It only ticks for a person, and only while someone who
   * plays in the race is looking at it. Call after every change to a race and whenever a device comes or goes.
   */
  async runClock(race: RaceRecord, watched: boolean): Promise<RaceRecord> {
    const people = race.seats.filter((s) => s.owner !== null).length;
    const tick = watched && race.status === 'racing' && !race.waiting && race.clock !== undefined
      && race.clock.idle < IDLE_ROUNDS * people && race.seats[stateOf(race).current]!.owner !== null;
    if (tick === this.#ticking.has(race.code)) return race;
    if (tick) {
      this.#ticking.set(race.code, performance.now());
      return race;
    }
    const left = this.#left(race);
    this.#ticking.delete(race.code);
    return race.clock ? this.#save({ ...race, clock: { ...race.clock, left } }) : race;
  }

  /** Milliseconds until the current car runs out of time, or null while no clock is ticking. */
  timeLeft(race: RaceRecord): number | null {
    return this.#ticking.has(race.code) ? this.#left(race)[stateOf(race).current]! : null;
  }

  /** Lets the current car roll on when its time is up. Changes nothing when it is not. */
  async timeUp(code: string): Promise<RaceRecord> {
    const race = await this.get(code);
    const left = this.timeLeft(race);
    if (left === null || left > 0) return race;
    const state = stateOf(race);
    return this.#apply(race, state, rollOn(state), true);
  }

  /** Puts the players of a tournament on the grid. The race starts with `begin`. */
  async createForTournament(tournament: NonNullable<RaceRecord['tournament']>, track: Track, laps: number, time: TimeMode, rated: boolean, seats: readonly Seat[]): Promise<RaceRecord> {
    const race: RaceRecord = { code: await this.freeCode(), status: 'racing', track, laps, time, seats, moves: [], tournament, waiting: true, updatedAt: 0 };
    return this.#save({ ...race, ...freshClock(race), rated: rated && ratingObstacle(race) === null });
  }

  /** Starts a waiting tournament race without the players for whom `isHere` says no. */
  async begin(code: string, isHere: (owner: string) => boolean): Promise<RaceRecord> {
    const { waiting, ...race } = await this.get(code);
    if (!waiting || race.status !== 'racing') return race;
    const seats = race.seats.map((s) => (s.owner === null || s.out || isHere(s.owner) ? s : { ...s, out: true }));
    return this.#playOn({ ...race, seats });
  }

  /** Takes a player out of a tournament race. A car that has already finished keeps its place. */
  async retire(code: string, owner: string): Promise<RaceRecord> {
    const race = await this.get(code);
    if (race.status !== 'racing') return race;
    const { cars } = stateOf(race);
    const seats = race.seats.map((s, i) => (s.owner === owner && cars[i]!.finishedPast === null ? { ...withoutPremove(s), out: true } : s));
    return this.#playOn({ ...race, seats });
  }

  /** The place of every car in a race that is over, or null for cars that are out. Level cars share a place. */
  places(race: RaceRecord): (number | null)[] {
    if (race.walkover) return race.seats.map((_, i) => (race.walkover!.includes(i) ? 1 : null));
    const standings = new Standings(race.track).of(stateOf(race)).filter((s) => !race.seats[s.player]!.out);
    return race.seats.map((_, i) => {
      const own = standings.find((s) => s.player === i);
      return own ? 1 + standings.filter((s) => s.place < own.place).length : null;
    });
  }

  /** Call when players have dropped out: ends the race when one is left, or lets a car without a driver roll on. */
  async #playOn(before: RaceRecord): Promise<RaceRecord> {
    // Not coming to a race costs no rating. Giving up in the middle of one does.
    const race = withWalkover(before.moves.length === 0 && before.seats.some((s) => s.out) ? { ...before, rated: false } : before);
    if (race.status === 'over') {
      this.#ticking.delete(race.code);
      return this.#finish(race, stateOf(race));
    }
    if (race.waiting) return this.#save(race);
    const state = stateOf(race);
    return race.seats[state.current]!.out ? this.#apply(race, state, rollOn(state), false) : this.#save(race);
  }

  /** The time left by seat right now. */
  #left(race: RaceRecord): number[] {
    const since = this.#ticking.get(race.code);
    const left = [...(race.clock?.left ?? [])];
    if (since !== undefined) {
      const { current } = stateOf(race);
      left[current] = Math.max(0, left[current]! - (performance.now() - since));
    }
    return left;
  }

  /** The AI's turn to move, or null when it is not. */
  aiTurn(race: RaceRecord): AiTurn | null {
    if (race.status !== 'racing' || race.waiting) return null;
    const level = race.seats[stateOf(race).current]?.ai;
    return level ? { config: configOf(race), moves: race.moves, level, withPeople: race.seats.some((s) => s.owner !== null && !s.out) } : null;
  }

  /** What to get ready for when the AI is not up yet, for each of its levels in the race. */
  aiAhead(race: RaceRecord): AiAhead[] {
    if (race.status === 'over') return [];
    return levelsOf(race.seats).map((level) => ({ config: configOf(race), level }));
  }

  async playAi(code: string, turn: number, accel: Accel): Promise<RaceRecord> {
    return this.#play(code, turn, accel, null);
  }

  async #play(code: string, turn: number, accel: Accel, owner: string | null): Promise<RaceRecord> {
    const race = await this.get(code);
    if (race.status !== 'racing') throw new UserError('This race is not running.');
    if (race.waiting) throw new UserError('The race has not started yet.');
    if (turn !== race.moves.length) throw new UserError('The race has moved on. Try again.');
    const state = stateOf(race);
    if (race.seats[state.current]?.owner !== owner) throw new UserError('It is not your turn.');
    const option = moveOptions(state).find((o) => same(o.accel, accel));
    if (!option) throw new UserError('That is not one of your moves.');
    if (option.kind === 'blocked') throw new UserError('Another car is in the way.');
    return this.#apply(race, state, option.accel, false);
  }

  /** Makes a move that is known to be allowed. `expired` means the player's time ran out. */
  async #apply(race: RaceRecord, state: RaceState, accel: Accel, expired: boolean): Promise<RaceRecord> {
    const player = state.current;
    const next = playMove(state, accel);
    const limit = limitOf(race);
    let { clock } = race;
    if (clock && limit && race.seats[player]!.owner !== null) {
      const left = this.#left(race);
      left[player] = Math.min(left[player]! + limit.perTurn * 1000, limit.start * 1000);
      clock = { left, idle: expired ? clock.idle + 1 : 0, expired: [...clock.expired.filter((i) => i !== player), ...(expired ? [player] : [])] };
    }
    this.#ticking.delete(race.code);
    const seats = race.seats.map((s, i) => (i === player ? withoutPremove(s) : s));
    if (race.tournament && expired) {
      const missed = (seats[player]!.missed ?? 0) + 1;
      seats[player] = { ...seats[player]!, missed, ...(missed >= MISSED_TURNS_ALLOWED && next.cars[player]!.finishedPast === null && { out: true }) };
    } else if (seats[player]!.missed) seats[player] = { ...seats[player]!, missed: 0 };
    const moved = withWalkover({ ...race, seats, moves: [...race.moves, accel], ...(clock && { clock }), status: isOver(next) ? 'over' : 'racing' });
    if (moved.status === 'over') return this.#finish(moved, next);
    if (moved.status === 'racing' && seats[next.current]!.out) return this.#apply(moved, next, rollOn(next), false);
    return (await this.#playPremove(moved, next)) ?? this.#save(moved);
  }

  /** Saves a finished race together with everything that follows from it. */
  #finish(race: RaceRecord, state: RaceState): Promise<RaceRecord> {
    return this.#store.together(async (inside) => {
      const bests = await saveBestRuns(inside, race, state);
      const saved: RaceRecord = { ...race, bests, ...(race.rated && { results: await this.#rate(inside, race) }), updatedAt: Date.now() };
      await inside.races.save(saved);
      return saved;
    });
  }

  /** Changes the ratings after a race. The clock rules out undo, so this happens once per race. */
  async #rate(store: Store, race: RaceRecord): Promise<NonNullable<RaceRecord['results']>> {
    const mode = race.time as RatedMode;
    const accounts = race.seats.map((s) => s.account!);
    const places = this.places(race);
    const before = (await store.ratings.of(accounts)).map((r) => r[mode]);
    const after = rateRace(before.map((rating, i) => ({ rating, place: places[i] ?? places.filter((p) => p !== null).length + 1 })));
    for (const [i, rating] of after.entries()) await store.ratings.save(accounts[i]!, mode, rating);
    return after.map((rating, i) => ({ rating, change: rating.value - before[i]!.value }));
  }

  /** Makes the planned move of the car that is up now, if it has one. A plan that another car got in the way of is dropped. */
  async #playPremove(race: RaceRecord, state: RaceState): Promise<RaceRecord | null> {
    const premove = race.status === 'over' ? undefined : race.seats[state.current]!.premove;
    if (!premove) return null;
    const { kind } = moveOptions(state).find((o) => same(o.accel, premove.accel))!;
    // A car that got boxed in would crash, which its player did not sign up for.
    if (kind === 'safe' || (kind === 'crash' && premove.crash)) return this.#apply(race, state, premove.accel, false);
    return this.#save({ ...race, seats: race.seats.map((s, i) => (i === state.current ? { ...withoutPremove(s), premoveLost: true } : s)) });
  }

  async undo(token: string, code: string, turn: number): Promise<RaceRecord> {
    // A best run stays saved when its last move is taken back. Nothing is left to chance, so the same moves always lead there again.
    const { bests: _, ...race } = await this.get(code);
    if (turn !== race.moves.length) throw new UserError('The race has moved on. Try again.');
    if (race.clock) throw new UserError('Moves cannot be taken back in a race against the clock.');
    const last = race.status === 'lobby' ? null : lastHumanMove(race);
    if (last?.owner !== token) throw new UserError('Only the player who moved last can take that move back.');
    const seats = race.seats.map((s) => (s.owner === token ? withoutPremove(s) : s));
    return this.#save({ ...race, seats, moves: race.moves.slice(0, last.index), status: 'racing' });
  }

  async rematch(token: string, code: string): Promise<RaceRecord> {
    const race = await this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'over') throw new UserError('Finish this race first.');
    if (race.tournament) throw new UserError('A race in a tournament has no rematch.');
    const { winners } = stateOf(race);
    const seats = race.seats.map((s, i) => ({ ...withoutPremove(s), wins: (s.wins ?? 0) + (winners.includes(i) ? 1 : 0) }));
    const { results: _, bests: __, ...rest } = race;
    // Alone it goes on against the best run so far, unless it was a friend's.
    const ghost = race.solo && !race.ghost?.friend ? ghostOf(await bestRun(this.#store, token, race.track, race.laps), token) : {};
    return this.#save({ ...rest, ...ghost, ...freshClock(race), seats, moves: [], rematches: (race.rematches ?? 0) + 1, status: 'racing' });
  }

  async view(race: RaceRecord, token: string, isConnected: (token: string) => boolean, watchers = 0, waitLeft = 0): Promise<RaceView> {
    const winners = race.status === 'over' ? stateOf(race).winners : [];
    const mode = race.time ?? 'none';
    const obstacle = race.status === 'lobby' && race.rated ? ratingObstacle(race) : null;
    const accounts = mode === 'none' || race.results ? [] : race.seats.flatMap((s) => s.account ?? []);
    const ratings = await this.#store.ratings.of(accounts);
    const ratingNow = (account: number | undefined): Rating | null =>
      mode !== 'none' && account !== undefined ? (ratings[accounts.indexOf(account)]?.[mode] ?? null) : null;
    return {
      code: race.code,
      status: race.status,
      track: race.track,
      laps: race.laps,
      time: mode,
      clock: race.clock ? { left: this.#left(race), running: this.#ticking.has(race.code), expired: race.clock.expired } : null,
      raceNumber: (race.rematches ?? 0) + 1,
      rated: race.rated === true && obstacle === null,
      unratedReason: obstacle,
      seats: race.seats.map((s, i) => ({
        name: s.name,
        yours: s.owner === token,
        connected: s.owner === null || isConnected(s.owner),
        ai: s.ai ?? null,
        color: colorOf(race.seats, i),
        wins: (s.wins ?? 0) + (winners.includes(i) ? 1 : 0),
        premove: s.owner === token ? (s.premove?.accel ?? null) : null,
        premoveLost: s.owner === token && s.premoveLost === true,
        out: s.out === true,
        account: s.account !== undefined,
        rating: race.results?.[i]?.rating ?? ratingNow(s.account),
        ratingChange: race.results?.[i]?.change ?? null,
      })),
      solo: race.solo === true,
      firstStart: firstStartOf(race),
      ghost: race.ghost ? { name: race.ghost.name, run: race.ghost.run } : null,
      bests: race.bests ?? [],
      moves: race.moves,
      youHost: !race.tournament && hostOf(race) === token,
      tournament: race.tournament ?? null,
      waiting: race.waiting ? waitLeft : null,
      walkover: race.walkover ?? null,
      canUndo: !race.clock && race.status !== 'lobby' && lastHumanMove(race)?.owner === token,
      watch: race.watch ?? 'everyone',
      watchers,
    };
  }

  /** The races that a list can show. Read once for all devices, since every one of them gets a list. */
  recent(): Promise<RaceRecord[]> {
    return this.#store.races.recent(LISTED_RACES);
  }

  /** Lobbies anyone can join, running races this device may watch, and its own races. */
  list(token: string, friends: ReadonlySet<string>, recent: readonly RaceRecord[], isLive: (race: RaceRecord) => boolean): RaceSummary[] {
    return recent
      .filter((race) => playsIn(race, token) || race.status === 'lobby' || (race.status === 'racing' && mayWatch(race, token, friends) && isLive(race)))
      .map((race) => ({
        code: race.code,
        status: race.status,
        trackName: race.track.name,
        laps: race.laps,
        time: race.time ?? 'none',
        players: race.seats.map((s) => s.name),
        full: roomFor(race) === 0,
        yours: playsIn(race, token),
        live: race.status === 'racing' && isLive(race),
      }));
  }

  #requireHost(race: RaceRecord, token: string): void {
    if (hostOf(race) !== token) throw new UserError('Only the host can do that.');
  }

  async #save(race: RaceRecord): Promise<RaceRecord> {
    const saved = { ...race, updatedAt: Date.now() };
    await this.#store.races.save(saved);
    return saved;
  }

  async freeCode(): Promise<string> {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
      if (!(await this.#store.isCodeTaken(code))) return code;
    }
  }
}
