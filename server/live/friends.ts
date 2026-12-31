import { accountOf, ownerKey } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { playsIn } from '../races/seats.ts';
import type { RaceRecord } from '../store.ts';
import { requireAccount, type Handlers, type Live } from './live.ts';

/** Knows who is friends with whom, and where they are. */
export interface FriendScreens {
  readonly friendsOf: (token: string) => Promise<ReadonlySet<string>>;
  readonly friendsChanged: () => Promise<void>;
  readonly whereabouts: () => Promise<Map<string, RaceRecord | null>>;
}

export function friendScreens(live: Live): FriendScreens {
  const { clients, accounts, store } = live;

  /** The friends of each owner, as owners. Kept because lists go out after every move. Emptied when a friendship changes. */
  const friendsKept = new Map<string, ReadonlySet<string>>();

  const friendsOf = async (token: string): Promise<ReadonlySet<string>> => {
    const kept = friendsKept.get(token);
    if (kept) return kept;
    const id = accountOf(token);
    if (id === null) return new Set();
    const friends = new Set((await accounts.friends(id)).friends.map((f) => ownerKey(f.id)));
    friendsKept.set(token, friends);
    return friends;
  };

  /** Call when a friendship began or ended, since that can decide who may watch. */
  const friendsChanged = async (): Promise<void> => {
    friendsKept.clear();
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
      const race = await store.races.find(code);
      if (race?.watch !== 'friends') continue;
      await live.sendAway(race);
      live.sendWatchers(race);
    }
    await live.sendLists();
  };

  /** Everyone who is online, with the race they have on screen and play in, for their friends to see. */
  const whereabouts = async (): Promise<Map<string, RaceRecord | null>> => {
    const shown = new Map<string, RaceRecord | null>();
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) shown.set(code, await store.races.find(code));
    const result = new Map<string, RaceRecord | null>();
    for (const c of clients) {
      if (!c.token) continue;
      const race = c.code === null ? null : shown.get(c.code);
      result.set(c.token, race && playsIn(race, c.token) ? race : (result.get(c.token) ?? null));
    }
    return result;
  };

  return { friendsOf, friendsChanged, whereabouts };
}

export const friendMessages = (live: Live): Handlers<'addFriend' | 'removeFriend' | 'invite' | 'declineInvite'> => {
  /** Friends see each other's drawn tracks. */
  const tracks = async (token: string, friends: ReadonlySet<string>): Promise<void> => {
    if (live.tracks.areForFriends) await live.sendTracksTo(new Set([token, ...friends]));
  };

  return {
    addFriend: async (m, by) => {
      await live.accounts.addFriend(requireAccount(by), m.name);
      await live.friendsChanged();
      return tracks(by.token, await live.friendsOf(by.token));
    },
    removeFriend: async (m, by) => {
      const before = await live.friendsOf(by.token);
      await live.accounts.removeFriend(requireAccount(by), m.name);
      await live.friendsChanged();
      return tracks(by.token, before);
    },
    /** Into the lobby on the screen, which can be that of a race or of a tournament. */
    invite: async (m, by) => {
      const { code, tournament } = by.client;
      if (!code) return;
      const id = requireAccount(by);
      const friend = (await live.accounts.friends(id)).friends.find((f) => f.name === m.name);
      if (!friend) throw new UserError('You can only invite friends.');
      const { name } = (await live.store.accounts.find(id))!;
      return code === tournament ? live.tournaments.invite(by.token, code, name, friend.id) : live.races.invites.add(by.token, code, name, friend.id);
    },
    declineInvite: async (m, by) => {
      await live.tournaments.declineInvite(requireAccount(by), m.code);
      return live.races.invites.decline(requireAccount(by), m.code);
    },
  };
};
