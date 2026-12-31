import { CAR_COLORS, type AiLevel, type CarColor, type InviteView, type TournamentSummary, type TournamentView } from '../shared/protocol.ts';
import { MAX_LAPS, MAX_PLAYERS } from '../shared/rules/race.ts';
import type { TimeMode } from '../shared/rules/time.ts';
import { withZones, zoneKindsOf, type Track, type ZoneKind } from '../shared/rules/track.ts';
import {
  cupOf, drawBracket, drawHeats, MAX_ENTRANTS, MAX_ROUNDS, MAX_TOURNAMENT_NAME, MIN_ENTRANTS, nextDuels, type Heat, type TournamentFormat,
} from '../shared/rules/tournament.ts';
import { accountOf } from './accounts.ts';
import { UserError } from './errors.ts';
import { countCup } from './garage.ts';
import type { Races } from './races.ts';
import { aiName } from './races/ai-names.ts';
import { levelsOf, type AiAhead } from './races/ai.ts';
import { openInvite, withDeclined, withInvite } from './races/invites.ts';
import { seatsFor } from './races/seats.ts';
import { placesOf } from './races/state.ts';
import type { Entrant, RaceRecord, Seat, Store, TournamentHeat, TournamentRecord } from './store.ts';
import type { Tracks } from './tracks.ts';

const LISTED_TOURNAMENTS = 10;

const hostOf = (t: TournamentRecord): string | null => t.entrants.find((e) => e.owner !== null && !e.left)?.owner ?? null;

const colorOf = (entrant: number): CarColor => CAR_COLORS[entrant % CAR_COLORS.length]!;

const isRunning = (heat: TournamentHeat): boolean => heat.code !== null && heat.places === null;

/** Where the next round takes place. */
const nextTrack = (t: TournamentRecord): Track => t.tracks[t.rounds.length % t.tracks.length]!;

/** The races of the current round that are not over. */
export const openRaces = (t: TournamentRecord): string[] => (t.rounds.at(-1) ?? []).filter(isRunning).map((heat) => heat.code!);

/** What a change did: the tournament, and the races that it opened or changed. */
export interface Change {
  readonly tournament: TournamentRecord;
  readonly races: readonly RaceRecord[];
}

/** All tournament actions. Like in Races, only one may run at a time. */
export class Tournaments {
  readonly #store: Store;
  readonly #races: Races;
  readonly #tracks: Tracks;

  constructor(store: Store, races: Races, tracks: Tracks) {
    this.#store = store;
    this.#races = races;
    this.#tracks = tracks;
  }

  find(code: string): Promise<TournamentRecord | null> {
    return this.#store.tournaments.find(code.toUpperCase());
  }

