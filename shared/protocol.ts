import type { Accel } from './rules/race.ts';
import type { TrackDraft } from './rules/draft.ts';
import type { RatedMode, Rating } from './rules/rating.ts';
import type { Run } from './rules/run.ts';
import type { TimeMode } from './rules/time.ts';
import type { Heat, TournamentFormat } from './rules/tournament.ts';
import type { Track, ZoneKind } from './rules/track.ts';

/** Messages between the browser and the server. Both sides use these types. */

export const MAX_NAME_LENGTH = 16;
export const PIN_LENGTH = 6;
export const MAX_NOTE_LENGTH = 40;

export const AI_LEVELS = ['easy', 'medium', 'hard', 'perfect'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

/** The colors a car can have, in the order they are handed out. */
export const CAR_COLORS = ['blue', 'red', 'green', 'orange', 'purple', 'teal', 'pink', 'gray'] as const;
export type CarColor = (typeof CAR_COLORS)[number];

export type RaceStatus = 'lobby' | 'racing' | 'over';

/** Who may watch a race once it runs. The players always can. With 'friends' a friend of any player may. */
export const WATCH_MODES = ['everyone', 'friends', 'nobody'] as const;
export type WatchMode = (typeof WATCH_MODES)[number];

export interface SeatView {
  readonly name: string;
  /** Whether this device plays the seat. One device can play several. */
  readonly yours: boolean;
  readonly connected: boolean;
  /** The strength of a computer player, or null for a person. */
  readonly ai: AiLevel | null;
  readonly color: CarColor;
  /** Races won since the lobby, this one included once it is over. A draw counts for everyone in it. */
  readonly wins: number;
  /** The move this device has planned for its next turn. Always null for seats of other devices. */
  readonly premove: Accel | null;
  /** Whether another car got in the way of the planned move, so this turn has to be played by hand. */
  readonly premoveLost: boolean;
  /** Whether this player is out of a tournament race. The car rolls on by itself. */
  readonly out: boolean;
  /** Whether the player is logged in. Anyone else can type any name. */
  readonly account: boolean;
  /** The rating of the player's account in this time mode. Null for guests, AI cars and races without a limit. */
  readonly rating: Rating | null;
  /** What this race did to the rating, or null while it is running or when it is not rated. */
  readonly ratingChange: number | null;
}

export interface ClockView {
  /** Milliseconds left by seat, at the moment this was sent. Means nothing for AI cars, which have no clock. */
  readonly left: readonly number[];
  /** Whether the clock of the current car is ticking. It rests while an AI car is up or everyone is away. */
  readonly running: boolean;
  /** The seats that ran out of time on their latest move. */
  readonly expired: readonly number[];
}

/** A saved run that somebody can race against. */
export interface BestRunView {
  /** Who drove it. */
  readonly name: string;
  /** Whether it belongs to this device or its account. The others are those of friends. */
  readonly yours: boolean;
  readonly turns: number;
}

/** Whose best run to race against. A friend goes by the name of the account. */
export type Rival = 'nobody' | 'own' | { readonly friend: string };

export interface RaceView {
  readonly code: string;
  readonly status: RaceStatus;
  readonly track: Track;
  readonly laps: number;
  readonly time: TimeMode;
  /** Null without a time limit. */
  readonly clock: ClockView | null;
  /** 1 for the first race, one more with every rematch. */
  readonly raceNumber: number;
  /** Whether the result changes ratings. In a lobby it can still change with the cars that join. */
  readonly rated: boolean;
  /** Why a race that was meant to be rated is not, as a full sentence. */
  readonly unratedReason: string | null;
  readonly seats: readonly SeatView[];
  /** Whether this is one car on its own, with or without a ghost. */
  readonly solo: boolean;
  /** The starting point of the first car, as in the rules. */
  readonly firstStart: number;
  /** The saved run that is raced against. It is only shown and never in the way. */
  readonly ghost: { readonly name: string; readonly run: Run } | null;
  /** Cars that finished with a new best run, with the turns of the old one or null when it is the first. */
  readonly bests: readonly { readonly seat: number; readonly turns: number; readonly before: number | null }[];
  /** Every choice so far. The browser rebuilds the race from it with the shared rules. */
  readonly moves: readonly Accel[];
  /** Whether this device may start the race and call a rematch. */
  readonly youHost: boolean;
  /** The tournament this race belongs to. */
  readonly tournament: { readonly code: string; readonly name: string; readonly round: number } | null;
  /** While the race waits on the grid: milliseconds until it starts without the players who are missing. */
  readonly waiting: number | null;
  /** The winner, when everyone else is out. Such a race ends before anyone reaches the finish. */
  readonly walkover: readonly number[] | null;
  /** Whether this device made the last move, not counting AI cars, and can take it back. */
  readonly canUndo: boolean;
  readonly watch: WatchMode;
  /** How many devices without a seat are looking at the race. Always 0 before the start. */
  readonly watchers: number;
}

export interface TrackView {
  readonly track: Track;
  /** Whether this device drew the track and may change or delete it. */
  readonly yours: boolean;
}

export interface RaceSummary {
  readonly code: string;
  readonly status: RaceStatus;
  readonly trackName: string;
  readonly laps: number;
  readonly time: TimeMode;
  readonly players: readonly string[];
  readonly full: boolean;
  readonly yours: boolean;
  /** Whether one of its players has the running race on the screen right now, so there is something to watch. */
  readonly live: boolean;
}

/** `break` is the time between two rounds. */
export type TournamentStatus = 'lobby' | 'racing' | 'break' | 'over';

export interface EntrantView {
  readonly name: string;
  readonly yours: boolean;
  readonly connected: boolean;
  readonly ai: AiLevel | null;
  /** Whether the player is logged in. */
  readonly account: boolean;
  readonly color: CarColor;
  /** Quit, or was removed, after the start. */
  readonly left: boolean;
}

export interface HeatView extends Heat {
  /** The race, or null when a player goes through without one. */
  readonly code: string | null;
}

export interface TournamentView {
  readonly code: string;
  readonly name: string;
  readonly format: TournamentFormat;
  readonly status: TournamentStatus;
  readonly trackNames: readonly string[];
  /** The kinds of zones on its tracks. */
  readonly zones: readonly ZoneKind[];
  readonly laps: number;
  readonly time: TimeMode;
  /** Whether races between accounts count for their ratings. */
  readonly rated: boolean;
  readonly entrants: readonly EntrantView[];
  readonly rounds: readonly (readonly HeatView[])[];
  /** Milliseconds until the waiting races of this round start without the players who are missing. */
  readonly waiting: number | null;
  /** Whether this device may add AI cars, remove players and start the next round. */
  readonly youHost: boolean;
  /** Whether this device may start the next round, because it is the host or the host is away. */
  readonly canStart: boolean;
}

export interface TournamentSummary {
  readonly code: string;
  readonly name: string;
  readonly format: TournamentFormat;
  readonly status: TournamentStatus;
  readonly players: number;
  readonly full: boolean;
  readonly yours: boolean;
}

export type Ratings = Readonly<Record<RatedMode, Rating>>;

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

/** Everything about the account that a device is logged in to. */
export interface MeView {
  readonly name: string;
  readonly ratings: Ratings;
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

export interface AdminView {
  /** Links that still work. The links themselves are shown only once, when they are made. */
  readonly links: readonly {
    readonly id: number;
    /** `account` makes a new account, `pin` sets a new PIN for one. */
    readonly kind: LinkKind;
    /** Who it is for. */
    readonly note: string;
    /** In milliseconds since 1970. */
    readonly expiresAt: number;
  }[];
  readonly players: readonly { readonly name: string; readonly online: boolean; readonly admin: boolean; readonly blocked: boolean }[];
}

export type LinkKind = 'account' | 'pin';

export type ClientMessage =
  | { readonly type: 'hello'; readonly token: string }
  /** `zones` are the kinds to race with. The others are left off the track. */
  | { readonly type: 'create'; readonly trackId: string; readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly rated?: boolean; readonly names: readonly string[] }
  /** Asks for the best runs that this device can race against. */
  | { readonly type: 'bestRuns'; readonly trackId: string; readonly laps: number; readonly zones: readonly ZoneKind[] }
  /** Starts a race of one car, right away. */
  | { readonly type: 'solo'; readonly trackId: string; readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly name: string; readonly against: Rival }
  /** Starts a tournament with the player at this device in it. */
  | {
    readonly type: 'createTournament'; readonly name: string; readonly format: TournamentFormat; readonly trackIds: readonly string[];
    readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly rated: boolean; readonly player: string;
  }
  /** Opens a race or a tournament. `join`, `leave`, `addAi`, `invite` and `start` also work for both. */
  | { readonly type: 'open'; readonly code: string }
  /** The host takes a player or an AI car out of the tournament. */
  | { readonly type: 'removeEntrant'; readonly entrant: number }
  | { readonly type: 'close' }
  | { readonly type: 'join'; readonly code: string; readonly names: readonly string[] }
  | { readonly type: 'leave' }
  | { readonly type: 'addAi'; readonly level: AiLevel }
  | { readonly type: 'removeAi'; readonly seat: number }
  /** Changes the color of one of this device's cars, before the start. */
  | { readonly type: 'setColor'; readonly seat: number; readonly color: CarColor }
  /** Decides who may watch, before the start. */
  | { readonly type: 'setWatch'; readonly watch: WatchMode }
  | { readonly type: 'start' }
  /** `turn` is the number of moves the player had seen, so a late or doubled click is ignored. */
  | { readonly type: 'move'; readonly turn: number; readonly accel: Accel }
  /**
   * Plans the next move of this device's only car, or drops the plan with null. `step` is the number of
   * moves that car has made, so a plan that arrives after the turn it was meant for is ignored.
   */
  | { readonly type: 'premove'; readonly step: number; readonly accel: Accel | null }
  | { readonly type: 'undo'; readonly turn: number }
  | { readonly type: 'rematch' }
  /** Saves a drawn track. With an id it replaces that track, without one it adds a new track. */
  | { readonly type: 'saveTrack'; readonly id: string | null; readonly draft: TrackDraft }
  | { readonly type: 'deleteTrack'; readonly id: string }
  /** `link` is the secret from an invite link, which some servers ask for. */
  | { readonly type: 'register'; readonly name: string; readonly pin: string; readonly link?: string }
  /** Sets a new PIN with a link from an admin. */
  | { readonly type: 'usePinLink'; readonly link: string; readonly pin: string }
  | { readonly type: 'login'; readonly name: string; readonly pin: string }
  | { readonly type: 'logout' }
  | { readonly type: 'changePin'; readonly old: string; readonly pin: string }
  /** Asks somebody to be friends, or accepts their request. */
  | { readonly type: 'addFriend'; readonly name: string }
  /** Ends a friendship, or drops a request in either direction. */
  | { readonly type: 'removeFriend'; readonly name: string }
  /** Invites a friend to the lobby on this screen. */
  | { readonly type: 'invite'; readonly name: string }
  | { readonly type: 'declineInvite'; readonly code: string }
  /** The rest is only for admins. */
  | { readonly type: 'makeLink'; readonly note: string }
  | { readonly type: 'makePinLink'; readonly name: string }
  | { readonly type: 'cancelLink'; readonly id: number }
  | { readonly type: 'block'; readonly name: string; readonly blocked: boolean };

export type ServerMessage =
  /** This server wants a login first. Nothing else is sent until then. */
  | { readonly type: 'locked' }
  /** The answer to `makeLink` and `makePinLink`. */
  | { readonly type: 'link'; readonly kind: LinkKind; readonly link: string; readonly note: string; readonly expiresAt: number }
  | { readonly type: 'welcome'; readonly tracks: readonly TrackView[]; readonly me: MeView | null }
  /** Sent whenever something about the account or its friends changes. Null after logging out. */
  | { readonly type: 'me'; readonly me: MeView | null }
  | { readonly type: 'pinChanged' }
  | { readonly type: 'tracks'; readonly tracks: readonly TrackView[] }
  | { readonly type: 'trackSaved'; readonly id: string }
  | { readonly type: 'races'; readonly races: readonly RaceSummary[] }
  /** Answers a question for best runs, which it repeats. */
  | { readonly type: 'bestRuns'; readonly trackId: string; readonly laps: number; readonly zones: readonly ZoneKind[]; readonly runs: readonly BestRunView[] }
  | { readonly type: 'race'; readonly race: RaceView }
  | { readonly type: 'tournaments'; readonly tournaments: readonly TournamentSummary[] }
  | { readonly type: 'tournament'; readonly tournament: TournamentView }
  /** Somebody started or stopped watching. Nothing else about the race changed. */
  | { readonly type: 'watchers'; readonly code: string; readonly watchers: number }
  /** The race this device was looking at is no longer there. */
  | { readonly type: 'closed' }
  | { readonly type: 'error'; readonly message: string };
