import type { AiLevel, CarColor, RaceStatus, WatchMode } from '../../shared/protocol.ts';
import type { Build } from '../../shared/garage.ts';
import type { CarRules } from '../../shared/upgrades.ts';
import type { Accel, Traits } from '../../shared/rules/race.ts';
import type { Rating } from '../../shared/rules/rating.ts';
import type { Run } from '../../shared/rules/run.ts';
import type { TimeMode } from '../../shared/rules/time.ts';
import type { Track, ZoneKind } from '../../shared/rules/track.ts';
import { RULES_VERSION } from '../../shared/rules/version.ts';
import type { Query } from '../database.ts';

export interface Seat {
  readonly name: string;
  /**
   * Who plays this seat: the key of a guest or of an account, or null for an AI car. Never sent to other devices.
   * Older versions saved the secret of a guest's device here, see server/guests.ts.
   */
  readonly owner: string | null;
  /** Set when the seat is the account's own. Others at the same screen share the owner but play as guests. */
  readonly account?: number;
  readonly ai?: AiLevel;
  /** Missing in races saved before cars had a choice of color. */
  readonly color?: CarColor;
  /** Races won before the current one. */
  readonly wins?: number;
  /** The move planned for the next turn, and whether its player saw that it ends in a crash. */
  readonly premove?: { readonly accel: Accel; readonly crash: boolean };
  /** Set while a turn has to be played by hand because its planned move was blocked. */
  readonly premoveLost?: boolean;
  /** Only in tournaments: how many turns in a row this player has let the time run out. */
  readonly missed?: number;
  /** This player gave up, stayed away or dropped out of a tournament, and the car rolls on by itself. */
  readonly out?: boolean;
  /** The car and upgrades, where cars drive differently. Before the start only what was picked for this race alone. */
  readonly build?: Build;
  /** How that build drives, from the start on. A copy, so that other numbers for a car cannot change a race. */
  readonly traits?: Traits;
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
  /** The kinds of zones that the host chose, also those that the track does not have. Missing in races that have no lobby, and in older ones. */
  readonly zones?: readonly ZoneKind[];
  readonly laps: number;
  /** Missing when all cars drive the same. */
  readonly cars?: Exclude<CarRules, 'same'>;
  readonly seats: readonly Seat[];
  readonly moves: readonly Accel[];
  /** The version of the rules it is driven with. Missing in races from before these were counted, which are of version 1. */
  readonly rules?: number;
  /** How many rematches came before this race. */
  readonly rematches?: number;
  /** Missing in races saved before there were time limits. */
  readonly time?: TimeMode;
  /** Only in running races with a time limit. */
  readonly clock?: Clock;
  /** The tournament that this race belongs to. Such a race has no lobby, no undo and no rematch. */
  readonly tournament?: { readonly code: string; readonly name: string; readonly round: number };
  /** Set while a tournament race waits on the grid for its players. */
  readonly waiting?: boolean;
  /** Who is left when a race ends because everyone else is out, or the ones in front of the AI cars that are. Empty when nobody came. */
  readonly walkover?: readonly number[];
  /** Whether the race is meant to be rated. Final once the race has started. */
  readonly rated?: boolean;
  /** What a finished rated race did to the ratings, by seat. */
  readonly results?: readonly { readonly rating: Rating; readonly change: number }[];
  /** Friends invited to the lobby, and the name of who asked them. */
  readonly invites?: readonly { readonly account: number; readonly from: string; readonly declined?: boolean }[];
  /** Missing in races saved before this could be chosen, which everyone may watch. */
  readonly watch?: WatchMode;
  /** Set when one car drives alone. Such a race has no lobby. */
  readonly solo?: boolean;
  /** A copy of the run that is raced against. Without a friend it is the player's own. */
  readonly ghost?: { readonly name: string; readonly friend: boolean; readonly run: Run };
  /** The new best runs of a finished race. */
  readonly bests?: readonly { readonly seat: number; readonly turns: number; readonly before: number | null }[];
  /** What the finished race unlocked for whom. */
  readonly unlocks?: readonly { readonly seat: number; readonly names: readonly string[] }[];
  readonly updatedAt: number;
}

/** Lobby invites without those for a deleted account and without its name. */
export const withoutInvites = (invites: NonNullable<RaceRecord['invites']>, account: number, name: string): NonNullable<RaceRecord['invites']> =>
  invites.filter((i) => i.account !== account).map((i) => (i.from === name ? { ...i, from: DELETED_NAME } : i));

