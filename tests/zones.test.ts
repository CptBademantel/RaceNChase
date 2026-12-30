import { describe, expect, it } from 'vitest';
import { arrowRow } from '../client/arrows.ts';
import { parseMessage } from '../server/messages.ts';
import { chooseMove } from '../server/ai.ts';
import { RaceTable, roundsOf } from '../server/perfect.ts';
import { AI_LEVELS } from '../shared/protocol.ts';
import { finishDraft, zoneProblem, type TrackDraft } from '../shared/rules/draft.ts';
import type { Point } from '../shared/rules/geometry.ts';
import { isOver, moveOptions, playMove, rollOn, startRace, type RaceState } from '../shared/rules/race.ts';
import { steerIn, zoneAt } from '../shared/rules/steering.ts';
import { withZones, type Track, type Zone } from '../shared/rules/track.ts';
import { parseTrack, toTrackFile } from '../shared/tracks/index.ts';
import { solve } from './solver.ts';

const p = (x: number, y: number): Point => ({ x, y });
const box = (x1: number, y1: number, x2: number, y2: number) => [p(x1, y1), p(x2, y1), p(x2, y2), p(x1, y2)];

const ring: TrackDraft = {
  name: 'Ring', width: 20, height: 20, outer: box(0, 0, 20, 20), inner: box(6, 6, 14, 14),
  line: [p(10, 0), p(10, 6)], forward: p(1, 0),
};
const withThese = (...zones: Zone[]): Track => {
  const result = finishDraft({ ...ring, zones }, 'ring');
  if ('problem' in result) throw new Error(result.problem);
  return result.track;
};
const oil: Zone = { kind: 'oil', area: box(12, 1, 14, 4) };
const gravel: Zone = { kind: 'gravel', area: box(16, 0, 20, 8) };
const turbo: Zone = { kind: 'turbo', area: box(2, 16, 8, 18), push: p(-1, 0) };
const speeds = (zone: Zone | null, vel: Point) => steerIn(zone, vel).map((s) => `${s.vel.x},${s.vel.y}`);
const carAt = (track: Track, pos: Point, vel: Point): RaceState => {
  const state = startRace({ track, laps: 1, players: 2 });
  return { ...state, cars: [{ ...state.cars[0]!, pos, vel }, state.cars[1]!] };
};

describe('steering', () => {
  it('is impossible on oil, unless the car stands still', () => {
    expect(speeds(oil, p(3, -1))).toEqual(['3,-1']);
    expect(speeds(oil, p(0, 0))).toEqual(speeds(null, p(0, 0)));
  });
  it('only allows braking in gravel, down to a crawl', () => {
    expect(speeds(gravel, p(4, 1))).toEqual(['3,0', '3,1', '3,2']);
    expect(speeds(gravel, p(3, -3))).toEqual(['2,-2']);
    expect(speeds(gravel, p(1, 0))).toEqual(['0,-1', '1,-1', '0,0', '1,0', '0,1', '1,1']);
    expect(speeds(gravel, p(0, 0))).toHaveLength(9);
  });
  it('is shifted by one square on a turbo', () => {
    expect(speeds(turbo, p(-2, 1))).toEqual(speeds(null, p(-3, 1)));
  });
  it('never gets more choices from oil or gravel than from plain track', () => {
    for (let x = -6; x <= 6; x++) for (let y = -6; y <= 6; y++) {
      for (const zone of [oil, gravel]) {
        const some = speeds(zone, p(x, y));
        expect(some.length).toBeGreaterThan(0);
        expect(speeds(null, p(x, y))).toEqual(expect.arrayContaining(some));
      }
    }
  });
});

