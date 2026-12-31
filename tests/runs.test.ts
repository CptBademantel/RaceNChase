import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Accounts, ownerKey } from '../server/accounts.ts';
import { guestKey } from '../server/guests.ts';
import { Races } from '../server/races.ts';
import { bestRuns, courseKey } from '../server/runs.ts';
import { Store, type RaceRecord } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import type { Point } from '../shared/rules/geometry.ts';
import { moveOptions, playMove, replay, startRace, type Accel, type RaceState } from '../shared/rules/race.ts';
import { compareRuns, ghostCar, runOf } from '../shared/rules/run.ts';
import { Standings } from '../shared/rules/standings.ts';
import { withZones, ZONE_KINDS } from '../shared/rules/track.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';
import { solve } from './solver.ts';

const [first, second] = firstLoop.starts as [Point, Point];
const quickest = solve(firstLoop, first, 1).moves;
const wait: Accel = { x: 0, y: 0 };
/** The quickest run after standing still for some turns. */
const late = (turns: number): Accel[] => [...Array.from({ length: turns }, () => wait), ...quickest];

describe('a ghost', () => {
  const config = { track: firstLoop, laps: 1, players: 1 };

  it('is where the car was after every turn, also while it misses turns', () => {
    // Speeds up straight ahead until it hits a wall, then drives on slowly.
    const states: RaceState[] = [startRace({ ...config, track: withZones(firstLoop, []) })];
    const crashes = (): number => states.at(-1)!.cars[0]!.path.filter((s) => s.kind === 'crash').length;
    const { forward } = firstLoop;
    while (crashes() === 0) states.push(playMove(states.at(-1)!, { x: Math.sign(forward.x), y: Math.sign(forward.y) }));
    states.push(playMove(states.at(-1)!, wait));
    const { cars: [last] } = states.at(-1)!;
    expect(last!.turns).toBeGreaterThan(last!.path.length);
    for (const { cars: [car] } of states) expect(ghostCar(firstLoop, runOf(last!), car!.turns)).toMatchObject({ pos: car!.pos, vel: car!.vel, laps: car!.laps, turns: car!.turns, path: car!.path });
    const crashedAt = states.at(-3)!.cars[0]!.turns + 1;
    expect(ghostCar(firstLoop, runOf(last!), crashedAt).missing).toBe(last!.turns - 1 - crashedAt);
  });

  it('finishes like the car did', () => {
    const [car] = replay(config, quickest).cars;
    expect(ghostCar(firstLoop, runOf(car!))).toEqual(car);
    expect(ghostCar(firstLoop, runOf(car!), car!.turns - 1).finishedPast).toBeNull();
  });

  it('that finished earlier is ahead, however far the other car gets past the line', () => {
    const state = replay(config, quickest);
    const [car] = state.cars;
    const cars = [{ ...car!, turns: car!.turns + 1, finishedPast: 99 }, car!];
    expect(new Standings(firstLoop).of({ ...state, cars }).map((s) => [s.player, s.place])).toEqual([[1, 1], [0, 2]]);
  });
});

it('fewer turns are better, then more distance past the line', () => {
  expect(compareRuns({ turns: 30, past: 0 }, { turns: 31, past: 9 })).toBeLessThan(0);
  expect(compareRuns({ turns: 30, past: 2 }, { turns: 30, past: 1 })).toBeLessThan(0);
  expect(compareRuns({ turns: 30, past: 2 }, { turns: 30, past: 2 })).toBe(0);
});

it('runs are compared on the same drawing, zones and laps, whatever the track is called', () => {
  const key = courseKey(firstLoop, 1);
  expect(courseKey({ ...firstLoop, id: 'x', name: 'x' }, 1)).toBe(key);
  expect(courseKey(withZones(firstLoop, ZONE_KINDS), 1)).toBe(key);
  const others = [courseKey(firstLoop, 2), courseKey(withZones(firstLoop, ['oil']), 1), courseKey({ ...firstLoop, width: firstLoop.width + 1 }, 1)];
  expect(new Set([key, ...others]).size).toBe(4);
});

