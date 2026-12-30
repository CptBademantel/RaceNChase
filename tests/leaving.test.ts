import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { startApp } from '../server/app.ts';
import { missingPlayers, withWalkover } from '../server/races/leaving.ts';
import type { RaceRecord, Seat } from '../server/store.ts';
import type { ClientMessage, RaceView, ServerMessage } from '../shared/protocol.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';

const COME_BACK = 400;

const person = (owner: string, more: Partial<Seat> = {}): Seat => ({ name: owner, owner, ...more });
const ai: Seat = { name: 'Easy AI', owner: null, ai: 'easy' };
const raceOf = (seats: readonly Seat[], more: Partial<RaceRecord> = {}): RaceRecord => ({ code: 'ABCD', status: 'racing', track: firstLoop, laps: 1, seats, moves: [], updatedAt: 0, ...more });
const missing = (race: RaceRecord, ...here: string[]): string[] => missingPlayers(race, (owner) => here.includes(owner));

describe('who has to come back', () => {
  it('is everyone who is gone while somebody else is there', () => {
    const race = raceOf([person('ana'), person('ben'), person('cy')]);
    expect(missing(race, 'ana', 'ben', 'cy')).toEqual([]);
    expect(missing(race, 'ben')).toEqual(['ana', 'cy']);
  });
  it('is nobody when all people are gone, unless only AI cars are left to race', () => {
    expect(missing(raceOf([person('ana'), person('ben')]))).toEqual([]);
    expect(missing(raceOf([person('ana'), person('ben'), ai]))).toEqual([]);
    expect(missing(raceOf([person('ana'), ai]))).toEqual(['ana']);
    expect(missing(raceOf([person('ana'), person('ben', { out: true }), ai]))).toEqual(['ana']);
    // Two players at one screen have only each other to race.
    expect(missing(raceOf([person('ana'), person('ana')]))).toEqual([]);
    expect(missing(raceOf([person('ana'), person('ana'), ai]))).toEqual(['ana']);
  });
  it('is nobody in a lobby, a finished race, a race alone or a tournament', () => {
    const seats = [person('ana'), person('ben')];
    const cup = { code: 'CUPS', name: 'Cup', round: 1 };
    for (const more of [{ status: 'lobby' }, { status: 'over' }, { solo: true }, { tournament: cup }] as const) expect(missing(raceOf(seats, more), 'ben')).toEqual([]);
  });
  it('is nobody who is already out', () => {
    expect(missing(raceOf([person('ana', { out: true }), person('ben'), person('cy')]), 'ben', 'cy')).toEqual([]);
  });
});

describe('a race without people', () => {
  const out = person('ana', { out: true });
  it('is over, and the AI in front wins', () => {
    const { forward } = firstLoop;
    const go = { x: Math.sign(forward.x), y: Math.sign(forward.y) };
    const race = raceOf([out, ai, ai], { moves: [{ x: 0, y: 0 }, { x: 0, y: 0 }, go] });
    expect(withWalkover(race)).toMatchObject({ status: 'over', walkover: [2] });
  });
  it('goes on in a tournament, which needs the result', () => {
    const race = raceOf([out, ai, ai], { tournament: { code: 'CUPS', name: 'Cup', round: 1 } });
    expect(withWalkover(race)).toBe(race);
  });
});

const database = new TestDatabase();
afterAll(() => database.close());

