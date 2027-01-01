import { listRaces } from '../races/view.ts';
import type { RaceRecord, TournamentRecord } from '../store.ts';
import type { Client, Live } from './live.ts';
import { refresher } from './refresh.ts';

/** Keeps the lists on the start page up to date. */
export interface ListScreens {
  /** Call after anything that changes them. They go out a moment later. */
  readonly refreshLists: () => void;
  /** Sends them right away to somebody who comes to the start page. */
  readonly sendList: (c: Client, token: string) => Promise<void>;
  readonly stopLists: () => Promise<void>;
}

export function listScreens(live: Live): ListScreens {
  const { clients, races, tournaments } = live;

  const listsFor = async (c: Client, token: string, recent: readonly RaceRecord[], cups: readonly TournamentRecord[]) => {
    const older = c.olderRaces.filter((race) => !recent.some((r) => r.code === race.code));
    return [
      { type: 'races', races: listRaces(token, await live.friendsOf(token), [...recent, ...older], live.isLive) },
      { type: 'tournaments', tournaments: tournaments.list(token, cups) },
    ] as const;
  };

  const sendLists = async (): Promise<void> => {
    if (![...clients].some((c) => c.token && !c.code)) return;
    const recent = await races.recent();
    const cups = await tournaments.recent();
    for (const c of clients) {
      const { token } = c;
      if (!token || c.code) continue;
      const lists = await listsFor(c, token, recent, cups);
      const text = JSON.stringify(lists);
      // It may have gone elsewhere in the meantime.
      if (c.token !== token || c.code || text === c.toldLists) continue;
      c.toldLists = text;
      for (const list of lists) live.send(c, list);
    }
  };

  const sendList = async (c: Client, token: string): Promise<void> => {
    // On a busy server the own races are soon no longer among the latest.
    c.olderRaces = await live.store.races.unfinishedOf(token);
    const lists = await listsFor(c, token, await races.recent(), await tournaments.recent());
    c.toldLists = JSON.stringify(lists);
    for (const list of lists) live.send(c, list);
  };

  const { refresh, stop } = refresher(sendLists, () => clients.size, live.report);
  return { refreshLists: refresh, sendList, stopLists: stop };
}
