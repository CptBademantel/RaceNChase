import { TIME_MODES, type TimeMode } from './time.ts';

/** Only races against the clock are rated: nobody can stall them or take moves back. */
export type RatedMode = Exclude<TimeMode, 'none'>;
export const RATED_MODES: readonly RatedMode[] = TIME_MODES.filter((m) => m !== 'none');

export const START_RATING = 1200;
const LOWEST_RATING = 100;
/** Until a player has this many rated races, the rating moves twice as fast and counts as a first guess. */
export const SETTLED_AFTER = 10;

export interface Rating {
  readonly value: number;
  /** Rated races so far. */
  readonly races: number;
}

export const NEW_RATING: Rating = { value: START_RATING, races: 0 };

/** The points a player would get on average against another one, from 0 to 1. */
const expected = (own: number, other: number): number => 1 / (1 + 10 ** ((other - own) / 400));

/**
 * The Elo system from chess. A race with more than two cars counts as one game against each other car:
 * a win against everyone placed behind, a loss against everyone ahead. The sum is divided by the number of
 * opponents, so one race moves a rating about as much with four cars as with two.
 */
export function rateRace(players: readonly { readonly rating: Rating; readonly place: number }[]): Rating[] {
  return players.map(({ rating, place }, i) => {
    const others = players.filter((_, j) => j !== i);
    const surplus = others.reduce((sum, o) => sum + (place < o.place ? 1 : place > o.place ? 0 : 0.5) - expected(rating.value, o.rating.value), 0);
    const step = rating.races < SETTLED_AFTER ? 40 : 20;
    return { value: Math.max(LOWEST_RATING, Math.round(rating.value + (step * surplus) / others.length)), races: rating.races + 1 };
  });
}