describe('best runs', () => {
  const database = new TestDatabase();
  afterAll(() => database.close());
  const PIN = '482915';
  const ANA_DEVICE = '1'.repeat(32);
  const BEN_DEVICE = '2'.repeat(32);
  const ANA = guestKey(ANA_DEVICE);
  const BEN = guestKey(BEN_DEVICE);
  let store: Store;
  let races: Races;
  let accounts: Accounts;
  beforeEach(async () => {
    await database.clear();
    store = await Store.open(database);
    races = new Races(store, await Tracks.open(store));
    accounts = new Accounts(store);
  });

  const solo = (token: string, rival: string | null = null, name = 'Ana'): Promise<RaceRecord> =>
    races.solo.create(token, 'first-loop', 1, 'none', ZONE_KINDS, name, rival);
  /** Plays moves for whoever is up. */
  const play = async (race: RaceRecord, moves: readonly Accel[]): Promise<RaceRecord> => {
    for (const accel of moves) race = await races.move(race.seats[0]!.owner!, race.code, race.moves.length, accel);
    return race;
  };
  const list = (owner: string, friends: Parameters<typeof bestRuns>[2] = [], laps = 1) => bestRuns(store, owner, friends, firstLoop, laps);

  it('are only replaced by better ones', async () => {
    expect((await play(await solo(ANA), late(2))).bests).toEqual([{ seat: 0, turns: quickest.length + 2, before: null }]);
    expect((await play(await solo(ANA), late(3))).bests).toEqual([]);
    expect((await play(await solo(ANA), late(2))).bests).toEqual([]);
    expect((await play(await solo(ANA), quickest)).bests).toEqual([{ seat: 0, turns: quickest.length, before: quickest.length + 2 }]);
    expect(await list(ANA)).toEqual([{ name: 'Ana', yours: true, turns: quickest.length, build: null }]);
    expect(await list(ANA, [], 2)).toEqual([]);
    expect(await list(BEN)).toEqual([]);
  });

  it('come back as the ghost, which a race again brings up to date', async () => {
    await expect(solo(ANA, ANA)).rejects.toThrow('no best run');
    let race = await play(await solo(ANA), late(2));
    expect(race.ghost).toBeUndefined();
    race = await races.rematch(ANA, race.code);
    expect(race.bests).toBeUndefined();
    expect(ghostCar(firstLoop, race.ghost!.run).turns).toBe(quickest.length + 2);
    race = await races.rematch(ANA, (await play(race, quickest)).code);
    expect(ghostCar(firstLoop, race.ghost!.run).turns).toBe(quickest.length);
  });

  it('stay when the last move is taken back', async () => {
    let race = await play(await solo(ANA), quickest);
    race = await races.undo(ANA, race.code, race.moves.length);
    expect(race).toMatchObject({ status: 'racing' });
    expect(race.bests).toBeUndefined();
    expect(await list(ANA)).toHaveLength(1);
  });

  it('count in races with others, and only for cars that finish', async () => {
    let race = await races.lobby.create(ANA, 'first-loop', 1, 'none', ZONE_KINDS, ['Ana']);
    await races.lobby.join(BEN, race.code, ['Ben']);
    race = await races.lobby.start(ANA, race.code);
    while (race.status === 'racing') {
      const state = replay({ track: race.track, laps: 1, players: 2 }, race.moves);
      // Ben stays where he is.
      const accel = state.current === 0 ? quickest[state.cars[0]!.path.length]! : wait;
      race = await races.move(state.current === 0 ? ANA : BEN, race.code, race.moves.length, accel);
    }
    expect(race.bests).toEqual([{ seat: 0, turns: quickest.length, before: null }]);
    expect(await list(BEN)).toEqual([]);
  });

  it('go along to a new account, where friends can race them from the same starting point', async () => {
    await play(await solo(ANA, null, 'Player 1'), quickest);
    const ana = await accounts.register(ANA_DEVICE, 'Ana', PIN);
    const ben = await accounts.register(BEN_DEVICE, 'Ben', PIN);
    expect(await list(ANA)).toEqual([]);
    expect(await list(ownerKey(ana.id))).toEqual([{ name: 'Ana', yours: true, turns: quickest.length, build: null }]);
    expect(await list(ownerKey(ben.id), [ana])).toEqual([{ name: 'Ana', yours: false, turns: quickest.length, build: null }]);

    // As if Ana had set it from the second starting point in a race with others.
    const course = courseKey(firstLoop, 1);
    const [run] = await store.runs.of([ownerKey(ana.id)], course);
    await store.runs.save({ ...run!, run: { ...run!.run, start: second } }, course);
    let race = await solo(ownerKey(ben.id), ownerKey(ana.id));
    expect(race.seats[0]!.name).toBe('Ben');
    const view = await races.view(race, ownerKey(ben.id), () => true);
    expect(view).toMatchObject({ solo: true, firstStart: 1, ghost: { name: 'Ana' } });
    expect(JSON.stringify(view)).not.toContain('account:');
    // The first move has to be one that is free from there.
    const state = startRace({ track: race.track, laps: 1, players: 1, firstStart: 1 });
    race = await play(race, [moveOptions(state).find((o) => o.kind === 'safe')!.accel]);
    expect(race.ghost!.name).toBe('Ana');
  });

  it('are not saved for guests at the screen of an account', async () => {
    const owner = ownerKey((await accounts.register(ANA_DEVICE, 'Ana', PIN)).id);
    const { moves } = solve(firstLoop, second, 1);
    let race = await races.lobby.create(owner, 'first-loop', 1, 'none', ZONE_KINDS, ['Ana', 'Guest']);
    race = await races.lobby.start(owner, race.code);
    while (race.status === 'racing') {
      const state = replay({ track: race.track, laps: 1, players: 2 }, race.moves);
      const accel = state.current === 0 ? wait : moves[state.cars[1]!.path.length]!;
      const { kind } = moveOptions(state).find((o) => o.accel.x === accel.x && o.accel.y === accel.y)!;
      expect(kind).toBe('safe');
      race = await races.move(owner, race.code, race.moves.length, accel);
    }
    expect(race.bests).toEqual([]);
  });

  it('do not fill the list of races', async () => {
    const race = await play(await solo(ANA), quickest.slice(0, -1));
    expect((await races.recent()).map((r) => r.code)).toEqual([race.code]);
    await play(race, quickest.slice(-1));
    expect(await races.recent()).toEqual([]);
  });
});
