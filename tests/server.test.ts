import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { parseMessage } from '../server/messages.ts';
import type { ClientMessage, RaceView, ServerMessage } from '../shared/protocol.ts';
import type { TrackDraft } from '../shared/rules/draft.ts';
import { builtInTracks, firstLoop } from '../shared/tracks/index.ts';
import { ZONE_KINDS } from '../shared/rules/track.ts';
import { TestDatabase } from './database.ts';
import { signUp } from './sign-up.ts';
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

const database = new TestDatabase();
afterAll(() => database.close());

let folder: string;
let app: Awaited<ReturnType<typeof startApp>>;
const start = async () => {
  app = await startApp({ port: 0, host: '127.0.0.1', database, dataDir: join(folder, 'data'), pageDir: join(folder, 'page'), aiPause: 0 });
};
beforeEach(async () => {
  await database.clear();
  folder = mkdtempSync(join(tmpdir(), 'race-n-chase-'));
  await start();
});
afterEach(async () => {
  await app.close();
  rmSync(folder, { recursive: true, force: true });
});

const create = { type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: ZONE_KINDS, names: ['Ana'] } as const;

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
    expect(race).toMatchObject({ status: 'over', raceNumber: 1 });
    expect(race.seats.map((s) => s.wins)).toEqual([1, 0]);
    ana.send({ type: 'undo', turn: race.moves.length });
    race = await ana.race();
    expect(race.seats.map((s) => s.wins)).toEqual([0, 0]);
    ana.send({ type: 'move', turn: race.moves.length, accel: { x: 0, y: 0 } });
    race = await ana.race();
    ana.send({ type: 'rematch' });
    const again = await ana.race();
    expect(again).toMatchObject({ status: 'racing', moves: [], raceNumber: 2 });
    expect(again.seats.map((s) => s.wins)).toEqual([1, 0]);
  });
});

describe('moves that arrive together', () => {
  it('are made one after the other, so none is made twice or lost', async () => {
    const { ana, ben } = await twoDevices();
    for (let i = 0; i < 5; i++) ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    expect((await ana.race()).moves).toHaveLength(1);
    for (let i = 0; i < 4; i++) expect((await ana.next('error')).message).toContain('moved on');
    ben.send({ type: 'undo', turn: 1 });
    ben.send({ type: 'move', turn: 1, accel: { x: 0, y: 0 } });
    expect((await ben.race((r) => r.moves.length > 1)).moves).toHaveLength(2);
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

describe('car colors', () => {
  it('can be picked before the start, but not taken from another person', async () => {
    const ana = await Device.connect(app.port, 1);
    const ben = await Device.connect(app.port, 2);
    ana.send(create);
    const { code } = await ana.race();
    ana.send({ type: 'addAi', level: 'easy' });
    ben.send({ type: 'join', code, names: ['Ben'] });
    const colors = (r: RaceView) => r.seats.map((s) => s.color);
    expect(colors(await ben.race())).toEqual(['blue', 'red', 'green']);
    ben.send({ type: 'setColor', seat: 2, color: 'gray' });
    expect(colors(await ben.race())).toEqual(['blue', 'red', 'gray']);
    ben.send({ type: 'setColor', seat: 2, color: 'blue' });
    expect((await ben.next('error')).message).toBe('Ana already has that color.');
    ben.send({ type: 'setColor', seat: 0, color: 'pink' });
    expect((await ben.next('error')).message).toBe('That is not your car.');
    ben.send({ type: 'setColor', seat: 2, color: 'red' });
    expect(colors(await ben.race())).toEqual(['blue', 'gray', 'red']);
    await ana.race((r) => colors(r)[2] === 'red');
    ana.send({ type: 'start' });
    await ben.race((r) => r.status === 'racing');
    ben.send({ type: 'setColor', seat: 2, color: 'teal' });
    expect((await ben.next('error')).message).toContain('already started');
  });
});

describe('AI opponents', () => {
  it('answer a move by themselves, and undo takes both moves back', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send(create);
    await ana.race();
    ana.send({ type: 'addAi', level: 'hard' });
    ana.send({ type: 'addAi', level: 'hard' });
    const lobby = await ana.race((r) => r.seats.length === 3);
    expect(lobby.seats.map((s) => [s.ai, s.yours])).toEqual([[null, true], ['hard', false], ['hard', false]]);
    expect(new Set(lobby.seats.map((s) => s.name)).size).toBe(3);
    ana.send({ type: 'start' });
    await ana.race((r) => r.status === 'racing');
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    const answered = await ana.race((r) => r.moves.length === 3);
    expect(answered.canUndo).toBe(true);
    ana.send({ type: 'undo', turn: 3 });
    expect((await ana.race()).moves).toEqual([]);
    ana.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    await ana.race((r) => r.moves.length === 3);
  });
  it('drop an answer that an undo has overtaken', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send(create);
    await ana.race();
    ana.send({ type: 'addAi', level: 'easy' });
    ana.send({ type: 'start' });
    await ana.race((r) => r.status === 'racing');
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    ana.send({ type: 'undo', turn: 1 });
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 1 } });
    const race = await ana.race((r) => r.moves.length === 2);
    expect(race.moves[0]).toEqual({ x: 1, y: 1 });
    expect(ana.seen.filter((m) => m.type === 'error')).toEqual([]);
  });
  it('are managed by the host and never keep an empty lobby alive', async () => {
    const ana = await Device.connect(app.port, 1);
    const ben = await Device.connect(app.port, 2);
    ana.send(create);
    const { code } = await ana.race();
    ana.send({ type: 'addAi', level: 'medium' });
    ben.send({ type: 'join', code, names: ['Ben'] });
    await ben.race((r) => r.seats.length === 3);
    ben.send({ type: 'addAi', level: 'easy' });
    expect((await ben.next('error')).message).toContain('host');
    ana.send({ type: 'removeAi', seat: 0 });
    expect((await ana.next('error')).message).toContain('already gone');
    ana.send({ type: 'leave' });
    expect(await ben.race((r) => r.seats.length === 2)).toMatchObject({ youHost: true });
    ben.send({ type: 'leave' });
    await ben.next('closed');
    ben.send({ type: 'open', code });
    expect((await ben.next('error')).message).toContain('no race');
  });
  it('carry on after a server restart once someone opens the race', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send(create);
    const { code } = await ana.race();
    ana.send({ type: 'addAi', level: 'easy' });
    ana.send({ type: 'start' });
    await ana.race((r) => r.status === 'racing');
    ana.send({ type: 'move', turn: 0, accel: { x: 1, y: 0 } });
    await ana.race((r) => r.moves.length === 1);
    await app.close();
    await start();
    const back = await Device.connect(app.port, 1);
    back.send({ type: 'open', code });
    await back.race((r) => r.moves.length === 2);
  });
});

