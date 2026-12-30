import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AiLevel, CarColor, RaceStatus, WatchMode } from '../shared/protocol.ts';
import type { Accel } from '../shared/rules/race.ts';
import type { TimeMode } from '../shared/rules/time.ts';
import type { Track } from '../shared/rules/track.ts';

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
  /** Missing in races saved before this could be chosen, which everyone may watch. */
  readonly watch?: WatchMode;
  readonly updatedAt: number;
}

export interface TrackRecord {
  readonly track: Track;
  /** The token of the device that drew it, or null for a track that comes with the game. */
  readonly owner: string | null;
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
    // Databases from before the track editor have no owner column yet.
    const columns = this.#db.prepare('PRAGMA table_info(tracks)').all();
    if (!columns.some((c) => c.name === 'owner')) this.#db.exec('ALTER TABLE tracks ADD COLUMN owner TEXT');
  }

  /** Tracks are listed by position. Saving one again keeps its owner. */
  saveTrack({ track, owner }: TrackRecord, position: number): void {
    this.#db
      .prepare('INSERT INTO tracks (id, position, data, owner) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET position = excluded.position, data = excluded.data')
      .run(track.id, position, JSON.stringify(track), owner);
  }

  tracks(): TrackRecord[] {
    return this.#db
      .prepare('SELECT data, owner FROM tracks ORDER BY position, rowid')
      .all()
      .map((row) => ({ track: JSON.parse(String(row.data)), owner: row.owner === null ? null : String(row.owner) }));
  }

  deleteTrack(id: string): void {
    this.#db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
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
