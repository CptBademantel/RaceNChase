import type { Query, Row } from '../database.ts';

/** A link that works once: it makes a new account or, when it names one, sets a new PIN for that account. */
export interface InviteRecord {
  readonly id: number;
  /** Who it is for, in the words of the person who made it. */
  readonly note: string;
  /** Whether the new account can invite others itself. */
  readonly admin: boolean;
  readonly account: number | null;
  /** In milliseconds since 1970. */
  readonly expiresAt: number;
}

export const INVITE_TABLES = [
  // Holds only a hash of the secret in the link, so a copy of the database lets nobody in.
  `CREATE TABLE IF NOT EXISTS invites (
    id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    secret text NOT NULL UNIQUE,
    note text NOT NULL,
    admin boolean NOT NULL DEFAULT false,
    account integer REFERENCES accounts ON DELETE CASCADE,
    expires_at bigint NOT NULL
  )`,
];

const toInvite = (row: Row): InviteRecord => ({
  id: Number(row.id),
  note: String(row.note),
  admin: row.admin === true,
  account: row.account === null ? null : Number(row.account),
  expiresAt: Number(row.expires_at),
});

/** Links for new accounts and new PINs. Invites to a lobby are saved with the race or tournament. */
export class InviteTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async add(secret: string, { note, admin, account, expiresAt }: Omit<InviteRecord, 'id'>): Promise<void> {
    await this.#query('INSERT INTO invites (secret, note, admin, account, expires_at) VALUES ($1, $2, $3, $4, $5)', [secret, note, admin, account, expiresAt]);
  }

  /** Invites that still work, the newest first. */
  async all(now: number): Promise<InviteRecord[]> {
    return (await this.#query('SELECT * FROM invites WHERE expires_at > $1 ORDER BY id DESC', [now])).map(toInvite);
  }

  async find(secret: string, now: number): Promise<InviteRecord | null> {
    const [row] = await this.#query('SELECT * FROM invites WHERE secret = $1 AND expires_at > $2', [secret, now]);
    return row ? toInvite(row) : null;
  }

  /** Returns false when it was already gone. */
  async delete(id: number): Promise<boolean> {
    return (await this.#query('DELETE FROM invites WHERE id = $1 RETURNING id', [id])).length > 0;
  }

  /** Uses an invite up. Returns false when it no longer works. */
  async take(id: number, now: number): Promise<boolean> {
    return (await this.#query('DELETE FROM invites WHERE id = $1 AND expires_at > $2 RETURNING id', [id, now])).length > 0;
  }

  async deleteFor(account: number): Promise<void> {
    await this.#query('DELETE FROM invites WHERE account = $1', [account]);
  }

  async deleteBefore(time: number): Promise<void> {
    await this.#query('DELETE FROM invites WHERE expires_at <= $1', [time]);
  }
}
