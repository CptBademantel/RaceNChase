import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { parseMessage } from '../server/messages.ts';
import type { ClientMessage, RaceSummary, RaceView, ServerMessage } from '../shared/protocol.ts';
import type { TimeMode } from '../shared/rules/time.ts';
import { TestDatabase } from './database.ts';

const token = (id: number): string => String(id).repeat(32);

const database = new TestDatabase();
afterAll(() => database.close());

let app: Awaited<ReturnType<typeof startApp>>;
beforeEach(async () => {
  await database.clear();
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
});
afterEach(() => app.close());

async function device(id: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const seen: ServerMessage[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data))));
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
  /** Waits until the latest message of a type is as it should be. */
  const last = <T extends ServerMessage['type']>(type: T, when: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true) =>
    vi.waitFor(() => {
      const message = seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
      if (!message || !when(message)) throw new Error(`No such ${type} yet`);
      return message;
    });
  const race = async (when: (r: RaceView) => boolean = () => true): Promise<RaceView> => (await last('race', (m) => when(m.race))).race;
  const list = async (when: (r: readonly RaceSummary[]) => boolean): Promise<readonly RaceSummary[]> => (await last('races', (m) => when(m.races))).races;
  const count = (type: ServerMessage['type']): number => seen.filter((m) => m.type === type).length;
  send({ type: 'hello', token: token(id) });
  await last('races');
  return { socket, seen, send, last, race, list, count };
}

async function lobby(time: TimeMode = 'none') {
  const ana = await device(1);
  const ben = await device(2);
  ana.send({ type: 'create', trackId: 'first-loop', laps: 1, time, zones: [], names: ['Ana'] });
  const { code } = await ana.race();
  ben.send({ type: 'join', code, names: ['Ben'] });
  await ana.race((r) => r.seats.length === 2);
  return { ana, ben, code };
}

async function running(time: TimeMode = 'none') {
  const players = await lobby(time);
  players.ana.send({ type: 'start' });
  await players.ana.race((r) => r.status === 'racing');
  await players.ben.race((r) => r.status === 'racing');
  return players;
}

describe('watching a race', () => {
  it('shows every move and lets a spectator do nothing', async () => {
    const { ana, code } = await running();
    const eve = await device(3);
    eve.send({ type: 'open', code });
    expect(await eve.race()).toMatchObject({ watchers: 1, youHost: false, canUndo: false });
    for (const message of [
      { type: 'move', turn: 0, accel: { x: 1, y: 0 } }, { type: 'premove', step: 0, accel: { x: 1, y: 0 } }, { type: 'undo', turn: 0 },
      { type: 'start' }, { type: 'rematch' }, { type: 'setWatch', watch: 'nobody' },
    ] as const) {
      const errors = eve.count('error');
      eve.send(message);
      await vi.waitFor(() => expect(eve.count('error')).toBe(errors + 1));
    }
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    expect((await eve.race((r) => r.moves.length === 1)).moves).toEqual([{ x: 1, y: 0 }]);
  });

  it('never gives away a planned move, not even that there is one', async () => {
    const { ben, code } = await running();
    const eve = await device(3);
    eve.send({ type: 'open', code });
    await eve.last('watchers');
    const before = eve.seen.length;
    ben.send({ type: 'premove', step: 0, accel: { x: 1, y: 0 } });
    await ben.race((r) => r.seats[1]!.premove !== null);
    expect(eve.seen).toHaveLength(before);
    const late = await device(4);
    late.send({ type: 'open', code });
    expect((await late.race()).seats.map((s) => s.premove)).toEqual([null, null]);
  });

  it('tells the players how many watch, and sends them nothing else', async () => {
    const { ana, code } = await running('rapid');
    const races = ana.count('race');
    const eve = await device(3);
    const again = await device(3);
    const fay = await device(4);
    for (const d of [eve, again, fay]) d.send({ type: 'open', code });
    await ana.last('watchers', (m) => m.watchers === 2);
    eve.send({ type: 'close' });
    again.socket.close();
    await ana.last('watchers', (m) => m.watchers === 1);
    fay.socket.close();
    await ana.last('watchers', (m) => m.watchers === 0);
    expect(ana.count('race')).toBe(races);
  });

  it('leaves the clock alone', async () => {
    const { ana, ben, code } = await running('rapid');
    const eve = await device(3);
    eve.send({ type: 'open', code });
    expect((await eve.race()).clock!.running).toBe(true);
    ana.send({ type: 'close' });
    ben.socket.close();
    const { left } = (await eve.race((r) => !r.clock!.running)).clock!;
    const fay = await device(4);
    fay.send({ type: 'open', code });
    expect((await fay.race()).clock).toMatchObject({ left, running: false });
    eve.send({ type: 'close' });
    ana.send({ type: 'open', code });
    expect((await fay.race((r) => r.clock!.running)).clock!.running).toBe(true);
  });
});

describe('finding a race to watch', () => {
  it('lists races while one of the players is there', async () => {
    const eve = await device(3);
    const { ana, ben, code } = await running();
    expect(await eve.list((r) => r[0]?.status === 'racing')).toMatchObject([{ code, live: true, yours: false }]);
    ben.socket.close();
    ana.send({ type: 'close' });
    await eve.list((r) => r.length === 0);
    expect(await ana.list((r) => r[0]?.live === false)).toMatchObject([{ code, yours: true }]);
    ana.send({ type: 'open', code });
    await eve.list((r) => r.length === 1);
  });
});