describe('guests', () => {
  it('race, but not with cars that drive differently or upgrades', async () => {
    await signUp(database, 'Ana');
    const [ana, eve] = [await Device.connect(app.port, 1), await Device.connect(app.port, 2)];
    for (const cars of ['own', 'all'] as const) {
      eve.send({ ...create, cars });
      expect((await eve.next('error')).message).toContain('account');
    }
    eve.send({ type: 'solo', trackId: 'first-loop', laps: 1, time: 'none', zones: [], name: 'Eve', against: 'nobody', traits: true });
    expect((await eve.next('error')).message).toContain('account');
    ana.send({ ...create, cars: 'all', names: ['Ana'] });
    eve.send({ type: 'join', code: (await ana.race()).code, names: ['Eve'] });
    await eve.race();
    eve.send({ type: 'setBuild', seat: 1, car: 'rally', parts: [] });
    expect((await eve.next('error')).message).toContain('account');
    ana.send({ type: 'start' });
    expect((await eve.race((r) => r.status === 'racing')).seats[1]!.build).toEqual({ car: 'classic', parts: [] });
    eve.send({ ...create, names: ['Eve'] });
    expect((await eve.race((r) => r.status === 'lobby')).cars).toBe('same');
  });
});

describe('drawn tracks', () => {
  const p = (x: number, y: number) => ({ x, y });
  const draft: TrackDraft = {
    name: 'Box', width: 20, height: 20, forward: p(1, 0), line: [p(10, 1), p(10, 7)],
    outer: [p(1, 1), p(19, 1), p(19, 19), p(1, 19)], inner: [p(7, 7), p(13, 7), p(13, 13), p(7, 13)],
  };
  beforeEach(() => signUp(database, 'Ana', 'Ben'));
  it('need an account', async () => {
    const eve = await Device.connect(app.port, 3);
    eve.send({ type: 'saveTrack', id: null, draft });
    expect((await eve.next('error')).message).toContain('account');
  });
  it('reach every device, survive a restart and belong to the account that drew them', async () => {
    const ana = await Device.connect(app.port, 1);
    const ben = await Device.connect(app.port, 2);
    ana.send({ type: 'saveTrack', id: null, draft });
    const { id } = await ana.next('trackSaved');
    const seen = (await ben.next('tracks')).tracks;
    expect(seen.map((t) => [t.track.name, t.yours])).toEqual([...builtInTracks.map((t) => [t.name, false]), ['Box', false]]);
    for (const steal of [{ type: 'saveTrack', id, draft }, { type: 'deleteTrack', id }] as const) {
      ben.send(steal);
      expect((await ben.next('error')).message).toContain('Only the device');
    }
    ana.send({ type: 'deleteTrack', id: 'big-oval' });
    expect((await ana.next('error')).message).toContain('Only the device');

    ben.send({ ...create, trackId: id });
    const { code } = await ben.race();
    ana.send({ type: 'saveTrack', id, draft: { ...draft, name: 'Box 2' } });
    expect((await ana.next('trackSaved')).id).toBe(id);
    ana.send({ type: 'deleteTrack', id });
    expect((await ana.next('tracks')).tracks).toHaveLength(builtInTracks.length);
    await app.close();
    await start();
    const back = await Device.connect(app.port, 2);
    back.send({ type: 'open', code });
    expect((await back.race()).track.name).toBe('Box');
  });
  it('are checked by the server too', async () => {
    const ana = await Device.connect(app.port, 1);
    ana.send({ type: 'saveTrack', id: null, draft: { ...draft, inner: draft.outer } });
    expect((await ana.next('error')).message).toContain('each other');
    expect(parseMessage(JSON.stringify({ type: 'saveTrack', id: null, draft: { ...draft, outer: Array(121).fill(p(0, 0)) } }))).toBeNull();
    expect(parseMessage(JSON.stringify({ type: 'saveTrack', id: null, draft: { ...draft, line: [p(1, 1)] } }))).toBeNull();
  });
});

