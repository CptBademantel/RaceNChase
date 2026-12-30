import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AiLevel, RaceStatus } from '../shared/protocol.ts';
import type { Accel } from '../shared/rules/race.ts';
import type { Track } from '../shared/rules/track.ts';

export interface Seat {
  readonly name: string;
  /** The secret token of the device that plays this seat, or null for an AI car. Never sent to other devices. */
  readonly owner: string | null;
  readonly ai?: AiLevel;
}

export interface RaceRecord {
  readonly code: string;
  readonly status: RaceStatus;
  /** A copy of the track, so changing a track later cannot break a saved race. */
  readonly track: Track;
  readonly laps: number;
  readonly seats: readonly Seat[];
  readonly moves: readonly Accel[];
  readonly updatedAt: number;
}

/** Everything the server keeps on disk, in one SQLite file. */
export class Store {
  readonly #db: DatabaseSync;

  /** Without a folder the data is kept in memory only, which the tests use. */
  constructor(dataDir?: string) {
    if (dataDir) mkdirSync(dataDir, { recursive: true });
    this.#db = new DatabaseSync(dataDir ? join(dataDir, 'race-n-chase.db') : ':memory:');
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY,
        position INTEGER NOT NULL,
        data TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS races (
        code TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        data TEXT NOT NULL
      ) STRICT;
    `);
  }

  saveTrack(track: Track, position: number): void {
    this.#db
      .prepare('INSERT INTO tracks (id, position, data) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET position = excluded.position, data = excluded.data')
      .run(track.id, position, JSON.stringify(track));
  }

  tracks(): Track[] {
    return this.#db.prepare('SELECT data FROM tracks ORDER BY position, id').all().map((row) => JSON.parse(String(row.data)));
  }

  saveRace(race: RaceRecord): void {
    this.#db
      .prepare('INSERT INTO races (code, status, updated_at, data) VALUES (?, ?, ?, ?) ON CONFLICT (code) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data = excluded.data')
      .run(race.code, race.status, race.updatedAt, JSON.stringify(race));
  }

  race(code: string): RaceRecord | null {
    const row = this.#db.prepare('SELECT data FROM races WHERE code = ?').get(code);
    return row ? JSON.parse(String(row.data)) : null;
  }

  recentRaces(limit: number): RaceRecord[] {
    return this.#db
      .prepare('SELECT data FROM races ORDER BY updated_at DESC LIMIT ?')
      .all(limit)
      .map((row) => JSON.parse(String(row.data)));
  }

  deleteRace(code: string): void {
    this.#db.prepare('DELETE FROM races WHERE code = ?').run(code);
  }

  /** Clears lobbies that never started. */
  deleteLobbiesBefore(time: number): void {
    this.#db.prepare("DELETE FROM races WHERE status = 'lobby' AND updated_at < ?").run(time);
  }

  close(): void {
    this.#db.close();
  }
}
