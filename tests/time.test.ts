import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const a = (x: number, y: number): Accel => ({ x, y });
const { x: fx, y: fy } = firstLoop.forward;
const go = a(Math.sign(fx), Math.sign(fy));
const keep = a(0, 0);
const second = 1000;

let races: Races;
let store: Store;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  store = new Store();
  races = new Races(store, new Tracks(store));
});
afterEach(() => {
  vi.useRealTimers();
  store.close();
});

/** A running race with one person per device. */
function begin(time: TimeMode, owners = ['ana', 'ben']): string {
  const { code } = races.create(owners[0]!, 'first-loop', 1, time, [], [owners[0]!]);
  for (const owner of owners.slice(1)) races.join(owner, code, [owner]);
  races.start(owners[0]!, code);
  return code;
}
const view = (code: string, token = 'ana'): RaceView => races.view(races.get(code), token, () => true);
const tick = (code: string, watched = true): RaceRecord => races.runClock(races.get(code), watched);
const move = (token: string, code: string, accel = keep): RaceRecord => races.move(token, code, races.get(code).moves.length, accel);
const pass = (seconds: number): void => void vi.advanceTimersByTime(seconds * second);

describe('the clock', () => {
  it('runs down for the current car only and gives time back after a turn, up to the start', () => {
    const code = begin('bullet');
    tick(code);
    pass(5);
    expect(view(code).clock).toEqual({ left: [5000, 10000], running: true, expired: [] });
    move('ana', code);
    tick(code);
    pass(1);
    expect(view(code).clock!.left).toEqual([7000, 9000]);
    move('ben', code);
    expect(view(code).clock!.left).toEqual([7000, 10000]);
  });
  it('lets the car roll on when the time is up, and not before', () => {
    const code = begin('blitz');
    tick(code);
    move('ana', code, go);
    move('ben', code);
    tick(code);
    pass(29);
    expect(races.timeUp(code).moves).toHaveLength(2);
    pass(1);
    expect(races.timeUp(code).moves).toEqual([go, keep, keep]);
    expect(view(code).clock).toMatchObject({ left: [5000, 30000], expired: [0] });
    // Ana still has to be able to read it after Ben's move.
    move('ben', code);
    expect(view(code).clock!.expired).toEqual([0]);
    move('ana', code);
    expect(view(code).clock!.expired).toEqual([]);
  });
  it('rests while nobody is there, and after a restart', () => {
    const code = begin('bullet');
    tick(code);
    pass(4);
    tick(code, false);
    pass(100);
    expect(view(code).clock).toMatchObject({ left: [6000, 10000], running: false });
    expect(races.timeUp(code).moves).toEqual([]);
    tick(code);
    pass(1);
    expect(view(code).clock).toMatchObject({ left: [5000, 10000], running: true });
    const restarted = new Races(store, new Tracks(store));
    expect(restarted.view(restarted.get(code), 'ana', () => true).clock).toMatchObject({ running: false });
  });
  it('gives up after three rounds without anyone, until somebody moves', () => {
    const code = begin('bullet');
    for (let i = 0; i < 6; i++) {
      tick(code);
      pass(10);
      expect(races.timeUp(code).moves).toHaveLength(i + 1);
    }
    tick(code);
    expect(view(code).clock!.running).toBe(false);
    move('ana', code);
    tick(code);
    expect(view(code).clock!.running).toBe(true);
  });
  it('is not there for AI cars or without a limit', () => {
    const { code } = races.create('ana', 'first-loop', 1, 'bullet', [], ['Ana']);
    races.addAi('ana', code, 'easy');
    races.start('ana', code);
    tick(code);
    move('ana', code);
    tick(code);
    expect(view(code).clock!.running).toBe(false);
    const free = begin('none');
    tick(free);
    expect(view(free).clock).toBeNull();
    expect(races.timeLeft(races.get(free))).toBeNull();
  });
  it('allows no undo, but a race without a limit still does', () => {
    const timed = begin('rapid');
    move('ana', timed);
    expect(view(timed).canUndo).toBe(false);
    expect(() => races.undo('ana', timed, 1)).toThrow('against the clock');
    const free = begin('none');
    move('ana', free);
    expect(races.undo('ana', free, 1).moves).toEqual([]);
  });
  it('treats races from before time limits as having none', () => {
    const code = begin('none');
    const { time: _, ...old } = races.get(code);
    store.saveRace(old);
    expect(view(code)).toMatchObject({ time: 'none', clock: null });
  });
});

