import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { parseMessage } from '../server/messages.ts';
import { Races } from '../server/races.ts';
import { Store, type RaceRecord } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import type { ClientMessage, RaceView, ServerMessage } from '../shared/protocol.ts';
import { movesLater, replay, rollOn, startRace, type Accel, type RaceState } from '../shared/rules/race.ts';
import { TIME_MODES, type TimeMode } from '../shared/rules/time.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';

const a = (x: number, y: number): Accel => ({ x, y });
const { x: fx, y: fy } = firstLoop.forward;
const go = a(Math.sign(fx), Math.sign(fy));
const keep = a(0, 0);
const second = 1000;

const database = new TestDatabase();
afterAll(() => database.close());

let races: Races;
let store: Store;
beforeEach(async () => {
  await database.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  store = await Store.open(database);
  races = new Races(store, await Tracks.open(store));
});
afterEach(() => {
  vi.useRealTimers();
});

/** A running race with one person per device. */
async function begin(time: TimeMode, owners = ['ana', 'ben']): Promise<string> {
  const { code } = await races.lobby.create(owners[0]!, 'first-loop', 1, time, [], [owners[0]!]);
  for (const owner of owners.slice(1)) await races.lobby.join(owner, code, [owner]);
  await races.lobby.start(owners[0]!, code);
  return code;
}
const view = async (code: string, token = 'ana'): Promise<RaceView> => races.view(await races.get(code), token, () => true);
const tick = async (code: string, watched = true): Promise<RaceRecord> => races.runClock(await races.get(code), watched);
const move = async (token: string, code: string, accel = keep): Promise<RaceRecord> => races.move(token, code, (await races.get(code)).moves.length, accel);
const pass = (seconds: number): void => void vi.advanceTimersByTime(seconds * second);

describe('the clock', () => {
  it('runs down for the current car only and gives time back after a turn, up to the start', async () => {
    const code = await begin('bullet');
    await tick(code);
    pass(5);
    expect((await view(code)).clock).toEqual({ left: [5000, 10000], running: true, expired: [] });
    await move('ana', code);
    await tick(code);
    pass(1);
    expect((await view(code)).clock!.left).toEqual([7000, 9000]);
    await move('ben', code);
    expect((await view(code)).clock!.left).toEqual([7000, 10000]);
  });
  it('lets the car roll on when the time is up, and not before', async () => {
    const code = await begin('blitz');
    await tick(code);
    await move('ana', code, go);
    await move('ben', code);
    await tick(code);
    pass(29);
    expect((await races.timeUp(code)).moves).toHaveLength(2);
    pass(1);
    expect((await races.timeUp(code)).moves).toEqual([go, keep, keep]);
    expect((await view(code)).clock).toMatchObject({ left: [5000, 30000], expired: [0] });
    // Ana still has to be able to read it after Ben's move.
    await move('ben', code);
    expect((await view(code)).clock!.expired).toEqual([0]);
    await move('ana', code);
    expect((await view(code)).clock!.expired).toEqual([]);
  });
  it('rests while nobody is there, and after a restart', async () => {
    const code = await begin('bullet');
    await tick(code);
    pass(4);
    await tick(code, false);
    pass(100);
    expect((await view(code)).clock).toMatchObject({ left: [6000, 10000], running: false });
    expect((await races.timeUp(code)).moves).toEqual([]);
    await tick(code);
    pass(1);
    expect((await view(code)).clock).toMatchObject({ left: [5000, 10000], running: true });
    const restarted = new Races(store, await Tracks.open(store));
    expect((await restarted.view(await restarted.get(code), 'ana', () => true)).clock).toMatchObject({ running: false });
  });
  it('gives up after three rounds without anyone, until somebody moves', async () => {
    const code = await begin('bullet');
    for (let i = 0; i < 6; i++) {
      await tick(code);
      pass(10);
      expect((await races.timeUp(code)).moves).toHaveLength(i + 1);
    }
    await tick(code);
    expect((await view(code)).clock!.running).toBe(false);
    await move('ana', code);
    await tick(code);
    expect((await view(code)).clock!.running).toBe(true);
  });
  it('does not count players who gave up, or what their cars do by themselves', async () => {
    const code = await begin('bullet', ['ana', 'ben', 'cy']);
    await races.giveUp('ben', code, 1);
    // Three rounds of the two who still drive. The car of Ben rolls on in between.
    for (let i = 0; i < 6; i++) {
      expect((await tick(code)).clock!.idle).toBe(i);
      expect((await view(code)).clock!.running).toBe(true);
      pass(10);
      await races.timeUp(code);
    }
    await tick(code);
    expect(await view(code)).toMatchObject({ status: 'racing', clock: { running: false } });
    expect((await races.get(code)).clock!.idle).toBe(6);
    await move('ana', code);
    await tick(code);
    expect((await view(code)).clock!.running).toBe(true);
  });
  it('goes on in a tournament until everyone who stays away is out', async () => {
    const seats = ['ana', 'ben', 'cy'].map((owner) => ({ name: owner, owner }));
    const { code } = await races.forTournaments.create({ code: 'CUPS', name: 'Cup', round: 1 }, firstLoop, 1, 'bullet', false, seats);
    await races.forTournaments.begin(code, () => true);
    for (let i = 0; i < 20 && (await races.get(code)).status === 'racing'; i++) {
      await tick(code);
      pass(10);
      await races.timeUp(code);
    }
    expect(await races.get(code)).toMatchObject({ status: 'over', walkover: [2] });
  });
  it('is not there for AI cars or without a limit', async () => {
    const { code } = await races.lobby.create('ana', 'first-loop', 1, 'bullet', [], ['Ana']);
    await races.lobby.addAi('ana', code, 'easy');
    await races.lobby.start('ana', code);
    await tick(code);
    await move('ana', code);
    await tick(code);
    expect((await view(code)).clock!.running).toBe(false);
    const free = await begin('none');
    await tick(free);
    expect((await view(free)).clock).toBeNull();
    expect(races.timeLeft(await races.get(free))).toBeNull();
  });
  it('allows no undo, but a race without a limit still does', async () => {
    const timed = await begin('rapid');
    await move('ana', timed);
    expect((await view(timed)).canUndo).toBe(false);
    await expect(races.undo('ana', timed, 1)).rejects.toThrow('against the clock');
    const free = await begin('none');
    await move('ana', free);
    expect((await races.undo('ana', free, 1)).moves).toEqual([]);
  });
  it('treats races from before time limits as having none', async () => {
    const code = await begin('none');
    const { time: _, ...old } = await races.get(code);
    await store.races.save(old);
    expect(await view(code)).toMatchObject({ time: 'none', clock: null });
  });
});

