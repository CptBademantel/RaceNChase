import type { Query } from '../database.ts';

/** What the secret of a device looks like. No other owner does. */
const isSecret = (owner: string): string => `${owner} ~ '^[0-9a-f]{32}$'`;
/** The same as `guestKey` in server/guests.ts. */
const keyOf = (owner: string): string => `'guest:' || encode(sha256(convert_to('guest:' || ${owner}, 'UTF8')), 'hex')`;

/** Where owners are saved inside of a list in a record. */
const LISTS = [
  { table: 'races', list: 'seats' },
  { table: 'tournaments', list: 'entrants' },
] as const;

const SECRETS = [
  ...LISTS.map(({ table, list }) => `SELECT item->>'owner' AS owner FROM ${table}, jsonb_array_elements(data->'${list}') AS item WHERE ${isSecret("item->>'owner'")}`),
  ...['tracks', 'runs'].map((table) => `SELECT owner FROM ${table} WHERE ${isSecret('owner')}`),
].join(' UNION ');

/** Finds and replaces the secrets of devices that older versions saved as the owners of seats, tracks and runs. */
export class GuestTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async hasSecrets(): Promise<boolean> {
    return (await this.#query(`SELECT 1 FROM (${SECRETS}) AS secrets LIMIT 1`)).length > 0;
  }

  /** Call inside a transaction. Every secret that was saved counts as known to others, so its logins end. */
  async replaceSecrets(): Promise<void> {
    for (const table of ['logins', 'known_devices']) {
      await this.#query(`DELETE FROM ${table} WHERE device IN (SELECT encode(sha256(convert_to(owner, 'UTF8')), 'hex') FROM (${SECRETS}) AS secrets)`);
    }
    for (const { table, list } of LISTS) {
      await this.#query(`UPDATE ${table} SET data = jsonb_set(data, '{${list}}', (
        SELECT jsonb_agg(CASE WHEN ${isSecret("item->>'owner'")} THEN jsonb_set(item, '{owner}', to_jsonb(${keyOf("(item->>'owner')")})) ELSE item END ORDER BY place)
        FROM jsonb_array_elements(data->'${list}') WITH ORDINALITY AS items (item, place)
      )) WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(data->'${list}') AS item WHERE ${isSecret("item->>'owner'")})`);
    }
    await this.#query(`UPDATE tracks SET owner = ${keyOf('owner')} WHERE ${isSecret('owner')}`);
    // The same guest can have a run under both when an older version has run in between. The better one stays.
    const both = `${isSecret('old.owner')} AND new.owner = ${keyOf('old.owner')} AND new.course = old.course`;
    await this.#query(`DELETE FROM runs AS old USING runs AS new WHERE ${both} AND (new.turns, -new.past) <= (old.turns, -old.past)`);
    await this.#query(`DELETE FROM runs AS new USING runs AS old WHERE ${both}`);
    await this.#query(`UPDATE runs SET owner = ${keyOf('owner')} WHERE ${isSecret('owner')}`);
  }
}
