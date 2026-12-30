import pg from 'pg';

export type Row = Record<string, unknown>;
export type Query = (text: string, values?: readonly unknown[]) => Promise<Row[]>;

/** What the game needs from PostgreSQL. The tests bring their own, which runs inside the test. */
export interface Database {
  readonly query: Query;
  /** Does all of it or, when something fails half way, nothing. */
  transaction<T>(work: (query: Query) => Promise<T>): Promise<T>;
}

/** Connects to a PostgreSQL server. Fails when it cannot be reached. */
export async function connect(url: string): Promise<Database & { close: () => Promise<void> }> {
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10_000 });
  // The database restarting must not take the game down. The next query opens a new connection.
  pool.on('error', (error) => console.error('Lost a connection to the database:', error.message));
  const on = (target: pg.Pool | pg.PoolClient): Query => async (text, values = []) => (await target.query(text, [...values])).rows;
  const query = on(pool);
  try {
    await query('SELECT 1');
  } catch (error) {
    await pool.end();
    throw error;
  }
  return {
    query,
    transaction: async (work) => {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await work(on(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => (broken = true));
        throw error;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}
