import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { AiDriver, type InTurn } from './ai-driver.ts';
import { WAIT_MINUTES } from '../shared/rules/tournament.ts';
import { parseMessage } from './messages.ts';
import { UserError } from './errors.ts';
import type { Races } from './races.ts';
import type { RaceRecord, Store, TournamentRecord } from './store.ts';
import { openRaces, type Change, type Tournaments } from './tournaments.ts';
import type { Tracks } from './tracks.ts';

interface Client {
  readonly socket: WebSocket;
  token: string | null;
  /** The race or tournament on this device's screen, if any. */
  code: string | null;
  /** The tournament that `code` is or belongs to, if any. */
  tournament: string | null;
  alive: boolean;
}

const HEARTBEAT = 30_000;
const WAIT = WAIT_MINUTES * 60_000;

/** Keeps every open browser in step with the races on the server. */
export function serveLive(http: Server, races: Races, tournaments: Tournaments, tracks: Tracks, store: Store, aiPause: number): { close: () => Promise<void> } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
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

  /** Whether a player looks at the tournament or at any of its races. */
  const isAt = (code: string) => (owner: string): boolean => [...clients].some((c) => c.tournament === code && c.token === owner);
  const isAnyoneAt = (t: TournamentRecord): boolean => t.entrants.some((e) => e.owner !== null && !e.left && isAt(t.code)(e.owner));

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
    const tournament = before.tournament ? await store.tournament(before.tournament.code) : null;
    const watched = tournament ? isAnyoneAt(tournament) : [...clients].some((c) => c.code === before.code && before.seats.some((s) => s.owner === c.token));
    const race = await races.runClock(before, watched);
    clearTimeout(timers.get(race.code));
    timers.delete(race.code);
    const left = races.timeLeft(race);
    if (left !== null) timers.set(race.code, setTimeout(() => void inTurn(async () => update(await races.timeUp(race.code))).catch(report), left));
    return race;
  };

  /** Shows a race to every device that looks at it, or only to the one given. */
  const sendRace = async (before: RaceRecord, only?: string): Promise<void> => {
    const race = await keepTime(before);
    for (const c of clients) {
      if (c.token && c.code === race.code && (!only || c.token === only)) send(c, { type: 'race', race: races.view(race, c.token, isConnected, waitLeft(race.tournament?.code ?? '') ?? WAIT) });
    }
  };
  const sendLists = async (): Promise<void> => {
    if (![...clients].some((c) => c.token && !c.code)) return;
    const recent = await races.recent();
    const cups = await tournaments.recent();
    for (const c of clients) if (c.token && !c.code) sendList(c, c.token, recent, cups);
  };
  const sendList = (c: Client, token: string, recent: readonly RaceRecord[], cups: readonly TournamentRecord[]): void => {
    send(c, { type: 'races', races: races.list(token, recent) });
    send(c, { type: 'tournaments', tournaments: tournaments.list(token, cups) });
  };
  const sendTracks = async (): Promise<void> => {
    for (const c of clients) if (c.token) send(c, { type: 'tracks', tracks: await tracks.list(c.token) });
  };
  const update = async (before: RaceRecord): Promise<void> => {
    const isReady = before.waiting && before.seats.every((s) => s.owner === null || s.out || [...clients].some((c) => c.token === s.owner && c.code === before.code));
    const race = isReady ? await races.begin(before.code, () => true) : before;
    await sendRace(race);
    if (!race.tournament) await sendLists();
    else if (race.status === 'over') {
      const tournament = await tournaments.record(race);
      if (tournament) await sendTournament(tournament);
    }
    ai.wake(race);
  };

  const sendTournament = async (t: TournamentRecord): Promise<void> => {
    await keepWaiting(t);
    for (const c of clients) if (c.token && c.code === t.code) send(c, { type: 'tournament', tournament: tournaments.view(t, c.token, isConnected, waitLeft(t.code)) });
    await sendLists();
  };
  const racesOf = async (t: TournamentRecord): Promise<RaceRecord[]> =>
    (await Promise.all(openRaces(t).map((code) => store.race(code)))).filter((race) => race !== null);

  /** Sets the timer for missing players while somebody waits for them, and clears it when it has no use. */
  const keepWaiting = async (t: TournamentRecord): Promise<void> => {
    const isNeeded = isAnyoneAt(t) && (await racesOf(t)).some((race) => race.waiting);
    if (isNeeded === waits.has(t.code)) return;
    clearTimeout(waits.get(t.code)?.timer);
    waits.delete(t.code);
    if (!isNeeded) return;
    const start = async (): Promise<void> => {
      waits.delete(t.code);
      const now = await store.tournament(t.code);
      if (!now) return;
      // Everyone gone in the last moment must not cost all of them their race.
      if (isAnyoneAt(now)) for (const race of await racesOf(now)) if (race.waiting) await update(await races.begin(race.code, isAt(t.code)));
      await refreshTournament(t.code);
    };
    waits.set(t.code, { timer: setTimeout(() => void inTurn(start).catch(report), WAIT), end: performance.now() + WAIT });
  };

  /** Call when a player has come to a tournament or gone. Also gets AI cars going again after a restart. */
  const refreshTournament = async (code: string | null): Promise<void> => {
    const t = code === null ? null : await store.tournament(code);
    if (!t) return;
    await keepWaiting(t);
    for (const race of await racesOf(t)) await update(race);
    const now = await store.tournament(t.code);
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
      const race = await store.race(code);
      if (race?.seats.some((s) => s.owner === token)) await sendRace(race);
      const tournament = race ? null : await store.tournament(code);
      if (tournament?.entrants.some((e) => e.owner === token)) await sendTournament(tournament);
    }
  };

  /** Call when a device has stopped looking at a race, since the clock rests once every player has. */
  const lookedAway = async ({ code, tournament }: Pick<Client, 'code' | 'tournament'>): Promise<void> => {
    if (tournament) return refreshTournament(tournament);
    const race = code === null ? null : await store.race(code);
    if (race) await sendRace(race);
  };

  const handle = async (client: Client, message: ClientMessage): Promise<void> => {
    if (message.type === 'hello') {
      client.token = message.token;
      send(client, { type: 'welcome', tracks: await tracks.list(message.token) });
      sendList(client, message.token, await races.recent(), await tournaments.recent());
      return refreshPresence(message.token);
    }
    const { token } = client;
    if (!token) return;

    /** Changes what this device looks at. Returns what it looked at before. */
    const lookAt = (code: string | null, tournament: string | null): Pick<Client, 'code' | 'tournament'> => {
      const before = { code: client.code, tournament: client.tournament };
      Object.assign(client, { code, tournament });
      return before;
    };
    const show = async (race: RaceRecord): Promise<void> => {
      const before = lookAt(race.code, race.tournament?.code ?? null);
      await update(race);
      if (before.code !== race.code) await lookedAway(before);
    };
    const showTournament = async ({ code }: TournamentRecord): Promise<void> => {
      const before = lookAt(code, code);
      await refreshTournament(code);
      if (before.tournament !== code) await lookedAway(before);
    };
    const goHome = async (): Promise<void> => {
      const before = lookAt(null, null);
      sendList(client, token, await races.recent(), await tournaments.recent());
      return lookedAway(before);
    };

    switch (message.type) {
      case 'create':
        return show(await races.create(token, message.trackId, message.laps, message.time, message.names));
      case 'createTournament':
        return showTournament(await tournaments.create(token, message));
      case 'join':
        if (await tournaments.find(message.code)) return showTournament(await tournaments.join(token, message.code, message.names));
        return show(await races.join(token, message.code, message.names));
      case 'open':
        try {
          const tournament = await tournaments.find(message.code);
          if (tournament) return showTournament(tournament);
          const race = await races.get(message.code);
          // Nobody came to this race, so there is nothing to see.
          const instead = race.walkover?.length === 0 ? await tournaments.find(race.tournament!.code) : null;
          return instead ? showTournament(instead) : show(race);
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          const before = lookAt(null, null);
          send(client, { type: 'closed' });
          await lookedAway(before);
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
    }

    const { code } = client;
    if (!code) return;
    if (code === client.tournament) {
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
      case 'addAi':
        return show(await races.addAi(token, code, message.level));
      case 'removeAi':
        return show(await races.removeAi(token, code, message.seat));
      case 'setColor':
        return show(await races.setColor(token, code, message.seat, message.color));
      case 'start':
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
        return show(await races.rematch(token, code));
    }
  };

  wss.on('connection', (socket) => {
    const client: Client = { socket, token: null, code: null, tournament: null, alive: true };
    clients.add(client);
    socket.on('pong', () => (client.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      if (!clients.delete(client) || !client.token) return;
      const { token } = client;
      void inTurn(async () => {
        await refreshPresence(token);
        await lookedAway(client);
      }).catch(report);
    });
    socket.on('message', (data) => {
      const message = parseMessage(String(data));
      if (!message) return send(client, { type: 'error', message: 'The server did not understand that. Reload the page.' });
      void inTurn(() => handle(client, message)).catch((error: unknown) => {
        if (error instanceof UserError) return send(client, { type: 'error', message: error.message });
        report(error);
        send(client, { type: 'error', message: 'Something went wrong on the server.' });
      });
    });
  });

  // Vite uses the same port for its own live reload during development, so only take our path.
  http.on('upgrade', (request, socket, head) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (path === '/ws') wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws));
    else if (request.headers['sec-websocket-protocol'] === undefined) socket.destroy();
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
