import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Races } from '../server/races.ts';
import { Store } from '../server/store.ts';
import { bringUpToDate, STEPS } from '../server/store/steps.ts';
import { Tracks } from '../server/tracks.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { RULES_VERSION } from '../shared/rules/version.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
beforeEach(() => database.clear());
afterAll(() => database.close());

const ANA = '1'.repeat(32);
const taken = async () => (await database.query('SELECT taken FROM steps ORDER BY taken')).map((row) => row.taken);
const update = (steps: readonly string[]) => database.transaction((query) => bringUpToDate(query, ['CREATE TABLE IF NOT EXISTS cups (name text)'], steps));

/** The tables as the first version with PostgreSQL made them. */
const FIRST_TABLES = [
  'CREATE TABLE tracks (id text PRIMARY KEY, position integer NOT NULL, data jsonb NOT NULL, owner text, added bigint GENERATED ALWAYS AS IDENTITY)',
  'CREATE TABLE races (code text PRIMARY KEY, status text NOT NULL, updated_at bigint NOT NULL, data jsonb NOT NULL)',
  'CREATE INDEX races_by_time ON races (updated_at)',
  'CREATE TABLE imports (source text PRIMARY KEY)',
];

describe('a database from before', () => {
  it('is brought up to date with its races, also from the very first version', async () => {
    for (const table of FIRST_TABLES) await database.query(table);

    const race = {
      code: 'ABCD', status: 'racing', track: firstLoop, laps: 1, updatedAt: 5, moves: [{ x: 1, y: 0 }],
      seats: [{ name: 'Ana', owner: ANA }, { name: 'Hard AI', owner: null, ai: 'hard' }],
    };
    await database.query('INSERT INTO races (code, status, updated_at, data) VALUES ($1, $2, $3, $4)', [race.code, race.status, race.updatedAt, JSON.stringify(race)]);

    const store = await Store.open(database);
    const races = new Races(store, await Tracks.open(store));
    expect(await races.get('ABCD')).toEqual(race);
    expect((await races.recent()).map((r) => r.code)).toEqual(['ABCD']);
    expect((await races.undo(ANA, 'ABCD', 1)).moves).toEqual([]);
    expect(await taken()).toEqual(STEPS.map((_, i) => i + 1));
  });
  it('takes each step once and in order, however often it is opened', async () => {
    await update(['ALTER TABLE cups ADD won integer']);
    const both = ['ALTER TABLE cups ADD won integer', "INSERT INTO cups (name, won) VALUES ('Monaco', 3)"];
    await Promise.all([update(both), update(both)]);
    expect(await database.query('SELECT * FROM cups')).toEqual([{ name: 'Monaco', won: 3 }]);
    expect(await taken()).toEqual([1, 2]);
    // An older version that comes back after a failed update leaves the newer steps alone.
    await update([both[0]!]);
    expect(await taken()).toEqual([1, 2]);
  });
  it('stays as it was when a step fails', async () => {
    await update([]);
    await expect(update(['ALTER TABLE cups ADD won integer', 'ALTER TABLE nothing ADD won integer'])).rejects.toThrow('nothing');
    await update(['ALTER TABLE cups ADD won integer']);
    expect(await taken()).toEqual([1]);
  });
});

describe('a race driven with other rules', () => {
  it('is not shown, and says why', async () => {
    const store = await Store.open(database);
    const races = new Races(store, await Tracks.open(store));
    const { code } = await races.lobby.create(ANA, 'big-oval', 1, 'none', [], ['Ana', 'Ben']);
    const race = await races.lobby.start(ANA, code);
    expect(race.rules).toBe(RULES_VERSION);
    await store.races.save({ ...race, rules: RULES_VERSION + 1 });
    await expect(races.get(code)).rejects.toThrow('rules have changed');
    await expect(races.get('NOPE')).rejects.toThrow('no race with that code');
    expect(await races.recent()).toEqual([]);
    expect(await store.isCodeTaken(code)).toBe(true);
    // Nobody has driven in a lobby yet, so it goes on with the rules of now.
    await store.races.save({ ...race, status: 'lobby', rules: RULES_VERSION + 1 });
    expect((await races.lobby.start(ANA, code)).rules).toBe(RULES_VERSION);
  });
});
