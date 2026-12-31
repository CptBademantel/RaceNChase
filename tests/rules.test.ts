import { describe, expect, it } from 'vitest';
import { leavesTrackAt, type Point } from '../shared/rules/geometry.ts';
import {
  crashPenalty, isOver, moveOptions, playMove, replay, startRace,
  type Accel, type Car, type RaceState,
} from '../shared/rules/race.ts';
import { lineCrossing, type Track } from '../shared/rules/track.ts';

const p = (x: number, y: number): Point => ({ x, y });

/** A plain square ring: 20 wide, with a wall block from 6 to 14 in the middle. */
const ring: Track = {
  id: 'ring', name: 'Ring', width: 20, height: 20,
  outer: [p(0, 0), p(20, 0), p(20, 20), p(0, 20)],
  inner: [p(6, 6), p(14, 6), p(14, 14), p(6, 14)],
  line: [p(10, 0), p(10, 6)], forward: p(1, 0),
  starts: [p(10, 1), p(10, 2), p(10, 3), p(10, 4)],
};
const leaves = (a: Point, b: Point) => leavesTrackAt(a, b, ring.outer, ring.inner);
const race = (players = 2, laps = 1) => startRace({ track: ring, laps, players });
const withCars = (state: RaceState, changes: Partial<Car>[]): RaceState => ({
  ...state, cars: state.cars.map((c, i) => ({ ...c, ...changes[i] })),
});
const play = (state: RaceState, ...moves: Accel[]) => moves.reduce(playMove, state);
const kindAt = (state: RaceState, x: number, y: number) => moveOptions(state).find((o) => o.to.x === x && o.to.y === y)?.kind;

describe('walls', () => {
  it('allows open track and rejects crossing either wall', () => {
    expect(leaves(p(1, 1), p(5, 3))).toBeNull();
    expect(leaves(p(1, 1), p(-1, 1))).toBeCloseTo(0.5);
    expect(leaves(p(4, 10), p(8, 10))).toBeCloseTo(0.5);
  });
  it('catches a fast move that jumps a corner with both ends on the track', () => {
    expect(leaves(p(4, 8), p(9, 4))).not.toBeNull();
    expect(leaves(p(3, 10), p(17, 10))).not.toBeNull();
  });
  it('allows touching a wall, sliding along it and clipping a corner point', () => {
    expect(leaves(p(3, 3), p(0, 3))).toBeNull();
    expect(leaves(p(0, 2), p(0, 9))).toBeNull();
    expect(leaves(p(4, 6), p(16, 6))).toBeNull();
    expect(leaves(p(4, 8), p(8, 4))).toBeNull();
  });
  it('rejects cutting through the inner block between two of its own corners', () => {
    expect(leaves(p(6, 6), p(14, 14))).toBe(0);
  });
  it('gives the same answer in both directions', () => {
    for (let x = 0; x <= 20; x++) for (let y = 0; y <= 20; y++) {
      if (leaves(p(x, y), p(x, y)) !== null) continue;
      expect(leaves(p(3, 9), p(x, y)) === null).toBe(leaves(p(x, y), p(3, 9)) === null);
    }
  });
});

describe('movement', () => {
  it('offers the last move changed by at most one each way', () => {
    const state = withCars(race(), [{ pos: p(2, 2), vel: p(2, 1) }]);
    const targets = moveOptions(state).map((o) => `${o.to.x},${o.to.y}`);
    expect(targets).toEqual(['3,2', '4,2', '5,2', '3,3', '4,3', '5,3', '3,4', '4,4', '5,4']);
  });
  it('keeps speed between turns', () => {
    const state = play(race(), p(1, 0), p(1, 0), p(1, 0), p(0, 0), p(0, 1));
    expect(state.cars[0]!.vel).toEqual(p(2, 1));
    expect(state.cars[0]!.pos).toEqual(p(15, 2));
    expect(state.cars[1]!.pos).toEqual(p(12, 2));
  });
});

describe('crashes', () => {
  it('costs half the crash speed in turns, rounded up', () => {
    expect([1, 2, 3, 6, 7].map((speed) => crashPenalty(speed))).toEqual([1, 1, 2, 3, 4]);
  });
  it('sends the car back to where it was, stopped, and skips its turns', () => {
    let state = withCars(race(), [{ pos: p(17, 2), vel: p(5, 1) }]);
    state = playMove(state, p(0, 0));
    expect(state.cars[0]).toMatchObject({ pos: p(17, 2), vel: p(0, 0), missing: 3, turns: 1 });
    expect(state.cars[0]!.path[0]).toMatchObject({ kind: 'crash', hit: { x: 20 } });
    for (let i = 0; i < 3; i++) {
      expect(state.current).toBe(1);
      state = playMove(state, p(0, 0));
    }
    expect(state.current).toBe(1);
    state = playMove(state, p(0, 0));
    expect(state.current).toBe(0);
    expect(state.cars.map((c) => c.turns)).toEqual([4, 4]);
  });
  it('keeps going when every car is missing turns', () => {
    let state = withCars(race(), [{ pos: p(17, 2), vel: p(7, 0) }, { pos: p(17, 4), vel: p(3, 0) }]);
    state = play(state, p(0, 0), p(1, 0));
    expect(state.current).toBe(1);
    expect(state.cars.map((c) => c.missing)).toEqual([1, 0]);
  });
});

