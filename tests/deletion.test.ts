import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { Accounts } from '../server/accounts.ts';
import { startApp } from '../server/app.ts';
import { Store } from '../server/store.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

const PIN = '482915';
let store: Store;
let accounts: Accounts;
let app: Awaited<ReturnType<typeof startApp>>;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
  accounts = new Accounts(store);
  app = await startApp({ port: 0, host: '127.0.0.1', database, pageDir: '.', aiPause: 0 });
});
afterEach(() => app.close());

/** Somebody with an account of this name. */
async function player(n: number, name: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
  const seen: ServerMessage[] = [];
  socket.on('message', (data) => seen.push(JSON.parse(String(data))));
  await new Promise((done) => socket.once('open', done));
  const send = (message: ClientMessage): void => socket.send(JSON.stringify(message));
  const last = <T extends ServerMessage['type']>(type: T) => seen.findLast((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  const until = (check: () => void) => vi.waitFor(check, { timeout: 1500 });
  send({ type: 'hello', token: String(n).repeat(32) });
  send({ type: 'register', name, pin: PIN });
  await until(() => expect(last('me')?.me?.name).toBe(name));
  return { seen, send, last, until };
}
type Player = Awaited<ReturnType<typeof player>>;

const race = { type: 'create', trackId: 'first-loop', laps: 1, zones: [] } as const;
async function raceOf(host: Player, others: readonly Player[], rated = false): Promise<string> {
  host.send({ ...race, time: rated ? 'blitz' : 'none', rated, names: ['x'] });
  await host.until(() => expect(host.last('race')?.race.status).toBe('lobby'));
  const { code } = host.last('race')!.race;
  for (const [i, other] of others.entries()) {
    other.send({ type: 'join', code, names: ['x'] });
    await host.until(() => expect(host.last('race')?.race.seats).toHaveLength(i + 2));
  }
  host.send({ type: 'start' });
  await host.until(() => expect(host.last('race')?.race.status).toBe('racing'));
  return code;
}

describe('deleting an account', () => {
  it('needs the PIN and leaves nothing behind but races with others, without the name', async () => {
    const [ana, ben] = [await player(1, 'Ana'), await player(2, 'Ben')];
    ana.send({ type: 'addFriend', name: 'Ben' });
    ben.send({ type: 'addFriend', name: 'Ana' });
    ana.send({ type: 'solo', trackId: 'first-loop', laps: 1, time: 'none', zones: [], name: 'Ana', against: 'nobody' });
    await ana.until(() => expect(ana.last('race')).toBeDefined());
    const alone = ana.last('race')!.race.code;
    ana.send({ type: 'close' });
    const code = await raceOf(ben, [ana]);
    await ben.until(() => expect(ben.last('me')?.me?.friends).toHaveLength(1));

    ana.send({ type: 'deleteAccount', pin: '000001' });
    await ana.until(() => expect(ana.last('error')?.message).toBe('That PIN is wrong.'));
    expect(await store.accounts.all()).toHaveLength(2);

    ana.send({ type: 'deleteAccount', pin: PIN });
    await ana.until(() => expect(ana.seen.at(-1)).toEqual({ type: 'me', me: null }));
    expect(ana.last('closed')).toBeDefined();
    await ben.until(() => expect(ben.last('me')?.me?.friends).toEqual([]));
    await ben.until(() => expect(ben.last('race')?.race).toMatchObject({ code, status: 'over', walkover: [0], seats: [{ name: 'Ben' }, { name: 'Deleted player', out: true }] }));
    expect(await store.races.find(alone)).toBeNull();
    for (const table of ['accounts', 'logins', 'known_devices', 'friends', 'ratings', 'invites', 'runs', 'looks', 'deeds', 'races', 'tournaments', 'tracks']) {
      expect(JSON.stringify(await database.query(`SELECT * FROM ${table}`)), table).not.toMatch(/"Ana"|account:1\b/);
    }
    // The name is free again, and a new account has nothing to do with the old one.
    const again = await player(3, 'Ana');
    expect(again.last('races')!.races.every((r) => !r.yours)).toBe(true);
    ben.send({ type: 'rematch' });
    await ben.until(() => expect(ben.last('error')?.message).toContain('Nobody is left'));
    expect((await store.races.find(code))!.status).toBe('over');
  });

  it.each([false, true])('leaves its car out of a rematch, so the others can drive (rated: %s)', async (rated) => {
    const [ana, ben, cy] = [await player(1, 'Ana'), await player(2, 'Ben'), await player(3, 'Cy')];
    const code = await raceOf(ana, [ben, cy], rated);
    ana.send({ type: 'deleteAccount', pin: PIN });
    await ben.until(() => expect(ben.last('race')?.race.seats[0]!.out).toBe(true));
    cy.send({ type: 'giveUp', seat: 2 });
    await ben.until(() => expect(ben.last('race')?.race.status).toBe('over'));
    ben.send({ type: 'rematch' });
    await cy.until(() => expect(cy.last('race')?.race).toMatchObject({ status: 'racing', moves: [], seats: [{ name: 'Ben', wins: 1 }, { name: 'Cy', wins: 0 }] }));
    if (rated) expect(cy.last('race')!.race.clock!.left).toHaveLength(2);
    for (const [i, who] of [ben, cy, ben].entries()) {
      who.send({ type: 'move', turn: i, accel: { x: 0, y: 0 } });
      await cy.until(() => expect(cy.last('race')?.race.moves).toHaveLength(i + 1));
    }
    expect((await store.races.find(code))!.seats).toHaveLength(2);
  });

  it('lets a rated race and a tournament go on for the others', async () => {
    const [ana, ben, cy] = [await player(1, 'Ana'), await player(2, 'Ben'), await player(3, 'Cy')];
    await raceOf(ana, [ben, cy], true);
    ana.send({ type: 'move', turn: 0, accel: { x: 0, y: 0 } });
    await ben.until(() => expect(ben.last('race')?.race.moves).toHaveLength(1));
    ana.send({ type: 'deleteAccount', pin: PIN });
    await ben.until(() => expect(ben.last('race')?.race.seats[0]).toMatchObject({ name: 'Deleted player', out: true }));
    expect(ben.last('race')!.race.status).toBe('racing');
    cy.send({ type: 'giveUp', seat: 2 });
    await ben.until(() => expect(ben.last('race')?.race.status).toBe('over'));
    expect(ben.last('race')!.race.seats.map((s) => Math.sign(s.ratingChange!))).toEqual([-1, 1, -1]);

    ben.send({ type: 'createTournament', name: '', format: 'championship', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'Ben' });
    await ben.until(() => expect(ben.last('tournament')).toBeDefined());
    const cup = ben.last('tournament')!.tournament.code;
    cy.send({ type: 'join', code: cup, names: ['Cy'] });
    await ben.until(() => expect(ben.last('tournament')?.tournament.entrants).toHaveLength(2));
    ben.send({ type: 'start' });
    await cy.until(() => expect(cy.last('race')?.race.tournament?.code).toBe(cup));
    // Who starts in front is drawn by lot.
    const seat = cy.last('race')!.race.seats.findIndex((s) => s.name === 'Cy');
    ben.send({ type: 'deleteAccount', pin: PIN });
    await cy.until(() => expect(cy.last('race')?.race).toMatchObject({ status: 'over', walkover: [seat] }));
    cy.send({ type: 'open', code: cup });
    await cy.until(() => expect(cy.last('tournament')?.tournament).toMatchObject({ status: 'over', name: "Deleted player's cup", entrants: [{ name: 'Deleted player', left: true }, { name: 'Cy' }] }));
    for (const table of ['races', 'tournaments']) expect(JSON.stringify(await database.query(`SELECT * FROM ${table}`)), table).not.toContain('Ben');
  });

  it('keeps the names that people gave to their tournaments', async () => {
    const [ana, ben] = [await player(1, 'Ana'), await player(2, 'Ben')];
    ana.send({ type: 'createTournament', name: "Ana's big cup", format: 'championship', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'x' });
    await ana.until(() => expect(ana.last('tournament')).toBeDefined());
    const { code } = ana.last('tournament')!.tournament;
    ben.send({ type: 'join', code, names: ['x'] });
    await ben.until(() => expect(ben.last('tournament')).toBeDefined());
    ben.send({ type: 'deleteAccount', pin: PIN });
    await ana.until(() => expect(ana.last('tournament')!.tournament.entrants).toHaveLength(1));
    expect(ana.last('tournament')!.tournament.name).toBe("Ana's big cup");
  });
});

describe('admins', () => {
  it('make each other admins and take it back, but there is always one', async () => {
    for (const [i, name] of ['Ana', 'Ben'].entries()) await accounts.register(String(i + 1).repeat(32), name, PIN);
    await accounts.setAdmin('Ana', true);
    await expect(accounts.setAdmin('ana', false)).rejects.toThrow('only admin');
    await expect(accounts.checkDelete('1'.repeat(32), 1, PIN)).rejects.toThrow('only admin');
    await accounts.setAdmin('Ben', true);
    await expect(accounts.pinLink('Ana')).rejects.toThrow('only from the person');
    await accounts.setAdmin('Ana', false);
    expect((await accounts.overview()).accounts.map((a) => [a.name, a.admin])).toEqual([['Ana', false], ['Ben', true]]);
    await accounts.block('Ana', true);
    await expect(accounts.setAdmin('Ana', true)).rejects.toThrow('Unblock');
  });
});
