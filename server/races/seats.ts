import { CAR_COLORS, MAX_NAME_LENGTH, type CarColor } from '../../shared/protocol.ts';
import { MAX_PLAYERS } from '../../shared/rules/race.ts';
import { accountOf } from '../accounts.ts';
import { UserError } from '../errors.ts';
import { DELETED, type RaceRecord, type Seat, type Store } from '../store.ts';

export const roomFor = (race: RaceRecord): number => Math.min(MAX_PLAYERS, race.track.starts.length) - race.seats.length;

/** The host is the first person in the race who still has an account or a device. */
export const hostOf = (race: RaceRecord): string | null => race.seats.find((s) => s.owner !== null && s.owner !== DELETED)?.owner ?? null;

export function requireHost(race: RaceRecord, token: string): void {
  if (hostOf(race) !== token) throw new UserError('Only the host can do that.');
}

/** Whether a device has a seat in the race. */
export const playsIn = (race: RaceRecord, token: string | null): boolean => token !== null && race.seats.some((s) => s.owner === token);

export const withoutPremove = ({ premove: _, premoveLost: __, ...seat }: Seat): Seat => seat;

export const colorOf = (seats: readonly Seat[], i: number): CarColor => seats[i]!.color ?? CAR_COLORS[i]!;

/** Adds seats and gives each the first color that is still free. */
export function seated(seats: readonly Seat[], added: readonly Seat[]): Seat[] {
  const result = [...seats];
  for (const seat of added) {
    const taken = result.map((_, i) => colorOf(result, i));
    result.push({ ...seat, color: CAR_COLORS.find((c) => !taken.includes(c))! });
  }
  return result;
}

function toSeats(names: readonly string[], owner: string): Seat[] {
  if (names.length === 0) throw new UserError('Add at least one player.');
  return names.map((raw) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) throw new UserError('Every player needs a name.');
    if (name.length > MAX_NAME_LENGTH) throw new UserError(`Names can have at most ${MAX_NAME_LENGTH} characters.`);
    return { name, owner };
  });
}

/** The seats of one device. When it is logged in, the first seat is the account itself. */
export async function seatsFor(store: Store, names: readonly string[], owner: string): Promise<Seat[]> {
  const id = accountOf(owner);
  const account = id === null ? null : await store.accounts.find(id);
  if (!account) return toSeats(names, owner);
  const [own, ...guests] = toSeats(names.length === 0 ? [] : [account.name, ...names.slice(1)], owner);
  return [{ ...own!, account: account.id }, ...guests];
}
