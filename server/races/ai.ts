import type { AiLevel } from '../../shared/protocol.ts';
import type { Accel, RaceConfig } from '../../shared/rules/race.ts';
import type { RaceRecord } from '../store.ts';
import { configOf, stateOf } from './state.ts';

/** What the AI can get ready for before it is up. */
export interface AiAhead {
  readonly config: RaceConfig;
  readonly level: AiLevel;
}

/** What the AI needs to know to make its move. */
export interface AiTurn extends AiAhead {
  readonly moves: readonly Accel[];
  /** Whether a person still drives in this race. Without one there is no need to move slowly enough to follow. */
  readonly withPeople: boolean;
}

/** The AI levels among these players, each one once. */
export const levelsOf = (players: readonly { readonly ai?: AiLevel }[]): AiLevel[] => [...new Set(players.flatMap((p) => p.ai ?? []))];

/** What a new AI car is called. The second one of a level gets a number. */
export function aiName(level: AiLevel, players: readonly { readonly name: string }[]): string {
  const base = `${level[0]!.toUpperCase()}${level.slice(1)} AI`;
  let name = base;
  for (let n = 2; players.some((p) => p.name === name); n++) name = `${base} ${n}`;
  return name;
}

/** The AI's turn to move, or null when it is not. */
export function aiTurn(race: RaceRecord): AiTurn | null {
  if (race.status !== 'racing' || race.waiting) return null;
  const level = race.seats[stateOf(race).current]?.ai;
  return level ? { config: configOf(race), moves: race.moves, level, withPeople: race.seats.some((s) => s.owner !== null && !s.out) } : null;
}

/** What to get ready for when the AI is not up yet, for each of its levels in the race. */
export function aiAhead(race: RaceRecord): AiAhead[] {
  if (race.status === 'over') return [];
  return levelsOf(race.seats).map((level) => ({ config: configOf(race), level }));
}
