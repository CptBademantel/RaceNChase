import type { LoginRequest, MeView } from '../../shared/protocol.ts';
import { accountOf, newSession, ownerKey } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { playsIn } from '../races/seats.ts';
import { mayWatch } from '../races/watching.ts';
import type { RaceRecord } from '../store.ts';
import { requireAccount, type Client, type Guest, type Handlers, type Live } from './live.ts';

/** How long to wait for more news before friends hear of it, in milliseconds. */
const REFRESH_PAUSE = 50;

/** Knows who each browser belongs to, and shows them their account. */
export interface AccountScreens {
  readonly hello: (client: Client, device: string, session: string | null) => Promise<void>;
  readonly startSession: (device: string, session: string) => void;
  readonly identify: () => Promise<void>;
  readonly refreshMe: () => void;
  readonly stopRefreshing: () => Promise<void>;
}

export function accountScreens(live: Live): AccountScreens {
  const { clients, store, accounts, races, tournaments } = live;

  const viewMe = async (client: Client, online: ReadonlyMap<string, RaceRecord | null>): Promise<MeView | null> => {
    const { token } = client;
    const id = accountOf(token);
    const account = id === null ? null : await store.accounts.find(id);
    if (!account || !token) return null;
    const { friends, asked, asking } = await accounts.friends(account.id);
    const [own, ...others] = await store.ratings.of([account.id, ...friends.map((f) => f.id)]);
    const lobby = client.code === null ? null : ((await store.races.find(client.code)) ?? (await store.tournaments.find(client.code)));
    const friendKeys = await live.friendsOf(token);
    /** The race a friend plays in, as far as this account may know of it. */
    const raceOf = (owner: string): { race: string | null; watch: boolean } => {
      const theirs = online.get(owner);
      if (!theirs || !mayWatch(theirs, token, friendKeys)) return { race: null, watch: false };
      return { race: theirs.code, watch: theirs.status === 'racing' && !playsIn(theirs, token) };
    };
    return {
      name: account.name,
      settings: account.settings,
      ratings: own!,
      garage: { ...(await store.garage.picked([account.id]))[0]!, deeds: await store.garage.deeds(account.id) },
      friends: friends.map((f, i) => ({ name: f.name, online: online.has(ownerKey(f.id)), ...raceOf(ownerKey(f.id)), ratings: others[i]! })),
      asked: asked.map((a) => a.name),
      asking: asking.map((a) => a.name),
      invites: [...(await races.invites.for(account.id)), ...(await tournaments.invitesFor(account.id))],
      // Only the own friends, since the others may not want strangers to know their names.
      invited: friends.flatMap((f) => {
        const invite = lobby?.invites?.find((i) => i.account === f.id);
        return invite ? [{ name: f.name, declined: invite.declined === true }] : [];
      }),
      admin: account.admin ? await live.viewAdmin(online, client.playerSearch) : null,
    };
  };

  /** Tells every logged in browser what is new about its friends, invites and ratings. Only reads, so it needs no turn of its own. */
  const sendMe = async (): Promise<void> => {
    if (![...clients].some((c) => accountOf(c.token) !== null || c.toldMe !== 'null')) return;
    const online = await live.whereabouts();
    for (const c of clients) {
      if (!c.token) continue;
      const { token } = c;
      const me = await viewMe(c, online);
      // It logged in or out in the meantime, which showed it everything anew.
      if (c.token !== token) continue;
      const text = JSON.stringify(me);
      if (text === c.toldMe) continue;
      c.toldMe = text;
      live.send(c, { type: 'me', me });
    }
  };

  let timer: NodeJS.Timeout | null = null;
  let refreshing: Promise<void> = Promise.resolve();

  /**
   * Call after anything that friends could see. This looks at everyone who is online, which takes a while on a
   * full server. So it happens beside the races instead of holding them up, and once for all that comes together.
   */
  const refreshMe = (): void => {
    timer ??= setTimeout(() => {
      refreshing = refreshing.then(() => {
        timer = null;
        return sendMe();
      }).catch(live.report);
    }, REFRESH_PAUSE);
  };

  const stopRefreshing = (): Promise<void> => {
    clearTimeout(timer ?? undefined);
    return refreshing;
  };

  /** Who a browser is: its account, or else a guest, or null when this server wants a login first. */
  const ownerOf = async (device: string, session: string | null): Promise<string | null> => {
    const account = session === null ? null : await accounts.of(session);
    return account ? ownerKey(account.id) : accounts.inviteOnly ? null : live.guests.ownerOf(device);
  };

  /** Shows a browser the start of everything, or only that it has to log in. */
  const greet = async (client: Client, token: string | null): Promise<void> => {
    client.token = token;
    if (!token) {
      Object.assign(client, { code: null, tournament: null, toldMe: 'null' });
      return live.send(client, { type: 'locked' });
    }
    const me = await viewMe(client, await live.whereabouts());
    client.toldMe = JSON.stringify(me);
    live.send(client, { type: 'welcome', tracks: await live.tracksOf(token), me });
    await live.sendList(client, token, await races.recent(), await tournaments.recent());
  };

  /** The first message of every browser: says who it is. */
  const hello = async (client: Client, device: string, session: string | null): Promise<void> => {
    client.device = device;
    // Logins from before there were sessions hang on the device.
    client.session = session !== null && (await accounts.of(session)) ? session : (await accounts.of(device)) ? device : null;
    const token = await ownerOf(device, client.session);
    await greet(client, token);
    return token ? live.refreshPresence(token) : undefined;
  };

  /** Gives every open page of a browser the secret of its new login. Call `identify` next. */
  const startSession = (device: string, session: string): void => {
    for (const c of clients) {
      if (c.device !== device) continue;
      c.session = session;
      live.send(c, { type: 'session', token: session });
    }
  };

  /** Call after a login or logout: finds out anew who each open page belongs to and shows it what is theirs. */
  const identify = async (): Promise<void> => {
    const changed = new Set<string>();
    for (const c of clients) {
      if (!c.device) continue;
      const before = { token: c.token, code: c.code, tournament: c.tournament };
      const token = await ownerOf(c.device, c.session);
      if (token === before.token) continue;
      if (before.token) changed.add(before.token);
      if (token) changed.add(token);
      if (!before.token || !token) {
        await greet(c, token);
        if (before.token) await live.lookedAway(before.token, before);
        continue;
      }
      c.token = token;
      live.send(c, { type: 'tracks', tracks: await live.tracksOf(token) });
    }
    // Who plays and who only watches may both have changed.
    const affected = [...clients].filter((c) => c.token && changed.has(c.token));
    for (const code of new Set(affected.flatMap((c) => (c.tournament ? [] : (c.code ?? []))))) {
      const race = await store.races.find(code);
      if (race) await live.sendRace(race);
    }
    for (const code of new Set(affected.flatMap((c) => c.tournament ?? []))) await live.refreshTournament(code);
    for (const token of changed) await live.refreshPresence(token);
    await live.sendLists();
    refreshMe();
  };

  return { hello, startSession, identify, refreshMe, stopRefreshing };
}