describe('watching with an account', () => {
  it('turns a player who logs out into a spectator, or sends them away', async () => {
    const pin = '482915';
    for (const [watch, name] of [['everyone', 'Ana'], ['nobody', 'Cy']] as const) {
      const ana = await device(watch === 'everyone' ? 1 : 3);
      ana.send({ type: 'register', name, pin });
      ana.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'none', names: [name, 'Ben'] });
      ana.send({ type: 'setWatch', watch });
      ana.send({ type: 'start' });
      await ana.race((r) => r.status === 'racing');
      ana.send({ type: 'logout' });
      if (watch === 'everyone') expect(await ana.race((r) => !r.seats[0]!.yours)).toMatchObject({ watchers: 1 });
      else {
        await ana.last('closed');
        await ana.list((r) => !r.some((race) => race.yours));
      }
    }
  });
});

describe('a race for its players only', () => {
  it('is chosen by the host before the start and sends everyone else away', async () => {
    const { ana, ben, code } = await lobby();
    const eve = await device(3);
    const gus = await device(5);
    eve.send({ type: 'open', code });
    expect(await eve.race()).toMatchObject({ watch: 'everyone', watchers: 0 });
    ben.send({ type: 'setWatch', watch: 'nobody' });
    expect((await ben.last('error')).message).toContain('host');
    ana.send({ type: 'setWatch', watch: 'nobody' });
    await eve.race((r) => r.watch === 'nobody');
    ana.send({ type: 'start' });
    await eve.last('closed');
    expect((await eve.last('error')).message).toContain('Only the players');
    expect(await eve.list((r) => r.length === 0)).toEqual([]);
    expect(await gus.list((r) => r.length === 0)).toEqual([]);
    expect((await ben.race((r) => r.status === 'racing')).watchers).toBe(0);

    const seen = eve.count('race');
    gus.send({ type: 'open', code });
    await gus.last('closed');
    gus.send({ type: 'join', code, names: ['Gus'] });
    expect((await gus.last('error', (m) => m.message.includes('started'))).message).not.toContain('watch');
    ana.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    await ben.race((r) => r.moves.length === 1);
    expect([eve.count('race'), gus.count('race')]).toEqual([seen, 0]);
    ben.send({ type: 'open', code });
    await ben.race((r) => r.moves.length === 1);
  });
  it('is checked at the door', () => {
    expect(parseMessage('{"type":"setWatch","watch":"strangers"}')).toBeNull();
    expect(parseMessage('{"type":"setWatch","watch":"nobody"}')).toEqual({ type: 'setWatch', watch: 'nobody' });
  });
});

describe('friends', () => {
  const PIN = '482915';
  /** Ana and Eve have accounts and are friends. Ben plays against Ana and Fay is a stranger, both without an account. */
  async function friends(watch: 'everyone' | 'friends' | 'nobody') {
    const { ana, ben, code } = await lobby();
    const eve = await device(3);
    const fay = await device(4);
    ana.send({ type: 'register', name: 'Ana', pin: PIN });
    eve.send({ type: 'register', name: 'Eve', pin: PIN });
    await ana.last('me', (m) => m.me !== null);
    await eve.last('me', (m) => m.me !== null);
    ana.send({ type: 'addFriend', name: 'Eve' });
    await eve.last('me', (m) => m.me!.asking.length === 1);
    eve.send({ type: 'addFriend', name: 'Ana' });
    await eve.last('me', (m) => m.me!.friends[0]?.race === code);
    ana.send({ type: 'setWatch', watch });
    await ben.race((r) => r.watch === watch);
    ana.send({ type: 'start' });
    await ben.race((r) => r.status === 'racing');
    return { ana, ben, eve, fay, code };
  }

  it('can watch each other from the friends list, unless the race is for its players only', async () => {
    const { eve, code } = await friends('everyone');
    expect((await eve.last('me', (m) => m.me!.friends[0]!.watch)).me!.friends).toMatchObject([{ name: 'Ana', race: code }]);
    await app.close();
    await database.clear();
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
    const secret = await friends('nobody');
    await secret.eve.last('me', (m) => m.me!.friends[0]!.race === null);
    secret.eve.send({ type: 'open', code: secret.code });
    expect((await secret.eve.last('error')).message).toBe('Only the players can see this race.');
  });

  it('can be the only ones who may watch, for as long as they are friends', async () => {
    const { ana, ben, eve, fay, code } = await friends('friends');
    await eve.list((r) => r[0]?.live === true);
    expect(await fay.list((r) => r.length === 0)).toEqual([]);
    fay.send({ type: 'open', code });
    expect((await fay.last('error')).message).toBe('Only the players and their friends can see this race.');
    eve.send({ type: 'open', code });
    await eve.race((r) => r.status === 'racing');
    await ben.last('watchers', (m) => m.watchers === 1);
    const races = ben.count('race');
    ana.send({ type: 'removeFriend', name: 'Eve' });
    await eve.last('closed');
    await eve.list((r) => r.length === 0);
    await ben.last('watchers', (m) => m.watchers === 0);
    expect(ben.count('race')).toBe(races);
    ana.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    await ben.race((r) => r.moves.length === 1);
    expect((await eve.race()).moves).toEqual([]);
  });

  it('lose sight of the race when they log out', async () => {
    const { ben, eve, code } = await friends('friends');
    eve.send({ type: 'open', code });
    await ben.last('watchers', (m) => m.watchers === 1);
    eve.send({ type: 'logout' });
    await eve.last('closed');
  });
});