describe('a planned move', () => {
  it('is made when the turn comes, costs no time and stays secret until then', () => {
    const code = begin('bullet');
    const seenByAna = view(code);
    races.premove('ben', code, 0, go);
    expect(view(code, 'ben').seats[1]!.premove).toEqual(go);
    expect(view(code)).toEqual(seenByAna);
    tick(code);
    move('ana', code);
    expect(races.get(code).moves).toEqual([keep, go]);
    expect(view(code, 'ben').clock!.left[1]).toBe(10000);
    expect(view(code, 'ben').seats[1]!.premove).toBeNull();
  });
  it('can be changed and dropped', () => {
    const code = begin('none');
    races.premove('ben', code, 0, go);
    races.premove('ben', code, 0, keep);
    races.premove('ben', code, 0, null);
    expect(move('ana', code).moves).toHaveLength(1);
  });
  it('counts as the move when it arrives just after the turn came, and is ignored a turn late', () => {
    const code = begin('none');
    move('ana', code);
    expect(races.premove('ben', code, 0, go).moves).toEqual([keep, go]);
    expect(races.premove('ben', code, 0, keep).seats[1]!.premove).toBeUndefined();
  });
  it('is dropped when another car has got in the way', () => {
    const code = begin('none');
    const [first, next] = firstLoop.starts;
    // Ben plans to drive to the point that Ana takes first.
    const target = { x: first!.x + go.x, y: first!.y + go.y };
    const accel = a(target.x - next!.x, target.y - next!.y);
    expect(Math.max(Math.abs(accel.x), Math.abs(accel.y))).toBe(1);
    races.premove('ben', code, 0, accel);
    expect(move('ana', code, go).moves).toHaveLength(1);
    expect(view(code, 'ben').seats[1]).toMatchObject({ premove: null, premoveLost: true });
    move('ben', code);
    expect(view(code, 'ben').seats[1]!.premoveLost).toBe(false);
  });
  it('works for several cars in a row', () => {
    const code = begin('none', ['ana', 'ben', 'cy']);
    races.premove('cy', code, 0, keep);
    races.premove('ben', code, 0, keep);
    expect(move('ana', code).moves).toHaveLength(3);
  });
  it('needs a device with one player', () => {
    const { code } = races.create('ana', 'first-loop', 1, 'none', [], ['Ana', 'Ben']);
    races.start('ana', code);
    expect(() => races.premove('ana', code, 0, go)).toThrow('one player');
    expect(() => races.premove('eve', code, 0, go)).toThrow('one player');
  });
  it('is forgotten when its player takes a move back', () => {
    const code = begin('none');
    move('ana', code);
    races.premove('ana', code, 1, go);
    expect(races.undo('ana', code, 1).seats[0]!.premove).toBeUndefined();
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
    expect(parseMessage('{"type":"premove","step":0,"accel":{"x":2,"y":0}}')).toBeNull();
    expect(parseMessage('{"type":"premove","step":0,"accel":null}')).toEqual({ type: 'premove', step: 0, accel: null });
  });
});

describe('over the network', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  beforeEach(async () => {
    app = await startApp({ port: 0, host: '127.0.0.1', pageDir: '.', aiPause: 0 });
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
    ana.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'bullet', zones: [], names: ['Ana'] });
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
});
