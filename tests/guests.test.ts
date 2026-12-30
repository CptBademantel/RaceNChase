import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { Accounts, ownerKey } from '../server/accounts.ts';
import { startApp } from '../server/app.ts';
import { guestKey, Guests } from '../server/guests.ts';
import { Races } from '../server/races.ts';
import { Store } from '../server/store.ts';
import { Tournaments } from '../server/tournaments.ts';
import { Tracks } from '../server/tracks.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase, wholeDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

const PIN = '482915';
const device = (n: number): string => String(n).repeat(32);
const [ANA, BEN, CY, DAN] = [device(1), device(2), device(3), device(4)];

let store: Store;
let app: Awaited<ReturnType<typeof startApp>> | null = null;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
});
afterEach(async () => {
  await app?.close();
  app = null;
});

/** A database as version 2.3 left it: Ana and Ben played as guests, and Ana, Cy and Dan have accounts. */
async function oldData() {
  const tracks = await Tracks.open(store);
  const races = new Races(store, tracks);
  // That version logged in the device itself, and saved it as the owner.
  const accounts = new Accounts(store, { guests: { ownerOf: (secret: string) => secret } as Guests });
  const { code } = await races.lobby.create(ANA, 'first-loop', 1, 'none', [], ['Ana']);
  await races.lobby.join(BEN, code, ['Ben']);
  await races.lobby.start(ANA, code);
  const cup = await new Tournaments(store, races, tracks).create(BEN, { name: 'Cup', format: 'knockout', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'Ben' });
  await store.tracks.save({ track: { ...firstLoop, id: 'drawn' }, owner: BEN }, 1000);
  const run = { name: 'Ben', turns: 30, past: 1, run: { start: { x: 1, y: 1 }, moves: [] } as never };
  await store.runs.save({ owner: BEN, ...run }, 'course');
  for (const [who, name] of [[ANA, 'Ana'], [CY, 'Cy'], [DAN, 'Dan']] as const) await accounts.register(who, name, PIN);
  // Cy and Dan drive with their accounts, and nothing holds the secret of their device.
  await races.lobby.create(ownerKey(2), 'first-loop', 1, 'none', [], ['Cy']);
  return { code, cup: cup.code, run };
}

