import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import type { TrackDraft } from '../shared/rules/draft.ts';
import { TestDatabase } from './database.ts';
import { signUp } from './sign-up.ts';

// One busy visitor must not make everybody else wait.

const database = new TestDatabase();
let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => {
  await signUp(database, 'Ana');
  app = await startApp({ port: 0, host: '127.0.0.1', database });
});
afterAll(async () => {
  await app.close();
  await database.close();
});

async function connect(n: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const seen: ServerMessage[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data)) as ServerMessage));
  await once(socket, 'open');
  const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
  send({ type: 'hello', token: String(n).repeat(32) });
  const errors = (): string[] => seen.flatMap((m) => (m.type === 'error' ? [m.message] : []));
  const until = (check: () => boolean): Promise<void> => expect.poll(check, { timeout: 30_000, interval: 5 }).toBe(true);
  await until(() => seen.some((m) => m.type === 'welcome'));
  return { socket, seen, send, errors, until };
}

const p = (x: number, y: number) => ({ x, y });
/** A big ring with walls like a saw and as many zones as fit, which takes long to check. */
function bigDraft(): TrackDraft {
  const wall = (x1: number, y1: number, x2: number, y2: number, bend: number) => {
    const points = [];
    for (let x = x1; x < x2; x += 4) points.push(p(x, y1 + (((x - x1) / 4) % 2) * bend));
    points.push(p(x2, y1), p(x2, y2));
    for (let x = x2 - 4; x > x1; x -= 4) points.push(p(x, y2 - (((x2 - x) / 4) % 2) * bend));
    return [...points, p(x1, y2)];
  };
  const zones: TrackDraft['zones'] = Array.from({ length: 40 }, (_, i) => ({ kind: 'gravel', area: [p(6 + 2 * i, 60), p(20 + 2 * i, 60), p(20 + 2 * i, 76), p(6 + 2 * i, 76)] }));
  return {
    name: 'Saw', width: 120, height: 80, forward: p(1, 0), line: [p(61, 2), p(61, 31)],
    outer: wall(1, 1, 119, 79, 1), inner: wall(31, 31, 89, 49, 0), zones,
  };
}

describe('a busy visitor', () => {
  it('has a drawing checked while everybody else plays on', async () => {
    const [ana, ben] = await Promise.all([connect(1), connect(2)]);
    ana.send({ type: 'saveTrack', id: null, draft: bigDraft() });
    ana.send({ type: 'saveTrack', id: null, draft: bigDraft() });
    await ana.until(() => ana.errors().length > 0);
    expect(ana.errors()).toEqual(['Your last drawing is still being checked. Try again in a moment.']);
    ben.send({ type: 'open', code: 'NOPE' });
    await ben.until(() => ben.errors().length > 0);
    expect(ana.seen.some((m) => m.type === 'trackSaved')).toBe(false);
    await ana.until(() => ana.seen.some((m) => m.type === 'trackSaved'));
    expect(ana.errors()).toHaveLength(1);
  }, 40_000);

  it('is told to wait after too many messages, on all connections together, and is cut off when that does not help', async () => {
    const [cy, again, dan] = await Promise.all([connect(3), connect(3), connect(4)]);
    for (let i = 0; i < 200; i++) for (const one of [cy, again]) one.send({ type: 'open', code: 'NOPE' });
    const tooMuch = () => [...cy.errors(), ...again.errors()].filter((text) => text.includes('too much')).length;
    await cy.until(() => cy.errors().length + again.errors().length === 400);
    // Each of them has also said hello.
    expect(tooMuch()).toBeGreaterThanOrEqual(100);
    expect(tooMuch()).toBeLessThanOrEqual(102);
    dan.send({ type: 'open', code: 'NOPE' });
    await dan.until(() => dan.errors().length === 1);
    expect(dan.errors()[0]).not.toContain('too much');

    const closed = once(cy.socket, 'close');
    for (let i = 0; i < 3000; i++) cy.send({ type: 'open', code: 'NOPE' });
    await closed;
    dan.send({ type: 'open', code: 'NOPE' });
    await dan.until(() => dan.errors().length === 2);
  }, 40_000);
});
