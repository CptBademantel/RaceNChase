import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { parseMessage } from '../server/messages.ts';
import type { ClientMessage, RaceView, ServerMessage } from '../shared/protocol.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { solve } from './solver.ts';

const token = (n: number) => String(n).repeat(32);

class Device {
  readonly seen: ServerMessage[] = [];
  #waiting: (() => void)[] = [];
  readonly socket: WebSocket;
  constructor(port: number) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.socket.on('message', (data) => {
      this.seen.push(JSON.parse(String(data)));
      this.#waiting.splice(0).forEach((wake) => wake());
    });
  }
  static async connect(port: number, id: number): Promise<Device> {
    const device = new Device(port);
    await new Promise((done) => device.socket.once('open', done));
    device.send({ type: 'hello', token: token(id) });
    await device.next('welcome');
    return device;
  }
  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }
  /** Takes the next message of a type, skipping others. */
  async next<T extends ServerMessage['type']>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
    for (;;) {
      while (this.seen.length > 0) {
        const message = this.seen.shift()!;
        if (message.type === type) return message as Extract<ServerMessage, { type: T }>;
      }
      await new Promise<void>((done) => this.#waiting.push(done));
    }
  }
  async race(when: (r: RaceView) => boolean = () => true): Promise<RaceView> {
    for (;;) {
      const { race } = await this.next('race');
      if (when(race)) return race;
    }
  }
}

let folder: string;
let app: Awaited<ReturnType<typeof startApp>>;
const start = async () => {
  app = await startApp({ port: 0, host: '127.0.0.1', dataDir: join(folder, 'data'), pageDir: join(folder, 'page') });
};
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'race-n-chase-'));
  await start();
});
afterEach(async () => {
  await app.close();
  rmSync(folder, { recursive: true, force: true });
});

const create = { type: 'create', trackId: 'first-loop', laps: 1, names: ['Ana'] } as const;

async function twoDevices() {
  const ana = await Device.connect(app.port, 1);
  const ben = await Device.connect(app.port, 2);
  ana.send(create);
  const { code } = await ana.race();
  ben.send({ type: 'join', code, names: ['Ben'] });
  await ana.race((r) => r.seats.length === 2);
  ana.send({ type: 'start' });
  await ben.race((r) => r.status === 'racing');
  await ana.race((r) => r.status === 'racing');
  return { ana, ben, code };
}

describe('a race on two devices', () => {
  it('keeps both in step and enforces turns', async () => {
    const { ana, ben } = await twoDevices();
    ben.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    expect((await ben.next('error')).message).toBe('It is not your turn.');
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    const seen = await ben.race();
    expect(seen.moves).toEqual([{ x: 1, y: 0 }]);
    expect(seen.canUndo).toBe(false);
    expect((await ana.race()).canUndo).toBe(true);
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    expect((await ana.next('error')).message).toContain('moved on');
    ben.send({ type: 'undo', turn: 1 });
    expect((await ben.next('error')).message).toContain('Only the player');
    ana.send({ type: 'undo', turn: 1 });
    expect((await ben.race()).moves).toEqual([]);
  });

  it('never sends a device token to anyone', async () => {
    const { ben } = await twoDevices();
    ben.send({ type: 'undo', turn: 0 });
    await ben.next('error');
    ben.send({ type: 'open', code: 'ZZZZ' });
    await ben.next('closed');
    ben.send({ type: 'hello', token: token(2) });
    const everything = JSON.stringify([await ben.next('welcome'), await ben.next('races')]);
    expect(everything).not.toContain(token(1));
    expect(everything).not.toContain('owner');
  });

  it('shows who is connected and survives a server restart', async () => {
    const { ana, ben, code } = await twoDevices();
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 1 } });
    await ben.race((r) => r.moves.length === 1);
    ben.socket.close();
    expect((await ana.race((r) => !r.seats[1]!.connected)).seats[0]!.connected).toBe(true);
    await app.close();
    await start();
    const back = await Device.connect(app.port, 2);
    back.send({ type: 'open', code: code.toLowerCase() });
    const race = await back.race();
    expect(race).toMatchObject({ status: 'racing', moves: [{ x: 1, y: 1 }] });
    expect(race.seats.map((s) => s.yours)).toEqual([false, true]);
  });
});

describe('one device', () => {
  it('can play every seat to the finish and call a rematch', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send({ ...create, names: ['Ana', 'Ben'] });
    await ana.race();
    ana.send({ type: 'start' });
    let race = await ana.race();
    const { moves } = solve(firstLoop, firstLoop.starts[0]!, 1);
    for (const accel of moves) {
      ana.send({ type: 'move', turn: race.moves.length, accel });
      race = await ana.race();
      ana.send({ type: 'move', turn: race.moves.length, accel: { x: 0, y: 0 } });
      race = await ana.race();
    }
    expect(race.status).toBe('over');
    ana.send({ type: 'rematch' });
    expect(await ana.race()).toMatchObject({ status: 'racing', moves: [] });
  });
});

describe('lobbies', () => {
  it('lists open races, limits seats and only lets the host start', async () => {
    const ana = await Device.connect(app.port, 1);
    const ben = await Device.connect(app.port, 2);
    await ben.next('races');
    ana.send({ ...create, names: ['Ana', 'Cy', 'Di'] });
    const { code } = await ana.race();
    expect((await ben.next('races')).races).toMatchObject([{ code, full: false, yours: false, players: ['Ana', 'Cy', 'Di'] }]);
    ben.send({ type: 'join', code, names: ['Ben', 'Eve'] });
    expect((await ben.next('error')).message).toBe('There is room for 1 more player.');
    ben.send({ type: 'join', code, names: ['Ben'] });
    expect((await ben.race()).youHost).toBe(false);
    ben.send({ type: 'start' });
    expect((await ben.next('error')).message).toContain('host');
    ana.send({ type: 'leave' });
    await ana.next('closed');
    expect(await ben.race((r) => r.seats.length === 1)).toMatchObject({ youHost: true });
    ben.send({ type: 'start' });
    expect((await ben.next('error')).message).toContain('at least 2');
    ben.send({ type: 'leave' });
    await ben.next('closed');
    expect((await ben.next('races')).races).toEqual([]);
  });
  it('rejects bad settings', async () => {
    const ana = await Device.connect(app.port, 1);
    for (const bad of [{ trackId: 'nope' }, { laps: 9 }, { laps: 1.5 }, { names: [] }, { names: [' '] }, { names: ['x'.repeat(17)] }, { names: ['a', 'b', 'c', 'd', 'e'] }]) {
      ana.send({ ...create, ...bad });
      expect((await ana.next('error')).message).toBeTruthy();
    }
  });
});

describe('messages and files', () => {
  it('refuses anything the game does not send', () => {
    for (const bad of ['', 'null', '{}', '{"type":"hello","token":"x"}', '{"type":"move","turn":0,"accel":{"x":2,"y":0}}', '{"type":"join","code":"ABCD","names":[1]}']) {
      expect(parseMessage(bad)).toBeNull();
    }
  });
  it('serves the page and nothing outside its folder', async () => {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(folder, 'page'), { recursive: true });
    writeFileSync(join(folder, 'page', 'index.html'), 'hello');
    const get = (path: string) => fetch(`http://127.0.0.1:${app.port}${path}`);
    expect(await (await get('/')).text()).toBe('hello');
    for (const path of ['/missing.js', '/..%2fdata%2frace-n-chase.db', '/%2e%2e/data/race-n-chase.db', '/%zz']) {
      expect((await get(path)).status).toBe(404);
    }
  });
});