  async create(token: string, options: { name: string; format: TournamentFormat; trackIds: readonly string[]; laps: number; time: TimeMode; zones: readonly ZoneKind[]; rated: boolean; player: string }): Promise<TournamentRecord> {
    const { format, trackIds, laps, time, zones, rated } = options;
    const host = await this.#toEntrant([options.player], token);
    const name = options.name.trim().replace(/\s+/g, ' ') || cupOf(host.name);
    if (name.length > MAX_TOURNAMENT_NAME) throw new UserError(`The name can have at most ${MAX_TOURNAMENT_NAME} characters.`);
    if (trackIds.length < 1 || trackIds.length > MAX_ROUNDS) throw new UserError(`Choose 1 to ${MAX_ROUNDS} tracks.`);
    if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
    if (time === 'none') throw new UserError('A tournament needs a time limit, so nobody can hold it up.');
    const tracks = [];
    for (const id of trackIds) tracks.push(withZones(await this.#tracks.get(id), zones));
    return this.#save({ code: await this.#races.freeCode(), name, format, status: 'lobby', tracks, laps, time, rated, entrants: [host], rounds: [], updatedAt: 0 });
  }

  async join(token: string, code: string, names: readonly string[]): Promise<TournamentRecord> {
    const t = await this.#lobby(code);
    if (t.entrants.some((e) => e.owner === token)) throw new UserError('You are already in this tournament.');
    return this.#add(t, await this.#toEntrant(names, token));
  }

  async addAi(token: string, code: string, level: AiLevel): Promise<TournamentRecord> {
    const t = await this.#lobby(code);
    this.#requireHost(t, token);
    return this.#add(t, { name: aiName(t.entrants), owner: null, ai: level });
  }

  /** Asks a friend into the lobby. The caller makes sure that they are friends. */
  async invite(token: string, code: string, from: string, account: number): Promise<void> {
    const t = await this.#lobby(code);
    if (!t.entrants.some((e) => e.owner === token)) throw new UserError('Join the tournament before you invite others.');
    if (t.entrants.some((e) => accountOf(e.owner) === account)) throw new UserError('They are already in this tournament.');
    if (t.entrants.length >= MAX_ENTRANTS) throw new UserError('That tournament is full.');
    const invites = withInvite(t, account, from);
    if (invites !== t.invites) await this.#save({ ...t, invites });
  }

  async declineInvite(account: number, code: string): Promise<void> {
    const t = await this.#store.tournaments.find(code);
    if (t?.status !== 'lobby' || !t.invites) return;
    await this.#save({ ...t, invites: withDeclined(t.invites, account) });
  }

  async invitesFor(account: number): Promise<InviteView[]> {
    return (await this.#store.tournaments.inviting(account)).flatMap((t) => {
      const invite = openInvite(t, account);
      if (!invite || t.entrants.length >= MAX_ENTRANTS || t.entrants.some((e) => accountOf(e.owner) === account)) return [];
      return [{ code: t.code, from: invite.from, tournament: t.name, trackName: '', laps: t.laps, time: t.time }];
    });
  }

  /** Quits. Returns null when nobody was left to play and the tournament is gone. */
  async leave(token: string, code: string): Promise<Change | null> {
    const t = await this.#get(code);
    return this.#withdraw(t, t.entrants.findIndex((e) => e.owner === token && !e.left));
  }

  async remove(token: string, code: string, entrant: number): Promise<Change | null> {
    const t = await this.#get(code);
    this.#requireHost(t, token);
    if (t.entrants[entrant]?.owner !== token && (await this.#isInRatedRace(t, entrant))) {
      throw new UserError(`${t.entrants[entrant]!.name} is in a rated race. You can remove them when it is over.`);
    }
    return this.#withdraw(t, entrant);
  }

  /** Whether taking a player out would now decide a race that changes ratings. Before the first move it only makes the race unrated. */
  async #isInRatedRace(t: TournamentRecord, entrant: number): Promise<boolean> {
    const heat = t.rounds.at(-1)?.find((h) => isRunning(h) && h.cars.includes(entrant));
    if (!heat) return false;
    const race = await this.#races.get(heat.code!);
    return race.status === 'racing' && race.rated === true && race.moves.length > 0 && this.#races.isStillIn(race, heat.cars.indexOf(entrant));
  }

  /** Opens the races of the next round. When the host is away, any other player may do it. */
  async startRound(token: string, code: string, isConnected: (owner: string) => boolean): Promise<Change> {
    const t = await this.#get(code);
    if (!this.#mayStart(t, token, isConnected)) throw new UserError('Only the host can start the next round.');
    if (t.status !== 'lobby' && t.status !== 'break') throw new UserError('This round is still going on.');
    if (t.entrants.length < MIN_ENTRANTS) throw new UserError(`A tournament needs at least ${MIN_ENTRANTS} players.`);
    return this.#advance(t);
  }

  /** What the AI can get ready for during the lobby, a break or a round: the track of the next round. */
  aiAhead(t: TournamentRecord): AiAhead[] {
    const isLastRound = t.format === 'knockout' ? t.rounds.at(-1)?.length === 1 : t.rounds.length >= t.tracks.length;
    if (t.status === 'over' || isLastRound) return [];
    return levelsOf(t.entrants).map((level) => ({ config: { track: nextTrack(t), laps: t.laps, players: 2 }, player: 0, level }));
  }

  /** Writes down the result of a race that is over. */
  async record(race: RaceRecord): Promise<TournamentRecord | null> {
    const t = race.tournament ? await this.#store.tournaments.find(race.tournament.code) : null;
    if (!t || race.status !== 'over' || !openRaces(t).includes(race.code)) return t;
    const places = placesOf(race);
    const round = t.rounds.at(-1)!.map((heat) => (heat.code === race.code ? { ...heat, places } : heat));
    return this.#settle({ ...t, rounds: [...t.rounds.slice(0, -1), round] });
  }

  view(t: TournamentRecord, token: string, isConnected: (owner: string) => boolean, waiting: number | null): TournamentView {
    return {
      code: t.code,
      name: t.name,
      format: t.format,
      status: t.status,
      trackNames: t.tracks.map((track) => track.name),
      zones: zoneKindsOf(t.tracks),
      laps: t.laps,
      time: t.time,
      rated: t.rated,
      entrants: t.entrants.map((e, i) => ({
        name: e.name,
        yours: e.owner === token,
        connected: e.owner === null || isConnected(e.owner),
        ai: e.ai ?? null,
        account: accountOf(e.owner) !== null,
        color: colorOf(i),
        left: e.left === true,
      })),
      rounds: t.rounds,
      waiting,
      youHost: hostOf(t) === token,
      canStart: this.#mayStart(t, token, isConnected),
    };
  }

  recent(): Promise<TournamentRecord[]> {
    return this.#store.tournaments.recent(LISTED_TOURNAMENTS);
  }

  /** Everything that is still going on, plus this device's own tournaments. */
  list(token: string, recent: readonly TournamentRecord[]): TournamentSummary[] {
    return recent
      .map((t) => ({
        code: t.code,
        name: t.name,
        format: t.format,
        status: t.status,
        players: t.entrants.length,
        full: t.entrants.length >= MAX_ENTRANTS,
        yours: t.entrants.some((e) => e.owner === token),
      }))
      .filter((t) => t.yours || t.status !== 'over');
  }

  /** One player per device: races of a round run at the same time, and a device can only show one. */
  async #toEntrant(names: readonly string[], owner: string): Promise<Entrant> {
    if (names.length > 1) throw new UserError('In a tournament every player needs their own device.');
    return { name: (await seatsFor(this.#store, names, owner))[0]!.name, owner };
  }

  async #get(code: string): Promise<TournamentRecord> {
    const t = await this.find(code);
    if (!t) throw new UserError('There is no tournament with that code.');
    return t;
  }

  async #lobby(code: string): Promise<TournamentRecord> {
    const t = await this.#get(code);
    if (t.status !== 'lobby') throw new UserError('That tournament has already started. You can still watch it.');
    return t;
  }

  #requireHost(t: TournamentRecord, token: string): void {
    if (hostOf(t) !== token) throw new UserError('Only the host can do that.');
  }

  #mayStart(t: TournamentRecord, token: string, isConnected: (owner: string) => boolean): boolean {
    const host = hostOf(t);
    if (host === token) return true;
    return host !== null && t.status === 'break' && !isConnected(host) && t.entrants.some((e) => e.owner === token && !e.left);
  }

