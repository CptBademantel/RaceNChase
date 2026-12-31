import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { Accounts } from '../server/accounts.ts';
import { startApp } from '../server/app.ts';
import { cleanUp } from '../server/clean-up.ts';
import { Store, type RaceRecord } from '../server/store.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';

// What keeps a server that is open to everyone from being filled up by one of them.

const PIN = '482915';
const DAY = 24 * 60 * 60_000;
const device = (n: number): string => String(n).padStart(32, '0');
const database = new TestDatabase();
afterAll(() => database.close());
let store: Store;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
});

describe('one address', () => {
  afterEach(() => void vi.useRealTimers());

  it('can make only a few accounts in an hour, not counting invited ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const accounts = new Accounts(store);
    const from = (n: number, address: string, link: string | null = null) => accounts.register(device(n), `Player ${n}`, PIN, link, address);
    for (let n = 1; n <= 8; n++) await from(n, '1.2.3.4');
    await expect(from(9, '1.2.3.4')).rejects.toThrow('from your network');
    await from(9, '5.6.7.8');
    await from(10, '1.2.3.4', (await accounts.invite('')).link);
    vi.advanceTimersByTime(3_600_000);
    await from(11, '1.2.3.4');
  });

  it('can start only so many races, whoever plays there', async () => {
    const app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', behindProxy: true });
    const connect = async (n: number, address: string) => {
      const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { headers: { 'x-forwarded-for': address } });
      const seen: ServerMessage[] = [];
      socket.on('message', (data) => seen.push(JSON.parse(String(data))));
      await new Promise((done) => socket.once('open', done));
      const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
      send({ type: 'hello', token: device(n) });
      return { send, races: () => seen.filter((m) => m.type === 'race').length, errors: () => seen.flatMap((m) => (m.type === 'error' ? [m.message] : [])) };
    };
    const [ana, ben, cy] = await Promise.all([connect(1, '1.2.3.4'), connect(2, '1.2.3.4'), connect(3, '5.6.7.8')]);
    const create: ClientMessage = { type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['X'] };
    for (let i = 0; i < 51; i++) for (const one of [ana, ben]) one.send(create);
    await vi.waitFor(() => expect(ana.races() + ben.races() + ana.errors().length + ben.errors().length).toBe(102), { timeout: 4000 });
    expect([...ana.errors(), ...ben.errors()]).toEqual(Array(2).fill(expect.stringContaining('from your network')));
    cy.send(create);
    await vi.waitFor(() => expect(cy.races()).toBe(1));
    await app.close();
  });
});

it('clears old races and best runs of guests, and keeps those of accounts', async () => {
  const race = (code: string, account?: number): RaceRecord => ({
    code, status: 'over', track: firstLoop, laps: 1, seats: [{ name: 'X', owner: `guest:${code}` }, { name: 'Y', owner: account ? `account:${account}` : 'guest:y', ...(account && { account }) }], moves: [], updatedAt: 1_000,
  });
  for (const r of [race('GONE'), race('KEPT', 1), { ...race('MOVD'), seats: [{ name: 'Z', owner: 'account:1' }] }, { ...race('CUPS'), tournament: { code: 'CUPX', name: 'Cup', round: 1 } }]) await store.races.save(r);
  const run = { name: 'X', turns: 9, past: 1, run: { start: 0, moves: [] } } as unknown as Parameters<Store['runs']['save']>[0];
  for (const owner of ['guest:x', 'account:1']) await store.runs.save({ ...run, owner }, 'course');
  const now = Date.now();
  await cleanUp(store, 1_000 + 29 * DAY);
  expect(await store.races.find('GONE')).not.toBeNull();
  await cleanUp(store, now + 364 * DAY);
  expect(await store.runs.of(['guest:x', 'account:1'], 'course')).toHaveLength(2);
  expect(await store.races.find('GONE')).toBeNull();
  for (const code of ['KEPT', 'MOVD', 'CUPS']) expect(await store.races.find(code)).not.toBeNull();
  await cleanUp(store, now + 366 * DAY);
  expect((await store.runs.of(['guest:x', 'account:1'], 'course')).map((r) => r.owner)).toEqual(['account:1']);
});
