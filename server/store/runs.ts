import type { Run, RunResult } from '../../shared/rules/run.ts';
import type { Query } from '../database.ts';

/** The best run of one owner on one course, which is a track with its zones and a number of laps. */
export interface RunRecord extends RunResult {
  /** Like the owner of a seat. */
  readonly owner: string;
  /** Who drove it. People without an account can share a device. */
  readonly name: string;
  readonly run: Run;
}

export const RUN_TABLES = [
  `CREATE TABLE IF NOT EXISTS runs (
    owner text NOT NULL,
    course text NOT NULL,
    name text NOT NULL,
    turns integer NOT NULL,
    past integer NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY (owner, course)
  )`,
];

/** The best run of every owner on every course. */
export class RunTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async of(owners: readonly string[], course: string): Promise<RunRecord[]> {
    const rows = await this.#query('SELECT * FROM runs WHERE course = $1 AND owner = ANY($2)', [course, [...owners]]);
    return rows.map((row) => ({ owner: String(row.owner), name: String(row.name), turns: Number(row.turns), past: Number(row.past), run: row.data as Run }));
  }

  /** Replaces the owner's run on this course. */
  async save({ owner, name, turns, past, run }: RunRecord, course: string): Promise<void> {
    await this.#query(
      'INSERT INTO runs (owner, course, name, turns, past, data, saved_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (owner, course) DO UPDATE SET name = excluded.name, turns = excluded.turns, past = excluded.past, data = excluded.data, saved_at = excluded.saved_at',
      [owner, course, name, turns, past, JSON.stringify(run), Date.now()],
    );
  }

  async deleteOf(owner: string): Promise<void> {
    await this.#query('DELETE FROM runs WHERE owner = $1', [owner]);
  }

  /** Clears best runs of guests. */
  async deleteGuestsBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM runs WHERE owner NOT LIKE 'account:%' AND saved_at < $1", [time]);
  }

  /** Hands the best runs of a device to a new account, under its name. */
  async move(from: string, to: string, name: string): Promise<void> {
    await this.#query('UPDATE runs SET owner = $2, name = $3 WHERE owner = $1', [from, to, name]);
  }
}
