import { describe, expect, it } from 'vitest';
import { chooseMove } from '../server/ai.ts';
import { perfectMove } from '../server/perfect.ts';
import { AI_LEVELS } from '../shared/protocol.ts';
import type { Point } from '../shared/rules/geometry.ts';
import { crashPenalty, isOver, playMove, startRace, type RaceState, type Traits } from '../shared/rules/race.ts';
import { ghostCar, runOf } from '../shared/rules/run.ts';
import { ACCELS, speedOf, steerIn } from '../shared/rules/steering.ts';
import type { Track, Zone } from '../shared/rules/track.ts';
import { builtInTracks, firstLoop } from '../shared/tracks/index.ts';
import { solve } from './solver.ts';

const bigOval = builtInTracks.find((t) => t.id === 'big-oval')!;
const martinsville = builtInTracks.find((t) => t.id === 'martinsville')!;

const area: readonly Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
const oil: Zone = { kind: 'oil', area };
const gravel: Zone = { kind: 'gravel', area };
const turbo: Zone = { kind: 'turbo', area, push: { x: 1, y: 0 } };
const PLACES = [null, oil, gravel, turbo, { ...turbo, push: { x: -1, y: 1 } }];

const ways = (zone: Zone | null, x: number, y: number, traits?: Traits): string[] => steerIn(zone, { x, y }, traits).map(({ vel }) => `${vel.x},${vel.y}`);

/** Each trait alone, and some together. */
const CARS: Record<string, Traits> = {
  slow: { topSpeed: 7 },
  sure: { grip: true, topSpeed: 7 },
  pushed: { strongTurbo: true, missMore: 1 },
  straight: { straightFrom: 6, crash: 'heavy' },
  braking: { brakeFrom: 7, straightFrom: 6 },
  light: { crash: 'light', topSpeed: 6 },
  all: { grip: true, strongTurbo: true, brakeFrom: 6, straightFrom: 6, topSpeed: 7, crash: 'light', missMore: 1 },
  mixed: { strongTurbo: true, straightFrom: 7, topSpeed: 7 },
};
const cars = Object.entries(CARS).map(([name, traits]) => ({ name, traits }));

describe('steering a car with traits', () => {
  it('keeps to the top speed, and comes back down to it after a turbo', () => {
    expect(ways(null, 7, 0, { topSpeed: 7 })).toEqual(['6,-1', '7,-1', '6,0', '7,0', '6,1', '7,1']);
    // Pushed to 9 and more. It has to take the slowest way.
    expect(ways(null, 9, 0, { topSpeed: 7 })).toEqual(['8,-1', '8,0', '8,1']);
    expect(ways(oil, 9, 0, { topSpeed: 7 })).toEqual(['9,0']);
  });

  it('drives freely on oil and gravel with grip', () => {
    for (const zone of [oil, gravel]) expect(ways(zone, 5, 2, { grip: true })).toEqual(ways(null, 5, 2));
    expect(ways(turbo, 5, 2, { grip: true })).toEqual(ways(turbo, 5, 2));
  });

  it('is pushed twice as far by a turbo, but not while it is slow', () => {
    expect(ways(turbo, 3, 0, { strongTurbo: true })).toEqual(ways(null, 5, 0));
    expect(ways(turbo, 2, 0, { strongTurbo: true })).toEqual(ways(turbo, 2, 0));
  });

  it('cannot change across and down at once when it is fast', () => {
    expect(ways(null, 6, 0, { straightFrom: 6 })).toEqual(['6,-1', '5,0', '6,0', '7,0', '6,1']);
    expect(ways(null, 5, 0, { straightFrom: 6 })).toHaveLength(9);
    // Gravel wants it slower in both directions.
    expect(ways(gravel, 6, 6, { straightFrom: 6 })).toEqual(['5,5']);
  });

  it('can brake by two when it is fast, one way at a time', () => {
    expect(ways(null, 7, -3, { brakeFrom: 7 })).toEqual([...ways(null, 7, -3), '5,-3', '7,-1']);
    expect(ways(null, -7, 1, { brakeFrom: 7 })).toEqual([...ways(null, -7, 1), '-5,1']);
    expect(ways(null, 6, 0, { brakeFrom: 7 })).toHaveLength(9);
    expect(ways(oil, 7, 0, { brakeFrom: 7 })).toEqual(['7,0']);
  });

  it('misses other numbers of turns after a crash', () => {
    const missed = (traits?: Traits) => [1, 4, 7].map((speed) => crashPenalty(speed, traits));
    expect(missed()).toEqual([1, 2, 4]);
    expect(missed({ crash: 'light' })).toEqual([1, 2, 3]);
    expect(missed({ crash: 'heavy' })).toEqual([1, 4, 7]);
    expect(missed({ missMore: 1 })).toEqual([2, 3, 5]);
  });

  // Drawn tracks are only checked for places where a slow car with plain rules gets stuck.
  it.each(cars)('always leaves the $name car a way on, and every plain way while it is slow', ({ traits }) => {
    for (const zone of PLACES) {
      for (let x = -14; x <= 14; x++) {
        for (let y = -14; y <= 14; y++) {
          const found = ways(zone, x, y, traits);
          expect(found.length).toBeGreaterThan(0);
          expect(new Set(found).size).toBe(found.length);
          if (speedOf({ x, y }) <= 2) expect(found).toEqual(expect.arrayContaining(ways(zone, x, y)));
        }
      }
    }
  });
});

