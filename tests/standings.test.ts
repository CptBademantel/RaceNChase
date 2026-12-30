import { describe, expect, it } from 'vitest';
import { startRace, type Car, type RaceState } from '../shared/rules/race.ts';
import { Standings } from '../shared/rules/standings.ts';
import { firstLoop } from '../shared/tracks/index.ts';

const standings = new Standings(firstLoop);
const race = (laps: number, ...cars: Partial<Car>[]): RaceState => {
  const state = startRace({ track: firstLoop, laps, players: cars.length });
  return { ...state, cars: state.cars.map((c, i) => ({ ...c, ...cars[i] })) };
};
const order = (state: RaceState) => standings.of(state).map((s) => [s.player, s.place]);

describe('standings', () => {
  it('start level at zero', () => {
    const start = standings.of(race(1, {}, {}));
    expect(start.every((s) => s.progress < 0.05)).toBe(true);
  });
  it('measure a lap along the track, not across to its far side', () => {
    const [half] = standings.of(race(1, { pos: { x: 20, y: 28 } }, {}));
    expect(half!.progress).toBeGreaterThan(0.5);
    expect(half!.progress).toBeLessThan(0.85);
  });
  it('put the car that is further round first, in any lap', () => {
    const ahead = { pos: { x: 50, y: 15 } };
    const behind = { pos: { x: 30, y: 5 } };
    expect(order(race(1, behind, ahead))).toEqual([[1, 1], [0, 2]]);
    expect(order(race(3, { ...behind, laps: 1 }, ahead))).toEqual([[0, 1], [1, 2]]);
  });
  it('put a car that backed over the line last', () => {
    expect(order(race(1, { pos: { x: 18, y: 5 }, laps: -1 }, { pos: { x: 20, y: 5 } }))).toEqual([[1, 1], [0, 2]]);
  });
  it('share a place when level', () => {
    const same = { pos: { x: 30, y: 5 } };
    expect(order(race(1, same, same, { pos: { x: 25, y: 5 } }))).toEqual([[0, 1], [1, 1], [2, 3]]);
  });
  it('rank finished cars by how far past the line they are', () => {
    const state = race(1, { laps: 1, finishedPast: 7 }, {}, { laps: 1, finishedPast: 14 });
    expect(order(state)).toEqual([[2, 1], [0, 2], [1, 3]]);
    expect(standings.of(state).map((s) => s.progress === 1)).toEqual([true, true, false]);
  });
});
