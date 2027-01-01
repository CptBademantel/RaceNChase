import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { COME_BACK_MINUTES } from '../shared/rules/leaving.ts';
import { Accounts } from './accounts.ts';
import type { Database } from './database.ts';
import { countOldRaces } from './garage.ts';
import { Guests } from './guests.ts';
import { importSqlite } from './import-sqlite.ts';
import { LEGAL_LINKS, legalPages, type Operator } from './legal.ts';
import { serveLive } from './live.ts';
import { Races } from './races.ts';
import { Store } from './store.ts';
import { Tournaments } from './tournaments.ts';
import { Tracks } from './tracks.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** Serves the built game page, and who runs the server if that is known. */
function serveFiles(folder: string, operator: Operator | null, inviteOnly: boolean): RequestListener {
  const root = resolve(folder);
  const legal = legalPages(operator);
  /** Read again each time, like any other file. */
  const startPage = (): string => readFileSync(join(root, 'index.html'), 'utf8').replace('</body>', `${LEGAL_LINKS}</body>`);
  return (request, response) => {
    // There is nothing to find for somebody without an invite.
    if (inviteOnly) response.setHeader('x-robots-tag', 'noindex');
    const fail = (status: number, text: string): void => void response.writeHead(status, { 'content-type': 'text/plain' }).end(text);
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Method not allowed');
    let file: string;
    try {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const text = legal.get(path) ?? (operator && (path === '/' || path === '/index.html') ? startPage() : null);
      if (text !== null) {
        // The name and address of a person are for visitors, not for search engines.
        response.writeHead(200, { 'content-type': TYPES['.html']!, 'cache-control': 'no-cache', ...(legal.has(path) && { 'x-robots-tag': 'noindex' }) });
        return void response.end(request.method === 'HEAD' ? undefined : text);
      }
      file = resolve(join(root, path === '/' ? 'index.html' : path));
      if (!file.startsWith(root + sep) || !statSync(file).isFile()) return fail(404, 'Not found');
    } catch {
      return fail(404, 'Not found');
    }
    response.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      // Built files carry a hash in their name, so only the page itself must be checked again.
      'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (request.method === 'HEAD') return void response.end();
    // Unlike pipe, this also closes the file when the visitor hangs up in the middle of it.
    pipeline(createReadStream(file), response, () => {});
  };
}

export interface AppOptions {
  readonly port: number;
  readonly host: string;
  /** Where everything is saved. It stays open when the app closes. */
  readonly database: Database;
  /** Folder that may hold the SQLite file of an older version, to carry its data over. */
  readonly dataDir?: string;
  /** Folder with the built page. Leave it out to serve the page through Vite for development. */
  readonly pageDir?: string;
  /** How long an AI car waits before it moves, in milliseconds. */
  readonly aiPause?: number;
  /** How long a player who has left a race can take to come back, in milliseconds. */
  readonly comeBackTime?: number;
  /** How long this version has to run before it changes what older versions saved for guests, in milliseconds. A failed update goes back long before. */
  readonly guestIdsAfter?: number;
  /** Whether nobody gets in without an account, and nobody gets an account without an invite. */
  readonly inviteOnly?: boolean;
  /** Whether every connection comes through a proxy of our own, which says where it really comes from. */
  readonly behindProxy?: boolean;
  /** Who runs the server, for its imprint and what it says about data protection. */
  readonly operator?: Operator | null;
}

export async function startApp(options: AppOptions): Promise<{ port: number; close: () => Promise<void> }> {
  const store = await Store.open(options.database);
  if (options.dataDir) await importSqlite(store, options.dataDir);
  // After the import, which can bring along records of older versions.
  const guests = await Guests.open(store);
  await countOldRaces(store);
  const tracks = await Tracks.open(store, options.behindProxy === true && options.inviteOnly !== true);
  const races = new Races(store, tracks);
  let listener: RequestListener = (_request, response) => void response.writeHead(503).end();
  const http = createServer((request, response) => {
    if (!live.garmin(request, response)) listener(request, response);
  });
  const live = serveLive(http, races, new Tournaments(store, races, tracks), tracks, new Accounts(store, { inviteOnly: options.inviteOnly === true, guests }), guests, store, {
    guestIdsAfter: options.guestIdsAfter ?? 10 * 60_000,
    aiPause: options.aiPause ?? 600,
    comeBackTime: options.comeBackTime ?? COME_BACK_MINUTES * 60_000,
    behindProxy: options.behindProxy === true,
    development: !options.pageDir,
  });

  let closePage = async (): Promise<void> => {};
  if (options.pageDir) {
    listener = serveFiles(options.pageDir, options.operator ?? null, options.inviteOnly === true);
  } else {
    const { createServer: createVite } = await import('vite');
    const vite = await createVite({ server: { middlewareMode: true, hmr: { server: http } } });
    listener = vite.middlewares;
    closePage = () => vite.close();
  }

  await new Promise<void>((done, fail) => {
    http.once('error', fail);
    http.listen(options.port, options.host, done);
  });
  return {
    port: (http.address() as AddressInfo).port,
    close: async () => {
      await live.close();
      await closePage();
      http.closeAllConnections();
      await new Promise((done) => http.close(done));
    },
  };
}
