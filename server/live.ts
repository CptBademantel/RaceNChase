import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AdminView, ClientMessage, MeView, ServerMessage } from '../shared/protocol.ts';
import { WAIT_MINUTES } from '../shared/rules/tournament.ts';
import { accountOf, ownerKey, type Accounts } from './accounts.ts';
import { addressOf } from './address.ts';
import { AiDriver, type InTurn } from './ai-driver.ts';
import { parseMessage } from './messages.ts';
import { UserError } from './errors.ts';
import { mayWatch, playsIn, type Races } from './races.ts';
import { bestRuns } from './runs.ts';
import type { RaceRecord, Store, TournamentRecord } from './store.ts';
import { openRaces, type Change, type Tournaments } from './tournaments.ts';
import { withZones } from '../shared/rules/track.ts';
import type { Tracks } from './tracks.ts';

interface Client {
  readonly socket: WebSocket;
  /** Where it connects from, or null when that is not known. */
  readonly address: string | null;
  /** The secret of the browser, which stays the same whoever is logged in. */
  device: string | null;
  /** Who owns the seats and tracks of this browser: the account it is logged in to, or else the device itself. Null until it says hello, and on a server that wants a login until then. */
  token: string | null;
  /** The race or tournament on this device's screen, if any. */
  code: string | null;
  /** The tournament that `code` is or belongs to, if any. */
  tournament: string | null;
  alive: boolean;
  /** What it was last told about its account, so it only hears about changes. */
  toldMe: string;
}

const HEARTBEAT = 30_000;
const noWatching = (race: RaceRecord): string =>
  `Only the players${race.watch === 'friends' ? ' and their friends' : ''} can see this race.`;
const WAIT = WAIT_MINUTES * 60_000;
/** What one address can have open at once. */
const MAX_CONNECTIONS = 40;
/** Messages that one address can send in a minute without being logged in. A busy server must not wait for strangers. */
const MAX_STRANGE_MESSAGES = 60;

