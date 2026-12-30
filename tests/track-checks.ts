import { describe, expect, it } from 'vitest';
import { leavesTrackAt } from '../shared/rules/geometry.ts';
import { finishDraft } from '../shared/rules/draft.ts';
import { lapSteps, stepsToLine } from '../shared/rules/route.ts';
import { pastLine, withZones, ZONE_KINDS, type Track } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
import { chooseMove } from '../server/ai.ts';
import { OpenGround } from '../server/open-ground.ts';
import { perfectMove, RaceTable, roundsOf } from '../server/perfect.ts';
import { AI_LEVELS } from '../shared/protocol.ts';
import { isOver, playMove, startRace, type Accel, type RaceState } from '../shared/rules/race.ts';
import { solve } from './solver.ts';

/** The perfect level with less time to think, which keeps the tests short. */
const quickPerfect = (state: RaceState): Accel => perfectMove(state, 50_000);

interface Crashes {
  readonly easy?: number;
  readonly hard?: number;
  readonly perfect?: number;
}

/**
 * Every built-in track must pass these. Each has its own test file so they run
 * side by side. Hard and perfect cars fight for room, so on some tracks four of
 * them push each other into a wall. `plain` and `zoned` say how often that may
 * happen without zones and with all of them.
 */
export function checkTrack(id: string, plain: Crashes = {}, zoned: Crashes = {}): void {
  const builtIn = builtInTracks.find((t) => t.id === id)!;

  it('has every kind of zone, and only turbos can make a lap quicker', () => {
    expect(new Set(builtIn.zones!.map((z) => z.kind))).toEqual(new Set(ZONE_KINDS));
    const turns = (track: Track): number => solve(track, track.starts[0]!, 1).turns;
    expect(turns(withZones(builtIn, ['oil', 'gravel']))).toBeGreaterThanOrEqual(turns(withZones(builtIn, [])));
  }, 60_000);

  describe.each([
    { name: builtIn.name, track: withZones(builtIn, []), crashes: plain },
    { name: `${builtIn.name} with zones`, track: builtIn, crashes: zoned },
  ])('$name', ({ track, crashes }) => {
    it('keeps to the rules for drawn tracks', () => {
      expect(finishDraft(track, id)).toEqual({ track });
    }, 60_000);
    it('has starting points on the line and on the track', () => {
      expect(track.starts).toHaveLength(4);
      for (const s of track.starts) {
        expect(pastLine(track, s)).toBe(0);
        expect(leavesTrackAt(s, s, track.outer, track.inner)).toBeNull();
      }
    });
    it('is known to the AI down to every wall', () => {
      const ground = new OpenGround(track);
      const wrong: number[][] = [];
      // Every move up to 3 steps from every point, and a spread of faster ones.
      for (let y = 0; y <= track.height; y++) {
        for (let x = 0; x <= track.width; x++) {
          for (let dy = -12; dy <= 12; dy++) {
            for (let dx = -12; dx <= 12; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) > 3 && (x + 3 * y + 5 * dx + 7 * dy) % 23 !== 0) continue;
              const to = { x: x + dx, y: y + dy };
              if (to.x < 0 || to.y < 0 || to.x > track.width || to.y > track.height) continue;
              if (ground.isClear(x, y, dx, dy) !== (leavesTrackAt({ x, y }, to, track.outer, track.inner) === null)) wrong.push([x, y, dx, dy]);
            }
          }
        }
      }
      expect(wrong).toEqual([]);
    }, 60_000);
    it('can be finished, and crashing on purpose is never faster', () => {
      for (const start of track.starts) {
        const clean = solve(track, start, 1);
        expect(clean.turns).toBeGreaterThan(10);
        expect(solve(track, start, 1, true).turns).toBe(clean.turns);
      }
    }, 60_000);

    it.each(AI_LEVELS)('is finished cleanly by four %s AI cars', (level) => {
      let state = startRace({ track, laps: 1, players: 4 });
      while (!isOver(state)) state = playMove(state, level === 'perfect' ? quickPerfect(state) : chooseMove(state, level));
      const allowed = level === 'medium' ? 0 : crashes[level] ?? 0;
      expect(state.cars.flatMap((c) => c.path).filter((step) => step.kind === 'crash').length).toBeLessThanOrEqual(allowed);
      expect(Math.max(...state.cars.map((c) => c.turns))).toBeLessThan(lapSteps(track, stepsToLine(track)));
    }, 120_000); // Four perfect cars think for most of a minute on the longest tracks.

    it('is driven in the fewest possible turns by hard AI on an open track', () => {
      let state = startRace({ track, laps: 1, players: 2 });
      // The second car is off the paper and never gets a turn, so nothing stands in the way.
      state = { ...state, cars: [state.cars[0]!, { ...state.cars[1]!, pos: { x: -99, y: -99 }, missing: Infinity }] };
      while (!isOver(state)) state = playMove(state, chooseMove(state, 'hard'));
      expect(state.cars[0]!.turns).toBe(solve(track, track.starts[0]!, 1).turns);
    }, 60_000);

    it.each([1, 2])('has a perfect table that agrees with trying every route over %i laps', (laps) => {
      const table = new RaceTable(track, laps);
      table.work();
      for (const start of track.starts) {
        expect(roundsOf(table.best(laps, start.y * table.across + start.x, 0, 0))).toBe(solve(track, start, laps, true).turns);
      }
    }, 60_000);

    it.each([0, 1])('is won by perfect AI against hard AI from starting place %i', (perfect) => {
      let state = startRace({ track, laps: 1, players: 2 });
      while (!isOver(state)) state = playMove(state, state.current === perfect ? quickPerfect(state) : chooseMove(state, 'hard'));
      expect(state.winners).toEqual([perfect]);
    }, 60_000);
  });
}
