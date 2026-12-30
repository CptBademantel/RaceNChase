import type { Accel } from './rules/race.ts';
import type { TrackDraft } from './rules/draft.ts';
import type { TimeMode } from './rules/time.ts';
import type { Track, ZoneKind } from './rules/track.ts';

/** Messages between the browser and the server. Both sides use these types. */

export const MAX_NAME_LENGTH = 16;

export const AI_LEVELS = ['easy', 'medium', 'hard', 'perfect'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

/** The colors a car can have, in the order they are handed out. */
export const CAR_COLORS = ['blue', 'red', 'green', 'orange', 'purple', 'teal', 'pink', 'gray'] as const;
export type CarColor = (typeof CAR_COLORS)[number];

export type RaceStatus = 'lobby' | 'racing' | 'over';

/** Who may watch a race once it runs. The players always can. */
export const WATCH_MODES = ['everyone', 'nobody'] as const;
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
}

export interface ClockView {
  /** Milliseconds left by seat, at the moment this was sent. Means nothing for AI cars, which have no clock. */
  readonly left: readonly number[];
  /** Whether the clock of the current car is ticking. It rests while an AI car is up or everyone is away. */
  readonly running: boolean;
  /** The seats that ran out of time on their latest move. */
  readonly expired: readonly number[];
}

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
  readonly seats: readonly SeatView[];
  /** Every choice so far. The browser rebuilds the race from it with the shared rules. */
  readonly moves: readonly Accel[];
  /** Whether this device may start the race and call a rematch. */
  readonly youHost: boolean;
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

export type ClientMessage =
  | { readonly type: 'hello'; readonly token: string }
  /** `zones` are the kinds to race with. The others are left off the track. */
  | { readonly type: 'create'; readonly trackId: string; readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly names: readonly string[] }
  | { readonly type: 'open'; readonly code: string }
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
  | { readonly type: 'deleteTrack'; readonly id: string };

export type ServerMessage =
  | { readonly type: 'welcome'; readonly tracks: readonly TrackView[] }
  | { readonly type: 'tracks'; readonly tracks: readonly TrackView[] }
  | { readonly type: 'trackSaved'; readonly id: string }
  | { readonly type: 'races'; readonly races: readonly RaceSummary[] }
  | { readonly type: 'race'; readonly race: RaceView }
  /** Somebody started or stopped watching. Nothing else about the race changed. */
  | { readonly type: 'watchers'; readonly code: string; readonly watchers: number }
  /** The race this device was looking at is no longer there. */
  | { readonly type: 'closed' }
  | { readonly type: 'error'; readonly message: string };
