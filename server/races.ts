import { randomInt } from 'node:crypto';
import { MAX_NAME_LENGTH, type AiLevel, type RaceSummary, type RaceView } from '../shared/protocol.ts';
import {
  isOver, MAX_LAPS, MAX_PLAYERS, MIN_PLAYERS, moveOptions, playMove, replay, startRace, type Accel, type RaceConfig, type RaceState,
} from '../shared/rules/race.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
import type { RaceRecord, Seat, Store } from './store.ts';

/** A refusal that is safe and useful to show to the player. */
export class UserError extends Error {}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LISTED_RACES = 30;
const LOBBY_LIFETIME = 24 * 60 * 60 * 1000;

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

/** All race actions. Every one checks who is asking and saves the result. */
export class Races {
  readonly #store: Store;

  constructor(store: Store) {
    this.#store = store;
    builtInTracks.forEach((track, i) => store.saveTrack(track, i));
  }

  get(code: string): RaceRecord {
    const race = this.#store.race(code.toUpperCase());
    if (!race) throw new UserError('There is no race with that code.');
    return race;
  }

  create(token: string, trackId: string, laps: number, names: readonly string[]): RaceRecord {
    const track = this.#store.tracks().find((t) => t.id === trackId);
    if (!track) throw new UserError('That track does not exist.');
    if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
    this.#store.deleteLobbiesBefore(Date.now() - LOBBY_LIFETIME);
    const seats = toSeats(names, token);
    const race: RaceRecord = { code: this.#freeCode(), status: 'lobby', track, laps, seats: [], moves: [], updatedAt: 0 };
    if (seats.length > roomFor(race)) throw new UserError('That is too many players for this track.');
    return this.#save({ ...race, seats });
  }

  join(token: string, code: string, names: readonly string[]): RaceRecord {
    const race = this.get(code);
    if (race.status !== 'lobby') throw new UserError('That race has already started. You can still watch it.');
    const seats = toSeats(names, token);
    const room = roomFor(race);
    if (seats.length > room) {
      throw new UserError(room === 0 ? 'That race is full.' : `There is room for ${room} more ${room === 1 ? 'player' : 'players'}.`);
    }
    return this.#save({ ...race, seats: [...race.seats, ...seats] });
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
    return this.#save({ ...race, seats: [...race.seats, { name, owner: null, ai: level }] });
  }

  removeAi(token: string, code: string, seat: number): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (!race.seats[seat]?.ai) throw new UserError('That AI car is already gone.');
    return this.#save({ ...race, seats: race.seats.filter((_, i) => i !== seat) });
  }

  start(token: string, code: string): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (race.seats.length < MIN_PLAYERS) throw new UserError(`A race needs at least ${MIN_PLAYERS} players.`);
    return this.#save({ ...race, status: 'racing' });
  }

  move(token: string, code: string, turn: number, accel: Accel): RaceRecord {
    return this.#play(code, turn, accel, token);
  }

  /** The AI's turn to move, or null when it is not. */
  aiTurn(race: RaceRecord): AiTurn | null {
    if (race.status !== 'racing') return null;
    const level = race.seats[stateOf(race).current]?.ai;
    return level ? { config: configOf(race), moves: race.moves, level } : null;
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
    const option = moveOptions(state).find((o) => o.accel.x === accel.x && o.accel.y === accel.y);
    if (!option) throw new UserError('That is not one of your nine moves.');
    if (option.kind === 'blocked') throw new UserError('Another car is in the way.');
    const over = isOver(playMove(state, option.accel));
    return this.#save({ ...race, moves: [...race.moves, option.accel], status: over ? 'over' : 'racing' });
  }

  undo(token: string, code: string, turn: number): RaceRecord {
    const race = this.get(code);
    if (turn !== race.moves.length) throw new UserError('The race has moved on. Try again.');
    const last = race.status === 'lobby' ? null : lastHumanMove(race);
    if (last?.owner !== token) throw new UserError('Only the player who moved last can take that move back.');
    return this.#save({ ...race, moves: race.moves.slice(0, last.index), status: 'racing' });
  }

  rematch(token: string, code: string): RaceRecord {
    const race = this.get(code);
    this.#requireHost(race, token);
    if (race.status !== 'over') throw new UserError('Finish this race first.');
    return this.#save({ ...race, moves: [], status: 'racing' });
  }

  view(race: RaceRecord, token: string, isConnected: (token: string) => boolean): RaceView {
    return {
      code: race.code,
      status: race.status,
      track: race.track,
      laps: race.laps,
      seats: race.seats.map((s) => ({ name: s.name, yours: s.owner === token, connected: s.owner === null || isConnected(s.owner), ai: s.ai ?? null })),
      moves: race.moves,
      youHost: hostOf(race) === token,
      canUndo: race.status !== 'lobby' && lastHumanMove(race)?.owner === token,
    };
  }

  /** Lobbies anyone can join, plus this device's own races. */
  list(token: string): RaceSummary[] {
    return this.#store.recentRaces(LISTED_RACES)
      .map((race) => ({
        code: race.code,
        status: race.status,
        trackName: race.track.name,
        laps: race.laps,
        players: race.seats.map((s) => s.name),
        full: roomFor(race) === 0,
        yours: race.seats.some((s) => s.owner === token),
      }))
      .filter((r) => r.yours || r.status !== 'over');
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
