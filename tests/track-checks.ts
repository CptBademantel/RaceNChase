import { describe, expect, it } from 'vitest';
import { leavesTrackAt } from '../shared/rules/geometry.ts';
import { pastLine } from '../shared/rules/track.ts';
import { builtInTracks } from '../shared/tracks/index.ts';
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
  });
}
