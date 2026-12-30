import { UserError } from '../errors.ts';
import type { RaceRecord } from '../store.ts';
import type { RaceBook } from './book.ts';
import { playsIn, withoutPremove } from './seats.ts';
import { stateOf } from './state.ts';

/** The next race for the cars of a finished one. Wins add up, and whoever gave up is back. */
export function nextRace(race: RaceRecord): RaceRecord {
  const { winners } = stateOf(race);
  const seats = race.seats.map(({ out: _, missed: __, ...s }, i) => ({ ...withoutPremove(s), wins: (s.wins ?? 0) + (winners.includes(i) ? 1 : 0) }));
  const { results: _, bests: __, walkover: ___, clock: ____, ...rest } = race;
  return { ...rest, seats, moves: [], rematches: (race.rematches ?? 0) + 1 };
}

/**
 * Turns a finished race back into a lobby, where others can join and the host can change the cars. It keeps the
 * AI cars and the people for whom `isHere` says yes. When somebody else was faster, it is already there.
 */
export async function backToLobby(book: RaceBook, token: string, code: string, isHere: (owner: string) => boolean): Promise<RaceRecord> {
  const race = await book.get(code);
  if (!playsIn(race, token)) throw new UserError('Only the players can do that.');
  if (race.solo || race.tournament) throw new UserError('This race has no lobby.');
  if (race.status === 'lobby') return race;
  if (race.status !== 'over') throw new UserError('Finish this race first.');
  const { invites: _, ...next } = nextRace(race);
  return book.save({ ...next, seats: next.seats.filter((s) => s.owner === null || s.owner === token || isHere(s.owner)), status: 'lobby' });
}
