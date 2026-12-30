import type { AiLevel, CarColor, RaceStatus, Ratings, TournamentStatus, WatchMode } from '../shared/protocol.ts';
import type { Accel } from '../shared/rules/race.ts';
import { NEW_RATING, RATED_MODES, type RatedMode, type Rating } from '../shared/rules/rating.ts';
import type { Run, RunResult } from '../shared/rules/run.ts';
import type { TimeMode } from '../shared/rules/time.ts';
import type { Heat, TournamentFormat } from '../shared/rules/tournament.ts';
import type { Track } from '../shared/rules/track.ts';
import type { Database, Query, Row } from './database.ts';

export interface Seat {
  readonly name: string;
  /**
   * Who plays this seat: the secret token of a device, the key of an account, or null for an AI car.
   * Never sent to other devices.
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
  /** Only in tournaments: this player is out of the race, and the car rolls on by itself. */
  readonly out?: boolean;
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
  /** The tournament that this race belongs to. Such a race has no lobby, no undo and no rematch. */
  readonly tournament?: { readonly code: string; readonly name: string; readonly round: number };
  /** Set while a tournament race waits on the grid for its players. */
  readonly waiting?: boolean;
  /** Who is left when a race ends because everyone else is out. Empty when nobody came. */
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
  readonly updatedAt: number;
}

/** The best run of one owner on one course, which is a track with its zones and a number of laps. */
export interface RunRecord extends RunResult {
  /** Like the owner of a seat. */
  readonly owner: string;
  /** Who drove it. People without an account can share a device. */
  readonly name: string;
  readonly run: Run;
}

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

export interface TrackRecord {
  readonly track: Track;
  /** The token of the device or the key of the account that drew it, or null for a track that comes with the game. */
  readonly owner: string | null;
}

export interface AccountRecord {
  readonly id: number;
  readonly name: string;
  /** Salt and hash, never the PIN itself. */
  readonly pin: string;
  /** Wrong PINs since the last right one. */
  readonly failures: number;
  /** In milliseconds since 1970, or 0. */
  readonly lockedUntil: number;
  /** May invite people and block accounts. */
  readonly admin: boolean;
  /** Takes no login any more. */
  readonly blocked: boolean;
}

/** A link that works once: it makes a new account or, when it names one, sets a new PIN for that account. */
export interface InviteRecord {
  readonly id: number;
  /** Who it is for, in the words of the person who made it. */
  readonly note: string;
  /** Whether the new account can invite others itself. */
  readonly admin: boolean;
  readonly account: number | null;
  /** In milliseconds since 1970. */
  readonly expiresAt: number;
}

