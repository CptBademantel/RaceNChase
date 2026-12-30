import { listRaces } from '../races/view.ts';
import type { RaceRecord, TournamentRecord } from '../store.ts';
import type { Client, Live } from './live.ts';

/** Keeps the lists on the start page up to date. */
export interface ListScreens {
  readonly sendLists: () => Promise<void>;
  readonly sendList: (c: Client, token: string, recent: readonly RaceRecord[], cups: readonly TournamentRecord[]) => Promise<void>;
}

export function listScreens(live: Live): ListScreens {
  const { clients, races, tournaments } = live;

  const sendLists = async (): Promise<void> => {
    if (![...clients].some((c) => c.token && !c.code)) return;
    const recent = await races.recent();
    const cups = await tournaments.recent();
    for (const c of clients) if (c.token && !c.code) await sendList(c, c.token, recent, cups);
  };

  const sendList = async (c: Client, token: string, recent: readonly RaceRecord[], cups: readonly TournamentRecord[]): Promise<void> => {
    live.send(c, { type: 'races', races: listRaces(token, await live.friendsOf(token), recent, live.isLive) });
    live.send(c, { type: 'tournaments', tournaments: tournaments.list(token, cups) });
  };

  return { sendLists, sendList };
}
