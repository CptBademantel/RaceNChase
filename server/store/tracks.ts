import type { Track } from '../../shared/rules/track.ts';
import type { Query, Row } from '../database.ts';
import { DELETED } from './races.ts';

export interface TrackRecord {
  readonly track: Track;
  /** The key of the guest or account that drew it, or null for a track that comes with the game. */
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

  /** The built-in tracks and those of these owners. */
  async of(owners: readonly string[]): Promise<TrackRecord[]> {
    return (await this.#query('SELECT data, owner FROM tracks WHERE owner IS NULL OR owner = ANY($1) ORDER BY position, added', [[...owners]])).map(toTrack);
  }

  /** How many tracks have been drawn, by one owner or by everybody who still has an account or a browser here. */
  async countDrawn(owner?: string): Promise<number> {
    const [row] = owner === undefined
      ? await this.#query('SELECT count(*) AS count FROM tracks WHERE owner IS NOT NULL AND owner <> $1', [DELETED])
      : await this.#query('SELECT count(*) AS count FROM tracks WHERE owner = $1', [owner]);
    return Number(row!.count);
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
