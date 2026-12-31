import { UserError } from './errors.ts';

/** How many addresses are remembered at once. */
const MAX_REMEMBERED = 10_000;

/** Lets one address do something only so often. Where addresses are not known, as in a home network, nobody is limited. */
export class AddressLimit {
  readonly #most: number;
  readonly #span: number;
  readonly #message: string;
  readonly #times = new Map<string, readonly number[]>();

  /** `span` is in milliseconds, and `message` is for whoever has reached the limit. */
  constructor(most: number, span: number, message: string) {
    this.#most = most;
    this.#span = span;
    this.#message = message;
  }

  /** Throws when it has been too often. Call `count` when it is really done. */
  check(address: string | null): void {
    if (address !== null && this.#recent(address).length >= this.#most) throw new UserError(this.#message);
  }

  count(address: string | null): void {
    if (address === null) return;
    const times = [...this.#recent(address), Date.now()];
    // Those who came back last are at the end, so that the others are forgotten first.
    this.#times.delete(address);
    this.#times.set(address, times);
    if (this.#times.size > MAX_REMEMBERED) this.#times.delete(this.#times.keys().next().value!);
  }

  #recent(address: string): readonly number[] {
    return (this.#times.get(address) ?? []).filter((time) => Date.now() - time < this.#span);
  }
}
