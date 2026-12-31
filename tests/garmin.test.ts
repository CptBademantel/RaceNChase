import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { ZONE_KINDS } from '../shared/rules/track.ts';
import { TestDatabase } from './database.ts';
import { signUp } from './sign-up.ts';

const secret = (n: number) => String(n).repeat(32);
const database = new TestDatabase();
afterAll(() => database.close());

let folder: string;
let app: Awaited<ReturnType<typeof startApp>>;
const sockets: WebSocket[] = [];
const start = async (inviteOnly = false) => {
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: folder, aiPause: 0, inviteOnly });
};
beforeEach(async () => {
  await database.clear();
  folder = mkdtempSync(join(tmpdir(), 'garmin-'));
});
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  await app.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Asks like the watch does, which takes over a new session by itself. */
class Watch {
  readonly device: string;
  session: string | null = null;
  last: any = { seen: 0 };
  constructor(n: number) {
    this.device = secret(n);
  }
  async ask(more: object = {}): Promise<Watch['last']> {
    const response = await fetch(`http://127.0.0.1:${app.port}/garmin`, {
      method: 'POST', body: JSON.stringify({ device: this.device, session: this.session, seen: this.last.seen, key: this.last.key, ...more }),
    });
    expect(response.status).toBe(200);
    this.last = await response.json();
    if ('session' in this.last) this.session = this.last.session;
    return this.last;
  }
  do(...send: ClientMessage[]): Promise<Watch['last']> {
    return this.ask({ send });
  }
  async until(when: (answer: Watch['last']) => boolean): Promise<Watch['last']> {
    while (!when(this.last)) await this.ask();
    return this.last;
  }
}

async function browser(n: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  sockets.push(socket);
  const seen: ServerMessage[] = [];
  let wake = () => {};
  socket.on('message', (data) => {
    seen.push(JSON.parse(String(data)));
    wake();
  });
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage) => socket.send(JSON.stringify(message));
  const next = async <T extends ServerMessage['type']>(type: T): Promise<Extract<ServerMessage, { type: T }>> => {
    for (;;) {
      while (seen.length > 0) {
        const message = seen.shift()!;
        if (message.type === type) return message as Extract<ServerMessage, { type: T }>;
      }
      await new Promise<void>((done) => (wake = done));
    }
  };
  send({ type: 'hello', token: secret(n) });
  await next('welcome');
  return { send, next };
}

const create = { type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: ZONE_KINDS, names: ['Watch'] } as const;

