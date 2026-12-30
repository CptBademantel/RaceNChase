import type { InviteView } from '../../shared/protocol.ts';
import { UserError } from '../errors.ts';
import type { Store } from '../store.ts';
import type { RaceBook } from './book.ts';
import { roomFor } from './seats.ts';

/** Invites from friends to the lobby of a race. */
export class RaceInvites {
  readonly #store: Store;
  readonly #book: RaceBook;

  constructor(store: Store, book: RaceBook) {
    this.#store = store;
    this.#book = book;
  }

  /** Asks a friend into the lobby. The caller makes sure that they are friends. */
  async add(token: string, code: string, from: string, account: number): Promise<void> {
    const race = await this.#book.get(code);
    if (race.status !== 'lobby') throw new UserError('The race has already started.');
    if (!race.seats.some((s) => s.owner === token)) throw new UserError('Join the race before you invite others.');
    if (race.seats.some((s) => s.account === account)) throw new UserError('They are already in this race.');
    if (roomFor(race) === 0) throw new UserError('That race is full.');
    if (race.invites?.some((i) => i.account === account)) return;
    await this.#book.save({ ...race, invites: [...(race.invites ?? []), { account, from }] });
  }

  async decline(account: number, code: string): Promise<void> {
    const race = await this.#store.races.find(code);
    if (race?.status !== 'lobby' || !race.invites) return;
    await this.#book.save({ ...race, invites: race.invites.map((i) => (i.account === account ? { ...i, declined: true } : i)) });
  }

  /** The lobbies an account is invited to and can still join. */
  async for(account: number): Promise<InviteView[]> {
    return (await this.#store.races.inviting(account)).flatMap((race) => {
      const invite = race.invites?.find((i) => i.account === account && !i.declined);
      if (!invite || roomFor(race) === 0 || race.seats.some((s) => s.account === account)) return [];
      return [{ code: race.code, from: invite.from, tournament: null, trackName: race.track.name, laps: race.laps, time: race.time ?? 'none' }];
    });
  }
}
