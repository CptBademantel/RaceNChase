import type { WebSocket } from 'ws';
import type { ClientMessage, ClientMessageOf, ServerMessage } from '../../shared/protocol.ts';
import type { Accounts } from '../accounts.ts';
import type { AiDriver, InTurn } from '../ai-driver.ts';
import type { Drawings } from '../drawings.ts';
import { UserError } from '../errors.ts';
import type { Guests } from '../guests.ts';
import type { Races } from '../races.ts';
import type { RaceRecord, Store } from '../store.ts';
import type { Tournaments } from '../tournaments.ts';
import type { Tracks } from '../tracks.ts';
import type { AccountScreens } from './accounts.ts';
import type { AdminScreens } from './admin.ts';
import type { ChatScreens } from './chat.ts';
import type { FriendScreens } from './friends.ts';
import type { GarminScreens } from './garmin.ts';
import type { GuestScreens } from './guests.ts';
import type { LeavingScreens } from './leaving.ts';
import type { ListScreens } from './lists.ts';
import type { Presence } from './presence.ts';
import type { RaceScreens } from './races.ts';
import type { SessionScreens } from './sessions.ts';
import type { TournamentScreens } from './tournaments.ts';
import type { TrackScreens } from './tracks.ts';
import type { WatchScreens } from './watching.ts';

export interface Client {
  readonly socket: WebSocket;
  /** Where it connects from, or null when that is not known. */
  readonly address: string | null;
  /** The secret of the browser, which stays the same whoever is logged in. */
  device: string | null;
  /** The secret of its login, if any. */
  session: string | null;
  /** Who owns the seats and tracks of this browser: the account it is logged in to, or else a guest. Null until it says hello, and on a server that wants a login until then. */
  token: string | null;
  /** The race or tournament on this device's screen, if any. */
  code: string | null;
  /** The tournament that `code` is or belongs to, if any. */
  tournament: string | null;
  /** What an admin looks for in the list of players. */
  playerSearch: string;
  /** Unfinished races of its own from when it came to the start page. */
  olderRaces: readonly RaceRecord[];
  /** The lists that it has. */
  toldLists: string;
  alive: boolean;
  /** What it was last told about its account, so it only hears about changes. */
  toldMe: string;
}

/** What every part of the live connection works with. */
export interface LiveBase {
  readonly clients: ReadonlySet<Client>;
  readonly send: (client: Client, message: ServerMessage) => void;
  /** Tells somebody what went wrong. Anything that is not their own mistake also goes to the log. */
  readonly sendError: (client: Client, error: unknown) => void;
  readonly isConnected: (token: string) => boolean;
  /** Everything that reads or changes races waits here for its turn. */
  readonly inTurn: InTurn;
  readonly report: (error: unknown) => void;
  readonly ai: AiDriver;
  readonly races: Races;
  readonly tournaments: Tournaments;
  readonly tracks: Tracks;
  readonly drawings: Drawings;
  readonly accounts: Accounts;
  readonly guests: Guests;
  /** When to change what older versions saved for guests, in milliseconds from the start. */
  readonly guestIdsAfter: number;
  readonly store: Store;
  /** How long a player who has left a race can take to come back, in milliseconds. */
  readonly comeBackTime: number;
}

/** What the features do for each other. */
export interface LiveParts extends
  AccountScreens, AdminScreens, ChatScreens, FriendScreens, GarminScreens, GuestScreens, LeavingScreens, ListScreens, Presence, RaceScreens, SessionScreens, TournamentScreens, TrackScreens, WatchScreens {}

/**
 * The live connection as each feature sees it. While the parts are being made, only what is in
 * `LiveBase` is there. The rest can be used once a browser has connected.
 */
export interface Live extends LiveBase, LiveParts {}

/** Somebody who may not be logged in, although the server may want that. */
export interface Guest {
  readonly client: Client;
  readonly device: string;
  readonly account: number | null;
}

/** Somebody who is let in. */
export interface Visitor extends Guest {
  /** Like the token of a client. */
  readonly token: string;
}

/** What to do for each of these messages. */
export type Handlers<T extends ClientMessage['type'], By extends Guest = Visitor> = {
  readonly [K in T]: (message: ClientMessageOf<K>, by: By) => Promise<void> | void;
};

/** The same for messages that are about the race or tournament on the screen, which has this code. */
export type ScreenHandlers<T extends ClientMessage['type']> = {
  readonly [K in T]: (message: ClientMessageOf<K>, by: Visitor, code: string) => Promise<void> | void;
};

/** `why` tells a guest what an account is needed for. */
export function requireAccount({ account }: Guest, why = 'Log in first.'): number {
  if (account === null) throw new UserError(why);
  return account;
}