describe('a zone', () => {
  it('includes its edge, and the last one drawn wins', () => {
    const track = withThese(oil, { kind: 'gravel', area: box(13, 1, 15, 4) });
    expect(zoneAt(track, p(12, 1))?.kind).toBe('oil');
    expect(zoneAt(track, p(13, 2))?.kind).toBe('gravel');
    expect(zoneAt(track, p(11, 1))).toBeNull();
  });
  it('only counts for a move that starts in it', () => {
    const track = withThese(oil);
    // Straight through the oil and out on the other side.
    const passed = playMove(carAt(track, p(11, 2), p(4, 0)), p(0, 0));
    expect(passed.cars[0]!.pos).toEqual(p(15, 2));
    expect(moveOptions(passed, 0)).toHaveLength(9);
    const inside = playMove(carAt(track, p(11, 2), p(2, 0)), p(0, 0));
    expect(moveOptions(inside, 0).map((o) => o.to)).toEqual([p(15, 2)]);
  });
  it('refuses moves it rules out', () => {
    expect(() => playMove(carAt(withThese(oil), p(13, 2), p(2, 0)), p(1, 0))).toThrow();
  });
  it('makes a car whose time ran out brake in gravel', () => {
    const state = carAt(withThese(gravel), p(17, 2), p(1, 3));
    expect(playMove(state, rollOn(state)).cars[0]!.vel.y).toBe(2);
  });
  it('turns a car that slides into another one into a crash', () => {
    const state = carAt(withThese(oil), p(13, 2), p(2, 0));
    const blocked = { ...state, cars: [state.cars[0]!, { ...state.cars[1]!, pos: p(15, 2) }] };
    expect(moveOptions(blocked)).toMatchObject([{ kind: 'crash' }]);
  });
});

describe('AI on zones', () => {
  const tracks: [string, Track][] = [
    ['oil', withThese(oil, { kind: 'oil', area: box(1, 8, 4, 12) })],
    ['gravel', withThese(gravel, { kind: 'gravel', area: box(0, 14, 6, 20) })],
    ['turbo', withThese(turbo, { kind: 'turbo', area: box(15, 8, 18, 12), push: p(0, 1) }, { kind: 'turbo', area: box(2, 2, 5, 5), push: p(1, -1) })],
    ['everything', withThese(oil, gravel, turbo, { kind: 'turbo', area: box(12, 15, 15, 19), push: p(1, 0) })],
  ];
  it.each(tracks)('knows the fewest turns with %s from all over the track', (_name, track) => {
    const table = new RaceTable(track, 1);
    table.work();
    for (let x = 0; x <= 20; x++) for (let y = 0; y <= 20; y++) {
      // Every fifth point, which still puts some in each zone.
      if ((x + 2 * y) % 5 !== 0) continue;
      if (x > 6 && x < 14 && y > 6 && y < 14) continue;
      expect(roundsOf(table.best(1, y * table.across + x, 0, 0)), `${x},${y}`).toBe(solve(track, p(x, y), 1, true).turns);
    }
  }, 60_000);
  it.each(AI_LEVELS)('lets %s finish without a crash', (level) => {
    let state = startRace({ track: tracks[3]![1], laps: 2, players: 2 });
    while (!isOver(state)) state = playMove(state, chooseMove(state, level));
    expect(state.cars.flatMap((c) => c.path).filter((s) => s.kind === 'crash')).toEqual([]);
  }, 60_000);
});

