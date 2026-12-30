import type { Track } from '../../shared/rules/track.ts';
import type { Query, Row } from '../database.ts';

export interface TrackRecord {
  readonly track: Track;
  /** The token of the device or the key of the account that drew it, or null for a track that comes with the game. */
  readonly owner: string | null;
}

export const TRACK_TABLES = [
  `CREATE TABLE IF NOT EXISTS tracks (
    id text PRIMARY KEY,
    position integer NOT NULL,
    data jsonb NOT NULL,
    owner text,
    added bigint GENERATED ALWAYS AS IDENTITY
  )`,
];

const toTrack = (row: Row): TrackRecord => ({ track: row.data as Track, owner: row.owner === null ? null : String(row.owner) });

/** The tracks that come with the game and those people have drawn. */
export class TrackTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  /** Tracks are listed by position. Saving one again keeps its owner. */
  async save({ track, owner }: TrackRecord, position: number): Promise<void> {
    await this.#query(
      'INSERT INTO tracks (id, position, data, owner) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO UPDATE SET position = excluded.position, data = excluded.data',
      [track.id, position, JSON.stringify(track), owner],
    );
  }

  async all(): Promise<TrackRecord[]> {
    return (await this.#query('SELECT data, owner FROM tracks ORDER BY position, added')).map(toTrack);
  }

  async find(id: string): Promise<TrackRecord | null> {
    const [row] = await this.#query('SELECT data, owner FROM tracks WHERE id = $1', [id]);
    return row ? toTrack(row) : null;
  }

  async delete(id: string): Promise<void> {
    await this.#query('DELETE FROM tracks WHERE id = $1', [id]);
  }

  async move(from: string, to: string): Promise<void> {
    await this.#query('UPDATE tracks SET owner = $2 WHERE owner = $1', [from, to]);
  }
}
