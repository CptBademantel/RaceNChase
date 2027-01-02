import { describe, expect, it } from 'vitest';
import { cuesOf } from '../client/sound/cues.ts';
import { BARS, barNotes, STEPS } from '../client/sound/score.ts';
import type { RaceView } from '../shared/protocol.ts';
import { replay, type Accel, type RaceConfig, type RaceState } from '../shared/rules/race.ts';
import type { Track, Zone } from '../shared/rules/track.ts';

/** A wide straight road. The line is at 10, and the cars start behind it. */
const road = (zones: readonly Zone[] = []): Track => ({
  id: 'road', name: 'Road', width: 40, height: 10,
  outer: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }, { x: 0, y: 10 }],
  inner: [{ x: 18, y: 8 }, { x: 22, y: 8 }, { x: 22, y: 9 }, { x: 18, y: 9 }],
  line: [{ x: 10, y: 0 }, { x: 10, y: 8 }],
  forward: { x: 1, y: 0 },
  starts: [{ x: 4, y: 3 }, { x: 4, y: 5 }],
  zones,
}) as unknown as Track;

const [KEEP, RIGHT, UP] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }] as const;

const race = (moves: readonly Accel[], { zones, mine = 0, ...rest }: Partial<Omit<RaceView, 'zones'>> & { zones?: readonly Zone[]; mine?: number } = {}): { view: RaceView; state: RaceState } => {
  const config: RaceConfig = { track: road(zones), laps: 1, players: 2 };
  const seats = [0, 1].map((i) => ({ yours: i === mine }));
  const state = replay(config, moves);
  return { state, view: { code: 'ABCD', raceNumber: 1, status: state.winners.length > 0 ? 'over' : 'racing', solo: false, seats, moves, ...rest } as unknown as RaceView };
};
const types = (from: ReturnType<typeof race>, to: ReturnType<typeof race>): string[] => cuesOf(from, to).map((c) => c.type);

describe('what there is to hear in a race', () => {
  it('gives every move an engine, on the side of the board where the car is', () => {
    expect(cuesOf(race([]), race([RIGHT]))).toEqual([{ type: 'drive', from: 0, to: 1, side: -0.75, own: true }]);
    expect(cuesOf(race([RIGHT]), race([RIGHT, KEEP]))).toEqual([{ type: 'drive', from: 0, to: 0, side: -0.8, own: false }]);
  });

  it('is silent when nothing moved, a move was taken back or much was missed', () => {
    expect(types(race([RIGHT]), race([RIGHT]))).toEqual([]);
    expect(types(race([RIGHT, KEEP]), race([RIGHT]))).toEqual([]);
    expect(types(race([]), race([RIGHT, KEEP, RIGHT, KEEP]))).toEqual([]);
    expect(cuesOf({ view: null, state: null }, race([RIGHT]))).toEqual([]);
  });

  it('knows crashes and zones', () => {
    expect(types(race([UP, KEEP, UP, KEEP]), race([UP, KEEP, UP, KEEP, UP]))).toEqual(['drive', 'crash']);
    const area = [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 4 }, { x: 5, y: 4 }];
    for (const kind of ['oil', 'gravel'] as const) expect(types(race([], { zones: [{ kind, area }] }), race([RIGHT], { zones: [{ kind, area }] }))).toEqual(['drive', kind]);
  });

  it('ends with a fanfare for the winner, and something shorter for the others', () => {
    const moves = [RIGHT, KEEP, RIGHT, KEEP];
    // The second car still has its turn after the first one has crossed the line.
    expect(types(race(moves), race([...moves, RIGHT]))).toEqual(['drive', 'lap']);
    const all = [...moves, RIGHT, KEEP];
    expect(types(race(all.slice(0, -1)), race(all))).toEqual(['drive', 'win']);
    expect(types(race(all.slice(0, -1), { mine: 1 }), race(all, { mine: 1 }))).toEqual(['drive', 'lose']);
    expect(types(race(all.slice(0, -1), { mine: 2 }), race(all, { mine: 2 }))).toEqual(['drive', 'win']);
    expect(types(race(all), race(all))).toEqual([]);
  });

  it('counts down when a race starts, but not when somebody opens one', () => {
    expect(types(race([], { status: 'lobby' }), race([]))).toEqual(['start']);
    expect(types(race([RIGHT], { status: 'over' }), race([], { raceNumber: 2 }))).toEqual(['start']);
    expect(cuesOf({ view: null, state: null }, race([]))).toEqual([]);
    expect(cuesOf({ view: null, state: null }, race([], { solo: true })).map((c) => c.type)).toEqual(['start']);
  });
});

describe('the music', () => {
  const bars = Array.from({ length: BARS }, (_, i) => i);

  it('fills every bar with notes that can be played', () => {
    for (const bar of bars) {
      for (const calm of [false, true]) {
        const notes = barNotes(bar, calm);
        expect(notes.filter((n) => n.voice === 'pad')).toHaveLength(4);
        for (const { voice, step, length, midi, strength } of notes) {
          expect(step >= 0 && length > 0 && step + length <= STEPS, `${voice} in bar ${bar}`).toBe(true);
          expect(strength > 0 && strength <= 1).toBe(true);
          if (!['kick', 'snare', 'hat'].includes(voice)) expect(midi >= 28 && midi <= 88, `${voice} ${midi} in bar ${bar}`).toBe(true);
        }
      }
    }
  });

  it('has no drums and no tune outside of a race', () => {
    const voices = (calm: boolean) => new Set(bars.flatMap((bar) => barNotes(bar, calm).map((n) => n.voice)));
    expect([...voices(true)].sort()).toEqual(['arp', 'bass', 'pad']);
    expect(voices(false).size).toBe(7);
  });
});
