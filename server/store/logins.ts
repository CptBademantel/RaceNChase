import type { Query } from '../database.ts';
import type { Failures } from './accounts.ts';

export const LOGIN_TABLES = [
  `CREATE TABLE IF NOT EXISTS logins (
    device text PRIMARY KEY,
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE
  )`,
  // Devices that have been logged in to an account before. They count their own wrong PINs.
  `CREATE TABLE IF NOT EXISTS known_devices (
    device text NOT NULL,
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    failures integer NOT NULL DEFAULT 0,
    locked_until bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (device, account)
  )`,
];

/** Which sessions belong to which account. Logins from version 2.3 and before hang on the secret of the device instead of a session. */
export class LoginTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  /** `session` is what the login hangs on, and `device` only counts wrong PINs. */
  async add(session: string, account: number, device: string): Promise<void> {
    await this.#query('INSERT INTO logins (device, account) VALUES ($1, $2) ON CONFLICT (device) DO UPDATE SET account = excluded.account', [session, account]);
    await this.#query('INSERT INTO known_devices (device, account) VALUES ($1, $2) ON CONFLICT (device, account) DO UPDATE SET failures = 0, locked_until = 0', [device, account]);
  }

  /** The wrong PINs of a device that has been logged in to the account before, or null for any other device. */
  async knownDevice(device: string, account: number): Promise<Failures | null> {
    const [row] = await this.#query('SELECT failures, locked_until FROM known_devices WHERE device = $1 AND account = $2', [device, account]);
    return row ? { failures: Number(row.failures), lockedUntil: Number(row.locked_until) } : null;
  }

  async setFailures(device: string, account: number, { failures, lockedUntil }: Failures): Promise<void> {
    await this.#query('UPDATE known_devices SET failures = $3, locked_until = $4 WHERE device = $1 AND account = $2', [device, account, failures, lockedUntil]);
  }

  async delete(device: string): Promise<void> {
    await this.#query('DELETE FROM logins WHERE device = $1', [device]);
  }

  /** The accounts that these devices are logged in to. Leaves out those without one. */
  async of(devices: readonly string[]): Promise<Map<string, number>> {
    const rows = await this.#query('SELECT device, account FROM logins WHERE device = ANY($1)', [[...devices]]);
    return new Map(rows.map((row) => [String(row.device), Number(row.account)]));
  }

  /** Logs out every device of an account and forgets that they have been logged in. */
  async deleteAccount(account: number): Promise<void> {
    await this.#query('DELETE FROM logins WHERE account = $1', [account]);
    await this.#query('DELETE FROM known_devices WHERE account = $1', [account]);
  }
}
