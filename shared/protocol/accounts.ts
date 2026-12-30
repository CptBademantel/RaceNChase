import type { RatedMode, Rating } from '../rules/rating.ts';
import type { ZoneKind } from '../rules/track.ts';
import type { AdminView } from './admin.ts';
import type { FriendView, InviteView } from './friends.ts';
import type { GarageView } from './garage.ts';
import type { TrackView } from './tracks.ts';

export const MAX_NAME_LENGTH = 16;
export const PIN_LENGTH = 6;
export const MAX_NOTE_LENGTH = 40;

export type Ratings = Readonly<Record<RatedMode, Rating>>;

/** How loud something is, from 0 to 100. Muting it keeps the volume for later. */
export interface Level {
  readonly volume: number;
  readonly on: boolean;
}

export interface Sound {
  readonly effects: Level;
  readonly music: Level;
}

/** What an account brings along to every device. Null for what it has never chosen. */
export interface Settings {
  readonly theme: string | null;
  /** The kinds of zones it last wanted to race with. */
  readonly zones: readonly ZoneKind[] | null;
  readonly sound: Sound | null;
}

/** New settings. What is left out stays as it is. */
export interface NewSettings {
  theme?: string;
  zones?: readonly ZoneKind[];
  sound?: Sound;
}

/** Everything about the account that a device is logged in to. */
export interface MeView {
  readonly name: string;
  readonly settings: Settings;
  readonly ratings: Ratings;
  readonly garage: GarageView;
  readonly friends: readonly FriendView[];
  /** Names of people who want to be friends. */
  readonly asking: readonly string[];
  /** Names of people who have not answered yet. */
  readonly asked: readonly string[];
  readonly invites: readonly InviteView[];
  /** Who has been invited to the lobby on this screen. */
  readonly invited: readonly { readonly name: string; readonly declined: boolean }[];
  /** Only for admins. */
  readonly admin: AdminView | null;
}

/** All that a browser can ask for on a server that wants a login first. */
export type LoginRequest =
  /** `token` is what the browser made up for itself as a guest, and `session` what it got from the server at its last login. */
  | { readonly type: 'hello'; readonly token: string; readonly session?: string }
  /** `link` is the secret from an invite link, which some servers ask for. */
  | { readonly type: 'register'; readonly name: string; readonly pin: string; readonly link?: string }
  | { readonly type: 'login'; readonly name: string; readonly pin: string }
  /** Sets a new PIN with a link from an admin. */
  | { readonly type: 'usePinLink'; readonly link: string; readonly pin: string };

/** What a browser can ask for once it is in. */
export type AccountRequest =
  | { readonly type: 'logout' }
  | { readonly type: 'changePin'; readonly old: string; readonly pin: string }
  | ({ readonly type: 'saveSettings' } & Readonly<NewSettings>)
  | { readonly type: 'deleteAccount'; readonly pin: string };

/** Messages from the server. */
export type AccountNews =
  /** This server wants a login first. Nothing else is sent until then. */
  | { readonly type: 'locked' }
  /** The secret of a new login. The browser keeps it and sends it with every hello. */
  | { readonly type: 'session'; readonly token: string }
  | { readonly type: 'welcome'; readonly tracks: readonly TrackView[]; readonly me: MeView | null }
  /** Sent whenever something about the account or its friends changes. Null after logging out. */
  | { readonly type: 'me'; readonly me: MeView | null }
  | { readonly type: 'settingsSaved' }
  | { readonly type: 'pinChanged' };