/** All that a browser can do without a login on a server that wants one. Everything else belongs in the other lists. */
export function loginMessages(live: Live): Handlers<Exclude<LoginRequest['type'], 'hello'>, Guest> {
  const requireGuest = ({ account }: Guest): void => {
    if (account !== null) throw new UserError('Log out first.');
  };
  return {
    register: async (m, by) => {
      requireGuest(by);
      const session = newSession();
      await live.accounts.register(by.device, m.name, m.pin, m.link ?? null, by.client.address, session);
      live.startSession(by.device, session);
      return live.identify();
    },
    login: async (m, by) => {
      requireGuest(by);
      const { code, tournament, address } = by.client;
      const session = newSession();
      await live.accounts.logIn(by.device, m.name, m.pin, code, tournament, address, session);
      live.startSession(by.device, session);
      return live.identify();
    },
    usePinLink: async (m, by) => {
      requireGuest(by);
      const session = newSession();
      await live.accounts.usePinLink(by.device, m.link, m.pin, by.client.address, session);
      live.startSession(by.device, session);
      return live.identify();
    },
  };
}

export const accountMessages = (live: Live): Handlers<'logout' | 'changePin' | 'saveSettings'> => ({
  logout: async (_, { client }) => {
    if (client.session !== null) await live.accounts.logOut(client.session);
    return live.identify();
  },
  saveSettings: async (m, by) => {
    await live.store.accounts.saveSettings(requireAccount(by), m);
    live.send(by.client, { type: 'settingsSaved' });
    // The other devices of the account take them over right away.
    live.refreshMe();
  },
  changePin: async (m, by) => {
    const session = newSession();
    await live.accounts.changePin(by.device, requireAccount(by), m.old, m.pin, session);
    live.startSession(by.device, session);
    live.send(by.client, { type: 'pinChanged' });
    return live.identify();
  },
});