describe('other cars', () => {
  const setup = (vel: Point) => withCars(race(), [{ pos: p(2, 2), vel }, { pos: p(4, 2) }]);
  it('blocks landing on or passing exactly through an occupied point', () => {
    expect(kindAt(setup(p(2, 0)), 4, 2)).toBe('blocked');
    expect(kindAt(setup(p(4, 0)), 6, 2)).toBe('blocked');
    expect(kindAt(setup(p(4, 0)), 6, 3)).toBe('safe');
    expect(() => playMove(setup(p(2, 0)), p(0, 0))).toThrow();
  });
  it('lets a car cross an old trail and always stay on its own point', () => {
    expect(kindAt(race(), 10, 1)).toBe('safe');
    expect(kindAt(race(), 10, 2)).toBe('blocked');
  });
  it('counts a wall crash as a crash even with a car in the way', () => {
    const state = withCars(race(), [{ pos: p(16, 2), vel: p(6, 0) }, { pos: p(18, 2) }]);
    expect(kindAt(state, 22, 2)).toBe('crash');
  });
  it('still offers crashes when no safe move is left', () => {
    const state = withCars(race(), [{ pos: p(18, 2), vel: p(6, 0) }]);
    expect(moveOptions(state).every((o) => o.kind === 'crash')).toBe(true);
    expect(playMove(state, p(-1, 0)).cars[0]!.missing).toBe(3);
  });
});

describe('laps', () => {
  it('counts forwards, backwards and landing on the line', () => {
    expect(lineCrossing(ring, p(8, 2), p(12, 2))).toBe(1);
    expect(lineCrossing(ring, p(8, 2), p(10, 2))).toBe(1);
    expect(lineCrossing(ring, p(10, 2), p(12, 2))).toBe(0);
    expect(lineCrossing(ring, p(12, 2), p(8, 2))).toBe(-1);
    expect(lineCrossing(ring, p(10, 2), p(9, 2))).toBe(-1);
  });
  it('ignores the other side of the track', () => {
    expect(lineCrossing(ring, p(12, 17), p(8, 17))).toBe(0);
    expect(lineCrossing(ring, p(8, 17), p(12, 17))).toBe(0);
  });
  it('gives nothing for driving back and forth over the line', () => {
    const state = withCars(race(), [{ pos: p(10, 1), vel: p(0, 0) }]);
    const back = play(state, p(-1, 0), p(0, 0), p(1, 0), p(0, 0), p(1, 0));
    expect(back.cars[0]).toMatchObject({ pos: p(10, 1), laps: 0, finishedPast: null });
    expect(isOver(back)).toBe(false);
  });
});

describe('winning', () => {
  const nearLine = (a: Partial<Car>, b: Partial<Car>) => withCars(race(), [a, b]);
  const a = { pos: p(8, 1), vel: p(3, 0) };
  it('plays out the round and picks the car farthest past the line', () => {
    const mid = playMove(nearLine(a, { pos: p(8, 3), vel: p(5, 0) }), p(0, 0));
    expect(isOver(mid)).toBe(false);
    expect(mid.current).toBe(1);
    const end = playMove(mid, p(0, 0));
    expect(end.winners).toEqual([1]);
    expect(moveOptions(end)).toEqual([]);
  });
  it('lets the first finisher win when nobody else finishes that round', () => {
    expect(play(nearLine(a, { pos: p(2, 3) }), p(0, 0), p(0, 0)).winners).toEqual([0]);
  });
  it('gives no extra round to earlier players when the last one finishes', () => {
    const state = play(nearLine({ pos: p(8, 1), vel: p(0, 0) }, { pos: p(8, 3), vel: p(3, 0) }), p(1, 0), p(0, 0));
    expect(state.winners).toEqual([1]);
  });
  it('calls equal distance a draw, even on the same point', () => {
    const state = play(nearLine(a, { pos: p(8, 2), vel: p(3, 0) }), p(0, 0), p(0, -1));
    expect(state.cars[1]!.pos).toEqual(state.cars[0]!.pos);
    expect(state.winners).toEqual([0, 1]);
  });
  it('does not count a finish that ends in a wall', () => {
    const state = playMove(nearLine({ pos: p(8, 1), vel: p(3, -3) }, {}), p(0, 0));
    expect(state.cars[0]).toMatchObject({ laps: 0, finishedPast: null, pos: p(8, 1) });
  });
  it('needs every lap in a longer race', () => {
    const state = play(withCars(race(2, 2), [a]), p(0, 0), p(0, 0));
    expect(state.cars[0]!.laps).toBe(1);
    expect(isOver(state)).toBe(false);
  });
});

describe('race setup', () => {
  it('rejects unsupported players and laps', () => {
    expect(() => race(0)).toThrow();
    expect(() => race(1)).not.toThrow();
    expect(() => race(5)).toThrow();
    expect(() => race(2, 0)).toThrow();
  });
  it('rebuilds the same race from its moves', () => {
    const moves = [p(1, 0), p(1, 1), p(1, 0), p(0, 0)];
    expect(replay(race().config, moves)).toEqual(play(race(), ...moves));
  });
});

describe('option order', () => {
  it('runs row by row from up-left to down-right, as the arrow buttons expect', () => {
    expect(moveOptions(race()).map((o) => [o.accel.x, o.accel.y])).toEqual([
      [-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1],
    ]);
  });
});
