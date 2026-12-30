import type { Ratings } from '../../shared/protocol.ts';
import { NEW_RATING, RATED_MODES, type RatedMode, type Rating } from '../../shared/rules/rating.ts';
import type { Query } from '../database.ts';

export const RATING_TABLES = [
  `CREATE TABLE IF NOT EXISTS ratings (
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    mode text NOT NULL,
    value integer NOT NULL,
    races integer NOT NULL,
    PRIMARY KEY (account, mode)
  )`,
];

/** The ratings of each account, one for every rated time mode. */
export class RatingTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  /** The ratings of each account, in the order asked for. Somebody without rated races gets the rating to start with. */
  async of(accounts: readonly number[]): Promise<Ratings[]> {
    const rows = accounts.length === 0 ? [] : await this.#query('SELECT account, mode, value, races FROM ratings WHERE account = ANY($1)', [[...accounts]]);
    return accounts.map((account) => {
      const of = (mode: RatedMode): Rating => {
        const row = rows.find((r) => r.account === account && r.mode === mode);
        return row ? { value: Number(row.value), races: Number(row.races) } : NEW_RATING;
      };
      return Object.fromEntries(RATED_MODES.map((mode) => [mode, of(mode)])) as Record<RatedMode, Rating>;
    });
  }

  async save(account: number, mode: RatedMode, { value, races }: Rating): Promise<void> {
    await this.#query(
      'INSERT INTO ratings (account, mode, value, races) VALUES ($1, $2, $3, $4) ON CONFLICT (account, mode) DO UPDATE SET value = excluded.value, races = excluded.races',
      [account, mode, value, races],
    );
  }
}