async function connect(token: string, session?: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${app!.port}/ws`);
  const seen: ServerMessage[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data))));
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
  const last = <T extends ServerMessage['type']>(type: T) => seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  send({ type: 'hello', token, ...(session && { session }) });
  await vi.waitFor(() => expect(last('welcome') ?? last('locked')).toBeDefined());
  const name = (): string | null => (seen.findLast((m) => m.type === 'me' || m.type === 'welcome') as { me: { name: string } | null } | undefined)?.me?.name ?? null;
  return { seen, send, last, name };
}
const start = async (options = {}): Promise<void> => void (app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0, ...options }));

describe('what older versions saved for guests', () => {
  it('stays as it was at first, so that a failed update can go back', async () => {
    const { code } = await oldData();
    const before = await wholeDatabase(database);
    const guests = await Guests.open(store);
    expect(guests.isDone).toBe(false);
    expect(guests.ownerOf(BEN)).toBe(BEN);
    expect(await wholeDatabase(database)).toBe(before);
    await start();
    const ben = await connect(BEN);
    ben.send({ type: 'open', code });
    await vi.waitFor(() => expect(ben.last('race')?.race.seats.map((s) => s.yours)).toEqual([false, true]));
    expect((await store.races.find(code))!.seats[1]!.owner).toBe(BEN);
  });

  it('gets keys that are no secret, and everyone keeps what is theirs', async () => {
    const { code, cup } = await oldData();
    const race = (await store.races.find(code))!;
    await (await Guests.open(store)).carryOver();
    const saved = await wholeDatabase(database);
    for (const secret of [ANA, BEN, CY, DAN]) expect(saved).not.toContain(secret);
    // Registering has already moved the seat of Ana to the account.
    expect(await store.races.find(code)).toEqual({ ...race, seats: [race.seats[0], { ...race.seats[1], owner: guestKey(BEN) }] });
    expect(race.seats[0]!.owner).toBe(ownerKey(1));
    expect((await store.tournaments.find(cup))!.entrants).toEqual([{ name: 'Ben', owner: guestKey(BEN) }]);
    expect((await store.tracks.find('drawn'))!.owner).toBe(guestKey(BEN));
    expect(await store.runs.of([guestKey(BEN)], 'course')).toHaveLength(1);
    const again = await Guests.open(store);
    expect(again.isDone).toBe(true);
    expect(await wholeDatabase(database)).toBe(saved);
  });

  it('ends only the logins of devices whose secret was saved', async () => {
    await oldData();
    // Cy played as a guest on this device after logging in elsewhere, so its secret is in a race.
    await new Races(store, await Tracks.open(store)).lobby.create(CY, 'first-loop', 1, 'none', [], ['Cy']);
    await (await Guests.open(store)).carryOver();
    const accounts = new Accounts(store);
    expect(await accounts.of(CY)).toBeNull();
    expect((await accounts.of(DAN))?.name).toBe('Dan');
  });

  it('changes under the feet of those who are playing', async () => {
    const { code } = await oldData();
    await new Races(store, await Tracks.open(store)).lobby.create(CY, 'first-loop', 1, 'none', [], ['Cy']);
    await start({ guestIdsAfter: 400 });
    const [ben, cy, dan] = [await connect(BEN), await connect(CY), await connect(DAN)];
    expect([ben.name(), cy.name(), dan.name()]).toEqual([null, 'Cy', 'Dan']);
    ben.send({ type: 'open', code });
    await vi.waitFor(() => expect(ben.last('race')).toBeDefined());
    await vi.waitFor(async () => expect((await store.races.find(code))!.seats[1]!.owner).toBe(guestKey(BEN)), { timeout: 3000 });
    await vi.waitFor(() => expect(cy.name()).toBeNull());
    ben.send({ type: 'giveUp', seat: 1 });
    await vi.waitFor(() => expect(ben.last('race')?.race).toMatchObject({ status: 'over', seats: [{ yours: false }, { yours: true, out: true }] }));
    expect(dan.name()).toBe('Dan');
    expect(await store.guests.hasSecrets()).toBe(false);
  });

  it('is changed right away when an older version ran once more, and the better run stays', async () => {
    const { run } = await oldData();
    await (await Guests.open(store)).carryOver();
    await store.runs.save({ owner: BEN, ...run, turns: 28 }, 'course');
    await store.runs.save({ owner: BEN, ...run }, 'other');
    expect((await Guests.open(store)).isDone).toBe(true);
    expect((await store.runs.of([guestKey(BEN)], 'course')).map((r) => r.turns)).toEqual([28]);
    await store.runs.save({ owner: BEN, ...run, turns: 31 }, 'course');
    await Guests.open(store);
    expect((await store.runs.of([guestKey(BEN)], 'course')).map((r) => r.turns)).toEqual([28]);
    expect(await store.guests.hasSecrets()).toBe(false);
  });
});

describe('a login', () => {
  it('hangs on a new secret, which the secret of the device cannot replace', async () => {
    await start();
    const ana = await connect(ANA);
    ana.send({ type: 'register', name: 'Ana', pin: PIN });
    await vi.waitFor(() => expect(ana.name()).toBe('Ana'));
    const session = ana.last('session')!.token;
    expect(session).not.toBe(ANA);
    expect((await connect(ANA)).name()).toBeNull();
    expect((await connect(ANA, session)).name()).toBe('Ana');
    expect((await connect(BEN, session)).name()).toBe('Ana');
    expect(await wholeDatabase(database)).not.toContain(session);

    ana.send({ type: 'changePin', old: PIN, pin: '739164' });
    await vi.waitFor(() => expect(ana.last('session')!.token).not.toBe(session));
    expect((await connect(ANA, session)).name()).toBeNull();
    const now = ana.last('session')!.token;
    expect((await connect(ANA, now)).name()).toBe('Ana');
    ana.send({ type: 'logout' });
    await vi.waitFor(() => expect(ana.name()).toBeNull());
    expect((await connect(ANA, now)).name()).toBeNull();
    ana.send({ type: 'login', name: 'Ana', pin: '739164' });
    await vi.waitFor(() => expect(ana.name()).toBe('Ana'));
    expect(ana.last('session')!.token).not.toBe(now);
  });

  it('counts for every open page of the browser', async () => {
    await start({ inviteOnly: true });
    await new Accounts(store).register(DAN, 'Ana', PIN);
    const [one, two, other] = [await connect(ANA), await connect(ANA), await connect(BEN)];
    one.send({ type: 'login', name: 'Ana', pin: PIN });
    await vi.waitFor(() => expect(two.name()).toBe('Ana'));
    expect(two.last('session')).toEqual(one.last('session'));
    expect(other.last('session')).toBeUndefined();
    // Logins from before there were sessions go on.
    expect((await connect(DAN)).name()).toBe('Ana');
    two.send({ type: 'logout' });
    await vi.waitFor(() => expect(one.last('locked')).toBeDefined());
    await vi.waitFor(() => expect(one.seen.at(-1)).toEqual({ type: 'locked' }));
  });
});
