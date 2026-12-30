import { createHash } from 'node:crypto';
import type { Store } from './store.ts';

/** Remembers in the table of imports that no record holds the secret of a device any more. */
const DONE = 'guest-ids';

/** What the seats and tracks of a guest belong to. Nobody can get from this to the secret of the device, so it may be saved. */
export const guestKey = (device: string): string => `guest:${createHash('sha256').update(`guest:${device}`).digest('hex')}`;

/**
 * Who owns what guests do. Up to version 2.3 that was the secret of their device itself, which was also what a
 * login hung on. So anyone with a copy of the database could have used the account of such a device.
 */
export class Guests {
  readonly #store: Store;
  #isDone: boolean;

  private constructor(store: Store, isDone: boolean) {
    this.#store = store;
    this.#isDone = isDone;
  }

  static async open(store: Store): Promise<Guests> {
    const isDone = await store.imports.has(DONE);
    const hasOld = await store.guests.hasSecrets();
    const guests = new Guests(store, isDone);
    // An older version may have run in between, or there is nothing to change. Both leave nothing to wait for.
    if (isDone === hasOld) await guests.carryOver();
    return guests;
  }

  /**
   * False while the records still have to be changed. A version from before cannot find the seats of guests after
   * that, so it has to wait until it is clear that this version stays.
   */
  get isDone(): boolean {
    return this.#isDone;
  }

  ownerOf(device: string): string {
    return this.#isDone ? guestKey(device) : device;
  }

  /** Replaces the secrets in all records, and ends the logins of the devices they belong to. */
  async carryOver(): Promise<void> {
    await this.#store.together(async (inside) => {
      await inside.guests.replaceSecrets();
      if (!(await inside.imports.has(DONE))) await inside.imports.add(DONE);
    });
    this.#isDone = true;
  }
}
