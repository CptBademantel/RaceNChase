import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database, Query, Row } from '../server/database.ts';

/** A real PostgreSQL that runs inside the test, so the tests need no server. */
export class TestDatabase implements Database {
  readonly #lite = new PGlite();
  readonly query: Query = this.#on(this.#lite);

  transaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
    return this.#lite.transaction((inside) => work(this.#on(inside)));
  }

  /** Starting one takes a moment, so tests share it and begin with this. */
  async clear(): Promise<void> {
    await this.#lite.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  }

  close(): Promise<void> {
    return this.#lite.close();
  }

  #on(target: PGlite | Transaction): Query {
    return async (text, values = []) => (await target.query<Row>(text, [...values])).rows;
  }
}