export const RACE_TABLES = [
  `CREATE TABLE IF NOT EXISTS races (
    code text PRIMARY KEY,
    status text NOT NULL,
    updated_at bigint NOT NULL,
    data jsonb NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS races_by_time ON races (updated_at)',
];

/** Stands in for the owner of what somebody left behind who has deleted their account. No device or account can equal it. */
export const DELETED = 'deleted';
export const DELETED_NAME = 'Deleted player';

/** Races driven with other rules would come out differently now, so nothing below finds them. A lobby has not been driven yet. */
const SAME_RULES = `(status = 'lobby' OR coalesce((data->>'rules')::integer, 1) = ${RULES_VERSION})`;

/** Every race, from its lobby to its result. */
export class RaceTable {
  readonly #query: Query;

  constructor(query: Query) {
    this.#query = query;
  }

  async save(race: RaceRecord): Promise<void> {
    await this.#query(
      'INSERT INTO races (code, status, updated_at, data) VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data = excluded.data',
      [race.code, race.status, race.updatedAt, JSON.stringify(race)],
    );
  }

  async find(code: string): Promise<RaceRecord | null> {
    const [row] = await this.#query(`SELECT data FROM races WHERE code = $1 AND ${SAME_RULES}`, [code]);
    return row ? (row.data as RaceRecord) : null;
  }

  /** Whether there is such a race, but driven with other rules. */
  async hasOtherRules(code: string): Promise<boolean> {
    return (await this.#query(`SELECT 1 FROM races WHERE code = $1 AND NOT ${SAME_RULES}`, [code])).length > 0;
  }

  /** Leaves out the races of tournaments, which are listed there, and finished races of one car, which would push everything else off the list. */
  async recent(limit: number): Promise<RaceRecord[]> {
    return (await this.#query(`SELECT data FROM races WHERE data->'tournament' IS NULL AND (status <> 'over' OR data->'solo' IS NULL) AND ${SAME_RULES} ORDER BY updated_at DESC LIMIT $1`, [limit])).map((row) => row.data as RaceRecord);
  }

  async delete(code: string): Promise<void> {
    await this.#query('DELETE FROM races WHERE code = $1', [code]);
  }

  /** Clears races of one car that nobody went on with. The best runs are saved on their own. */
  async deleteSoloBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM races WHERE data->'solo' IS NOT NULL AND updated_at < $1", [time]);
  }

  /** Clears races that nobody with an account was in. Those of tournaments are shown there. */
  async deleteGuestsBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM races WHERE updated_at < $1 AND data->'tournament' IS NULL AND NOT jsonb_path_exists(data, '$.seats[*] ? (exists(@.account) || @.owner starts with \"account:\")')", [time]);
  }

  /** Lobbies that an account has been asked into, the latest first. */
  async inviting(account: number): Promise<RaceRecord[]> {
    const rows = await this.#query("SELECT data FROM races WHERE status = 'lobby' AND data->'invites' @> $1 ORDER BY updated_at DESC", [JSON.stringify([{ account }])]);
    return rows.map((row) => row.data as RaceRecord);
  }

  /** Hands the seats of one owner to another, in one race or in all of them. */
  async moveSeats(from: string, to: string, code: string | null = null): Promise<void> {
    const rows = await this.#query("SELECT data FROM races WHERE data->'seats' @> $1 AND ($2::text IS NULL OR code = $2)", [JSON.stringify([{ owner: from }]), code]);
    for (const row of rows) {
      const race = row.data as RaceRecord;
      await this.save({ ...race, seats: race.seats.map((s) => (s.owner === from ? { ...s, owner: to } : s)) });
    }
  }

  async all(): Promise<RaceRecord[]> {
    return (await this.#query(`SELECT data FROM races WHERE ${SAME_RULES}`)).map((row) => row.data as RaceRecord);
  }

  /** The latest races this owner has not finished yet. */
  async unfinishedOf(owner: string): Promise<RaceRecord[]> {
    const rows = await this.#query(`SELECT data FROM races WHERE data->'seats' @> $1 AND status <> 'over' AND data->'tournament' IS NULL AND ${SAME_RULES} ORDER BY updated_at DESC LIMIT 20`, [JSON.stringify([{ owner }])]);
    return rows.map((row) => row.data as RaceRecord);
  }

  /** Every race this owner has a seat in. */
  async of(owner: string): Promise<RaceRecord[]> {
    const rows = await this.#query(`SELECT data FROM races WHERE data->'seats' @> $1 AND ${SAME_RULES}`, [JSON.stringify([{ owner }])]);
    return rows.map((row) => row.data as RaceRecord);
  }

  /** Takes the names of a deleted account out of all races. The races stay for the others who were in them. */
  async forget(owner: string, account: number, name: string): Promise<void> {
    const ghost = (race: RaceRecord): boolean => race.ghost?.friend === true && race.ghost.name === name;
    const rows = await this.#query(
      "SELECT data FROM races WHERE data->'seats' @> $1 OR data->'ghost'->>'name' = $2 OR (status = 'lobby' AND data->'invites' IS NOT NULL)",
      [JSON.stringify([{ owner }]), name],
    );
    for (const row of rows) {
      const race = row.data as RaceRecord;
      await this.save({
        ...race,
        seats: race.seats.map(({ account: own, ...s }) => (s.owner === owner ? { ...s, owner: DELETED, name: DELETED_NAME } : { ...s, ...(own !== undefined && { account: own }) })),
        ...(ghost(race) && { ghost: { ...race.ghost!, name: DELETED_NAME } }),
        ...(race.invites && { invites: withoutInvites(race.invites, account, name) }),
      });
    }
  }

  /** Clears lobbies that never started. */
  async deleteLobbiesBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM races WHERE status = 'lobby' AND updated_at < $1", [time]);
  }
}
