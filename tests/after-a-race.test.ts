import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Races } from '../server/races.ts';
import { Store } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

let races: Races;
beforeEach(async () => {
  await database.clear();
  const store = await Store.open(database);
  races = new Races(store, await Tracks.open(store));
});

/** A race that Ana has won, since the others gave up. */
async function finished(): Promise<string> {
  const { code } = await races.lobby.create('ana', 'first-loop', 1, 'blitz', [], ['Ana']);
  for (const owner of ['ben', 'cy']) await races.lobby.join(owner, code, [owner]);
  await races.lobby.start('ana', code);
  await races.giveUp('ben', code, 1);
  await races.giveUp('cy', code, 2);
  return code;
}
const everyone = (): boolean => true;

describe('going back to the lobby', () => {
  it('keeps the players who are still there, and their wins', async () => {
    const code = await finished();
    const lobby = await races.backToLobby('ben', code, (owner) => owner === 'ana');
    expect(lobby).toMatchObject({ code, status: 'lobby', moves: [] });
    expect(lobby.seats.map((s) => [s.owner, s.wins, s.out])).toEqual([['ana', 1, undefined], ['ben', 0, undefined]]);
    for (const old of ['walkover', 'clock', 'bests', 'results'] as const) expect(lobby[old]).toBeUndefined();

    expect((await races.lobby.join('cy', code, ['cy'])).seats).toHaveLength(3);
    const again = await races.lobby.start('ana', code);
    expect(again).toMatchObject({ status: 'racing', rematches: 1 });
    expect(again.clock!.left).toHaveLength(3);
  });
  it('makes the next player the host when the host has gone', async () => {
    const code = await finished();
    await races.backToLobby('ben', code, (owner) => owner === 'cy');
    expect((await races.lobby.addAi('ben', code, 'easy')).seats.map((s) => s.owner)).toEqual(['ben', 'cy', null]);
  });
  it('happens once when two players ask for it', async () => {
    const code = await finished();
    await races.backToLobby('ben', code, everyone);
    const { rematches, seats } = await races.backToLobby('ana', code, everyone);
    expect([rematches, seats.length, seats[0]!.wins]).toEqual([1, 3, 1]);
  });
  it('is only for players, and only after a race with others', async () => {
    const code = await finished();
    await expect(races.backToLobby('eve', code, everyone)).rejects.toThrow('Only the players');
    await races.rematch('ana', code);
    await expect(races.backToLobby('ana', code, everyone)).rejects.toThrow('Finish this race first');
    const alone = await races.solo.create('ana', 'first-loop', 1, 'none', [], 'Ana', null);
    await expect(races.backToLobby('ana', alone.code, everyone)).rejects.toThrow('no lobby');
  });
});