describe('a planned move', () => {
  it('is made when the turn comes, costs no time and stays secret until then', async () => {
    const code = await begin('bullet');
    const seenByAna = await view(code);
    await races.premove('ben', code, 0, go);
    expect((await view(code, 'ben')).seats[1]!.premove).toEqual(go);
    expect(await view(code)).toEqual(seenByAna);
    await tick(code);
    await move('ana', code);
    expect((await races.get(code)).moves).toEqual([keep, go]);
    expect((await view(code, 'ben')).clock!.left[1]).toBe(10000);
    expect((await view(code, 'ben')).seats[1]!.premove).toBeNull();
  });
  it('can be changed and dropped', async () => {
    const code = await begin('none');
    await races.premove('ben', code, 0, go);
    await races.premove('ben', code, 0, keep);
    await races.premove('ben', code, 0, null);
    expect((await move('ana', code)).moves).toHaveLength(1);
  });
  it('counts as the move when it arrives just after the turn came, and is ignored a turn late', async () => {
    const code = await begin('none');
    await move('ana', code);
    expect((await races.premove('ben', code, 0, go)).moves).toEqual([keep, go]);
    expect((await races.premove('ben', code, 0, keep)).seats[1]!.premove).toBeUndefined();
  });
  it('is dropped when another car has got in the way', async () => {
    const code = await begin('none');
    const [first, next] = firstLoop.starts;
    // Ben plans to drive to the point that Ana takes first.
    const target = { x: first!.x + go.x, y: first!.y + go.y };
    const accel = a(target.x - next!.x, target.y - next!.y);
    expect(Math.max(Math.abs(accel.x), Math.abs(accel.y))).toBe(1);
    await races.premove('ben', code, 0, accel);
    expect((await move('ana', code, go)).moves).toHaveLength(1);
    expect((await view(code, 'ben')).seats[1]).toMatchObject({ premove: null, premoveLost: true });
    await move('ben', code);
    expect((await view(code, 'ben')).seats[1]!.premoveLost).toBe(false);
  });
  it('works for several cars in a row', async () => {
    const code = await begin('none', ['ana', 'ben', 'cy']);
    await races.premove('cy', code, 0, keep);
    await races.premove('ben', code, 0, keep);
    expect((await move('ana', code)).moves).toHaveLength(3);
  });
  it('needs a device with one player', async () => {
    const { code } = await races.lobby.create('ana', 'first-loop', 1, 'none', [], ['Ana', 'Ben']);
    await races.lobby.start('ana', code);
    await expect(races.premove('ana', code, 0, go)).rejects.toThrow('one player');
    await expect(races.premove('eve', code, 0, go)).rejects.toThrow('one player');
  });
  it('is forgotten when its player takes a move back', async () => {
    const code = await begin('none');
    await move('ana', code);
    await races.premove('ana', code, 1, go);
    expect((await races.undo('ana', code, 1)).seats[0]!.premove).toBeUndefined();
  });
});

