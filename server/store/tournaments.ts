import type { AiLevel, TournamentStatus } from '../../shared/protocol.ts';
import type { TimeMode } from '../../shared/rules/time.ts';
import { cupOf, type Heat, type TournamentFormat } from '../../shared/rules/tournament.ts';
import type { Track } from '../../shared/rules/track.ts';
import type { Query } from '../database.ts';
import { DELETED, DELETED_NAME, withoutInvites, type RaceRecord, type RaceTable } from './races.ts';

export interface Entrant {
  readonly name: string;
  /** Like the owner of a seat. */
  readonly owner: string | null;
  readonly ai?: AiLevel;
  /** Quit, or was removed, after the start. */
  readonly left?: boolean;
}

export interface TournamentHeat extends Heat {
  /** The race, or null when a player goes through without one. */
  readonly code: string | null;
}

export interface TournamentRecord {
  readonly code: string;
  readonly name: string;
  readonly format: TournamentFormat;
  /** `break` is the time between two rounds. */
  readonly status: TournamentStatus;
  /** Copies, like in a race. A championship has one round per track, a knockout goes through them in turn. */
  readonly tracks: readonly Track[];
  readonly laps: number;
  readonly time: TimeMode;
  /** Whether races between accounts count for their ratings. */
  readonly rated: boolean;
  readonly entrants: readonly Entrant[];
  readonly rounds: readonly (readonly TournamentHeat[])[];
  /** Friends invited to the lobby, as in a race. */
  readonly invites?: RaceRecord['invites'];
  readonly updatedAt: number;
}

export const TOURNAMENT_TABLES = [
  `CREATE TABLE IF NOT EXISTS tournaments (
    code text PRIMARY KEY,
    status text NOT NULL,
    updated_at bigint NOT NULL,
    data jsonb NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS tournaments_by_time ON tournaments (updated_at)',
];

/** Every tournament. Its races are saved with the others. */
export class TournamentTable {
  readonly #query: Query;
  readonly #races: RaceTable;

  constructor(query: Query, races: RaceTable) {
    this.#query = query;
    this.#races = races;
  }

  async save(tournament: TournamentRecord): Promise<void> {
    await this.#query(
      'INSERT INTO tournaments (code, status, updated_at, data) VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data = excluded.data',
      [tournament.code, tournament.status, tournament.updatedAt, JSON.stringify(tournament)],
    );
  }

  async find(code: string): Promise<TournamentRecord | null> {
    const [row] = await this.#query('SELECT data FROM tournaments WHERE code = $1', [code]);
    return row ? (row.data as TournamentRecord) : null;
  }

  async recent(limit: number): Promise<TournamentRecord[]> {
    return (await this.#query('SELECT data FROM tournaments ORDER BY updated_at DESC LIMIT $1', [limit])).map((row) => row.data as TournamentRecord);
  }

  async finished(): Promise<TournamentRecord[]> {
    return (await this.#query("SELECT data FROM tournaments WHERE status = 'over'")).map((row) => row.data as TournamentRecord);
  }

  async delete(code: string): Promise<void> {
    await this.#query('DELETE FROM tournaments WHERE code = $1', [code]);
  }

  async inviting(account: number): Promise<TournamentRecord[]> {
    const rows = await this.#query("SELECT data FROM tournaments WHERE status = 'lobby' AND data->'invites' @> $1 ORDER BY updated_at DESC", [JSON.stringify([{ account }])]);
    return rows.map((row) => row.data as TournamentRecord);
  }

  /** Hands the places of one owner to another, in one tournament or in all of them. Nobody gets two places in one. */
  async moveEntrants(from: string, to: string, code: string | null = null): Promise<void> {
    const rows = await this.#query("SELECT data FROM tournaments WHERE data->'entrants' @> $1 AND ($2::text IS NULL OR code = $2)", [JSON.stringify([{ owner: from }]), code]);
    for (const row of rows) {
      const t = row.data as TournamentRecord;
      if (t.entrants.some((e) => e.owner === to)) continue;
      await this.save({ ...t, entrants: t.entrants.map((e) => (e.owner === from ? { ...e, owner: to } : e)) });
      for (const heat of t.rounds.at(-1) ?? []) if (heat.code) await this.#races.moveSeats(from, to, heat.code);
    }
  }

  /** Every tournament this owner takes or took part in. */
  async of(owner: string): Promise<TournamentRecord[]> {
    return (await this.#query("SELECT data FROM tournaments WHERE data->'entrants' @> $1", [JSON.stringify([{ owner }])])).map((row) => row.data as TournamentRecord);
  }

  /** Takes the name of a deleted account out of all tournaments, also where a tournament is named after it. */
  async forget(owner: string, account: number, name: string): Promise<void> {
    const rows = await this.#query("SELECT data FROM tournaments WHERE data->'entrants' @> $1 OR data->>'name' = $2 OR (status = 'lobby' AND data->'invites' IS NOT NULL)", [JSON.stringify([{ owner }]), cupOf(name)]);
    for (const row of rows) {
      const t = row.data as TournamentRecord;
      await this.save({
        ...t,
        ...(t.name === cupOf(name) && { name: cupOf(DELETED_NAME) }),
        entrants: t.entrants.map((e) => (e.owner === owner ? { ...e, owner: DELETED, name: DELETED_NAME } : e)),
        ...(t.invites && { invites: withoutInvites(t.invites, account, name) }),
      });
    }
    // Every race has a copy of the name.
    await this.#query("UPDATE races SET data = jsonb_set(data, '{tournament,name}', to_jsonb($2::text)) WHERE data->'tournament'->>'name' = $1", [cupOf(name), cupOf(DELETED_NAME)]);
  }

  /** Clears lobbies that never started. */
  async deleteLobbiesBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM tournaments WHERE status = 'lobby' AND updated_at < $1", [time]);
  }
}
