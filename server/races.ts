import { randomInt } from 'node:crypto';
import { CAR_COLORS, MAX_NAME_LENGTH, type AiLevel, type CarColor, type RaceSummary, type RaceView, type WatchMode } from '../shared/protocol.ts';
import {
  isOver, MAX_LAPS, MAX_PLAYERS, MIN_PLAYERS, moveOptions, movesLater, playMove, replay, rollOn, startRace,
  type Accel, type RaceConfig, type RaceState,
} from '../shared/rules/race.ts';
import { TIME_LIMITS, type TimeLimit, type TimeMode } from '../shared/rules/time.ts';
import { withZones, type ZoneKind } from '../shared/rules/track.ts';
import { UserError } from './errors.ts';
import type { Clock, RaceRecord, Seat, Store } from './store.ts';
import type { Tracks } from './tracks.ts';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LISTED_RACES = 30;
const LOBBY_LIFETIME = 24 * 60 * 60 * 1000;

/** After this many rounds in which every person ran out of time, the clock waits for someone to come back. */
const IDLE_ROUNDS = 3;

const roomFor = (race: RaceRecord): number => Math.min(MAX_PLAYERS, race.track.starts.length) - race.seats.length;

const configOf = (race: RaceRecord): RaceConfig => ({ track: race.track, laps: race.laps, players: race.seats.length });

const stateOf = (race: RaceRecord): RaceState => replay(configOf(race), race.moves);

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

/** A lobby is open to everyone who could still join it. After that the players decide who may look. */
export const mayWatch = (race: RaceRecord, token: string): boolean =>
  race.status === 'lobby' || race.watch !== 'nobody' || playsIn(race, token);

const withoutPremove = ({ premove: _, premoveLost: __, ...seat }: Seat): Seat => seat;

const same = (a: Accel, b: Accel): boolean => a.x === b.x && a.y === b.y;

/** What the AI needs to know to make its move. */
export interface AiTurn {
  readonly config: RaceConfig;
  readonly moves: readonly Accel[];
  readonly level: AiLevel;
}

function toSeats(names: readonly string[], owner: string): Seat[] {
  if (names.length === 0) throw new UserError('Add at least one player.');
  return names.map((raw) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) throw new UserError('Every player needs a name.');
    if (name.length > MAX_NAME_LENGTH) throw new UserError(`Names can have at most ${MAX_NAME_LENGTH} characters.`);
    return { name, owner };
  });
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

/** All race actions. Every one checks who is asking and saves the result. */
export class Races {
  readonly #store: Store;
  readonly #tracks: Tracks;
  /** When the ticking clock of each race started, by race code. Only in memory, so a restart pauses every clock. */
  readonly #ticking = new Map<string, number>();

  constructor(store: Store, tracks: Tracks) {
    this.#store = store;
    this.#tracks = tracks;
  }

  get(code: string): RaceRecord {
    const race = this.#store.race(code.toUpperCase());
    if (!race) throw new UserError('There is no race with that code.');
    return race;
  }

  create(token: string, trackId: string, laps: number, time: TimeMode, zones: readonly ZoneKind[], names: readonly string[]): RaceRecord {
    const track = withZones(this.#tracks.get(trackId), zones);
    if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
    this.#store.deleteLobbiesBefore(Date.now() - LOBBY_LIFETIME);
    const seats = toSeats(names, token);
    const race: RaceRecord = { code: this.#freeCode(), status: 'lobby', track, laps, time, seats: [], moves: [], updatedAt: 0 };
    if (seats.length > roomFor(race)) throw new UserError('That is too many players for this track.');
    return this.#save({ ...race, seats: seated([], seats) });
  }

  join(token: string, code: string, names: readonly string[]): RaceRecord {
    const race = this.get(code);
    if (race.status !== 'lobby') throw new UserError(`That race has already started.${mayWatch(race, token) ? ' You can still watch it.' : ''}`);
    const seats = toSeats(names, token);
    const room = roomFor(race);
    if (seats.length > room) {
      throw new UserError(room === 0 ? 'That race is full.' : `There is room for ${room} more ${room === 1 ? 'player' : 'players'}.`);
    }
    return this.#save({ ...race, seats: seated(race.seats, seats) });
  }

  /** Gives up this device's seats before the start. Returns null when nobody is left and the race is gone. */
  leave(token: string, code: string): RaceRecord | null {
    const race = this.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    const seats = race.seats.filter((s) => s.owner !== token);
    if (seats.some((s) => s.owner !== null)) return this.#save({ ...race, seats });
    this.#store.deleteRace(race.code);
    return null;
  }

  addAi(token: string, code: string, level: AiLevel): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (roomFor(race) === 0) throw new UserError('That race is full.');
    const base = `${level[0]!.toUpperCase()}${level.slice(1)} AI`;
    let name = base;
    for (let n = 2; race.seats.some((s) => s.name === name); n++) name = `${base} ${n}`;
    return this.#save({ ...race, seats: seated(race.seats, [{ name, owner: null, ai: level }]) });
  }

  removeAi(token: string, code: string, seat: number): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (!race.seats[seat]?.ai) throw new UserError('That AI car is already gone.');
    return this.#save({ ...race, seats: race.seats.filter((_, i) => i !== seat) });
  }

