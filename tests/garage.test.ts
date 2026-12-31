import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Accounts, ownerKey } from '../server/accounts.ts';
import { chooseLook, countOldRaces } from '../server/garage.ts';
import { parseMessage } from '../server/messages.ts';
import { Races } from '../server/races.ts';
import { Store, type RaceRecord, type TournamentRecord } from '../server/store.ts';
import { Tournaments } from '../server/tournaments.ts';
import { Tracks } from '../server/tracks.ts';
import { CARS, DEEDS, goalText, isUnlocked, newlyUnlocked, NO_DEEDS, PLAIN, TRAILS } from '../shared/garage.ts';
import type { Point } from '../shared/rules/geometry.ts';
import { replay, type Accel } from '../shared/rules/race.ts';
import { ZONE_KINDS } from '../shared/rules/track.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';
import { solve } from './solver.ts';

const items = [...CARS, ...TRAILS];
const quickest = solve(firstLoop, firstLoop.starts[0] as Point, 1).moves;
const wait: Accel = { x: 0, y: 0 };

describe('the list of cars and trails', () => {
  it('starts with one of each that is free, and the others all have a goal that can be reached', () => {
    expect(items.filter((i) => i.goal === null).map((i) => i.id)).toEqual([PLAIN.car, PLAIN.trail]);
    expect(new Set(items.map((i) => i.name)).size).toBe(items.length);
    for (const { goal } of items) if (goal) expect(goalText(goal)).toMatch(/^[A-Z]/);
    const all = Object.fromEntries(DEEDS.map((d) => [d, 20])) as Record<(typeof DEEDS)[number], number>;
    expect(items.every((i) => isUnlocked(i, all))).toBe(true);
  });

  it('says what is new', () => {
    expect(newlyUnlocked(NO_DEEDS, { ...NO_DEEDS, finish: 1 })).toEqual(['Buggy']);
    expect(newlyUnlocked({ ...NO_DEEDS, finish: 1 }, { ...NO_DEEDS, finish: 2 })).toEqual([]);
  });
});

it('only takes cars and trails that exist', () => {
  const parse = (m: object) => parseMessage(JSON.stringify({ type: 'chooseLook', ...m }));
  expect(parse({ car: 'rally' })).toEqual({ type: 'chooseLook', car: 'rally' });
  expect(parse({ car: 'rally', trail: 'tank' })).toBeNull();
  expect(parse({ car: 7 })).toBeNull();
});

