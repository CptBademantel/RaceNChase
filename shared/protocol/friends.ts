import type { TimeMode } from '../rules/time.ts';
import type { Ratings } from './accounts.ts';

export interface FriendView {
  readonly name: string;
  readonly online: boolean;
  /** The code of the race they are playing right now, if any. Null as well when you may not see it. */
  readonly race: string | null;
  /** Whether you would only watch that race, because it is running without you. */
  readonly watch: boolean;
  readonly ratings: Ratings;
}

export interface InviteView {
  readonly code: string;
  /** The friend who sent it. */
  readonly from: string;
  /** The name of the tournament, or null for a single race. */
  readonly tournament: string | null;
  /** Empty for a tournament. */
  readonly trackName: string;
  readonly laps: number;
  readonly time: TimeMode;
}

/** Messages from the browser. */
export type FriendRequest =
  /** Asks somebody to be friends, or accepts their request. */
  | { readonly type: 'addFriend'; readonly name: string }
  /** Ends a friendship, or drops a request in either direction. */
  | { readonly type: 'removeFriend'; readonly name: string }
  /** Invites a friend to the lobby on this screen. */
  | { readonly type: 'invite'; readonly name: string }
  | { readonly type: 'declineInvite'; readonly code: string };
