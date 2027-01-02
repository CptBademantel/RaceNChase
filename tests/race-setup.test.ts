import { Worker } from 'node:worker_threads';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { AiTask } from '../server/ai-worker.ts';
import { ownerKey } from '../server/accounts.ts';
import { parseMessage } from '../server/messages.ts';
import { Races } from '../server/races.ts';
import { Store } from '../server/store.ts';
import { Tracks } from '../server/tracks.ts';
import { traitsOfBuild } from '../shared/upgrades.ts';
import { builtInTracks, firstLoop } from '../shared/tracks/index.ts';
import { zoneKindsOf } from '../shared/rules/track.ts';
import { TestDatabase } from './database.ts';

const database = new TestDatabase();
afterAll(() => database.close());

let races: Races;
let store: Store;
beforeEach(async () => {
  await database.clear();
  store = await Store.open(database);
  races = new Races(store, await Tracks.open(store));
});

describe('another track in the lobby', () => {
  it('keeps everything else about the race', async () => {
    const { code } = await races.lobby.create('ana', 'first-loop', 3, 'blitz', ['oil'], ['Ana']);
    const before = await races.lobby.join('ben', code, ['Ben']);
    const after = await races.lobby.setUp('ana', code, { trackId: 'monza' });
    expect(after).toEqual({ ...before, track: after.track, updatedAt: after.updatedAt });
    expect(after.track.name).toBe('Monza');
    expect(zoneKindsOf([after.track])).toEqual(['oil']);
    expect((await races.lobby.start('ana', code)).track).toEqual(after.track);
    await expect(races.lobby.setUp('ana', code, { trackId: 'first-loop' })).rejects.toThrow('already started');
  });
  it('remembers the zones while a track has none', async () => {
    const { zones: _, ...plain } = firstLoop;
    await store.tracks.save({ track: { ...plain, id: 'plain' }, owner: 'ana' }, 1000);
    const { code } = await races.lobby.create('ana', 'plain', 1, 'none', ['oil', 'turbo'], ['Ana']);
    expect(zoneKindsOf([(await races.lobby.setUp('ana', code, { trackId: 'monza' })).track])).toEqual(['oil', 'turbo']);
  });
  it('can be chosen after a race', async () => {
    const { code } = await races.lobby.create('ana', 'first-loop', 1, 'none', [], ['Ana']);
    await races.lobby.join('ben', code, ['Ben']);
    await races.lobby.start('ana', code);
    await races.giveUp('ben', code, 1);
    await races.backToLobby('ana', code, () => true);
    const { track, seats } = await races.lobby.setUp('ana', code, { trackId: 'monaco' });
    expect([track.id, track.zones, seats[0]!.wins]).toEqual(['monaco', undefined, 1]);
  });
  it('is up to the host, and needs room for every car', async () => {
    await store.tracks.save({ track: { ...firstLoop, id: 'small', name: 'Small', starts: firstLoop.starts.slice(0, 2) }, owner: 'ana' }, 1000);
    const { code } = await races.lobby.create('ana', 'first-loop', 1, 'none', [], ['Ana']);
    await races.lobby.join('ben', code, ['Ben']);
    await expect(races.lobby.setUp('ben', code, { trackId: 'monza' })).rejects.toThrow('Only the host');
    await expect(races.lobby.setUp('ana', code, { trackId: 'nowhere' })).rejects.toThrow('does not exist');
    expect((await races.lobby.setUp('ana', code, { trackId: 'small' })).track.name).toBe('Small');
    await expect(races.lobby.join('cy', code, ['Cy'])).rejects.toThrow('full');
    await races.lobby.setUp('ana', code, { trackId: 'first-loop' });
    await races.lobby.join('cy', code, ['Cy']);
    await expect(races.lobby.setUp('ana', code, { trackId: 'small' })).rejects.toThrow('only has room for 2 cars');
  });
});

