import { CARS, DEEDS, NO_DEEDS, PLAIN, TRAILS, type Deed, type DeedCounts, type Look } from '../../shared/garage.ts';
import type { Query } from '../database.ts';

/** Something an account has done, and where. The same thing at the same place counts once. */
export interface DeedRecord {
  readonly account: number;
  readonly deed: Deed;
  readonly source: string;
}

export const GARAGE_TABLES = [
  `CREATE TABLE IF NOT EXISTS looks (
    account integer PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
    car text NOT NULL,
    trail text NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS deeds (
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    deed text NOT NULL,
    source text NOT NULL,
    PRIMARY KEY (account, deed, source)
  )`,
];

/** What each account has done to unlock cars and trails, and which it has chosen. */
export class GarageTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  /** The look of each account, in the order asked for. */
  async looks(accounts: readonly number[]): Promise<Look[]> {
    const rows = accounts.length === 0 ? [] : await this.#query('SELECT account, car, trail FROM looks WHERE account = ANY($1)', [[...accounts]]);
    return accounts.map((account) => {
      const row = rows.find((r) => r.account === account);
      // Another version of the game may know cars that this one does not.
      return {
        car: CARS.find((c) => c.id === row?.car)?.id ?? PLAIN.car,
        trail: TRAILS.find((t) => t.id === row?.trail)?.id ?? PLAIN.trail,
      };
    });
  }

  async saveLook(account: number, { car, trail }: Look): Promise<void> {
    await this.#query('INSERT INTO looks (account, car, trail) VALUES ($1, $2, $3) ON CONFLICT (account) DO UPDATE SET car = excluded.car, trail = excluded.trail', [account, car, trail]);
  }

  async deeds(account: number): Promise<DeedCounts> {
    const rows = await this.#query('SELECT deed, count(*) AS n FROM deeds WHERE account = $1 GROUP BY deed', [account]);
    const counts = { ...NO_DEEDS };
    for (const deed of DEEDS) counts[deed] = Number(rows.find((r) => r.deed === deed)?.n ?? 0);
    return counts;
  }

  /** Leaves out what is there already, and accounts that are gone. */
  async add(deeds: readonly DeedRecord[]): Promise<void> {
    if (deeds.length === 0) return;
    await this.#query(
      `INSERT INTO deeds (account, deed, source)
      SELECT new.account, new.deed, new.source FROM unnest($1::integer[], $2::text[], $3::text[]) AS new (account, deed, source) JOIN accounts ON id = new.account
      ON CONFLICT DO NOTHING`,
      [deeds.map((d) => d.account), deeds.map((d) => d.deed), deeds.map((d) => d.source)],
    );
  }
}