describe('a Garmin watch', () => {
  it('races against a browser', async () => {
    await start();
    const ana = await browser(1);
    ana.send({ ...create, names: ['Ana'] });
    const { code } = (await ana.next('race')).race;
    const watch = new Watch(2);
    expect((await watch.ask()).races).toEqual([[code, 'First Loop', 'Join Ana']]);
    const lobby = await watch.do({ type: 'join', code, names: ['Watch'] });
    expect(lobby).toMatchObject({ at: 'race', status: 'lobby', host: false, options: [], track: { name: 'First Loop', w: 56 } });
    expect(lobby.track.outer.length % 2).toBe(0);
    const waiting = watch.ask();
    ana.send({ type: 'start' });
    expect(await waiting).toMatchObject({ status: 'racing', current: 0, options: [], title: 'Ana' });
    // The watch has the track by now.
    expect(watch.last.track).toBeUndefined();
    ana.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    const mine = await watch.until((a) => a.options?.length > 0);
    expect(mine).toMatchObject({ title: 'Your turn', turn: 1 });
    expect(mine.options).toHaveLength(9);
    const [, , x, y] = mine.options.find((o: number[]) => o[4] === 0 && (o[2] !== 0 || o[3] !== 0));
    expect(await watch.do({ type: 'move', turn: 1, accel: { x, y } })).toMatchObject({ turn: 2, options: [], title: 'Ana' });
    let race = (await ana.next('race')).race;
    while (race.moves.length < 2) race = (await ana.next('race')).race;
    expect(race.moves[1]).toEqual({ x, y });
    expect(race.seats[1]).toMatchObject({ name: 'Watch', connected: true });
  });

  it('starts a race against an AI car in one go and drives it to the end', async () => {
    await start();
    const watch = new Watch(1);
    await watch.do(create, { type: 'addAi', level: 'easy' }, { type: 'start' });
    expect(watch.last).toMatchObject({ status: 'racing', title: 'Your turn', turn: 0 });
    // Without a plan it crashes into walls until the AI car wins.
    while (watch.last.status !== 'over') {
      if (watch.last.options.length === 0) await watch.ask();
      else {
        const [, , x, y] = watch.last.options.find((o: number[]) => o[4] !== 2);
        await watch.do({ type: 'move', turn: watch.last.turn, accel: { x, y } });
      }
    }
    expect(watch.last.cars[watch.last.current].you).toBe(false);
    expect(watch.last.title).toMatch(/ wins$/);
    expect(await watch.do({ type: 'close' })).toMatchObject({ at: 'home', me: null });
  }, 30_000);

  it('logs in with the code that it shows, and out with a new PIN', async () => {
    await start(true);
    await signUp(database, 'Ana');
    const watch = new Watch(5);
    const { at, code } = await watch.ask();
    expect(at).toBe('code');
    expect(code).toMatch(/^\d{6}$/);
    // Nothing else works yet.
    expect(await watch.do(create)).toMatchObject({ at: 'code', code });
    const ana = await browser(1);
    ana.send({ type: 'linkGarmin', code: code === '000000' ? '000001' : '000000' });
    expect((await ana.next('error')).message).toContain('No watch shows that code');
    const waiting = watch.ask();
    ana.send({ type: 'linkGarmin', code });
    await ana.next('garminLinked');
    expect((await waiting).session).toMatch(/^[0-9a-f]{32}$/);
    expect(await watch.until((a) => a.at === 'home' && a.me !== null)).toMatchObject({ me: 'Ana' });
    // The code is used up.
    ana.send({ type: 'linkGarmin', code });
    await ana.next('error');
    await app.close();
    await start(true);
    expect(await watch.ask()).toMatchObject({ at: 'home', me: 'Ana' });
    const again = await browser(1);
    again.send({ type: 'changePin', old: '482915', pin: '593026' });
    await again.next('pinChanged');
    expect(await watch.until((a) => a.at === 'code')).toMatchObject({ session: null });
  });

  it('goes back to its race after the server was away, and lets the rest wait when something fails', async () => {
    await start();
    const watch = new Watch(1);
    const { code } = await watch.do(create, { type: 'addAi', level: 'easy' });
    await app.close();
    await start();
    expect(await watch.ask({ race: code })).toMatchObject({ at: 'race', code, cars: [{ you: true }, { you: false }] });
    await watch.do({ type: 'close' });
    const failed = await watch.do({ ...create, trackId: 'nowhere' }, { type: 'addAi', level: 'easy' });
    expect(failed).toMatchObject({ at: 'home', error: expect.any(String) });
    expect((await watch.ask({ want: 'tracks' })).tracks).toContainEqual(['first-loop', 'First Loop']);
  });

  it('takes nothing but what a watch can send', async () => {
    await start();
    const post = (body: string) => fetch(`http://127.0.0.1:${app.port}/garmin`, { method: 'POST', body }).then((r) => r.status);
    expect(await post('no')).toBe(400);
    expect(await post(JSON.stringify({ device: 'short' }))).toBe(400);
    expect(await post(JSON.stringify({ device: secret(1), send: [{ type: 'hello', token: secret(2) }] }))).toBe(400);
    expect(await post(JSON.stringify({ device: secret(1), send: [{ type: 'login', name: 'Ana', pin: '1' }] }))).toBe(400);
    expect(await post('x'.repeat(5000))).toBe(400);
    expect((await fetch(`http://127.0.0.1:${app.port}/garmin`)).status).toBe(405);
  });
});
