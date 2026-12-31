import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Accounts, ownerKey } from '../server/accounts.ts';
import { chooseLook } from '../server/garage.ts';
import { parseMessage } from '../server/messages.ts';
import { Races } from '../server/races.ts';
import { randomBuild } from '../server/races/builds.ts';
import { stateOf } from '../server/races/state.ts';
import { bestRuns, courseKey } from '../server/runs.ts';
import { Store, type RaceRecord } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import { CARS, PARTS, SLOTS, type Build, type Deed } from '../shared/garage.ts';
import { ghostCar } from '../shared/rules/run.ts';
import { ZONE_KINDS } from '../shared/rules/track.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { BUILDS, isUseful, traitsOfBuild, withCar } from '../shared/upgrades.ts';
import { TestDatabase } from './database.ts';
import { solve } from './solver.ts';

describe('cars and upgrades', () => {
  it('drives the classic car and all that are only a look by the plain rules', () => {
    for (const car of ['classic', 'buggy', 'police', 'rocket', 'prototype'] as const) expect(traitsOfBuild({ car, parts: [] })).toEqual({});
  });

  it('adds upgrades to what the car is, in any order', () => {
    expect(traitsOfBuild({ car: 'classic', parts: ['tires'] })).toEqual({ grip: true, topSpeed: 7 });
    expect(traitsOfBuild({ car: 'classic', parts: ['cage', 'tires'] })).toEqual({ grip: true, topSpeed: 6, crash: 'light' });
    expect(traitsOfBuild({ car: 'classic', parts: ['tires', 'cage'] })).toEqual(traitsOfBuild({ car: 'classic', parts: ['cage', 'tires'] }));
    expect(traitsOfBuild({ car: 'formula', parts: ['brakes', 'cage'] })).toEqual({ brakeFrom: 6, straightFrom: 6, topSpeed: 8 });
    expect(traitsOfBuild({ car: 'muscle', parts: ['brakes'] })).toEqual({ strongTurbo: true, straightFrom: 7, brakeFrom: 7 });
  });

  it('knows which upgrades are of no use', () => {
    const useless: Build[] = [
      { car: 'rally', parts: ['tires'] }, { car: 'pickup', parts: ['cage'] }, { car: 'muscle', parts: ['engine'] },
      // With top speed 6 there is nothing left to brake from.
      { car: 'rally', parts: ['brakes', 'cage'] },
      { car: 'classic', parts: ['engine', 'engine'] }, { car: 'classic', parts: ['engine', 'brakes', 'tires'] },
    ];
    expect(useless.filter(isUseful)).toEqual([]);
    expect(BUILDS).toHaveLength(41);
    expect(withCar({ car: 'classic', parts: ['engine', 'tires'] }, 'muscle')).toEqual({ car: 'muscle', parts: ['tires'] });
  });

  it('gives AI cars a car with two upgrades that are of use', () => {
    for (let i = 0; i < 100; i++) {
      const build = randomBuild();
      expect(build.parts).toHaveLength(SLOTS);
      expect(isUseful(build)).toBe(true);
    }
  });

  // The balance was measured on 14 tracks. This only notices when a number is far off.
  it('makes no build much better or worse than the classic car', () => {
    const plain = solve(firstLoop, firstLoop.starts[0]!, 1).turns;
    for (const build of BUILDS) {
      const { turns } = solve(firstLoop, firstLoop.starts[0]!, 1, false, traitsOfBuild(build));
      expect(Math.abs(turns - plain)).toBeLessThanOrEqual(1);
    }
  }, 60_000);
});

