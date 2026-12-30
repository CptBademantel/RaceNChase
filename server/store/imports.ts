import type { Query } from '../database.ts';

export const IMPORT_TABLES = [
  // Remembers which older ways of saving have been carried over.
  'CREATE TABLE IF NOT EXISTS imports (source text PRIMARY KEY)',
];

/** Which older ways of saving have been carried over. */
export class ImportTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async has(source: string): Promise<boolean> {
    return (await this.#query('SELECT 1 FROM imports WHERE source = $1', [source])).length > 0;
  }

  async add(source: string): Promise<void> {
    await this.#query('INSERT INTO imports (source) VALUES ($1)', [source]);
  }
}
