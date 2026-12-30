import { playsIn } from '../races/seats.ts';
import { mayWatch } from '../races/watching.ts';
import type { RaceRecord } from '../store.ts';
import type { Live, ScreenHandlers, Visitor } from './live.ts';
import { WAIT } from './tournaments.ts';

export const noWatching = (race: RaceRecord): string =>
  `Only the players${race.watch === 'friends' ? ' and their friends' : ''} can see this race.`;

/** Shows races to those who do not play in them, and keeps out those who may not look. */
export interface WatchScreens {
  readonly isLive: (race: RaceRecord) => boolean;
  readonly watchersOf: (race: RaceRecord) => number;
  readonly sendAway: (race: RaceRecord) => Promise<void>;
  readonly sendWatchers: (race: RaceRecord) => void;
  readonly watch: (by: Visitor, race: RaceRecord) => Promise<void>;
}

export function watchScreens(live: Live): WatchScreens {
  const { clients, races } = live;

  /** Whether one of the players has the race on the screen. */
  const isLive = (race: RaceRecord): boolean => [...clients].some((c) => c.code === race.code && playsIn(race, c.token));

  /** How many devices look at a running race without a seat in it. */
  const watchersOf = (race: RaceRecord): number =>
    race.status === 'lobby' ? 0 : new Set([...clients].filter((c) => c.code === race.code && !playsIn(race, c.token)).map((c) => c.token)).size;

  /** Closes a race for everyone who may not see it, like those who looked at the lobby of a race without spectators. */
  const sendAway = async (race: RaceRecord): Promise<void> => {
    for (const c of clients) {
      if (!c.token || c.code !== race.code || mayWatch(race, c.token, await live.friendsOf(c.token))) continue;
      Object.assign(c, { code: null, tournament: null });
      live.send(c, { type: 'closed' });
      live.send(c, { type: 'error', message: noWatching(race) });
    }
  };

  /** Tells everyone at a race how many are watching, without touching anything else on their screen. */
  const sendWatchers = (race: RaceRecord): void => {
    const watchers = watchersOf(race);
    for (const c of clients) if (c.token && c.code === race.code) live.send(c, { type: 'watchers', code: race.code, watchers });
  };

  /** Shows a race to somebody without a seat. The players only get a new number of watchers. */
  const watch = async ({ client, token }: Visitor, race: RaceRecord): Promise<void> => {
    const cup = race.tournament?.code ?? null;
    const before = live.lookAt(client, race.code, cup);
    const wait = live.waitLeft(cup ?? '') ?? WAIT;
    live.send(client, { type: 'race', race: await races.view(race, token, live.isConnected, watchersOf(race), wait, live.outIn(race)) });
    sendWatchers(race);
    if (cup && before.tournament !== cup && await live.isEntrant(cup, token)) await live.refreshTournament(cup);
    if (before.code !== race.code) await live.sendChat(client, race);
    if (before.code !== race.code) await live.lookedAway(token, before);
  };

  return { isLive, watchersOf, sendAway, sendWatchers, watch };
}

export const watchScreenMessages = (live: Live): ScreenHandlers<'setWatch'> => ({
  setWatch: async (m, by, code) => live.showRace(by, await live.races.lobby.setWatch(by.token, code, m.watch)),
});
