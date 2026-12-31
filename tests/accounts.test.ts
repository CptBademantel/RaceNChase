import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { Accounts, ownerKey } from '../server/accounts.ts';
import { parseMessage } from '../server/messages.ts';
import { startApp } from '../server/app.ts';
import { guestKey } from '../server/guests.ts';
import { Races } from '../server/races.ts';
import { Store } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import type { ClientMessage, MeView, RaceView, ServerMessage } from '../shared/protocol.ts';
import { ZONE_KINDS } from '../shared/rules/track.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase, wholeDatabase } from './database.ts';
import { solve } from './solver.ts';

const database = new TestDatabase();
afterAll(() => database.close());

let store: Store;
let accounts: Accounts;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
  accounts = new Accounts(store);
});
afterEach(() => void vi.useRealTimers());

const PIN = '482915';
const device = (n: number): string => String(n).repeat(32);

describe('an account', () => {
  it('needs a free name and a PIN that is hard to guess', async () => {
    await accounts.register(device(1), '  Ana  Lena ', PIN);
    expect((await accounts.of(device(1)))?.name).toBe('Ana Lena');
    await expect(accounts.register(device(2), 'ana lena', PIN)).rejects.toThrow('taken');
    for (const name of ['x', ' ', 'x'.repeat(17), 'a<b>', 'a\u0000b', 'a\u200bb']) await expect(accounts.register(device(2), name, PIN)).rejects.toThrow('ame');
    for (const pin of ['', '1234', '48291a', '4829155', '٤٨٢٩١٥']) await expect(accounts.register(device(2), 'Ben', pin)).rejects.toThrow('6 digits');
    for (const pin of ['111111', '123456', '987654', '123123']) await expect(accounts.register(device(2), 'Ben', pin)).rejects.toThrow('easy');
  });
  it('is saved without anything that lets a reader of the database in', async () => {
    await accounts.register(device(1), 'Ana', PIN);
    const saved = JSON.stringify([await database.query('SELECT * FROM accounts'), await database.query('SELECT * FROM logins')]);
    expect(saved).not.toContain(PIN);
    expect(saved).not.toContain(device(1));
  });
  it('locks for longer and longer after wrong PINs, also across a restart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await accounts.register(device(1), 'Ana', PIN);
    const guess = (pin = '000001') => accounts.logIn(device(2), 'ANA', pin, null);
    for (let i = 0; i < 5; i++) await expect(guess()).rejects.toThrow('wrong');
    accounts = new Accounts(store);
    await expect(guess(PIN)).rejects.toThrow('Try again in 1 minute.');
    vi.advanceTimersByTime(60_000);
    await expect(guess()).rejects.toThrow('wrong');
    await expect(guess(PIN)).rejects.toThrow('Try again in 2 minutes.');
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(86_400_000);
      await expect(guess()).rejects.toThrow('wrong');
    }
    await expect(guess(PIN)).rejects.toThrow('Try again in 24 hours.');
    // Whoever is logged in already does not notice any of it.
    expect((await accounts.of(device(1)))?.name).toBe('Ana');
    vi.advanceTimersByTime(86_400_000);
    await guess(PIN);
    await expect(guess()).rejects.toThrow('wrong');
    await guess(PIN);
  });
  it('is not found by trying one PIN on many accounts either', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 20; i++) await accounts.register(device(1), `Player ${i}`, PIN);
    let checked = 0;
    for (let i = 0; i < 40; i++) {
      await accounts.logIn(device(2), `Player ${i % 20}`, '000001', null).catch((e: Error) => {
        if (e.message.includes('wrong')) checked++;
      });
    }
    expect(checked).toBe(30);
  });
  // Every new account stores a PIN, which is slow on purpose.
  it('can be made only so often, over all addresses', { timeout: 30_000 }, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 60; i++) await accounts.register(device(1), `Player ${i}`, PIN);
    await expect(accounts.register(device(1), 'One more', PIN)).rejects.toThrow('Too many');
    vi.advanceTimersByTime(600_000);
    await accounts.register(device(1), 'One more', PIN);
  });
  it('gets a new PIN from its owner or from the host, which logs out other devices', async () => {
    const { id } = await accounts.register(device(1), 'Ana', PIN);
    await accounts.logIn(device(2), 'Ana', PIN, null);
    await expect(accounts.changePin(device(1), id, '000001', '739164')).rejects.toThrow('wrong');
    await accounts.changePin(device(1), id, PIN, '739164');
    expect(await accounts.of(device(1))).not.toBeNull();
    expect(await accounts.of(device(2))).toBeNull();
    await expect(accounts.logIn(device(2), 'Ana', PIN, null)).rejects.toThrow('wrong');
    const pin = await accounts.resetPin('ana');
    expect(await accounts.of(device(1))).toBeNull();
    await accounts.logIn(device(2), 'Ana', pin, null);
  });
});

