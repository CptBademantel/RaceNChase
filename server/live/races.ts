import { UserError } from '../errors.ts';
import { playsIn } from '../races/seats.ts';
import { mayWatch } from '../races/watching.ts';
import { DELETED, type RaceRecord } from '../store.ts';
import { NEEDS_ACCOUNT } from './garage.ts';
import { requireAccount, type Handlers, type Live, type ScreenHandlers, type Visitor } from './live.ts';
import { WAIT } from './tournaments.ts';
import { noWatching } from './watching.ts';

/** Keeps the races on the screens up to date, and their clocks running. */
export interface RaceScreens {
  readonly sendRace: (before: RaceRecord, only?: string) => Promise<void>;
  readonly update: (before: RaceRecord) => Promise<void>;
  readonly showRace: (by: Visitor, race: RaceRecord) => Promise<void>;
  readonly requireEveryone: (code: string, token: string) => Promise<void>;
  readonly stopClocks: () => void;
}

export function raceScreens(live: Live): RaceScreens {
  const { clients, races, tournaments, store } = live;

  /** The timer that ends the current turn of each race against the clock. */
  const timers = new Map<string, NodeJS.Timeout>();

  /** Lets the clock tick or rest, whichever is right now, and sets the timer to match. */
  const keepTime = async (before: RaceRecord): Promise<RaceRecord> => {
    // In a tournament others wait for the result, so one of them is enough to keep the clock going.
    const tournament = before.tournament ? await store.tournaments.find(before.tournament.code) : null;
    const race = await races.runClock(before, tournament ? live.isAnyoneAt(tournament) : live.isLive(before));
    clearTimeout(timers.get(race.code));
    timers.delete(race.code);
    const left = races.timeLeft(race);
    if (left !== null) timers.set(race.code, setTimeout(() => void live.inTurn(async () => {
      // An admin may have deleted it.
      if (await store.races.find(race.code)) await update(await races.timeUp(race.code));
    }).catch(live.report), left));
    return race;
  };

  /** Shows a race to every device that looks at it, or only to the one given. */
  const sendRace = async (before: RaceRecord, only?: string): Promise<void> => {
    const race = await keepTime(before);
    live.checkPlayers(race);
    await live.sendAway(race);
    const watchers = live.watchersOf(race);
    for (const c of clients) {
      if (c.token && c.code === race.code && (!only || c.token === only)) live.send(c, { type: 'race', race: await races.view(race, c.token, live.isConnected, watchers, live.waitLeft(race.tournament?.code ?? '') ?? WAIT, live.outIn(race)) });
    }
  };

  const update = async (before: RaceRecord): Promise<void> => {
    const isReady = before.waiting && before.seats.every((s) => s.owner === null || s.out || [...clients].some((c) => c.token === s.owner && c.code === before.code));
    const race = isReady ? await races.forTournaments.begin(before.code, () => true) : before;
    const tournament = before.waiting ? await store.tournaments.find(before.tournament!.code) : null;
    if (tournament) await live.keepWaiting(tournament);
    await sendRace(race);
    if (!race.tournament) await live.sendLists();
    else if (race.status === 'over') {
      const after = await tournaments.record(race);
      if (after) await live.sendTournament(after);
    }
    if (race.status === 'over') live.refreshMe();
    live.ai.wake(race);
  };

  /** Shows a race to one of its players, and what changed in it to everyone else who looks at it. */
  const showRace = async ({ client, token }: Visitor, race: RaceRecord): Promise<void> => {
    const before = live.lookAt(client, race.code, race.tournament?.code ?? null);
    await update(race);
    // The clocks of the other races run again when somebody is back.
    if (race.tournament && before.tournament !== race.tournament.code) await live.refreshTournament(race.tournament.code);
    if (before.code !== race.code) await live.sendChat(client, race);
    if (before.code !== race.code) await live.lookedAway(token, before);
  };

  /** Otherwise a rated race could be won against somebody who has gone. */
  const requireEveryone = async (code: string, token: string): Promise<void> => {
    const race = await races.get(code);
    const away = race.seats.find((s) => s.owner !== DELETED && ![...clients].some((c) => c.token === s.owner && c.code === code));
    if (away && (await races.view(race, token, live.isConnected)).rated) {
      throw new UserError(`${away.name} is not here. A rated race starts when everyone has it open.`);
    }
  };

  const stopClocks = (): void => {
    for (const timer of timers.values()) clearTimeout(timer);
  };

  return { sendRace, update, showRace, requireEveryone, stopClocks };
}

