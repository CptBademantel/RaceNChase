import type { AiLevel, CarColor, RaceStatus } from '../shared/protocol.ts';
import type { Accel } from '../shared/rules/race.ts';
import type { TimeMode } from '../shared/rules/time.ts';
import type { Track } from '../shared/rules/track.ts';
import type { Database, Query, Row } from './database.ts';

export interface Seat {
  readonly name: string;
  /** The secret token of the device that plays this seat, or null for an AI car. Never sent to other devices. */
  readonly owner: string | null;
  readonly ai?: AiLevel;
  /** Missing in races saved before cars had a choice of color. */
  readonly color?: CarColor;
  /** Races won before the current one. */
  readonly wins?: number;
  /** The move planned for the next turn, and whether its player saw that it ends in a crash. */
  readonly premove?: { readonly accel: Accel; readonly crash: boolean };
  /** Set while a turn has to be played by hand because its planned move was blocked. */
  readonly premoveLost?: boolean;
}

export interface Clock {
  /** Milliseconds left by seat, when the current turn started or the clock was last paused. */
  readonly left: readonly number[];
  /** How many turns of people in a row have run out of time. */
  readonly idle: number;
  /** The seats that ran out of time on their latest move. */
  readonly expired: readonly number[];
}

export interface RaceRecord {
  readonly code: string;
  readonly status: RaceStatus;
  /** A copy of the track, so changing a track later cannot break a saved race. */
  readonly track: Track;
  readonly laps: number;
  readonly seats: readonly Seat[];
  readonly moves: readonly Accel[];
  /** How many rematches came before this race. */
  readonly rematches?: number;
  /** Missing in races saved before there were time limits. */
  readonly time?: TimeMode;
  /** Only in running races with a time limit. */
  readonly clock?: Clock;
  readonly updatedAt: number;
}

export interface TrackRecord {
  readonly track: Track;
  /** The token of the device that drew it, or null for a track that comes with the game. */
  readonly owner: string | null;
}

const TABLES = [
  `CREATE TABLE IF NOT EXISTS tracks (
    id text PRIMARY KEY,
    position integer NOT NULL,
    data jsonb NOT NULL,
    owner text,
    added bigint GENERATED ALWAYS AS IDENTITY
  )`,
  `CREATE TABLE IF NOT EXISTS races (
    code text PRIMARY KEY,
    status text NOT NULL,
    updated_at bigint NOT NULL,
    data jsonb NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS races_by_time ON races (updated_at)',
  // Remembers which older ways of saving have been carried over.
  'CREATE TABLE IF NOT EXISTS imports (source text PRIMARY KEY)',
];

const toTrack = (row: Row): TrackRecord => ({ track: row.data as Track, owner: row.owner === null ? null : String(row.owner) });

/** Everything the server keeps, in PostgreSQL. */
export class Store {
  readonly #database: Database;
  readonly #query: Query;

  private constructor(database: Database, query: Query = database.query) {
    this.#database = database;
    this.#query = query;
  }

  /** Creates the tables that are still missing. What is already there stays. */
  static async open(database: Database): Promise<Store> {
    for (const table of TABLES) await database.query(table);
    return new Store(database);
  }

  /** Does all of it or, when something fails half way, nothing. Use the store that is passed in. */
  together<T>(work: (inside: Store) => Promise<T>): Promise<T> {
    return this.#database.transaction((query) => work(new Store(this.#database, query)));
  }

  async hasImported(source: string): Promise<boolean> {
    return (await this.#query('SELECT 1 FROM imports WHERE source = $1', [source])).length > 0;
  }

  async markImported(source: string): Promise<void> {
    await this.#query('INSERT INTO imports (source) VALUES ($1)', [source]);
  }

  /** Tracks are listed by position. Saving one again keeps its owner. */
  async saveTrack({ track, owner }: TrackRecord, position: number): Promise<void> {
    await this.#query(
      'INSERT INTO tracks (id, position, data, owner) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO UPDATE SET position = excluded.position, data = excluded.data',
      [track.id, position, JSON.stringify(track), owner],
    );
  }

  async tracks(): Promise<TrackRecord[]> {
    return (await this.#query('SELECT data, owner FROM tracks ORDER BY position, added')).map(toTrack);
  }

  async track(id: string): Promise<TrackRecord | null> {
    const [row] = await this.#query('SELECT data, owner FROM tracks WHERE id = $1', [id]);
    return row ? toTrack(row) : null;
  }

  async deleteTrack(id: string): Promise<void> {
    await this.#query('DELETE FROM tracks WHERE id = $1', [id]);
  }

  async saveRace(race: RaceRecord): Promise<void> {
    await this.#query(
      'INSERT INTO races (code, status, updated_at, data) VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data = excluded.data',
      [race.code, race.status, race.updatedAt, JSON.stringify(race)],
    );
  }

  async race(code: string): Promise<RaceRecord | null> {
    const [row] = await this.#query('SELECT data FROM races WHERE code = $1', [code]);
    return row ? (row.data as RaceRecord) : null;
  }

  async recentRaces(limit: number): Promise<RaceRecord[]> {
    return (await this.#query('SELECT data FROM races ORDER BY updated_at DESC LIMIT $1', [limit])).map((row) => row.data as RaceRecord);
  }

  async deleteRace(code: string): Promise<void> {
    await this.#query('DELETE FROM races WHERE code = $1', [code]);
  }

  /** Clears lobbies that never started. */
  async deleteLobbiesBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM races WHERE status = 'lobby' AND updated_at < $1", [time]);
  }
}
