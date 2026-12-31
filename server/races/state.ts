import { samePoint } from '../../shared/rules/geometry.ts';
import type { RaceConfig, RaceState } from '../../shared/rules/race.ts';
import { RaceReplays, type Replayed } from '../../shared/rules/replay.ts';
import { Standings, winnersWithout } from '../../shared/rules/standings.ts';
import type { RaceRecord } from '../store.ts';

/** Whoever races a ghost starts from the same point, since that can be worth a turn. */
export function firstStartOf({ ghost, track }: RaceRecord): number {
  return ghost ? Math.max(track.starts.findIndex((p) => samePoint(p, ghost.run.start)), 0) : 0;
}

export const configOf = (race: RaceRecord): RaceConfig => ({
  track: race.track,
  laps: race.laps,
  players: race.seats.length,
  firstStart: firstStartOf(race),
  ...(race.cars && { traits: race.seats.map((s) => s.traits ?? {}) }),
});

/** Only saves work: what it remembers always follows from the race that is asked about. */
const replays = new RaceReplays();

const played = (race: RaceRecord): Replayed => replays.of(race.code, configOf(race), race.moves);

export function stateOf(race: RaceRecord): RaceState {
  const { state } = played(race);
  return { ...state, winners: race.walkover ?? winnersWithout((i) => race.seats[i]!.out === true, state, () => new Standings(race.track)) };
}

/** The last move made by a person who is still in the race: who made it, and its place in the list. */
export function lastHumanMove(race: RaceRecord): { owner: string; index: number } | null {
  const { movers } = played(race);
  const index = movers.findLastIndex((player) => race.seats[player]!.owner !== null && !race.seats[player]!.out);
  return index < 0 ? null : { owner: race.seats[movers[index]!]!.owner!, index };
}

/** The place of every car in a race that is over, or null for cars that are out. Level cars share a place. */
export function placesOf(race: RaceRecord): (number | null)[] {
  if (race.walkover) return race.seats.map((_, i) => (race.walkover!.includes(i) ? 1 : null));
  const standings = new Standings(race.track).of(stateOf(race)).filter((s) => !race.seats[s.player]!.out);
  return race.seats.map((_, i) => {
    const own = standings.find((s) => s.player === i);
    return own ? 1 + standings.filter((s) => s.place < own.place).length : null;
  });
}
