import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { cleanUp } from '../server/clean-up.ts';
import { parseMessage } from '../server/messages.ts';
import { Store } from '../server/store.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { TestDatabase } from './database.ts';
import { signUp } from './sign-up.ts';

const database = new TestDatabase();
afterAll(() => database.close());
let app: Awaited<ReturnType<typeof startApp>>;
let store: Store;
beforeEach(async () => {
  await database.clear();
  await signUp(database, 'Ana', 'Ben', 'Eve');
  store = await Store.open(database);
  await store.accounts.setAdmin(1, true);
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
});
afterEach(() => app.close());

async function device(n: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const seen: ServerMessage[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data))));
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
  const last = <T extends ServerMessage['type']>(type: T) => seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  const has = <T extends ServerMessage['type']>(type: T, part: object) => vi.waitFor(() => {
    expect(last(type)).toBeDefined();
    expect(last(type)).toMatchObject(part);
    return last(type)!;
  });
  /** What the account window of an admin shows. */
  const admin = () => (seen.findLast((m) => m.type === 'me' || m.type === 'welcome') as Extract<ServerMessage, { type: 'me' }>).me!.admin!;
  send({ type: 'hello', token: String(n).repeat(32) });
  await has('races', {});
  return { send, last, has, admin };
}

/** Ben's lobby, where he has said something. Ana is the admin, Eve has an account and Gus has none. */
async function lobby() {
  const [ana, ben, eve, gus] = [await device(1), await device(2), await device(3), await device(4)];
  ben.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Ben', 'Rude'] });
  await ben.has('race', {});
  const { code } = ben.last('race')!.race;
  for (const d of [eve, gus]) d.send({ type: 'open', code });
  await Promise.all([eve, gus].map((d) => d.has('race', { race: { code } })));
  ben.send({ type: 'say', code, text: 'Something bad' });
  const { line } = await eve.has('said', { line: { text: 'Something bad' } });
  return { ana, ben, eve, gus, code, line: line.id };
}

it('brings a message to the admins, who delete it and block the writer', async () => {
  const { ana, ben, eve, gus, code, line } = await lobby();
  gus.send({ type: 'reportLine', line });
  await gus.has('error', { message: 'Log in to report something.' });
  ben.send({ type: 'reportLine', line });
  await ben.has('error', { message: expect.stringContaining('yourself') });
  eve.send({ type: 'reportLine', line });
  await eve.has('reported', {});
  eve.send({ type: 'reportLine', line });
  await vi.waitFor(() => expect(ana.admin().reports).toHaveLength(1));
  const [report] = ana.admin().reports;
  expect(report).toMatchObject({ code, text: 'Ben & Rude: Something bad', isLine: true, writer: 'Ben', reporter: 'Eve' });
  // Not for somebody who has another race on the screen, or none.
  ana.send({ type: 'reportLine', line });
  await ana.has('error', { message: 'That is already gone.' });

  for (const type of ['deleteReported', 'dismissReport'] as const) {
    eve.send({ type, id: report!.id });
    await eve.has('error', { message: 'Only an admin can do that.' });
  }
  ana.send({ type: 'deleteReported', id: report!.id });
  await gus.has('unsaid', { code, line });
  await vi.waitFor(() => expect(ana.admin().reports).toEqual([]));
  expect(await store.chat.of(code)).toEqual([]);
  expect(await store.races.find(code)).not.toBeNull();
});

it('brings names to the admins, who delete the race while it runs', async () => {
  const { ana, ben, eve, code } = await lobby();
  ben.send({ type: 'start' });
  await eve.has('race', { race: { status: 'racing' } });
  eve.send({ type: 'reportNames', code });
  await vi.waitFor(() => expect(ana.admin().reports).toMatchObject([{ code, text: 'First Loop, Ben, Rude', isLine: false, writer: null }]));
  ana.send({ type: 'deleteReported', id: ana.admin().reports[0]!.id });
  for (const d of [ben, eve]) {
    await d.has('closed', {});
    await d.has('error', { message: 'An admin has deleted this.' });
  }
  await vi.waitFor(() => expect(eve.last('races')!.races).toEqual([]));
  expect(await store.races.find(code)).toBeNull();
});

it('does the same for a tournament with its races', async () => {
  const [ana, ben, eve] = [await device(1), await device(2), await device(3)];
  ben.send({ type: 'createTournament', name: 'Rude Cup', format: 'knockout', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'Ben' });
  await ben.has('tournament', {});
  const { code } = ben.last('tournament')!.tournament;
  eve.send({ type: 'join', code, names: ['Eve'] });
  await ben.has('tournament', { tournament: { entrants: [{}, {}] } });
  ben.send({ type: 'start' });
  await ben.has('race', {});
  ana.send({ type: 'reportNames', code });
  await vi.waitFor(() => expect(ana.admin().reports).toMatchObject([{ text: expect.stringMatching(/^Rude Cup, First Loop, /) }]));
  ana.send({ type: 'deleteReported', id: ana.admin().reports[0]!.id });
  await ben.has('closed', {});
  expect(await store.tournaments.find(code)).toBeNull();
  expect(await store.races.all()).toEqual([]);
});

it('stays off the list when an admin finds it fine, or after a long time', async () => {
  const { ana, eve, code } = await lobby();
  eve.send({ type: 'reportNames', code });
  await vi.waitFor(() => expect(ana.admin().reports).toHaveLength(1));
  ana.send({ type: 'dismissReport', id: ana.admin().reports[0]!.id });
  await vi.waitFor(() => expect(ana.admin().reports).toEqual([]));
  eve.send({ type: 'reportNames', code });
  await vi.waitFor(async () => expect(await store.reports.oldest(9)).toHaveLength(1));
  await cleanUp(store, Date.now() + 91 * 24 * 60 * 60_000);
  expect(await store.reports.oldest(9)).toEqual([]);
});

it('lets admins find a player by a part of the name', async () => {
  const ana = await device(1);
  expect(ana.admin()).toMatchObject({ playerCount: 3, players: [{ name: 'Ana' }, { name: 'Ben' }, { name: 'Eve' }] });
  ana.send({ type: 'findPlayers', text: 'E' });
  await vi.waitFor(() => expect(ana.admin().players.map((p) => p.name)).toEqual(['Ben', 'Eve']));
  ana.send({ type: 'findPlayers', text: '%' });
  await vi.waitFor(() => expect(ana.admin()).toMatchObject({ playerCount: 3, players: [] }));
});

it('is checked at the door', () => {
  for (const bad of [{ type: 'reportLine', line: '1' }, { type: 'reportNames' }, { type: 'dismissReport', id: 1.5 }, { type: 'deleteReported' }, { type: 'findPlayers', text: 'x'.repeat(17) }]) expect(parseMessage(JSON.stringify(bad))).toBeNull();
});
