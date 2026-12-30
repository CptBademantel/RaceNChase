import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { AiDriver } from './ai-driver.ts';
import { parseMessage } from './messages.ts';
import { UserError } from './errors.ts';
import { mayWatch, playsIn, type Races } from './races.ts';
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
const NO_WATCHING = 'Only the players can see this race.';

/** Keeps every open browser in step with the races on the server. */
export function serveLive(http: Server, races: Races, tracks: Tracks, store: Store, aiPause: number): { close: () => Promise<void> } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const clients = new Set<Client>();

  const send = (client: Client, message: ServerMessage): void => {
    if (client.socket.readyState === client.socket.OPEN) client.socket.send(JSON.stringify(message));
  };
  const isConnected = (token: string): boolean => [...clients].some((c) => c.token === token);

  /** Whether one of the players has the race on the screen. */
  const isLive = (race: RaceRecord): boolean => [...clients].some((c) => c.code === race.code && playsIn(race, c.token));
  /** How many devices look at a running race without a seat in it. */
  const watchersOf = (race: RaceRecord): number =>
    race.status === 'lobby' ? 0 : new Set([...clients].filter((c) => c.code === race.code && !playsIn(race, c.token)).map((c) => c.token)).size;

  /** The timer that ends the current turn of each race against the clock. */
  const timers = new Map<string, NodeJS.Timeout>();
  /** Lets the clock tick or rest, whichever is right now, and sets the timer to match. */
  const keepTime = (before: RaceRecord): RaceRecord => {
    const race = races.runClock(before, isLive(before));
    clearTimeout(timers.get(race.code));
    timers.delete(race.code);
    const left = races.timeLeft(race);
    if (left !== null) timers.set(race.code, setTimeout(() => update(races.timeUp(race.code)), left));
    return race;
  };

  /** Shows a race to every device that looks at it, or only to the one given. */
  const sendRace = (before: RaceRecord, only?: string): void => {
    const race = keepTime(before);
    // Whoever only looked at the lobby has to go when a race without spectators starts.
    for (const c of clients) {
      if (!c.token || c.code !== race.code || mayWatch(race, c.token)) continue;
      c.code = null;
      send(c, { type: 'closed' });
      send(c, { type: 'error', message: NO_WATCHING });
    }
    const watchers = watchersOf(race);
    for (const c of clients) {
      if (c.token && c.code === race.code && (!only || c.token === only)) send(c, { type: 'race', race: races.view(race, c.token, isConnected, watchers) });
    }
  };
  /** Tells everyone at a race how many are watching, without touching anything else on their screen. */
  const sendWatchers = (race: RaceRecord): void => {
    const watchers = watchersOf(race);
    for (const c of clients) if (c.token && c.code === race.code) send(c, { type: 'watchers', code: race.code, watchers });
  };
  const sendLists = (): void => {
    for (const c of clients) if (c.token && !c.code) send(c, { type: 'races', races: races.list(c.token, isLive) });
  };
  const sendTracks = (): void => {
    for (const c of clients) if (c.token) send(c, { type: 'tracks', tracks: tracks.list(c.token) });
  };
  const update = (race: RaceRecord): void => {
    sendRace(race);
    sendLists();
    ai.wake(race);
  };
  const ai = new AiDriver(races, aiPause, update);
  /** Shows other players that a device came or went. */
  const refreshPresence = (token: string): void => {
    for (const code of new Set([...clients].flatMap((c) => c.code ?? []))) {
      const race = store.race(code);
      if (race?.seats.some((s) => s.owner === token)) sendRace(race);
    }
  };

  /** Call when a device has stopped looking at a race, since the clock rests once every player has. */
  const lookedAway = (token: string, code: string | null): void => {
    const race = code === null ? null : store.race(code);
    if (!race) return;
    if (!playsIn(race, token)) return sendWatchers(race);
    sendRace(race);
    sendLists();
  };

  const handle = (client: Client, message: ClientMessage): void => {
    if (message.type === 'hello') {
      client.token = message.token;
      send(client, { type: 'welcome', tracks: tracks.list(message.token) });
      send(client, { type: 'races', races: races.list(message.token, isLive) });
      refreshPresence(message.token);
      return;
    }
    const { token } = client;
    if (!token) return;

    const show = (race: RaceRecord): void => {
      const before = client.code;
      client.code = race.code;
      update(race);
      if (before !== race.code) lookedAway(token, before);
    };
    /** Shows a race to somebody without a seat. The players only get a new number of watchers. */
    const watch = (race: RaceRecord): void => {
      const before = client.code;
      client.code = race.code;
      send(client, { type: 'race', race: races.view(race, token, isConnected, watchersOf(race)) });
      sendWatchers(race);
      if (before !== race.code) lookedAway(token, before);
    };
    const goHome = (): void => {
      const before = client.code;
      client.code = null;
      send(client, { type: 'races', races: races.list(token, isLive) });
      lookedAway(token, before);
    };

    switch (message.type) {
      case 'create':
        return show(races.create(token, message.trackId, message.laps, message.time, message.zones, message.names));
      case 'join':
        return show(races.join(token, message.code, message.names));
      case 'open':
        try {
          const race = races.get(message.code);
          if (!mayWatch(race, token)) throw new UserError(NO_WATCHING);
          return playsIn(race, token) ? show(race) : watch(race);
        } catch (error) {
          const before = client.code;
          client.code = null;
          send(client, { type: 'closed' });
          lookedAway(token, before);
          throw error;
        }
      case 'close':
        return goHome();
      case 'saveTrack': {
        const { id } = tracks.save(token, message.id, message.draft);
        sendTracks();
        return send(client, { type: 'trackSaved', id });
      }
      case 'deleteTrack':
        tracks.delete(token, message.id);
        return sendTracks();
    }

    const { code } = client;
    if (!code) return;
    switch (message.type) {
      case 'leave': {
        const race = races.leave(token, code);
        if (race) sendRace(race);
        for (const c of clients) {
          if (c.code === code && (c.token === token || !race)) {
            c.code = null;
            send(c, { type: 'closed' });
          }
        }
        return sendLists();
      }
      case 'addAi':
        return show(races.addAi(token, code, message.level));
      case 'removeAi':
        return show(races.removeAi(token, code, message.seat));
      case 'setColor':
        return show(races.setColor(token, code, message.seat, message.color));
      case 'setWatch':
        return show(races.setWatch(token, code, message.watch));
      case 'start':
        return show(races.start(token, code));
      case 'move':
        return show(races.move(token, code, message.turn, message.accel));
      case 'premove': {
        const { length } = races.get(code).moves;
        const race = races.premove(token, code, message.step, message.accel);
        // Others learn nothing about a plan, not even that there is one.
        return race.moves.length === length ? sendRace(race, token) : show(race);
      }
      case 'undo':
        return show(races.undo(token, code, message.turn));
      case 'rematch':
        return show(races.rematch(token, code));
    }
  };

  wss.on('connection', (socket) => {
    const client: Client = { socket, token: null, code: null, alive: true };
    clients.add(client);
    socket.on('pong', () => (client.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      if (!clients.delete(client) || !client.token) return;
      refreshPresence(client.token);
      lookedAway(client.token, client.code);
    });
    socket.on('message', (data) => {
      const message = parseMessage(String(data));
      if (!message) return send(client, { type: 'error', message: 'The server did not understand that. Reload the page.' });
      try {
        handle(client, message);
      } catch (error) {
        if (error instanceof UserError) return send(client, { type: 'error', message: error.message });
        console.error(error);
        send(client, { type: 'error', message: 'Something went wrong on the server.' });
      }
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
      for (const timer of timers.values()) clearTimeout(timer);
      const open = [...clients];
      clients.clear();
      for (const client of open) client.socket.terminate();
      wss.close();
      await ai.close();
    },
  };
}
