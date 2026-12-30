import { NEW_RATING, rateRace, type RatedMode } from '../../shared/rules/rating.ts';
import type { RaceRecord, Store } from '../store.ts';
import { placesOf } from './state.ts';

/** Why a race cannot be rated with the cars in it, or null when it can. Every car has to be an account on a device of its own. */
export function ratingObstacle(race: RaceRecord): string | null {
  const seat = race.seats.find((s) => s.account === undefined);
  if (!seat) return null;
  return seat.ai ? 'Not rated, because there is an AI car in it.' : `Not rated, because ${seat.name} plays as a guest.`;
}

/** Changes the ratings after a race. The clock rules out undo, so this happens once per race. */
export async function rate(store: Store, race: RaceRecord): Promise<NonNullable<RaceRecord['results']>> {
  const mode = race.time as RatedMode;
  // Somebody who gave up may have deleted their account since. They still count as a new player for the others.
  const accounts = race.seats.map((s) => s.account ?? null);
  const known = accounts.filter((a) => a !== null);
  const ratings = await store.ratings.of(known);
  const places = placesOf(race);
  const before = accounts.map((a) => (a === null ? NEW_RATING : ratings[known.indexOf(a)]![mode]));
  const after = rateRace(before.map((rating, i) => ({ rating, place: places[i] ?? places.filter((p) => p !== null).length + 1 })));
  for (const [i, rating] of after.entries()) if (accounts[i] !== null) await store.ratings.save(accounts[i]!, mode, rating);
  return after.map((rating, i) => ({ rating, change: rating.value - before[i]!.value }));
}