describe('friends', () => {
  it('have to agree, and either one can end it', async () => {
    const ana = (await accounts.register(device(1), 'Ana', PIN)).id;
    const ben = (await accounts.register(device(2), 'Ben', PIN)).id;
    const names = async (id: number) => Object.fromEntries(Object.entries(await accounts.friends(id)).map(([k, v]) => [k, v.map((a) => a.name)]));
    await expect(accounts.addFriend(ana, 'Ana')).rejects.toThrow('That is you');
    await expect(accounts.addFriend(ana, 'Cy')).rejects.toThrow('no account');
    await accounts.addFriend(ana, 'ben');
    expect(await names(ana)).toEqual({ friends: [], asked: ['Ben'], asking: [] });
    expect(await names(ben)).toEqual({ friends: [], asked: [], asking: ['Ana'] });
    await accounts.addFriend(ben, 'Ana');
    expect(await names(ana)).toEqual({ friends: ['Ben'], asked: [], asking: [] });
    await accounts.removeFriend(ben, 'Ana');
    expect(await names(ana)).toEqual({ friends: [], asked: [], asking: [] });
  });
});

describe('ratings', () => {
  let races: Races;
  let ana: string;
  let ben: string;
  beforeEach(async () => {
    races = new Races(store, await Tracks.open(store));
    ana = ownerKey((await accounts.register(device(1), 'Ana', PIN)).id);
    ben = ownerKey((await accounts.register(device(2), 'Ben', PIN)).id);
  });
  const { moves } = solve(firstLoop, firstLoop.starts[0]!, 1);
  const view = async (code: string) => races.view(await races.get(code), ana, () => true);
  /** The first car drives the best way round while the others stand still. */
  const drive = async (code: string, owners: string[]): Promise<void> => {
    for (const accel of moves) {
      for (const [i, owner] of owners.entries()) await races.move(owner, code, (await races.get(code)).moves.length, i === 0 ? accel : { x: 0, y: 0 });
    }
  };
  const lobby = async (time: 'none' | 'blitz', rated = true, names = ['anything']): Promise<string> =>
    (await races.lobby.create(ana, 'first-loop', 1, time, ZONE_KINDS, names, rated)).code;

  it('change once at the end of a race, for its time mode only, and again after a rematch', async () => {
    const code = await lobby('blitz');
    await races.lobby.join(ben, code, ['Somebody else']);
    await races.lobby.start(ana, code);
    expect((await view(code)).seats.map((s) => [s.name, s.rating?.value, s.ratingChange])).toEqual([['Ana', 1200, null], ['Ben', 1200, null]]);
    await drive(code, [ana, ben]);
    const over = await view(code);
    expect(over).toMatchObject({ status: 'over', rated: true });
    expect(over.seats.map((s) => [s.rating, s.ratingChange])).toEqual([[{ value: 1220, races: 1 }, 20], [{ value: 1180, races: 1 }, -20]]);
    await races.rematch(ana, code);
    expect((await view(code)).seats.map((s) => [s.rating?.value, s.ratingChange])).toEqual([[1220, null], [1180, null]]);
    await drive(code, [ana, ben]);
    const [mine] = await store.ratings.of([1]);
    expect(mine!.blitz.races).toBe(2);
    expect(mine!.blitz.value).toBeGreaterThan(1235);
    expect(mine!.bullet).toEqual({ value: 1200, races: 0 });
  });
  it.each([
    ['a casual race', () => lobby('blitz', false), 0],
    ['no time limit', () => lobby('none'), 0],
    ['a shared screen', () => lobby('blitz', true, ['Ana', 'Cy']), 1],
    ['an AI car', async () => {
      const code = await lobby('blitz');
      await races.lobby.addAi(ana, code, 'easy');
      return code;
    }, 1],
    ['a guest', async () => {
      const code = await lobby('blitz');
      await races.lobby.join(device(3), code, ['Ben']);
      return code;
    }, 1],
  ])('do not count %s', async (_, make, reasons) => {
    const code = await make();
    expect(await view(code)).toMatchObject({ rated: false, unratedReason: reasons ? expect.stringContaining('Not rated') : null });
    if ((await races.get(code)).seats.length < 2) await races.lobby.join(ben, code, ['Ben']);
    await races.lobby.start(ana, code);
    expect((await races.get(code)).rated).toBe(false);
  });
});

