import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { AiDriver } from './ai-driver.ts';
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

  const sendRace = (race: RaceRecord): void => {
    for (const c of clients) {
      if (c.token && c.code === race.code) send(c, { type: 'race', race: races.view(race, c.token, isConnected) });
    }
  };
  const sendLists = (): void => {
    for (const c of clients) if (c.token && !c.code) send(c, { type: 'races', races: races.list(c.token) });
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

  const handle = (client: Client, message: ClientMessage): void => {
    if (message.type === 'hello') {
      client.token = message.token;
      send(client, { type: 'welcome', tracks: tracks.list(message.token) });
      send(client, { type: 'races', races: races.list(message.token) });
      refreshPresence(message.token);
      return;
    }
    const { token } = client;
    if (!token) return;

    const show = (race: RaceRecord): void => {
      client.code = race.code;
      update(race);
    };
    const goHome = (): void => {
      client.code = null;
      send(client, { type: 'races', races: races.list(token) });
    };

    switch (message.type) {
      case 'create':
        return show(races.create(token, message.trackId, message.laps, message.names));
      case 'join':
        return show(races.join(token, message.code, message.names));
      case 'open':
        try {
          return show(races.get(message.code));
        } catch (error) {
          client.code = null;
          send(client, { type: 'closed' });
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
      case 'start':
        return show(races.start(token, code));
      case 'move':
        return show(races.move(token, code, message.turn, message.accel));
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
      if (clients.delete(client) && client.token) refreshPresence(client.token);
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
      const open = [...clients];
      clients.clear();
      for (const client of open) client.socket.terminate();
      wss.close();
      await ai.close();
    },
  };
}
