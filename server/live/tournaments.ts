import { WAIT_MINUTES } from '../../shared/rules/tournament.ts';
import type { RaceRecord, TournamentRecord } from '../store.ts';
import { openRaces, type Change } from '../tournaments.ts';
import { requireAccount, type Handlers, type Live, type ScreenHandlers, type Visitor } from './live.ts';

export const WAIT = WAIT_MINUTES * 60_000;

/** Keeps tournaments on the screens up to date, and starts their races when players stay away. */
export interface TournamentScreens {
  readonly waitLeft: (code: string) => number | null;
  readonly isAnyoneAt: (t: TournamentRecord) => boolean;
  readonly isEntrant: (code: string, token: string) => Promise<boolean>;
  readonly keepWaiting: (t: TournamentRecord) => Promise<void>;
  readonly sendTournament: (t: TournamentRecord) => Promise<void>;
  readonly refreshTournament: (code: string | null) => Promise<void>;
  readonly showChange: (change: Change) => Promise<void>;
  readonly showTournament: (by: Visitor, t: TournamentRecord) => Promise<void>;
  readonly stopWaiting: () => void;
}

export function tournamentScreens(live: Live): TournamentScreens {
  const { clients, races, tournaments, store } = live;

  /** The timers that start the races of a round without the players who are missing, by tournament. */
  const waits = new Map<string, { timer: NodeJS.Timeout; end: number }>();

  const waitLeft = (code: string): number | null => {
    const wait = waits.get(code);
    return wait ? Math.max(0, wait.end - performance.now()) : null;
  };

  /** Whether a player looks at the tournament or at any of its races. */
  const isAt = (code: string) => (owner: string): boolean => [...clients].some((c) => c.tournament === code && c.token === owner);

  const isAnyoneAt = (t: TournamentRecord): boolean => t.entrants.some((e) => e.owner !== null && !e.left && isAt(t.code)(e.owner));

  const isEntrant = async (code: string, token: string): Promise<boolean> =>
    (await store.tournaments.find(code))?.entrants.some((e) => e.owner === token) === true;

  const sendTournament = async (t: TournamentRecord): Promise<void> => {
    await keepWaiting(t);
    live.ai.prepare(tournaments.aiAhead(t));
    for (const c of clients) if (c.token && c.code === t.code) live.send(c, { type: 'tournament', tournament: tournaments.view(t, c.token, live.isConnected, waitLeft(t.code)) });
    live.refreshLists();
  };

  const racesOf = async (t: TournamentRecord): Promise<RaceRecord[]> =>
    (await Promise.all(openRaces(t).map((code) => store.races.find(code)))).filter((race) => race !== null);

  /** Sets the timer for missing players while somebody waits for them, and clears it when it has no use. */
  const keepWaiting = async (t: TournamentRecord): Promise<void> => {
    const isNeeded = isAnyoneAt(t) && (await racesOf(t)).some((race) => race.waiting);
    if (isNeeded === waits.has(t.code)) return;
    clearTimeout(waits.get(t.code)?.timer);
    waits.delete(t.code);
    if (!isNeeded) return;
    const start = async (): Promise<void> => {
      waits.delete(t.code);
      const now = await store.tournaments.find(t.code);
      if (!now) return;
      // Everyone gone in the last moment must not cost all of them their race.
      if (isAnyoneAt(now)) for (const race of await racesOf(now)) if (race.waiting) await live.update(await races.forTournaments.begin(race.code, isAt(t.code)));
      await refreshTournament(t.code);
    };
    waits.set(t.code, { timer: setTimeout(() => void live.inTurn(start).catch(live.report), WAIT), end: performance.now() + WAIT });
  };

  /** Call when a player has come to a tournament or gone. Also gets AI cars going again after a restart. */
  const refreshTournament = async (code: string | null): Promise<void> => {
    const t = code === null ? null : await store.tournaments.find(code);
    if (!t) return;
    await keepWaiting(t);
    for (const race of await racesOf(t)) await live.update(race);
    const now = await store.tournaments.find(t.code);
    if (now) await sendTournament(now);
  };

  /** Shows what a change to a tournament did, and takes players to the races that it opened. */
  const showChange = async ({ tournament, races: changed }: Change): Promise<void> => {
    for (const race of changed) {
      if (!race.waiting) continue;
      for (const c of clients) if (c.tournament === tournament.code && race.seats.some((s) => s.owner === c.token)) c.code = race.code;
    }
    await keepWaiting(tournament);
    for (const race of changed) await live.update(race);
    await refreshTournament(tournament.code);
  };

  const showTournament = async ({ client, token }: Visitor, t: TournamentRecord): Promise<void> => {
    const before = live.lookAt(client, t.code, t.code);
    // Somebody who only watches must not disturb the races.
    await (t.entrants.some((e) => e.owner === token) ? refreshTournament(t.code) : sendTournament(t));
    if (before.code !== t.code) await live.lookedAway(token, before);
  };

  const stopWaiting = (): void => {
    for (const { timer } of waits.values()) clearTimeout(timer);
  };

  return { waitLeft, isAnyoneAt, isEntrant, keepWaiting, sendTournament, refreshTournament, showChange, showTournament, stopWaiting };
}

export const tournamentMessages = (live: Live): Handlers<'createTournament'> => ({
  createTournament: async (m, by) => {
    requireAccount(by, 'Log in or create an account to host a tournament.');
    return live.showTournament(by, await live.tournaments.create(by.token, m));
  },
});

/** What works while a tournament is on the screen, but none of its races. `code` is that tournament. */
export function tournamentScreenMessages(live: Live): ScreenHandlers<'leave' | 'removeEntrant' | 'addAi' | 'start'> {
  const withdrawn = async (code: string, change: Change | null, gone: string | null): Promise<void> => {
    for (const c of live.clients) {
      if (c.code !== code || (change && (change.tournament.status !== 'lobby' || c.token !== gone))) continue;
      Object.assign(c, { code: null, tournament: null });
      live.send(c, { type: 'closed' });
    }
    return change ? live.showChange(change) : live.refreshLists();
  };
  return {
    leave: async (_, { token }, code) => withdrawn(code, await live.tournaments.leave(token, code), token),
    removeEntrant: async (m, { token }, code) => {
      const gone = (await live.tournaments.find(code))?.entrants[m.entrant]?.owner ?? null;
      return withdrawn(code, await live.tournaments.remove(token, code, m.entrant), gone);
    },
    addAi: async (m, by, code) => live.showTournament(by, await live.tournaments.addAi(by.token, code, m.level)),
    start: async (_, { token }, code) => live.showChange(await live.tournaments.startRound(token, code, live.isConnected)),
  };
}