  async #add(t: TournamentRecord, entrant: Entrant): Promise<TournamentRecord> {
    if (t.entrants.length >= MAX_ENTRANTS) throw new UserError('That tournament is full.');
    return this.#save({ ...t, entrants: [...t.entrants, entrant] });
  }

  async #withdraw(t: TournamentRecord, index: number): Promise<Change | null> {
    const entrant = t.entrants[index];
    if (!entrant || entrant.left) throw new UserError('That player is not in this tournament.');
    if (t.status === 'over') throw new UserError('This tournament is over.');
    if (t.status === 'lobby') {
      const entrants = t.entrants.filter((_, i) => i !== index);
      if (entrants.some((e) => e.owner !== null)) return { tournament: await this.#save({ ...t, entrants }), races: [] };
      await this.#store.tournaments.delete(t.code);
      return null;
    }
    const { owner } = entrant;
    if (owner === null) throw new UserError('AI cars stay until the end.');
    const rest: TournamentRecord = { ...t, entrants: t.entrants.map((e, i) => (i === index ? { ...e, left: true } : e)) };
    const heat = t.rounds.at(-1)!.find((h) => isRunning(h) && h.cars.includes(index));
    // The race tells `record` when it is over because of this.
    if (heat) return { tournament: await this.#save(rest), races: [await this.#races.forTournaments.retire(heat.code!, owner)] };
    // With one player left in a bracket, the rounds that remain have nothing to decide.
    if (t.status === 'break' && t.format === 'knockout' && this.#stillIn(rest).length < 2) return this.#advance(rest);
    return { tournament: await this.#settle(rest), races: [] };
  }

  /** The players who can still race in the next round. */
  #stillIn(t: TournamentRecord): number[] {
    const active = t.entrants.flatMap((e, i) => (e.left ? [] : [i]));
    if (t.format === 'championship' || t.rounds.length === 0) return active;
    const next = nextDuels(t.rounds.at(-1)!, (i) => active.includes(i)).flatMap((heat) => heat.cars);
    return active.filter((i) => next.includes(i));
  }

  /** Draws the next round and opens its races. Goes on while a round needs no race at all. */
  async #advance(before: TournamentRecord): Promise<Change> {
    let t = before;
    const opened: RaceRecord[] = [];
    do {
      const track = nextTrack(t);
      const heats: TournamentHeat[] = [];
      for (const heat of this.#draw(t, Math.min(MAX_PLAYERS, track.starts.length))) {
        if (heat.cars.length < 2 || heat.cars.includes(null)) {
          heats.push({ ...heat, code: null });
          continue;
        }
        const race = await this.#races.forTournaments.create({ code: t.code, name: t.name, round: t.rounds.length + 1 }, track, t.laps, t.time, t.rated, this.#seats(t, heat.cars as number[]));
        opened.push(race);
        heats.push({ ...heat, code: race.code });
      }
      t = await this.#settle({ ...t, rounds: [...t.rounds, heats] });
    } while (t.status === 'break' && opened.length === 0);
    return { tournament: t, races: opened };
  }

  #draw(t: TournamentRecord, perRace: number): Heat[] {
    if (t.format === 'championship') return drawHeats(this.#stillIn(t), perRace, t.rounds);
    return t.rounds.length === 0 ? drawBracket(this.#stillIn(t)) : nextDuels(t.rounds.at(-1)!, (i) => !t.entrants[i]!.left);
  }

  /** Players keep their color through the tournament, unless two in the same race share one. */
  #seats(t: TournamentRecord, cars: readonly number[]): Seat[] {
    const colors: CarColor[] = [];
    for (const car of cars) {
      const own = colorOf(car);
      colors.push(colors.includes(own) ? CAR_COLORS.find((c) => !colors.includes(c) && !cars.some((other) => colorOf(other) === c))! : own);
    }
    return cars.map((car, i) => {
      const { name, owner, ai } = t.entrants[car]!;
      const account = accountOf(owner);
      return { name, owner, ...(ai && { ai }), ...(account !== null && { account }), color: colors[i]! };
    });
  }

  /** Works out whether the round and the tournament go on, and saves. */
  async #settle(t: TournamentRecord): Promise<TournamentRecord> {
    const isDecided = t.format === 'knockout' ? t.rounds.at(-1)!.length === 1 : t.rounds.length >= t.tracks.length || this.#stillIn(t).length < 2;
    const status = openRaces(t).length > 0 ? 'racing' : isDecided || hostOf(t) === null ? 'over' : 'break';
    const saved = await this.#save({ ...t, status });
    await countCup(this.#store, saved);
    return saved;
  }

  async #save(t: TournamentRecord): Promise<TournamentRecord> {
    const saved = { ...t, updatedAt: Date.now() };
    await this.#store.tournaments.save(saved);
    return saved;
  }
}
