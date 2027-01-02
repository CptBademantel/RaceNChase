import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { Accounts } from '../server/accounts.ts';
import { addressOf } from '../server/address.ts';
import { startApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

const PIN = '482915';
const WRONG = '000001';
const device = (n: number): string => String(n).repeat(32);

let store: Store;
let accounts: Accounts;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
  accounts = new Accounts(store, { inviteOnly: true });
});
afterEach(() => void vi.useRealTimers());

describe('an invite link', () => {
  it('makes one account, and only while it is valid', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await expect(accounts.register(device(1), 'Ana', PIN)).rejects.toThrow('need an invite');
    await expect(accounts.register(device(1), 'Ana', PIN, 'f'.repeat(32))).rejects.toThrow('does not work');
    const { link } = await accounts.invite('Ana');
    // A mistake in the form does not use it up.
    await expect(accounts.register(device(1), 'Ana', '123456', link)).rejects.toThrow('too easy');
    expect((await accounts.register(device(1), 'Ana', PIN, link)).admin).toBe(false);
    await expect(accounts.register(device(2), 'Ben', PIN, link)).rejects.toThrow('does not work');

    const late = await accounts.invite('Ben');
    vi.setSystemTime(late.expiresAt);
    await expect(accounts.register(device(2), 'Ben', PIN, late.link)).rejects.toThrow('does not work');

    const cancelled = await accounts.invite('Cy');
    await accounts.cancelInvite((await accounts.overview()).invites[0]!.id);
    await expect(accounts.register(device(2), 'Cy', PIN, cancelled.link)).rejects.toThrow('does not work');
    expect((await accounts.overview()).invites).toEqual([]);
  });
  it('cannot be read from the database', async () => {
    const { link } = await accounts.invite('Ana');
    expect(JSON.stringify(await database.query('SELECT * FROM invites'))).not.toContain(link);
  });
  it('for a new PIN works while the account is locked, and logs out every other device', async () => {
    await accounts.register(device(1), 'Ana', PIN, (await accounts.invite('')).link);
    for (let i = 0; i < 5; i++) await expect(accounts.logIn(device(2), 'Ana', WRONG, null)).rejects.toThrow('wrong');
    const old = await accounts.pinLink('ana');
    const { link } = await accounts.pinLink('ana');
    await expect(accounts.usePinLink(device(3), old.link, '739164')).rejects.toThrow('does not work');
    await expect(accounts.register(device(3), 'Ben', PIN, link)).rejects.toThrow('not for a new account');
    await accounts.usePinLink(device(3), link, '739164');
    await expect(accounts.usePinLink(device(3), link, '739164')).rejects.toThrow('does not work');
    expect((await accounts.of(device(3)))?.name).toBe('Ana');
    expect(await accounts.of(device(1))).toBeNull();
  });
});

describe('guessing', () => {
  it('locks out strangers, but not a device that was logged in before', async () => {
    await accounts.register(device(1), 'Ana', PIN, (await accounts.invite('')).link);
    await accounts.logOut(device(1));
    for (let i = 0; i < 5; i++) await expect(accounts.logIn(device(2), 'Ana', WRONG, null)).rejects.toThrow('wrong');
    await expect(accounts.logIn(device(2), 'Ana', PIN, null)).rejects.toThrow('Too many');
    await accounts.logIn(device(1), 'Ana', PIN, null);
    await accounts.logOut(device(1));
    // It has a limit of its own, and its right PIN did not give the stranger new tries.
    for (let i = 0; i < 5; i++) await expect(accounts.logIn(device(1), 'Ana', WRONG, null)).rejects.toThrow('wrong');
    await expect(accounts.logIn(device(1), 'Ana', PIN, null)).rejects.toThrow('Too many');
    await expect(accounts.logIn(device(2), 'Ana', PIN, null)).rejects.toThrow('Too many');
  });
  it('does not tell which names have an account', async () => {
    await accounts.register(device(1), 'Ana', PIN, (await accounts.invite('')).link);
    const answers = async (name: string): Promise<string[]> => {
      const result: string[] = [];
      for (let i = 0; i < 7; i++) await accounts.logIn(device(2), name, WRONG, null).catch((e: Error) => result.push(e.message));
      return result;
    };
    expect(await answers('Nobody')).toEqual(await answers('Ana'));
  });
  it('is stopped per address, over all names and links, without stopping others', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await accounts.register(device(1), 'Ana', PIN, (await accounts.invite('')).link);
    for (let i = 0; i < 10; i++) {
      await expect(accounts.logIn(device(2), `Name ${i}`, WRONG, null, null, '1.2.3.4')).rejects.toThrow('wrong');
      await expect(accounts.usePinLink(device(2), 'f'.repeat(32), PIN, '1.2.3.4')).rejects.toThrow('does not work');
    }
    await expect(accounts.logIn(device(2), 'Ana', PIN, null, null, '1.2.3.4')).rejects.toThrow('from your network. Try again in 60 minutes');
    await accounts.logIn(device(3), 'Ana', PIN, null, null, '5.6.7.8');
    vi.advanceTimersByTime(3_600_000);
    await accounts.logIn(device(2), 'Ana', PIN, null, null, '1.2.3.4');
  });
});

