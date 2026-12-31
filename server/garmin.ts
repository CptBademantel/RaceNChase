import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ClientMessage } from '../shared/protocol.ts';
import { AddressLimit } from './address-limit.ts';
import { addressOf } from './address.ts';
import { WatchLink, type WatchRequest } from './garmin/link.ts';
import type { Live } from './live/live.ts';
import { parseMessage } from './messages.ts';
import { isObject } from './messages/form.ts';

/** Watches ask here, since they cannot keep a connection open. */
const PATH = '/garmin';
/** A watch that asks nothing for this long is gone, like a page that was closed. In milliseconds. */
const GONE_AFTER = 40_000;
const MAX_BODY = 4096;
const MAX_MESSAGES = 4;
/** Requests from one address in a minute. A watch asks again as soon as it has an answer, which is at most about once a second. */
const MAX_REQUESTS = 400;

/** What a watch can do. The rest needs a browser. */
const ALLOWED: ReadonlySet<ClientMessage['type']> = new Set([
  'open', 'close', 'create', 'join', 'leave', 'addAi', 'start', 'move', 'undo', 'giveUp', 'rematch', 'backToLobby', 'declineInvite', 'logout',
] as const);

/** Answers a request if it is from a watch, and returns whether it was. */
export type AnswerGarmin = (request: IncomingMessage, response: ServerResponse) => boolean;

const isSecret = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

function parseRequest(text: string): WatchRequest | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(m) || !isSecret(m.device)) return null;
  const list = Array.isArray(m.send) ? m.send : [];
  if (list.length > MAX_MESSAGES) return null;
  const send = list.map((one) => parseMessage(JSON.stringify(one)));
  if (!send.every((one) => one !== null && ALLOWED.has(one.type))) return null;
  return {
    device: m.device,
    session: isSecret(m.session) ? m.session : null,
    race: typeof m.race === 'string' ? m.race : null,
    seen: typeof m.seen === 'number' ? m.seen : 0,
    key: typeof m.key === 'string' ? m.key : null,
    want: m.want === 'tracks' || m.want === 'code' ? m.want : null,
    send: send as ClientMessage[],
  };
}

/** The text that came along, or null when it is too long. */
async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) return null;
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** Lets Garmin watches play. `connect` takes a watch in as if it were a browser. */
export function serveGarmin(
  live: Live, hasRoom: (address: string | null) => boolean, connect: (link: WatchLink, address: string | null) => void, behindProxy: boolean,
): { answer: AnswerGarmin; close: () => void } {
  /** By the secret of the watch. */
  const links = new Map<string, { readonly link: WatchLink; asking: number; lastAsked: number }>();
  const limit = new AddressLimit(MAX_REQUESTS, 60_000, 'Too many requests.');

  const timer = setInterval(() => {
    for (const { link, asking, lastAsked } of links.values()) if (asking === 0 && Date.now() - lastAsked > GONE_AFTER) link.terminate();
  }, 5000);

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const reply = (status: number, body: object): void => {
      if (response.destroyed) return;
      const text = JSON.stringify(body);
      response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' }).end(text);
    };
    if (request.method !== 'POST') return reply(405, { error: 'Only for watches.' });
    const address = behindProxy ? addressOf(request.headers['x-forwarded-for']) : null;
    try {
      limit.check(address);
    } catch {
      return reply(429, { error: 'Too many requests.' });
    }
    limit.count(address);
    const hungUp = new AbortController();
    response.once('close', () => hungUp.abort());
    const text = await bodyOf(request);
    const asked = text === null ? null : parseRequest(text);
    if (!asked) return reply(400, { error: 'The server did not understand that.' });

    let entry = links.get(asked.device);
    if (!entry) {
      if (!hasRoom(address)) return reply(503, { error: 'The server is full. Try again later.' });
      const link = new WatchLink(live);
      entry = { link, asking: 0, lastAsked: 0 };
      links.set(asked.device, entry);
      link.once('close', () => links.delete(asked.device));
      connect(link, address);
    }
    entry.asking++;
    try {
      reply(200, await entry.link.answer(asked, hungUp.signal));
    } finally {
      entry.asking--;
      entry.lastAsked = Date.now();
    }
  };

  return {
    answer: (request, response) => {
      if ((request.url ?? '').split('?')[0] !== PATH) return false;
      void answer(request, response).catch((error: unknown) => {
        // A watch that went out of reach in the middle of a request is nothing to report.
        if (request.destroyed && !request.complete) return;
        live.report(error);
        if (!response.headersSent) response.writeHead(500).end();
      });
      return true;
    },
    close: () => {
      clearInterval(timer);
      for (const { link } of [...links.values()]) link.terminate();
    },
  };
}