describe('a drawn track with zones', () => {
  const problem = (...zones: Zone[]) => {
    const result = finishDraft({ ...ring, zones }, 'x');
    return 'problem' in result ? result.problem : null;
  };
  it('keeps them, also in a file and in a message', () => {
    const track = withThese(oil, gravel, turbo);
    expect(track.zones).toEqual([oil, gravel, turbo]);
    expect(parseTrack(JSON.parse(JSON.stringify(toTrackFile(track))))).toEqual(track);
    const draft = { ...ring, zones: [oil, gravel, turbo] };
    expect(parseMessage(JSON.stringify({ type: 'saveTrack', id: null, draft }))).toEqual({ type: 'saveTrack', id: null, draft });
  });
  it('stays as it was without any', () => {
    expect(withThese()).not.toHaveProperty('zones');
    expect(parseMessage(JSON.stringify({ type: 'saveTrack', id: null, draft: ring }))).toMatchObject({ draft: { zones: [] } });
  });
  it('is refused with a broken zone', () => {
    expect(problem({ kind: 'oil', area: [p(1, 1), p(2, 2)] })).toContain('at least 3');
    expect(problem({ kind: 'oil', area: [p(1, 1), p(4, 4), p(4, 1), p(1, 4)] })).toContain('itself');
    expect(problem({ kind: 'oil', area: box(1, 1, 30, 4) })).toContain('outside the paper');
    expect(zoneProblem({ ...turbo, push: p(2, 0) } as Zone)).toContain('eight directions');
    expect(zoneProblem({ ...turbo, push: p(0, 0) } as Zone)).toContain('eight directions');
    expect(parseMessage(JSON.stringify({ type: 'saveTrack', id: null, draft: { ...ring, zones: [{ kind: 'lava', area: box(1, 1, 3, 3) }] } }))).toBeNull();
  });
  it('is refused when turbos trap a car', () => {
    // A car that stands in the corner can only just hold against the push.
    const corner = { kind: 'turbo', area: box(0, 0, 3, 3) } as const;
    expect(problem({ ...corner, push: p(-1, -1) })).toContain('stuck');
    expect(problem({ ...corner, push: p(1, -1) })).toBeNull();
  });
});

describe('switching zones off', () => {
  it('leaves only the chosen kinds on the track', () => {
    const track = withThese(oil, gravel, turbo);
    expect(withZones(track, ['oil', 'turbo']).zones).toEqual([oil, turbo]);
    expect(withZones(track, [])).toEqual(withThese());
  });
  it('is checked in messages', () => {
    const create = { type: 'create', trackId: 'x', laps: 1, time: 'none', names: ['Ana'] };
    expect(parseMessage(JSON.stringify(create))).toBeNull();
    expect(parseMessage(JSON.stringify({ ...create, zones: ['lava'] }))).toBeNull();
    expect(parseMessage(JSON.stringify({ ...create, zones: ['oil'] }))).toMatchObject({ zones: ['oil'] });
  });
});

describe('the arrows on a turbo zone', () => {
  const turbo = (area: Point[], push: Point) => arrowRow({ kind: 'turbo', area, push });
  it('point the way of the push on a straight zone, in all eight directions', () => {
    for (const push of [p(1, 0), p(1, 1), p(0, 1), p(-1, 1), p(-1, 0), p(-1, -1), p(0, -1), p(1, -1)]) {
      // Six squares along the push and two across it.
      const area = [p(0, 0), p(6 * push.x, 6 * push.y), p(6 * push.x - 2 * push.y, 6 * push.y + 2 * push.x), p(-2 * push.y, 2 * push.x)];
      expect(turbo(area, push).angle).toBeCloseTo((Math.atan2(push.y, push.x) * 180) / Math.PI);
    }
  });
  it('turn with a slanted zone, but never so far that they seem to push another way', () => {
    // To the top left, while the push is straight to the left.
    expect(turbo([p(8, 2), p(0, 0), p(0, 2), p(8, 4)], p(-1, 0)).angle).toBeCloseTo(180 + 14.04, 1);
    expect(turbo([p(3, 0), p(0, 2), p(0, 4), p(3, 2)], p(-1, 0)).angle).toBeCloseTo(180 - 22.5);
  });
  it('are as many as fit', () => {
    expect(turbo(box(0, 0, 8, 2), p(1, 0)).count).toBe(4);
    expect(turbo(box(0, 0, 5, 2), p(1, 0)).count).toBe(3);
    expect(turbo(box(0, 0, 1, 2), p(1, 0)).count).toBe(1);
  });
});
