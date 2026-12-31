import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { parseMessage } from '../server/messages.ts';
import { Store } from '../server/store.ts';
import type { ChatLine, ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { TestDatabase } from './database.ts';
import { PIN, signUp } from './sign-up.ts';

const database = new TestDatabase();
afterAll(() => database.close());

let app: Awaited<ReturnType<typeof startApp>>;
const start = async (): Promise<void> => void (app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 }));
beforeEach(async () => {
  await database.clear();
  await signUp(database, 'Ana', 'Ben');
  await start();
});
afterEach(() => app.close());

async function device(id: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const seen: ServerMessage[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data))));
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
  const last = <T extends ServerMessage['type']>(type: T, when: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true) =>
    vi.waitFor(() => {
      const message = seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
      if (!message || !when(message)) throw new Error(`No such ${type} yet`);
      return message;
    });
  /** Waits for a line with this text. */
  const hears = async (text: string): Promise<ChatLine> => (await last('said', (m) => m.line.text === text)).line;
  const count = (type: ServerMessage['type']): number => seen.filter((m) => m.type === type).length;
  send({ type: 'hello', token: String(id).repeat(32) });
  await last('races');
  return { seen, send, last, hears, count };
}

/** A lobby with Ana, who hosts it, and Ben and Bea at one screen. */
async function lobby() {
  const ana = await device(1);
  const ben = await device(2);
  ana.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Ana'] });
  const { code } = (await ana.last('race')).race;
  ben.send({ type: 'join', code, names: ['Ben', 'Bea'] });
  await ana.last('race', (m) => m.race.seats.length === 3);
  return { ana, ben, code };
}

it('shows what players say to everyone at the race, from the lobby on', async () => {
  const { ana, ben, code } = await lobby();
  ana.send({ type: 'say', code, text: '  Hello\n\u0000 there ' });
  expect(await ben.hears('Hello there')).toMatchObject({ name: 'Ana', color: 'blue' });
  ben.send({ type: 'say', code, text: 'Hi' });
  expect(await ana.hears('Hi')).toMatchObject({ name: 'Ben & Bea', color: 'red' });

  ana.send({ type: 'start' });
  await ben.last('race', (m) => m.race.status === 'racing');
  const races = ben.count('race');
  ana.send({ type: 'say', code, text: 'Good luck' });
  await ben.hears('Good luck');
  // A line must not touch the board of somebody who is about to move.
  expect(ben.count('race')).toBe(races);

  const eve = await device(3);
  eve.send({ type: 'open', code });
  expect((await eve.last('chat')).lines.map((l) => l.text)).toEqual(['Hello there', 'Hi', 'Good luck']);
});

it('lets only those write who have an account', async () => {
  const { ana, code } = await lobby();
  const eve = await device(3);
  eve.send({ type: 'join', code, names: ['Eve'] });
  await ana.last('race', (m) => m.race.seats.length === 4);
  eve.send({ type: 'say', code, text: 'Boo' });
  expect((await eve.last('error')).message).toMatch('Log in');
  eve.send({ type: 'leave' });
  await ana.last('race', (m) => m.race.seats.length === 3);
  ana.send({ type: 'start' });
  eve.send({ type: 'open', code });
  await eve.last('race', (m) => m.race.status === 'racing');
  eve.send({ type: 'register', name: 'Eve', pin: PIN });
  await eve.last('me', (m) => m.me?.name === 'Eve');
  eve.send({ type: 'say', code, text: 'Go Ana' });
  expect(await ana.hears('Go Ana')).toMatchObject({ name: 'Eve', color: null });
  expect(ana.count('said')).toBe(1);
});

it('stays between those at the race', async () => {
  const { ana, ben, code } = await lobby();
  const eve = await device(3);
  eve.send({ type: 'say', code, text: 'Anybody here?' });
  ana.send({ type: 'setWatch', watch: 'nobody' });
  ana.send({ type: 'start' });
  await ben.last('race', (m) => m.race.status === 'racing');
  eve.send({ type: 'open', code });
  await eve.last('error');
  ana.send({ type: 'say', code, text: 'Just us' });
  await ben.hears('Just us');
  expect(eve.count('chat') + eve.count('said')).toBe(0);
});

it('keeps the chat over a restart and lets nobody flood it', async () => {
  const { ana, ben, code } = await lobby();
  for (let i = 1; i <= 21; i++) ana.send({ type: 'say', code, text: `Line ${i}` });
  expect((await ana.last('error')).message).toMatch('too fast');
  // Others can still write.
  ben.send({ type: 'say', code, text: 'Easy' });
  await ana.hears('Easy');
  await app.close();
  await start();
  const again = await device(1);
  again.send({ type: 'open', code });
  const { lines } = await again.last('chat');
  expect(lines).toHaveLength(21);
  expect(lines.at(-1)).toMatchObject({ name: 'Ben & Bea', text: 'Easy' });
});

it('saves the newest lines, until the race or the account is gone', async () => {
  const { code } = await lobby();
  const store = await Store.open(database);
  const { id } = await store.accounts.add('Eve', 'eve', 'x');
  await store.chat.add(code, id, { name: 'Eve', color: null, text: 'Bye', at: 1 });
  for (let i = 1; i <= 100; i++) await store.chat.add(code, null, { name: 'Ana', color: 'blue', text: `${i}`, at: i });
  expect((await store.chat.of(code)).map((l) => l.text)).toEqual(Array.from({ length: 100 }, (_, i) => `${i + 1}`));
  await store.chat.add(code, id, { name: 'Eve', color: null, text: 'Bye', at: 1 });
  await database.query('DELETE FROM accounts WHERE id = $1', [id]);
  expect((await store.chat.of(code)).map((l) => l.name)).not.toContain('Eve');
  await store.races.delete(code);
  expect(await store.chat.of(code)).toEqual([]);
});

it('takes only short text', () => {
  expect(parseMessage(JSON.stringify({ type: 'say', code: 'ABCD', text: 'x'.repeat(200) }))).not.toBeNull();
  expect(parseMessage(JSON.stringify({ type: 'say', code: 'ABCD', text: 'x'.repeat(201) }))).toBeNull();
  expect(parseMessage(JSON.stringify({ type: 'say', code: 'ABCD', text: 5 }))).toBeNull();
  expect(parseMessage(JSON.stringify({ type: 'say', text: 'x' }))).toBeNull();
});

it('goes only to the race that the writer sees', async () => {
  const { ana, ben, code } = await lobby();
  const eve = await device(3);
  eve.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Eve'] });
  const other = (await eve.last('race')).race.code;
  ben.send({ type: 'say', code, text: 'Hi' });
  await ana.hears('Hi');
  expect((await ben.last('heard')).code).toBe(code);
  expect(ana.count('heard')).toBe(0);
  // Ben opens the other race, and the server hears of that before the message for Ana.
  ben.send({ type: 'open', code: other, visit: 7 });
  ben.send({ type: 'say', code, text: 'For Ana' });
  expect((await ben.last('error')).message).toContain('not sent');
  const store = await Store.open(database);
  expect([...(await store.chat.of(code)), ...(await store.chat.of(other))].map((l) => l.text)).toEqual(['Hi']);
  // The answer to the visit comes before anything about the race.
  const answer = ben.seen.findIndex((m) => m.type === 'visit' && m.visit === 7);
  expect(ben.seen.findIndex((m) => m.type === 'race' && m.race.code === other)).toBeGreaterThan(answer);
  expect(answer).toBeGreaterThan(0);
});
