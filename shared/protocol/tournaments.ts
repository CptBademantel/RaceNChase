import type { TimeMode } from '../rules/time.ts';
import type { Heat, TournamentFormat } from '../rules/tournament.ts';
import type { ZoneKind } from '../rules/track.ts';
import type { AiLevel, CarColor } from './races.ts';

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

/** Messages from the browser. */
export type TournamentRequest =
  /** Starts a tournament with the player at this device in it. */
  | {
    readonly type: 'createTournament'; readonly name: string; readonly format: TournamentFormat; readonly trackIds: readonly string[];
    readonly laps: number; readonly time: TimeMode; readonly zones: readonly ZoneKind[]; readonly rated: boolean; readonly player: string;
  }
  /** The host takes a player or an AI car out of the tournament. */
  | { readonly type: 'removeEntrant'; readonly entrant: number };

/** Messages from the server. */
export type TournamentNews =
  | { readonly type: 'tournaments'; readonly tournaments: readonly TournamentSummary[] }
  | { readonly type: 'tournament'; readonly tournament: TournamentView };
