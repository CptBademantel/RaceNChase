import type { Database, Query } from './database.ts';
import { TRACK_TABLES, TrackTable } from './store/tracks.ts';
import { RACE_TABLES, RaceTable } from './store/races.ts';
import { TOURNAMENT_TABLES, TournamentTable } from './store/tournaments.ts';
import { ACCOUNT_TABLES, AccountTable } from './store/accounts.ts';
import { LOGIN_TABLES, LoginTable } from './store/logins.ts';
import { INVITE_TABLES, InviteTable } from './store/invites.ts';
import { RATING_TABLES, RatingTable } from './store/ratings.ts';
import { FRIEND_TABLES, FriendTable } from './store/friends.ts';
import { GARAGE_TABLES, GarageTable } from './store/garage.ts';
import { RUN_TABLES, RunTable } from './store/runs.ts';
import { CHAT_TABLES, ChatTable } from './store/chat.ts';
import { REPORT_TABLES, ReportTable } from './store/reports.ts';
import { bringUpToDate } from './store/steps.ts';
import { GuestTable } from './store/guests.ts';
import { IMPORT_TABLES, ImportTable } from './store/imports.ts';

// So that the rest of the server finds every saved thing here.
export type * from './store/tracks.ts';
export * from './store/races.ts';
export type * from './store/tournaments.ts';
export type * from './store/accounts.ts';
export type * from './store/invites.ts';
export type * from './store/garage.ts';
export type * from './store/runs.ts';

/** The tables of each feature. Those of accounts come before the ones that refer to them. */
const TABLES = [
  ...TRACK_TABLES,
  ...RACE_TABLES,
  ...TOURNAMENT_TABLES,
  ...ACCOUNT_TABLES,
  ...LOGIN_TABLES,
  ...INVITE_TABLES,
  ...RATING_TABLES,
  ...FRIEND_TABLES,
  ...GARAGE_TABLES,
  ...RUN_TABLES,
  ...CHAT_TABLES,
  ...REPORT_TABLES,
  ...IMPORT_TABLES,
];

/** Everything the server keeps, in PostgreSQL. Each feature has its own file in store/. */
export class Store {
  readonly #database: Database;
  readonly #query: Query;
  readonly tracks: TrackTable;
  readonly races: RaceTable;
  readonly tournaments: TournamentTable;
  readonly accounts: AccountTable;
  readonly logins: LoginTable;
  readonly invites: InviteTable;
  readonly ratings: RatingTable;
  readonly friends: FriendTable;
  readonly garage: GarageTable;
  readonly runs: RunTable;
  readonly chat: ChatTable;
  readonly reports: ReportTable;
  readonly imports: ImportTable;
  readonly guests: GuestTable;

  private constructor(database: Database, query: Query = database.query) {
    this.#database = database;
    this.#query = query;
    this.tracks = new TrackTable(query);
    this.races = new RaceTable(query);
    this.tournaments = new TournamentTable(query, this.races);
    this.accounts = new AccountTable(query);
    this.logins = new LoginTable(query);
    this.invites = new InviteTable(query);
    this.ratings = new RatingTable(query);
    this.friends = new FriendTable(query);
    this.garage = new GarageTable(query);
    this.runs = new RunTable(query);
    this.chat = new ChatTable(query);
    this.reports = new ReportTable(query);
    this.imports = new ImportTable(query);
    this.guests = new GuestTable(query);
  }

  /** Brings a database of any older version up to date. What is in it stays. */
  static async open(database: Database): Promise<Store> {
    await database.transaction((query) => bringUpToDate(query, TABLES));
    return new Store(database);
  }

  /** Does all of it or, when something fails half way, nothing. Use the store that is passed in. */
  together<T>(work: (inside: Store) => Promise<T>): Promise<T> {
    return this.#database.transaction((query) => work(new Store(this.#database, query)));
  }

  /** Races and tournaments share their codes, so one box on the start page opens both. */
  async isCodeTaken(code: string): Promise<boolean> {
    return (await this.#query('SELECT 1 FROM races WHERE code = $1 UNION ALL SELECT 1 FROM tournaments WHERE code = $1', [code])).length > 0;
  }
}
