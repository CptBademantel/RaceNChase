import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { Point } from '../shared/rules/geometry.ts';
import { ACCELS, isOver, playMove, startRace, type Accel, type Traits } from '../shared/rules/race.ts';
import type { Track } from '../shared/rules/track.ts';
import { RULES_VERSION } from '../shared/rules/version.ts';

const path = (...numbers: number[]): Point[] => Array.from({ length: numbers.length / 2 }, (_, i) => ({ x: numbers[2 * i]!, y: numbers[2 * i + 1]! }));

/** A ring with every kind of zone. Written out in full, so that nothing but the rules can change the race. */
const track: Track = {
  id: 'kept', name: 'Kept', width: 40, height: 28, forward: { x: 1, y: 0 },
  outer: path(1, 5, 5, 1, 35, 1, 39, 6, 37, 14, 39, 22, 34, 27, 6, 27, 1, 22),
  inner: path(8, 9, 10, 7, 30, 7, 32, 9, 30, 14, 32, 19, 30, 20, 9, 20),
  line: [{ x: 20, y: 1 }, { x: 20, y: 7 }],
  starts: path(20, 2, 20, 3, 20, 4, 20, 5),
  zones: [
    { kind: 'turbo', area: path(24, 2, 28, 2, 28, 4, 24, 4), push: { x: 1, y: 0 } },
    { kind: 'gravel', area: path(33, 10, 36, 10, 36, 14, 33, 14) },
    { kind: 'oil', area: path(20, 22, 25, 22, 25, 25, 20, 25) },
    { kind: 'turbo', area: path(2, 12, 5, 12, 5, 16, 2, 16), push: { x: 1, y: -1 } },
  ],
};

/** A wild race of four cars over two laps, as places in ACCELS: 23 crashes, 34 missed turns, and cars in each other's way. */
const MOVES = [
  '2222888482586877677676660306200626387000347006611883766266202230723083483281138458072223253888318401',
  '6081865202872742658268220088678176054060068657007218258837222661266835710370264260212281028255726786',
  '6802587785800523602015',
].join('');

/** What came out of it, for this version of the rules. */
const KEPT = { rules: 1, everyStep: 'ecbf489e95f0173038a9a5c2cf9a634e5c18796afc7890f63f4a13201ab40c49' };

/** The same for cars with traits. Their numbers are written out too, because a saved race keeps those it was driven with. */
const TRAITS: readonly Traits[] = [{ topSpeed: 4, grip: true, crash: 'light' }, { strongTurbo: true, missMore: 1 }, { straightFrom: 4, brakeFrom: 4 }, { crash: 'heavy', topSpeed: 5 }];
/** Letters are the ways to brake by two: 8 moves of the third car. Every car crashes at least once. */
const TRAITS_MOVES = [
  '222288848088388718a66766160666606036713060004732101333b0101063401421211463242382',
  '2082182b888182852580876578d2187867a854a2066736686668646663036c661000031733000100',
  '71321333123442332500283428b2888288228528',
].join('');
const TRAITS_KEPT = '25c7959f9d40fa3859cd8303a79711916ab05daec1da5946113a3a1c2438576d';
const HARD_BRAKES: Record<string, Accel> = { a: { x: -2, y: 0 }, b: { x: 2, y: 0 }, c: { x: 0, y: -2 }, d: { x: 0, y: 2 } };

// When this fails, choices no longer lead where they did, and saved races and best runs would turn into something else.
// Was that not the plan? Then fix the rules. Otherwise raise RULES_VERSION and put the new version and hash into KEPT.
// Should a choice not be allowed any more, change it in MOVES.
const drive = (moves: string, crashes: number, traits?: readonly Traits[]): string => {
  let state = startRace({ track, laps: 2, players: 4, ...(traits && { traits }) });
  const steps = [...moves].map((move) => {
    state = playMove(state, HARD_BRAKES[move] ?? ACCELS[Number(move)]!);
    // Only what the rules decide, so that a new field does not count as a change.
    return [state.current, state.round, state.winners, state.cars.map((c) => [c.pos.x, c.pos.y, c.vel.x, c.vel.y, c.laps, c.turns, c.missing, c.finishedPast])];
  });
  expect(isOver(state)).toBe(true);
  expect(state.cars.flatMap((c) => c.path).filter((step) => step.kind === 'crash')).toHaveLength(crashes);
  return createHash('sha256').update(JSON.stringify(steps)).digest('hex');
};

it('turns the choices of a saved race into the same race as ever', () => {
  expect({ rules: RULES_VERSION, everyStep: drive(MOVES, 23) }).toEqual(KEPT);
});

it('does the same for cars with traits', () => {
  expect({ rules: RULES_VERSION, everyStep: drive(TRAITS_MOVES, 5, TRAITS) }).toEqual({ rules: KEPT.rules, everyStep: TRAITS_KEPT });
});