describe('leaving a race', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  beforeEach(async () => {
    await database.clear();
    app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0, comeBackTime: COME_BACK });
  });
  afterEach(() => app.close());

  async function device(id: number) {
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    const seen: ServerMessage[] = [];
    socket.on('message', (data) => seen.push(JSON.parse(String(data))));
    await new Promise((done) => socket.once('open', done));
    const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
    const race = (when: (r: RaceView) => boolean = () => true): Promise<RaceView> =>
      vi.waitFor(() => {
        const message = seen.findLast((m) => m.type === 'race');
        if (!message || !when(message.race)) throw new Error('No such race yet');
        return message.race;
      }, { timeout: 5000 });
    send({ type: 'hello', token: String(id).repeat(32) });
    await vi.waitFor(() => expect(seen.some((m) => m.type === 'races')).toBe(true));
    return { socket, send, race };
  }
  type Device = Awaited<ReturnType<typeof device>>;

  async function running(people: number, aiCars = 0): Promise<{ devices: Device[]; code: string }> {
    const devices: Device[] = [];
    for (let i = 1; i <= people; i++) devices.push(await device(i));
    const host = devices[0]!;
    host.send({ type: 'create', trackId: 'first-loop', laps: 1, time: 'none', zones: [], names: ['Player 1'] });
    const { code } = await host.race();
    for (const [i, d] of devices.entries()) if (i > 0) d.send({ type: 'join', code, names: [`Player ${i + 1}`] });
    for (let i = 0; i < aiCars; i++) host.send({ type: 'addAi', level: 'easy' });
    await host.race((r) => r.seats.length === people + aiCars);
    host.send({ type: 'start' });
    for (const d of devices) await d.race((r) => r.status === 'racing');
    return { devices, code };
  }
  const later = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

  it('is seen by the others, who go on once the time is up', async () => {
    const { devices: [ana, ben, cy] } = await running(3);
    ana!.socket.close();
    const waiting = await ben!.race((r) => r.seats[0]!.outIn !== null);
    expect(waiting.seats[0]!.outIn).toBeLessThanOrEqual(COME_BACK);
    expect(waiting.seats[0]!.out).toBe(false);
    expect(waiting.moves).toEqual([]);
    const after = await ben!.race((r) => r.seats[0]!.out);
    expect(after).toMatchObject({ status: 'racing', walkover: null });
    // The car rolled on, so it is Ben's turn.
    expect(after.moves).toHaveLength(1);
    // Going to another page of the game counts too.
    cy!.send({ type: 'close' });
    expect(await ben!.race((r) => r.status === 'over')).toMatchObject({ walkover: [1] });
  });

  it('costs nothing for those who come back in time, on any device', async () => {
    const { devices: [ana, ben], code } = await running(2);
    ana!.socket.close();
    await ben!.race((r) => r.seats[0]!.outIn !== null);
    const again = await device(1);
    again.send({ type: 'open', code });
    await ben!.race((r) => r.seats[0]!.outIn === null);
    await later(COME_BACK * 1.5);
    again.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    expect((await ben!.race((r) => r.moves.length === 1)).status).toBe('racing');
  });

  it('does not count while somebody only writes or reads in the chat', async () => {
    const { code, devices: [ana, ben] } = await running(2, 1);
    // Nobody moves for longer than the time to come back. Ana writes, and Ben only reads.
    for (let i = 0; i < 6; i++) {
      ana!.send({ type: 'say', code, text: `Line ${i}` });
      await later(COME_BACK / 3);
    }
    ana!.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    const race = await ben!.race((r) => r.moves.length === 1);
    expect(race.status).toBe('racing');
    expect(race.seats.map((s) => [s.out, s.outIn])).toEqual([[false, null], [false, null], [false, null]]);
  });

  it('cancels a race against AI cars', async () => {
    const { devices: [ana], code } = await running(1, 2);
    ana!.socket.close();
    await later(COME_BACK * 2);
    const again = await device(1);
    again.send({ type: 'open', code });
    const race = await again.race();
    expect(race).toMatchObject({ status: 'over', moves: [] });
    expect(race.seats[0]!.out).toBe(true);
    expect(race.walkover).not.toContain(0);
    expect(race.walkover!.length).toBeGreaterThan(0);
    again.send({ type: 'rematch' });
    expect((await again.race((r) => r.status === 'racing')).seats[0]!.out).toBe(false);
  });

  it('lets the race rest when all people have left, until one is back', async () => {
    const { devices: [ana, ben], code } = await running(2);
    ana!.socket.close();
    ben!.socket.close();
    await later(COME_BACK * 2);
    const again = await device(2);
    again.send({ type: 'open', code });
    const race = await again.race();
    expect(race.status).toBe('racing');
    expect(race.seats.map((s) => s.outIn !== null)).toEqual([true, false]);
    expect(await again.race((r) => r.status === 'over')).toMatchObject({ walkover: [1] });
  });
});