describe('other settings in the lobby', () => {
  const ana = ownerKey(1);
  it('changes only what was asked for', async () => {
    const { code } = await races.lobby.create('ana', 'first-loop', 1, 'none', ['oil'], ['Ana']);
    const before = await races.lobby.join('ben', code, ['Ben']);
    expect(await races.lobby.setUp('ana', code, { laps: 3 })).toMatchObject({ laps: 3, track: before.track, time: 'none', seats: before.seats });
    expect(await races.lobby.setUp('ana', code, { time: 'blitz' })).toMatchObject({ laps: 3, time: 'blitz' });
    expect(zoneKindsOf([(await races.lobby.setUp('ana', code, { zones: ['gravel', 'turbo'] })).track])).toEqual(['gravel', 'turbo']);
    expect((await races.lobby.setUp('ana', code, { zones: [] })).track.zones).toBeUndefined();
    await expect(races.lobby.setUp('ana', code, { laps: 99 })).rejects.toThrow('laps');
    expect((await races.lobby.start('ana', code)).clock!.left).toHaveLength(2);
  });
  it('still works when the track was deleted, except for its zones', async () => {
    await store.tracks.save({ track: { ...firstLoop, id: 'gone' }, owner: 'ana' }, 1000);
    const { code } = await races.lobby.create('ana', 'gone', 1, 'none', [], ['Ana']);
    await store.tracks.delete('gone');
    expect((await races.lobby.setUp('ana', code, { laps: 2 })).track.id).toBe('gone');
    await expect(races.lobby.setUp('ana', code, { zones: ['oil'] })).rejects.toThrow('does not exist');
  });
  it('rates a race only with a time limit, equal cars and a host with an account', async () => {
    const guest = await races.lobby.create('ana', 'first-loop', 1, 'blitz', [], ['Ana']);
    expect((await races.lobby.setUp('ana', guest.code, { rated: true })).rated).toBe(false);
    const { code } = await races.lobby.create(ana, 'first-loop', 1, 'none', [], ['Ana']);
    expect((await races.lobby.setUp(ana, code, { rated: true })).rated).toBe(false);
    expect((await races.lobby.setUp(ana, code, { time: 'rapid', rated: true })).rated).toBe(true);
    expect((await races.lobby.setUp(ana, code, { laps: 2 })).rated).toBe(true);
    expect((await races.lobby.setUp(ana, code, { cars: 'all' })).rated).toBe(false);
  });
  it('gives AI cars a build when they need one, and takes back what players may not use', async () => {
    const { code } = await races.lobby.create(ana, 'first-loop', 1, 'none', [], ['Ana']);
    await races.lobby.addAi(ana, code, 'easy');
    const all = await races.lobby.setUp(ana, code, { cars: 'all' });
    expect(all.seats.map((s) => s.build !== undefined)).toEqual([false, true]);
    await races.lobby.setBuild(ana, code, 0, { car: 'rally', parts: [] });
    const own = await races.lobby.setUp(ana, code, { cars: 'own' });
    expect(own.seats.map((s) => s.build)).toEqual([undefined, all.seats[1]!.build]);
    const same = await races.lobby.setUp(ana, code, { cars: 'same' });
    expect([same.cars, ...same.seats.map((s) => s.build)]).toEqual([undefined, undefined, undefined]);
  });
  it('comes as a message with the changes alone', () => {
    const parse = (setup: unknown) => parseMessage(JSON.stringify({ type: 'setUpRace', setup }));
    const full = { trackId: 'monza', laps: 2, zones: ['oil'], time: 'blitz', rated: false, cars: 'own' };
    expect(parse(full)).toEqual({ type: 'setUpRace', setup: full });
    expect(parse({ zones: [], extra: 1 })).toEqual({ type: 'setUpRace', setup: { zones: [] } });
    for (const wrong of [null, { trackId: 1 }, { laps: '2' }, { zones: ['ice'] }, { time: 'slow' }, { rated: 1 }, { cars: 'best' }]) expect(parse(wrong)).toBeNull();
  });
});

it('lets the AI rest soon after a host has looked at every track', async () => {
  const worker = new Worker(new URL('../server/ai-worker.ts', import.meta.url));
  const traits = [{}, ...([['muscle', 'cage'], ['muscle', 'tires'], ['rally', 'engine']] as const).map(([car, part]) => traitsOfBuild({ car, parts: [part] }))];
  for (const track of builtInTracks) {
    for (const player of [1, 2, 3]) worker.postMessage({ id: null, race: 'LOBBY', config: { track, laps: 5, players: 4, traits }, player, level: 'hard', moves: [] } satisfies AiTask);
  }
  // While it has something to do, hardly any of the time is idle.
  await expect.poll(() => {
    const before = worker.performance.eventLoopUtilization();
    return new Promise((done) => setTimeout(() => done(worker.performance.eventLoopUtilization(before).utilization), 500));
  }, { timeout: 50_000 }).toBeLessThan(0.1);
  await worker.terminate();
}, 60_000);