describe('an address', () => {
  it('is the one our own proxy saw', () => {
    expect(addressOf('6.6.6.6, 1.2.3.4')).toBe('1.2.3.4');
    expect(addressOf('::ffff:1.2.3.4')).toBe('1.2.3.4');
    for (const last of [undefined, '', '1.2.3.4, x']) expect(addressOf(last)).toBeNull();
  });
  it('covers a whole home with IPv6', () => {
    expect(addressOf('2001:db8:0:7:aaaa::1')).toBe('2001:db8:0:7::/64');
    expect(addressOf('2001:0db8::7:1:2:3:4')).toBe('2001:db8:0:7::/64');
    expect(addressOf('2001:db8:0:8::1')).not.toBe(addressOf('2001:db8:0:7::1'));
    expect(addressOf('::1')).toBe('0:0:0:0::/64');
  });
});

describe('a server for invited people', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  beforeEach(async () => {
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0, inviteOnly: true, behindProxy: true });
  });
  afterEach(() => app.close());

  async function connect(n: number, address = '1.2.3.4') {
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { headers: { 'x-forwarded-for': address } });
    const seen: ServerMessage[] = [];
    socket.on('message', (data) => seen.push(JSON.parse(String(data))));
    await new Promise((done, fail) => socket.once('open', done).once('error', fail));
    const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
    send({ type: 'hello', token: device(n) });
    const last = <T extends ServerMessage['type']>(type: T) => seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
    return { socket, seen, send, last, until: (check: () => void) => vi.waitFor(check) };
  }
  async function admin(n = 1) {
    const it = await connect(n);
    it.send({ type: 'register', name: 'Felix', pin: PIN, link: (await accounts.invite('', true)).link });
    await it.until(() => expect(it.last('welcome')?.me?.admin).toBeTruthy());
    return it;
  }

  it('shows a stranger nothing, whatever they send', async () => {
    const felix = await admin();
    felix.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Felix'] });
    await felix.until(() => expect(felix.last('race')).toBeDefined());
    const { code } = felix.last('race')!.race;
    felix.send({ type: 'createTournament', name: 'Cup', format: 'knockout', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'Felix' });
    await felix.until(() => expect(felix.last('tournament')).toBeDefined());
    const cup = felix.last('tournament')!.tournament.code;

    const stranger = await connect(2);
    const messages: ClientMessage[] = [
      { type: 'open', code }, { type: 'open', code: cup }, { type: 'join', code, names: ['X'] }, { type: 'join', code: cup, names: ['X'] }, { type: 'close' },
      { type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['X'] },
      { type: 'createTournament', name: 'X', format: 'knockout', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'X' },
      { type: 'deleteTrack', id: 'first-loop' }, { type: 'addFriend', name: 'Felix' }, { type: 'logout' }, { type: 'changePin', old: PIN, pin: PIN },
      { type: 'makeLink', note: '' }, { type: 'makePinLink', name: 'Felix' }, { type: 'cancelLink', id: 1 }, { type: 'block', name: 'Felix', blocked: true },
      { type: 'setAdmin', name: 'Felix', admin: false }, { type: 'deleteAccount', pin: PIN },
      { type: 'setWatch', watch: 'everyone' }, { type: 'setUpRace', setup: { laps: 2 } }, { type: 'bestRuns', trackId: 'first-loop', laps: 1, zones: [] },
      { type: 'solo', trackId: 'first-loop', laps: 1, time: 'none', zones: [], name: 'X', against: { friend: 'Felix' } },
      { type: 'start' }, { type: 'move', turn: 0, accel: { x: 0, y: 0 } }, { type: 'leave' }, { type: 'invite', name: 'Felix' },
    ];
    for (const message of messages) stranger.send(message);
    await stranger.until(() => expect(stranger.seen.length).toBeGreaterThan(messages.length - 2));
    felix.send({ type: 'open', code });
    await felix.until(() => expect(felix.last('race')!.race.seats).toHaveLength(1));
    expect(new Set(stranger.seen.map((m) => (m.type === 'error' ? m.message : m.type)))).toEqual(new Set(['locked']));
    stranger.send({ type: 'register', name: 'X', pin: PIN });
    await stranger.until(() => expect(stranger.last('error')?.message).toContain('need an invite'));
    expect(await store.races.recent(9)).toHaveLength(1);
    expect(await store.accounts.all()).toHaveLength(1);
  });

  it('lets an admin invite somebody, who opens a race, and block them in the middle of it', async () => {
    const felix = await admin();
    felix.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Felix'] });
    felix.send({ type: 'makeLink', note: 'Ana' });
    await felix.until(() => expect(felix.last('link')).toMatchObject({ kind: 'account', note: 'Ana' }));
    await felix.until(() => expect(felix.last('me')?.me?.admin?.links).toMatchObject([{ note: 'Ana' }]));
    const { code } = felix.last('race')!.race;

    const ana = await connect(2);
    ana.send({ type: 'register', name: 'Ana', pin: PIN, link: felix.last('link')!.link });
    ana.send({ type: 'join', code, names: ['Ana'] });
    await ana.until(() => expect(ana.last('race')?.race.seats).toHaveLength(2));
    expect(ana.last('welcome')!.me!.admin).toBeNull();
    for (const message of [{ type: 'makeLink', note: '' }, { type: 'makePinLink', name: 'Felix' }, { type: 'block', name: 'Felix', blocked: true }, { type: 'setAdmin', name: 'Ana', admin: true }] as const) {
      ana.seen.length = 0;
      ana.send(message);
      await ana.until(() => expect(ana.last('error')?.message).toBe('Only an admin can do that.'));
    }

    ana.seen.length = 0;
    felix.send({ type: 'block', name: 'Felix', blocked: true });
    await felix.until(() => expect(felix.last('error')?.message).toBe('An admin cannot be blocked.'));
    felix.send({ type: 'block', name: 'Ana', blocked: true });
    await ana.until(() => expect(ana.last('locked')).toBeDefined());
    await felix.until(() => expect(felix.last('race')?.race.seats[1]?.connected).toBe(false));
    ana.seen.length = 0;
    felix.send({ type: 'addAi', level: 'easy' });
    await felix.until(() => expect(felix.last('race')?.race.seats).toHaveLength(3));
    ana.send({ type: 'login', name: 'Ana', pin: PIN });
    await ana.until(() => expect(ana.last('error')?.message).toContain('blocked'));
    expect(ana.seen).toHaveLength(1);

    felix.send({ type: 'block', name: 'Ana', blocked: false });
    await felix.until(() => expect(felix.last('me')?.me?.admin?.players.every((p) => !p.blocked)).toBe(true));
    ana.send({ type: 'login', name: 'Ana', pin: PIN });
    await ana.until(() => expect(ana.last('welcome')?.me?.name).toBe('Ana'));
    ana.send({ type: 'logout' });
    await ana.until(() => expect(ana.seen.at(-1)?.type).toBe('locked'));
  });

  it('hangs up on a stranger who floods it', async () => {
    const felix = await admin();
    const flood = await connect(2, '6.6.6.6');
    const closed = new Promise((done) => flood.socket.once('close', done));
    for (let i = 0; i < 100; i++) flood.send({ type: 'open', code: 'AAAA' });
    await closed;
    felix.send({ type: 'makeLink', note: '' });
    await felix.until(() => expect(felix.last('link')).toBeDefined());
    for (let i = 0; i < 40; i++) await connect(3, '7.7.7.7');
    await expect(connect(3, '7.7.7.7')).rejects.toThrow();
    await connect(3, '8.8.8.8');
  });
});
