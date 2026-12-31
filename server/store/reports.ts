import type { Query, Row } from '../database.ts';

export interface ReportRecord {
  readonly id: number;
  readonly code: string;
  /** The line in the chat, or null when it is about the names at a race or tournament. */
  readonly line: number | null;
  readonly text: string;
  readonly writer: string | null;
  readonly reporter: string;
  readonly at: number;
}

export const REPORT_TABLES = [
  // The text is a copy, since old lines go when a chat gets long. It goes with the account that wrote it.
  `CREATE TABLE IF NOT EXISTS reports (
    id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    code text NOT NULL,
    line bigint NOT NULL,
    said text NOT NULL,
    writer integer REFERENCES accounts ON DELETE CASCADE,
    reporter integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    reported_at bigint NOT NULL,
    UNIQUE (code, line)
  )`,
];

/** Stands for the names in the column of the line. */
const NAMES = 0;

const toReport = (row: Row): ReportRecord => ({
  id: Number(row.id),
  code: String(row.code),
  line: Number(row.line) === NAMES ? null : Number(row.line),
  text: String(row.said),
  writer: row.writer_name === null ? null : String(row.writer_name),
  reporter: String(row.reporter_name),
  at: Number(row.reported_at),
});

const REPORTS = 'SELECT reports.*, w.name AS writer_name, r.name AS reporter_name FROM reports LEFT JOIN accounts w ON w.id = writer JOIN accounts r ON r.id = reporter';

/** What players have reported to the admins. */
export class ReportTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  /** Does nothing when the same has already been reported. */
  async add({ code, line, text, writer, reporter, at }: { code: string; line: number | null; text: string; writer: number | null; reporter: number; at: number }): Promise<void> {
    await this.#query('INSERT INTO reports (code, line, said, writer, reporter, reported_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING', [code, line ?? NAMES, text, writer, reporter, at]);
  }

  /** The oldest first, since it has waited longest. */
  async oldest(limit: number): Promise<ReportRecord[]> {
    return (await this.#query(`${REPORTS} ORDER BY reports.id LIMIT $1`, [limit])).map(toReport);
  }

  async find(id: number): Promise<ReportRecord | null> {
    const [row] = await this.#query(`${REPORTS} WHERE reports.id = $1`, [id]);
    return row ? toReport(row) : null;
  }

  async countBy(reporter: number): Promise<number> {
    return Number((await this.#query('SELECT count(*) AS count FROM reports WHERE reporter = $1', [reporter]))[0]!.count);
  }

  async delete(id: number): Promise<void> {
    await this.#query('DELETE FROM reports WHERE id = $1', [id]);
  }

  async deleteBefore(time: number): Promise<void> {
    await this.#query('DELETE FROM reports WHERE reported_at < $1', [time]);
  }

  /** Deletes everything that was reported about a race or tournament. */
  async deleteAt(code: string): Promise<void> {
    await this.#query('DELETE FROM reports WHERE code = $1', [code]);
  }
}