describe('over the network', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  beforeEach(async () => {
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
  });
  afterEach(() => app.close());

  async function connect(n: number) {
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    let me: MeView | null = null;
    let race: RaceView | null = null;
    const errors: string[] = [];
    let raw = '';
    socket.on('message', (data) => {
      raw += String(data);
      const m: ServerMessage = JSON.parse(String(data));
      if (m.type === 'welcome' || m.type === 'me') me = m.me;
      if (m.type === 'race') race = m.race;
      if (m.type === 'closed') race = null;
      if (m.type === 'error') errors.push(m.message);
    });
    await new Promise((done) => socket.once('open', done));
    const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
    send({ type: 'hello', token: device(n) });
    return {
      socket, send, errors, raw: () => raw,
      me: (check: (me: MeView | null) => void) => vi.waitFor(() => check(me)),
      race: (check: (race: RaceView | null) => void) => vi.waitFor(() => check(race)),
    };
  }

  it('lets friends see each other, invite and play a rated race, from any device', async () => {
    const ana = await connect(1);
    const ben = await connect(2);
    ana.send({ type: 'register', name: 'Ana', pin: PIN });
    ben.send({ type: 'register', name: 'Ben', pin: PIN });
    await ben.me((me) => expect(me?.name).toBe('Ben'));
    ana.send({ type: 'addFriend', name: 'Ben' });
    await ben.me((me) => expect(me?.asking).toEqual(['Ana']));
    ana.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'bullet', rated: true, names: ['Ana'] });
    ana.send({ type: 'invite', name: 'Ben' });
    await vi.waitFor(() => expect(ana.errors).toEqual(['You can only invite friends.']));
    ben.send({ type: 'addFriend', name: 'Ana' });
    await ana.me((me) => expect(me?.friends).toMatchObject([{ name: 'Ben', online: true, race: null }]));
    ana.send({ type: 'invite', name: 'Ben' });
    await ana.me((me) => expect(me?.invited).toEqual([{ name: 'Ben', declined: false }]));
    let code = '';
    await ben.me((me) => {
      expect(me?.invites).toMatchObject([{ from: 'Ana', trackName: 'First Loop', time: 'bullet' }]);
      expect(me?.friends[0]?.race).toBe(me?.invites[0]?.code);
      code = me!.invites[0]!.code;
    });
    ben.send({ type: 'join', code, names: ['Ben'] });
    await ben.me((me) => expect(me?.invites).toEqual([]));

    // A rated race does not start behind anyone's back.
    ben.send({ type: 'close' });
    await ana.me((me) => expect(me?.friends[0]?.race).toBeNull());
    ana.send({ type: 'start' });
    await vi.waitFor(() => expect(ana.errors[1]).toContain('Ben is not here'));

    // Ben goes on with the same seat on another device.
    const phone = await connect(3);
    phone.send({ type: 'login', name: 'ben', pin: PIN });
    phone.send({ type: 'open', code });
    await phone.race((r) => expect(r?.seats.map((s) => s.yours)).toEqual([false, true]));
    ana.send({ type: 'start' });
    await phone.race((r) => expect(r).toMatchObject({ status: 'racing', rated: true }));
    phone.send({ type: 'logout' });
    await phone.race((r) => expect(r?.seats.some((s) => s.yours)).toBe(false));
    ben.socket.close();
    await ana.me((me) => expect(me?.friends[0]?.online).toBe(false));
    for (const text of [ana.raw(), phone.raw()]) for (const secret of [PIN, 'account:', device(1), device(2)]) expect(text).not.toContain(secret);
  });
  it('declines an invite without closing the lobby', async () => {
    const [ana, ben] = [await connect(1), await connect(2)];
    ana.send({ type: 'register', name: 'Ana', pin: PIN });
    ben.send({ type: 'register', name: 'Ben', pin: PIN });
    await ben.me((me) => expect(me?.name).toBe('Ben'));
    ana.send({ type: 'addFriend', name: 'Ben' });
    await ben.me((me) => expect(me?.asking).toHaveLength(1));
    ben.send({ type: 'addFriend', name: 'Ana' });
    ana.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'none', names: ['Ana'] });
    await ana.me((me) => expect(me?.friends).toHaveLength(1));
    ana.send({ type: 'invite', name: 'Ben' });
    let code = '';
    await ben.me((me) => (code = me!.invites[0]!.code));
    ben.send({ type: 'declineInvite', code });
    await ben.me((me) => expect(me?.invites).toEqual([]));
    await ana.me((me) => expect(me?.invited).toEqual([{ name: 'Ben', declined: true }]));
  });
  it('gives a new account what its device did as a guest, but an existing one only the car on screen', async () => {
    const guest = await connect(1);
    guest.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'none', names: ['Guest'] });
    let first = '';
    await guest.race((r) => (first = r!.code));
    guest.send({ type: 'close' });
    guest.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'none', names: ['Guest'] });
    let code = '';
    await guest.race((r) => {
      expect(r!.code).not.toBe(first);
      code = r!.code;
    });
    guest.send({ type: 'register', name: 'Ana', pin: PIN });
    await guest.me((me) => expect(me?.name).toBe('Ana'));
    expect((await store.races.recent(9)).map((r) => r.seats[0]!.owner)).toEqual(['account:1', 'account:1']);
    await guest.race((r) => expect(r).toMatchObject({ code, youHost: true }));

    const other = await connect(2);
    for (let i = 0; i < 2; i++) other.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'none', names: ['Guest'] });
    other.send({ type: 'login', name: 'Ana', pin: PIN });
    await other.me((me) => expect(me?.name).toBe('Ana'));
    await other.race((r) => expect(r?.youHost).toBe(true));
    expect((await store.races.recent(9)).filter((r) => r.seats[0]!.owner === guestKey(device(2)))).toHaveLength(1);
    const saved = await wholeDatabase(database);
    for (const secret of [device(1), device(2), PIN]) expect(saved).not.toContain(secret);
  });
  it('brings the theme, the choice of zones and the volume along to other devices', async () => {
    const [pc, phone, ben] = [await connect(1), await connect(2), await connect(3)];
    pc.send({ type: 'saveSettings', theme: 'winter' });
    await vi.waitFor(() => expect(pc.errors).toEqual(['Log in first.']));
    pc.send({ type: 'register', name: 'Ana', pin: PIN });
    ben.send({ type: 'register', name: 'Ben', pin: PIN });
    await pc.me((me) => expect(me?.settings).toEqual({ theme: null, zones: null, sound: null }));
    pc.send({ type: 'saveSettings', theme: 'winter' });
    pc.send({ type: 'saveSettings', zones: [] });
    await pc.me((me) => expect(me?.settings).toEqual({ theme: 'winter', zones: [], sound: null }));
    phone.send({ type: 'login', name: 'Ana', pin: PIN });
    await phone.me((me) => expect(me?.settings).toEqual({ theme: 'winter', zones: [], sound: null }));
    // A device that is already open hears of a change, and other accounts do not get it.
    const sound = { effects: { volume: 35, on: true }, music: { volume: 40, on: false } };
    phone.send({ type: 'saveSettings', theme: 'tokyo', zones: ['oil'], sound });
    await pc.me((me) => expect(me?.settings).toEqual({ theme: 'tokyo', zones: ['oil'], sound }));
    await ben.me((me) => expect(me?.settings).toEqual({ theme: null, zones: null, sound: null }));
    expect(parseMessage(JSON.stringify({ type: 'saveSettings', theme: '"><b>' }))).toBeNull();
    expect(parseMessage(JSON.stringify({ type: 'saveSettings', zones: ['lava'] }))).toBeNull();
    for (const volume of [-1, 101, 1.5, '50']) expect(parseMessage(JSON.stringify({ type: 'saveSettings', sound: { ...sound, effects: { volume, on: true } } }))).toBeNull();
  });
});
