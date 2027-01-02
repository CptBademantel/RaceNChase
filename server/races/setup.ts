import type { RaceSetup } from '../../shared/protocol.ts';
import { MAX_LAPS } from '../../shared/rules/race.ts';
import type { TimeMode } from '../../shared/rules/time.ts';
import { withZones, zoneKindsOf } from '../../shared/rules/track.ts';
import type { CarRules } from '../../shared/upgrades.ts';
import { accountOf } from '../accounts.ts';
import { UserError } from '../errors.ts';
import type { RaceRecord, Seat } from '../store.ts';
import type { Tracks } from '../tracks.ts';
import type { RaceBook } from './book.ts';
import { randomBuild } from './builds.ts';
import { requireHost, roomFor } from './seats.ts';

// The settings of a race, which the host picks for a new one and can change until it starts.

/** The kinds of zones to race with. Races from before these were saved only tell by the zones that their track has. */
export const zonesOf = ({ zones, track }: RaceRecord): NonNullable<RaceRecord['zones']> => zones ?? zoneKindsOf([track]);

export function checkLaps(laps: number): void {
  if (!Number.isInteger(laps) || laps < 1 || laps > MAX_LAPS) throw new UserError(`Choose 1 to ${MAX_LAPS} laps.`);
}

/** Whether a race with these settings can be rated at all. Who drives in it is up to `ratingObstacle`. */
export const canBeRated = (host: string, time: TimeMode, cars: CarRules): boolean => cars === 'same' && time !== 'none' && accountOf(host) !== null;

/** The seat in a race with other rules for cars. AI cars get a build where they need one, and players lose one that they may not use any more. */
function seatWith(cars: CarRules, seat: Seat): Seat {
  const { build, ...rest } = seat;
  if (cars === 'same') return rest;
  if (seat.ai) return { ...rest, build: build ?? randomBuild() };
  return cars === 'all' ? seat : rest;
}

/** Changes the settings of a race that has not started. The players, their colors and their wins stay. */
export async function setUp(book: RaceBook, tracks: Tracks, token: string, code: string, setup: RaceSetup): Promise<RaceRecord> {
  const race = await book.get(code);
  requireHost(race, token);
  if (race.status !== 'lobby') throw new UserError('The race has already started.');
  const { cars: oldCars = 'same', ...rest } = race;
  const { laps = race.laps, zones = zonesOf(race), time = race.time ?? 'none', rated = race.rated === true, cars = oldCars } = setup;
  checkLaps(laps);
  // The race has only the chosen zones of its track, so others can only come from the track itself.
  const source = setup.trackId === undefined && setup.zones === undefined ? null : await tracks.get(setup.trackId ?? race.track.id);
  const next: RaceRecord = {
    ...rest, track: source ? withZones(source, zones) : race.track, zones, laps, time,
    rated: rated && canBeRated(token, time, cars),
    ...(cars !== 'same' && { cars }),
    seats: cars === oldCars ? race.seats : race.seats.map((s) => seatWith(cars, s)),
  };
  if (roomFor(next) < 0) throw new UserError(`${next.track.name} only has room for ${next.track.starts.length} cars.`);
  return book.save(next);
}
