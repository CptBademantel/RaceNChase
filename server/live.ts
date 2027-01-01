import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ServerMessage } from '../shared/protocol.ts';
import type { Accounts } from './accounts.ts';
import { addressOf } from './address.ts';
import { AiDriver, type InTurn } from './ai-driver.ts';
import { keepClean } from './clean-up.ts';
import { Drawings } from './drawings.ts';
import { UserError } from './errors.ts';
import { serveGarmin, type AnswerGarmin } from './garmin.ts';
import type { Guests } from './guests.ts';
import { accountScreens } from './live/accounts.ts';
import { adminScreens } from './live/admin.ts';
import { chatScreens } from './live/chat.ts';
import { friendScreens } from './live/friends.ts';
import { garminScreens } from './live/garmin.ts';
import { guestScreens } from './live/guests.ts';
import { leavingScreens } from './live/leaving.ts';
import { MessageLimits } from './live/limits.ts';
import { listScreens } from './live/lists.ts';
import type { Client, Live, LiveBase, LiveParts } from './live/live.ts';
import { messageHandler } from './live/messages.ts';
import { presence } from './live/presence.ts';
import { raceScreens } from './live/races.ts';
import { tournamentScreens } from './live/tournaments.ts';
import { sessionScreens } from './live/sessions.ts';
import { trackScreens } from './live/tracks.ts';
import { watchScreens } from './live/watching.ts';
import { parseMessage } from './messages.ts';
import type { Races } from './races.ts';
import type { Store } from './store.ts';
import type { Tournaments } from './tournaments.ts';
import type { Tracks } from './tracks.ts';

const HEARTBEAT = 30_000;
/** What one address can have open at once. */
const MAX_CONNECTIONS = 40;
/** What everyone together can have open. More would slow the game down for those who are playing. */
const MAX_ALL_CONNECTIONS = 2000;

/** Puts together what the features in live/ do. */
function connectParts(base: LiveBase): Live {
  const live = { ...base } as Live;
  const parts: LiveParts = {
    ...accountScreens(live),
    ...adminScreens(live),
    ...chatScreens(live),
    ...friendScreens(live),
    ...garminScreens(),
    ...guestScreens(live),
    ...leavingScreens(live),
    ...listScreens(live),
    ...presence(live),
    ...raceScreens(live),
    ...sessionScreens(live),
    ...tournamentScreens(live),
    ...trackScreens(live),
    ...watchScreens(live),
  };
  return Object.assign(live, parts);
}

/** Keeps every open browser in step with the races on the server. */
export function serveLive(
  http: Server, races: Races, tournaments: Tournaments, tracks: Tracks, accounts: Accounts, guests: Guests, store: Store,
  { guestIdsAfter, aiPause, comeBackTime, behindProxy, development }: { guestIdsAfter: number; aiPause: number; comeBackTime: number; behindProxy: boolean; development: boolean },
): { garmin: AnswerGarmin; close: () => Promise<void> } {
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
  const sendError = (client: Client, error: unknown): void => {
    if (error instanceof UserError) return send(client, { type: 'error', message: error.message });
    report(error);
    send(client, { type: 'error', message: 'Something went wrong on the server.' });
  };
  const ai: AiDriver = new AiDriver(races, aiPause, (race) => live.update(race), inTurn);
  const drawings = new Drawings();
  const live: Live = connectParts({ clients, send, sendError, isConnected, inTurn, report, ai, races, tournaments, tracks, drawings, accounts, guests, guestIdsAfter, store, comeBackTime });
  const handle = messageHandler(live);
  const limits = new MessageLimits();
  // At home nobody has to make room for strangers, so everything stays there.
  const stopCleaning = behindProxy ? keepClean(store, inTurn, report) : () => {};

  wss.on('connection', (socket: WebSocket, address: string | null) => {
    const client: Client = { socket, address, device: null, session: null, token: null, code: null, tournament: null, playerSearch: '', olderRaces: [], toldLists: '', alive: true, toldMe: 'null' };
    clients.add(client);
    socket.on('pong', () => (client.alive = true));
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      if (!clients.delete(client) || !client.token) return;
      const { token } = client;
      void inTurn(async () => {
        await live.refreshPresence(token);
        await live.lookedAway(token, client);
        live.refreshMe();
      }).catch(report);
    });
    socket.on('message', (data) => {
      const verdict = limits.check(client);
      if (verdict === 'hang up') return socket.terminate();
      const message = parseMessage(String(data));
      /** The browser ignores news about races until this comes, so it has to come whatever happens to the message. */
      const answerVisit = (): void => {
        if ((message?.type === 'open' || message?.type === 'close') && message.visit !== undefined) send(client, { type: 'visit', visit: message.visit });
      };
      if (verdict === 'too much') {
        answerVisit();
        return send(client, { type: 'error', message: 'That was too much at once. Wait a minute.' });
      }
      if (!message) return send(client, { type: 'error', message: 'The server did not understand that. Reload the page.' });
      void inTurn(async () => {
        answerVisit();
        await handle(client, message);
        // A move, a line in the chat or a look at best runs changes nothing about friends, and the end of a race is covered by update.
        if (message.type !== 'move' && message.type !== 'premove' && message.type !== 'say' && message.type !== 'bestRuns') live.refreshMe();
      }).catch((error: unknown) => sendError(client, error));
    });
  });

  const hasRoom = (address: string | null): boolean =>
    clients.size < MAX_ALL_CONNECTIONS && (address === null || [...clients].filter((c) => c.address === address).length < MAX_CONNECTIONS);

  const garmin = serveGarmin(live, hasRoom, (link, address) => wss.emit('connection', link.asSocket, address), behindProxy);

  // Vite uses the same port for its own live reload during development, so only take our path.
  http.on('upgrade', (request, socket, head) => {
    // Not with new URL, which throws on an address like "//". Out here that would end the whole server.
    const [path] = (request.url ?? '/').split('?');
    if (path !== '/ws') {
      if (!development || request.headers['sec-websocket-protocol'] === undefined) socket.destroy();
      return;
    }
    const address = behindProxy ? addressOf(request.headers['x-forwarded-for']) : null;
    if (!hasRoom(address)) return void socket.destroy();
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
    garmin: garmin.answer,
    close: async () => {
      garmin.close();
      clearInterval(heartbeat);
      live.stopChecking();
      live.stopCarryingOver();
      limits.close();
      stopCleaning();
      const open = [...clients];
      clients.clear();
      for (const client of open) client.socket.terminate();
      wss.close();
      // Before anything that takes a while, since the clocks go on until then.
      await inTurn(() => races.restClocks()).catch(report);
      await ai.close();
      await drawings.close();
      await queue;
      await live.stopRefreshing();
      await live.stopLists();
      live.stopClocks();
      live.stopWaiting();
      live.stopLeaving();
    },
  };
}
