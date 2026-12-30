import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { AiDriver, type InTurn } from './ai-driver.ts';
import { parseMessage } from './messages.ts';
import { UserError } from './errors.ts';
import type { Races } from './races.ts';
import type { RaceRecord, Store } from './store.ts';
import type { Tracks } from './tracks.ts';

interface Client {
  readonly socket: WebSocket;
  token: string | null;
  /** The race on this device's screen, if any. */
  code: string | null;
  alive: boolean;
}

const HEARTBEAT = 30_000;

/** Keeps every open browser in step with the races on the server. */
export function serveLive(http: Server, races: Races, tracks: Tracks, store: Store, aiPause: number): { close: () => Promise<void> } {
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

  /** The timer that ends the current turn of each race against the clock. */
  const timers = new Map<string, NodeJS.Timeout>();
  /** Lets the clock tick or rest, whichever is right now, and sets the timer to match. */
  const keepTime = async (before: RaceRecord): Promise<RaceRecord> => {
    const race = await races.runClock(before, [...clients].some((c) => c.code === before.code && before.seats.some((s) => s.owner === c.token)));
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
      if (c.token && c.code === race.code && (!only || c.token === only)) send(c, { type: 'race', race: races.view(race, c.token, isConnected) });
    }
  };
  const sendLists = async (): Promise<void> => {
    if (![...clients].some((c) => c.token && !c.code)) return;
    const recent = await races.recent();
    for (const c of clients) if (c.token && !c.code) send(c, { type: 'races', races: races.list(c.token, recent) });
  };
  const sendTracks = async (): Promise<void> => {
    for (const c of clients) if (c.token) send(c, { type: 'tracks', tracks: await tracks.list(c.token) });
  };
  const update = async (race: RaceRecord): Promise<void> => {
    await sendRace(race);
    await sendLists();
    ai.wake(race);
  };
  const ai = new AiDriver(races, aiPause, update, inTurn);
  /** Shows other players that a device came or went. */
  const refreshPresence = async (token: string): Promise<void> => {
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
      const race = await store.race(code);
      if (race?.seats.some((s) => s.owner === token)) await sendRace(race);
    }
  };

  /** Call when a device has stopped looking at a race, since the clock rests once every player has. */
  const lookedAway = async (code: string | null): Promise<void> => {
    const race = code === null ? null : await store.race(code);
    if (race) await sendRace(race);
  };

  const handle = async (client: Client, message: ClientMessage): Promise<void> => {
    if (message.type === 'hello') {
      client.token = message.token;
      send(client, { type: 'welcome', tracks: await tracks.list(message.token) });
      send(client, { type: 'races', races: races.list(message.token, await races.recent()) });
      return refreshPresence(message.token);
    }
    const { token } = client;
    if (!token) return;

    const show = async (race: RaceRecord): Promise<void> => {
      const before = client.code;
      client.code = race.code;
      await update(race);
      if (before !== race.code) await lookedAway(before);
    };
    const goHome = async (): Promise<void> => {
      const before = client.code;
      client.code = null;
      send(client, { type: 'races', races: races.list(token, await races.recent()) });
      return lookedAway(before);
    };

    switch (message.type) {
      case 'create':
        return show(await races.create(token, message.trackId, message.laps, message.time, message.names));
      case 'join':
        return show(await races.join(token, message.code, message.names));
      case 'open':
        try {
          return show(await races.get(message.code));
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          const before = client.code;
          client.code = null;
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
    const client: Client = { socket, token: null, code: null, alive: true };
    clients.add(client);
    socket.on('pong', () => (client.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      if (!clients.delete(client) || !client.token) return;
      const { token, code } = client;
      void inTurn(async () => {
        await refreshPresence(token);
        await lookedAway(code);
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
      for (const timer of timers.values()) clearTimeout(timer);
    },
  };
}
