import { expect, it } from 'vitest';
import { rateRace, type Rating } from '../shared/rules/rating.ts';

const settled = (value: number): Rating => ({ value, races: 50 });
const changes = (ratings: Rating[], places: number[]): number[] =>
  rateRace(ratings.map((rating, i) => ({ rating, place: places[i]! }))).map((r, i) => r.value - ratings[i]!.value);

it('moves equal players apart by the same amount', () => {
  expect(changes([settled(1200), settled(1200)], [1, 2])).toEqual([10, -10]);
  expect(changes([settled(1200), settled(1200)], [1, 1])).toEqual([0, 0]);
});
it('gives more for beating someone stronger', () => {
  expect(changes([settled(1200), settled(1600)], [1, 2])).toEqual([18, -18]);
  expect(changes([settled(1200), settled(1600)], [2, 1])).toEqual([-2, 2]);
});
it('counts a race with four cars about as much as one with two, by place', () => {
  expect(changes([1, 2, 3, 4].map(() => settled(1200)), [1, 2, 3, 4])).toEqual([10, 3, -3, -10]);
  expect(changes([1, 2, 3].map(() => settled(1200)), [1, 2, 2])).toEqual([10, -5, -5]);
});
it('moves new players faster, counts races and has a floor', () => {
  expect(changes([{ value: 1200, races: 9 }, settled(1200)], [1, 2])).toEqual([20, -10]);
  expect(rateRace([{ rating: settled(100), place: 2 }, { rating: settled(100), place: 1 }])).toEqual([{ value: 100, races: 51 }, { value: 110, races: 51 }]);
});
