import type { AiLevel } from '../../shared/protocol.ts';
import type { Accel, RaceConfig } from '../../shared/rules/race.ts';
import type { RaceRecord } from '../store.ts';
import { configOf, stateOf } from './state.ts';

/** What the AI can get ready for before it is up. */
export interface AiAhead {
  readonly config: RaceConfig;
  /** The car of the AI. */
  readonly player: number;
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

/** The AI's turn to move, or null when it is not. */
export function aiTurn(race: RaceRecord): AiTurn | null {
  if (race.status !== 'racing' || race.waiting) return null;
  const player = stateOf(race).current;
  const level = race.seats[player]?.ai;
  return level ? { config: configOf(race), player, moves: race.moves, level, withPeople: race.seats.some((s) => s.owner !== null && !s.out) } : null;
}

/** What to get ready for when the AI is not up yet, for each of its levels in the race and, where cars have traits, for each of its cars. */
export function aiAhead(race: RaceRecord): AiAhead[] {
  if (race.status === 'over') return [];
  const config = configOf(race);
  const cars = race.seats.flatMap(({ ai }, player) => (ai ? [{ config, player, level: ai }] : []));
  return config.traits ? cars : cars.filter((car, i) => cars.findIndex((c) => c.level === car.level) === i);
}
