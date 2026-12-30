import { samePoint } from '../../shared/rules/geometry.ts';
import { playMove, replay, startRace, type RaceConfig, type RaceState } from '../../shared/rules/race.ts';
import { Standings } from '../../shared/rules/standings.ts';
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
});

export function stateOf(race: RaceRecord): RaceState {
  const state = replay(configOf(race), race.moves);
  return race.walkover ? { ...state, winners: race.walkover } : state;
}

/**
 * The last move made by a person: who made it, and its place in the list.
 * Players miss turns, so the race has to be replayed to know whose move is whose.
 */
export function lastHumanMove(race: RaceRecord): { owner: string; index: number } | null {
  let state = startRace(configOf(race));
  let last: { owner: string; index: number } | null = null;
  race.moves.forEach((accel, index) => {
    const owner = race.seats[state.current]!.owner;
    if (owner !== null) last = { owner, index };
    state = playMove(state, accel);
  });
  return last;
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
