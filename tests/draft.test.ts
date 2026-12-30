import { describe, expect, it } from 'vitest';
import { acrossLine, finishDraft, startsOn, wallProblem, type TrackDraft } from '../shared/rules/draft.ts';
import type { Point } from '../shared/rules/geometry.ts';
import { withZones } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';

const p = (x: number, y: number): Point => ({ x, y });
const points = (...pairs: [number, number][]) => pairs.map(([x, y]) => p(x, y));

const ring: TrackDraft = {
  name: ' Ring ', width: 20, height: 20,
  outer: points([1, 1], [19, 1], [19, 19], [1, 19]),
  inner: points([7, 7], [13, 7], [13, 13], [7, 13]),
  line: [p(10, 1), p(10, 7)], forward: p(1, 0),
};
const problem = (change: Partial<TrackDraft>) => {
  const result = finishDraft({ ...ring, ...change }, 'x');
  return 'problem' in result ? result.problem : null;
};

describe('a drawn track', () => {
  it('becomes a track with a trimmed name and starting points on the line', () => {
    const result = finishDraft(ring, 'x');
    expect(result).toMatchObject({ track: { id: 'x', name: 'Ring', starts: points([10, 2], [10, 3], [10, 4], [10, 5]) } });
  });
  it('accepts every built-in track', () => {
    for (const track of builtInTracks) expect(finishDraft(withZones(track, []), track.id)).toHaveProperty('track');
  });
  it('can be raced either way, from either end of the line, and on a diagonal line', () => {
    expect(problem({ forward: p(-1, 0) })).toBeNull();
    expect(problem({ line: [p(10, 7), p(10, 1)] })).toBeNull();
    expect(problem({ line: [p(1, 1), p(7, 7)], forward: p(1, -1) })).toBeNull();
  });
  it.each<[string, Partial<TrackDraft>, string]>([
    ['no name', { name: '  ' }, 'name'],
    ['huge paper', { width: 500 }, 'wide'],
    ['a corner off the paper', { outer: points([1, 1], [25, 1], [19, 19], [1, 19]) }, 'outside the paper'],
    ['a fraction', { outer: points([1.5, 1], [19, 1], [19, 19], [1, 19]) }, 'outside the paper'],
    ['two corners', { inner: points([7, 7], [13, 7]) }, 'at least 3'],
    ['a crossing wall', { outer: points([1, 1], [19, 19], [19, 1], [1, 19]) }, 'itself'],
    ['walls that touch', { inner: points([7, 1], [13, 7], [13, 13], [7, 13]) }, 'each other'],
    ['an inner wall around the outer one', { inner: ring.outer, outer: ring.inner }, 'inside'],
    ['a line that misses the inner wall', { line: [p(10, 1), p(10, 6)] }, 'from the outer wall'],
    ['a line through the inner block', { line: [p(10, 1), p(10, 13)] }, 'on its way'],
    ['a line without room', { line: [p(9, 1), p(10, 7)], forward: p(6, -1) }, 'room'],
    ['a slanted direction', { forward: p(1, 1) }, 'right angle'],
  ])('is refused with %s', (_name, change, text) => {
    expect(problem(change)).toContain(text);
  });
  it('is refused when a gap is too narrow to drive through', () => {
    // The bottom walls run side by side at a slope whose nearest grid points are more than one step apart.
    const slit: Partial<TrackDraft> = {
      width: 40, height: 40,
      outer: points([1, 1], [39, 1], [39, 34], [20, 34], [10, 30], [1, 30]),
      inner: points([8, 15], [18, 15], [18, 33], [8, 29]),
      line: [p(13, 1), p(13, 15)],
    };
    expect(problem(slit)).toContain('get around');
    expect(problem({ ...slit, inner: points([8, 15], [18, 15], [18, 30], [8, 26]) })).toBeNull();
  });
});

describe('walls', () => {
  it('may not fold back over themselves', () => {
    expect(wallProblem('outer', points([0, 0], [10, 0], [5, 0], [5, 5]))).toContain('itself');
    expect(wallProblem('outer', points([0, 0], [10, 0], [5, 0]))).toContain('itself');
    expect(wallProblem('outer', points([0, 0], [10, 0], [10, 10], [5, 0], [0, 10]))).toContain('itself');
    expect(wallProblem('outer', points([0, 0], [10, 0], [10, 10], [10, 5]))).toContain('itself');
    expect(wallProblem('outer', points([0, 0], [10, 0], [10, 0], [0, 10]))).toContain('same point');
    expect(wallProblem('outer', points([0, 0], [10, 0], [0, 10]))).toBeNull();
  });
});

describe('the start line', () => {
  it('gives the middle points when it is long', () => {
    expect(startsOn([p(0, 0), p(0, 10)])).toEqual(points([0, 3], [0, 4], [0, 5], [0, 6]));
    expect(startsOn([p(4, 4), p(1, 1)])).toEqual(points([3, 3], [2, 2]));
    expect(startsOn([p(0, 0), p(1, 5)])).toEqual([]);
  });
  it('is crossed at a right angle', () => {
    expect(acrossLine([p(0, 0), p(0, 6)])).toEqual(p(1, 0));
    expect(acrossLine([p(0, 0), p(6, 6)])).toEqual(p(1, -1));
  });
});
