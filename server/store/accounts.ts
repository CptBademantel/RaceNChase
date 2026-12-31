import type { Query, Row } from '../database.ts';
import type { NewSettings, Settings } from '../../shared/protocol.ts';

export interface AccountRecord {
  readonly id: number;
  readonly name: string;
  /** Salt and hash, never the PIN itself. */
  readonly pin: string;
  /** Wrong PINs since the last right one. */
  readonly failures: number;
  /** In milliseconds since 1970, or 0. */
  readonly lockedUntil: number;
  /** May invite people and block accounts. */
  readonly admin: boolean;
  /** Takes no login any more. */
  readonly blocked: boolean;
  readonly settings: Settings;
}

/** Wrong PINs in a row, and until when no further one is taken. */
export interface Failures {
  readonly failures: number;
  readonly lockedUntil: number;
}

export const ACCOUNT_TABLES = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name text NOT NULL,
    name_key text NOT NULL UNIQUE,
    pin text NOT NULL,
    failures integer NOT NULL DEFAULT 0,
    locked_until bigint NOT NULL DEFAULT 0
  )`,
  'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS admin boolean NOT NULL DEFAULT false',
  'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blocked boolean NOT NULL DEFAULT false',
];

export const toAccount = (row: Row): AccountRecord => ({
  id: Number(row.id),
  name: String(row.name),
  pin: String(row.pin),
  failures: Number(row.failures),
  lockedUntil: Number(row.locked_until),
  admin: row.admin === true,
  blocked: row.blocked === true,
  settings: { theme: row.theme === null ? null : String(row.theme), zones: row.zones as Settings['zones'], sound: row.sound as Settings['sound'] },
});

/** Names, PINs and what an account may do. */
export class AccountTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async add(name: string, nameKey: string, pin: string, admin = false): Promise<AccountRecord> {
    return toAccount((await this.#query('INSERT INTO accounts (name, name_key, pin, admin) VALUES ($1, $2, $3, $4) RETURNING *', [name, nameKey, pin, admin]))[0]!);
  }

  async all(): Promise<AccountRecord[]> {
    return (await this.#query('SELECT * FROM accounts ORDER BY name_key')).map(toAccount);
  }

  /** Accounts with this somewhere in their name, or any with an empty text. */
  async search(nameKey: string, limit: number): Promise<AccountRecord[]> {
    return (await this.#query('SELECT * FROM accounts WHERE strpos(name_key, $1) > 0 OR $1 = $2 ORDER BY name_key LIMIT $3', [nameKey, '', limit])).map(toAccount);
  }

  async setAdmin(id: number, admin: boolean): Promise<void> {
    await this.#query('UPDATE accounts SET admin = $2 WHERE id = $1', [id, admin]);
  }

  async setBlocked(id: number, blocked: boolean): Promise<void> {
    await this.#query('UPDATE accounts SET blocked = $2 WHERE id = $1', [id, blocked]);
  }

  /** Leaves out what is not given. */
  async saveSettings(id: number, { theme, zones, sound }: NewSettings): Promise<void> {
    await this.#query('UPDATE accounts SET theme = coalesce($2, theme), zones = coalesce($3::jsonb, zones), sound = coalesce($4::jsonb, sound) WHERE id = $1', [id, theme ?? null, zones ? JSON.stringify(zones) : null, sound ? JSON.stringify(sound) : null]);
  }

  find(id: number): Promise<AccountRecord | null> {
    return this.#one('SELECT * FROM accounts WHERE id = $1', id);
  }

  /**
   * Like `find`, and until the end of the transaction nobody else can change the account. The commands for the host
   * run beside the game, so whatever depends on the PIN or the rights of an account starts with this.
   */
  lock(id: number): Promise<AccountRecord | null> {
    return this.#one('SELECT * FROM accounts WHERE id = $1 FOR UPDATE', id);
  }

  byName(nameKey: string): Promise<AccountRecord | null> {
    return this.#one('SELECT * FROM accounts WHERE name_key = $1', nameKey);
  }

  ofDevice(device: string): Promise<AccountRecord | null> {
    return this.#one('SELECT accounts.* FROM logins JOIN accounts ON id = account WHERE device = $1', device);
  }

  async #one(query: string, value: string | number): Promise<AccountRecord | null> {
    const [row] = await this.#query(query, [value]);
    return row ? toAccount(row) : null;
  }

  /** Its logins, friends, ratings and links go with it. */
  async delete(id: number): Promise<void> {
    await this.#query('DELETE FROM accounts WHERE id = $1', [id]);
  }

  async count(): Promise<number> {
    return Number((await this.#query('SELECT count(*) AS n FROM accounts'))[0]!.n);
  }

  /** Also forgets wrong tries at the old PIN. */
  async setPin(id: number, pin: string): Promise<void> {
    await this.#query('UPDATE accounts SET pin = $2, failures = 0, locked_until = 0 WHERE id = $1', [id, pin]);
  }

  async setFailures(id: number, { failures, lockedUntil }: Failures): Promise<void> {
    await this.#query('UPDATE accounts SET failures = $2, locked_until = $3 WHERE id = $1', [id, failures, lockedUntil]);
  }
}