/** Keeps every open browser in step with the races on the server. */
export function serveLive(
  http: Server, races: Races, tournaments: Tournaments, tracks: Tracks, accounts: Accounts, store: Store,
  { aiPause, behindProxy, development }: { aiPause: number; behindProxy: boolean; development: boolean },
): { close: () => Promise<void> } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const clients = new Set<Client>();

  const send = (client: Client, message: ServerMessage): void => {
    if (client.socket.readyState === client.socket.OPEN) client.socket.send(JSON.stringify(message));
  };
  const isConnected = (token: string): boolean => [...clients].some((c) => c.token === token);

  /**
   * Everything that reads or changes races waits here for its turn. Without that, two moves that arrive
   * together could both be made from the same position, and one would be lost.
   */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn: InTurn = (work) => {
    const done = queue.then(work);
    queue = done.catch(() => {});
    return done;
  };
  const report = (error: unknown): void => console.error(error);
  /** Whether one of the players has the race on the screen. */
  const isLive = (race: RaceRecord): boolean => [...clients].some((c) => c.code === race.code && playsIn(race, c.token));
  /** How many devices look at a running race without a seat in it. */
  const watchersOf = (race: RaceRecord): number =>
    race.status === 'lobby' ? 0 : new Set([...clients].filter((c) => c.code === race.code && !playsIn(race, c.token)).map((c) => c.token)).size;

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

  /** Whether a player looks at the tournament or at any of its races. */
  const isAt = (code: string) => (owner: string): boolean => [...clients].some((c) => c.tournament === code && c.token === owner);
  const isAnyoneAt = (t: TournamentRecord): boolean => t.entrants.some((e) => e.owner !== null && !e.left && isAt(t.code)(e.owner));

  const isEntrant = async (code: string, token: string): Promise<boolean> =>
    (await store.tournaments.find(code))?.entrants.some((e) => e.owner === token) === true;

  /** The timers that start the races of a round without the players who are missing, by tournament. */
  const waits = new Map<string, { timer: NodeJS.Timeout; end: number }>();
  const waitLeft = (code: string): number | null => {
    const wait = waits.get(code);
    return wait ? Math.max(0, wait.end - performance.now()) : null;
  };

  /** The timer that ends the current turn of each race against the clock. */
  const timers = new Map<string, NodeJS.Timeout>();
  /** Lets the clock tick or rest, whichever is right now, and sets the timer to match. */
  const keepTime = async (before: RaceRecord): Promise<RaceRecord> => {
    // In a tournament others wait for the result, so one of them is enough to keep the clock going.
    const tournament = before.tournament ? await store.tournaments.find(before.tournament.code) : null;
    const race = await races.runClock(before, tournament ? isAnyoneAt(tournament) : isLive(before));
    clearTimeout(timers.get(race.code));
    timers.delete(race.code);
    const left = races.timeLeft(race);
    if (left !== null) timers.set(race.code, setTimeout(() => void inTurn(async () => update(await races.timeUp(race.code))).catch(report), left));
    return race;
  };

  /** Closes a race for everyone who may not see it, like those who looked at the lobby of a race without spectators. */
  const sendAway = async (race: RaceRecord): Promise<void> => {
    for (const c of clients) {
      if (!c.token || c.code !== race.code || mayWatch(race, c.token, await friendsOf(c.token))) continue;
      Object.assign(c, { code: null, tournament: null });
      send(c, { type: 'closed' });
      send(c, { type: 'error', message: noWatching(race) });
    }
  };
  /** Shows a race to every device that looks at it, or only to the one given. */
  const sendRace = async (before: RaceRecord, only?: string): Promise<void> => {
    const race = await keepTime(before);
    await sendAway(race);
    const watchers = watchersOf(race);
    for (const c of clients) {
      if (c.token && c.code === race.code && (!only || c.token === only)) send(c, { type: 'race', race: await races.view(race, c.token, isConnected, watchers, waitLeft(race.tournament?.code ?? '') ?? WAIT) });
    }
  };
  /** Tells everyone at a race how many are watching, without touching anything else on their screen. */
  const sendWatchers = (race: RaceRecord): void => {
    const watchers = watchersOf(race);
    for (const c of clients) if (c.token && c.code === race.code) send(c, { type: 'watchers', code: race.code, watchers });
  };
  const sendLists = async (): Promise<void> => {
    if (![...clients].some((c) => c.token && !c.code)) return;
    const recent = await races.recent();
    const cups = await tournaments.recent();
    for (const c of clients) if (c.token && !c.code) await sendList(c, c.token, recent, cups);
  };
  const sendList = async (c: Client, token: string, recent: readonly RaceRecord[], cups: readonly TournamentRecord[]): Promise<void> => {
    send(c, { type: 'races', races: races.list(token, await friendsOf(token), recent, isLive) });
    send(c, { type: 'tournaments', tournaments: tournaments.list(token, cups) });
  };
  const sendTracks = async (): Promise<void> => {
    for (const c of clients) if (c.token) send(c, { type: 'tracks', tracks: await tracks.list(c.token) });
  };
  /** Call when a friendship began or ended, since that can decide who may watch. */
  const friendsChanged = async (): Promise<void> => {
    friendsKept.clear();
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
      const race = await store.races.find(code);
      if (race?.watch !== 'friends') continue;
      await sendAway(race);
      sendWatchers(race);
    }
    await sendLists();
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
  const viewMe = async (client: Client, online: ReadonlyMap<string, RaceRecord | null>): Promise<MeView | null> => {
    const { token } = client;
    const id = accountOf(token);
    const account = id === null ? null : await store.accounts.find(id);
    if (!account || !token) return null;
    const { friends, asked, asking } = await accounts.friends(account.id);
    const [own, ...others] = await store.ratings.of([account.id, ...friends.map((f) => f.id)]);
    const lobby = client.code === null ? null : ((await store.races.find(client.code)) ?? (await store.tournaments.find(client.code)));
    const friendKeys = await friendsOf(token);
    /** The race a friend plays in, as far as this account may know of it. */
    const raceOf = (owner: string): { race: string | null; watch: boolean } => {
      const theirs = online.get(owner);
      if (!theirs || !mayWatch(theirs, token, friendKeys)) return { race: null, watch: false };
      return { race: theirs.code, watch: theirs.status === 'racing' && !playsIn(theirs, token) };
    };
    return {
      name: account.name,
      ratings: own!,
      friends: friends.map((f, i) => ({ name: f.name, online: online.has(ownerKey(f.id)), ...raceOf(ownerKey(f.id)), ratings: others[i]! })),
      asked: asked.map((a) => a.name),
      asking: asking.map((a) => a.name),
      invites: [...(await races.invitesFor(account.id)), ...(await tournaments.invitesFor(account.id))],
      // Only the own friends, since the others may not want strangers to know their names.
      invited: friends.flatMap((f) => {
        const invite = lobby?.invites?.find((i) => i.account === f.id);
        return invite ? [{ name: f.name, declined: invite.declined === true }] : [];
      }),
      admin: account.admin ? await viewAdmin(online) : null,
    };
  };
  const viewAdmin = async (online: { has: (owner: string) => boolean }): Promise<AdminView> => {
    const { invites, accounts: everyone } = await accounts.overview();
    return {
      links: invites.map((i) => ({ id: i.id, kind: i.account === null ? 'account' : 'pin', note: i.note, expiresAt: i.expiresAt })),
      players: everyone.map((a) => ({ name: a.name, online: online.has(ownerKey(a.id)), admin: a.admin, blocked: a.blocked })),
    };
  };
  /** Tells every logged in browser what is new about its friends, invites and ratings. */
  const sendMe = async (): Promise<void> => {
    if (![...clients].some((c) => accountOf(c.token) !== null || c.toldMe !== 'null')) return;
    const online = await whereabouts();
    for (const c of clients) {
      if (!c.token) continue;
      const me = await viewMe(c, online);
      const text = JSON.stringify(me);
      if (text === c.toldMe) continue;
      c.toldMe = text;
      send(c, { type: 'me', me });
    }
  };

  const update = async (before: RaceRecord): Promise<void> => {
    const isReady = before.waiting && before.seats.every((s) => s.owner === null || s.out || [...clients].some((c) => c.token === s.owner && c.code === before.code));
    const race = isReady ? await races.begin(before.code, () => true) : before;
    const tournament = before.waiting ? await store.tournaments.find(before.tournament!.code) : null;
    if (tournament) await keepWaiting(tournament);
    await sendRace(race);
    if (!race.tournament) await sendLists();
    else if (race.status === 'over') {
      const after = await tournaments.record(race);
      if (after) await sendTournament(after);
    }
    if (race.status === 'over') await sendMe();
    ai.wake(race);
  };

  const sendTournament = async (t: TournamentRecord): Promise<void> => {
    await keepWaiting(t);
    ai.prepare(tournaments.aiAhead(t));
    for (const c of clients) if (c.token && c.code === t.code) send(c, { type: 'tournament', tournament: tournaments.view(t, c.token, isConnected, waitLeft(t.code)) });
    await sendLists();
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
      if (isAnyoneAt(now)) for (const race of await racesOf(now)) if (race.waiting) await update(await races.begin(race.code, isAt(t.code)));
      await refreshTournament(t.code);
    };
    waits.set(t.code, { timer: setTimeout(() => void inTurn(start).catch(report), WAIT), end: performance.now() + WAIT });
  };

  /** Call when a player has come to a tournament or gone. Also gets AI cars going again after a restart. */
  const refreshTournament = async (code: string | null): Promise<void> => {
    const t = code === null ? null : await store.tournaments.find(code);
    if (!t) return;
    await keepWaiting(t);
    for (const race of await racesOf(t)) await update(race);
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
    for (const race of changed) await update(race);
    await refreshTournament(tournament.code);
  };
  const ai = new AiDriver(races, aiPause, update, inTurn);
  /** Shows other players that a device came or went. */
  const refreshPresence = async (token: string): Promise<void> => {
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
      const race = await store.races.find(code);
      if (race?.seats.some((s) => s.owner === token)) await sendRace(race);
      const tournament = race ? null : await store.tournaments.find(code);
      if (tournament?.entrants.some((e) => e.owner === token)) await sendTournament(tournament);
    }
  };

  /** Call when a device has stopped looking at a race, since the clock rests once every player has. */
  const lookedAway = async (token: string, { code, tournament }: Pick<Client, 'code' | 'tournament'>): Promise<void> => {
    if (tournament && await isEntrant(tournament, token)) return refreshTournament(tournament);
    const race = code === null ? null : await store.races.find(code);
    if (!race) return;
    if (!playsIn(race, token)) return sendWatchers(race);
    await sendRace(race);
    await sendLists();
  };

  /** Who a browser is: its account, or else the device itself, or null when this server wants a login first. */
  const ownerOf = async (device: string): Promise<string | null> => {
    const account = await accounts.of(device);
    return account ? ownerKey(account.id) : accounts.inviteOnly ? null : device;
  };
  /** Shows a browser the start of everything, or only that it has to log in. */
  const greet = async (client: Client, token: string | null): Promise<void> => {
    client.token = token;
    if (!token) {
      Object.assign(client, { code: null, tournament: null, toldMe: 'null' });
      return send(client, { type: 'locked' });
    }
    const me = await viewMe(client, await whereabouts());
    client.toldMe = JSON.stringify(me);
    send(client, { type: 'welcome', tracks: await tracks.list(token), me });
    await sendList(client, token, await races.recent(), await tournaments.recent());
  };

  /** Call after a login or logout: finds out anew who each open page belongs to and shows it what is theirs. */
  const identify = async (): Promise<void> => {
    const changed = new Set<string>();
    for (const c of clients) {
      if (!c.device) continue;
      const before = { token: c.token, code: c.code, tournament: c.tournament };
      const token = await ownerOf(c.device);
      if (token === before.token) continue;
      if (before.token) changed.add(before.token);
      if (token) changed.add(token);
      if (!before.token || !token) {
        await greet(c, token);
        if (before.token) await lookedAway(before.token, before);
        continue;
      }
      c.token = token;
      send(c, { type: 'tracks', tracks: await tracks.list(token) });
    }
    // Who plays and who only watches may both have changed.
    const affected = [...clients].filter((c) => c.token && changed.has(c.token));
    for (const code of new Set(affected.flatMap((c) => (c.tournament ? [] : (c.code ?? []))))) {
      const race = await store.races.find(code);
      if (race) await sendRace(race);
    }
    for (const code of new Set(affected.flatMap((c) => c.tournament ?? []))) await refreshTournament(code);
    for (const token of changed) await refreshPresence(token);
    await sendLists();
    await sendMe();
  };

  const handle = async (client: Client, message: ClientMessage): Promise<void> => {
    if (message.type === 'hello') {
      const token = await ownerOf(message.token);
      client.device = message.token;
      await greet(client, token);
      return token ? refreshPresence(token) : undefined;
    }
    const { token, device, address } = client;
    if (!device) return;
    const account = accountOf(token);
    const requireAccount = (): number => {
      if (account === null) throw new UserError('Log in first.');
      return account;
    };
    const requireGuest = (): void => {
      if (account !== null) throw new UserError('Log out first.');
    };
    const requireAdmin = async (): Promise<void> => {
      if (!(await store.accounts.find(requireAccount()))?.admin) throw new UserError('Only an admin can do that.');
    };

    // These three are all that a browser can do on a server that wants a login first.
    switch (message.type) {
      case 'register':
        requireGuest();
        await accounts.register(device, message.name, message.pin, message.link ?? null, address);
        return identify();
      case 'login':
        requireGuest();
        await accounts.logIn(device, message.name, message.pin, client.code, client.tournament, address);
        return identify();
      case 'usePinLink':
        requireGuest();
        await accounts.usePinLink(device, message.link, message.pin, address);
        return identify();
    }
    if (!token) return send(client, { type: 'locked' });

    /** Otherwise a rated race could be won against somebody who has gone. */
    const requireEveryone = async (code: string): Promise<void> => {
      const race = await races.get(code);
      const away = race.seats.find((s) => ![...clients].some((c) => c.token === s.owner && c.code === code));
      if (away && (await races.view(race, token, isConnected)).rated) {
        throw new UserError(`${away.name} is not here. A rated race starts when everyone has it open.`);
      }
    };

    /** Changes what this device looks at. Returns what it looked at before. */
    const lookAt = (code: string | null, tournament: string | null): Pick<Client, 'code' | 'tournament'> => {
      const before = { code: client.code, tournament: client.tournament };
      Object.assign(client, { code, tournament });
      return before;
    };
    const show = async (race: RaceRecord): Promise<void> => {
      const before = lookAt(race.code, race.tournament?.code ?? null);
      await update(race);
      // The clocks of the other races run again when somebody is back.
      if (race.tournament && before.tournament !== race.tournament.code) await refreshTournament(race.tournament.code);
      if (before.code !== race.code) await lookedAway(token, before);
    };
    /** Shows a race to somebody without a seat. The players only get a new number of watchers. */
    const watch = async (race: RaceRecord): Promise<void> => {
      const cup = race.tournament?.code ?? null;
      const before = lookAt(race.code, cup);
      const wait = waitLeft(cup ?? '') ?? WAIT;
      send(client, { type: 'race', race: await races.view(race, token, isConnected, watchersOf(race), wait) });
      sendWatchers(race);
      if (cup && before.tournament !== cup && await isEntrant(cup, token)) await refreshTournament(cup);
      if (before.code !== race.code) await lookedAway(token, before);
    };
    const showTournament = async (t: TournamentRecord): Promise<void> => {
      const before = lookAt(t.code, t.code);
      // Somebody who only watches must not disturb the races.
      await (t.entrants.some((e) => e.owner === token) ? refreshTournament(t.code) : sendTournament(t));
      if (before.code !== t.code) await lookedAway(token, before);
    };
    const goHome = async (): Promise<void> => {
      const before = lookAt(null, null);
      await sendList(client, token, await races.recent(), await tournaments.recent());
      return lookedAway(token, before);
    };

    switch (message.type) {
      case 'create':
        return show(await races.create(token, message.trackId, message.laps, message.time, message.zones, message.names, message.rated));
      case 'bestRuns': {
        const { trackId, laps, zones } = message;
        const friends = account === null ? [] : (await accounts.friends(account)).friends;
        const runs = await bestRuns(store, token, friends, withZones(await tracks.get(trackId), zones), laps);
        return send(client, { type: 'bestRuns', trackId, laps, zones, runs });
      }
      case 'solo': {
        const { against } = message;
        const friend = typeof against === 'string' ? null : (await accounts.friends(requireAccount())).friends.find((f) => f.name === against.friend);
        if (friend === undefined) throw new UserError('You can only race the best runs of friends.');
        const rival = friend ? ownerKey(friend.id) : against === 'own' ? token : null;
        return show(await races.solo(token, message.trackId, message.laps, message.time, message.zones, message.name, rival));
      }
      case 'createTournament':
        return showTournament(await tournaments.create(token, message));
      case 'join':
        if (await tournaments.find(message.code)) return showTournament(await tournaments.join(token, message.code, message.names));
        return show(await races.join(token, message.code, message.names));
      case 'open':
        try {
          const tournament = await tournaments.find(message.code);
          if (tournament) return await showTournament(tournament);
          const race = await races.get(message.code);
          if (!mayWatch(race, token, await friendsOf(token))) throw new UserError(noWatching(race));
          // Nobody came to this race, so there is nothing to see.
          const instead = race.walkover?.length === 0 ? await tournaments.find(race.tournament!.code) : null;
          if (instead) return await showTournament(instead);
          return await (playsIn(race, token) ? show(race) : watch(race));
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          const before = lookAt(null, null);
          send(client, { type: 'closed' });
          await lookedAway(token, before);
          throw error;
        }
      case 'close':
        return goHome();
      case 'saveTrack': {
        const { id } = await tracks.save(token, message.id, message.draft);
        await sendTracks();
        return send(client, { type: 'trackSaved', id });
      }
      case 'deleteTrack':
        await tracks.delete(token, message.id);
        return sendTracks();
      case 'logout':
        await accounts.logOut(device);
        return identify();
      case 'changePin':
        await accounts.changePin(device, requireAccount(), message.old, message.pin);
        send(client, { type: 'pinChanged' });
        return identify();
      case 'addFriend':
        await accounts.addFriend(requireAccount(), message.name);
        return friendsChanged();
      case 'removeFriend':
        await accounts.removeFriend(requireAccount(), message.name);
        return friendsChanged();
      case 'declineInvite':
        await tournaments.declineInvite(requireAccount(), message.code);
        return races.declineInvite(requireAccount(), message.code);
      case 'makeLink': {
        await requireAdmin();
        const made = await accounts.invite(message.note);
        return send(client, { type: 'link', kind: 'account', note: message.note, ...made });
      }
      case 'makePinLink': {
        await requireAdmin();
        const { link, expiresAt, name } = await accounts.pinLink(message.name);
        return send(client, { type: 'link', kind: 'pin', note: name, link, expiresAt });
      }
      case 'cancelLink':
        await requireAdmin();
        return accounts.cancelInvite(message.id);
      case 'block':
        await requireAdmin();
        await accounts.block(message.name, message.blocked);
        return identify();
    }

    const { code } = client;
    if (!code) return;
    if (code === client.tournament && message.type !== 'invite') {
      const withdrawn = async (change: Change | null, gone: string | null): Promise<void> => {
        for (const c of clients) {
          if (c.code !== code || (change && (change.tournament.status !== 'lobby' || c.token !== gone))) continue;
          Object.assign(c, { code: null, tournament: null });
          send(c, { type: 'closed' });
        }
        return change ? showChange(change) : sendLists();
      };
      switch (message.type) {
        case 'leave':
          return withdrawn(await tournaments.leave(token, code), token);
        case 'removeEntrant': {
          const gone = (await tournaments.find(code))?.entrants[message.entrant]?.owner ?? null;
          return withdrawn(await tournaments.remove(token, code, message.entrant), gone);
        }
        case 'addAi':
          return showTournament(await tournaments.addAi(token, code, message.level));
        case 'start':
          return showChange(await tournaments.startRound(token, code, isConnected));
        default:
          return;
      }
    }
    switch (message.type) {
      case 'leave': {
        const race = await races.leave(token, code);
        if (race) await sendRace(race);
        for (const c of clients) {
          if (c.code === code && (c.token === token || !race)) {
            c.code = null;
            send(c, { type: 'closed' });
          }
        }
        return sendLists();
      }
      case 'invite': {
        const id = requireAccount();
        const friend = (await accounts.friends(id)).friends.find((f) => f.name === message.name);
        if (!friend) throw new UserError('You can only invite friends.');
        const lobbies = code === client.tournament ? tournaments : races;
        return lobbies.invite(token, code, (await store.accounts.find(id))!.name, friend.id);
      }
      case 'addAi':
        return show(await races.addAi(token, code, message.level));
      case 'removeAi':
        return show(await races.removeAi(token, code, message.seat));
      case 'setColor':
        return show(await races.setColor(token, code, message.seat, message.color));
      case 'setWatch':
        return show(await races.setWatch(token, code, message.watch));
      case 'start':
        await requireEveryone(code);
        return show(await races.start(token, code));
      case 'move':
        return show(await races.move(token, code, message.turn, message.accel));
      case 'premove': {
        const { length } = (await races.get(code)).moves;
        const race = await races.premove(token, code, message.step, message.accel);
        // Others learn nothing about a plan, not even that there is one.
        return race.moves.length === length ? sendRace(race, token) : show(race);
      }
      case 'undo':
        return show(await races.undo(token, code, message.turn));
      case 'rematch':
        await requireEveryone(code);
        return show(await races.rematch(token, code));
    }
  };

  /** Messages of the last minute from people who are not logged in, by address. */
  const strangers = new Map<string, number>();
  const isTooMuch = ({ address, token }: Client): boolean => {
    if (address === null || token !== null) return false;
    const count = (strangers.get(address) ?? 0) + 1;
    strangers.set(address, count);
    return count > MAX_STRANGE_MESSAGES;
  };
  const forgetStrangers = setInterval(() => strangers.clear(), 60_000);

  wss.on('connection', (socket: WebSocket, address: string | null) => {
    const client: Client = { socket, address, device: null, token: null, code: null, tournament: null, alive: true, toldMe: 'null' };
    clients.add(client);
    socket.on('pong', () => (client.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      if (!clients.delete(client) || !client.token) return;
      const { token } = client;
      void inTurn(async () => {
        await refreshPresence(token);
        await lookedAway(token, client);
        await sendMe();
      }).catch(report);
    });
    socket.on('message', (data) => {
      if (isTooMuch(client)) return socket.terminate();
      const message = parseMessage(String(data));
      if (!message) return send(client, { type: 'error', message: 'The server did not understand that. Reload the page.' });
      void inTurn(async () => {
        await handle(client, message);
        // A move or a look at best runs changes nothing about friends, and the end of a race is covered by update.
        if (message.type !== 'move' && message.type !== 'premove' && message.type !== 'bestRuns') await sendMe();
      }).catch((error: unknown) => {
        if (error instanceof UserError) return send(client, { type: 'error', message: error.message });
        report(error);
        send(client, { type: 'error', message: 'Something went wrong on the server.' });
      });
    });
  });

  // Vite uses the same port for its own live reload during development, so only take our path.
  http.on('upgrade', (request, socket, head) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (path !== '/ws') {
      if (!development || request.headers['sec-websocket-protocol'] === undefined) socket.destroy();
      return;
    }
    const address = behindProxy ? addressOf(request.headers['x-forwarded-for']) : null;
    if (address !== null && [...clients].filter((c) => c.address === address).length >= MAX_CONNECTIONS) return void socket.destroy();
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, address));
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) client.socket.terminate();
      client.alive = false;
      client.socket.ping();
    }
  }, HEARTBEAT);

  return {
    close: async () => {
      clearInterval(heartbeat);
      clearInterval(forgetStrangers);
      const open = [...clients];
      clients.clear();
      for (const client of open) client.socket.terminate();
      wss.close();
      await ai.close();
      await queue;
      for (const timer of [...timers.values(), ...[...waits.values()].map((w) => w.timer)]) clearTimeout(timer);
    },
  };
}