describe('data from a version that kept it in SQLite', () => {
  const old = (owner: boolean) => {
    const file = join(folder, 'data', 'race-n-chase.db');
    mkdirSync(join(folder, 'data'), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE tracks (id TEXT PRIMARY KEY, position INTEGER NOT NULL, data TEXT NOT NULL${owner ? ', owner TEXT' : ''}) STRICT;
      CREATE TABLE races (code TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL, data TEXT NOT NULL) STRICT`);
    const race = { code: 'OLDY', status: 'racing', track: firstLoop, laps: 1, seats: [{ name: 'Ana', owner: token(1) }, { name: 'Ben', owner: token(2) }], moves: [{ x: 1, y: 0 }], updatedAt: 1_700_000_000_000 };
    db.prepare('INSERT INTO races VALUES (?, ?, ?, ?)').run(race.code, race.status, race.updatedAt, JSON.stringify(race));
    if (owner) db.prepare('INSERT INTO tracks VALUES (?, ?, ?, ?)').run('mine', 1000, JSON.stringify({ ...firstLoop, id: 'mine', name: 'Mine' }), token(1));
    db.close();
    return file;
  };
  const restart = async () => {
    await app.close();
    await start();
  };

  it('is carried over once, and the old file stays', async () => {
    const file = old(true);
    await restart();
    let ana = await Device.connect(app.port, 1);
    ana.send({ type: 'open', code: 'OLDY' });
    const race = await ana.race();
    expect(race).toMatchObject({ status: 'racing', time: 'none', moves: [{ x: 1, y: 0 }] });
    expect(race.seats.map((s) => [s.name, s.yours])).toEqual([['Ana', true], ['Ben', false]]);
    const ben = await Device.connect(app.port, 2);
    ben.send({ type: 'move', turn: 1, accel: { x: 1, y: 0 } });
    ben.send({ type: 'open', code: 'OLDY' });
    await ben.race();
    ben.send({ type: 'move', turn: 1, accel: { x: 1, y: 0 } });
    await ana.race((r) => r.moves.length === 2);
    ana.send({ type: 'deleteTrack', id: 'mine' });
    expect((await ana.next('tracks')).tracks).toHaveLength(builtInTracks.length);

    // Starting again must not bring back what has changed since.
    await restart();
    ana = await Device.connect(app.port, 1);
    ana.send({ type: 'open', code: 'OLDY' });
    expect((await ana.race()).moves).toHaveLength(2);
    ana.send({ type: 'deleteTrack', id: 'mine' });
    expect((await ana.next('error')).message).toContain('does not exist');
    expect(existsSync(file)).toBe(true);
  });
  it('can be from before the track editor', async () => {
    old(false);
    await restart();
    const ana = await Device.connect(app.port, 1);
    ana.send({ type: 'open', code: 'OLDY' });
    await ana.race();
  });
});

describe('messages and files', () => {
  it('refuses anything the game does not send', () => {
    for (const bad of ['', 'null', '{}', '{"type":"hello","token":"x"}', '{"type":"move","turn":0,"accel":{"x":3,"y":0}}', '{"type":"join","code":"ABCD","names":[1]}']) {
      expect(parseMessage(bad)).toBeNull();
    }
  });
  it('serves the page and nothing outside its folder', async () => {
    mkdirSync(join(folder, 'page'), { recursive: true });
    writeFileSync(join(folder, 'page', 'index.html'), 'hello');
    const get = (path: string) => fetch(`http://127.0.0.1:${app.port}${path}`);
    expect(await (await get('/')).text()).toBe('hello');
    for (const path of ['/missing.js', '/..%2fdata%2frace-n-chase.db', '/%2e%2e/data/race-n-chase.db', '/%zz']) {
      expect((await get(path)).status).toBe(404);
    }
  });
});