/** Wrong PINs in a row, and until when no further one is taken. */
export interface Failures {
  readonly failures: number;
  readonly lockedUntil: number;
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
  `CREATE TABLE IF NOT EXISTS tournaments (
    code text PRIMARY KEY,
    status text NOT NULL,
    updated_at bigint NOT NULL,
    data jsonb NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS tournaments_by_time ON tournaments (updated_at)',
  `CREATE TABLE IF NOT EXISTS accounts (
    id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name text NOT NULL,
    name_key text NOT NULL UNIQUE,
    pin text NOT NULL,
    failures integer NOT NULL DEFAULT 0,
    locked_until bigint NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS logins (
    device text PRIMARY KEY,
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE
  )`,
  'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS admin boolean NOT NULL DEFAULT false',
  'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blocked boolean NOT NULL DEFAULT false',
  // Devices that have been logged in to an account before. They count their own wrong PINs.
  `CREATE TABLE IF NOT EXISTS known_devices (
    device text NOT NULL,
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    failures integer NOT NULL DEFAULT 0,
    locked_until bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (device, account)
  )`,
  // Holds only a hash of the secret in the link, so a copy of the database lets nobody in.
  `CREATE TABLE IF NOT EXISTS invites (
    id integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    secret text NOT NULL UNIQUE,
    note text NOT NULL,
    admin boolean NOT NULL DEFAULT false,
    account integer REFERENCES accounts ON DELETE CASCADE,
    expires_at bigint NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ratings (
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    mode text NOT NULL,
    value integer NOT NULL,
    races integer NOT NULL,
    PRIMARY KEY (account, mode)
  )`,
  // One row says that an account wants a friend. Two people are friends when there is a row each way.
  `CREATE TABLE IF NOT EXISTS friends (
    account integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    friend integer NOT NULL REFERENCES accounts ON DELETE CASCADE,
    PRIMARY KEY (account, friend)
  )`,
  `CREATE TABLE IF NOT EXISTS runs (
    owner text NOT NULL,
    course text NOT NULL,
    name text NOT NULL,
    turns integer NOT NULL,
    past integer NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY (owner, course)
  )`,
  // Remembers which older ways of saving have been carried over.
  'CREATE TABLE IF NOT EXISTS imports (source text PRIMARY KEY)',
];

const toTrack = (row: Row): TrackRecord => ({ track: row.data as Track, owner: row.owner === null ? null : String(row.owner) });

const toAccount = (row: Row): AccountRecord => ({
  id: Number(row.id),
  name: String(row.name),
  pin: String(row.pin),
  failures: Number(row.failures),
  lockedUntil: Number(row.locked_until),
  admin: row.admin === true,
  blocked: row.blocked === true,
});

const toInvite = (row: Row): InviteRecord => ({
  id: Number(row.id),
  note: String(row.note),
  admin: row.admin === true,
  account: row.account === null ? null : Number(row.account),
  expiresAt: Number(row.expires_at),
});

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

  /** Leaves out the races of tournaments, which are listed there, and finished races of one car, which would push everything else off the list. */
  async recentRaces(limit: number): Promise<RaceRecord[]> {
    return (await this.#query("SELECT data FROM races WHERE data->'tournament' IS NULL AND (status <> 'over' OR data->'solo' IS NULL) ORDER BY updated_at DESC LIMIT $1", [limit])).map((row) => row.data as RaceRecord);
  }

  async deleteRace(code: string): Promise<void> {
    await this.#query('DELETE FROM races WHERE code = $1', [code]);
  }

  async saveTournament(tournament: TournamentRecord): Promise<void> {
    await this.#query(
      'INSERT INTO tournaments (code, status, updated_at, data) VALUES ($1, $2, $3, $4) ON CONFLICT (code) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, data = excluded.data',
      [tournament.code, tournament.status, tournament.updatedAt, JSON.stringify(tournament)],
    );
  }

  async tournament(code: string): Promise<TournamentRecord | null> {
    const [row] = await this.#query('SELECT data FROM tournaments WHERE code = $1', [code]);
    return row ? (row.data as TournamentRecord) : null;
  }

  async recentTournaments(limit: number): Promise<TournamentRecord[]> {
    return (await this.#query('SELECT data FROM tournaments ORDER BY updated_at DESC LIMIT $1', [limit])).map((row) => row.data as TournamentRecord);
  }

  async deleteTournament(code: string): Promise<void> {
    await this.#query('DELETE FROM tournaments WHERE code = $1', [code]);
  }

  /** Races and tournaments share their codes, so one box on the start page opens both. */
  async isCodeTaken(code: string): Promise<boolean> {
    return (await this.#query('SELECT 1 FROM races WHERE code = $1 UNION ALL SELECT 1 FROM tournaments WHERE code = $1', [code])).length > 0;
  }

  /** Clears lobbies that never started. */
  async deleteLobbiesBefore(time: number): Promise<void> {
    for (const table of ['races', 'tournaments']) await this.#query(`DELETE FROM ${table} WHERE status = 'lobby' AND updated_at < $1`, [time]);
  }

  /** Clears races of one car that nobody went on with. The best runs are saved on their own. */
  async deleteSoloRacesBefore(time: number): Promise<void> {
    await this.#query("DELETE FROM races WHERE data->'solo' IS NOT NULL AND updated_at < $1", [time]);
  }

  /** Lobbies that an account has been asked into, the latest first. */
  async lobbiesInviting(account: number): Promise<RaceRecord[]> {
    const rows = await this.#query("SELECT data FROM races WHERE status = 'lobby' AND data->'invites' @> $1 ORDER BY updated_at DESC", [JSON.stringify([{ account }])]);
    return rows.map((row) => row.data as RaceRecord);
  }

  async tournamentsInviting(account: number): Promise<TournamentRecord[]> {
    const rows = await this.#query("SELECT data FROM tournaments WHERE status = 'lobby' AND data->'invites' @> $1 ORDER BY updated_at DESC", [JSON.stringify([{ account }])]);
    return rows.map((row) => row.data as TournamentRecord);
  }

  /** Hands the seats of one owner to another, in one race or in all of them. */
  async moveSeats(from: string, to: string, code: string | null = null): Promise<void> {
    const rows = await this.#query("SELECT data FROM races WHERE data->'seats' @> $1 AND ($2::text IS NULL OR code = $2)", [JSON.stringify([{ owner: from }]), code]);
    for (const row of rows) {
      const race = row.data as RaceRecord;
      await this.saveRace({ ...race, seats: race.seats.map((s) => (s.owner === from ? { ...s, owner: to } : s)) });
    }
  }

  /** Hands the places of one owner to another, in one tournament or in all of them. Nobody gets two places in one. */
  async moveTournaments(from: string, to: string, code: string | null = null): Promise<void> {
    const rows = await this.#query("SELECT data FROM tournaments WHERE data->'entrants' @> $1 AND ($2::text IS NULL OR code = $2)", [JSON.stringify([{ owner: from }]), code]);
    for (const row of rows) {
      const t = row.data as TournamentRecord;
      if (t.entrants.some((e) => e.owner === to)) continue;
      await this.saveTournament({ ...t, entrants: t.entrants.map((e) => (e.owner === from ? { ...e, owner: to } : e)) });
      for (const heat of t.rounds.at(-1) ?? []) if (heat.code) await this.moveSeats(from, to, heat.code);
    }
  }

  async moveTracks(from: string, to: string): Promise<void> {
    await this.#query('UPDATE tracks SET owner = $2 WHERE owner = $1', [from, to]);
  }

  async runs(owners: readonly string[], course: string): Promise<RunRecord[]> {
    const rows = await this.#query('SELECT * FROM runs WHERE course = $1 AND owner = ANY($2)', [course, [...owners]]);
    return rows.map((row) => ({ owner: String(row.owner), name: String(row.name), turns: Number(row.turns), past: Number(row.past), run: row.data as Run }));
  }

  /** Replaces the owner's run on this course. */
  async saveRun({ owner, name, turns, past, run }: RunRecord, course: string): Promise<void> {
    await this.#query(
      'INSERT INTO runs (owner, course, name, turns, past, data) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (owner, course) DO UPDATE SET name = excluded.name, turns = excluded.turns, past = excluded.past, data = excluded.data',
      [owner, course, name, turns, past, JSON.stringify(run)],
    );
  }

  /** Hands the best runs of a device to a new account, under its name. */
  async moveRuns(from: string, to: string, name: string): Promise<void> {
    await this.#query('UPDATE runs SET owner = $2, name = $3 WHERE owner = $1', [from, to, name]);
  }

  async addAccount(name: string, nameKey: string, pin: string, admin = false): Promise<AccountRecord> {
    return toAccount((await this.#query('INSERT INTO accounts (name, name_key, pin, admin) VALUES ($1, $2, $3, $4) RETURNING *', [name, nameKey, pin, admin]))[0]!);
  }

  async accounts(): Promise<AccountRecord[]> {
    return (await this.#query('SELECT * FROM accounts ORDER BY name_key')).map(toAccount);
  }

  async setAdmin(id: number): Promise<void> {
    await this.#query('UPDATE accounts SET admin = true WHERE id = $1', [id]);
  }

  async setBlocked(id: number, blocked: boolean): Promise<void> {
    await this.#query('UPDATE accounts SET blocked = $2 WHERE id = $1', [id, blocked]);
  }

  async addInvite(secret: string, { note, admin, account, expiresAt }: Omit<InviteRecord, 'id'>): Promise<void> {
    await this.#query('INSERT INTO invites (secret, note, admin, account, expires_at) VALUES ($1, $2, $3, $4, $5)', [secret, note, admin, account, expiresAt]);
  }

  /** Invites that still work, the newest first. */
  async invites(now: number): Promise<InviteRecord[]> {
    return (await this.#query('SELECT * FROM invites WHERE expires_at > $1 ORDER BY id DESC', [now])).map(toInvite);
  }

  async invite(secret: string, now: number): Promise<InviteRecord | null> {
    const [row] = await this.#query('SELECT * FROM invites WHERE secret = $1 AND expires_at > $2', [secret, now]);
    return row ? toInvite(row) : null;
  }

  /** Returns false when it was already gone. */
  async deleteInvite(id: number): Promise<boolean> {
    return (await this.#query('DELETE FROM invites WHERE id = $1 RETURNING id', [id])).length > 0;
  }

  async deleteInvitesFor(account: number): Promise<void> {
    await this.#query('DELETE FROM invites WHERE account = $1', [account]);
  }

  async deleteInvitesBefore(time: number): Promise<void> {
    await this.#query('DELETE FROM invites WHERE expires_at <= $1', [time]);
  }

  account(id: number): Promise<AccountRecord | null> {
    return this.#account('SELECT * FROM accounts WHERE id = $1', id);
  }

  accountByName(nameKey: string): Promise<AccountRecord | null> {
    return this.#account('SELECT * FROM accounts WHERE name_key = $1', nameKey);
  }

  accountOfDevice(device: string): Promise<AccountRecord | null> {
    return this.#account('SELECT accounts.* FROM logins JOIN accounts ON id = account WHERE device = $1', device);
  }

  async #account(query: string, value: string | number): Promise<AccountRecord | null> {
    const [row] = await this.#query(query, [value]);
    return row ? toAccount(row) : null;
  }

  async countAccounts(): Promise<number> {
    return Number((await this.#query('SELECT count(*) AS n FROM accounts'))[0]!.n);
  }

  /** Also forgets wrong tries at the old PIN. */
  async setPin(id: number, pin: string): Promise<void> {
    await this.#query('UPDATE accounts SET pin = $2, failures = 0, locked_until = 0 WHERE id = $1', [id, pin]);
  }

  async setFailures(id: number, { failures, lockedUntil }: Failures): Promise<void> {
    await this.#query('UPDATE accounts SET failures = $2, locked_until = $3 WHERE id = $1', [id, failures, lockedUntil]);
  }

  async logIn(device: string, account: number): Promise<void> {
    await this.#query('INSERT INTO logins (device, account) VALUES ($1, $2) ON CONFLICT (device) DO UPDATE SET account = excluded.account', [device, account]);
    await this.#query('INSERT INTO known_devices (device, account) VALUES ($1, $2) ON CONFLICT (device, account) DO UPDATE SET failures = 0, locked_until = 0', [device, account]);
  }

  /** The wrong PINs of a device that has been logged in to the account before, or null for any other device. */
  async knownDevice(device: string, account: number): Promise<Failures | null> {
    const [row] = await this.#query('SELECT failures, locked_until FROM known_devices WHERE device = $1 AND account = $2', [device, account]);
    return row ? { failures: Number(row.failures), lockedUntil: Number(row.locked_until) } : null;
  }

  async setDeviceFailures(device: string, account: number, { failures, lockedUntil }: Failures): Promise<void> {
    await this.#query('UPDATE known_devices SET failures = $3, locked_until = $4 WHERE device = $1 AND account = $2', [device, account, failures, lockedUntil]);
  }

  async logOut(device: string): Promise<void> {
    await this.#query('DELETE FROM logins WHERE device = $1', [device]);
  }

  /** Logs out every device of an account and forgets that they have been logged in. */
  async logOutAccount(account: number): Promise<void> {
    await this.#query('DELETE FROM logins WHERE account = $1', [account]);
    await this.#query('DELETE FROM known_devices WHERE account = $1', [account]);
  }

  /** The ratings of each account, in the order asked for. Somebody without rated races gets the rating to start with. */
  async ratings(accounts: readonly number[]): Promise<Ratings[]> {
    const rows = accounts.length === 0 ? [] : await this.#query('SELECT account, mode, value, races FROM ratings WHERE account = ANY($1)', [[...accounts]]);
    return accounts.map((account) => {
      const of = (mode: RatedMode): Rating => {
        const row = rows.find((r) => r.account === account && r.mode === mode);
        return row ? { value: Number(row.value), races: Number(row.races) } : NEW_RATING;
      };
      return Object.fromEntries(RATED_MODES.map((mode) => [mode, of(mode)])) as Record<RatedMode, Rating>;
    });
  }

  async saveRating(account: number, mode: RatedMode, { value, races }: Rating): Promise<void> {
    await this.#query(
      'INSERT INTO ratings (account, mode, value, races) VALUES ($1, $2, $3, $4) ON CONFLICT (account, mode) DO UPDATE SET value = excluded.value, races = excluded.races',
      [account, mode, value, races],
    );
  }

  async addFriend(account: number, friend: number): Promise<void> {
    await this.#query('INSERT INTO friends (account, friend) VALUES ($1, $2) ON CONFLICT DO NOTHING', [account, friend]);
  }

  /** Removes the wish on both sides. */
  async removeFriend(account: number, friend: number): Promise<void> {
    await this.#query('DELETE FROM friends WHERE (account = $1 AND friend = $2) OR (account = $2 AND friend = $1)', [account, friend]);
  }

  async friendsAddedBy(account: number): Promise<AccountRecord[]> {
    return (await this.#query('SELECT accounts.* FROM friends JOIN accounts ON id = friend WHERE account = $1 ORDER BY name_key', [account])).map(toAccount);
  }

  async friendsWhoAdded(friend: number): Promise<AccountRecord[]> {
    return (await this.#query('SELECT accounts.* FROM friends JOIN accounts ON id = account WHERE friend = $1 ORDER BY name_key', [friend])).map(toAccount);
  }
}