/** What works on every page. */
export const raceMessages = (live: Live): Handlers<'create' | 'join' | 'open' | 'close'> => ({
  create: async (m, by) => {
    if (m.cars !== undefined && m.cars !== 'same') requireAccount(by, NEEDS_ACCOUNT);
    return live.showRace(by, await live.races.lobby.create(by.token, m.trackId, m.laps, m.time, m.zones, m.names, m.rated, m.cars));
  },
  join: async (m, by) => {
    if (await live.tournaments.find(m.code)) return live.showTournament(by, await live.tournaments.join(by.token, m.code, m.names));
    return live.showRace(by, await live.races.lobby.join(by.token, m.code, m.names));
  },
  open: async (m, by) => {
    const { client, token } = by;
    try {
      const tournament = await live.tournaments.find(m.code);
      if (tournament) return await live.showTournament(by, tournament);
      const race = await live.races.get(m.code);
      if (!mayWatch(race, token, await live.friendsOf(token))) throw new UserError(noWatching(race));
      // Nobody came to this race, so there is nothing to see.
      const instead = race.walkover?.length === 0 ? await live.tournaments.find(race.tournament!.code) : null;
      if (instead) return await live.showTournament(by, instead);
      return await (playsIn(race, token) ? live.showRace(by, race) : live.watch(by, race));
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      const before = live.lookAt(client, null, null);
      live.send(client, { type: 'closed' });
      await live.lookedAway(token, before);
      throw error;
    }
  },
  close: async (_, { client, token }) => {
    const before = live.lookAt(client, null, null);
    await live.sendList(client, token, await live.races.recent(), await live.tournaments.recent());
    return live.lookedAway(token, before);
  },
});

/** What works while a race is on the screen. `code` is that race. */
export const raceScreenMessages = (live: Live): ScreenHandlers<'leave' | 'addAi' | 'removeAi' | 'setColor' | 'start' | 'move' | 'premove' | 'undo' | 'giveUp' | 'rematch' | 'backToLobby'> => ({
  leave: async (_, { token }, code) => {
    const race = await live.races.lobby.leave(token, code);
    if (race) await live.sendRace(race);
    for (const c of live.clients) {
      if (c.code === code && (c.token === token || !race)) {
        c.code = null;
        live.send(c, { type: 'closed' });
      }
    }
    return live.sendLists();
  },
  addAi: async (m, by, code) => live.showRace(by, await live.races.lobby.addAi(by.token, code, m.level)),
  removeAi: async (m, by, code) => live.showRace(by, await live.races.lobby.removeAi(by.token, code, m.seat)),
  setColor: async (m, by, code) => live.showRace(by, await live.races.lobby.setColor(by.token, code, m.seat, m.color)),
  start: async (_, by, code) => {
    await live.requireEveryone(code, by.token);
    return live.showRace(by, await live.races.lobby.start(by.token, code));
  },
  move: async (m, by, code) => live.showRace(by, await live.races.move(by.token, code, m.turn, m.accel)),
  premove: async (m, by, code) => {
    const { length } = (await live.races.get(code)).moves;
    const race = await live.races.premove(by.token, code, m.step, m.accel);
    // Others learn nothing about a plan, not even that there is one.
    return race.moves.length === length ? live.sendRace(race, by.token) : live.showRace(by, race);
  },
  undo: async (m, by, code) => live.showRace(by, await live.races.undo(by.token, code, m.turn)),
  giveUp: async (m, by, code) => live.showRace(by, await live.races.giveUp(by.token, code, m.seat)),
  rematch: async (_, by, code) => {
    await live.requireEveryone(code, by.token);
    return live.showRace(by, await live.races.rematch(by.token, code));
  },
  backToLobby: async (_, by, code) =>
    live.showRace(by, await live.races.backToLobby(by.token, code, (owner) => [...live.clients].some((c) => c.token === owner && c.code === code))),
});
