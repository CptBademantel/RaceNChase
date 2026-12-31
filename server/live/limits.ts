import type { Client } from './live.ts';

/** Messages that one address can send in a minute without being logged in. A busy server must not wait for strangers. */
const MAX_STRANGE_MESSAGES = 60;
/** Messages that one connection, and one account or device on all its connections together, can send in a minute. Far more than anybody clicks. */
const MAX_MESSAGES = 300;
/** Messages from one address in a minute, over everybody who plays there. */
const MAX_FROM_ADDRESS = 5 * MAX_MESSAGES;
/** Nobody gets here by playing. */
const FLOOD = 10 * MAX_MESSAGES;

/** What to do with a message: handle it, answer that it is too much, or hang up. */
export type Verdict = 'fine' | 'too much' | 'hang up';

/** Counts the messages of the last minute, so that nobody can keep the server busy for everyone else. */
export class MessageLimits {
  /** By address, by account or device, and by connection. */
  readonly #counts = new Map<string | Client, number>();
  readonly #forget = setInterval(() => this.#counts.clear(), 60_000);

  check(client: Client): Verdict {
    const { address, token } = client;
    const fromAddress = address === null ? 0 : this.#count(`address ${address}`);
    if (token === null && address !== null && this.#count(`strange ${address}`) > MAX_STRANGE_MESSAGES) return 'hang up';
    const count = Math.max(this.#count(client), token === null ? 0 : this.#count(`token ${token}`));
    return count > FLOOD ? 'hang up' : count > MAX_MESSAGES || fromAddress > MAX_FROM_ADDRESS ? 'too much' : 'fine';
  }

  close(): void {
    clearInterval(this.#forget);
  }

  #count(key: string | Client): number {
    const count = (this.#counts.get(key) ?? 0) + 1;
    this.#counts.set(key, count);
    return count;
  }
}