  /** An AI car gives up its color and takes the player's old one. Between people the first to pick keeps it. */
  setColor(token: string, code: string, seat: number, color: CarColor): RaceRecord {
    const race = this.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats[seat]?.owner !== token) throw new UserError('That is not your car.');
    const old = colorOf(race.seats, seat);
    const holder = race.seats.findIndex((_, i) => i !== seat && colorOf(race.seats, i) === color);
    if (holder >= 0 && !race.seats[holder]!.ai) throw new UserError(`${race.seats[holder]!.name} already has that color.`);
    return this.#save({ ...race, seats: race.seats.map((s, i) => (i === seat ? { ...s, color } : i === holder ? { ...s, color: old } : s)) });
  }

  setWatch(token: string, code: string, watch: WatchMode): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    return this.#save({ ...race, watch });
  }

  start(token: string, code: string): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats.length < MIN_PLAYERS) throw new UserError(`A race needs at least ${MIN_PLAYERS} players.`);
    return this.#save({ ...race, ...freshClock(race), status: 'racing' });
  }

  move(token: string, code: string, turn: number, accel: Accel): RaceRecord {
    return this.#play(code, turn, accel, token);
  }

  /** Plans the next move of the device's car, or drops the plan. Nobody else gets to see it. */
  premove(token: string, code: string, step: number, accel: Accel | null): RaceRecord {
    const race = this.get(code);
    if (race.status !== 'racing') throw new UserError('This race is not running.');
    const mine = race.seats.flatMap((s, i) => (s.owner === token ? [i] : []));
    const seat = mine[0];
    if (seat === undefined || mine.length > 1) throw new UserError('Planning ahead needs a device with one player.');
    const state = stateOf(race);
    if (state.cars[seat]!.path.length !== step) return race;
    // The turn came while the message was on its way.
    if (state.current === seat) return accel ? this.#play(code, race.moves.length, accel, token) : race;
    if (accel && !movesLater(state, seat)) throw new UserError('Your car has no more turns in this race.');
    const option = moveOptions(state, seat).find((o) => accel !== null && same(o.accel, accel));
    if (accel && !option) throw new UserError('That is not one of your moves.');
    const crash = option?.kind === 'crash';
    return this.#save({ ...race, seats: race.seats.map((s, i) => (i !== seat ? s : { ...withoutPremove(s), ...(accel && { premove: { accel, crash } }) })) });
  }

  /**
   * Starts or pauses the clock of the current car. It only ticks for a person, and only while someone who
   * plays in the race is looking at it. Call after every change to a race and whenever a device comes or goes.
   */
  runClock(race: RaceRecord, watched: boolean): RaceRecord {
    const people = race.seats.filter((s) => s.owner !== null).length;
    const tick = watched && race.status === 'racing' && race.clock !== undefined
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
  timeUp(code: string): RaceRecord {
    const race = this.get(code);
    const left = this.timeLeft(race);
    if (left === null || left > 0) return race;
    const state = stateOf(race);
    return this.#apply(race, state, rollOn(state), true);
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
    if (race.status !== 'racing') return null;
    const level = race.seats[stateOf(race).current]?.ai;
    return level ? { config: configOf(race), moves: race.moves, level } : null;
  }

  /** The turns to get ready for when the AI is not up yet: one for each of its levels in the race. */
  aiAhead(race: RaceRecord): AiTurn[] {
    if (race.status === 'over') return [];
    const levels = new Set(race.seats.flatMap((s) => s.ai ?? []));
    return [...levels].map((level) => ({ config: configOf(race), moves: [], level }));
  }

  playAi(code: string, turn: number, accel: Accel): RaceRecord {
    return this.#play(code, turn, accel, null);
  }

  #play(code: string, turn: number, accel: Accel, owner: string | null): RaceRecord {
    const race = this.get(code);
    if (race.status !== 'racing') throw new UserError('This race is not running.');
    if (turn !== race.moves.length) throw new UserError('The race has moved on. Try again.');
    const state = stateOf(race);
    if (race.seats[state.current]?.owner !== owner) throw new UserError('It is not your turn.');
    const option = moveOptions(state).find((o) => same(o.accel, accel));
    if (!option) throw new UserError('That is not one of your moves.');
    if (option.kind === 'blocked') throw new UserError('Another car is in the way.');
    return this.#apply(race, state, option.accel, false);
  }

  /** Makes a move that is known to be allowed. `expired` means the player's time ran out. */
  #apply(race: RaceRecord, state: RaceState, accel: Accel, expired: boolean): RaceRecord {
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
    const moved: RaceRecord = { ...race, seats, moves: [...race.moves, accel], ...(clock && { clock }), status: isOver(next) ? 'over' : 'racing' };
    return this.#playPremove(moved, next) ?? this.#save(moved);
  }

  /** Makes the planned move of the car that is up now, if it has one. A plan that another car got in the way of is dropped. */
  #playPremove(race: RaceRecord, state: RaceState): RaceRecord | null {
    const premove = isOver(state) ? undefined : race.seats[state.current]!.premove;
    if (!premove) return null;
    const { kind } = moveOptions(state).find((o) => same(o.accel, premove.accel))!;
    // A car that got boxed in would crash, which its player did not sign up for.
    if (kind === 'safe' || (kind === 'crash' && premove.crash)) return this.#apply(race, state, premove.accel, false);
    return this.#save({ ...race, seats: race.seats.map((s, i) => (i === state.current ? { ...withoutPremove(s), premoveLost: true } : s)) });
  }

  undo(token: string, code: string, turn: number): RaceRecord {
    const race = this.get(code);
    if (turn !== race.moves.length) throw new UserError('The race has moved on. Try again.');
    if (race.clock) throw new UserError('Moves cannot be taken back in a race against the clock.');
    const last = race.status === 'lobby' ? null : lastHumanMove(race);
    if (last?.owner !== token) throw new UserError('Only the player who moved last can take that move back.');
    const seats = race.seats.map((s) => (s.owner === token ? withoutPremove(s) : s));
    return this.#save({ ...race, seats, moves: race.moves.slice(0, last.index), status: 'racing' });
  }

  rematch(token: string, code: string): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'over') throw new UserError('Finish this race first.');
    const { winners } = stateOf(race);
    const seats = race.seats.map((s, i) => ({ ...withoutPremove(s), wins: (s.wins ?? 0) + (winners.includes(i) ? 1 : 0) }));
    return this.#save({ ...race, ...freshClock(race), seats, moves: [], rematches: (race.rematches ?? 0) + 1, status: 'racing' });
  }

  view(race: RaceRecord, token: string, isConnected: (token: string) => boolean, watchers = 0): RaceView {
    const winners = race.status === 'over' ? stateOf(race).winners : [];
    return {
      code: race.code,
      status: race.status,
      track: race.track,
      laps: race.laps,
      time: race.time ?? 'none',
      clock: race.clock ? { left: this.#left(race), running: this.#ticking.has(race.code), expired: race.clock.expired } : null,
      raceNumber: (race.rematches ?? 0) + 1,
      seats: race.seats.map((s, i) => ({
        name: s.name,
        yours: s.owner === token,
        connected: s.owner === null || isConnected(s.owner),
        ai: s.ai ?? null,
        color: colorOf(race.seats, i),
        wins: (s.wins ?? 0) + (winners.includes(i) ? 1 : 0),
        premove: s.owner === token ? (s.premove?.accel ?? null) : null,
        premoveLost: s.owner === token && s.premoveLost === true,
      })),
      moves: race.moves,
      youHost: hostOf(race) === token,
      canUndo: !race.clock && race.status !== 'lobby' && lastHumanMove(race)?.owner === token,
      watch: race.watch ?? 'everyone',
      watchers,
    };
  }

  /** Lobbies anyone can join, running races this device may watch, and its own races. */
  list(token: string, isLive: (race: RaceRecord) => boolean): RaceSummary[] {
    return this.#store.recentRaces(LISTED_RACES)
      .filter((race) => playsIn(race, token) || race.status === 'lobby' || (race.status === 'racing' && mayWatch(race, token) && isLive(race)))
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

  #save(race: RaceRecord): RaceRecord {
    const saved = { ...race, updatedAt: Date.now() };
    this.#store.saveRace(saved);
    return saved;
  }

  #freeCode(): string {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
      if (!this.#store.race(code)) return code;
    }
  }
}
