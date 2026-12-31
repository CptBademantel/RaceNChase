import { CARS, isUnlocked, PARTS, PLAIN, type Build, type DeedCounts, type PartId } from '../../shared/garage.ts';
import { DIFFERENT_CARS, isUseful, traitsOfBuild } from '../../shared/upgrades.ts';
import { UserError } from '../errors.ts';
import type { RaceRecord, Seat, Store } from '../store.ts';

// Which car and upgrades everyone drives with, in a race where cars drive differently.

const pickOne = <T>(from: readonly T[]): T => from[Math.floor(Math.random() * from.length)]!;

/** Any car with two upgrades that are of use to it, for an AI car. */
export function randomBuild(): Build {
  const car = pickOne(DIFFERENT_CARS);
  const pairs = PARTS.flatMap((a, i) => PARTS.slice(i + 1).map((b): PartId[] => [a.id, b.id]));
  return { car, parts: pickOne(pairs.filter((parts) => isUseful({ car, parts }))) };
}

/** The build of every seat as it would start now. Without an own pick for this race, an account drives what is in its garage. */
export async function buildsOf(store: Store, race: RaceRecord): Promise<Build[]> {
  const accounts = race.seats.flatMap((s) => (s.build ? [] : (s.account ?? [])));
  const picked = await store.garage.picked(accounts);
  return race.seats.map(({ build, account }) => {
    const own = account === undefined ? undefined : picked[accounts.indexOf(account)];
    return build ?? (own ? { car: own.look.car, parts: own.parts } : { car: PLAIN.car, parts: [] });
  });
}

/** Settles how each car drives. Call when a race starts. */
export async function withBuilds(store: Store, race: RaceRecord): Promise<RaceRecord> {
  if (!race.cars) return race;
  const builds = await buildsOf(store, race);
  return { ...race, seats: race.seats.map((s, i) => ({ ...s, build: builds[i]!, traits: traitsOfBuild(builds[i]!) })) };
}

/** A seat for the next race. Where players drive what is in their garage, that can have changed since. */
export function withoutTraits({ traits: _, ...seat }: Seat, race: RaceRecord): Seat {
  if (race.cars === 'all' || seat.ai) return seat;
  const { build: __, ...rest } = seat;
  return rest;
}

/** Refuses what an account has not unlocked, and upgrades that would do nothing. */
export function checkBuild(build: Build, deeds: DeedCounts | null): void {
  const items = [CARS.find((c) => c.id === build.car)!, ...PARTS.filter((p) => build.parts.includes(p.id))];
  if (deeds && !items.every((item) => isUnlocked(item, deeds))) throw new UserError('You have not unlocked that yet.');
  if (!isUseful(build)) throw new UserError('These upgrades do not go together with this car.');
}
