import { describe, expect, it } from 'vitest';
import { AI_NAMES, aiName } from '../server/races/ai-names.ts';
import { MAX_NAME_LENGTH } from '../shared/protocol.ts';
import { MAX_ENTRANTS } from '../shared/rules/tournament.ts';

describe('The names of AI cars', () => {
  it('are enough for a full tournament, all different and not too long', () => {
    expect(new Set(AI_NAMES).size).toBe(AI_NAMES.length);
    expect(AI_NAMES.length).toBeGreaterThanOrEqual(MAX_ENTRANTS);
    for (const name of AI_NAMES) expect(name.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
  });

  it('are random', () => {
    expect(new Set(Array.from({ length: 200 }, () => aiName([]))).size).toBeGreaterThan(5);
  });

  it('are never taken by somebody else, however they write it', () => {
    const [free, ...taken] = AI_NAMES;
    expect(aiName(taken.map((name) => ({ name: name.toUpperCase() })))).toBe(free);
  });
});
