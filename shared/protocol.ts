import type { AccountNews, AccountRequest, LoginRequest } from './protocol/accounts.ts';
import type { AdminNews, AdminRequest } from './protocol/admin.ts';
import type { ChatNews, ChatRequest } from './protocol/chat.ts';
import type { FriendRequest } from './protocol/friends.ts';
import type { GarageRequest } from './protocol/garage.ts';
import type { GarminNews, GarminRequest } from './protocol/garmin.ts';
import type { RaceSetupRequest } from './protocol/race-setup.ts';
import type { RaceNews, RaceRequest } from './protocol/races.ts';
import type { ReportNews, ReportRequest } from './protocol/reports.ts';
import type { RunNews, RunRequest } from './protocol/runs.ts';
import type { TournamentNews, TournamentRequest } from './protocol/tournaments.ts';
import type { TrackNews, TrackRequest } from './protocol/tracks.ts';
import type { WatchNews, WatchRequest } from './protocol/watching.ts';

/** Messages between the browser and the server. Both sides use these types. Each feature has its own file in protocol/. */

export * from './protocol/accounts.ts';
export * from './protocol/admin.ts';
export * from './protocol/chat.ts';
export * from './protocol/friends.ts';
export * from './protocol/garage.ts';
export * from './protocol/garmin.ts';
export * from './protocol/race-setup.ts';
export * from './protocol/races.ts';
export * from './protocol/reports.ts';
export * from './protocol/runs.ts';
export * from './protocol/tournaments.ts';
export * from './protocol/tracks.ts';
export * from './protocol/watching.ts';

export type ClientMessage =
  | LoginRequest
  | AccountRequest
  | AdminRequest
  | ChatRequest
  | FriendRequest
  | GarageRequest
  | GarminRequest
  | RaceRequest
  | RaceSetupRequest
  | ReportRequest
  | RunRequest
  | TournamentRequest
  | TrackRequest
  | WatchRequest;

export type ServerMessage =
  | AccountNews
  | AdminNews
  | ChatNews
  | GarminNews
  | RaceNews
  | ReportNews
  | RunNews
  | TournamentNews
  | TrackNews
  | WatchNews
  | { readonly type: 'error'; readonly message: string };

/** One kind of message from a browser, by its type. */
export type ClientMessageOf<T extends ClientMessage['type']> = Extract<ClientMessage, { readonly type: T }>;
