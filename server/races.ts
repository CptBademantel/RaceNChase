import type { RaceView } from '../shared/protocol.ts';
import { isOver, moveOptions, movesLater, playMove, rollOn, type Accel, type RaceState } from '../shared/rules/race.ts';
import { MISSED_TURNS_ALLOWED } from '../shared/rules/tournament.ts';
import { UserError } from './errors.ts';
import { countRace } from './garage.ts';
import { backToLobby, rematchOf } from './races/again.ts';
import { RaceBook } from './races/book.ts';
import { withBuilds } from './races/builds.ts';
import { freshClock, limitOf, TickingClocks } from './races/clock.ts';
import { RaceInvites } from './races/invites.ts';
import { Lobby } from './races/lobby.ts';
import { withoutPlayer, withWalkover } from './races/leaving.ts';
import { rate } from './races/rating.ts';
import { requireHost, withoutPremove } from './races/seats.ts';
import { ghostOf, SoloRaces } from './races/solo.ts';
import { lastHumanMove, stateOf } from './races/state.ts';
import { TournamentRaces } from './races/tournament.ts';
import { viewRace } from './races/view.ts';
import { bestRun, saveBestRuns } from './runs.ts';
import type { RaceRecord, Store } from './store.ts';
import type { Tracks } from './tracks.ts';

const LISTED_RACES = 30;

/** After this many rounds in which every person ran out of time, the clock waits for someone to come back. */
const IDLE_ROUNDS = 3;

const same = (a: Accel, b: Accel): boolean => a.x === b.x && a.y === b.y;

/**
 * All race actions. Every one checks who is asking and saves the result. They read a race, change it and
 * save it again, so only one may run at a time. live.ts sees to that. What happens in a running race is
 * here, and everything else has its own file in races/.
 */
export class Races {
  readonly #store: Store;
  readonly #book: RaceBook;
  readonly #clocks = new TickingClocks();
  readonly lobby: Lobby;
  readonly invites: RaceInvites;
  readonly solo: SoloRaces;
  readonly forTournaments: TournamentRaces;

