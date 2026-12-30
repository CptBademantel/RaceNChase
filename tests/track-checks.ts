import { describe, expect, it } from 'vitest';
import { leavesTrackAt } from '../shared/rules/geometry.ts';
import { pastLine } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
import { chooseMove } from '../server/ai.ts';
import { perfectMove, RaceTable, roundsOf } from '../server/perfect.ts';
import { AI_LEVELS } from '../shared/protocol.ts';
import { isOver, playMove, startRace, type Accel, type RaceState } from '../shared/rules/race.ts';
import { solve } from './solver.ts';

/** The perfect level with less time to think, which keeps the tests short. */
const quickPerfect = (state: RaceState): Accel => perfectMove(state, 50_000);

/** Every built-in track must pass these. Each has its own test file so they run side by side. */
export function checkTrack(id: string): void {
  const track = builtInTracks.find((t) => t.id === id)!;

  describe(track.name, () => {
    it('has starting points on the line and on the track', () => {
      expect(track.starts).toHaveLength(4);
      for (const s of track.starts) {
        expect(pastLine(track, s)).toBe(0);
        expect(leavesTrackAt(s, s, track.outer, track.inner)).toBeNull();
      }
    });
    it('can be finished, and crashing on purpose is never faster', () => {
      for (const start of track.starts) {
        const clean = solve(track, start, 1);
        expect(clean.turns).toBeGreaterThan(10);
        expect(solve(track, start, 1, true).turns).toBe(clean.turns);
      }
    }, 60_000);

    it.each(AI_LEVELS)('is finished without a crash by four %s AI cars', (level) => {
      let state = startRace({ track, laps: 1, players: 4 });
      while (!isOver(state)) state = playMove(state, level === 'perfect' ? quickPerfect(state) : chooseMove(state, level));
      expect(state.cars.flatMap((c) => c.path).filter((step) => step.kind === 'crash')).toEqual([]);
      expect(Math.max(...state.cars.map((c) => c.turns))).toBeLessThan(80);
    }, 60_000);

    it('is driven in the fewest possible turns by hard AI on an open track', () => {
      let state = startRace({ track, laps: 1, players: 2 });
      while (!isOver(state)) state = playMove(state, state.current === 0 ? chooseMove(state, 'hard') : { x: 0, y: 0 });
      expect(state.cars[0]!.turns).toBe(solve(track, track.starts[0]!, 1).turns);
    }, 60_000);

    it.each([1, 2])('has a perfect table that agrees with trying every route over %i laps', (laps) => {
      const table = new RaceTable(track, laps);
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