describe('the garage of an account', () => {
  const database = new TestDatabase();
  afterAll(() => database.close());
  let store: Store;
  let races: Races;
  let tracks: Tracks;
  let ana: string;
  let ben: string;
  beforeEach(async () => {
    await database.clear();
    store = await Store.open(database);
    tracks = await Tracks.open(store);
    races = new Races(store, tracks);
    const accounts = new Accounts(store);
    ana = ownerKey((await accounts.register('1'.repeat(32), 'Ana', '482915')).id);
    ben = ownerKey((await accounts.register('2'.repeat(32), 'Ben', '482915')).id);
  });

  /** Ana drives the quickest way, and whoever else is there stays on the line. */
  const play = async (race: RaceRecord): Promise<RaceRecord> => {
    while (race.status === 'racing') {
      const state = replay({ track: race.track, laps: 1, players: race.seats.length }, race.moves);
      const accel = state.current === 0 ? quickest[state.cars[0]!.path.length]! : wait;
      const { owner } = race.seats[state.current]!;
      race = await (owner ? races.move(owner, race.code, race.moves.length, accel) : races.playAi(race.code, race.moves.length, accel));
    }
    return race;
  };
  const against = async (ai: 'easy' | 'hard' | null): Promise<RaceRecord> => {
    const { code } = await races.lobby.create(ana, 'first-loop', 1, 'none', ZONE_KINDS, ['Ana']);
    await (ai ? races.lobby.addAi(ana, code, ai) : races.lobby.join(ben, code, ['Ben']));
    return races.lobby.start(ana, code);
  };

  it('counts a race once, also when its last move is taken back and made again', async () => {
    let race = await play(await against(null));
    expect(race.unlocks).toEqual([{ seat: 0, names: ['Buggy'] }]);
    const once = { ...NO_DEEDS, finish: 1, win: 1, clean: 1, track: 1 };
    expect(await store.garage.deeds(1)).toEqual(once);
    expect(await store.garage.deeds(2)).toEqual(NO_DEEDS);

    race = await races.undo(ben, race.code, race.moves.length);
    expect(race.unlocks).toBeUndefined();
    race = await play(race);
    expect(race.unlocks).toEqual([]);
    expect(await store.garage.deeds(1)).toEqual(once);

    race = await play(await races.rematch(ana, race.code));
    expect(await store.garage.deeds(1)).toEqual({ ...once, finish: 2, win: 2, clean: 2 });
  });

  it('counts strong AI cars, and counts drives alone only as finished races', async () => {
    await play(await against('easy'));
    expect(await store.garage.deeds(1)).toMatchObject({ win: 1, strong: 0 });
    expect((await play(await against('hard'))).unlocks).toEqual([{ seat: 0, names: ['Police car'] }]);
    await play(await races.solo.create(ana, 'first-loop', 1, 'none', ZONE_KINDS, 'Ana', null));
    expect(await store.garage.deeds(1)).toMatchObject({ finish: 3, win: 2, strong: 1, track: 1 });
  });

  it('counts nothing for giving up, or for guests at the same screen', async () => {
    const race = await against(null);
    await races.giveUp(ben, race.code, 1);
    const { code } = await races.lobby.create(ana, 'first-loop', 1, 'none', ZONE_KINDS, ['Ana', 'Guest']);
    let shared = await races.lobby.start(ana, code);
    const guest = solve(firstLoop, firstLoop.starts[1] as Point, 1).moves;
    while (shared.status === 'racing') {
      const { current, cars } = replay({ track: shared.track, laps: 1, players: 2 }, shared.moves);
      shared = await races.move(ana, code, shared.moves.length, current === 0 ? wait : guest[cars[1]!.path.length]!);
    }
    expect(await store.garage.deeds(1)).toEqual(NO_DEEDS);
  });

  it('lets an account take what it has unlocked, for everyone to see', async () => {
    await expect(chooseLook(store, 1, { car: 'buggy' })).rejects.toThrow('not unlocked');
    const race = await play(await against(null));
    await chooseLook(store, 1, { car: 'buggy' });
    await expect(chooseLook(store, 1, { car: 'classic', trail: 'stars' })).rejects.toThrow('not unlocked');
    const view = await races.view(race, ben, () => true);
    expect(view.seats.map((s) => s.look)).toEqual([{ car: 'buggy', trail: 'line' }, PLAIN]);
    expect(view.unlocks).toEqual([{ seat: 0, names: ['Buggy'] }]);
    // A car that only another version of the game knows.
    await database.query("UPDATE looks SET car = 'submarine'");
    expect(await store.garage.picked([1])).toEqual([{ look: PLAIN, parts: [] }]);
  });

  it('counts a tournament for whoever wins it', async () => {
    const tournaments = new Tournaments(store, races, tracks);
    const { code } = await tournaments.create(ana, { name: '', format: 'knockout', trackIds: ['first-loop'], laps: 1, time: 'blitz', zones: [], rated: false, player: 'Ana' });
    await tournaments.join(ben, code, ['Ben']);
    const { races: [race] } = await tournaments.startRound(ana, code, () => true);
    await tournaments.record(await races.forTournaments.begin(race!.code, (owner) => owner === ben));
    expect((await tournaments.find(code))!.status).toBe('over');
    expect([await store.garage.deeds(1), await store.garage.deeds(2)].map((d) => d.cup)).toEqual([0, 1]);
  });

  it('starts with what was done before there was one, and counts that only once', async () => {
    let race = await play(await against('hard'));
    race = await play(await races.rematch(ana, race.code));
    const cup: TournamentRecord = {
      code: 'CUPS', name: 'Cup', format: 'knockout', status: 'over', tracks: [firstLoop], laps: 1, time: 'blitz', rated: false, updatedAt: 1,
      entrants: [{ name: 'Ana', owner: ana }, { name: 'Ben', owner: ben }], rounds: [[{ cars: [0, 1], places: [2, 1], code: 'GONE' }]],
    };
    await store.tournaments.save(cup);
    // As the version before left it.
    const { unlocks: _, ...old } = race;
    await store.races.save(old);
    await database.query('DELETE FROM deeds');
    await countOldRaces(store);
    // The first of the two races is known only as a win.
    expect(await store.garage.deeds(1)).toEqual({ ...NO_DEEDS, finish: 2, win: 2, clean: 1, strong: 1, track: 1 });
    expect(await store.garage.deeds(2)).toEqual({ ...NO_DEEDS, cup: 1 });
    await database.query('DELETE FROM deeds');
    await countOldRaces(store);
    expect(await store.garage.deeds(1)).toEqual(NO_DEEDS);
  });
});