/** The same dice for every run. */
function dice(seed: number): (sides: number) => number {
  return (sides) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((seed / 2 ** 32) * sides);
  };
}

it('drives each car of a race by its own traits, and its saved run with it', () => {
  const traits = [CARS.all!, {}, CARS.pushed!, CARS.straight!];
  const roll = dice(7);
  let state = startRace({ track: bigOval, laps: 1, players: 4, traits });
  for (let turn = 0; turn < 400 && !isOver(state); turn++) {
    // Mostly the good moves, so that the cars get fast, and a wild one now and then.
    const accel = roll(8) === 0 ? ACCELS[roll(9)]! : chooseMove(state, 'hard');
    try {
      state = playMove(state, accel);
    } catch {
      state = playMove(state, chooseMove(state, 'hard'));
    }
  }
  expect(isOver(state)).toBe(true);
  const crashes = state.cars.flatMap((car, i) => car.path.filter((step) => step.kind === 'crash').map(() => i));
  expect(new Set(crashes).size).toBeGreaterThan(1);
  for (const [i, car] of state.cars.entries()) if (car.finishedPast !== null) expect(ghostCar(bigOval, runOf(car, { traits: traits[i]! }))).toEqual(car);
}, 60_000);

const alone = (track: Track, traits: Traits, move: (state: RaceState) => Point): RaceState => {
  let state = startRace({ track, laps: 1, players: 1, traits: [traits] });
  while (!isOver(state)) state = playMove(state, move(state));
  return state;
};

describe.each(cars)('an AI in the $name car', ({ traits }) => {
  it.each([firstLoop, bigOval, martinsville])('finishes in the fewest turns on $name', (track) => {
    const { turns } = solve(track, track.starts[0]!, 1, true, traits);
    for (const move of [perfectMove, (state: RaceState) => chooseMove(state, 'hard')]) expect(alone(track, traits, move).cars[0]!.turns).toBe(turns);
  }, 60_000);

  it.each(AI_LEVELS)('races against others with other traits as %s', (level) => {
    let state = startRace({ track: firstLoop, laps: 1, players: 4, traits: [traits, {}, CARS.all!, CARS.braking!] });
    for (let turn = 0; !isOver(state); turn++) {
      expect(turn).toBeLessThan(1000);
      state = playMove(state, level === 'perfect' ? perfectMove(state, 20_000) : chooseMove(state, level));
    }
    if (level === 'easy' || level === 'medium') expect(state.cars.flatMap((c) => c.path).filter((step) => step.kind === 'crash')).toEqual([]);
  }, 60_000);
});