it('only takes builds that exist', () => {
  const parse = (m: object) => parseMessage(JSON.stringify(m));
  expect(parse({ type: 'setBuild', seat: 0, car: 'rally', parts: ['engine'] })).toEqual({ type: 'setBuild', seat: 0, car: 'rally', parts: ['engine'] });
  for (const parts of [undefined, 'engine', ['wings'], ['engine', 'brakes', 'cage']]) expect(parse({ type: 'setBuild', seat: 0, car: 'rally', parts })).toBeNull();
  expect(parse({ type: 'chooseLook', parts: ['engine'] })).toEqual({ type: 'chooseLook', parts: ['engine'] });
  expect(parse({ type: 'chooseLook', parts: ['wings'] })).toBeNull();
  const race = { type: 'create', trackId: 'x', laps: 1, time: 'none', zones: [], names: [] };
  expect(parse({ ...race, cars: 'all' })).toMatchObject({ cars: 'all' });
  expect(parse({ ...race, cars: 'mine' })).toBeNull();
  expect(parse({ type: 'move', turn: 0, accel: { x: -2, y: 0 } })).not.toBeNull();
  expect(parse({ type: 'move', turn: 0, accel: { x: -3, y: 0 } })).toBeNull();
  expect(parse({ type: 'move', turn: 0, accel: { x: -2, y: 1 } })).toBeNull();
});

