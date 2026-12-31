import type { CarColor, ChatLine } from '../../shared/protocol.ts';
import type { Query, Row } from '../database.ts';

/** How many lines are kept for each race. */
const KEPT_LINES = 100;

export const CHAT_TABLES = [
  // What was said goes away together with the race or with the account that said it.
  `CREATE TABLE IF NOT EXISTS chat (
    id bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    race text NOT NULL REFERENCES races ON DELETE CASCADE,
    account integer REFERENCES accounts ON DELETE CASCADE,
    name text NOT NULL,
    color text,
    said text NOT NULL,
    said_at bigint NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS chat_by_race ON chat (race, id)',
  'CREATE INDEX IF NOT EXISTS chat_by_account ON chat (account)',
];

const toLine = (row: Row): ChatLine => ({
  id: Number(row.id),
  name: String(row.name),
  color: row.color as CarColor | null,
  text: String(row.said),
  at: Number(row.said_at),
});

/** What people said at each race. */
export class ChatTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  /** Saves a line and drops those that are too old. `account` is null for guests. */
  async add(race: string, account: number | null, line: Omit<ChatLine, 'id'>): Promise<ChatLine> {
    const [row] = await this.#query(
      'INSERT INTO chat (race, account, name, color, said, said_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
      [race, account, line.name, line.color, line.text, line.at],
    );
    await this.#query('DELETE FROM chat WHERE race = $1 AND id <= (SELECT id FROM chat WHERE race = $1 ORDER BY id DESC OFFSET $2 LIMIT 1)', [race, KEPT_LINES]);
    return toLine(row!);
  }

  async find(id: number): Promise<{ readonly race: string; readonly account: number | null; readonly name: string; readonly text: string } | null> {
    const [row] = await this.#query('SELECT * FROM chat WHERE id = $1', [id]);
    return row ? { race: String(row.race), account: row.account === null ? null : Number(row.account), name: String(row.name), text: String(row.said) } : null;
  }

  async delete(id: number): Promise<void> {
    await this.#query('DELETE FROM chat WHERE id = $1', [id]);
  }

  /** The oldest line first. */
  async of(race: string): Promise<ChatLine[]> {
    return (await this.#query('SELECT * FROM chat WHERE race = $1 ORDER BY id', [race])).map(toLine);
  }
}
