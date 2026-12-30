import { describe, expect, it } from 'vitest';
import { leavesTrackAt } from '../shared/rules/geometry.ts';
import { pastLine } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
import { chooseMove } from '../server/ai.ts';
import { AI_LEVELS } from '../shared/protocol.ts';
import { isOver, playMove, startRace } from '../shared/rules/race.ts';
import { solve } from './solver.ts';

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
      while (!isOver(state)) state = playMove(state, chooseMove(state, level));
      expect(state.cars.flatMap((c) => c.path).filter((step) => step.kind === 'crash')).toEqual([]);
      expect(Math.max(...state.cars.map((c) => c.turns))).toBeLessThan(80);
    }, 60_000);

    it('is driven in the fewest possible turns by hard AI on an open track', () => {
      let state = startRace({ track, laps: 1, players: 2 });
      while (!isOver(state)) state = playMove(state, state.current === 0 ? chooseMove(state, 'hard') : { x: 0, y: 0 });
      expect(state.cars[0]!.turns).toBe(solve(track, track.starts[0]!, 1).turns);
    }, 60_000);
  });
}