describe('the rules behind it', () => {
  const start = (): RaceState => startRace({ track: firstLoop, laps: 1, players: 2 });
  it('knows who gets another turn in the last round', () => {
    const state = start();
    expect([0, 1].map((p) => movesLater(state, p))).toEqual([false, true]);
    const finish = (p: number): RaceState => ({ ...state, current: 1 - p, cars: state.cars.map((c, i) => (i === p ? { ...c, finishedPast: 1 } : c)) });
    expect(movesLater(finish(0), 0)).toBe(false);
    expect(movesLater({ ...finish(1), current: 1 }, 0)).toBe(false);
  });
  it('gives way when keeping the speed would hit another car', () => {
    const state = replay(start().config, [go, keep]);
    const { pos, vel } = state.cars[0]!;
    const blocked = { ...state, cars: [state.cars[0]!, { ...state.cars[1]!, pos: { x: pos.x + vel.x, y: pos.y + vel.y } }] };
    expect(rollOn(state)).toEqual(keep);
    expect(rollOn(blocked)).toEqual(a(-vel.x || 0, -vel.y || 0));
  });
  it('is checked at the door', () => {
    const create = { type: 'create', trackId: 'x', laps: 1, zones: [], names: ['Ana'] };
    expect(parseMessage(JSON.stringify(create))).toBeNull();
    expect(parseMessage(JSON.stringify({ ...create, time: 'slow' }))).toBeNull();
    for (const time of TIME_MODES) expect(parseMessage(JSON.stringify({ ...create, time }))).toMatchObject({ time });
    expect(parseMessage('{"type":"premove","step":0,"accel":{"x":3,"y":0}}')).toBeNull();
    expect(parseMessage('{"type":"premove","step":0,"accel":null}')).toEqual({ type: 'premove', step: 0, accel: null });
  });
});

describe('over the network', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  beforeEach(async () => {
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
  });
  afterEach(() => app.close());

  async function device(id: number) {
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const seen: RaceView[] = [];
    socket.on('message', (data) => {
      const message: ServerMessage = JSON.parse(String(data));
      if (message.type === 'race') seen.push(message.race);
    });
    await new Promise((done) => socket.once('open', done));
    const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
    send({ type: 'hello', token: String(id).repeat(32) });
    const race = (when: (r: RaceView) => boolean): Promise<RaceView> => vi.waitFor(() => {
      const last = seen.at(-1);
      if (!last || !when(last)) throw new Error('Not yet');
      return last;
    });
    return { socket, send, race, seen };
  }

  it('moves for a player who is out of time, and stops once everybody has left', async () => {
    const ana = await device(1);
    const ben = await device(2);
    ana.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'bullet', names: ['Ana'] });
    const { code } = await ana.race(() => true);
    ben.send({ type: 'join', code, names: ['Ben'] });
    await ana.race((r) => r.seats.length === 2);
    ana.send({ type: 'start' });
    await ben.race((r) => r.clock?.running === true);
    await vi.advanceTimersByTimeAsync(10_100);
    expect(await ben.race((r) => r.moves.length === 1)).toMatchObject({ moves: [keep], clock: { running: true, expired: [0] } });

    const before = ben.seen.length;
    ana.send({ type: 'premove', step: 1, accel: go });
    await ana.race((r) => r.seats[0]!.premove !== null);
    expect(ben.seen).toHaveLength(before);

    ana.send({ type: 'close' });
    ben.socket.close();
    const eve = await device(3);
    eve.send({ type: 'open', code });
    await eve.race((r) => !r.clock!.running);
    await vi.advanceTimersByTimeAsync(60_000);
    ana.send({ type: 'open', code });
    expect(await ana.race((r) => r.clock!.running)).toMatchObject({ moves: [keep] });
  });

  it('keeps the time that is left when the server restarts in the middle of a turn', async () => {
    const [ana, ben] = [await device(1), await device(2)];
    ana.send({ type: 'create', trackId: 'first-loop', laps: 1, zones: [], time: 'bullet', names: ['Ana'] });
    const { code } = await ana.race(() => true);
    ben.send({ type: 'join', code, names: ['Ben'] });
    await ana.race((r) => r.seats.length === 2);
    ana.send({ type: 'start' });
    await ben.race((r) => r.clock?.running === true);
    await vi.advanceTimersByTimeAsync(4000);
    await app.close();
    const [now, after] = (await store.races.find(code))!.clock!.left;
    expect(now).toBeLessThanOrEqual(6000);
    expect(now).toBeGreaterThan(5000);
    expect(after).toBe(10_000);
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
    const eve = await device(3);
    eve.send({ type: 'open', code });
    expect((await eve.race(() => true)).clock).toEqual({ left: [now, 10_000], running: false, expired: [] });
  });
});