  constructor(store: Store, tracks: Tracks) {
    this.#store = store;
    this.#book = new RaceBook(store);
    this.lobby = new Lobby(store, tracks, this.#book);
    this.invites = new RaceInvites(store, this.#book);
    this.solo = new SoloRaces(store, tracks, this.#book);
    this.forTournaments = new TournamentRaces(this, this.#book);
  }

  get(code: string): Promise<RaceRecord> {
    return this.#book.get(code);
  }

  freeCode(): Promise<string> {
    return this.#book.freeCode();
  }

  async move(token: string, code: string, turn: number, accel: Accel): Promise<RaceRecord> {
    return this.#play(code, turn, accel, token);
  }

  /** Plans the next move of the device's car, or drops the plan. Nobody else gets to see it. */
  async premove(token: string, code: string, step: number, accel: Accel | null): Promise<RaceRecord> {
    const race = await this.#book.get(code);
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
    return this.#book.save({ ...race, seats: race.seats.map((s, i) => (i !== seat ? s : { ...withoutPremove(s), ...(accel && { premove: { accel, crash } }) })) });
  }

  /**
   * Starts or pauses the clock of the current car. It only ticks for a person, and only while someone who
   * plays in the race is looking at it. Call after every change to a race and whenever a device comes or goes.
   */
  async runClock(race: RaceRecord, watched: boolean): Promise<RaceRecord> {
    const drivers = race.seats.filter((s, i) => s.owner !== null && race.status === 'racing' && this.isStillIn(race, i)).length;
    // In a tournament everyone who stays away is soon out of the race, and the others wait for its result.
    const isIdle = !race.tournament && race.clock !== undefined && race.clock.idle >= IDLE_ROUNDS * drivers;
    const tick = watched && race.status === 'racing' && !race.waiting && race.clock !== undefined && !isIdle && race.seats[stateOf(race).current]!.owner !== null;
    if (tick === this.#clocks.has(race)) return race;
    if (tick) {
      this.#clocks.start(race);
      return race;
    }
    const left = this.#clocks.left(race);
    this.#clocks.stop(race);
    return race.clock ? this.#book.save({ ...race, clock: { ...race.clock, left } }) : race;
  }

  /** Pauses every clock and saves the time left. Call before the server stops, since a clock ticks only in memory. */
  async restClocks(): Promise<void> {
    for (const code of this.#clocks.codes()) {
      const race = await this.#store.races.find(code);
      if (race) await this.runClock(race, false);
    }
  }

  /** Milliseconds until the current car runs out of time, or null while no clock is ticking. */
  timeLeft(race: RaceRecord): number | null {
    return this.#clocks.has(race) ? this.#clocks.left(race)[stateOf(race).current]! : null;
  }

  /** Lets the current car roll on when its time is up. Changes nothing when it is not. */
  async timeUp(code: string): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    const left = this.timeLeft(race);
    if (left === null || left > 0) return race;
    const state = stateOf(race);
    return this.#apply(race, state, rollOn(state), true);
  }

  /** Call when players have dropped out: ends the race when one is left, or lets a car without a driver roll on. */
  async playOn(before: RaceRecord): Promise<RaceRecord> {
    // Not coming to a race costs no rating. Giving up in the middle of one does.
    const race = withWalkover(before.moves.length === 0 && before.seats.some((s) => s.out) ? { ...before, rated: false } : before);
    if (race.status === 'over') {
      this.#clocks.stop(race);
      return this.#finish(race, stateOf(race));
    }
    if (race.waiting) return this.#book.save(race);
    const state = stateOf(race);
    return race.seats[state.current]!.out ? this.#apply(race, state, rollOn(state), false) : this.#book.save(race);
  }

  /** Takes a player who has left out of a running race, with every car they still drive. */
  async dropOut(code: string, owner: string): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    return race.status === 'racing' ? this.playOn(withoutPlayer(race, owner)) : race;
  }

  /** Whether a car of a running race has not given up or finished. */
  isStillIn(race: RaceRecord, seat: number): boolean {
    return !race.seats[seat]!.out && stateOf(race).cars[seat]!.finishedPast === null;
  }

  /** Takes a car out of the race. It rolls on by itself, and the race ends when one car is left or only AI cars are. */
  async giveUp(token: string, code: string, seat: number): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    if (race.status !== 'racing') throw new UserError('This race is not running.');
    if (race.solo || race.tournament) throw new UserError(race.solo ? 'Nobody waits for you here, so you can just leave.' : 'Leave the tournament to give up.');
    if (race.seats[seat]?.owner !== token) throw new UserError('That is not your car.');
    if (!this.isStillIn(race, seat)) throw new UserError('Your car has no more turns in this race.');
    return this.playOn({ ...race, seats: race.seats.map((s, i) => (i === seat ? { ...withoutPremove(s), out: true } : s)) });
  }

  async playAi(code: string, turn: number, accel: Accel): Promise<RaceRecord> {
    return this.#play(code, turn, accel, null);
  }

  async #play(code: string, turn: number, accel: Accel, owner: string | null): Promise<RaceRecord> {
    const race = await this.#book.get(code);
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
    // A car without a driver rolls on by itself, which says nothing about whether somebody is there.
    if (clock && race.seats[player]!.out) clock = { ...clock, expired: clock.expired.filter((i) => i !== player) };
    else if (clock && limit && race.seats[player]!.owner !== null) {
      const left = this.#clocks.left(race);
      left[player] = Math.min(left[player]! + limit.perTurn * 1000, limit.start * 1000);
      clock = { left, idle: expired ? clock.idle + 1 : 0, expired: [...clock.expired.filter((i) => i !== player), ...(expired ? [player] : [])] };
    }
    this.#clocks.stop(race);
    const seats = race.seats.map((s, i) => (i === player ? withoutPremove(s) : s));
    if (race.tournament && expired) {
      const missed = (seats[player]!.missed ?? 0) + 1;
      seats[player] = { ...seats[player]!, missed, ...(missed >= MISSED_TURNS_ALLOWED && next.cars[player]!.finishedPast === null && { out: true }) };
    } else if (seats[player]!.missed) seats[player] = { ...seats[player]!, missed: 0 };
    const moved = withWalkover({ ...race, seats, moves: [...race.moves, accel], ...(clock && { clock }), status: isOver(next) ? 'over' : 'racing' });
    if (moved.status === 'over') return this.#finish(moved, next);
    if (moved.status === 'racing' && seats[next.current]!.out) return this.#apply(moved, next, rollOn(next), false);
    return (await this.#playPremove(moved, next)) ?? this.#book.save(moved);
  }

  /** Saves a finished race together with everything that follows from it. */
  #finish(race: RaceRecord, state: RaceState): Promise<RaceRecord> {
    return this.#store.together(async (inside) => {
      const bests = await saveBestRuns(inside, race, state);
      const unlocks = await countRace(inside, { ...race, bests }, state);
      const saved: RaceRecord = { ...race, bests, unlocks, ...(race.rated && { results: await rate(inside, race) }), updatedAt: Date.now() };
      await inside.races.save(saved);
      return saved;
    });
  }

  /** Makes the planned move of the car that is up now, if it has one. A plan that another car got in the way of is dropped. */
  async #playPremove(race: RaceRecord, state: RaceState): Promise<RaceRecord | null> {
    const premove = race.status === 'over' ? undefined : race.seats[state.current]!.premove;
    if (!premove) return null;
    const { kind } = moveOptions(state).find((o) => same(o.accel, premove.accel))!;
    // A car that got boxed in would crash, which its player did not sign up for.
    if (kind === 'safe' || (kind === 'crash' && premove.crash)) return this.#apply(race, state, premove.accel, false);
    return this.#book.save({ ...race, seats: race.seats.map((s, i) => (i === state.current ? { ...withoutPremove(s), premoveLost: true } : s)) });
  }

  async undo(token: string, code: string, turn: number): Promise<RaceRecord> {
    // A best run stays saved when its last move is taken back. Nothing is left to chance, so the same moves always lead there again.
    const { bests: _, unlocks: __, ...race } = await this.#book.get(code);
    if (turn !== race.moves.length) throw new UserError('The race has moved on. Try again.');
    if (race.walkover) throw new UserError('The race is over, since everyone else is out.');
    if (race.clock) throw new UserError('Moves cannot be taken back in a race against the clock.');
    const last = race.status === 'lobby' ? null : lastHumanMove(race);
    if (last?.owner !== token) throw new UserError('Only the player who moved last can take that move back.');
    const seats = race.seats.map((s) => (s.owner === token ? withoutPremove(s) : s));
    return this.#book.save({ ...race, seats, moves: race.moves.slice(0, last.index), status: 'racing' });
  }

  async rematch(token: string, code: string): Promise<RaceRecord> {
    const race = await this.#book.get(code);
    requireHost(race, token);
    if (race.status !== 'over') throw new UserError('Finish this race first.');
    if (race.tournament) throw new UserError('A race in a tournament has no rematch.');
    // Alone it goes on against the best run so far, unless it was a friend's.
    const ghost = race.solo && !race.ghost?.friend ? ghostOf(await bestRun(this.#store, token, race.track, race.laps, race.cars !== undefined), token) : {};
    const next = await withBuilds(this.#store, rematchOf(race));
    return this.#book.save({ ...next, ...ghost, ...freshClock(next), status: 'racing' });
  }

  backToLobby(token: string, code: string, isHere: (owner: string) => boolean): Promise<RaceRecord> {
    return backToLobby(this.#book, token, code, isHere);
  }

  /** The race as one device gets to see it. */
  view(race: RaceRecord, token: string, isConnected: (token: string) => boolean, watchers = 0, waitLeft = 0, outIn?: (owner: string) => number | null): Promise<RaceView> {
    return viewRace(this.#store, this.#clocks, race, token, isConnected, watchers, waitLeft, outIn);
  }

  /** The races that a list can show. Read once for all devices, since every one of them gets a list. */
  recent(): Promise<RaceRecord[]> {
    return this.#store.races.recent(LISTED_RACES);
  }
}
