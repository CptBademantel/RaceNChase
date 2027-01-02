import type { Build, Look } from '../garage.ts';
import type { Accel, Traits } from '../rules/race.ts';
import type { Rating } from '../rules/rating.ts';
import type { Run } from '../rules/run.ts';
import type { TimeMode } from '../rules/time.ts';
import type { Track, ZoneKind } from '../rules/track.ts';
import type { CarRules } from '../upgrades.ts';
import type { WatchMode } from './watching.ts';

export const AI_LEVELS = ['easy', 'medium', 'hard', 'perfect'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];

/** The colors a car can have, in the order they are handed out. */
export const CAR_COLORS = ['blue', 'red', 'green', 'orange', 'purple', 'teal', 'pink', 'gray'] as const;
export type CarColor = (typeof CAR_COLORS)[number];

export type RaceStatus = 'lobby' | 'racing' | 'over';

export interface SeatView {
  readonly name: string;
  /** Whether this device plays the seat. One device can play several. */
  readonly yours: boolean;
  readonly connected: boolean;
  /** The strength of a computer player, or null for a person. */
  readonly ai: AiLevel | null;
  readonly color: CarColor;
  /** The car and trail that the player's account has chosen. Everyone else drives the plain ones. */
  readonly look: Look;
  /** The car and upgrades it drives with, or null in a race where all cars drive the same. Final once the race has started. */
  readonly build: Build | null;
  /** How that build drives in this race. Null before the start, and where all cars drive the same. */
  readonly traits: Traits | null;
  /** Races won since the lobby, this one included once it is over. A draw counts for everyone in it. */
  readonly wins: number;
  /** The move this device has planned for its next turn. Always null for seats of other devices. */
  readonly premove: Accel | null;
  /** Whether another car got in the way of the planned move, so this turn has to be played by hand. */
  readonly premoveLost: boolean;
  /** Whether this player gave up, stayed away or dropped out of a tournament. The car rolls on by itself. */
  readonly out: boolean;
  /** Milliseconds until a player who has left the race is out, or null while they are not missing. */
  readonly outIn: number | null;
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

export interface RaceView {
  readonly code: string;
  readonly status: RaceStatus;
  readonly track: Track;
  /** The kinds of zones to race with, also those that this track does not have. */
  readonly zones: readonly ZoneKind[];
  readonly laps: number;
  readonly cars: CarRules;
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
  /** The names of the cars and trails that players have unlocked with this race. */
  readonly unlocks: readonly { readonly seat: number; readonly names: readonly string[] }[];
  /** Every choice so far. The browser rebuilds the race from it with the shared rules. */
  readonly moves: readonly Accel[];
  /** The version of the rules on the server. A page that is still open from before an update may have older ones. */
  readonly rules: number;
  /** Whether this device may start the race and call a rematch. */
  readonly youHost: boolean;
  /** The tournament this race belongs to. */
  readonly tournament: { readonly code: string; readonly name: string; readonly round: number } | null;
  /** While the race waits on the grid: milliseconds until it starts without the players who are missing. */
  readonly waiting: number | null;
  /** The winner, when everyone else is out, or the AI cars in front when no person is left. Such a race ends before anyone reaches the finish. */
  readonly walkover: readonly number[] | null;
  /** Whether this device made the last move, not counting AI cars, and can take it back. */
  readonly canUndo: boolean;
  readonly watch: WatchMode;
  /** How many devices without a seat are looking at the race. Always 0 before the start. */
  readonly watchers: number;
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

/** Messages from the browser. Many of these also work for a tournament. */
export type RaceRequest =
  /** `zones` are the kinds to race with. The others are left off the track. Without `cars` they all drive the same, as they do in every rated race. */
  | { readonly type: 'create'; readonly trackId: string; readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly rated?: boolean; readonly cars?: CarRules; readonly names: readonly string[] }
  /** Opens a race or a tournament. `join`, `leave`, `addAi`, `invite` and `start` also work for both. */
  | { readonly type: 'open'; readonly code: string; readonly visit?: number }
  /** Nothing is on the screen any more. The browser counts how often it goes to another page with `visit`. */
  | { readonly type: 'close'; readonly visit?: number }
  | { readonly type: 'join'; readonly code: string; readonly names: readonly string[] }
  | { readonly type: 'leave' }
  | { readonly type: 'addAi'; readonly level: AiLevel }
  | { readonly type: 'removeAi'; readonly seat: number }
  /** Changes the color of one of this device's cars, before the start. */
  | { readonly type: 'setColor'; readonly seat: number; readonly color: CarColor }
  | { readonly type: 'start' }
  /** `turn` is the number of moves the player had seen, so a late or doubled click is ignored. */
  | { readonly type: 'move'; readonly turn: number; readonly accel: Accel }
  /**
   * Plans the next move of this device's only car, or drops the plan with null. `step` is the number of
   * moves that car has made, so a plan that arrives after the turn it was meant for is ignored.
   */
  | { readonly type: 'premove'; readonly step: number; readonly accel: Accel | null }
  | { readonly type: 'undo'; readonly turn: number }
  /** Takes one of this device's cars out of the race for good. In a tournament `leave` does that. */
  | { readonly type: 'giveUp'; readonly seat: number }
  | { readonly type: 'rematch' }
  /** Turns a finished race back into a lobby, with the players who still have it open. */
  | { readonly type: 'backToLobby' };

/** Messages from the server. */
export type RaceNews =
  | { readonly type: 'races'; readonly races: readonly RaceSummary[] }
  | { readonly type: 'race'; readonly race: RaceView }
  /** Comes before everything that follows from an `open` or a `close`. What came earlier is about the page before. */
  | { readonly type: 'visit'; readonly visit: number }
  /** The race this device was looking at is no longer there. */
  | { readonly type: 'closed' };
