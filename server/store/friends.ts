import type { Query } from '../database.ts';
import { toAccount, type AccountRecord } from './accounts.ts';

export const FRIEND_TABLES = [
  // One row says that an account wants a friend. Two people are friends when there is a row each way.
  `CREATE TABLE IF NOT EXISTS friends (
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    friend integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    PRIMARY KEY (account, friend)
  )`,
];

/** Who wants to be friends with whom. */
export class FriendTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async add(account: number, friend: number): Promise<void> {
    await this.#query('INSERT INTO friends (account, friend) VALUES ($1, $2) ON CONFLICT DO NOTHING', [account, friend]);
  }

  /** Removes the wish on both sides. */
  async remove(account: number, friend: number): Promise<void> {
    await this.#query('DELETE FROM friends WHERE (account = $1 AND friend = $2) OR (account = $2 AND friend = $1)', [account, friend]);
  }

  async addedBy(account: number): Promise<AccountRecord[]> {
    return (await this.#query('SELECT accounts.* FROM friends JOIN accounts ON id = friend WHERE account = $1 ORDER BY name_key', [account])).map(toAccount);
  }

  async whoAdded(friend: number): Promise<AccountRecord[]> {
    return (await this.#query('SELECT accounts.* FROM friends JOIN accounts ON id = account WHERE friend = $1 ORDER BY name_key', [friend])).map(toAccount);
  }
}