describe('a race in which cars drive differently', () => {
  const database = new TestDatabase();
  afterAll(() => database.close());
  let store: Store;
  let races: Races;
  let ana: string;
  let ben: string;
  beforeEach(async () => {
    await database.clear();
    store = await Store.open(database);
    races = new Races(store, await Tracks.open(store));
    const accounts = new Accounts(store);
    ana = ownerKey((await accounts.register('1'.repeat(32), 'Ana', '482915')).id);
    ben = ownerKey((await accounts.register('2'.repeat(32), 'Ben', '482915')).id);
  });

  const did = (account: number, deed: Deed, times: number) => store.garage.add(Array.from({ length: times }, (_, i) => ({ account, deed, source: String(i) })));
  const everything = async (account: number) => {
    for (const { goal } of [...CARS, ...PARTS]) if (goal) await did(account, goal.deed, goal.times);
  };
  const open = async (cars: 'same' | 'own' | 'all', names = ['Ana'], rated = false): Promise<string> => {
    const { code } = await races.lobby.create(ana, 'first-loop', 1, rated ? 'blitz' : 'none', ZONE_KINDS, names, rated, cars);
    await races.lobby.join(ben, code, ['Ben']);
    return code;
  };
  const builds = (race: RaceRecord) => race.seats.map((s) => s.build);
  /** The first car drives the quickest way for its build, and all others stay on the line. */
  const play = async (race: RaceRecord): Promise<RaceRecord> => {
    const { moves } = solve(firstLoop, firstLoop.starts[0]!, 1, false, race.seats[0]!.traits);
    while (race.status === 'racing') {
      const { current, cars } = stateOf(race);
      race = await races.move(race.seats[current]!.owner!, race.code, race.moves.length, current === 0 ? moves[cars[0]!.path.length]! : { x: 0, y: 0 });
    }
    return race;
  };

  it('only lets an account take the upgrades it has unlocked, and takes out what does nothing for a new car', async () => {
    await expect(chooseLook(store, 1, { parts: ['engine'] })).rejects.toThrow('not unlocked');
    await everything(1);
    await expect(chooseLook(store, 1, { car: 'muscle', parts: ['engine'] })).rejects.toThrow('do not go together');
    await chooseLook(store, 1, { parts: ['engine', 'tires'], trail: 'line' });
    await chooseLook(store, 1, { car: 'muscle' });
    expect(await store.garage.picked([1])).toEqual([{ look: { car: 'muscle', trail: 'line' }, parts: ['tires'] }]);
  });

  it('gives everyone the car from their garage, and guests the classic one', async () => {
    await everything(1);
    await chooseLook(store, 1, { car: 'rally', parts: ['engine'] });
    const code = await open('own', ['Ana', 'Guest']);
    await expect(races.lobby.setBuild(ana, code, 1, { car: 'rally', parts: [] })).rejects.toThrow('from their garage');
    const lobby = await races.view(await races.get(code), ben, () => true);
    expect(lobby.seats.map((s) => [s.build, s.traits])).toEqual([[{ car: 'rally', parts: ['engine'] }, null], [{ car: 'classic', parts: [] }, null], [{ car: 'classic', parts: [] }, null]]);

    let race = await races.lobby.start(ana, code);
    // Another car in the garage changes nothing about a race that is running.
    await chooseLook(store, 1, { car: 'formula' });
    const view = await races.view(race, ben, () => true);
    expect(view.seats[0]).toMatchObject({ look: { car: 'rally' }, build: { car: 'rally', parts: ['engine'] }, traits: { grip: true, topSpeed: 7, strongTurbo: true, missMore: 1 } });
    race = await play(race);
    expect(stateOf(race).winners).toEqual([0]);
    expect(builds(await races.rematch(ana, code))[0]).toEqual({ car: 'formula', parts: ['engine'] });
  });

  it('lets everyone take any car when the host opens them all, for that lobby only', async () => {
    const code = await open('all', ['Ana', 'Guest']);
    await expect(races.lobby.setBuild(ben, code, 0, { car: 'rally', parts: [] })).rejects.toThrow('not your car');
    await expect(races.lobby.setBuild(ana, code, 0, { car: 'rally', parts: ['tires'] })).rejects.toThrow('do not go together');
    await races.lobby.setBuild(ana, code, 0, { car: 'formula', parts: ['brakes', 'cage'] });
    await races.lobby.setBuild(ana, code, 1, { car: 'pickup', parts: [] });
    const race = await play(await races.lobby.start(ana, code));
    const chosen = [{ car: 'formula', parts: ['brakes', 'cage'] }, { car: 'pickup', parts: [] }, { car: 'classic', parts: [] }];
    expect(builds(race)).toEqual(chosen);
    expect(await store.garage.picked([1])).toEqual([{ look: { car: 'classic', trail: 'line' }, parts: [] }]);
    const lobby = await races.backToLobby(ana, code, () => true);
    expect(builds(lobby)).toEqual([chosen[0], chosen[1], chosen[2]]);
    expect(lobby.seats.some((s) => s.traits)).toBe(false);
  });

  it('is never rated, and leaves all other races as they were', async () => {
    const different = await races.lobby.start(ana, await open('own', ['Ana'], true));
    expect(different.rated).toBe(false);
    await everything(1);
    await chooseLook(store, 1, { car: 'rally', parts: ['engine'] });
    const code = await open('same', ['Ana'], true);
    await expect(races.lobby.setBuild(ana, code, 0, { car: 'rally', parts: [] })).rejects.toThrow();
    const same = await races.lobby.start(ana, code);
    expect(same.rated).toBe(true);
    expect([...same.seats.map((s) => s.traits), ...same.seats.map((s) => s.build)]).toEqual([undefined, undefined, undefined, undefined]);
    expect((await races.view(same, ben, () => true)).seats[0]).toMatchObject({ look: { car: 'rally' }, build: null, traits: null });
  });

  it('has best runs of its own, whose ghosts drive with the build of their run', async () => {
    expect(courseKey(firstLoop, 1, true)).not.toBe(courseKey(firstLoop, 1));
    await everything(1);
    await chooseLook(store, 1, { car: 'formula', parts: ['engine'] });
    const alone = (rival: string | null) => races.solo.create(ana, 'first-loop', 1, 'none', ZONE_KINDS, 'Ana', rival, true);
    let race = await alone(null);
    const { moves, turns } = solve(firstLoop, firstLoop.starts[0]!, 1, false, race.seats[0]!.traits);
    for (const accel of moves) race = await races.move(ana, race.code, race.moves.length, accel);
    expect(race.bests).toEqual([{ seat: 0, turns, before: null }]);
    const list = (traits: boolean) => bestRuns(store, ana, [], firstLoop, 1, traits);
    expect(await list(true)).toEqual([{ name: 'Ana', yours: true, turns, build: { car: 'formula', parts: ['engine'] } }]);
    expect(await list(false)).toEqual([]);

    await chooseLook(store, 1, { car: 'classic', parts: [] });
    race = await alone(ana);
    expect(race.seats[0]!.build).toEqual({ car: 'classic', parts: [] });
    expect(race.ghost!.run).toMatchObject({ build: { car: 'formula', parts: ['engine'] }, traits: { crash: 'heavy', missMore: 1 } });
    expect(ghostCar(firstLoop, race.ghost!.run).turns).toBe(turns);
  });
});
