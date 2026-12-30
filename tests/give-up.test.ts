import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Accounts, ownerKey } from '../server/accounts.ts';
import { Races } from '../server/races.ts';
import { aiTurn } from '../server/races/ai.ts';
import { placesOf, stateOf } from '../server/races/state.ts';
import { Store, type RaceRecord } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import type { Accel, RaceState } from '../shared/rules/race.ts';
import { Standings, winnersWithout } from '../shared/rules/standings.ts';
import { firstLoop } from '../shared/tracks/index.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

let store: Store;
let races: Races;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
  races = new Races(store, await Tracks.open(store));
});

const keep: Accel = { x: 0, y: 0 };
const go: Accel = { x: Math.sign(firstLoop.forward.x), y: Math.sign(firstLoop.forward.y) };
async function begin(owners: readonly string[], ai = 0): Promise<string> {
  const { code } = await races.lobby.create(owners[0]!, 'first-loop', 1, 'none', [], [owners[0]!]);
  for (const owner of owners.slice(1)) await races.lobby.join(owner, code, [owner]);
  for (let i = 0; i < ai; i++) await races.lobby.addAi(owners[0]!, code, 'easy');
  await races.lobby.start(owners[0]!, code);
  return code;
}
const move = async (owner: string, code: string, accel = keep): Promise<RaceRecord> => races.move(owner, code, (await races.get(code)).moves.length, accel);
const canUndo = async (code: string, owner: string): Promise<boolean> => (await races.view(await races.get(code), owner, () => true)).canUndo;

describe('giving up', () => {
  it('leaves the race to the others, and the car rolls on', async () => {
    const code = await begin(['ana', 'ben', 'cy']);
    await move('ana', code, go);
    // Not up right now, so nothing moves yet.
    expect((await races.giveUp('cy', code, 2)).moves).toHaveLength(1);
    const after = await move('ben', code);
    expect([after.moves.length, stateOf(after).current]).toEqual([3, 0]);
    // On its own turn the car moves right away.
    const over = await races.giveUp('ana', code, 0);
    expect(over).toMatchObject({ status: 'over', walkover: [1] });
    expect(placesOf(over)).toEqual([null, 1, null]);
    expect(await canUndo(code, 'ben')).toBe(false);
    await expect(races.undo('ben', code, over.moves.length)).rejects.toThrow('everyone else is out');
  });
  it('is only for running races with others, and for one\'s own car', async () => {
    const code = await begin(['ana', 'ben', 'cy']);
    await expect(races.giveUp('ana', code, 1)).rejects.toThrow('not your car');
    await expect(races.giveUp('ana', code, 9)).rejects.toThrow('not your car');
    await races.giveUp('ana', code, 0);
    await expect(races.giveUp('ana', code, 0)).rejects.toThrow('no more turns');
    const lobby = await races.lobby.create('ana', 'first-loop', 1, 'none', [], ['ana']);
    await expect(races.giveUp('ana', lobby.code, 0)).rejects.toThrow('not running');
    const alone = await races.solo.create('ana', 'first-loop', 1, 'none', [], 'ana', null);
    await expect(races.giveUp('ana', alone.code, 0)).rejects.toThrow('just leave');
  });
  it('still lets the others take moves back, but not those of the car that rolls', async () => {
    const code = await begin(['ana', 'ben', 'cy']);
    await races.giveUp('ben', code, 1);
    const moved = await move('ana', code, go);
    expect(moved.moves).toHaveLength(2);
    expect(await canUndo(code, 'ben')).toBe(false);
    expect((await races.undo('ana', code, 2)).moves).toEqual([]);
    expect((await move('ana', code)).moves).toHaveLength(2);
  });
  it('cancels the race when only AI cars are left', async () => {
    const code = await begin(['ana'], 2);
    const race = await races.giveUp('ana', code, 0);
    expect(race.status).toBe('over');
    expect(race.walkover).not.toContain(0);
    expect(aiTurn(race)).toBeNull();
  });
  it('brings everyone back for the rematch', async () => {
    const code = await begin(['ana', 'ben']);
    await races.giveUp('ben', code, 1);
    const again = await races.rematch('ana', code);
    expect(again).toMatchObject({ status: 'racing', moves: [] });
    expect(again.walkover).toBeUndefined();
    expect(again.seats.map((s) => [s.out, s.wins])).toEqual([[undefined, 1], [undefined, 0]]);
    expect((await move('ana', code)).status).toBe('racing');
  });
  it('costs rating once the race is under way', async () => {
    const accounts = new Accounts(store);
    const owners = [];
    for (const [i, name] of ['Ana', 'Ben'].entries()) {
      const { id } = await accounts.register(String(i + 1).repeat(32), name, '482915');
      owners.push(ownerKey(id));
    }
    const { code } = await races.lobby.create(owners[0]!, 'first-loop', 1, 'blitz', [], ['Ana'], true);
    await races.lobby.join(owners[1]!, code, ['Ben']);
    await races.lobby.start(owners[0]!, code);
    await move(owners[0]!, code);
    const over = await races.giveUp(owners[1]!, code, 1);
    expect(over.results!.map((r) => Math.sign(r.change))).toEqual([1, -1]);
  });
  it('gives the win to the car in front when one that is out rolls over the line', () => {
    const car = { pos: firstLoop.starts[0]!, vel: keep, laps: 0, turns: 5, missing: 0, finishedPast: null, path: [] };
    const state: RaceState = {
      config: { track: firstLoop, laps: 1, players: 3 }, current: 0, round: 5, events: [], winners: [0],
      cars: [{ ...car, laps: 1, finishedPast: 2 }, car, { ...car, laps: -1 }],
    };
    const standings = () => new Standings(firstLoop);
    expect(winnersWithout((i) => i === 0, state, standings)).toEqual([1]);
    expect(winnersWithout((i) => i === 1, state, standings)).toEqual([0]);
  });
});
