import { Standings } from '../../shared/rules/standings.ts';
import type { RaceRecord } from '../store.ts';
import { withoutPremove } from './seats.ts';
import { stateOf } from './state.ts';

const isIn = (race: RaceRecord) => (_: unknown, i: number): boolean => !race.seats[i]!.out;

/**
 * The players who lose their place if they stay away, given who has the race open. Nobody does while
 * everyone is gone, so a race can go on another day. Against AI cars alone the last player does.
 * Tournaments have their own rule: whoever misses several turns in a row is out.
 */
export function missingPlayers(race: RaceRecord, isHere: (owner: string) => boolean): string[] {
  if (race.status !== 'racing' || race.solo || race.tournament) return [];
  const left = race.seats.filter(isIn(race));
  const people = new Set(left.flatMap((s) => s.owner ?? []));
  const isLastOne = people.size === 1 && left.some((s) => s.owner === null);
  if (!isLastOne && ![...people].some(isHere)) return [];
  const { cars } = stateOf(race);
  return [...people].filter((owner) => !isHere(owner) && race.seats.some((s, i) => s.owner === owner && !s.out && cars[i]!.finishedPast === null));
}

/** Takes all cars of a player out of a race. A car that has already finished keeps its place. */
export function withoutPlayer(race: RaceRecord, owner: string): RaceRecord {
  const { cars } = stateOf(race);
  return { ...race, seats: race.seats.map((s, i) => (s.owner === owner && cars[i]!.finishedPast === null ? { ...withoutPremove(s), out: true } : s)) };
}

/**
 * Ends a race in which at most one car is left, or only AI cars. Then the ones in front win. The
 * races of a tournament go on without people, since the others need the result.
 */
export function withWalkover(race: RaceRecord): RaceRecord {
  const left = race.seats.flatMap((s, i) => (s.out ? [] : [i]));
  const isDeserted = !race.tournament && left.every((i) => race.seats[i]!.owner === null);
  if (race.status !== 'racing' || race.solo || (left.length > 1 && !isDeserted)) return race;
  const { waiting: _, ...rest } = race;
  if (left.length <= 1) return { ...rest, status: 'over', walkover: left };
  const order = new Standings(race.track).of(stateOf(race)).filter((s) => left.includes(s.player));
  return { ...rest, status: 'over', walkover: order.filter((s) => s.place === order[0]!.place).map((s) => s.player) };
}
