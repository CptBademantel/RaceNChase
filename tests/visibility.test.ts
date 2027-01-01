import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { RULES_VERSION } from '../shared/rules/version.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';
import { signUp } from './sign-up.ts';

// Who finds what others have made in their lists.

const database = new TestDatabase();
afterAll(() => database.close());
let app: Awaited<ReturnType<typeof startApp>> | undefined;
beforeEach(() => database.clear());
afterEach(() => app?.close());

/** Ana, Ben and Eve have accounts, and Ana and Ben are friends. */
async function start(isPublic: boolean) {
  await signUp(database, 'Ana', 'Ben', 'Eve');
  const store = await Store.open(database);
  await store.friends.add(1, 2);
  await store.friends.add(2, 1);
  await store.tracks.save({ track: { ...firstLoop, id: 'drawn', name: 'Drawn' }, owner: 'account:1' }, 1000);
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', behindProxy: isPublic });
  return Promise.all([1, 2, 3].map(async (n) => {
    const socket = new WebSocket(`ws://127.0.0.1:${app!.port}/ws`);
    const seen: ServerMessage[] = [];
    socket.on('message', (data) => seen.push(JSON.parse(String(data))));
    await new Promise((done) => socket.once('open', done));
    const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
    send({ type: 'hello', token: String(n).repeat(32) });
    const last = <T extends ServerMessage['type']>(type: T) => seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
    await vi.waitFor(() => expect(last('races')).toBeDefined());
    return {
      send, last, races: () => last('races')!.races.map((r) => r.code),
      hasDrawn: () => (seen.findLast((m) => m.type === 'tracks' || m.type === 'welcome') as Extract<ServerMessage, { type: 'tracks' | 'welcome' }>).tracks.some((t) => t.track.id === 'drawn'),
    };
  }));
}

it('shows a drawn track to its owner and to friends on a public server', async () => {
  const [ana, ben, eve] = await start(true);
  expect([ana!, ben!, eve!].map((d) => d.hasDrawn())).toEqual([true, true, false]);
  ana!.send({ type: 'removeFriend', name: 'Ben' });
  await vi.waitFor(() => expect(ben!.hasDrawn()).toBe(false));
  ana!.send({ type: 'addFriend', name: 'Eve' });
  eve!.send({ type: 'addFriend', name: 'Ana' });
  await vi.waitFor(() => expect(eve!.hasDrawn()).toBe(true));
  ana!.send({ type: 'deleteTrack', id: 'drawn' });
  await vi.waitFor(() => expect([ana!, eve!].map((d) => d.hasDrawn())).toEqual([false, false]));
});

it('shows a drawn track to everybody at home', async () => {
  expect((await start(false)).map((d) => d.hasDrawn())).toEqual([true, true, true]);
});

it('lists a lobby as its host wants, and lets in whoever has the code', async () => {
  const [ana, ben, eve] = await start(true);
  ana!.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Ana'] });
  await vi.waitFor(() => expect(eve!.races()).toHaveLength(1));
  const { code } = ana!.last('race')!.race;
  ana!.send({ type: 'setWatch', watch: 'friends' });
  await vi.waitFor(() => expect(eve!.races()).toEqual([]));
  expect(ben!.races()).toEqual([code]);
  ana!.send({ type: 'setWatch', watch: 'nobody' });
  await vi.waitFor(() => expect(ben!.races()).toEqual([]));
  eve!.send({ type: 'join', code, names: ['Eve'] });
  await vi.waitFor(() => expect(eve!.last('race')?.race.seats).toHaveLength(2));
});

it('keeps up to 20 drawn tracks for each account', async () => {
  const store = await Store.open(database);
  const tracks = await Tracks.open(store);
  for (let i = 0; i < 20; i++) await tracks.save('account:1', { ...firstLoop, id: `t${i}` }, true);
  await expect(tracks.idFor('account:1', null)).rejects.toThrow('20 drawn tracks');
  expect(await tracks.idFor('account:1', 't3')).toBe('t3');
  await tracks.idFor('account:2', null);
});

it('still lists an own race when many others are newer, and sends only lists that have changed', async () => {
  const store = await Store.open(database);
  const race = (code: string, owner: string, updatedAt: number, status: 'lobby' | 'over' = 'lobby') => store.races.save({ code, status, track: firstLoop, laps: 1, seats: [{ name: 'X', owner }], moves: [], rules: RULES_VERSION, updatedAt });
  await race('MINE', 'account:1', 1);
  await race('DONE', 'account:1', 2, 'over');
  for (let i = 0; i < 30; i++) await race(`N${i}`, 'guest:x', 10 + i);
  const [ana, ben] = await start(false);
  expect(ana!.races()).toHaveLength(31);
  expect(ana!.races().at(-1)).toBe('MINE');
  expect(ben!.races()).not.toContain('MINE');
  // Something that changes nothing on the lists.
  const before = ana!.last('races');
  ben!.send({ type: 'open', code: 'N1' });
  await vi.waitFor(() => expect(ben!.last('race')).toBeDefined());
  await new Promise((done) => setTimeout(done, 200));
  expect(ana!.last('races')).toBe(before);
  ben!.send({ type: 'join', code: 'N1', names: ['Ben'] });
  await vi.waitFor(() => expect(ana!.last('races')!.races.find((r) => r.code === 'N1')!.players).toEqual(['X', 'Ben']));
});
